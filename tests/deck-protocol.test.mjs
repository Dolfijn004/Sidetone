import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_FAMILIES,
  DECK_MODELS,
  DECK_UNSUPPORTED,
  brightnessWrites,
  clearWrites,
  commitWrites,
  decodeDeckReport,
  decodeReports,
  familyOf,
  findDeckModel,
  findKnownDeck,
  identityReads,
  imageFormatOf,
  imageWrites,
  initWrites,
  modelInfo,
  resetWrites,
} = require('../dist/electron/deck-protocol.js');

const model = (id) => DECK_MODELS.find((entry) => entry.id === id);
const ajazz = model('ajazz-akp03e');
const mk2 = model('elgato-mk2');
const xl = model('elgato-xl');
const plus = model('elgato-plus');
const plusXl = model('elgato-plus-xl');
const neo = model('elgato-neo');
const pedal = model('elgato-pedal');
const mini = model('elgato-mini');
const original = model('elgato-original');
const mirabox = model('mirabox-293');
const k1 = model('mirabox-k1-pro');

const text = (buffer, from, to) => buffer.subarray(from, to).toString('latin1');
const outputs = (writes) => writes.filter((write) => write.kind === 'output').map((write) => write.data);
const features = (writes) => writes.filter((write) => write.kind === 'feature').map((write) => write.data);

test('the family table holds one entry per protocol', () => {
  assert.deepEqual(
    DECK_FAMILIES.map((family) => family.id),
    ['streamdock', 'elgato', 'elgato-mini', 'elgato-original'],
  );
  for (const family of DECK_FAMILIES) {
    assert.ok(family.source.length > 10, `${family.id} names its source`);
    assert.ok(family.packetSize > 0);
  }
});

test('every model names a family that exists and has a source', () => {
  assert.equal(DECK_MODELS.length, 31);
  for (const entry of DECK_MODELS) {
    assert.ok(familyOf(entry), `${entry.id} has a family`);
    assert.ok(entry.source.length > 10, `${entry.id} names its source`);
    assert.ok(entry.keys >= entry.displays, `${entry.id} has at least as many keys as screens`);
    if (entry.displays > 0) {
      assert.equal(entry.displays, entry.cols * entry.rows, `${entry.id} grid matches its screens`);
    }
  }
  assert.equal(DECK_MODELS.filter((entry) => entry.tested).length, 1, 'only the AKP03E was tried here');
});

test('the Ajazz AKP03E is still the model for 0300:3002', () => {
  assert.equal(findDeckModel(0x0300, 0x3002)?.id, 'ajazz-akp03e');
  assert.equal(ajazz.displays, 6);
  assert.equal(ajazz.keys, 9);
  assert.equal(ajazz.encoders, 3);
  assert.equal(ajazz.image.width, 64);
  assert.equal(ajazz.image.rotation, 90);
  assert.equal(imageFormatOf(ajazz), 'jpeg');
  assert.equal(findDeckModel(0x1234, 0x5678), null);
});

test('the Elgato 15-key family is known under every id it ships with', () => {
  for (const [pid, id] of [
    [0x0080, 'elgato-mk2'],
    [0x006d, 'elgato-stream-deck-2019'],
    [0x00a5, 'elgato-mk2-scissor'],
    [0x00b9, 'elgato-mk2-module'],
  ]) {
    const entry = findDeckModel(0x0fd9, pid);
    assert.equal(entry?.id, id, `0x0fd9:0x${pid.toString(16)} is in the table`);
    assert.equal(entry.family, 'elgato');
    assert.equal(entry.keys, 15);
    assert.equal(entry.cols, 5);
    assert.equal(entry.rows, 3);
    assert.equal(entry.image.width, 72);
    assert.equal(entry.image.rotation, 180);
  }
});

