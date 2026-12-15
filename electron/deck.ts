/**
 * The deck, for the main process.
 *
 * Sidetone only takes the deck when the user switches it on. The vendor app
 * ("Stream Dock AJAZZ" or the Elgato Stream Deck app) drives the same hardware,
 * so Sidetone checks for it first and steps back instead of fighting over the
 * device.
 *
 * A deck is looked up by its USB ids in `deck-families.ts`, which also says
 * which protocol family speaks to it. A deck from a known vendor that is not
 * driven is reported by name and id, never dropped in silence.
 *
 * `report()` builds the text behind the "Copy deck report" button: what HID
 * devices were seen, which model was chosen, and the first raw reports.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  actionForInput,
  addFolder,
  addPage,
  closeFolder,
  defaultDeckState,
  deckProfile,
  firstFreeKey,
  folderById,
  isControlKind,
  navigate,
  navPlanFor,
  normalizeDeckProfile,
  normalizeDeckState,
  normalizePage,
  openFolder,
  pageKeys,
  placeFolder,
  removeFolder,
  removePage,
  renameFolder,
  renamePage,
  selectPage,
  setControlSound,
  turnPage,
  visibleKeys,
  type DeckAction,
  type DeckControlKind,
  type DeckFolder,
  type DeckPage,
  type DeckProfile,
  type DeckState,
} from './deck-actions.js';
import type { DeckNavJob, DeckNavKey } from './deck-nav.js';
import {
  emptyHistory,
  historyInfo,
  redoStep,
  remember,
  undoStep,
  type DeckHistory,
} from './deck-history.js';
import {
  brightnessWrites,
  commitWrites,
  DECK_VENDORS,
  decodeReports,
  familyOf,
  findDeckModel,
  findKnownDeck,
  identityReads,
  imageWrites,
  initWrites,
  modelInfo,
  resetWrites,
  type DeckModel,
  type DeckModelInfo,
  type DeckWrite,
} from './deck-protocol.js';

export type DeckStatus = 'off' | 'busy' | 'missing' | 'unsupported' | 'connected' | 'error';

/** What the window shows about the deck. Small on purpose: it crosses IPC often. */
export type DeckSnapshot = {
  enabled: boolean;
  status: DeckStatus;
  message: string;
  device: { name: string; serial: string } | null;
  /** The model that governs the drawing and the key count; null until one is found. */
  model: DeckModelInfo | null;
  /** Every page of the board, in order, with its own six keys. */
  pages: DeckPage[];
  /** The page that is on the deck right now. */
  page: number;
  /** Every folder of the board, in the order the user made them. */
  folders: DeckFolder[];
  /** The folder that is open on the deck, or `''` when a page is shown. */
  openFolder: string;
  /** Sound id or `folder:<id>` per screen key of what the deck shows. */
  slots: string[];
  /** Screen keys that show a sound; the other screen keys are the navigation bar. */
  soundKeys: number;
  /** The navigation bar of the connected model, in fixed places on every page. */
  nav: DeckNavKey[];
  /** Sound id per side key, or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
  /** The last change that can be undone, and how many are kept. */
  undo: { label: string; count: number } | null;
  /** The change an undo took away, so it can be put back. */
  redo: { label: string; count: number } | null;
  /** The last thing that happened to the undo list, for the line on the page. */
  last: { label: string; kind: 'change' | 'undo' | 'redo'; seq: number } | null;
};

type HidDeviceInfo = {
  vendorId: number;
  productId: number;
  usagePage?: number;
  usage?: number;
  path?: string;
  serialNumber?: string;
  product?: string;
  manufacturer?: string;
  interface?: number;
  release?: number;
};

export type HidApi = {
  devices(): HidDeviceInfo[];
  HID: new (path: string) => HidHandle;
};

