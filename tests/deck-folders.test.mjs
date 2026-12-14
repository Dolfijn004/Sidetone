// Folders and the navigation bar, through the deck itself: the tests send the
// same reports a finger on the deck sends, and read what the window would show.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createDeck, deckStatePath } = require('../dist/electron/deck.js');

/** A deck that writes into an array and lets the test send input reports. */
function fakeDeck(interfaces) {
  const writes = [];
  let listener = null;
  const handle = {
    write(data) {
      writes.push(Buffer.from(data));
      return data.length;
    },
    sendFeatureReport(data) {
      return data.length;
    },
    getFeatureReport(reportId) {
      const data = Buffer.alloc(32);
      data[0] = reportId;
      if (reportId === 0x05) data.write('1.02.003', 6, 'utf8');
      if (reportId === 0x06) data.write('CL123456789', 2, 'utf8');
      return data;
    },
    close() {},
    on(event, cb) {
      if (event === 'data') listener = cb;
    },
    removeAllListeners() {
      listener = null;
    },
  };
  return {
    writes,
    api: {
      devices: () => interfaces,
      HID: function FakeHid() {
        return handle;
      },
    },
    send(bytes) {
      assert.ok(listener, 'the deck is listening');
      listener(Buffer.from(bytes));
    },
  };
}

const AJAZZ = {
  vendorId: 0x0300,
  productId: 0x3002,
  usagePage: 65440,
  usage: 1,
  path: 'fake-ajazz',
  serialNumber: 'C771C7782A27',
  product: 'Stream Dock',
};

const MK2 = [
  {
    vendorId: 0x0fd9,
    productId: 0x0080,
    usagePage: 0xff00,
    usage: 1,
    interface: 2,
    path: 'fake-mk2',
    serialNumber: 'AL39K1A01234',
    product: 'Stream Deck MK.2',
  },
];

/** An Ajazz report: one button, down or up. */
function report(code, state = 1) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

/** An MK.2 report: 15 keys in one message, the pressed ones set to 1. */
function mk2Report(pressed = []) {
  const data = Buffer.alloc(4 + 15);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(15, 2);
  for (const key of pressed) data[4 + key] = 1;
  return data;
}

function setup({ interfaces = [AJAZZ] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-folders-'));
  const deck = fakeDeck(interfaces);
  const actions = [];
  const make = () =>
    createDeck({
      userData: root,
      log: () => {},
      onState: () => {},
      onAction: (action) => actions.push(action),
      hid: deck.api,
      vendorRunning: () => false,
    });
  const controller = make();
  const done = () => {
    controller.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { root, deck, actions, controller, make, done };
}

test('a folder opens from the deck key that holds it, and back closes it', () => {
  const { controller, deck, done } = setup();
  controller.setEnabled(true);

  let snapshot = controller.changeFolder({ type: 'add', name: 'Fight' });
  assert.equal(snapshot.folders.length, 1);
  assert.equal(snapshot.folders[0].name, 'Fight');
  assert.equal(snapshot.slots[0], `folder:${snapshot.folders[0].id}`, 'a new folder takes the first free key');

  // A finger on the first screen key opens it.
  deck.send(report(1));
  deck.send(report(1, 0));
  snapshot = controller.snapshot();
  assert.equal(snapshot.openFolder, snapshot.folders[0].id, 'the deck shows the folder now');

  // Back, the middle side key, closes it again.
  deck.send(report(0x30));
  deck.send(report(0x30, 0));
  snapshot = controller.snapshot();
  assert.equal(snapshot.openFolder, '');
  assert.equal(snapshot.slots[0], `folder:${snapshot.folders[0].id}`, 'the folder key is back in place');
  done();
});

test('a folder holds a sound, and that sound plays from the deck', () => {
  const { controller, deck, actions, done } = setup();
  controller.setEnabled(true);
  const made = controller.changeFolder({ type: 'add', name: 'Taunts' });
  const folder = made.folders[0];

  // Opening it here is the same as pressing its key on the deck.
  controller.changeFolder({ type: 'open', id: folder.id });
  // A key inside the folder holds a sound, not another folder.
  controller.setControl('key', 0, 'clap');
  controller.setControl('key', 1, 'laugh');
  const inside = controller.snapshot();
  assert.deepEqual(inside.slots.slice(0, 2), ['clap', 'laugh'], 'the folder keys hold its sounds');
  assert.equal(controller.changeFolder({ type: 'place', id: folder.id, slot: 2 }).folders.length, 1);

  actions.length = 0;
  deck.send(report(2));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'key-1', soundId: 'laugh' });
  deck.send(report(2, 0));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'key-1' });
  done();
});

