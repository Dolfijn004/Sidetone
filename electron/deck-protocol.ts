/**
 * The decks Sidetone can drive, and the wire format of each family.
 *
 * Two families are spoken here:
 *
 *   streamdock  Ajazz and Mirabox: report id 0, then a packet padded to 1024
 *               bytes that starts with 00 "CRT" 00 00 and a three letter
 *               command. The layout was read from an AKP03E on Windows.
 *
 *   elgato      Elgato Stream Deck MK.2 and its 15-key siblings (0x006d,
 *               0x0080, 0x00a5, 0x00b9): output report 0x02 with command 0x07,
 *               an 8-byte header and a 72x72 JPEG in 1024-byte writes.
 *               Brightness and reset are feature reports. The numbers come from
 *               Elgato's Stream Deck HID API reference and the
 *               python-elgato-streamdeck driver.
 *
 * A model the table does not know is never driven: `findDeckModel` returns null
 * and the caller reports what it saw instead of staying quiet.
 */

/** One deck family the app knows how to talk to. */
export type DeckProtocol = 'streamdock' | 'elgato';

/** The picture a model accepts on a key. */
export type DeckImage = {
  width: number;
  height: number;
  /** Turn the upright picture needs before it goes out. */
  rotation: 0 | 90 | 180 | 270;
  quality: number;
  format: 'jpeg';
};

/** One model, with everything the page and the wire need. */
export type DeckModel = {
  id: string;
  name: string;
  vendorId: number;
  productId: number;
  protocol: DeckProtocol;
  /** Addressable buttons, screens and side keys together. */
  keys: number;
  /** Buttons that show a picture; they are the first `displays` keys. */
  displays: number;
  /** Buttons without a screen, on the left of the keys. */
  side: number;
  encoders: number;
  /** Screen keys per row and the number of rows. */
  cols: number;
  rows: number;
  /** Bytes per output write, report id counted. */
  packetSize: number;
  image: DeckImage;
  /**
   * The interface that takes commands, when the device offers more than one.
   * `null` means "take the first interface that opens"; the MK.2 exposes the
   * same vendor page under several usages, so a fixed number is a trap.
   */
  control: { usagePage: number; usage: number } | null;
  /** Where the numbers come from. */
  source: string;
  note: string;
};

const AJAZZ_SOURCE = 'Measured on the AKP03E in this app (serial C771C7782A27).';
const ELGATO_SOURCE = "Elgato Stream Deck HID API and the python-elgato-streamdeck driver.";

export const DECK_MODELS: DeckModel[] = [
  {
    id: 'ajazz-akp03e',
    name: 'Ajazz Stream Dock AKP03E',
    vendorId: 0x0300,
    productId: 0x3002,
    protocol: 'streamdock',
    keys: 9,
    displays: 6,
    side: 3,
    encoders: 3,
    cols: 3,
    rows: 2,
    packetSize: 1024,
    image: { width: 64, height: 64, rotation: 90, quality: 88, format: 'jpeg' },
    control: { usagePage: 65440, usage: 1 },
    source: AJAZZ_SOURCE,
    note: 'The deck this app was built for.',
  },
  {
    id: 'elgato-mk2',
    name: 'Elgato Stream Deck MK.2',
    vendorId: 0x0fd9,
    productId: 0x0080,
    protocol: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    packetSize: 1024,
    image: { width: 72, height: 72, rotation: 180, quality: 88, format: 'jpeg' },
    control: null,
    source: ELGATO_SOURCE,
    note: 'Fifteen keys in five columns; the picture goes out upside down.',
  },
  {
    id: 'elgato-stream-deck-2019',
    name: 'Elgato Stream Deck (2019, MK.2 board)',
    vendorId: 0x0fd9,
    productId: 0x006d,
    protocol: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    packetSize: 1024,
    image: { width: 72, height: 72, rotation: 180, quality: 88, format: 'jpeg' },
    control: null,
    source: ELGATO_SOURCE,
    note: 'The 2019 15-key board. Many units sold as MK.2 report this id.',
  },
  {
    id: 'elgato-mk2-scissor',
    name: 'Elgato Stream Deck MK.2 (scissor keys)',
    vendorId: 0x0fd9,
    productId: 0x00a5,
    protocol: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    packetSize: 1024,
    image: { width: 72, height: 72, rotation: 180, quality: 88, format: 'jpeg' },
    control: null,
    source: ELGATO_SOURCE,
    note: 'The same 15-key deck with scissor switches.',
  },
  {
    id: 'elgato-mk2-module',
    name: 'Elgato Stream Deck 15-key module',
    vendorId: 0x0fd9,
    productId: 0x00b9,
    protocol: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    packetSize: 1024,
    image: { width: 72, height: 72, rotation: 180, quality: 88, format: 'jpeg' },
    control: null,
    source: ELGATO_SOURCE,
    note: 'The removable 15-key module.',
  },
];

/** Screen keys a state file can hold; the largest model has 15. */
export const SLOT_COUNT = 15;
export const SIDE_KEY_COUNT = 3;
export const ENCODER_COUNT = 3;

/** Vendors whose decks Sidetone might one day drive. A hit here is never silent. */
export const DECK_VENDORS: Record<number, string> = {
  0x0300: 'Ajazz',
  0x5548: 'Ajazz',
  0x5500: 'Mirabox',
  0x6602: 'Mirabox',
  0x6603: 'Mirabox',
  0x0fd9: 'Elgato',
};

