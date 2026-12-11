/**
 * The wire formats of the four deck families:
 * `streamdock` (Ajazz and Mirabox), `elgato` (MK.2 and newer, JPEG),
 * `elgato-mini` (BMP, 16-byte header) and `elgato-original` (2017 deck, BMP,
 * 8191-byte writes, keys mirrored per row). A model supplies its USB ids and
 * geometry only; the family supplies the wire format. See `deck-families.ts`.
 */
import {
  DECK_FAMILIES,
  DECK_MODELS,
  DECK_UNSUPPORTED,
  DECK_VENDORS,
  familyById,
  findDeckModel,
  findKnownDeck,
  type DeckFamily,
  type DeckImageFormat,
  type DeckModel,
} from './deck-families.js';

export {
  DECK_FAMILIES,
  DECK_MODELS,
  DECK_UNSUPPORTED,
  DECK_VENDORS,
  findDeckModel,
  findKnownDeck,
};
export type { DeckFamily, DeckImageFormat, DeckModel };

/** Screen keys a state file can hold; the largest model has 36. */
export const SLOT_COUNT = 36;

export function familyOf(model: DeckModel): DeckFamily {
  const family = familyById(model.family);
  if (!family) throw new Error(`model ${model.id} names an unknown family ${model.family}`);
  return family;
}

export function packetSizeOf(model: DeckModel): number {
  return model.packetSize ?? familyOf(model).packetSize;
}

export function imageFormatOf(model: DeckModel): DeckImageFormat {
  return familyOf(model).imageFormat;
}

/** What the window needs about a model; nothing about USB or protocols. */
export type DeckModelInfo = {
  id: string;
  name: string;
  keys: number;
  displays: number;
  side: number;
  encoders: number;
  cols: number;
  rows: number;
  image: { width: number; rotation: 0 | 90 | 180 | 270; format: DeckImageFormat };
};

export function modelInfo(model: DeckModel): DeckModelInfo {
  return {
    id: model.id,
    name: model.name,
    keys: model.keys,
    displays: model.displays,
    side: model.side,
    encoders: model.encoders,
    cols: model.cols,
    rows: model.rows,
    image: { ...model.image, format: imageFormatOf(model) },
  };
}

/** One write to the deck: a normal output report or a feature report. */
export type DeckWrite = { kind: 'output' | 'feature'; data: Buffer };

function output(data: Buffer): DeckWrite {
  return { kind: 'output', data };
}

function feature(data: Buffer): DeckWrite {
  return { kind: 'feature', data };
}

// ---------------------------------------------------------------- streamdock

const HEAD = [0x00, 0x43, 0x52, 0x54, 0x00, 0x00]; // 00 "CRT" 00 00

/** Report id 0, then the packet padded to the model's packet size. */
function crtReport(model: DeckModel, bytes: number[]): Buffer {
  const buffer = Buffer.alloc(1 + packetSizeOf(model));
  for (let index = 0; index < bytes.length && index < buffer.length; index += 1) {
    buffer[index] = bytes[index] & 0xff;
  }
  return buffer;
}

function crtInit(model: DeckModel): DeckWrite[] {
  return [
    output(crtReport(model, [...HEAD, 0x44, 0x49, 0x53])), // DIS
    output(crtReport(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, 0x00, 0x00])), // LIG
  ];
}

function crtBrightness(model: DeckModel, percent: number): DeckWrite[] {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return [output(crtReport(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, value]))];
}

function crtImage(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  const size = packetSizeOf(model);
  const writes = [
    output(
      crtReport(model, [
        ...HEAD,
        0x42,
        0x41,
        0x54,
        0x00,
        0x00, // "BAT" 00 00
        (payload.length >> 8) & 0xff,
        payload.length & 0xff,
        key + 1,
      ]),
    ),
  ];
  for (let offset = 0; offset < payload.length; offset += size) {
    const part = Buffer.alloc(1 + size);
    payload.copy(part, 1, offset, Math.min(offset + size, payload.length));
    writes.push(output(part));
  }
  return writes;
}

function crtCommit(model: DeckModel): DeckWrite[] {
  return [output(crtReport(model, [...HEAD, 0x53, 0x54, 0x50]))]; // STP
}

function crtClear(model: DeckModel): DeckWrite[] {
  return [
    output(crtReport(model, [...HEAD, 0x43, 0x4c, 0x45, 0x00, 0x00, 0x00, 0xff])),
    ...crtCommit(model),
  ];
}

// -------------------------------------------------------------------- elgato

