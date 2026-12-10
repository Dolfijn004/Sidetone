import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_MODELS,
  brightnessWrites,
  clearWrites,
  commitWrites,
  decodeDeckReport,
  decodeReports,
  findDeckModel,
  imageWrites,
  initWrites,
  resetWrites,
} = require('../dist/electron/deck-protocol.js');

const ajazz = findDeckModel(0x0300, 0x3002);
const mk2 = findDeckModel(0x0fd9, 0x0080);
const text = (buffer, from, to) => buffer.subarray(from, to).toString('latin1');
const outputs = (writes) => writes.filter((write) => write.kind === 'output').map((write) => write.data);
const features = (writes) => writes.filter((write) => write.kind === 'feature').map((write) => write.data);

test('the Ajazz AKP03E is still the model for 0300:3002', () => {
  assert.equal(ajazz?.id, 'ajazz-akp03e');
  assert.equal(ajazz.displays, 6);
  assert.equal(ajazz.keys, 9);
  assert.equal(ajazz.encoders, 3);
  assert.equal(ajazz.packetSize, 1024);
  assert.equal(ajazz.image.width, 64);
  assert.equal(ajazz.image.rotation, 90);
  assert.equal(findDeckModel(0x1234, 0x5678), null);
});

test('the Elgato Stream Deck MK.2 is known under every id it ships with', () => {
  for (const [pid, id] of [
    [0x0080, 'elgato-mk2'],
    [0x006d, 'elgato-stream-deck-2019'],
    [0x00a5, 'elgato-mk2-scissor'],
    [0x00b9, 'elgato-mk2-module'],
  ]) {
    const model = findDeckModel(0x0fd9, pid);
    assert.equal(model?.id, id, `0x0fd9:0x${pid.toString(16)} is in the table`);
    assert.equal(model.protocol, 'elgato');
    assert.equal(model.keys, 15);
    assert.equal(model.displays, 15);
    assert.equal(model.side, 0);
    assert.equal(model.encoders, 0);
    assert.equal(model.cols, 5);
    assert.equal(model.rows, 3);
    assert.equal(model.image.width, 72, 'the MK.2 takes a 72x72 picture');
    assert.equal(model.image.height, 72);
    assert.equal(model.image.rotation, 180, 'and the picture goes out upside down');
    assert.equal(model.image.format, 'jpeg');
  }
  assert.equal(mk2?.name, 'Elgato Stream Deck MK.2');
  assert.equal(DECK_MODELS.length, 5);
});

test('every report of the Ajazz is one 1025-byte write with report id 0', () => {
  for (const buffer of [
    ...outputs(initWrites(ajazz)),
    ...outputs(brightnessWrites(ajazz, 50)),
    ...outputs(commitWrites(ajazz)),
  ]) {
    assert.equal(buffer.length, 1025);
    assert.equal(buffer[0], 0);
    assert.equal(text(buffer, 1, 4), 'CRT');
  }
});

test('the Ajazz handshake and brightness carry their own bytes', () => {
  const [hello, light] = outputs(initWrites(ajazz));
  assert.equal(text(hello, 6, 9), 'DIS');
  assert.equal(text(light, 6, 9), 'LIG');

  assert.equal(outputs(brightnessWrites(ajazz, 80))[0][11], 80);
  assert.equal(outputs(brightnessWrites(ajazz, 480))[0][11], 100, 'clamped to 100');
  assert.equal(outputs(brightnessWrites(ajazz, -4))[0][11], 0, 'clamped to 0');
  assert.equal(outputs(brightnessWrites(ajazz, 42.6))[0][11], 43, 'rounded');
});

test('an Ajazz image is one header plus 1024-byte parts', () => {
  const small = Buffer.alloc(1021, 7);
  const reports = outputs(imageWrites(ajazz, 2, small));
  assert.equal(reports.length, 2, 'header and one part');
  const header = reports[0];
  assert.equal(text(header, 6, 9), 'BAT');
  assert.equal((header[11] << 8) | header[12], 1021);
  assert.equal(header[13], 3, 'the key is sent as key + 1');

  const part = reports[1];
  assert.equal(part.length, 1025);
  assert.equal(part[0], 0, 'report id');
  assert.equal(part[1], 7);
  assert.equal(part.slice(1 + 1021).filter(Boolean).length, 0, 'padded with zeroes');

  const big = outputs(imageWrites(ajazz, 0, Buffer.alloc(3000, 1)));
  assert.equal(big.length, 4, 'header and three parts');
  for (const chunk of big.slice(1)) assert.equal(chunk.length, 1025);
});

test('a key without a screen is refused', () => {
  assert.throws(() => imageWrites(ajazz, 6, Buffer.from([1, 2, 3])), /no screen/);
  assert.throws(() => imageWrites(ajazz, -1, Buffer.from([1])), /no screen/);
  assert.throws(() => imageWrites(ajazz, 0, Buffer.alloc(0)), /empty/);
});

test('an Ajazz clear blanks one key or the whole panel', () => {
  const one = outputs(clearWrites(ajazz, 4));
  assert.equal(text(one[0], 6, 9), 'CLE');
  assert.equal(one[0][12], 5);

  const all = outputs(clearWrites(ajazz));
  assert.equal(all[0][12], 0xff);
  assert.equal(text(all[1], 6, 9), 'STP', 'a clear is committed');
});

