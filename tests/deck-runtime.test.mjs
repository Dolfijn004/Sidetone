import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createDeck } = require('../dist/electron/deck.js');

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL';

/** A deck that writes into an array and lets the test send input reports. */
function fakeDeck(interfaces) {
  const writes = [];
  let listener = null;
  const handle = {
    write(data) {
      writes.push(Buffer.from(data));
      return data.length;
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

const CONTROL = { vendorId: 0x0300, productId: 0x3002, usagePage: 65440, usage: 1, path: 'fake', serialNumber: 'C771C7782A27' };

function report(code, state = 1) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

function setup({ interfaces = [CONTROL], busy = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  const deck = fakeDeck(interfaces);
  const actions = [];
  const states = [];
  const controller = createDeck({
    userData: root,
    log: () => {},
    onState: (snapshot) => states.push(snapshot),
    onAction: (action) => actions.push(action),
    hid: deck.api,
    vendorRunning: () => busy,
  });
  const done = () => {
    controller.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  };
  return { controller, deck, actions, states, done };
}

test('switching the deck on opens it, greets it and clears it', () => {
  const { controller, deck, done } = setup();
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.status, 'connected');
  assert.equal(snapshot.device?.serial, 'C771C7782A27');
  assert.equal(snapshot.repeatMs, 150, 'the window is told the tempo for a held key');

  const text = (buffer, from, length) => buffer.subarray(from, from + length).toString('latin1');
  const commands = deck.writes.map((write) => text(write, 6, 3));
  assert.equal(commands[0], 'DIS', 'the deck gets a hello');
  assert.equal(commands[1], 'LIG');
  assert.equal(deck.writes[2][11], 80, 'brightness');
  assert.ok(commands.includes('CLE'), 'the vendor pictures are cleared');
  assert.equal(commands.at(-1), 'STP', 'and the clear is committed');
  done();
});

test('a key image goes out once and is not sent again', () => {
  const { controller, deck, done } = setup();
  controller.setEnabled(true);
  const before = deck.writes.length;

  controller.pushImage(0, JPEG);
  const sent = deck.writes.length - before;
  assert.equal(sent, 3, 'image header, one part, one commit');
  assert.equal(deck.writes[before].subarray(6, 9).toString('latin1'), 'BAT');
  assert.equal(deck.writes[before][13], 1, 'the first screen is key 1');

  controller.pushImage(0, JPEG);
  assert.equal(deck.writes.length - before, sent, 'the same picture is not sent twice');

  controller.invalidate();
  controller.pushImage(0, JPEG);
  assert.ok(deck.writes.length - before > sent, 'after invalidate it is painted again');
  done();
});

test('a key press and its release reach the window', () => {
  const { controller, deck, actions, done } = setup();
  for (let slot = 0; slot < 6; slot += 1) controller.setControl('key', slot, `sound-${slot + 1}`);
  controller.setEnabled(true);

  for (let slot = 0; slot < 6; slot += 1) {
    deck.send(report(slot + 1));
    assert.deepEqual(actions.at(-1), {
      type: 'press',
      control: `key-${slot}`,
      soundId: `sound-${slot + 1}`,
    });
    deck.send(report(slot + 1, 0));
    assert.deepEqual(actions.at(-1), { type: 'release', control: `key-${slot}` });
  }
  done();
});

test('holding a key gives one press and one release, not a stream of presses', () => {
  const { controller, deck, actions, done } = setup();
  controller.setControl('key', 0, 'drum');
  controller.setEnabled(true);

  deck.send(report(1));
  deck.send(report(1));
  deck.send(report(1));
  assert.deepEqual(
    actions.filter((action) => action.type === 'press'),
    [{ type: 'press', control: 'key-0', soundId: 'drum' }],
    'the window repeats; the deck only says down once',
  );

  deck.send(report(1, 0));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'key-0' });
  done();
});

test('the side keys and the encoders ask for the right thing', () => {
  const { controller, deck, actions, done } = setup();
  controller.setEnabled(true);

  deck.send(report(0x30));
  assert.deepEqual(actions.at(-1), { type: 'stopAll' });

  deck.send(report(0x31));
  assert.equal(controller.snapshot().selected, 1, 'the down key points at the next slot');
  deck.send(report(0x25));
  assert.equal(controller.snapshot().selected, 0);

  deck.send(report(0x90));
  assert.deepEqual(actions.at(-1), { type: 'volume', target: 'sounds', delta: -1 });
  deck.send(report(0x61));
  assert.deepEqual(actions.at(-1), { type: 'volume', target: 'master', delta: 1 });
  deck.send(report(0x33));
  assert.deepEqual(actions.at(-1), { type: 'mute', target: 'sounds' });
  controller.setControl('key', 0, 'first');
  deck.send(report(0x35));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'encoder-1', soundId: 'first' }, 'the middle encoder plays the pointed slot');
  deck.send(report(0x35, 0));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'encoder-1' });
  done();
});

test('a side key with a sound plays it, and clearing it brings the old job back', () => {
  const { controller, deck, actions, done } = setup();
  controller.setControl('side', 1, 'jingle');
  controller.setEnabled(true);

  deck.send(report(0x30));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'side-1', soundId: 'jingle' });
  deck.send(report(0x30, 0));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'side-1' });

  controller.setControl('side', 1, '');
  deck.send(report(0x30));
  assert.deepEqual(actions.at(-1), { type: 'stopAll' }, 'no sound means the side key stops everything');
  done();
});

test('an encoder press with a sound plays it instead of muting', () => {
  const { controller, deck, actions, done } = setup();
  controller.setControl('encoder', 0, 'blip');
  controller.setEnabled(true);

  deck.send(report(0x33));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'encoder-0', soundId: 'blip' });
  deck.send(report(0x33, 0));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'encoder-0' });
  controller.setControl('encoder', 0, '');
  deck.send(report(0x33));
  assert.deepEqual(actions.at(-1), { type: 'mute', target: 'sounds' });
  done();
});

test('a run of junk bytes never fires a sound', () => {
  const { controller, deck, actions, done } = setup();
  controller.setControl('key', 0, 'first');
  controller.setEnabled(true);
  deck.send(Buffer.alloc(64));
  deck.send(Buffer.from('hello there, not a report'));
  deck.send(Buffer.from([0x41, 0x43, 0x4b, 0, 0, 0, 0, 0, 0, 0x77, 1]));
  assert.equal(actions.length, 0);
  done();
});

test('the vendor app wins: Sidetone reports busy and never opens the deck', () => {
  const { controller, deck, done } = setup({ busy: true });
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.status, 'busy');
  assert.match(snapshot.message, /Stream Dock app/);
  assert.equal(deck.writes.length, 0);
  assert.equal(snapshot.device, null);
  done();
});

test('no deck plugged in is a quiet missing, not an error', () => {
  const { controller, done } = setup({ interfaces: [] });
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.status, 'missing');
  assert.match(snapshot.message, /No deck found/);
  done();
});

test('switching the deck off leaves the deck alone', () => {
  const { controller, deck, done } = setup();
  controller.setEnabled(true);
  const before = deck.writes.length;
  const snapshot = controller.setEnabled(false);
  assert.equal(snapshot.status, 'off');
  assert.equal(snapshot.enabled, false);
  assert.equal(deck.writes.length, before, 'nothing is written after switch off');
  controller.pushImage(0, JPEG);
  assert.equal(deck.writes.length, before, 'and no image is pushed either');
  done();
});