/** One write: report 0x02, command 0x07, 8-byte header, then 1016 image bytes. */
function elgatoImage(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  const size = packetSizeOf(model);
  const capacity = size - 8;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 0; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(size);
    data[0] = 0x02;
    data[1] = 0x07;
    data[2] = key & 0xff;
    data[3] = end === payload.length ? 0x01 : 0x00;
    data.writeUInt16LE(end - offset, 4);
    data.writeUInt16LE(page, 6);
    payload.copy(data, 8, offset, end);
    writes.push(output(data));
  }
  return writes;
}

/** Mini: report 0x02, command 0x01, 16-byte header, 1008 image bytes. */
function miniImage(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  const size = packetSizeOf(model);
  const capacity = size - 16;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 0; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(size);
    data[0] = 0x02;
    data[1] = 0x01;
    data[2] = page & 0xff;
    data[3] = 0x00;
    data[4] = end === payload.length ? 0x01 : 0x00;
    data[5] = key & 0xff;
    payload.copy(data, 16, offset, end);
    writes.push(output(data));
  }
  return writes;
}

/** 2017 deck: 8191-byte writes, 16-byte header, key numbers mirrored per row. */
function originalImage(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  const size = packetSizeOf(model);
  const capacity = size - 16;
  const writes: DeckWrite[] = [];
  const wireKey = mirrorKey(model, key);
  for (let offset = 0, page = 1; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(size);
    data[0] = 0x02;
    data[1] = 0x01;
    data[2] = page & 0xff;
    data[3] = 0x00;
    data[4] = end === payload.length ? 0x01 : 0x00;
    data[5] = (wireKey + 1) & 0xff;
    payload.copy(data, 16, offset, end);
    writes.push(output(data));
  }
  return writes;
}

/** The 2017 deck counts its keys from the right in every row. */
function mirrorKey(model: DeckModel, key: number): number {
  const cols = Math.max(1, model.cols);
  const column = key % cols;
  return key - column + (cols - 1 - column);
}

/** A feature report: report id, command, then its payload, zero padded. */
function featureReport(
  spec: { reportId: number; size: number },
  command: number,
  payload: number[] = [],
): DeckWrite {
  const data = Buffer.alloc(spec.size);
  data[0] = spec.reportId;
  data[1] = command;
  for (let index = 0; index < payload.length && index < spec.size - 2; index += 1) {
    data[2 + index] = payload[index] & 0xff;
  }
  return feature(data);
}

function featureWrites(family: DeckFamily, which: 'brightness' | 'reset', percent = 0): DeckWrite[] {
  const spec = family[which];
  if (!spec || spec.kind !== 'feature') return [];
  if (which === 'brightness') {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    // The Mini and the 2017 deck carry three magic bytes before the level.
    const payload = spec.size === 17 ? [0xaa, 0xd1, 0x01, value] : [value];
    return [featureReport(spec, spec.command, payload)];
  }
  return [featureReport(spec, spec.command)];
}

/**
 * Elgato reads its keys by polling one report. The deck also expects a blank
 * key-image stream on open, so a partial upload from an earlier run cannot
 * corrupt the first picture.
 */
function elgatoInit(model: DeckModel): DeckWrite[] {
  const blank = Buffer.alloc(packetSizeOf(model));
  blank[0] = 0x02;
  return [output(blank)];
}

// ---------------------------------------------------------------- public API

function guardKey(model: DeckModel, key: number): void {
  if (!Number.isInteger(key) || key < 0 || key >= model.displays) {
    throw new Error(`key ${key} has no screen on ${model.name}`);
  }
}

/** The first writes after opening: hello, and the stream reset. */
export function initWrites(model: DeckModel): DeckWrite[] {
  const family = familyOf(model);
  if (family.protocol === 'streamdock') return crtInit(model);
  return elgatoInit(model);
}

/** Brightness. A feature report on Elgato, a normal write on the Ajazz. */
export function brightnessWrites(model: DeckModel, percent: number): DeckWrite[] {
  const family = familyOf(model);
  if (family.brightness?.kind === 'crt') {
    return crtBrightness(model, percent);
  }
  return featureWrites(family, 'brightness', percent);
}

/** Shows the deck's own logo, so the panel is not left with old pictures. */
export function resetWrites(model: DeckModel): DeckWrite[] {
  const family = familyOf(model);
  if (family.reset?.kind === 'crt') return crtClear(model);
  return featureWrites(family, 'reset');
}

/** The image header plus one write per packet. */
export function imageWrites(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  guardKey(model, key);
  if (!payload.length) throw new Error('empty image');
  if (payload.length > 0xffff) throw new Error('image is too large for one key');
  const family = familyOf(model);
  if (family.protocol === 'streamdock') return crtImage(model, key, payload);
  if (family.protocol === 'elgato-mini') return miniImage(model, key, payload);
  if (family.protocol === 'elgato-original') return originalImage(model, key, payload);
  return elgatoImage(model, key, payload);
}