/** Feature report ids an Elgato deck answers on. */
export const ELGATO_FIRMWARE_REPORT = 0x05;
export const ELGATO_SERIAL_REPORT = 0x06;

export function findDeckModel(vendorId: number, productId: number): DeckModel | null {
  return (
    DECK_MODELS.find((model) => model.vendorId === vendorId && model.productId === productId) ?? null
  );
}

export function modelById(id: unknown): DeckModel | null {
  return DECK_MODELS.find((model) => model.id === id) ?? null;
}

/** What the window needs about a model; nothing about USB or protocols. */
export type DeckModelInfo = {
  id: string;
  name: string;
  protocol: DeckProtocol;
  keys: number;
  displays: number;
  side: number;
  encoders: number;
  cols: number;
  rows: number;
  image: DeckImage;
};

export function modelInfo(model: DeckModel): DeckModelInfo {
  return {
    id: model.id,
    name: model.name,
    protocol: model.protocol,
    keys: model.keys,
    displays: model.displays,
    side: model.side,
    encoders: model.encoders,
    cols: model.cols,
    rows: model.rows,
    image: { ...model.image },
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
  const buffer = Buffer.alloc(1 + model.packetSize);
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
  for (let offset = 0; offset < payload.length; offset += model.packetSize) {
    const part = Buffer.alloc(1 + model.packetSize);
    payload.copy(part, 1, offset, Math.min(offset + model.packetSize, payload.length));
    writes.push(output(part));
  }
  return writes;
}

function crtCommit(model: DeckModel): DeckWrite[] {
  return [output(crtReport(model, [...HEAD, 0x53, 0x54, 0x50]))]; // STP
}

function crtClear(model: DeckModel, key?: number): DeckWrite[] {
  const target = typeof key === 'number' ? key + 1 : 0xff;
  return [
    output(crtReport(model, [...HEAD, 0x43, 0x4c, 0x45, 0x00, 0x00, 0x00, target])),
    ...crtCommit(model),
  ];
}

// -------------------------------------------------------------------- elgato

/** One write: report 0x02, command 0x07, 8-byte header, then 1016 image bytes. */
function elgatoImage(key: number, payload: Buffer): DeckWrite[] {
  const capacity = 1024 - 8;
  const writes: DeckWrite[] = [];
  for (let offset = 0, page = 0; offset < payload.length; offset += capacity, page += 1) {
    const end = Math.min(offset + capacity, payload.length);
    const data = Buffer.alloc(1024);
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

/** A 32-byte feature report: report id 0x03, a command, then its payload. */
function elgatoFeature(command: number, payload: number[] = []): DeckWrite {
  const data = Buffer.alloc(32);
  data[0] = 0x03;
  data[1] = command;
  for (let index = 0; index < payload.length && index < 30; index += 1) {
    data[2 + index] = payload[index] & 0xff;
  }
  return feature(data);
}

/**
 * Elgato reads its keys by polling one report. The deck also expects a blank
 * key-image stream on open, so a partial upload from an earlier run cannot
 * corrupt the first picture.
 */
function elgatoInit(): DeckWrite[] {
  const blank = Buffer.alloc(1024);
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
  return model.protocol === 'elgato' ? elgatoInit() : crtInit(model);
}

/** Brightness. A feature report on Elgato, a normal write on the Ajazz. */
export function brightnessWrites(model: DeckModel, percent: number): DeckWrite[] {
  if (model.protocol === 'elgato') {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    return [elgatoFeature(0x08, [value])];
  }
  return crtBrightness(model, percent);
}

/** Shows the deck's own logo, so the panel is not left with old pictures. */
export function resetWrites(model: DeckModel): DeckWrite[] {
  if (model.protocol === 'elgato') return [elgatoFeature(0x02)];
  return crtClear(model);
}

/** The image header plus one write per packet. */
export function imageWrites(model: DeckModel, key: number, payload: Buffer): DeckWrite[] {
  guardKey(model, key);
  if (!payload.length) throw new Error('empty image');
  if (payload.length > 0xffff) throw new Error('image is too large for one key');
  if (model.protocol === 'elgato') return elgatoImage(key, payload);
  return crtImage(model, key, payload);
}

/** Elgato commits on the last chunk; the Ajazz needs an explicit "STP". */
export function commitWrites(model: DeckModel): DeckWrite[] {
  return model.protocol === 'elgato' ? [] : crtCommit(model);
}

/** Blanks every key, or one key when `key` is given. */
export function clearWrites(model: DeckModel, key?: number): DeckWrite[] {
  if (model.protocol === 'elgato') {
    // The show-logo feature report clears every key at once; one key at a time
    // would need a 72x72 black JPEG, which the page paints over anyway.
    return typeof key === 'number' ? [] : [elgatoFeature(0x02)];
  }
  return crtClear(model, key);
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
 * Elgato input report: 0x01, command 0x00, a little-endian length, then one
 * byte per key (1 = pressed). Every key comes in one report, so a reader gets a
 * list instead of a single event.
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

/** Every input event in one report, for the model that is connected. */
export function decodeReports(model: DeckModel, data: Buffer | Uint8Array): DeckInput[] {
  if (!data || !data.length) return [];
  if (model.protocol === 'elgato') return decodeElgato(model, data);
  const input = decodeDeckReport(data);
  return input ? [input] : [];
}
