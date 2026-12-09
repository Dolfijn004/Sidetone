/**
 * Wire format for the AKP03 family of stream decks.
 *
 * Every report is one HID write of 1025 bytes: a 0x00 report id, then a packet
 * padded to 1024 bytes. The first nine bytes of a packet name the command:
 *
 *   00 "CRT" 00 00 "DIS"                 hello
 *   00 "CRT" 00 00 "LIG" 00 00 00 00     hello, brightness follows later
 *   00 "CRT" 00 00 "LIG" 00 00 <0..100>  brightness
 *   00 "CRT" 00 00 "BAT" 00 00 <len> <k> image header, then the JPEG in 1024-byte parts
 *   00 "CRT" 00 00 "STP"                 show the images sent since the last "STP"
 *   00 "CRT" 00 00 "CLE" 00 00 00 <k>    blank one key, or 0xff for all keys
 *
 * The deck talks back with reports that start with "ACK": byte 9 is the control
 * and byte 10 is its state (1 = down, 0 = up).
 *
 * The layout was read from the device on Windows. Some of the numbers also appear
 * in public protocol notes for this hardware; no third-party source code is copied
 * into this file.
 */

/** One deck family the app knows how to drive. */
export type DeckModel = {
  id: string;
  name: string;
  vendorId: number;
  productId: number;
  /** Addressable buttons, displays included. */
  keys: number;
  /** Buttons that can show an image; they are the first `displays` keys. */
  displays: number;
  encoders: number;
  /** Bytes per packet, after the report id. */
  packetSize: number;
  /** What the panel accepts: a square JPEG, turned before it is sent. */
  image: { width: number; height: number; rotation: number; quality: number };
  /** The interface that takes commands; the same device also offers a keyboard. */
  control: { usagePage: number; usage: number };
};

export const DECK_MODELS: DeckModel[] = [
  {
    id: 'ajazz-akp03e',
    name: 'Ajazz Stream Dock AKP03E',
    vendorId: 0x0300,
    productId: 0x3002,
    keys: 9,
    displays: 6,
    encoders: 3,
    packetSize: 1024,
    image: { width: 64, height: 64, rotation: 90, quality: 88 },
    control: { usagePage: 65440, usage: 1 },
  },
];

/** Six screens, three side buttons and three encoders is what the layout uses. */
export const SLOT_COUNT = 6;
export const SIDE_KEY_COUNT = 3;
export const ENCODER_COUNT = 3;

export function findDeckModel(vendorId: number, productId: number): DeckModel | null {
  return DECK_MODELS.find((model) => model.vendorId === vendorId && model.productId === productId) ?? null;
}

/** One HID write: report id 0, then the packet padded to the model's packet size. */
function report(model: DeckModel, bytes: number[]): Buffer {
  const buffer = Buffer.alloc(1 + model.packetSize);
  for (let index = 0; index < bytes.length && index < buffer.length; index += 1) {
    buffer[index] = bytes[index] & 0xff;
  }
  return buffer;
}

const HEAD = [0x00, 0x43, 0x52, 0x54, 0x00, 0x00]; // 00 "CRT" 00 00

export function initReports(model: DeckModel): Buffer[] {
  return [
    report(model, [...HEAD, 0x44, 0x49, 0x53]), // DIS
    report(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, 0x00, 0x00]), // LIG
  ];
}

export function brightnessReport(model: DeckModel, percent: number): Buffer {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return report(model, [...HEAD, 0x4c, 0x49, 0x47, 0x00, 0x00, value]);
}

/** The image header plus one report per 1024 bytes of JPEG. */
export function imageReports(model: DeckModel, key: number, jpeg: Buffer): Buffer[] {
  if (!Number.isInteger(key) || key < 0 || key >= model.displays) {
    throw new Error(`key ${key} has no screen on ${model.name}`);
  }
  if (!jpeg.length) throw new Error('empty image');
  if (jpeg.length > 0xffff) throw new Error('image is too large for one key');

  const reports = [
    report(model, [
      ...HEAD,
      0x42,
      0x41,
      0x54,
      0x00,
      0x00, // "BAT" 00 00
      (jpeg.length >> 8) & 0xff,
      jpeg.length & 0xff,
      key + 1,
    ]),
  ];
  for (let offset = 0; offset < jpeg.length; offset += model.packetSize) {
    const part = Buffer.alloc(1 + model.packetSize);
    jpeg.copy(part, 1, offset, Math.min(offset + model.packetSize, jpeg.length));
    reports.push(part);
  }
  return reports;
}

export function commitReport(model: DeckModel): Buffer {
  return report(model, [...HEAD, 0x53, 0x54, 0x50]); // STP
}

/** Blanks every key, or one key when `key` is given. */
export function clearReports(model: DeckModel, key?: number): Buffer[] {
  const target = typeof key === 'number' ? key + 1 : 0xff;
  return [report(model, [...HEAD, 0x43, 0x4c, 0x45, 0x00, 0x00, 0x00, target]), commitReport(model)];
}

export type DeckInput =
  | { type: 'key'; index: number; down: boolean }
  | { type: 'encoderPress'; index: number; down: boolean }
  | { type: 'encoderTwist'; index: number; delta: number };

/**
 * Reads one report from the deck. Returns null for anything that is not a
 * complete button or encoder report, so a stray byte can never fire a sound.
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