test('the MK.2 opens with a blank key stream and no CRT packet', () => {
  const writes = initWrites(mk2);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].kind, 'output');
  assert.equal(writes[0].data.length, 1024, 'one full HID report');
  assert.equal(writes[0].data[0], 0x02, 'report id 0x02');
  assert.equal(writes[0].data.subarray(1).filter(Boolean).length, 0, 'and nothing else');
});

test('MK.2 brightness and reset are 32-byte feature reports', () => {
  const [bright] = features(brightnessWrites(mk2, 80));
  assert.equal(bright.length, 32);
  assert.deepEqual([...bright.subarray(0, 3)], [0x03, 0x08, 80]);

  const [reset] = features(resetWrites(mk2));
  assert.deepEqual([...reset.subarray(0, 2)], [0x03, 0x02], 'show logo');
  assert.equal(reset.length, 32);
  assert.equal(features(clearWrites(mk2)).length, 1, 'clearing the panel shows the logo');
});

test('an MK.2 key image is report 0x02 0x07 with an 8-byte header', () => {
  const jpeg = Buffer.alloc(2000, 0x11);
  const writes = imageWrites(mk2, 7, jpeg);
  assert.equal(writes.length, 2, '1016 bytes fit in one write, the rest in a second');
  const [first, second] = writes.map((write) => write.data);

  assert.equal(first.length, 1024);
  assert.equal(first[0], 0x02);
  assert.equal(first[1], 0x07);
  assert.equal(first[2], 7, 'key index, zero based');
  assert.equal(first[3], 0x00, 'not the last chunk');
  assert.equal(first.readUInt16LE(4), 1016, 'chunk size');
  assert.equal(first.readUInt16LE(6), 0, 'chunk index');
  assert.equal(first[8], 0x11);

  assert.equal(second[3], 0x01, 'last chunk');
  assert.equal(second.readUInt16LE(4), 2000 - 1016);
  assert.equal(second.readUInt16LE(6), 1);
  assert.equal(commitWrites(mk2).length, 0, 'the last chunk commits the picture');
  assert.throws(() => imageWrites(mk2, 15, Buffer.from([1])), /no screen/);
});

test('an MK.2 input report gives every key in one go', () => {
  const data = Buffer.alloc(4 + 15);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(15, 2);
  data[4 + 0] = 1;
  data[4 + 14] = 1;

  const events = decodeReports(mk2, data);
  assert.equal(events.length, 15);
  assert.deepEqual(events[0], { type: 'key', index: 0, down: true });
  assert.deepEqual(events[1], { type: 'key', index: 1, down: false });
  assert.deepEqual(events[14], { type: 'key', index: 14, down: true });

  assert.deepEqual(decodeReports(mk2, Buffer.alloc(0)), []);
  assert.deepEqual(decodeReports(mk2, Buffer.from([0x02, 0x07, 0, 0])), [], 'an output report is not input');
});

/** Builds the report the Ajazz sends: "ACK" plus the control and its state. */
function report(code, state) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

test('the six Ajazz screen keys map to the six slots', () => {
  for (let code = 1; code <= 6; code += 1) {
    assert.deepEqual(decodeDeckReport(report(code, 1)), { type: 'key', index: code - 1, down: true });
    assert.deepEqual(decodeDeckReport(report(code, 0)), { type: 'key', index: code - 1, down: false });
  }
});

test('the three Ajazz side keys come after the screens', () => {
  assert.deepEqual(decodeDeckReport(report(0x25, 1)), { type: 'key', index: 6, down: true });
  assert.deepEqual(decodeDeckReport(report(0x30, 1)), { type: 'key', index: 7, down: true });
  assert.deepEqual(decodeDeckReport(report(0x31, 1)), { type: 'key', index: 8, down: true });
});

test('the Ajazz encoders press and turn', () => {
  assert.deepEqual(decodeDeckReport(report(0x33, 1)), { type: 'encoderPress', index: 0, down: true });
  assert.deepEqual(decodeDeckReport(report(0x35, 1)), { type: 'encoderPress', index: 1, down: true });
  assert.deepEqual(decodeDeckReport(report(0x34, 1)), { type: 'encoderPress', index: 2, down: true });

  assert.deepEqual(decodeDeckReport(report(0x90, 1)), { type: 'encoderTwist', index: 0, delta: -1 });
  assert.deepEqual(decodeDeckReport(report(0x91, 1)), { type: 'encoderTwist', index: 0, delta: 1 });
  assert.deepEqual(decodeDeckReport(report(0x50, 1)), { type: 'encoderTwist', index: 1, delta: -1 });
  assert.deepEqual(decodeDeckReport(report(0x51, 1)), { type: 'encoderTwist', index: 1, delta: 1 });
  assert.deepEqual(decodeDeckReport(report(0x60, 1)), { type: 'encoderTwist', index: 2, delta: -1 });
  assert.deepEqual(decodeDeckReport(report(0x61, 1)), { type: 'encoderTwist', index: 2, delta: 1 });
});

test('only a complete Ajazz report becomes a press', () => {
  assert.equal(decodeDeckReport(Buffer.alloc(0)), null);
  assert.equal(decodeDeckReport(Buffer.from([0x41, 0x43, 0x4b])), null, 'too short');
  assert.equal(decodeDeckReport(Buffer.alloc(12)), null, 'no ACK');
  assert.equal(decodeDeckReport(report(0x77, 1)), null, 'unknown control');
  assert.equal(decodeDeckReport(report(9, 1)), null, 'code 9 is not one of the nine keys');
});