test('the XL, +, + XL and Neo carry their own geometry', () => {
  assert.equal(xl.keys, 32);
  assert.equal(xl.cols, 8);
  assert.equal(xl.image.width, 96);
  assert.equal(xl.image.rotation, 180);
  assert.equal(findDeckModel(0x0fd9, 0x008f)?.id, 'elgato-xl-2022');
  assert.equal(findDeckModel(0x0fd9, 0x00ba)?.id, 'elgato-module-32');

  assert.equal(plus.keys, 8);
  assert.equal(plus.encoders, 4);
  assert.equal(plus.image.width, 120);
  assert.equal(plus.image.rotation, 0, 'the + needs no turn');

  assert.equal(plusXl.keys, 36);
  assert.equal(plusXl.encoders, 6);
  assert.equal(plusXl.image.width, 112);
  assert.equal(plusXl.image.rotation, 270, 'a quarter turn the other way');

  assert.equal(neo.keys, 8);
  assert.equal(neo.image.width, 96);
  assert.equal(neo.image.rotation, 180);
});

test('the Pedal has three keys and no screen', () => {
  assert.equal(pedal.keys, 3);
  assert.equal(pedal.displays, 0);
  assert.equal(pedal.image.width, 0);
  assert.equal(findDeckModel(0x0fd9, 0x0086)?.id, 'elgato-pedal');
});

test('the Mini family uses BMP and the 2017 deck its own protocol', () => {
  for (const pid of [0x0063, 0x0090, 0x00b3, 0x00b8]) {
    const entry = findDeckModel(0x0fd9, pid);
    assert.equal(entry.family, 'elgato-mini');
    assert.equal(entry.image.width, 80);
    assert.equal(entry.image.rotation, 90);
    assert.equal(imageFormatOf(entry), 'bmp');
  }
  assert.equal(original.family, 'elgato-original');
  assert.equal(original.image.width, 72);
  assert.equal(imageFormatOf(original), 'bmp');
  assert.equal(familyOf(original).packetSize, 8191);
});

test('the Mirabox and other brands are in the table with their own geometry', () => {
  assert.equal(mirabox.family, 'streamdock');
  assert.equal(mirabox.image.width, 100);
  assert.equal(familyOf(mirabox).packetSize, 1024);
  assert.equal(mirabox.packetSize, 512, 'the first 293 writes 512-byte packets');
  assert.equal(k1.keys, 6);
  assert.equal(k1.image.width, 64);
  assert.equal(findDeckModel(0x3142, 0x0060)?.id, 'fifine-d6-2');
  assert.equal(findDeckModel(0x1200, 0x2012)?.id, 'uphere-293v3');
  assert.equal(findDeckModel(0x0300, 0x3010)?.id, 'ajazz-akp153e-2');
});

test('a known deck that is not driven yet is named', () => {
  assert.equal(findKnownDeck(0x2207, 0x0019)?.name, 'Ulanzi Stream Controller D200');
  assert.equal(findKnownDeck(0x0300, 0x3004)?.name, 'Ajazz AKP05E');
  assert.equal(findKnownDeck(0x5548, 0x6670)?.name, 'Mirabox 293S');
  assert.equal(findKnownDeck(0x0fd9, 0x00aa)?.name, 'Elgato Stream Deck Studio');
  assert.equal(findKnownDeck(0x1234, 0x5678), null);
  assert.ok(DECK_UNSUPPORTED.length >= 20);
});

test('the window is told the family and the image format', () => {
  const info = modelInfo(mini);
  assert.equal(info.family, 'elgato-mini');
  assert.equal(info.protocol, 'elgato-mini');
  assert.equal(info.image.format, 'bmp');
  assert.equal(info.image.width, 80);
  assert.equal(modelInfo(mk2).image.format, 'jpeg');
});

