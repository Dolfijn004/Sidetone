/**
 * Every deck Sidetone can drive, grouped by protocol family.
 *
 * A family owns the wire format: report layout, packet size, image format,
 * brightness, reset, firmware and serial reads, and the input report. A model
 * only names its USB ids and its geometry. Adding a model is one entry in
 * `DECK_MODELS`; adding a protocol is one entry in `DECK_FAMILIES` plus its
 * encode/decode code in `deck-protocol.ts`.
 *
 * Sources are named per family and per model. Only the Ajazz AKP03E was tried
 * on hardware here (`tested: true`); every other entry rests on the vendor's
 * own documentation or on an open-source driver named in `source`.
 */

/** The wire format a family speaks. */
export type DeckProtocol = 'streamdock' | 'elgato' | 'elgato-mini' | 'elgato-original';

export type DeckImageFormat = 'jpeg' | 'bmp';

/** How a family sets brightness, shows its logo and reads its identity. */
export type DeckFeature =
  | { kind: 'crt' }
  | { kind: 'feature'; reportId: number; command: number; size: number }
  | null;

export type DeckFamily = {
  id: string;
  name: string;
  protocol: DeckProtocol;
  /** Bytes per output write, report id counted. */
  packetSize: number;
  imageFormat: DeckImageFormat;
  brightness: DeckFeature;
  reset: DeckFeature;
  firmware: { reportId: number; offset: number; size: number } | null;
  serial: { reportId: number; offset: number; size: number } | null;
  input: 'streamdock-ack' | 'elgato-keys' | 'elgato-mini-keys' | 'elgato-original-keys';
  /** The 2017 deck numbers its keys mirrored inside each row. */
  mirrorKeys: boolean;
  source: string;
};

const ELGATO_HID = 'Elgato Stream Deck HID API (docs.elgato.com/streamdeck/hid).';
const ELGATO_PY = 'python-elgato-streamdeck (MIT), devices/StreamDeck*.py.';
const MIRABOX_SDK = 'Mirabox StreamDock Device SDK (ProductIDs.py and the device classes).';
const OPEN_SOURCE_DECKS = 'OpenDeck device plugins and the DeckBridge device registry.';

export const DECK_FAMILIES: DeckFamily[] = [
  {
    id: 'streamdock',
    name: 'Ajazz / Mirabox Stream Dock (CRT packets)',
    protocol: 'streamdock',
    packetSize: 1024,
    imageFormat: 'jpeg',
    brightness: { kind: 'crt' },
    reset: { kind: 'crt' },
    firmware: null,
    serial: null,
    input: 'streamdock-ack',
    mirrorKeys: false,
    source: `${MIRABOX_SDK} ${OPEN_SOURCE_DECKS} The AKP03E layout was measured on this computer.`,
  },
  {
    id: 'elgato',
    name: 'Elgato expanded family (MK.2, XL, +, Neo, Pedal)',
    protocol: 'elgato',
    packetSize: 1024,
    imageFormat: 'jpeg',
    brightness: { kind: 'feature', reportId: 0x03, command: 0x08, size: 32 },
    reset: { kind: 'feature', reportId: 0x03, command: 0x02, size: 32 },
    firmware: { reportId: 0x05, offset: 6, size: 32 },
    serial: { reportId: 0x06, offset: 2, size: 32 },
    input: 'elgato-keys',
    mirrorKeys: false,
    source: `${ELGATO_HID} ${ELGATO_PY}`,
  },
  {
    id: 'elgato-mini',
    name: 'Elgato Mini family (legacy BMP protocol)',
    protocol: 'elgato-mini',
    packetSize: 1024,
    imageFormat: 'bmp',
    brightness: { kind: 'feature', reportId: 0x05, command: 0x55, size: 17 },
    reset: { kind: 'feature', reportId: 0x0b, command: 0x63, size: 17 },
    firmware: { reportId: 0xa1, offset: 5, size: 32 },
    serial: { reportId: 0x03, offset: 5, size: 32 },
    input: 'elgato-mini-keys',
    mirrorKeys: false,
    source: `${ELGATO_HID} (Stream Deck Mini, legacy protocol) ${ELGATO_PY}`,
  },
  {
    id: 'elgato-original',
    name: 'Elgato Stream Deck 2017 (BMP, 8191-byte writes)',
    protocol: 'elgato-original',
    packetSize: 8191,
    imageFormat: 'bmp',
    brightness: { kind: 'feature', reportId: 0x05, command: 0x55, size: 17 },
    reset: { kind: 'feature', reportId: 0x0b, command: 0x63, size: 17 },
    firmware: { reportId: 0x04, offset: 5, size: 17 },
    serial: { reportId: 0x03, offset: 5, size: 17 },
    input: 'elgato-original-keys',
    mirrorKeys: true,
    source: `${ELGATO_PY} (StreamDeckOriginal.py)`,
  },
];