export type HidHandle = {
  write(data: Buffer): number;
  close(): void;
  on(event: 'data', listener: (data: Buffer) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  removeAllListeners(): void;
  /** Feature writes carry brightness and reset on an Elgato deck. */
  sendFeatureReport?(data: number[] | Buffer): number;
  /** Feature reads give the firmware and the serial number on an Elgato deck. */
  getFeatureReport?(reportId: number, length?: number): Buffer;
};

/** Programs that drive a deck. Sidetone leaves the deck alone while one runs. */
const VENDOR_PROCESSES: Record<number, string[]> = {
  0x0300: ['Stream Dock AJAZZ.exe', 'StreamDock.exe', 'StreamDock AJAZZ.exe'],
  0x0fd9: ['StreamDeck.exe', 'Elgato StreamDeck.exe', 'Elgato.StreamDeck.exe'],
};
const VENDOR_APP_NAME: Record<number, string> = {
  0x0300: 'Stream Dock app',
  0x0fd9: 'Elgato Stream Deck app',
};
const RETRY_MS = 15000;
const BRIGHTNESS = 80;
/** Raw reports kept for the deck report: enough to see a press, not a transcript. */
const REPORT_KEEP = 20;

const hex = (value: number): string => `0x${value.toString(16).padStart(4, '0')}`;
const reportHex = (data: Buffer | Uint8Array): string =>
  Array.from(data)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join(' ');

export type DeckOptions = {
  /** The app's data folder, so deck.json sits beside library.json. */
  userData: string;
  log(message: string): void;
  onState(snapshot: DeckSnapshot): void;
  onAction(action: DeckAction): void;
  /** A test can hand in its own HID module and its own vendor-app check. */
  hid?: HidApi | null;
  vendorRunning?: (vendorId?: number) => boolean;
  /** Shown at the top of the deck report; the app version from package.json. */
  appVersion?: string;
};

/** What the window can do with the pages of the board. */
export type DeckPageChange =
  | { type: 'select'; index: number }
  | { type: 'turn'; delta: number }
  | { type: 'add' }
  | { type: 'remove'; index?: number }
  | { type: 'rename'; index?: number; name: string }
  /** One press of the navigation bar, the same as a finger on the deck. */
  | { type: 'nav'; job: DeckNavJob };

/** What the window can do with the folders of the board. */
export type DeckFolderChange =
  | { type: 'add'; name?: string; slot?: number }
  | { type: 'rename'; id: string; name: string }
  | { type: 'remove'; id: string }
  | { type: 'open'; id: string }
  | { type: 'close' }
  /** Puts an existing folder on one key of the page that is on the deck. */
  | { type: 'place'; id: string; slot: number };

export type DeckController = {
  snapshot(): DeckSnapshot;
  setEnabled(enabled: boolean): DeckSnapshot;
  /** Points one key, side key or encoder at a sound, or at nothing. */
  setControl(kind: DeckControlKind, index: number, soundId: string): DeckSnapshot;
  selectSlot(slot: number): DeckSnapshot;
  /** Turns, picks, adds, removes or renames a page of the board. */
  changePage(change: DeckPageChange): DeckSnapshot;
  /** Makes, names, opens, places or deletes a folder of the board. */
  changeFolder(change: DeckFolderChange): DeckSnapshot;
  /** Replaces every page at once, after a board was brought over. */
  setPages(pages: DeckPage[]): DeckSnapshot;
  /** Puts the board back the way it was before the last change a user regrets. */
  undo(): DeckSnapshot;
  /** Puts back the change an undo took away. */
  redo(): DeckSnapshot;
  /** The pages and folders a profile keeps. */
  profile(): DeckProfile;
  /** Puts the pages and folders of a profile back, sounds included by id. */
  setProfile(profile: unknown): DeckSnapshot;
  /**
   * Feeds one report the way the device would. Only a live check needs this:
   * a finger on the deck is not always there, and the report is decoded by the
   * same code either way.
   */
  receive(data: Buffer): void;
  /** Shows one key image; `data` is a `data:image/jpeg;base64,…` string. */
  pushImage(slot: number, data: string): void;
  /** Drops the cached images, so the next push paints every key again. */
  invalidate(): void;
  /** The text behind the "Copy deck report" button. */
  report(): string;
  shutdown(): void;
};

/** What one control holds right now, so a clear can be told from a pick. */
function controlValue(state: DeckState, kind: DeckControlKind, index: number): string {
  if (kind === 'key') return pageKeys(state)[index] ?? '';
  if (kind === 'side') return state.side[index] ?? '';
  return state.encoders[index] ?? '';
}

/** The name a user reads in the undo line. */
function controlName(kind: DeckControlKind, index: number): string {
  if (kind === 'side') return `Side key ${index + 1}`;
  if (kind === 'encoder') return `Encoder ${index + 1}`;
  return `Key ${index + 1}`;
}

export function deckStatePath(userData: string): string {
  return path.join(userData, 'deck.json');
}

export function readDeckState(file: string): DeckState {
  try {
    return normalizeDeckState(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return defaultDeckState();
  }
}

function writeDeckState(file: string, state: DeckState): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temp, file);
  } catch {
    /* a lost deck.json only costs the layout, never the library */
  }
}