test('every Ajazz report is one write with report id 0 and a CRT header', () => {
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

test('an Ajazz image is one header plus parts of the model packet size', () => {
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

test('a 512-byte Mirabox model writes 513-byte reports', () => {
  const writes = outputs(imageWrites(mirabox, 0, Buffer.alloc(1200, 3)));
  assert.equal(writes[0].length, 513, 'the header report is one packet');
  assert.equal(writes.length, 1 + 3, 'header and three 512-byte parts');
  for (const part of writes.slice(1)) assert.equal(part.length, 513);
});

test('a key without a screen is refused', () => {
  assert.throws(() => imageWrites(ajazz, 6, Buffer.from([1, 2, 3])), /no screen/);
  assert.throws(() => imageWrites(ajazz, -1, Buffer.from([1])), /no screen/);
  assert.throws(() => imageWrites(ajazz, 0, Buffer.alloc(0)), /empty/);
  assert.throws(() => imageWrites(pedal, 0, Buffer.from([1])), /no screen/);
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

test('an XL image uses the same header with a 96 pixel picture', () => {
  const writes = imageWrites(xl, 31, Buffer.alloc(900, 9));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data[2], 31, 'the last XL key');
  assert.equal(writes[0].data[3], 0x01);
});

test('a Mini image is report 0x02 0x01 with a 16-byte header', () => {
  const bmp = Buffer.alloc(19254, 0x22);
  const writes = imageWrites(mini, 5, bmp);
  assert.equal(writes.length, 20, '1008 bytes per write');
  const first = writes[0].data;
  assert.equal(first.length, 1024);
  assert.equal(first[0], 0x02);
  assert.equal(first[1], 0x01);
  assert.equal(first[2], 0, 'chunk index');
  assert.equal(first[4], 0, 'not the last chunk');
  assert.equal(first[5], 5, 'key index');
  assert.equal(first[16], 0x22, 'image data starts at byte 16');
  assert.equal(writes.at(-1).data[4], 0x01, 'the last chunk shows the picture');
});

test('a Mini brightness and reset use its own feature reports', () => {
  const [bright] = features(brightnessWrites(mini, 60));
  assert.equal(bright.length, 17);
  assert.deepEqual([...bright.subarray(0, 6)], [0x05, 0x55, 0xaa, 0xd1, 0x01, 60]);
  const [reset] = features(resetWrites(mini));
  assert.deepEqual([...reset.subarray(0, 2)], [0x0b, 0x63]);
});

test('the 2017 deck writes 8191-byte reports and mirrors its key numbers', () => {
  const bmp = Buffer.alloc(15594, 0x33);
  const writes = imageWrites(original, 0, bmp);
  assert.equal(writes.length, 2, 'two parts');
  const first = writes[0].data;
  assert.equal(first.length, 8191);
  assert.equal(first[0], 0x02);
  assert.equal(first[1], 0x01);
  assert.equal(first[2], 1, 'page numbers start at 1');
  assert.equal(first[4], 0, 'not the last part');
  assert.equal(first[5], 5, 'key 0 is sent as the fifth key of its row');
  assert.equal(writes[1].data[4], 0x01);
  assert.equal(writes[1].data[5], 5);
});

test('the identity reads differ per family', () => {
  assert.deepEqual(identityReads(mk2).firmware, { reportId: 0x05, offset: 6, size: 32 });
  assert.deepEqual(identityReads(mk2).serial, { reportId: 0x06, offset: 2, size: 32 });
  assert.deepEqual(identityReads(mini).firmware, { reportId: 0xa1, offset: 5, size: 32 });
  assert.deepEqual(identityReads(original).firmware, { reportId: 0x04, offset: 5, size: 17 });
  assert.equal(identityReads(ajazz).firmware, null, 'the Ajazz has no feature read');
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

test('a Mini input report starts at byte 1', () => {
  const data = Buffer.alloc(65);
  data[0] = 0x01;
  data[1 + 2] = 1;
  const events = decodeReports(mini, data);
  assert.equal(events.length, 6);
  assert.deepEqual(events[2], { type: 'key', index: 2, down: true });
  assert.deepEqual(events[0], { type: 'key', index: 0, down: false });
});

test('a 2017 input report is mirrored per row', () => {
  const data = Buffer.alloc(16);
  data[0] = 0x01;
  data[1 + 0] = 1;
  const events = decodeReports(original, data);
  assert.deepEqual(events[0], { type: 'key', index: 4, down: true }, 'the first byte is the rightmost key');
});

test('a Pedal input report has three keys and no screen', () => {
  const data = Buffer.alloc(4 + 3);
  data[0] = 0x01;
  data[1] = 0x00;
  data.writeUInt16LE(3, 2);
  data[6] = 1;
  const events = decodeReports(pedal, data);
  assert.equal(events.length, 3);
  assert.deepEqual(events[2], { type: 'key', index: 2, down: true });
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