/** The picture a model accepts on a key. */
export type DeckImage = {
  width: number;
  height: number;
  /** Turn the upright picture needs before it goes out, in degrees clockwise. */
  rotation: 0 | 90 | 180 | 270;
  quality: number;
};

/** One model: USB ids, geometry and the family that speaks to it. */
export type DeckModel = {
  id: string;
  name: string;
  vendorId: number;
  productId: number;
  family: string;
  /** Addressable buttons, screens and side keys together. */
  keys: number;
  /** Buttons that show a picture; they are the first `displays` keys. */
  displays: number;
  /** Buttons without a screen, on the left of the keys. */
  side: number;
  encoders: number;
  cols: number;
  rows: number;
  image: DeckImage;
  /** Bytes per write when the model differs from its family. */
  packetSize?: number;
  /** The interface that takes commands; null means "try the vendor page first". */
  control: { usagePage: number; usage: number } | null;
  /** True only when this model was tried on the real device. */
  tested: boolean;
  source: string;
  note: string;
};

const AJAZZ_SOURCE = 'Measured on the AKP03E in this app (serial C771C7782A27).';
const MIRABOX_MODEL_SOURCE = `${MIRABOX_SDK} ${OPEN_SOURCE_DECKS}`;

export const DECK_MODELS: DeckModel[] = [
  // ---------------------------------------------------------------- Ajazz
  {
    id: 'ajazz-akp03e',
    name: 'Ajazz Stream Dock AKP03E',
    vendorId: 0x0300,
    productId: 0x3002,
    family: 'streamdock',
    keys: 9,
    displays: 6,
    side: 3,
    encoders: 3,
    cols: 3,
    rows: 2,
    image: { width: 64, height: 64, rotation: 90, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: true,
    source: AJAZZ_SOURCE,
    note: 'The deck this app was built for.',
  },
  {
    id: 'ajazz-akp03',
    name: 'Ajazz AKP03',
    vendorId: 0x0300,
    productId: 0x3001,
    family: 'streamdock',
    keys: 9,
    displays: 6,
    side: 3,
    encoders: 3,
    cols: 3,
    rows: 2,
    image: { width: 60, height: 60, rotation: 0, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'Same shape as the AKP03E, with a smaller picture.',
  },
  {
    id: 'ajazz-akp03r',
    name: 'Ajazz AKP03R',
    vendorId: 0x0300,
    productId: 0x3003,
    family: 'streamdock',
    keys: 9,
    displays: 6,
    side: 3,
    encoders: 3,
    cols: 3,
    rows: 2,
    image: { width: 64, height: 64, rotation: 90, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'Revision 2 of the AKP03 with a 64 pixel picture.',
  },
  {
    id: 'ajazz-akp153e-2',
    name: 'Ajazz AKP153E (rev. 2)',
    vendorId: 0x0300,
    productId: 0x3010,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 95, height: 95, rotation: 90, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: OPEN_SOURCE_DECKS,
    note: 'Fifteen keys, 95 pixel pictures; a different board from the rev. 1.',
  },
  {
    id: 'ajazz-akp153r-2',
    name: 'Ajazz AKP153R (rev. 2)',
    vendorId: 0x0300,
    productId: 0x3011,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 90, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: OPEN_SOURCE_DECKS,
    note: 'Fifteen keys with a 112 pixel picture.',
  },

  // -------------------------------------------------------------- Mirabox
  {
    id: 'mirabox-293',
    name: 'Mirabox Stream Dock 293',
    vendorId: 0x5500,
    productId: 0x1001,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 100, height: 100, rotation: 180, quality: 88 },
    packetSize: 512,
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The first 293 board: 512-byte packets and a 100 pixel picture.',
  },
  {
    id: 'mirabox-293v3',
    name: 'Mirabox Stream Dock 293 V3',
    vendorId: 0x6603,
    productId: 0x1005,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The V3 board, with 1024-byte packets.',
  },
  {
    id: 'mirabox-293v3-en',
    name: 'Mirabox Stream Dock 293 V3 (EN)',
    vendorId: 0x6603,
    productId: 0x1006,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The English retail box of the 293 V3.',
  },
  {
    id: 'mirabox-293v25',
    name: 'Mirabox Stream Dock 293 V2.5',
    vendorId: 0x6603,
    productId: 0x1010,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The V2.5 board of the 293.',
  },
  {
    id: 'mirabox-293sv3',
    name: 'Mirabox Stream Dock 293S V3',
    vendorId: 0x6603,
    productId: 0x1014,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The 293S refresh on the V3 board.',
  },
  {
    id: 'mirabox-k1-pro',
    name: 'Mirabox K1 Pro',
    vendorId: 0x6603,
    productId: 0x1015,
    family: 'streamdock',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 64, height: 64, rotation: 0, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'Six keys in two rows of three.',
  },
  {
    id: 'mirabox-k1-pro-eu',
    name: 'Mirabox K1 Pro (EU)',
    vendorId: 0x6603,
    productId: 0x1019,
    family: 'streamdock',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 64, height: 64, rotation: 0, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The EU retail box of the K1 Pro.',
  },
  {
    id: 'mirabox-k1-pro-2',
    name: 'Mirabox K1 Pro (second id)',
    vendorId: 0x5548,
    productId: 0x1025,
    family: 'streamdock',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 64, height: 64, rotation: 0, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: MIRABOX_MODEL_SOURCE,
    note: 'The same K1 Pro under a second USB id.',
  },

  // ---------------------------------------------------------------- others
  {
    id: 'fifine-d6-2',
    name: 'Fifine AmpliGame D6 (rev. 2)',
    vendorId: 0x3142,
    productId: 0x0060,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: OPEN_SOURCE_DECKS,
    note: 'A 293 V3 board in a Fifine case.',
  },
  {
    id: 'uphere-293v3',
    name: 'upHere 293 V3',
    vendorId: 0x1200,
    productId: 0x2012,
    family: 'streamdock',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 112, height: 112, rotation: 180, quality: 88 },
    control: { usagePage: 0xffa0, usage: 1 },
    tested: false,
    source: OPEN_SOURCE_DECKS,
    note: 'A 293 V3 board sold by upHere.',
  },

  // ---------------------------------------------------------------- Elgato
  {
    id: 'elgato-mk2',
    name: 'Elgato Stream Deck MK.2',
    vendorId: 0x0fd9,
    productId: 0x0080,
    family: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 72, height: 72, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Fifteen keys in five columns; the picture goes out upside down.',
  },
  {
    id: 'elgato-stream-deck-2019',
    name: 'Elgato Stream Deck (2019, MK.2 board)',
    vendorId: 0x0fd9,
    productId: 0x006d,
    family: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 72, height: 72, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The 2019 15-key board. Many units sold as MK.2 report this id.',
  },
  {
    id: 'elgato-mk2-scissor',
    name: 'Elgato Stream Deck MK.2 (scissor keys)',
    vendorId: 0x0fd9,
    productId: 0x00a5,
    family: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 72, height: 72, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The same 15-key deck with scissor switches.',
  },
  {
    id: 'elgato-mk2-module',
    name: 'Elgato Stream Deck 15-key module',
    vendorId: 0x0fd9,
    productId: 0x00b9,
    family: 'elgato',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 72, height: 72, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The removable 15-key module.',
  },
  {
    id: 'elgato-xl',
    name: 'Elgato Stream Deck XL',
    vendorId: 0x0fd9,
    productId: 0x006c,
    family: 'elgato',
    keys: 32,
    displays: 32,
    side: 0,
    encoders: 0,
    cols: 8,
    rows: 4,
    image: { width: 96, height: 96, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Thirty-two keys in eight columns.',
  },
  {
    id: 'elgato-xl-2022',
    name: 'Elgato Stream Deck XL (2022)',
    vendorId: 0x0fd9,
    productId: 0x008f,
    family: 'elgato',
    keys: 32,
    displays: 32,
    side: 0,
    encoders: 0,
    cols: 8,
    rows: 4,
    image: { width: 96, height: 96, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The 2022 board of the XL, same layout.',
  },
  {
    id: 'elgato-module-32',
    name: 'Elgato Stream Deck 32-key module',
    vendorId: 0x0fd9,
    productId: 0x00ba,
    family: 'elgato',
    keys: 32,
    displays: 32,
    side: 0,
    encoders: 0,
    cols: 8,
    rows: 4,
    image: { width: 96, height: 96, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The removable 32-key module.',
  },
  {
    id: 'elgato-plus',
    name: 'Elgato Stream Deck +',
    vendorId: 0x0fd9,
    productId: 0x0084,
    family: 'elgato',
    keys: 8,
    displays: 8,
    side: 0,
    encoders: 4,
    cols: 4,
    rows: 2,
    image: { width: 120, height: 120, rotation: 0, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Eight keys and four dials; the touch strip is not driven yet.',
  },
  {
    id: 'elgato-plus-xl',
    name: 'Elgato Stream Deck + XL',
    vendorId: 0x0fd9,
    productId: 0x00c6,
    family: 'elgato',
    keys: 36,
    displays: 36,
    side: 0,
    encoders: 6,
    cols: 9,
    rows: 4,
    image: { width: 112, height: 112, rotation: 270, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Thirty-six keys and six dials; the picture needs a quarter turn the other way.',
  },
  {
    id: 'elgato-neo',
    name: 'Elgato Stream Deck Neo',
    vendorId: 0x0fd9,
    productId: 0x009a,
    family: 'elgato',
    keys: 8,
    displays: 8,
    side: 0,
    encoders: 0,
    cols: 4,
    rows: 2,
    image: { width: 96, height: 96, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Eight keys; the two touch sensors are not driven yet.',
  },
  {
    id: 'elgato-pedal',
    name: 'Elgato Stream Deck Pedal',
    vendorId: 0x0fd9,
    productId: 0x0086,
    family: 'elgato',
    keys: 3,
    displays: 0,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 1,
    image: { width: 0, height: 0, rotation: 0, quality: 88 },
    control: null,
    tested: false,
    source: `${ELGATO_PY} (StreamDeckPedal.py)`,
    note: 'Three pedals, no screen: each pedal plays its own sound.',
  },
  {
    id: 'elgato-mini',
    name: 'Elgato Stream Deck Mini',
    vendorId: 0x0fd9,
    productId: 0x0063,
    family: 'elgato-mini',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 80, height: 80, rotation: 90, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Six keys; this one wants a BMP picture turned a quarter turn.',
  },
  {
    id: 'elgato-mini-2022',
    name: 'Elgato Stream Deck Mini (2022)',
    vendorId: 0x0fd9,
    productId: 0x0090,
    family: 'elgato-mini',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 80, height: 80, rotation: 90, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'Same protocol as the first Mini.',
  },
  {
    id: 'elgato-mini-discord',
    name: 'Elgato Stream Deck Mini (Discord)',
    vendorId: 0x0fd9,
    productId: 0x00b3,
    family: 'elgato-mini',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 80, height: 80, rotation: 90, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The Discord edition of the Mini.',
  },
  {
    id: 'elgato-mini-module',
    name: 'Elgato Stream Deck 6-key module',
    vendorId: 0x0fd9,
    productId: 0x00b8,
    family: 'elgato-mini',
    keys: 6,
    displays: 6,
    side: 0,
    encoders: 0,
    cols: 3,
    rows: 2,
    image: { width: 80, height: 80, rotation: 90, quality: 88 },
    control: null,
    tested: false,
    source: ELGATO_HID,
    note: 'The removable 6-key module.',
  },
  {
    id: 'elgato-original',
    name: 'Elgato Stream Deck (2017)',
    vendorId: 0x0fd9,
    productId: 0x0060,
    family: 'elgato-original',
    keys: 15,
    displays: 15,
    side: 0,
    encoders: 0,
    cols: 5,
    rows: 3,
    image: { width: 72, height: 72, rotation: 180, quality: 88 },
    control: null,
    tested: false,
    source: `${ELGATO_PY} (StreamDeckOriginal.py)`,
    note: 'The first 15-key deck: a BMP picture in two parts.',
  },
];

/**
 * Decks that Sidetone recognises but does not drive yet. They are named in the
 * page and in the deck report, so a user never sees a silent "no deck".
 */
export type KnownDeck = { vendorId: number; productId: number; name: string; reason: string };

export const DECK_UNSUPPORTED: KnownDeck[] = [
  // AKP05 / N4 family: ten keys, a touch strip and a keepalive of its own.
  { vendorId: 0x0300, productId: 0x3004, name: 'Ajazz AKP05E', reason: 'AKP05 protocol' },
  { vendorId: 0x0300, productId: 0x3006, name: 'Ajazz AKP05', reason: 'AKP05 protocol' },
  { vendorId: 0x0300, productId: 0x3013, name: 'Ajazz AKP05E Pro', reason: 'AKP05 protocol' },
  { vendorId: 0x0300, productId: 0x3014, name: 'Ajazz AKP05CN Pro', reason: 'AKP05 protocol' },
  { vendorId: 0x0200, productId: 0x3001, name: 'Redragon SS552', reason: 'AKP05 protocol' },
  { vendorId: 0x6602, productId: 0x1001, name: 'Mirabox N4', reason: 'AKP05 protocol' },
  { vendorId: 0x6603, productId: 0x1007, name: 'Mirabox N4E', reason: 'AKP05 protocol' },
  { vendorId: 0x5548, productId: 0x1008, name: 'Mirabox N4 Pro', reason: 'AKP05 protocol' },
  { vendorId: 0x5548, productId: 0x1021, name: 'Mirabox N4 Pro E', reason: 'AKP05 protocol' },
  { vendorId: 0x5548, productId: 0x1004, name: 'VSDinside N4', reason: 'AKP05 protocol' },
  { vendorId: 0x5548, productId: 0x1023, name: 'VSDinside N4 Pro', reason: 'AKP05 protocol' },
  { vendorId: 0x0b00, productId: 0x1003, name: 'Mars Gaming MSD-PRO', reason: 'AKP05 protocol' },
  { vendorId: 0x1500, productId: 0x3002, name: 'Soomfon CN003', reason: 'AKP05 protocol' },
  { vendorId: 0x1500, productId: 0x3007, name: 'Streonor S10 Pro', reason: 'AKP05 protocol' },
  // Mirabox v1 boards: 512-byte packets and no key-up report.
  { vendorId: 0x5548, productId: 0x6670, name: 'Mirabox 293S', reason: 'v1 board without key-up' },
  { vendorId: 0x5548, productId: 0x6674, name: 'Ajazz AKP153', reason: 'v1 board without key-up' },
  {
    vendorId: 0x0300,
    productId: 0x1010,
    name: 'Ajazz AKP153E (rev. 1)',
    reason: 'v1 board without key-up',
  },
  {
    vendorId: 0x0300,
    productId: 0x1020,
    name: 'Ajazz AKP153R (rev. 1)',
    reason: 'v1 board without key-up',
  },
  {
    vendorId: 0x0b00,
    productId: 0x1000,
    name: 'Mars Gaming MSD-ONE',
    reason: 'v1 board without key-up',
  },
  { vendorId: 0x0c00, productId: 0x1000, name: 'Mad Dog GK150K', reason: 'v1 board without key-up' },
  { vendorId: 0x0a00, productId: 0x1001, name: 'Risemode Vision 01', reason: 'v1 board without key-up' },
  { vendorId: 0x0500, productId: 0x1001, name: 'TMICE Stream Controller', reason: 'v1 board without key-up' },
  // Other protocols.
  {
    vendorId: 0x2207,
    productId: 0x0019,
    name: 'Ulanzi Stream Controller D200',
    reason: 'Ulanzi page protocol',
  },
  {
    vendorId: 0x0fd9,
    productId: 0x00aa,
    name: 'Elgato Stream Deck Studio',
    reason: 'not documented by Elgato yet',
  },
];

/** Vendors whose decks Sidetone might one day drive. A hit here is never silent. */
export const DECK_VENDORS: Record<number, string> = {
  0x0fd9: 'Elgato',
  0x0300: 'Ajazz',
  0x5548: 'Ajazz / Mirabox',
  0x5500: 'Mirabox',
  0x6602: 'Mirabox',
  0x6603: 'Mirabox',
  0x2207: 'Ulanzi',
  0x3142: 'Fifine',
  0x1200: 'upHere',
  0x0b00: 'Mars Gaming',
  0x1500: 'Soomfon / Streonor',
  0x0200: 'Redragon',
  0x0c00: 'Mad Dog',
  0x0a00: 'Risemode',
  0x0500: 'TMICE',
};

export function familyById(id: string): DeckFamily | null {
  return DECK_FAMILIES.find((family) => family.id === id) ?? null;
}

export function findDeckModel(vendorId: number, productId: number): DeckModel | null {
  return (
    DECK_MODELS.find((model) => model.vendorId === vendorId && model.productId === productId) ?? null
  );
}

export function findKnownDeck(vendorId: number, productId: number): KnownDeck | null {
  return (
    DECK_UNSUPPORTED.find((deck) => deck.vendorId === vendorId && deck.productId === productId) ?? null
  );
}

export function modelById(id: unknown): DeckModel | null {
  return DECK_MODELS.find((model) => model.id === id) ?? null;
}