/** Elgato commits on the last chunk; the Ajazz needs an explicit "STP". */
export function commitWrites(model: DeckModel): DeckWrite[] {
  return familyOf(model).protocol === 'streamdock' ? crtCommit(model) : [];
}

/** Where the firmware and the serial number live, when the family has them. */
export function identityReads(model: DeckModel): {
  firmware: { reportId: number; offset: number; size: number } | null;
  serial: { reportId: number; offset: number; size: number } | null;
} {
  const family = familyOf(model);
  return { firmware: family.firmware, serial: family.serial };
}

export type DeckInput =
  | { type: 'key'; index: number; down: boolean }
  | { type: 'encoderPress'; index: number; down: boolean }
  | { type: 'encoderTwist'; index: number; delta: number };

/**
 * Reads one report from the Ajazz family. Returns null for anything that is
 * not a complete button or encoder report, so a stray byte can never fire a
 * sound.
 */
export function decodeDeckReport(data: Buffer | Uint8Array): DeckInput | null {
  if (!data || data.length < 11) return null;
  if (data[0] !== 0x41 || data[1] !== 0x43 || data[2] !== 0x4b) return null; // "ACK"

  const code = data[9];
  const state = data[10];
  const down = state !== 0;

  if (code >= 1 && code <= 6) return { type: 'key', index: code - 1, down };
  if (code === 0x25) return { type: 'key', index: 6, down };
  if (code === 0x30) return { type: 'key', index: 7, down };
  if (code === 0x31) return { type: 'key', index: 8, down };

  if (code === 0x33) return { type: 'encoderPress', index: 0, down };
  if (code === 0x35) return { type: 'encoderPress', index: 1, down };
  if (code === 0x34) return { type: 'encoderPress', index: 2, down };

  if (code === 0x90) return { type: 'encoderTwist', index: 0, delta: -1 };
  if (code === 0x91) return { type: 'encoderTwist', index: 0, delta: 1 };
  if (code === 0x50) return { type: 'encoderTwist', index: 1, delta: -1 };
  if (code === 0x51) return { type: 'encoderTwist', index: 1, delta: 1 };
  if (code === 0x60) return { type: 'encoderTwist', index: 2, delta: -1 };
  if (code === 0x61) return { type: 'encoderTwist', index: 2, delta: 1 };

  return null;
}

/**
 * Elgato expanded input report: 0x01, command 0x00, a little-endian length,
 * then one byte per key (1 = pressed). Every key comes in one report, so a
 * reader gets a list instead of a single event.
 */
function decodeElgato(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (data.length < 4 || data[0] !== 0x01 || data[1] !== 0x00) return [];
  const declared = data[2] | (data[3] << 8);
  const available = data.length - 4;
  const count = Math.min(model.keys, declared || available, available);
  const events: DeckInput[] = [];
  for (let index = 0; index < count; index += 1) {
    const state = data[4 + index];
    if (state !== 0x00 && state !== 0x01) continue;
    events.push({ type: 'key', index, down: state === 0x01 });
  }
  return events;
}

/** Mini input report: report 0x01, then one byte per key. */
function decodeMini(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (data.length < 2 || data[0] !== 0x01) return [];
  const count = Math.min(model.keys, data.length - 1);
  const events: DeckInput[] = [];
  for (let index = 0; index < count; index += 1) {
    const state = data[1 + index];
    if (state !== 0x00 && state !== 0x01) continue;
    events.push({ type: 'key', index, down: state === 0x01 });
  }
  return events;
}

/** 2017 deck input report: report 0x01, then one byte per key, mirrored per row. */
function decodeOriginal(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (data.length < 2 || data[0] !== 0x01) return [];
  const count = Math.min(model.keys, data.length - 1);
  const events: DeckInput[] = [];
  for (let index = 0; index < count; index += 1) {
    const state = data[1 + index];
    if (state !== 0x00 && state !== 0x01) continue;
    events.push({ type: 'key', index: mirrorKey(model, index), down: state === 0x01 });
  }
  return events;
}

/** Every input event in one report, for the model that is connected. */
export function decodeReports(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (!data || !data.length) return [];
  const family = familyOf(model);
  if (family.input === 'elgato-keys') return decodeElgato(model, data);
  if (family.input === 'elgato-mini-keys') return decodeMini(model, data);
  if (family.input === 'elgato-original-keys') return decodeOriginal(model, data);
  const input = decodeDeckReport(data);
  return input ? [input] : [];
}