test('deleting a folder keeps the folder only; its sounds stay in the library', () => {
  const { controller, deck, actions, root, done } = setup();
  controller.setEnabled(true);
  const made = controller.changeFolder({ type: 'add', name: 'Temp' });
  const folder = made.folders[0];
  controller.changeFolder({ type: 'open', id: folder.id });
  controller.setControl('key', 0, 'keep-me');
  controller.changeFolder({ type: 'close' });

  const after = controller.changeFolder({ type: 'remove', id: folder.id });
  assert.deepEqual(after.folders, [], 'the folder is gone');
  assert.equal(after.openFolder, '');
  assert.ok(!after.slots.some((value) => value.startsWith('folder:')), 'no key points at it any more');
  assert.deepEqual(
    JSON.parse(fs.readFileSync(deckStatePath(root), 'utf8')).folders,
    [],
    'and the file says so too',
  );

  // The sound was never deleted: it can go on a key and play from the deck.
  controller.setControl('key', 0, 'keep-me');
  actions.length = 0;
  deck.send(report(1));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'key-0', soundId: 'keep-me' });
  done();
});

test('a restart keeps the pages, the folders and their names', () => {
  const { controller, make, root, done } = setup();
  controller.setControl('key', 0, 'page-one');
  controller.changePage({ type: 'add' });
  controller.changePage({ type: 'rename', name: 'ENCOUNTER' });
  controller.setControl('key', 0, 'page-two');
  const made = controller.changeFolder({ type: 'add', name: 'Fight' });
  controller.changeFolder({ type: 'rename', id: made.folders[0].id, name: 'ENCOUNTER' });
  controller.changeFolder({ type: 'open', id: made.folders[0].id });
  controller.setControl('key', 0, 'clap');
  controller.shutdown();

  const onDisk = JSON.parse(fs.readFileSync(deckStatePath(root), 'utf8'));
  assert.equal(onDisk.folders.length, 1);
  assert.equal(onDisk.folders[0].name, 'ENCOUNTER');
  assert.equal(onDisk.openFolder, onDisk.folders[0].id, 'the open folder is remembered while the app runs');

  const again = make();
  const snapshot = again.snapshot();
  assert.equal(snapshot.pages.length, 2);
  assert.equal(snapshot.pages[1].name, 'ENCOUNTER');
  assert.equal(snapshot.page, 1);
  assert.equal(snapshot.folders.length, 1);
  assert.equal(snapshot.folders[0].name, 'ENCOUNTER');
  assert.deepEqual(snapshot.folders[0].sounds.slice(0, 1), ['clap'], 'its sounds came back');
  again.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
  done();
});

test('an MK.2 turns its pages and closes a folder with its own bar keys', () => {
  const { controller, deck, done } = setup({ interfaces: MK2 });
  controller.setEnabled(true);
  let snapshot = controller.snapshot();
  assert.equal(snapshot.model?.id, 'elgato-mk2');
  assert.equal(snapshot.soundKeys, 12, 'twelve keys take a sound');
  assert.deepEqual(
    snapshot.nav.map((key) => `${key.index}:${key.job}`),
    ['12:prev', '13:back', '14:next'],
    'the bar sits at the end of the last row',
  );

  controller.changePage({ type: 'add' });
  controller.changePage({ type: 'select', index: 0 });
  assert.equal(controller.snapshot().page, 0);
  deck.send(mk2Report([14]));
  assert.equal(controller.snapshot().page, 1, 'the last key turns on');
  deck.send(mk2Report([12]));
  assert.equal(controller.snapshot().page, 0, 'the first bar key turns back');

  controller.changePage({ type: 'add' });
  controller.changePage({ type: 'select', index: 2 });
  deck.send(mk2Report([13]));
  assert.equal(controller.snapshot().page, 0, 'the middle bar key goes to the first page');

  // A folder opens with its own key and closes with the back key.
  const made = controller.changeFolder({ type: 'add', name: 'One' });
  snapshot = controller.snapshot();
  assert.equal(snapshot.slots[0], `folder:${made.folders[0].id}`);
  deck.send(mk2Report([0]));
  assert.equal(controller.snapshot().openFolder, made.folders[0].id);
  deck.send(mk2Report([13]));
  assert.equal(controller.snapshot().openFolder, '', 'back closes the folder');
  done();
});

test('the bar of a deck without side keys does not reach over a sound', () => {
  const { controller, done } = setup({ interfaces: MK2 });
  controller.setEnabled(true);
  // A sound on the last sound key still plays; the bar starts after it.
  controller.setControl('key', 11, 'last-sound');
  const snapshot = controller.snapshot();
  assert.equal(snapshot.slots[11], 'last-sound');
  assert.equal(snapshot.soundKeys, 12);
  assert.ok(snapshot.nav.every((key) => key.index >= 12));
  done();
});