function loadHid(): HidApi | null {
  try {
    // Loaded on demand: without the module an app start stays just as fast,
    // and nothing breaks when it is missing.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('node-hid') as HidApi;
  } catch {
    return null;
  }
}

function vendorRunning(vendorId?: number): boolean {
  if (process.platform !== 'win32') return false;
  const vendors = vendorId === undefined ? Object.keys(VENDOR_PROCESSES).map(Number) : [vendorId];
  for (const vendor of vendors) {
    for (const name of VENDOR_PROCESSES[vendor] ?? []) {
      try {
        const out = execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/NH'], {
          encoding: 'utf8',
          timeout: 4000,
          windowsHide: true,
        });
        if (out.toLowerCase().includes(name.toLowerCase())) return true;
      } catch {
        /* no tasklist answer means no match */
      }
    }
  }
  return false;
}

/**
 * The order in which interfaces of one device are tried. A vendor page is the
 * one that takes commands; the keyboard and mouse pages reject them or belong
 * to the OS. When a model names its page, that page comes first.
 */
function interfaceRank(model: DeckModel, info: HidDeviceInfo): number {
  if (
    model.control &&
    info.usagePage === model.control.usagePage &&
    info.usage === model.control.usage
  ) {
    return 0;
  }
  if (typeof info.usagePage === 'number' && info.usagePage >= 0xff00) return 1;
  return 2;
}

