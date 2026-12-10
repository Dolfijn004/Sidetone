import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_MODELS,
  brightnessReport,
  clearReports,
  commitReport,
  decodeDeckReport,
  findDeckModel,
  imageReports,
  initReports,
} = require('../dist/electron/deck-protocol.js');

const model = DECK_MODELS[0];
const text = (buffer, from, to) => buffer.subarray(from, to).toString('latin1');

test('the Ajazz AKP03E is the model for 0300:3002', () => {
  const found = findDeckModel(0x0300, 0x3002);
  assert.equal(found?.id, 'ajazz-akp03e');
  assert.equal(found.displays, 6);
  assert.equal(found.keys, 9);
  assert.equal(found.encoders, 3);
  assert.equal(found.packetSize, 1024);
  assert.equal(found.image.rotation, 90);
  assert.equal(findDeckModel(0x1234, 0x5678), null);
});

test('every report is one 1025-byte write with report id 0', () => {
  for (const buffer of [...initReports(model), brightnessReport(model, 50), commitReport(model)]) {
    assert.equal(buffer.length, 1025);
    assert.equal(buffer[0], 0);
    assert.equal(text(buffer, 1, 4), 'CRT');
  }
});

test('the handshake and the brightness command carry their own bytes', () => {
  const [hello, light] = initReports(model);
  assert.equal(text(hello, 6, 9), 'DIS');
  assert.equal(text(light, 6, 9), 'LIG');

  assert.equal(brightnessReport(model, 80)[11], 80);
  assert.equal(brightnessReport(model, 480)[11], 100, 'clamped to 100');
  assert.equal(brightnessReport(model, -4)[11], 0, 'clamped to 0');
  assert.equal(brightnessReport(model, 42.6)[11], 43, 'rounded');
});

test('an image is one header plus 1024-byte parts', () => {
  const small = Buffer.alloc(1021, 7);
  const reports = imageReports(model, 2, small);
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

  const big = imageReports(model, 0, Buffer.alloc(3000, 1));
  assert.equal(big.length, 4, 'header and three parts');
  for (const chunk of big.slice(1)) assert.equal(chunk.length, 1025);
});

test('a key without a screen is refused', () => {
  assert.throws(() => imageReports(model, 6, Buffer.from([1, 2, 3])), /no screen/);
  assert.throws(() => imageReports(model, -1, Buffer.from([1])), /no screen/);
  assert.throws(() => imageReports(model, 0, Buffer.alloc(0)), /empty/);
});

test('clear blanks one key or the whole panel', () => {
  const one = clearReports(model, 4);
  assert.equal(text(one[0], 6, 9), 'CLE');
  assert.equal(one[0][12], 5);

  const all = clearReports(model);
  assert.equal(all[0][12], 0xff);
  assert.equal(text(all[1], 6, 9), 'STP', 'a clear is committed');
});

/** Builds the report the deck sends: "ACK" plus the control and its state. */
function report(code, state) {
  const data = Buffer.alloc(12);
  data[0] = 0x41;
  data[1] = 0x43;
  data[2] = 0x4b;
  data[9] = code;
  data[10] = state;
  return data;
}

test('the six screen keys map to the six slots', () => {
  for (let code = 1; code <= 6; code += 1) {
    assert.deepEqual(decodeDeckReport(report(code, 1)), { type: 'key', index: code - 1, down: true });
    assert.deepEqual(decodeDeckReport(report(code, 0)), { type: 'key', index: code - 1, down: false });
  }
});

test('the three side keys come after the screens', () => {
  assert.deepEqual(decodeDeckReport(report(0x25, 1)), { type: 'key', index: 6, down: true });
  assert.deepEqual(decodeDeckReport(report(0x30, 1)), { type: 'key', index: 7, down: true });
  assert.deepEqual(decodeDeckReport(report(0x31, 1)), { type: 'key', index: 8, down: true });
});

test('the encoders press and turn', () => {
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

test('only a complete report becomes a press', () => {
  assert.equal(decodeDeckReport(Buffer.alloc(0)), null);
  assert.equal(decodeDeckReport(Buffer.from([0x41, 0x43, 0x4b])), null, 'too short');
  assert.equal(decodeDeckReport(Buffer.alloc(12)), null, 'no ACK');
  assert.equal(decodeDeckReport(report(0x77, 1)), null, 'unknown control');
  assert.equal(decodeDeckReport(report(9, 1)), null, 'code 9 is not one of the nine keys');
});
