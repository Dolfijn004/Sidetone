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
  const features = [];
  let listener = null;
  const handle = {
    write(data) {
      writes.push(Buffer.from(data));
      return data.length;
    },
    sendFeatureReport(data) {
      features.push(Buffer.from(data));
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
    features,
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

const CONTROL = {
  vendorId: 0x0300,
  productId: 0x3002,
  usagePage: 65440,
  usage: 1,
  path: 'fake-ajazz',
  serialNumber: 'C771C7782A27',
  product: 'Stream Dock',
};

/** The MK.2 as Windows lists it: a keyboard page, a mouse page and the vendor page. */
const MK2 = [
  {
    vendorId: 0x0fd9,
    productId: 0x0080,
    usagePage: 0x0001,
    usage: 0x0006,
    interface: 0,
    path: 'fake-mk2-keyboard',
    product: 'Stream Deck MK.2',
  },
  {
    vendorId: 0x0fd9,
    productId: 0x0080,
    usagePage: 0xff00,
    usage: 0x0001,
    interface: 2,
    path: 'fake-mk2-vendor',
    serialNumber: 'AL39K1A01234',
    product: 'Stream Deck MK.2',
    manufacturer: 'Elgato',
  },
];

function report(code, state = 1) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

/** The MK.2 input report: 0x01, command 0x00, a length, then one byte per key. */
function mk2Report(pressed = []) {
  const data = Buffer.alloc(4 + 15);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(15, 2);
  for (const key of pressed) data[4 + key] = 1;
  return data;
}

function setup({ interfaces = [CONTROL], busy = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  const deck = fakeDeck(interfaces);
  const actions = [];
  const states = [];
  const controller = createDeck({
    userData: root,
    appVersion: '1.0.8-test',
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

test('switching the Ajazz deck on opens it, greets it and clears it', () => {
  const { controller, deck, done } = setup();
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.enabled, true);
  assert.equal(snapshot.status, 'connected');
  assert.equal(snapshot.device?.serial, 'C771C7782A27');
  assert.equal(snapshot.model?.id, 'ajazz-akp03e', 'the page is told which model it draws');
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

test('an Ajazz key image goes out once and is not sent again', () => {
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

test('an Ajazz key press and its release reach the window', () => {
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

test('holding an Ajazz key gives one press and one release, not a stream of presses', () => {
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

test('the Ajazz side keys and encoders ask for the right thing', () => {
  const { controller, deck, actions, done } = setup();
  controller.setEnabled(true);

  deck.send(report(0x30));
  assert.deepEqual(actions.at(-1), { type: 'stopAll' });

  // The side keys turn the page, like the vendor app's page key did.
  controller.changePage({ type: 'add' });
  assert.equal(controller.snapshot().page, 1, 'a new page opens right away');
  deck.send(report(0x25));
  assert.equal(controller.snapshot().page, 0, 'the up key turns to the page before');
  deck.send(report(0x31));
  assert.equal(controller.snapshot().page, 1, 'the down key turns to the page after');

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

test('an Ajazz side key with a sound plays it, and clearing it brings the old job back', () => {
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

test('an Ajazz encoder press with a sound plays it instead of muting', () => {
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

// ------------------------------------------------------------------- MK.2

test('an MK.2 is found on its vendor page and opened with Elgato reports', () => {
  const { controller, deck, done } = setup({ interfaces: MK2 });
  const snapshot = controller.setEnabled(true);

  assert.equal(snapshot.status, 'connected');
  assert.equal(snapshot.model?.id, 'elgato-mk2');
  assert.equal(snapshot.model?.displays, 15);
  assert.equal(snapshot.model?.cols, 5);
  assert.equal(snapshot.model?.image.width, 72);
  assert.equal(snapshot.model?.image.rotation, 180);
  assert.equal(snapshot.device?.serial, 'AL39K1A01234', 'the serial comes from the vendor page');

  assert.equal(deck.writes.length, 1, 'one blank key stream, no CRT packet');
  assert.equal(deck.writes[0].length, 1024);
  assert.equal(deck.writes[0][0], 0x02);

  assert.equal(deck.features.length, 2, 'brightness and the logo');
  assert.deepEqual([...deck.features[0].subarray(0, 3)], [0x03, 0x08, 80]);
  assert.deepEqual([...deck.features[1].subarray(0, 2)], [0x03, 0x02]);
  done();
});

test('an MK.2 key image is a 72x72 JPEG in 0x02 0x07 writes', () => {
  const { controller, deck, done } = setup({ interfaces: MK2 });
  controller.setEnabled(true);
  const before = deck.writes.length;

  controller.pushImage(14, JPEG);
  const sent = deck.writes.slice(before);
  assert.ok(sent.length >= 1);
  for (const write of sent) {
    assert.equal(write.length, 1024);
    assert.equal(write[0], 0x02);
    assert.equal(write[1], 0x07);
    assert.equal(write[2], 14, 'the last key of the MK.2');
  }
  assert.equal(sent.at(-1)[3], 0x01, 'the last chunk says it is done');
  done();
});

test('an MK.2 key below the navigation bar plays its own sound', () => {
  const { controller, deck, actions, done } = setup({ interfaces: MK2 });
  // The last three keys of a 15-key deck are its navigation bar, so the last
  // key that takes a sound is key 12.
  controller.setControl('key', 11, 'airhorn');
  controller.setControl('key', 14, 'under-the-bar');
  controller.setEnabled(true);
  assert.equal(controller.snapshot().soundKeys, 12);

  deck.send(mk2Report([11]));
  assert.deepEqual(actions.at(-1), { type: 'press', control: 'key-11', soundId: 'airhorn' });
  deck.send(mk2Report([]));
  assert.deepEqual(actions.at(-1), { type: 'release', control: 'key-11' });

  const before = actions.length;
  deck.send(mk2Report([14]));
  assert.ok(
    actions.slice(before).every((action) => action.type !== 'press'),
    'the bar never plays the value on its key',
  );
  done();
});

test('an MK.2 key with no sound does nothing, and the deck has no side jobs', () => {
  const { controller, deck, actions, done } = setup({ interfaces: MK2 });
  controller.setEnabled(true);
  deck.send(mk2Report([3]));
  assert.equal(actions.length, 0, 'no sound, no action');
  done();
});

test('an Elgato deck the table does not drive is named, not dropped', () => {
  const unknown = [
    { vendorId: 0x0fd9, productId: 0x00aa, usagePage: 0xff00, usage: 1, path: 'fake-studio', product: 'Stream Deck Studio' },
  ];
  const { controller, done } = setup({ interfaces: unknown });
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.status, 'unsupported');
  assert.match(snapshot.message, /Elgato Stream Deck Studio/);
  assert.match(snapshot.message, /0x0fd9:0x00aa/);
  assert.match(snapshot.message, /deck report/);
  done();
});

test('an Elgato id that is not in any table still names the brand', () => {
  const unknown = [
    { vendorId: 0x0fd9, productId: 0x00ff, usagePage: 0xff00, usage: 1, path: 'fake-new', product: 'Stream Deck' },
  ];
  const { controller, done } = setup({ interfaces: unknown });
  const snapshot = controller.setEnabled(true);
  assert.equal(snapshot.status, 'unsupported');
  assert.match(snapshot.message, /Elgato deck/);
  assert.match(snapshot.message, /0x0fd9:0x00ff/);
  done();
});

test('the deck report holds the devices, the model and the first reports', () => {
  const { controller, deck, done } = setup({ interfaces: MK2 });
  controller.setEnabled(true);
  deck.send(mk2Report([2]));

  const text = controller.report();
  assert.match(text, /App: 1\.0\.8-test/);
  assert.match(text, /OS: /);
  assert.match(text, /Status: connected/);
  assert.match(text, /Model: Elgato Stream Deck MK\.2/);
  assert.match(text, /Model USB: 0x0fd9:0x0080/);
  assert.match(text, /Serial: AL39K1A01234/);
  assert.match(text, /Firmware: 1\.02\.003/);
  assert.match(text, /0x0fd9:0x0080 usage 0xff00\/0x0001/, 'every HID interface is listed');
  assert.match(text, /usage 0x0001\/0x0006/, 'including the keyboard page');
  assert.match(text, /01 00 0f 00 00 00 01/, 'the first input report in hex');
  done();
});

test('the report of an unknown deck says what was seen', () => {
  const unknown = [
    { vendorId: 0x0fd9, productId: 0x00aa, usagePage: 0xff00, usage: 1, path: 'fake-studio', product: 'Stream Deck Studio' },
  ];
  const { controller, done } = setup({ interfaces: unknown });
  controller.setEnabled(true);
  const text = controller.report();
  assert.match(text, /Status: unsupported/);
  assert.match(text, /Not driven yet \(1\)/);
  assert.match(text, /Elgato 0x0fd9:0x00aa/);
  done();
});