export function createDeck(options: DeckOptions): DeckController {
  const file = deckStatePath(options.userData);
  let state = readDeckState(file);
  /** The boards before the last changes, kept in memory beside the file. */
  let history: DeckHistory = emptyHistory();
  let model: DeckModel | null = null;
  let device: HidHandle | null = null;
  let status: DeckStatus = state.enabled ? 'missing' : 'off';
  let message = state.enabled ? 'Looking for a deck…' : 'The deck is off.';
  let serial = '';
  let firmware = '';
  /** The interface that was opened, so a report shows which page answered. */
  let opened: { path: string; usagePage?: number; usage?: number } | null = null;
  let retry: NodeJS.Timeout | null = null;
  const shown = new Map<number, string>();
  /** Controls that are down right now, so a doubled report is not a new press. */
  const down = new Set<string>();
  /** The last look at the USB bus, for the deck report. */
  let scan: { at: string; devices: HidDeviceInfo[]; unknown: HidDeviceInfo[] } = {
    at: '',
    devices: [],
    unknown: [],
  };
  /** The first raw reports, in hex. A new session starts with an empty list. */
  let reports: string[] = [];
  let lastError = '';

  const counts = () => ({
    // A deck without a screen (the Pedal) still has keys that play a sound.
    keys: model ? model.displays || model.keys : 6,
    side: model ? model.side : 3,
    encoders: model ? model.encoders : 3,
  });

  // The bar never knows a model by name: the counts of the model that is
  // connected say how many keys it may use and where they sit. A job the user
  // placed by hand takes its key out of the bar, so it never sits twice.
  const nav = () => navPlanFor(state, { displays: counts().keys, side: counts().side });

  const snapshot = (): DeckSnapshot => {
    const info = historyInfo(history);
    return {
    enabled: state.enabled,
    status,
    message,
    device: model && status === 'connected' ? { name: model.name, serial } : null,
    model: model ? modelInfo(model) : null,
    pages: state.pages.map((page) => ({ name: page.name, keys: [...page.keys] })),
    page: state.page,
    folders: state.folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      sounds: [...folder.sounds],
    })),
    openFolder: state.openFolder,
    slots: [...visibleKeys(state)],
    soundKeys: nav().soundKeys,
    nav: nav().keys.map((key) => ({ ...key })),
    side: [...state.side],
    encoders: [...state.encoders],
    selected: state.selected,
    repeatMs: state.repeatMs,
    undo: info.undo,
    redo: info.redo,
    last: info.last,
    };
  };

  function emit(): void {
    options.onState(snapshot());
  }

  function persist(): void {
    writeDeckState(file, state);
  }

  /**
   * Keeps the board as it was before a change a user would want back. The whole
   * board is kept, so an undo puts the pages, the folders and the keys back in
   * one go, and the file is written whole either way.
   */
  function rememberChange(label: string, was: DeckState): void {
    history = remember(history, label, was);
  }

  /**
   * A change the deck made itself: written at once, every key painted again
   * (the page or the folder under them changed) and the window told.
   */
  function commit(next: DeckState, where: string): void {
    if (next === state) return;
    state = next;
    persist();
    shown.clear();
    options.log(`[deck] ${where}`);
    emit();
  }

  function scheduleRetry(): void {
    if (retry) clearTimeout(retry);
    if (!state.enabled) return;
    retry = setTimeout(() => {
      retry = null;
      connect();
    }, RETRY_MS);
    retry.unref?.();
  }

  function closeDevice(): void {
    const current = device;
    device = null;
    model = null;
    serial = '';
    firmware = '';
    opened = null;
    shown.clear();
    down.clear();
    if (!current) return;
    try {
      current.removeAllListeners();
      current.close();
    } catch {
      /* the device may already be gone */
    }
  }

  function writeAll(writes: DeckWrite[]): void {
    if (!device) return;
    for (const write of writes) {
      if (write.kind === 'feature') {
        const send = device.sendFeatureReport;
        if (!send) {
          options.log('[deck] this build cannot send feature reports; skipping brightness/reset');
          continue;
        }
        send.call(device, Array.from(write.data));
        continue;
      }
      device.write(write.data);
    }
  }

  function readFeature(
    spec: { reportId: number; offset: number; size: number } | null,
    label: string,
  ): string {
    const read = device?.getFeatureReport;
    if (!read || !spec) return '';
    try {
      const data = read.call(device, spec.reportId, spec.size);
      const text = Buffer.from(data)
        .subarray(spec.offset)
        .toString('utf8')
        .replace(/[^\x20-\x7e]/g, '')
        .trim();
      if (text) options.log(`[deck] ${label}: ${text}`);
      return text;
    } catch (error) {
      options.log(`[deck] ${label} read failed: ${(error as Error).message}`);
      return '';
    }
  }

  function handleInput(data: Buffer): void {
    if (reports.length < REPORT_KEEP) reports.push(reportHex(data));
    if (!model) return;
    const events = decodeReports(model, data);
    for (const input of events) {
      const action = actionForInput(input, state, counts());
      if (!action) continue;
      if (action.type === 'press') {
        if (down.has(action.control)) continue;
        down.add(action.control);
        options.log(`[deck] ${action.control} press`);
      } else if (action.type === 'release') {
        if (!down.delete(action.control)) continue;
        options.log(`[deck] ${action.control} release`);
      }
      if (action.type === 'select') {
        state = { ...state, selected: action.slot };
        persist();
        emit();
        continue;
      }
      if (action.type === 'page') {
        const next = turnPage(state, action.delta);
        if (next === state) continue;
        state = next;
        persist();
        // Every key of the new page needs its own picture again.
        shown.clear();
        options.log(`[deck] page ${state.page + 1}/${state.pages.length}: ${pageKeys(state).length} keys`);
        emit();
        continue;
      }
      if (action.type === 'nav') {
        const outcome = navigate(state, action.job);
        if (outcome.state !== state) {
          commit(outcome.state, `nav ${action.job} -> page ${outcome.state.page + 1}/${outcome.state.pages.length}`);
        }
        if (outcome.stopAll) options.onAction({ type: 'stopAll' });
        continue;
      }
      if (action.type === 'folder') {
        // A folder is opened by the key that holds it; back closes it again.
        commit(openFolder(state, action.folder), `folder open: ${folderById(state, action.folder)?.name ?? action.folder}`);
        continue;
      }
      if (action.type === 'stopAll') options.log('[deck] stop all');
      options.onAction(action);
    }
  }

  const checkVendor = options.vendorRunning ?? vendorRunning;

  function scanBus(hid: HidApi): {
    known: { model: DeckModel; info: HidDeviceInfo }[];
    unknown: HidDeviceInfo[];
  } {
    const known: { model: DeckModel; info: HidDeviceInfo }[] = [];
    const unknown: HidDeviceInfo[] = [];
    let devices: HidDeviceInfo[] = [];
    try {
      devices = hid.devices();
    } catch (error) {
      lastError = (error as Error).message;
      devices = [];
    }
    for (const info of devices) {
      if (typeof info.vendorId !== 'number' || typeof info.productId !== 'number') continue;
      const candidate = findDeckModel(info.vendorId, info.productId);
      if (candidate) known.push({ model: candidate, info });
      else if (DECK_VENDORS[info.vendorId]) unknown.push(info);
    }
    known.sort((a, b) => interfaceRank(a.model, a.info) - interfaceRank(b.model, b.info));
    scan = { at: new Date().toISOString(), devices, unknown };
    return { known, unknown };
  }

  function busMessage(unknown: HidDeviceInfo[]): string {
    const first = unknown[0];
    const vendor = DECK_VENDORS[first.vendorId] ?? 'unknown vendor';
    const known = findKnownDeck(first.vendorId, first.productId);
    const more = unknown.length > 1 ? ` and ${unknown.length - 1} more` : '';
    const what = known ? known.name : `${vendor} deck`;
    const why = known ? ` (${known.reason})` : '';
    return (
      `Found ${what} ${hex(first.vendorId)}:${hex(first.productId)}${more}${why}, ` +
      'but Sidetone does not drive that model yet. Copy the deck report on this page and send it.'
    );
  }

  function open(candidate: { model: DeckModel; info: HidDeviceInfo }): void {
    const hid = options.hid === undefined ? loadHid() : options.hid;
    if (!hid) throw new Error('the deck driver did not load');
    const handle = new hid.HID(candidate.info.path ?? '');
    handle.on('error', (error) => {
      options.log(`[deck] device error: ${error.message}`);
      closeDevice();
      status = 'error';
      message = 'The deck stopped answering. Unplug it and plug it back in.';
      emit();
      scheduleRetry();
    });
    handle.on('data', (data) => {
      try {
        handleInput(data);
      } catch (error) {
        options.log(`[deck] input failed: ${(error as Error).message}`);
      }
    });

    device = handle;
    model = candidate.model;
    opened = {
      path: candidate.info.path ?? '',
      usagePage: candidate.info.usagePage,
      usage: candidate.info.usage,
    };
    serial = (candidate.info.serialNumber ?? '').trim();
    writeAll(initWrites(candidate.model));
    writeAll(brightnessWrites(candidate.model, BRIGHTNESS));
    writeAll(resetWrites(candidate.model));
    const identity = identityReads(candidate.model);
    firmware = readFeature(identity.firmware, 'firmware');
    if (!serial) {
      const fromDeck = readFeature(identity.serial, 'serial');
      if (fromDeck) serial = fromDeck;
    }
    shown.clear();
    status = 'connected';
    message = `${candidate.model.name} is ready.`;
    options.log(
      `[deck] connected: ${candidate.model.name} ${hex(candidate.model.vendorId)}:${hex(
        candidate.model.productId,
      )} ${serial}`,
    );
    emit();
  }

  function connect(): void {
    if (retry) {
      clearTimeout(retry);
      retry = null;
    }
    if (!state.enabled) {
      status = 'off';
      message = 'The deck is off.';
      emit();
      return;
    }

    const hid = options.hid === undefined ? loadHid() : options.hid;
    if (!hid) {
      closeDevice();
      status = 'error';
      message = 'The deck driver did not load. Reinstall Sidetone to fix it.';
      options.log('[deck] node-hid did not load');
      emit();
      return;
    }

    const { known, unknown } = scanBus(hid);
    if (!known.length) {
      closeDevice();
      reports = [];
      if (unknown.length) {
        status = 'unsupported';
        message = busMessage(unknown);
        options.log(`[deck] unsupported: ${hex(unknown[0].vendorId)}:${hex(unknown[0].productId)}`);
      } else {
        status = 'missing';
        message = 'No deck found. Plug it in and Sidetone tries again in a moment.';
      }
      emit();
      scheduleRetry();
      return;
    }

    const vendor = known[0].model.vendorId;
    if (checkVendor(vendor)) {
      closeDevice();
      status = 'busy';
      message = `The ${
        VENDOR_APP_NAME[vendor] ?? 'deck app'
      } is using this deck. Close it and Sidetone takes over.`;
      options.log('[deck] busy: the vendor app is running');
      emit();
      scheduleRetry();
      return;
    }

    let opened = false;
    for (const candidate of known) {
      try {
        open(candidate);
        opened = true;
        break;
      } catch (error) {
        lastError = (error as Error).message;
        options.log(
          `[deck] open failed for ${hex(candidate.info.vendorId)}:${hex(candidate.info.productId)} ` +
            `usage ${candidate.info.usagePage ?? '?'}/${candidate.info.usage ?? '?'}: ${lastError}`,
        );
        closeDevice();
      }
    }
    if (opened) return;

    status = 'error';
    message =
      'The deck was found but could not be opened. Close the vendor app (also from the tray) and try again.';
    emit();
    scheduleRetry();
  }

  function pushImage(slot: number, data: string): void {
    if (status !== 'connected' || !device || !model) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= model.displays) return;
    if (shown.get(slot) === data) return;

    const comma = data.indexOf(',');
    if (!data.startsWith('data:') || comma < 0) return;
    let jpeg: Buffer;
    try {
      jpeg = Buffer.from(data.slice(comma + 1), 'base64');
    } catch {
      return;
    }
    if (!jpeg.length) return;

    try {
      writeAll(imageWrites(model, slot, jpeg));
      writeAll(commitWrites(model));
      shown.set(slot, data);
    } catch (error) {
      options.log(`[deck] image for key ${slot + 1} failed: ${(error as Error).message}`);
    }
  }

  function report(): string {
    // Electron knows the Windows build; plain Node (a test) only has the kernel.
    const systemVersion =
      (process as NodeJS.Process & { getSystemVersion?: () => string }).getSystemVersion?.() ??
      os.release();
    const lines = [
      'Sidetone deck report',
      `Created: ${new Date().toISOString()}`,
      `App: ${options.appVersion ?? 'unknown'}`,
      `OS: ${process.platform} ${process.arch} (${systemVersion})`,
      `Status: ${status}`,
      `Message: ${message}`,
      `Model: ${model ? `${model.name} (${model.id})` : 'none chosen'}`,
      `Family: ${model ? `${familyOf(model).name} (${model.family})` : 'none'}`,
      `Model USB: ${model ? `${hex(model.vendorId)}:${hex(model.productId)}` : 'none'}`,
      `Tried on hardware: ${model ? (model.tested ? 'yes' : 'no') : 'none'}`,
      `Serial: ${serial || 'none'}`,
      `Firmware: ${firmware || 'not read'}`,
      `Opened: ${
        opened
          ? `${opened.path || 'no path'} (usage ${
              typeof opened.usagePage === 'number' ? hex(opened.usagePage) : '?'
            }/${typeof opened.usage === 'number' ? hex(opened.usage) : '?'})`
          : 'nothing'
      }`,
      `Vendor app running: ${checkVendor() ? 'yes' : 'no'}`,
      `Last open error: ${lastError || 'none'}`,
      `USB scan: ${scan.at || 'not yet'}`,
      '',
      `All HID devices (${scan.devices.length}):`,
    ];
    if (!scan.devices.length) lines.push('(none reported)');
    for (const info of scan.devices) {
      const tags = [
        `usage ${
          typeof info.usagePage === 'number' ? hex(info.usagePage) : '?'
        }/${typeof info.usage === 'number' ? hex(info.usage) : '?'}`,
        info.interface === undefined ? '' : `iface ${info.interface}`,
        info.product ? `"${info.product}"` : '',
        info.manufacturer ? `by ${info.manufacturer}` : '',
        info.serialNumber ? `serial ${info.serialNumber}` : '',
        info.path ? `path ${info.path}` : '',
      ].filter(Boolean);
      lines.push(`- ${hex(info.vendorId)}:${hex(info.productId)} ${tags.join(', ')}`);
    }
    if (scan.unknown.length) {
      lines.push('', `Not driven yet (${scan.unknown.length}):`);
      for (const info of scan.unknown) {
        const vendor = DECK_VENDORS[info.vendorId] ?? 'unknown vendor';
        lines.push(`- ${vendor} ${hex(info.vendorId)}:${hex(info.productId)}`);
      }
    }
    lines.push('', `First HID reports (${reports.length}), hex:`);
    if (!reports.length) lines.push('(none yet: press a key on the deck)');
    for (const entry of reports) lines.push(`- ${entry}`);
    return lines.join('\n');
  }

  if (state.enabled) {
    // The window is not open yet, so paint on the first chance we get.
    setTimeout(connect, 0);
  }

  return {
    snapshot,
    setEnabled(enabled: boolean): DeckSnapshot {
      if (state.enabled === enabled) {
        // Asking again while it is already on means "look once more".
        if (enabled && status !== 'connected') connect();
        return snapshot();
      }
      state = { ...state, enabled };
      persist();
      options.log(`[deck] ${enabled ? 'enabled' : 'disabled'}`);
      if (enabled) {
        status = 'missing';
        message = 'Looking for a deck…';
        connect();
      } else {
        if (retry) {
          clearTimeout(retry);
          retry = null;
        }
        closeDevice();
        status = 'off';
        message = 'The deck is off.';
        emit();
      }
      return snapshot();
    },
    setControl(kind: DeckControlKind, index: number, soundId: string): DeckSnapshot {
      if (!isControlKind(kind)) return snapshot();
      const next = setControlSound(state, kind, index, soundId);
      if (next === state) return snapshot();
      // Emptying a control that held something is the one pick worth an undo.
      if (controlValue(state, kind, index) && !soundId) {
        rememberChange(`${controlName(kind, index)} cleared`, state);
      }
      state = next;
      persist();
      // A screen key only needs a repaint; the other controls show no picture.
      if (kind === 'key') shown.delete(index);
      emit();
      return snapshot();
    },
    receive(data: Buffer): void {
      try {
        handleInput(data);
      } catch (error) {
        options.log(`[deck] input failed: ${(error as Error).message}`);
      }
    },
    selectSlot(slot: number): DeckSnapshot {
      const limit = Math.max(1, counts().keys);
      const next = Math.min(limit - 1, Math.max(0, Math.trunc(slot)));
      if (next === state.selected) return snapshot();
      state = { ...state, selected: next };
      persist();
      emit();
      return snapshot();
    },
    changePage(change: DeckPageChange): DeckSnapshot {
      const before = state;
      const kind = (change ?? {}) as Partial<DeckPageChange> & { index?: number; job?: unknown };
      let label = '';
      if (kind.type === 'select') state = selectPage(state, Number(kind.index ?? 0));
      else if (kind.type === 'turn') state = turnPage(state, Number(kind.delta ?? 1));
      else if (kind.type === 'add') state = addPage(state);
      else if (kind.type === 'remove') {
        const index = Math.min(state.pages.length - 1, Math.max(0, Math.trunc(Number(kind.index ?? state.page))));
        const gone = state.pages[index]?.name ?? '';
        state = removePage(state, Number(kind.index ?? state.page));
        // The last page cannot go, so only a real removal is worth an undo.
        if (state !== before) label = `Page '${gone}' deleted`;
      } else if (kind.type === 'rename') {
        const index = Math.min(state.pages.length - 1, Math.max(0, Math.trunc(Number(kind.index ?? state.page))));
        const was = state.pages[index]?.name ?? '';
        state = renamePage(state, Number(kind.index ?? state.page), String(kind.name ?? ''));
        if (state !== before) label = `Page '${was}' renamed to '${state.pages[index]?.name ?? ''}'`;
      } else if (kind.type === 'nav') {
        // The same press as a finger on the deck: page back, page on, back.
        const outcome = navigate(state, kind.job as DeckNavJob);
        if (outcome.stopAll) options.onAction({ type: 'stopAll' });
        state = outcome.state;
      }
      if (state === before) return snapshot();
      if (label) rememberChange(label, before);
      persist();
      shown.clear();
      options.log(`[deck] page ${state.page + 1}/${state.pages.length}: ${state.pages[state.page].name}`);
      emit();
      return snapshot();
    },
    changeFolder(change: DeckFolderChange): DeckSnapshot {
      const before = state;
      const kind = (change ?? {}) as Partial<DeckFolderChange> & { id?: unknown; name?: unknown; slot?: unknown };
      const id = typeof kind.id === 'string' ? kind.id : '';
      let label = '';
      if (kind.type === 'add') {
        state = addFolder(state, String(kind.name ?? ''));
        if (state !== before) {
          // A new folder takes the first free key of the page, so it can be
          // opened from the deck straight away. A full page leaves it in the
          // list, where the picker of any key can still place it.
          const folder = state.folders[state.folders.length - 1];
          const wanted = Number(kind.slot);
          const slot = Number.isInteger(wanted) && wanted >= 0 ? wanted : firstFreeKey(state, nav().soundKeys);
          if (folder && slot >= 0 && slot < nav().soundKeys) state = placeFolder(state, folder.id, slot);
        }
      } else if (kind.type === 'rename') {
        state = renameFolder(state, id, String(kind.name ?? ''));
      } else if (kind.type === 'remove') {
        const gone = folderById(state, id)?.name ?? '';
        state = removeFolder(state, id);
        if (state !== before) label = `Folder '${gone}' deleted`;
      } else if (kind.type === 'open') {
        state = openFolder(state, id);
      } else if (kind.type === 'close') {
        state = closeFolder(state);
      } else if (kind.type === 'place') {
        const slot = Math.trunc(Number(kind.slot));
        if (Number.isInteger(slot) && slot >= 0 && slot < nav().soundKeys) {
          state = placeFolder(state, id, slot);
        }
      }
      if (state === before) return snapshot();
      if (label) rememberChange(label, before);
      persist();
      shown.clear();
      options.log(
        `[deck] folder ${state.openFolder ? `open: ${folderById(state, state.openFolder)?.name ?? ''}` : 'closed'}` +
          ` (${state.folders.length} folders)`,
      );
      emit();
      return snapshot();
    },
    profile(): DeckProfile {
      return deckProfile(state);
    },
    setProfile(profile: unknown): DeckSnapshot {
      const next = normalizeDeckProfile(profile);
      if (!next) return snapshot();
      state = normalizeDeckState({
        ...state,
        pages: next.pages,
        page: next.page,
        folders: next.folders,
        openFolder: next.openFolder,
      });
      persist();
      shown.clear();
      options.log(`[deck] profile restored: ${state.pages.length} pages, ${state.folders.length} folders`);
      emit();
      return snapshot();
    },
    setPages(pages: DeckPage[]): DeckSnapshot {
      const list = Array.isArray(pages) && pages.length ? pages : [normalizePage({}, 0)];
      const before = state;
      const next = normalizeDeckState({ ...state, pages: list, page: 0 });
      // A board brought over replaces the pages, so the old ones are kept whole.
      if (JSON.stringify(next.pages) !== JSON.stringify(before.pages)) {
        rememberChange('Board brought over', before);
      }
      state = next;
      persist();
      shown.clear();
      emit();
      return snapshot();
    },
    undo(): DeckSnapshot {
      const step = undoStep(history, state);
      if (!step) return snapshot();
      history = step.history;
      state = step.state;
      persist();
      shown.clear();
      options.log(`[deck] undo: ${step.label}`);
      emit();
      return snapshot();
    },
    redo(): DeckSnapshot {
      const step = redoStep(history, state);
      if (!step) return snapshot();
      history = step.history;
      state = step.state;
      persist();
      shown.clear();
      options.log(`[deck] redo: ${step.label}`);
      emit();
      return snapshot();
    },
    pushImage,
    invalidate(): void {
      shown.clear();
    },
    report,
    shutdown(): void {
      if (retry) {
        clearTimeout(retry);
        retry = null;
      }
      closeDevice();
    },
  };
}
