/**
 * The deck, for the main process.
 *
 * Sidetone only takes the deck when the user switches it on. The vendor app
 * ("Stream Dock AJAZZ") drives the same hardware, so Sidetone checks for it first
 * and steps back instead of fighting over the device.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  actionForInput,
  defaultDeckState,
  isControlKind,
  normalizeDeckState,
  setControlSound,
  type DeckAction,
  type DeckControlKind,
  type DeckState,
} from './deck-actions.js';
import {
  brightnessReport,
  clearReports,
  commitReport,
  decodeDeckReport,
  findDeckModel,
  imageReports,
  initReports,
  SLOT_COUNT,
  type DeckModel,
} from './deck-protocol.js';

export type DeckStatus = 'off' | 'busy' | 'missing' | 'connected' | 'error';

/** What the window shows about the deck. Small on purpose: it crosses IPC often. */
export type DeckSnapshot = {
  enabled: boolean;
  status: DeckStatus;
  message: string;
  device: { name: string; serial: string } | null;
  /** Sound id per screen key, or `''` for a free slot. */
  slots: string[];
  /** Sound id per side key, or `''` for its normal job. */
  side: string[];
  /** Sound id per encoder press, or `''` for its normal job. */
  encoders: string[];
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
};

type HidDeviceInfo = {
  vendorId: number;
  productId: number;
  usagePage?: number;
  usage?: number;
  path?: string;
  serialNumber?: string;
  product?: string;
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
};

/** Programs that drive this deck. Sidetone leaves the deck alone while one runs. */
const VENDOR_PROCESSES = ['Stream Dock AJAZZ.exe', 'StreamDock.exe', 'StreamDock AJAZZ.exe'];
const RETRY_MS = 15000;
const BRIGHTNESS = 80;

export type DeckOptions = {
  /** The app's data folder, so deck.json sits beside library.json. */
  userData: string;
  log(message: string): void;
  onState(snapshot: DeckSnapshot): void;
  onAction(action: DeckAction): void;
  /** A test can hand in its own HID module and its own vendor-app check. */
  hid?: HidApi | null;
  vendorRunning?: () => boolean;
};

export type DeckController = {
  snapshot(): DeckSnapshot;
  setEnabled(enabled: boolean): DeckSnapshot;
  /** Points one key, side key or encoder at a sound, or at nothing. */
  setControl(kind: DeckControlKind, index: number, soundId: string): DeckSnapshot;
  selectSlot(slot: number): DeckSnapshot;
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
  shutdown(): void;
};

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

function vendorRunning(): boolean {
  if (process.platform !== 'win32') return false;
  for (const name of VENDOR_PROCESSES) {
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
  return false;
}

export function createDeck(options: DeckOptions): DeckController {
  const file = deckStatePath(options.userData);
  let state = readDeckState(file);
  let model: DeckModel | null = null;
  let device: HidHandle | null = null;
  let status: DeckStatus = state.enabled ? 'missing' : 'off';
  let message = state.enabled ? 'Looking for a deck…' : 'The deck is off.';
  let serial = '';
  let retry: NodeJS.Timeout | null = null;
  const shown = new Map<number, string>();
  /** Controls that are down right now, so a doubled report is not a new press. */
  const down = new Set<string>();

  const snapshot = (): DeckSnapshot => ({
    enabled: state.enabled,
    status,
    message,
    device: model && status === 'connected' ? { name: model.name, serial } : null,
    slots: [...state.slots],
    side: [...state.side],
    encoders: [...state.encoders],
    selected: state.selected,
    repeatMs: state.repeatMs,
  });

  function emit(): void {
    options.onState(snapshot());
  }

  function persist(): void {
    writeDeckState(file, state);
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

  function writeAll(reports: Buffer[]): void {
    if (!device) return;
    for (const report of reports) device.write(report);
  }

  function handleInput(data: Buffer): void {
    const input = decodeDeckReport(data);
    if (!input) return;
    const action = actionForInput(input, state);
    if (!action) return;
    if (action.type === 'press') {
      if (down.has(action.control)) return;
      down.add(action.control);
      options.log(`[deck] ${action.control} press`);
    } else if (action.type === 'release') {
      if (!down.delete(action.control)) return;
      options.log(`[deck] ${action.control} release`);
    }
    if (action.type === 'select') {
      state = { ...state, selected: action.slot };
      persist();
      emit();
      return;
    }
    if (action.type === 'stopAll') options.log('[deck] stop all');
    options.onAction(action);
  }

  const checkVendor = options.vendorRunning ?? vendorRunning;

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

    if (checkVendor()) {
      closeDevice();
      status = 'busy';
      message = 'The Stream Dock app is using this deck. Close it and Sidetone takes over.';
      options.log('[deck] busy: the vendor app is running');
      emit();
      scheduleRetry();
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

    let found: { model: DeckModel; info: HidDeviceInfo } | null = null;
    try {
      for (const info of hid.devices()) {
        const candidate = findDeckModel(info.vendorId, info.productId);
        if (!candidate) continue;
        const control = candidate.control;
        if (info.usagePage !== control.usagePage || info.usage !== control.usage) continue;
        found = { model: candidate, info };
        break;
      }
    } catch {
      found = null;
    }

    if (!found) {
      closeDevice();
      status = 'missing';
      message = 'No deck found. Plug it in and Sidetone tries again in a moment.';
      emit();
      scheduleRetry();
      return;
    }

    try {
      const handle = new hid.HID(found.info.path ?? '');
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
      model = found.model;
      serial = (found.info.serialNumber ?? '').trim();
      writeAll(initReports(found.model));
      writeAll([brightnessReport(found.model, BRIGHTNESS)]);
      writeAll(clearReports(found.model));
      shown.clear();
      status = 'connected';
      message = `${found.model.name} is ready.`;
      options.log(`[deck] connected: ${found.model.name} ${serial}`);
      emit();
    } catch (error) {
      closeDevice();
      status = 'error';
      message = 'The deck could not be opened. Close the Stream Dock app and try again.';
      options.log(`[deck] open failed: ${(error as Error).message}`);
      emit();
    }
  }

  function pushImage(slot: number, data: string): void {
    if (status !== 'connected' || !device || !model) return;
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return;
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
      writeAll(imageReports(model, slot, jpeg));
      writeAll([commitReport(model)]);
      shown.set(slot, data);
    } catch (error) {
      options.log(`[deck] image for key ${slot + 1} failed: ${(error as Error).message}`);
    }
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
      const next = Math.min(SLOT_COUNT - 1, Math.max(0, Math.trunc(slot)));
      if (next === state.selected) return snapshot();
      state = { ...state, selected: next };
      persist();
      emit();
      return snapshot();
    },
    pushImage,
    invalidate(): void {
      shown.clear();
    },
    shutdown(): void {
      if (retry) {
        clearTimeout(retry);
        retry = null;
      }
      closeDevice();
    },
  };
}
