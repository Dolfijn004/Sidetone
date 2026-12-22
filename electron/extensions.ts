import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  EXTENSIONS_FILE_VERSION,
  EXTENSION_ICON_MAX_BYTES,
  EXTENSION_PANEL_LIBRARY_DEFAULT_LIMIT,
  EXTENSION_PANEL_LIBRARY_MAX_LIMIT,
  EXTENSION_PANEL_MESSAGE_MAX_BYTES,
  EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE,
  EXTENSION_PANEL_RESPONSE_TYPE,
  EXTENSION_PANEL_MAX_BYTES,
  EXTENSION_SECRET_VALUE_MAX_CHARS,
  extensionError,
  extensionErrorMessage,
  isExtensionId,
  isExtensionPanelHostRequestType,
  isExtensionPanelProtocolType,
  isExtensionPanelRequestId,
  isSoundId,
  validateExtensionPanelMessage,
  type ExtensionActionResult,
  type ExtensionDetailsResult,
  type ExtensionError,
  type ExtensionIconResult,
  type ExtensionIndexEntry,
  type ExtensionIndexResult,
  type ExtensionLastActivity,
  type ExtensionLogClearResult,
  type ExtensionLogResult,
  type ExtensionManifest,
  type ExtensionPanelLibraryPage,
  type ExtensionPanelMessage,
  type ExtensionPanelResult,
  type ExtensionPanelSound,
  type ExtensionRemoveResult,
  type ExtensionSecretActionResult,
  type ExtensionSecretDeclaration,
  type ExtensionSignalResult,
  type ExtensionTestSignalResult,
  type ExtensionsFile,
  type InstalledExtension,
  type SoundPlaySignal,
  validateSoundPlaySignal,
} from '../src/shared/extensions.js';
import { buildTestSoundPlaySignal } from '../src/shared/sound-signal.js';
import {
  extensionSettingsFields,
  extensionSettingsForHost,
  validateExtensionSettings,
} from '../src/shared/extension-settings.js';
import { normalizeTags } from '../src/shared/tags.js';
import type { Library } from '../src/shared/helpers.js';
import {
  downloadExtensionAsset,
  downloadExtensionIcon,
  fetchExtensionIndex,
  type FetchLike,
} from './extensions-index.js';
import { installExtensionPackage, readInstalledExtension } from './extensions-package.js';
import { createExtensionHost, type ExtensionHostResult } from './extensions-host.js';
import { createActivityPause, withTimeout } from './extensions-timeout.js';
import {
  createExtensionSecretsStore,
  createUnavailableSecretCipher,
  extensionSecretsFilePath,
  type ExtensionSecretCipher,
} from './extensions-secrets.js';
import {
  cloneChoices,
  cloneChoicesByExtensionId,
  cloneInstalledExtension,
  emptyExtensionsFile,
  extensionDataDir,
  extensionsDir,
  extensionsFilePath,
  loadExtensionsFile,
  mergeChoices,
  writeExtensionsFile,
} from './extensions-store.js';

export type ExtensionsManagerOptions = {
  userData: string;
  log?: (message: string) => void;
  fetchImpl?: FetchLike;
  /** Test hook for a failing folder delete; defaults to fs.rm on the install folder. */
  removeDir?: (directory: string) => Promise<void>;
  /** Test hook for a failing package rollback; defaults to fs remove and rename. */
  rollbackFs?: {
    remove?: (target: string) => Promise<void>;
    rename?: (from: string, to: string) => Promise<void>;
  };
  /** How long the Test button waits for onSignal; defaults to 5000 ms. */
  signalTimeoutMs?: number;
  /** OS key store adapter; tests inject a fake and production passes safeStorage. */
  secretCipher?: ExtensionSecretCipher;
  /** Sends an extension panel message to the renderer that hosts the panel frame. False means no panel received it. */
  sendPanelMessage?: (id: string, message: ExtensionPanelMessage) => boolean | void;
  /** Read-only sound metadata for panel host requests. Defaults to no sounds. */
  getLibrary?: () => Pick<Library, 'sounds'>;
};

export type ExtensionsManager = {
  /** Load extensions.json and activate the extensions that were on. Never throws for a broken install. */
  start(): Promise<void>;
  /** Resolves after the startup activation finishes, so a page never reads a stale status. */
  ready(): Promise<void>;
  /** Stop all active extension modules without changing the stored on/off choice. */
  shutdown(): Promise<void>;
  /** Reactivate the enabled extensions after a shutdown that did not end in a quit (for example a failed updater install). */
  restart(): Promise<void>;
  /** Read the raw main index. A broken or unavailable index returns an error result. */
  listAvailable(): Promise<ExtensionIndexResult>;
  listInstalled(): InstalledExtension[];
  /** Warning when extensions.json or extension-secrets.json was damaged at startup, else null. */
  storeWarning(): string | null;
  /** Read the installed manifest and icon for the detail page. */
  getDetails(id: string): Promise<ExtensionDetailsResult>;
  /** Download the optional index icon for an extension and return it as a PNG data URL. */
  getIcon(id: string): Promise<ExtensionIconResult>;
  /** Read the installed panel HTML file, or null when the extension has no panel. */
  panelHtml(id: string): Promise<string | null>;
  install(id: string): Promise<ExtensionActionResult>;
  enable(id: string): Promise<ExtensionActionResult>;
  disable(id: string): Promise<ExtensionActionResult>;
  /** Validate and save the settings form values in extensions.json. */
  saveSettings(id: string, settings: unknown): Promise<ExtensionActionResult>;
  /** Validate and save one sound choice in extensions.json, or clear it with null. */
  saveChoice(id: string, soundId: unknown, choice: unknown): Promise<ExtensionActionResult>;
  /** Store one declared secret encrypted and reload the extension when it is active. */
  saveSecret(id: string, name: unknown, value: unknown): Promise<ExtensionSecretActionResult>;
  /** Remove one declared secret and reload the extension when it is active. */
  clearSecret(id: string, name: unknown): Promise<ExtensionSecretActionResult>;
  /** Clear the extension data folder, per-sound choices and last activity. Settings and secrets stay. */
  clearData(id: string): Promise<ExtensionActionResult>;
  /** Read the in-memory context.log ring buffer for one installed extension. */
  getLog(id: string): ExtensionLogResult;
  /** Clear the in-memory context.log ring buffer for one installed extension. */
  clearLog(id: string): ExtensionLogClearResult;
  /** Stop the host, delete the extension folder, secrets and record. Keeps per-sound choices. */
  removeExtension(id: string): Promise<ExtensionRemoveResult>;
  /** Send one sound.play signal to every active, ready extension without waiting for handlers. */
  emitSignal(signal: unknown): Promise<ExtensionSignalResult>;
  /** Send the fixed Test signal to one active, ready extension and wait for its result. */
  testSignal(id: string, soundId?: string): Promise<ExtensionTestSignalResult>;
  /** Relay one panel message from the sandboxed panel frame to an active, ready extension. */
  sendPanelMessage(id: string, message: unknown): Promise<ExtensionPanelResult>;
  /** Marks whether the renderer currently shows this extension's panel dialog. */
  setPanelOpen(id: string, open: boolean): void;
  /** Forget which panels are open, for example when the app page reloads. */
  clearPanelOpen(): void;
};

const MAX_DETAIL_ICON_BYTES = EXTENSION_ICON_MAX_BYTES;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const DEFAULT_SIGNAL_TIMEOUT_MS = 5_000;
const MAX_SIGNAL_TIMEOUT_MS = 60_000;

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return Boolean(value && typeof (value as Promise<T>).then === 'function');
}

function idText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function copyError(error: ExtensionError): ExtensionError {
  return { ...error };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

const PANEL_SOUND_DEFAULT_COLOR = '#7c5cff';
const PANEL_SOUND_MAX_NAME = 200;

/** Only safe metadata for a panel: no files, covers, links, hotkeys or other internal fields. */
function panelSoundMetadata(raw: unknown): ExtensionPanelSound | null {
  if (!isRecord(raw) || !isSoundId(raw.id)) return null;
  const id = raw.id;
  const name =
    typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, PANEL_SOUND_MAX_NAME) : id;
  const emoji =
    typeof raw.emoji === 'string' && raw.emoji.trim()
      ? Array.from(raw.emoji.trim()).slice(0, 8).join('')
      : '🔊';
  const color =
    typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color)
      ? raw.color.toLowerCase()
      : PANEL_SOUND_DEFAULT_COLOR;
  const duration =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
      ? Math.round(raw.duration * 1000) / 1000
      : 0;
  return { id, name, tags: normalizeTags(raw.tags), emoji, color, duration };
}

type ActivationOutcome = {
  error: ExtensionError | null;
  settings: Record<string, unknown> | null;
  status: 'needs_setup' | null;
};

type LoadedInstalled = {
  manifest: ExtensionManifest;
  directory: string;
  entryPath: string;
};

type SecretActionTarget =
  | {
      ok: true;
      id: string;
      record: InstalledExtension;
      loaded: LoadedInstalled;
      declaration: ExtensionSecretDeclaration;
    }
  | { ok: false; result: ExtensionSecretActionResult };

export function createExtensionsManager(options: ExtensionsManagerOptions): ExtensionsManager {
  const userData = options.userData;
  const log = options.log ?? (() => undefined);
  const signalTimeoutMs =
    typeof options.signalTimeoutMs === 'number' && Number.isFinite(options.signalTimeoutMs)
      ? Math.max(1, Math.min(MAX_SIGNAL_TIMEOUT_MS, Math.floor(options.signalTimeoutMs)))
      : DEFAULT_SIGNAL_TIMEOUT_MS;
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const rootDir = extensionsDir(userData);
  const dataRootDir = extensionDataDir(userData);
  const stateFile = extensionsFilePath(userData);
  const activity = createActivityPause();
  const secretStore = createExtensionSecretsStore({
    filePath: extensionSecretsFilePath(userData),
    cipher: options.secretCipher ?? createUnavailableSecretCipher(),
    log,
    activity,
  });
  const sendPanelMessage = options.sendPanelMessage;
  const host = createExtensionHost({
    log,
    readSecret: (id, name) => secretStore.getSecret(id, name),
    // Panel secret writes go through the same exclusive queue as the Secrets page,
    // so two writes can never race on the shared temp file. The active check runs
    // inside the queue so a late handler cannot write after disable or remove.
    writeSecret: (id, name, value, isActive) =>
      runExclusive(async () => {
        requireActivePanelSecretTarget(id, isActive);
        await secretStore.saveSecret(id, name, value);
      }),
    deleteSecret: (id, name, isActive) =>
      runExclusive(async () => {
        requireActivePanelSecretTarget(id, isActive);
        await secretStore.clearSecret(id, name);
      }),
    panelSink: (id, message) => (sendPanelMessage ? sendPanelMessage(id, message) !== false : false),
    activity,
  });
  const removeDir =
    options.removeDir ??
    ((directory: string) =>
      fsp.rm(directory, { recursive: true, force: false, maxRetries: 3, retryDelay: 100 }));

  let file: ExtensionsFile = emptyExtensionsFile();
  const manifests = new Map<string, ExtensionManifest>();
  // Bumped when an install, Remove or Clear data makes older signal outcomes stale.
  const activityEpochs = new Map<string, number>();
  function activityEpochFor(id: string): number {
    return activityEpochs.get(id) ?? 0;
  }
  function bumpActivityEpoch(id: string): void {
    activityEpochs.set(id, activityEpochFor(id) + 1);
  }
  let queue: Promise<unknown> = Promise.resolve();
  let writeChain: Promise<void> = Promise.resolve();
  let startPromise: Promise<void> | null = null;
  let storeWarning: string | null = null;
  // Last successful index read, so icon lookup needs no extra index fetch.
  let lastIndexEntries: ExtensionIndexEntry[] | null = null;
  const iconCache = new Map<string, { url: string; dataUrl: string }>();

  function runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function findRecord(id: string): InstalledExtension | undefined {
    return file.extensions.find((entry) => entry.id === id);
  }

  function manifestForRecord(record: InstalledExtension): ExtensionManifest | null {
    const cached = manifests.get(record.id);
    if (cached) return cached;
    const loaded = readInstalledExtension(installFolder(record.id), record.id, record.version);
    if (!loaded.ok) {
      manifests.delete(record.id);
      return null;
    }
    manifests.set(record.id, loaded.manifest);
    return loaded.manifest;
  }

  function soundAllowed(manifest: ExtensionManifest, soundId: string): boolean {
    return manifest.sounds === 'any' || manifest.sounds.includes(soundId);
  }

  function storedChoiceFor(record: InstalledExtension, soundId: string): Record<string, unknown> | null {
    const saved = Object.prototype.hasOwnProperty.call(file.choicesByExtensionId, record.id)
      ? file.choicesByExtensionId[record.id]
      : record.choices;
    if (!isRecord(saved) || !Object.prototype.hasOwnProperty.call(saved, soundId)) return null;
    const value = saved[soundId];
    return isRecord(value) ? cloneChoices(value) : null;
  }

  function keepChoicesFor(record: InstalledExtension): void {
    const hasSaved = Object.prototype.hasOwnProperty.call(file.choicesByExtensionId, record.id);
    const merged = mergeChoices(hasSaved ? file.choicesByExtensionId[record.id] : undefined, record.choices);
    file.choicesByExtensionId[record.id] = merged;
    record.choices = cloneChoices(merged);
  }

  function persist(): Promise<void> {
    const snapshot: ExtensionsFile = {
      version: EXTENSIONS_FILE_VERSION,
      extensions: file.extensions.map(cloneInstalledExtension),
      choicesByExtensionId: cloneChoicesByExtensionId(file.choicesByExtensionId),
    };
    const task = writeChain.then(() => writeExtensionsFile(stateFile, snapshot));
    writeChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  async function saveState(): Promise<ExtensionError | null> {
    try {
      await persist();
      return null;
    } catch (err) {
      const message = extensionErrorMessage(err);
      log(`[extensions] could not save ${stateFile}: ${message}`);
      return extensionError('INSTALL_FAILED', `Could not save the extension state: ${message}.`);
    }
  }

  function notFound(message: string): ExtensionActionResult {
    return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', message) };
  }

  function acceptsSignals(record: InstalledExtension): boolean {
    return record.enabled && record.status === 'ready' && host.isActive(record.id);
  }

  /**
   * Panel secret helpers may write only while their extension is still installed, on and ready.
   * The optional isActive guard is the panel context's own activation; it is checked inside
   * the exclusive queue too, so a queued write from a context replaced by a reload rejects.
   */
  function requireActivePanelSecretTarget(id: string, isActive?: () => boolean): void {
    const record = findRecord(id);
    if (!record || !acceptsSignals(record) || (isActive !== undefined && !isActive())) {
      const error = new Error(`Extension "${id}" is not active and ready.`);
      (error as Error & { code?: string }).code = 'LOAD_FAILED';
      throw error;
    }
  }

  const readLibrary: () => Pick<Library, 'sounds'> = options.getLibrary ?? (() => ({ sounds: [] }));

  function librarySounds(): Record<string, unknown>[] {
    try {
      const library = readLibrary();
      if (!isRecord(library) || !Array.isArray(library.sounds)) return [];
      return library.sounds.filter(isRecord);
    } catch {
      return [];
    }
  }

  function libraryHasSound(soundId: string): boolean {
    return librarySounds().some((sound) => sound.id === soundId);
  }

  function panelSafeError(error: ExtensionError): ExtensionError {
    let message = error.message;
    for (const dir of [userData, rootDir, dataRootDir, stateFile]) {
      if (typeof dir === 'string' && dir.length > 0) message = message.split(dir).join('[data folder]');
    }
    message = message.replace(/\[data folder\][\\/][^\s"'<>()]*/g, '[path]');
    message = message.replace(/[A-Za-z]:[\\/][^\s"'<>|]+/g, '[path]');
    message = message.replace(/(^|[\s(])\/(?:[^\s"'<>|]+\/)+[^\s"'()<>|]*/g, '$1[path]');
    return extensionError(error.code, message, error.recoverable);
  }

  function panelResponseFits(payload: Record<string, unknown>): boolean {
    return validateExtensionPanelMessage({ type: EXTENSION_PANEL_RESPONSE_TYPE, payload }).ok;
  }

  function panelSuccessFits(requestId: string, result: unknown): boolean {
    return panelResponseFits({ requestId, ok: true, result });
  }

  function sendHostResponse(id: string, payload: Record<string, unknown>): boolean {
    const message = { type: EXTENSION_PANEL_RESPONSE_TYPE, payload };
    const checked = validateExtensionPanelMessage(message);
    if (!checked.ok) {
      log(`[extensions] invalid host response for ${id}: ${checked.errors.join('; ')}`);
      return false;
    }
    if (!sendPanelMessage) return false;
    try {
      return sendPanelMessage(id, checked.value) !== false;
    } catch {
      return false;
    }
  }

  function panelRequestError(
    id: string,
    requestId: string | null,
    error: ExtensionError,
    notify = true,
  ): ExtensionPanelResult {
    const safe = panelSafeError(error);
    if (notify) sendHostResponse(id, { requestId, ok: false, error: safe });
    return { ok: false, error: safe };
  }

  function parsePanelPayload(
    message: ExtensionPanelMessage,
    allowedKeys: readonly string[],
  ):
    | { ok: true; requestId: string; payload: Record<string, unknown> }
    | { ok: false; requestId: string | null; error: ExtensionError } {
    const raw = message.payload;
    if (!isRecord(raw)) {
      return {
        ok: false,
        requestId: null,
        error: extensionError('INVALID_CONFIG', 'The panel request payload must be a JSON object.'),
      };
    }
    const requestId = isExtensionPanelRequestId(raw.requestId) ? raw.requestId : null;
    if (!requestId) {
      return {
        ok: false,
        requestId: null,
        error: extensionError(
          'INVALID_CONFIG',
          'requestId must be a non-empty string of at most 80 characters.',
        ),
      };
    }
    for (const key of Object.keys(raw).sort()) {
      if (!allowedKeys.includes(key)) {
        return {
          ok: false,
          requestId,
          error: extensionError('INVALID_CONFIG', `payload.${key} is not allowed for this request.`),
        };
      }
    }
    return { ok: true, requestId, payload: raw };
  }

  function panelChoiceValue(
    manifest: ExtensionManifest,
    rawChoice: unknown,
    allowNull: boolean,
  ):
    | { ok: true; value: Record<string, unknown> | null }
    | { ok: false; message: string } {
    if (rawChoice === null) {
      if (allowNull) return { ok: true, value: null };
      return { ok: false, message: 'must be a JSON object' };
    }
    if (!isRecord(rawChoice)) {
      return { ok: false, message: 'must be a JSON object or null' };
    }
    if (!manifest.soundSettings) {
      if (Object.keys(rawChoice).length > 0) {
        return { ok: false, message: 'must be {} because the extension has no sound settings' };
      }
      return { ok: true, value: {} };
    }
    const checked = validateExtensionSettings(manifest.soundSettings, rawChoice);
    if (!checked.ok) return { ok: false, message: checked.errors.join('; ') };
    return { ok: true, value: checked.value };
  }

  function panelChoiceFor(
    record: InstalledExtension,
    manifest: ExtensionManifest,
    soundId: string,
  ): Record<string, unknown> | null {
    const raw = storedChoiceFor(record, soundId);
    if (!raw) return null;
    const checked = panelChoiceValue(manifest, raw, false);
    return checked.ok && checked.value ? checked.value : null;
  }

  function panelLibraryPage(
    record: InstalledExtension,
    manifest: ExtensionManifest,
    requestId: string,
    offset: number,
    limit: number,
  ): { ok: true; value: ExtensionPanelLibraryPage } | { ok: false; error: ExtensionError } {
    const entries: { sound: ExtensionPanelSound; choice: Record<string, unknown> | null }[] = [];
    for (const raw of librarySounds()) {
      const sound = panelSoundMetadata(raw);
      if (!sound || !soundAllowed(manifest, sound.id)) continue;
      entries.push({ sound, choice: panelChoiceFor(record, manifest, sound.id) });
    }
    const total = entries.length;
    const start = Math.min(offset, total);
    const candidates = entries.slice(start, start + limit);
    const sounds: ExtensionPanelSound[] = [];
    let choices: Record<string, Record<string, unknown>> = {};
    const fits = (
      nextSounds: ExtensionPanelSound[],
      nextChoices: Record<string, Record<string, unknown>>,
      nextOffset: number | null,
    ): boolean => {
      const payload = {
        requestId,
        ok: true,
        result: { sounds: nextSounds, choices: nextChoices, total, offset: start, limit, nextOffset },
      };
      return (
        Buffer.byteLength(JSON.stringify({ type: EXTENSION_PANEL_RESPONSE_TYPE, payload }), 'utf8') <=
        EXTENSION_PANEL_MESSAGE_MAX_BYTES
      );
    };
    for (const entry of candidates) {
      const nextSounds = [...sounds, entry.sound];
      const nextChoices: Record<string, Record<string, unknown>> = {};
      for (const [key, value] of Object.entries(choices)) setOwn(nextChoices, key, cloneChoices(value));
      if (entry.choice) setOwn(nextChoices, entry.sound.id, cloneChoices(entry.choice));
      const countAfter = start + sounds.length + 1;
      const trialOffset = countAfter < total ? countAfter : null;
      if (!fits(nextSounds, nextChoices, trialOffset)) {
        if (sounds.length === 0 && entry.choice) {
          // Never stall pagination on one saved choice that is too large for a page.
          const withoutChoice: Record<string, Record<string, unknown>> = {};
          if (fits(nextSounds, withoutChoice, trialOffset)) {
            sounds.push(entry.sound);
            choices = withoutChoice;
            continue;
          }
        }
        if (sounds.length === 0) {
          return {
            ok: false,
            error: extensionError('INVALID_CONFIG', 'A sound entry is too large to return to the panel.'),
          };
        }
        break;
      }
      sounds.push(entry.sound);
      choices = nextChoices;
    }
    const nextOffset = start + sounds.length < total ? start + sounds.length : null;
    return { ok: true, value: { sounds, choices, total, offset: start, limit, nextOffset } };
  }

  function signalActivity(
    at: string,
    outcome: ExtensionHostResult,
  ): ExtensionLastActivity {
    if (outcome.ok) {
      return { at, ok: true, ...(outcome.result ? { detail: outcome.result } : {}) };
    }
    return { at, ok: false, code: outcome.error.code };
  }

  async function recordSignalOutcome(
    id: string,
    installedAt: string,
    epoch: number,
    at: string,
    outcome: ExtensionHostResult,
  ): Promise<void> {
    // A false return means the extension skipped the signal; keep the last real activity.
    if (outcome.ok && outcome.skipped) return;
    const record = findRecord(id);
    if (!record || record.installedAt !== installedAt || activityEpochFor(id) !== epoch) return;
    await runExclusive(async () => {
      const current = findRecord(id);
      if (!current || current.installedAt !== installedAt || activityEpochFor(id) !== epoch) return;
      current.lastActivity = signalActivity(at, outcome);
      if (!outcome.ok && acceptsSignals(current)) {
        current.error = copyError(outcome.error);
        log(`[extensions] ${outcome.error.message}`);
      }
      const saveError = await saveState();
      if (saveError) log(`[extensions] could not save the last activity for ${id}: ${saveError.message}`);
    });
  }

  function awaitHostOutcome(
    outcome: ExtensionHostResult | Promise<ExtensionHostResult>,
    id: string,
    action: 'onSignal' | 'onPanelMessage',
  ): Promise<ExtensionHostResult> {
    if (!isPromiseLike(outcome)) return Promise.resolve(outcome);
    return withTimeout(outcome, signalTimeoutMs, `Extension "${id}" ${action}`, activity).catch((err) => {
      const timedOut = (err as { timedOut?: boolean })?.timedOut === true;
      const message = extensionErrorMessage(err);
      const prefix = `Extension "${id}" ${action} failed: `;
      return {
        ok: false as const,
        error: extensionError(
          'LOAD_FAILED',
          timedOut ? message : message.startsWith(prefix) ? message : `${prefix}${message}`,
        ),
      };
    });
  }

  async function emitSignalInner(rawSignal: unknown): Promise<ExtensionSignalResult> {
    const checked = validateSoundPlaySignal(rawSignal);
    if (!checked.ok) {
      return {
        ok: false,
        error: extensionError('INVALID_CONFIG', `The sound.play signal is invalid: ${checked.errors.join('; ')}.`),
      };
    }
    const signal = checked.value;
    const immediateSaves: Promise<void>[] = [];
    let delivered = 0;
    for (const record of file.extensions) {
      if (!acceptsSignals(record)) continue;
      const manifest = manifestForRecord(record);
      if (
        !manifest ||
        !manifest.triggers.includes(signal.type) ||
        !soundAllowed(manifest, signal.soundId)
      ) {
        continue;
      }
      delivered += 1;
      const installedAt = record.installedAt;
      const epoch = activityEpochFor(record.id);
      const receivedAt = new Date().toISOString();
      const copy: SoundPlaySignal = { ...signal, tags: [...signal.tags] };
      const choice = storedChoiceFor(record, signal.soundId);
      let outcome: ExtensionHostResult | Promise<ExtensionHostResult>;
      try {
        outcome = host.emitSignal(record.id, copy, choice);
      } catch (err) {
        outcome = {
          ok: false,
          error: extensionError('LOAD_FAILED', `Extension "${record.id}" onSignal failed: ${extensionErrorMessage(err)}`),
        };
      }
      if (isPromiseLike(outcome)) {
        // Async handlers run in the background; the outcome becomes the last activity when it settles.
        Promise.resolve(outcome).then(
          (result) => {
            void recordSignalOutcome(record.id, installedAt, epoch, receivedAt, result);
          },
          (err) => {
            void recordSignalOutcome(record.id, installedAt, epoch, receivedAt, {
              ok: false,
              error: extensionError('LOAD_FAILED', `Extension "${record.id}" onSignal failed: ${extensionErrorMessage(err)}`),
            });
          },
        );
      } else {
        immediateSaves.push(recordSignalOutcome(record.id, installedAt, epoch, receivedAt, outcome));
      }
    }
    if (delivered > 0) log(`[extensions] sound.play ${signal.soundId} sent to ${delivered} extension(s)`);
    await Promise.all(immediateSaves);
    return { ok: true, delivered };
  }

  async function deliverTestSignal(
    id: string,
    record: InstalledExtension,
    choice: Record<string, unknown> | null,
  ): Promise<{ outcome: ExtensionHostResult; current: InstalledExtension | undefined }> {
    const installedAt = record.installedAt;
    const epoch = activityEpochFor(id);
    const receivedAt = new Date().toISOString();
    let outcome: ExtensionHostResult;
    try {
      outcome = await awaitHostOutcome(host.emitSignal(id, buildTestSoundPlaySignal(), choice, true), id, 'onSignal');
    } catch (err) {
      outcome = {
        ok: false,
        error: extensionError('LOAD_FAILED', `Extension "${id}" onSignal failed: ${extensionErrorMessage(err)}`),
      };
    }
    await recordSignalOutcome(id, installedAt, epoch, receivedAt, outcome);
    return { outcome, current: findRecord(id) };
  }

  async function testSignalInner(rawId: unknown, rawSoundId?: unknown): Promise<ExtensionTestSignalResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    if (!acceptsSignals(record)) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
      };
    }
    const manifest = manifestForRecord(record);
    if (!manifest || !manifest.triggers.includes('sound.play')) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError('INVALID_CONFIG', `Extension "${id}" does not declare the sound.play trigger.`),
      };
    }
    let choice: Record<string, unknown> | null = null;
    if (rawSoundId !== undefined && rawSoundId !== null && rawSoundId !== '') {
      const soundId = typeof rawSoundId === 'string' ? rawSoundId : '';
      if (!isSoundId(soundId)) {
        return {
          ok: false,
          extension: cloneInstalledExtension(record),
          error: extensionError('INVALID_CONFIG', 'The test sound id is not valid.'),
        };
      }
      if (!soundAllowed(manifest, soundId)) {
        return {
          ok: false,
          extension: cloneInstalledExtension(record),
          error: extensionError(
            'INVALID_CONFIG',
            `Sound "${soundId}" is not in the sound list of extension "${id}".`,
          ),
        };
      }
      choice = storedChoiceFor(record, soundId);
    }
    const { outcome, current } = await deliverTestSignal(id, record, choice);
    if (!current) {
      return {
        ok: false,
        error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" was removed before the test finished.`),
      };
    }
    if (!outcome.ok) {
      return { ok: false, extension: cloneInstalledExtension(current), error: copyError(outcome.error) };
    }
    return { ok: true, extension: cloneInstalledExtension(current) };
  }

  function installFolder(id: string): string {
    return path.join(rootDir, id);
  }

  function dataFolder(id: string): string {
    return path.join(dataRootDir, id);
  }

  async function activateRecordFromDisk(record: InstalledExtension): Promise<ActivationOutcome> {
    const loaded = readInstalledExtension(installFolder(record.id), record.id, record.version);
    if (!loaded.ok) {
      manifests.delete(record.id);
      return { error: loaded.error, settings: null, status: null };
    }
    manifests.set(record.id, loaded.manifest);
    const settings = extensionSettingsForHost(loaded.manifest.settings, record.settings);
    const result = await host.enable({
      manifest: loaded.manifest,
      directory: loaded.directory,
      entryPath: loaded.entryPath,
      dataDirectory: dataFolder(record.id),
      settings,
    });
    return {
      error: result.ok ? null : result.error,
      settings,
      status: result.ok && result.status === 'needs_setup' ? 'needs_setup' : null,
    };
  }

  function applyActivation(record: InstalledExtension, outcome: ActivationOutcome): void {
    if (outcome.settings) record.settings = outcome.settings;
    if (outcome.error) {
      // A failed enable turns the toggle back off, so the next start does not retry it.
      record.enabled = false;
      record.status = 'error';
      record.error = copyError(outcome.error);
      log(`[extensions] enable ${record.id} failed: ${outcome.error.message}`);
    } else {
      record.enabled = true;
      record.status = outcome.status === 'needs_setup' ? 'needs_setup' : 'ready';
      delete record.error;
      log(
        `[extensions] enabled ${record.id} ${record.version}${outcome.status === 'needs_setup' ? ' (needs setup)' : ''}`,
      );
    }
  }

  function restoreRecord(record: InstalledExtension, previous: InstalledExtension): void {
    record.enabled = previous.enabled;
    record.status = previous.status;
    record.settings = previous.settings;
    if (previous.error) record.error = copyError(previous.error);
    else delete record.error;
  }

  function updateStartError(id: string, version: string, failure: ExtensionError): ExtensionError {
    const reason = failure.message.replace(/\.+$/, '');
    return extensionError(
      failure.code,
      `Extension "${id}" version ${version} could not start after the update: ${reason}.`,
      failure.recoverable,
    );
  }

  function rollbackFailureDetail(error: ExtensionError): string | null {
    const marker = 'Rollback incomplete:';
    const at = error.message.indexOf(marker);
    return at >= 0 ? error.message.slice(at).replace(/\.+$/, '') : null;
  }

  function updateActivationError(
    id: string,
    oldVersion: string,
    newVersion: string,
    failure: ExtensionError,
    oldFailure: ExtensionError | null,
    rollbackFailure: string | null = null,
  ): ExtensionError {
    const reason = failure.message.replace(/\.+$/, '');
    const oldReason = oldFailure ? oldFailure.message.replace(/\.+$/, '') : null;
    const tail = rollbackFailure
      ? oldReason
        ? `${rollbackFailure}. The previous version ${oldVersion} could not start again: ${oldReason}.`
        : `${rollbackFailure}. The previous version ${oldVersion} is running again.`
      : oldReason
        ? `The update was rolled back to version ${oldVersion}, but that version could not start again: ${oldReason}.`
        : `The update was rolled back to version ${oldVersion}, and the previous version is running again.`;
    return extensionError(
      failure.code,
      `Extension "${id}" version ${newVersion} could not start after the update: ${reason}. ${tail}`,
      failure.recoverable,
    );
  }

  async function installInner(rawId: string): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const index = await fetchExtensionIndex(fetchImpl);
    if (!index.ok) {
      log(`[extensions] index unavailable: ${index.error.message}`);
      return { ok: false, error: index.error };
    }
    lastIndexEntries = index.extensions;
    const entry = index.extensions.find((item) => item.id === id);
    if (!entry) {
      return notFound(`Extension "${id}" is not in the index.`);
    }
    const download = await downloadExtensionAsset(entry, fetchImpl);
    if (!download.ok) {
      log(`[extensions] download ${id} failed: ${download.error.message}`);
      return { ok: false, error: download.error };
    }
    const previousIndex = file.extensions.findIndex((item) => item.id === id);
    const previous = previousIndex >= 0 ? cloneInstalledExtension(file.extensions[previousIndex]) : null;
    const previousManifest = manifests.get(id);
    const previousSecrets = secretStore.snapshotExtension(id);
    const hadTopChoices = Object.prototype.hasOwnProperty.call(file.choicesByExtensionId, id);
    const previousTopChoices = hadTopChoices ? cloneChoices(file.choicesByExtensionId[id]) : null;
    const wasEnabled = previous?.enabled === true;
    let secretsTouched = false;
    let stoppedOldHost = false;
    let newHostStarted = false;
    let attemptedVersion: string | null = null;
    let activationFailure: ExtensionError | null = null;

    const restoreInstallState = (): void => {
      if (previousIndex >= 0 && previous) file.extensions[previousIndex] = previous;
      else file.extensions = file.extensions.filter((item) => item.id !== id);
      if (previousManifest) manifests.set(id, previousManifest);
      else manifests.delete(id);
      if (hadTopChoices && previousTopChoices) setOwn(file.choicesByExtensionId, id, previousTopChoices);
      else delete file.choicesByExtensionId[id];
    };

    const installed = await installExtensionPackage({
      zip: download.bytes,
      entry,
      extensionsRoot: rootDir,
      ...(options.rollbackFs ? { rollbackFs: options.rollbackFs } : {}),
      commit: async (info) => {
        manifests.set(id, info.manifest);
        attemptedVersion = info.manifest.version;
        const record: InstalledExtension = {
          id,
          name: info.manifest.name,
          description: info.manifest.description,
          version: info.manifest.version,
          enabled: false,
          installedAt: info.installedAt,
          source: info.source,
          status: 'off',
          settings: extensionSettingsForHost(info.manifest.settings, previous?.settings ?? {}),
          choices: previous ? cloneChoices(previous.choices) : {},
          ...(previous?.lastActivity ? { lastActivity: { ...previous.lastActivity } } : {}),
        };
        if (previousIndex >= 0) file.extensions[previousIndex] = record;
        else file.extensions.push(record);
        // Restore choices saved for this id, also when the extension was removed before.
        keepChoicesFor(record);
        try {
          await secretStore.prune(id, new Set((info.manifest.secrets ?? []).map((secret) => secret.name)));
          secretsTouched = true;
          for (const declaration of info.manifest.secrets ?? []) {
            if (!declaration.migrateFrom) continue;
            const savedValue = previous?.settings?.[declaration.migrateFrom];
            if (typeof savedValue !== 'string' || savedValue.trim().length === 0) continue;
            if (!secretStore.describe(id, declaration).configured) {
              if (savedValue.length > EXTENSION_SECRET_VALUE_MAX_CHARS) {
                return extensionError(
                  'INVALID_CONFIG',
                  `The saved setting "${declaration.migrateFrom}" for extension "${id}" is too long to move into secret "${declaration.name}".`,
                );
              }
              await secretStore.saveSecret(id, declaration.name, savedValue);
              secretsTouched = true;
            }
            delete record.settings[declaration.migrateFrom];
          }
        } catch (err) {
          return secretError(err, `Could not update the secrets for extension "${id}"`);
        }
        // The old module kept running while the files were swapped. Stop it,
        // then start the new version at once when the extension was on before.
        stoppedOldHost = true;
        const stoppedOld = await host.disable(id);
        if (!stoppedOld.ok) log(`[extensions] ${stoppedOld.error.message}`);
        if (wasEnabled) {
          const outcome = await activateRecordFromDisk(record);
          applyActivation(record, outcome);
          if (outcome.error) {
            activationFailure = copyError(outcome.error);
            return updateStartError(id, record.version, outcome.error);
          }
          newHostStarted = true;
        }
        const saveError = await saveState();
        if (saveError) {
          if (newHostStarted) {
            const stoppedNew = await host.disable(id);
            if (!stoppedNew.ok) log(`[extensions] ${stoppedNew.error.message}`);
            newHostStarted = false;
          }
          return saveError;
        }
        return null;
      },
    });
    if (!installed.ok) {
      if (secretsTouched) {
        try {
          await secretStore.restoreExtension(previousSecrets);
        } catch (err) {
          log(`[extensions] could not restore secrets for ${id}: ${extensionErrorMessage(err)}`);
        }
      }
      // The package hook rolled the files back; restore the in-memory state too.
      restoreInstallState();
      const restored = findRecord(id);
      let finalError = installed.error;
      if (stoppedOldHost && wasEnabled && restored) {
        // The update stopped the old host. Start the previous version again so
        // a failed update never leaves a working extension broken.
        const outcome = await activateRecordFromDisk(restored);
        applyActivation(restored, outcome);
        const oldRestartError = outcome.error ? copyError(outcome.error) : null;
        if (!oldRestartError && outcome.status !== 'needs_setup' && previous?.error) {
          restored.error = copyError(previous.error);
        }
        if (activationFailure) {
          finalError = updateActivationError(
            id,
            previous?.version ?? '0.0.0',
            attemptedVersion ?? 'new',
            activationFailure,
            oldRestartError,
            rollbackFailureDetail(installed.error),
          );
        } else if (oldRestartError) {
          const base = installed.error.message.replace(/\.+$/, '');
          finalError = extensionError(
            oldRestartError.code,
            `${base}. The previous version ${previous?.version ?? ''} could not start again: ${oldRestartError.message.replace(/\.+$/, '')}.`,
            oldRestartError.recoverable,
          );
        }
        if (oldRestartError) {
          restored.enabled = false;
          restored.status = 'error';
          restored.error = copyError(finalError);
        }
        const restoreSaveError = await saveState();
        if (restoreSaveError) {
          log(`[extensions] could not save the restored state for ${id}: ${restoreSaveError.message}`);
        }
      }
      log(`[extensions] install ${id} failed: ${finalError.message}`);
      return {
        ok: false,
        ...(restored ? { extension: cloneInstalledExtension(restored) } : {}),
        error: finalError,
      };
    }

    const record = findRecord(id);
    if (!record) {
      return {
        ok: false,
        error: extensionError('INSTALL_FAILED', `Extension "${id}" disappeared after install.`),
      };
    }
    bumpActivityEpoch(id);
    log(`[extensions] installed ${id} ${record.version}`);
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  async function enableInner(rawId: string): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) return notFound(`Extension "${id}" is not installed.`);
    if (
      record.enabled &&
      (record.status === 'ready' || record.status === 'needs_setup') &&
      host.isActive(id)
    ) {
      return { ok: true, extension: cloneInstalledExtension(record) };
    }

    const previous = cloneInstalledExtension(record);
    const outcome = await activateRecordFromDisk(record);
    applyActivation(record, outcome);
    const saveError = await saveState();
    if (saveError) {
      // A successful enable must not keep running when its stored state could not be saved.
      if (!outcome.error) {
        const stopped = await host.disable(id);
        if (!stopped.ok) log(`[extensions] ${stopped.error.message}`);
      }
      restoreRecord(record, previous);
      return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    }
    if (outcome.error) {
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(outcome.error) };
    }
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  async function disableInner(rawId: string): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) return notFound(`Extension "${id}" is not installed.`);

    const stopped = await host.disable(id);
    record.enabled = false;
    if (stopped.ok) {
      record.status = 'off';
      delete record.error;
      log(`[extensions] disabled ${id}`);
    } else {
      record.status = 'error';
      record.error = copyError(stopped.error);
    }

    const saveError = await saveState();
    if (saveError) return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    if (!stopped.ok) {
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(stopped.error) };
    }
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  async function saveSettingsInner(rawId: string, rawSettings: unknown): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) return notFound(`Extension "${id}" is not installed.`);

    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok) return { ok: false, extension: cloneInstalledExtension(record), error: loaded.error };
    manifests.set(id, loaded.manifest);
    const checked = validateExtensionSettings(loaded.manifest.settings, rawSettings);
    if (!checked.ok) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError(
          'INVALID_CONFIG',
          `The settings for extension "${id}" are invalid: ${checked.errors.join('; ')}.`,
        ),
      };
    }

    const previous = cloneInstalledExtension(record);
    const wasActive = record.enabled && host.isActive(id);
    const panelWasOpen = host.isPanelOpen(id);
    record.settings = checked.value;

    // Write the new settings before touching the running host. When the write
    // fails, the old settings stay in memory, on disk and in the active module.
    const saveError = await saveState();
    if (saveError) {
      record.settings = previous.settings;
      return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    }

    let activationError: ExtensionError | null = null;
    if (wasActive) {
      // Restart an active extension so the new settings reach onEnable at once.
      const previousError = record.error ? copyError(record.error) : null;
      const stopped = await host.disable(id);
      if (!stopped.ok) {
        // Do not start the new instance while the old onDisable failed.
        record.enabled = false;
        record.status = 'error';
        record.error = copyError(stopped.error);
        log(`[extensions] reload ${id} failed: ${stopped.error.message}`);
        activationError = stopped.error;
      } else {
        const enabled = await host.enable({
          manifest: loaded.manifest,
          directory: loaded.directory,
          entryPath: loaded.entryPath,
          dataDirectory: dataFolder(id),
          settings: checked.value,
        });
        const outcome: ActivationOutcome = {
          error: enabled.ok ? null : enabled.error,
          settings: checked.value,
          status: enabled.ok && enabled.status === 'needs_setup' ? 'needs_setup' : null,
        };
        applyActivation(record, outcome);
        if (!outcome.error && outcome.status !== 'needs_setup' && previousError) record.error = previousError;
        if (panelWasOpen && !outcome.error && outcome.status !== 'needs_setup') {
          host.setPanelOpen(id, true);
        }
        activationError = outcome.error;
      }
      // Store the new ready or error state after the live restart.
      const followUpError = await saveState();
      if (followUpError) {
        return { ok: false, extension: cloneInstalledExtension(record), error: followUpError };
      }
    }
    log(`[extensions] saved settings for ${id}`);
    if (activationError) {
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(activationError) };
    }
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  async function saveChoiceInner(
    rawId: string,
    rawSoundId: unknown,
    rawChoice: unknown,
    innerOptions: { requireLibrarySound?: boolean } = {},
  ): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) return notFound(`Extension "${id}" is not installed.`);
    const soundId = typeof rawSoundId === 'string' ? rawSoundId : '';
    if (!isSoundId(soundId)) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError('INVALID_CONFIG', 'The sound id is not valid.'),
      };
    }
    let manifest = manifests.get(id);
    if (!manifest) {
      const loaded = readInstalledExtension(installFolder(id), id, record.version);
      if (!loaded.ok) return { ok: false, extension: cloneInstalledExtension(record), error: loaded.error };
      manifest = loaded.manifest;
      manifests.set(id, manifest);
    }
    if (innerOptions.requireLibrarySound && !libraryHasSound(soundId)) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError('INVALID_CONFIG', `Sound "${soundId}" is not in the sound library.`),
      };
    }
    if (!soundAllowed(manifest, soundId)) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError(
          'INVALID_CONFIG',
          `Sound "${soundId}" is not in the sound list of extension "${id}".`,
        ),
      };
    }

    let value: Record<string, unknown> | null = null;
    if (rawChoice !== null) {
      if (!isRecord(rawChoice)) {
        return {
          ok: false,
          extension: cloneInstalledExtension(record),
          error: extensionError(
            'INVALID_CONFIG',
            `The choice for extension "${id}" must be an object or null.`,
          ),
        };
      }
      if (!manifest.soundSettings) {
        if (Object.keys(rawChoice).length > 0) {
          return {
            ok: false,
            extension: cloneInstalledExtension(record),
            error: extensionError(
              'INVALID_CONFIG',
              `Extension "${id}" has no sound settings; the choice must be {}.`,
            ),
          };
        }
        value = {};
      } else {
        const checked = validateExtensionSettings(manifest.soundSettings, rawChoice);
        if (!checked.ok) {
          return {
            ok: false,
            extension: cloneInstalledExtension(record),
            error: extensionError(
              'INVALID_CONFIG',
              `The choice for extension "${id}" on sound "${soundId}" is invalid: ${checked.errors.join('; ')}.`,
            ),
          };
        }
        value = checked.value;
      }
    }

    const hadTop = Object.prototype.hasOwnProperty.call(file.choicesByExtensionId, id);
    const previousTop = hadTop ? cloneChoices(file.choicesByExtensionId[id]) : null;
    const previousRecordChoices = cloneChoices(record.choices);
    const nextTop = cloneChoices(hadTop ? file.choicesByExtensionId[id] : {});
    if (value === null) {
      delete nextTop[soundId];
      delete record.choices[soundId];
    } else {
      setOwn(nextTop, soundId, cloneChoices(value));
      setOwn(record.choices, soundId, cloneChoices(value));
    }
    setOwn(file.choicesByExtensionId, id, nextTop);

    const saveError = await saveState();
    if (saveError) {
      if (hadTop && previousTop) setOwn(file.choicesByExtensionId, id, previousTop);
      else delete file.choicesByExtensionId[id];
      record.choices = previousRecordChoices;
      return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    }
    log(
      `[extensions] ${value === null ? 'cleared' : 'saved'} choice for ${id} on sound ${soundId}`,
    );
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  function secretError(err: unknown, prefix: string): ExtensionError {
    const code =
      isRecord(err) && err.code === 'SECRET_STORE_UNAVAILABLE'
        ? 'SECRET_STORE_UNAVAILABLE'
        : 'INSTALL_FAILED';
    const message = extensionErrorMessage(err).replace(/\.+$/, '');
    return extensionError(code, `${prefix}: ${message}.`);
  }

  function resolveSecretTarget(rawId: unknown, rawName: unknown): SecretActionTarget {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, result: { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.'), secretChanged: false } };
    }
    const record = findRecord(id);
    if (!record) {
      return {
        ok: false,
        result: { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`), secretChanged: false },
      };
    }
    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok) {
      manifests.delete(id);
      return { ok: false, result: { ok: false, extension: cloneInstalledExtension(record), error: loaded.error, secretChanged: false } };
    }
    manifests.set(id, loaded.manifest);
    const name = typeof rawName === 'string' ? rawName : '';
    const declaration = (loaded.manifest.secrets ?? []).find((entry) => entry.name === name);
    if (!declaration) {
      return {
        ok: false,
        result: {
          ok: false,
          extension: cloneInstalledExtension(record),
          error: extensionError(
            'INVALID_CONFIG',
            `The secret "${name.slice(0, 80)}" is not declared by extension "${id}".`,
          ),
          secretChanged: false,
        },
      };
    }
    return {
      ok: true,
      id,
      record,
      loaded: { manifest: loaded.manifest, directory: loaded.directory, entryPath: loaded.entryPath },
      declaration,
    };
  }

  async function reloadActiveRecord(
    record: InstalledExtension,
    loaded: LoadedInstalled,
    settings: Record<string, unknown>,
    previousError: ExtensionError | null,
  ): Promise<ExtensionError | null> {
    const stopped = await host.disable(record.id);
    if (!stopped.ok) {
      record.enabled = false;
      record.status = 'error';
      record.error = copyError(stopped.error);
      log(`[extensions] reload ${record.id} failed: ${stopped.error.message}`);
      return stopped.error;
    }
    const enabled = await host.enable({
      manifest: loaded.manifest,
      directory: loaded.directory,
      entryPath: loaded.entryPath,
      dataDirectory: dataFolder(record.id),
      settings,
    });
    const outcome: ActivationOutcome = {
      error: enabled.ok ? null : enabled.error,
      settings,
      status: enabled.ok && enabled.status === 'needs_setup' ? 'needs_setup' : null,
    };
    applyActivation(record, outcome);
    if (!outcome.error && outcome.status !== 'needs_setup' && previousError) record.error = previousError;
    return outcome.error;
  }

  async function finishSecretAction(
    target: Extract<SecretActionTarget, { ok: true }>,
    previousError: ExtensionError | null,
    secret: ReturnType<typeof secretStore.describe>,
    action: 'saved' | 'cleared',
  ): Promise<ExtensionSecretActionResult> {
    const { id, record, loaded, declaration } = target;
    if (record.enabled && host.isActive(id)) {
      const activationError = await reloadActiveRecord(record, loaded, record.settings, previousError);
      const followUpError = await saveState();
      if (followUpError) {
        return { ok: false, extension: cloneInstalledExtension(record), error: followUpError, secretChanged: true, secret };
      }
      if (activationError) {
        return {
          ok: false,
          extension: cloneInstalledExtension(record),
          error: copyError(activationError),
          secretChanged: true,
          secret,
        };
      }
    }
    log(`[extensions] ${action} secret ${declaration.name} for ${id}`);
    return { ok: true, extension: cloneInstalledExtension(record), secret };
  }

  async function saveSecretInner(
    rawId: unknown,
    rawName: unknown,
    rawValue: unknown,
  ): Promise<ExtensionSecretActionResult> {
    const target = resolveSecretTarget(rawId, rawName);
    if (!target.ok) return target.result;
    const { id, record, declaration } = target;
    if (typeof rawValue !== 'string' || rawValue.length === 0) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError('INVALID_CONFIG', 'The secret value must not be empty.'),
        secretChanged: false,
      };
    }
    if (rawValue.length > EXTENSION_SECRET_VALUE_MAX_CHARS) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError(
          'INVALID_CONFIG',
          `The secret value is longer than ${EXTENSION_SECRET_VALUE_MAX_CHARS} characters.`,
        ),
        secretChanged: false,
      };
    }
    const previousError = record.error ? copyError(record.error) : null;
    try {
      await secretStore.saveSecret(id, declaration.name, rawValue);
    } catch (err) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: secretError(err, `Could not save the secret for extension "${id}"`),
        secretChanged: false,
      };
    }
    return finishSecretAction(target, previousError, secretStore.describe(id, declaration), 'saved');
  }

  async function clearSecretInner(rawId: unknown, rawName: unknown): Promise<ExtensionSecretActionResult> {
    const target = resolveSecretTarget(rawId, rawName);
    if (!target.ok) return target.result;
    const { id, record, declaration } = target;
    const previousError = record.error ? copyError(record.error) : null;
    try {
      await secretStore.clearSecret(id, declaration.name);
    } catch (err) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: secretError(err, `Could not clear the secret for extension "${id}"`),
        secretChanged: false,
      };
    }
    return finishSecretAction(target, previousError, secretStore.describe(id, declaration), 'cleared');
  }

  async function activateStoredExtensions(): Promise<void> {
    let changed = false;
    for (const record of file.extensions) {
      if (!record.enabled) {
        if (record.status === 'ready') {
          record.status = 'off';
          delete record.error;
          changed = true;
        }
        continue;
      }
      const before = JSON.stringify({
        enabled: record.enabled,
        status: record.status,
        error: record.error ?? null,
        settings: record.settings,
      });
      const previousError = record.error ? copyError(record.error) : null;
      const outcome = await activateRecordFromDisk(record);
      applyActivation(record, outcome);
      // A ready extension keeps its last signal error across a restart.
      if (!outcome.error && outcome.status !== 'needs_setup' && previousError) record.error = previousError;
      if (
        before !==
        JSON.stringify({
          enabled: record.enabled,
          status: record.status,
          error: record.error ?? null,
          settings: record.settings,
        })
      ) {
        changed = true;
      }
    }
    if (changed) await saveState();
  }

  async function startInner(): Promise<void> {
    const loadedFile = loadExtensionsFile(stateFile);
    const loadedSecrets = secretStore.load();
    file = loadedFile.file;
    const warnings = [loadedFile.warning, loadedSecrets.warning].filter((entry): entry is string => Boolean(entry));
    storeWarning = warnings.length ? warnings.join(' ') : null;
    if (storeWarning) log(`[extensions] ${storeWarning}`);
    await activateStoredExtensions();
  }

  async function removeExtensionInner(rawId: string): Promise<ExtensionRemoveResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const index = file.extensions.findIndex((entry) => entry.id === id);
    if (index < 0) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    const record = file.extensions[index];
    // Keep the choices in the top-level map before the record can disappear.
    keepChoicesFor(record);

    const stopped = await host.disable(id);
    if (!stopped.ok) log(`[extensions] ${stopped.error.message}`);

    try {
      await removeDir(installFolder(id));
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        const message = extensionErrorMessage(err);
        const error = extensionError('INSTALL_FAILED', `Could not remove extension "${id}": ${message}`);
        // The files are still there, so keep the record but show that the host is stopped.
        record.enabled = false;
        record.status = 'error';
        record.error = copyError(error);
        log(`[extensions] remove ${id} failed: ${message}`);
        const stateError = await saveState();
        if (stateError) {
          const combined = extensionError('INSTALL_FAILED', `${error.message} ${stateError.message}`);
          record.error = copyError(combined);
          return { ok: false, extension: cloneInstalledExtension(record), error: combined };
        }
        return { ok: false, extension: cloneInstalledExtension(record), error: copyError(error) };
      }
    }

    try {
      await secretStore.removeExtension(id);
    } catch (err) {
      const error = secretError(err, `Could not remove the secrets for extension "${id}"`);
      record.enabled = false;
      record.status = 'error';
      record.error = copyError(error);
      log(`[extensions] remove ${id} failed: ${error.message}`);
      const stateError = await saveState();
      if (stateError) {
        const combined = extensionError('INSTALL_FAILED', `${error.message} ${stateError.message}`);
        record.error = copyError(combined);
        return { ok: false, extension: cloneInstalledExtension(record), error: combined };
      }
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(error) };
    }

    file.extensions.splice(index, 1);
    manifests.delete(id);
    const saveError = await saveState();
    if (saveError) {
      // The files are gone, so the record must not come back as on and ready.
      const error = extensionError(
        'INSTALL_FAILED',
        `${saveError.message} The files of "${id}" were deleted; try Remove again.`,
      );
      record.enabled = false;
      record.status = 'error';
      record.error = copyError(error);
      file.extensions.splice(index, 0, record);
      log(`[extensions] remove ${id}: files deleted but state could not be saved`);
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(error) };
    }
    bumpActivityEpoch(id);
    host.clearLogs(id);
    log(`[extensions] removed ${id}`);
    return { ok: true, id };
  }

  async function clearDataInner(rawId: unknown): Promise<ExtensionActionResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) return notFound(`Extension "${id}" is not installed.`);
    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok) {
      manifests.delete(id);
      return { ok: false, extension: cloneInstalledExtension(record), error: loaded.error };
    }
    manifests.set(id, loaded.manifest);
    try {
      await fsp.rm(dataFolder(id), { recursive: true, force: true });
    } catch (err) {
      return {
        ok: false,
        extension: cloneInstalledExtension(record),
        error: extensionError(
          'INSTALL_FAILED',
          `Could not clear the extension data for "${id}": ${extensionErrorMessage(err)}.`,
        ),
      };
    }
    const hadTop = Object.prototype.hasOwnProperty.call(file.choicesByExtensionId, id);
    const previousTop = hadTop ? cloneChoices(file.choicesByExtensionId[id]) : null;
    const previousChoices = cloneChoices(record.choices);
    const previousActivity = record.lastActivity ? { ...record.lastActivity } : undefined;
    if (hadTop) delete file.choicesByExtensionId[id];
    record.choices = {};
    delete record.lastActivity;
    const wasActive = record.enabled && host.isActive(id);
    let activationError: ExtensionError | null = null;
    if (wasActive) {
      const previousError = record.error ? copyError(record.error) : null;
      activationError = await reloadActiveRecord(record, loaded, record.settings, previousError);
    }
    const saveError = await saveState();
    if (saveError) {
      if (hadTop && previousTop) setOwn(file.choicesByExtensionId, id, previousTop);
      else delete file.choicesByExtensionId[id];
      record.choices = previousChoices;
      if (previousActivity) record.lastActivity = previousActivity;
      else delete record.lastActivity;
      return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    }
    bumpActivityEpoch(id);
    if (activationError) {
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(activationError) };
    }
    log(`[extensions] cleared data for ${id}`);
    return { ok: true, extension: cloneInstalledExtension(record) };
  }

  async function getIconInner(rawId: unknown): Promise<ExtensionIconResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return {
        ok: false,
        error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.'),
      };
    }
    let entry = lastIndexEntries?.find((item) => item.id === id);
    if (!entry) {
      const index = await fetchExtensionIndex(fetchImpl);
      if (!index.ok) {
        log(`[extensions] index unavailable: ${index.error.message}`);
        return { ok: false, error: index.error };
      }
      lastIndexEntries = index.extensions;
      entry = index.extensions.find((item) => item.id === id);
    }
    if (!entry) {
      return {
        ok: false,
        error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not in the index.`),
      };
    }
    if (!entry.iconUrl) {
      return {
        ok: false,
        error: extensionError('ASSET_MISSING', `Extension "${id}" has no icon URL in the index.`),
      };
    }
    const cached = iconCache.get(id);
    if (cached && cached.url === entry.iconUrl) return { ok: true, icon: cached.dataUrl };
    const download = await downloadExtensionIcon(entry, fetchImpl);
    if (!download.ok) {
      log(`[extensions] icon ${id} failed: ${download.error.message}`);
      return { ok: false, error: download.error };
    }
    const dataUrl = `data:image/png;base64,${download.bytes.toString('base64')}`;
    iconCache.set(id, { url: entry.iconUrl, dataUrl });
    return { ok: true, icon: dataUrl };
  }

  function getLogInner(rawId: unknown): ExtensionLogResult {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    if (!findRecord(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    return { ok: true, lines: host.logs(id) };
  }

  function clearLogInner(rawId: unknown): ExtensionLogClearResult {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    if (!findRecord(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    host.clearLogs(id);
    return { ok: true };
  }

  async function panelHtmlInner(rawId: string): Promise<string | null> {
    const id = idText(rawId);
    if (!isExtensionId(id)) return null;
    const record = findRecord(id);
    if (!record) return null;
    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok || !loaded.panelPath) return null;
    try {
      const info = await fsp.stat(loaded.panelPath);
      if (!info.isFile() || info.size > EXTENSION_PANEL_MAX_BYTES) return null;
      return await fsp.readFile(loaded.panelPath, 'utf8');
    } catch {
      return null;
    }
  }

  async function handleGetSoundLibrary(
    id: string,
    record: InstalledExtension,
    manifest: ExtensionManifest,
    message: ExtensionPanelMessage,
  ): Promise<ExtensionPanelResult> {
    const parsed = parsePanelPayload(message, ['requestId', 'offset', 'limit']);
    if (!parsed.ok) return panelRequestError(id, parsed.requestId, parsed.error);
    const { requestId, payload } = parsed;
    let offset = 0;
    if (Object.prototype.hasOwnProperty.call(payload, 'offset')) {
      if (
        typeof payload.offset !== 'number' ||
        !Number.isSafeInteger(payload.offset) ||
        payload.offset < 0 ||
        payload.offset > 1_000_000
      ) {
        return panelRequestError(
          id,
          requestId,
          extensionError('INVALID_CONFIG', 'offset must be an integer from 0 to 1000000.'),
        );
      }
      offset = payload.offset;
    }
    let limit = EXTENSION_PANEL_LIBRARY_DEFAULT_LIMIT;
    if (Object.prototype.hasOwnProperty.call(payload, 'limit')) {
      if (
        typeof payload.limit !== 'number' ||
        !Number.isSafeInteger(payload.limit) ||
        payload.limit < 1 ||
        payload.limit > EXTENSION_PANEL_LIBRARY_MAX_LIMIT
      ) {
        return panelRequestError(
          id,
          requestId,
          extensionError(
            'INVALID_CONFIG',
            `limit must be an integer from 1 to ${EXTENSION_PANEL_LIBRARY_MAX_LIMIT}.`,
          ),
        );
      }
      limit = payload.limit;
    }
    const page = panelLibraryPage(record, manifest, requestId, offset, limit);
    if (!page.ok) return panelRequestError(id, requestId, page.error);
    const responsePayload = { requestId, ok: true, result: page.value };
    if (!panelResponseFits(responsePayload)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', 'The sound library page is too large for the panel.'),
      );
    }
    if (!sendHostResponse(id, responsePayload)) {
      return { ok: false, error: extensionError('LOAD_FAILED', 'Could not deliver the panel response.') };
    }
    return { ok: true };
  }

  async function handleSaveChoice(
    id: string,
    manifest: ExtensionManifest,
    message: ExtensionPanelMessage,
  ): Promise<ExtensionPanelResult> {
    const parsed = parsePanelPayload(message, ['requestId', 'soundId', 'choice']);
    if (!parsed.ok) return panelRequestError(id, parsed.requestId, parsed.error);
    const { requestId, payload } = parsed;
    const soundId = typeof payload.soundId === 'string' ? payload.soundId : '';
    if (!isSoundId(soundId)) {
      return panelRequestError(id, requestId, extensionError('INVALID_CONFIG', 'soundId is not valid.'));
    }
    if (!libraryHasSound(soundId)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Sound "${soundId}" is not in the sound library.`),
      );
    }
    if (!soundAllowed(manifest, soundId)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Sound "${soundId}" is not in the sound list of extension "${id}".`),
      );
    }
    const choice = panelChoiceValue(manifest, payload.choice, true);
    if (!choice.ok) {
      return panelRequestError(
        id,
        requestId,
        extensionError(
          'INVALID_CONFIG',
          `The choice for extension "${id}" on sound "${soundId}" is invalid: ${choice.message}.`,
        ),
      );
    }
    const successResult = { soundId, choice: choice.value };
    if (!panelSuccessFits(requestId, successResult)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', 'The choice response is too large for the panel.'),
      );
    }
    const outcome = await runExclusive(async () => {
      const record = findRecord(id);
      if (!record || !acceptsSignals(record)) {
        return {
          ok: false as const,
          error: extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
        };
      }
      if (!host.isPanelOpen(id)) {
        return {
          ok: false as const,
          error: extensionError('LOAD_FAILED', `The panel for extension "${id}" is not open.`),
        };
      }
      return saveChoiceInner(id, soundId, choice.value, { requireLibrarySound: true });
    });
    if (!outcome.ok) return panelRequestError(id, requestId, outcome.error);
    if (!sendHostResponse(id, { requestId, ok: true, result: successResult })) {
      return { ok: false, error: extensionError('LOAD_FAILED', 'Could not deliver the panel response.') };
    }
    return { ok: true };
  }

  async function handleSaveSettings(
    id: string,
    manifest: ExtensionManifest,
    message: ExtensionPanelMessage,
  ): Promise<ExtensionPanelResult> {
    const parsed = parsePanelPayload(message, ['requestId', 'patch']);
    if (!parsed.ok) return panelRequestError(id, parsed.requestId, parsed.error);
    const { requestId, payload } = parsed;
    if (!isRecord(payload.patch)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', 'patch must be a JSON object.'),
      );
    }
    const patch = payload.patch;
    const fieldByKey = new Map(extensionSettingsFields(manifest.settings).map((field) => [field.key, field]));
    for (const key of Object.keys(patch).sort()) {
      const field = fieldByKey.get(key);
      if (!field) {
        return panelRequestError(
          id,
          requestId,
          extensionError('INVALID_CONFIG', `"${key}" is not a setting of extension "${id}".`),
        );
      }
      if (field.kind === 'unsupported') {
        return panelRequestError(
          id,
          requestId,
          extensionError('INVALID_CONFIG', `"${key}" cannot be saved from a panel.`),
        );
      }
    }
    const tooLarge = () =>
      extensionError(
        'INVALID_CONFIG',
        'The settings are too large to return to the panel. Save them from the Extensions page.',
      );
    type SaveOutcome =
      | { ok: true; result: { settings: Record<string, unknown>; status: string } }
      | { ok: false; error: ExtensionError };
    // Merge and validate inside the exclusive queue so a concurrent settings
    // save cannot be overwritten by a patch based on older values.
    const outcome = await runExclusive(async (): Promise<SaveOutcome> => {
      const latest = findRecord(id);
      if (!latest || !acceptsSignals(latest)) {
        return {
          ok: false,
          error: extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
        };
      }
      if (!host.isPanelOpen(id)) {
        return {
          ok: false,
          error: extensionError('LOAD_FAILED', `The panel for extension "${id}" is not open.`),
        };
      }
      const current = extensionSettingsForHost(manifest.settings, latest.settings);
      const merged: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(current)) setOwn(merged, key, value);
      for (const [key, value] of Object.entries(patch)) setOwn(merged, key, value);
      const checked = validateExtensionSettings(manifest.settings, merged);
      if (!checked.ok) {
        return {
          ok: false,
          error: extensionError(
            'INVALID_CONFIG',
            `The settings for extension "${id}" are invalid: ${checked.errors.join('; ')}.`,
          ),
        };
      }
      if (Object.keys(patch).length === 0) {
        const result = { settings: current, status: latest.status };
        if (!panelSuccessFits(requestId, result)) return { ok: false, error: tooLarge() };
        return { ok: true, result };
      }
      if (!panelSuccessFits(requestId, { settings: checked.value, status: 'needs_setup' })) {
        return { ok: false, error: tooLarge() };
      }
      const saved = await saveSettingsInner(id, checked.value);
      if (!saved.ok) return { ok: false, error: saved.error };
      return {
        ok: true,
        result: {
          settings: extensionSettingsForHost(manifest.settings, saved.extension?.settings),
          status: saved.extension?.status ?? 'error',
        },
      };
    });
    if (!outcome.ok) return panelRequestError(id, requestId, outcome.error);
    const responsePayload = { requestId, ok: true, result: outcome.result };
    if (!panelResponseFits(responsePayload)) return panelRequestError(id, requestId, tooLarge());
    if (!sendHostResponse(id, responsePayload)) {
      return { ok: false, error: extensionError('LOAD_FAILED', 'Could not deliver the panel response.') };
    }
    return { ok: true };
  }

  async function handleTestChoice(
    id: string,
    record: InstalledExtension,
    manifest: ExtensionManifest,
    message: ExtensionPanelMessage,
  ): Promise<ExtensionPanelResult> {
    const parsed = parsePanelPayload(message, ['requestId', 'soundId', 'choice']);
    if (!parsed.ok) return panelRequestError(id, parsed.requestId, parsed.error);
    const { requestId, payload } = parsed;
    if (!manifest.triggers.includes('sound.play')) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Extension "${id}" does not declare the sound.play trigger.`),
      );
    }
    const soundId = typeof payload.soundId === 'string' ? payload.soundId : '';
    if (!isSoundId(soundId)) {
      return panelRequestError(id, requestId, extensionError('INVALID_CONFIG', 'soundId is not valid.'));
    }
    if (!libraryHasSound(soundId)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Sound "${soundId}" is not in the sound library.`),
      );
    }
    if (!soundAllowed(manifest, soundId)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Sound "${soundId}" is not in the sound list of extension "${id}".`),
      );
    }
    const choice = panelChoiceValue(manifest, payload.choice, false);
    if (!choice.ok || !choice.value) {
      return panelRequestError(
        id,
        requestId,
        extensionError(
          'INVALID_CONFIG',
          `The test choice for extension "${id}" on sound "${soundId}" is invalid: ${choice.ok ? 'must be a JSON object' : choice.message}.`,
        ),
      );
    }
    const current = findRecord(id);
    if (!current || !acceptsSignals(current)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
      );
    }
    if (!host.isPanelOpen(id)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('LOAD_FAILED', `The panel for extension "${id}" is not open.`),
        false,
      );
    }
    const { outcome, current: after } = await deliverTestSignal(id, record, choice.value);
    if (!after) {
      return panelRequestError(
        id,
        requestId,
        extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" was removed before the test finished.`),
      );
    }
    if (!outcome.ok) return panelRequestError(id, requestId, outcome.error);
    const responsePayload = { requestId, ok: true, result: { soundId, tested: true } };
    if (!sendHostResponse(id, responsePayload)) {
      return { ok: false, error: extensionError('LOAD_FAILED', 'Could not deliver the panel response.') };
    }
    return { ok: true };
  }

  async function handleHostPanelMessage(
    id: string,
    record: InstalledExtension,
    message: ExtensionPanelMessage,
  ): Promise<ExtensionPanelResult> {
    const requestId =
      isRecord(message.payload) && isExtensionPanelRequestId(message.payload.requestId)
        ? message.payload.requestId
        : null;
    if (!host.isPanelOpen(id)) {
      return { ok: false, error: extensionError('LOAD_FAILED', `The panel for extension "${id}" is not open.`) };
    }
    const manifest = manifestForRecord(record);
    if (!manifest) {
      return panelRequestError(
        id,
        requestId,
        extensionError('LOAD_FAILED', `Could not read the manifest for extension "${id}".`),
      );
    }
    if (!manifest.panel) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `Extension "${id}" does not declare a panel.`),
      );
    }
    if (message.type === EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `The panel request "${message.type}" is handled by the app page.`),
      );
    }
    if (!isExtensionPanelHostRequestType(message.type)) {
      return panelRequestError(
        id,
        requestId,
        extensionError('INVALID_CONFIG', `The panel request "${message.type}" is not supported.`),
      );
    }
    switch (message.type) {
      case 'sidetone.getSoundLibrary':
        return handleGetSoundLibrary(id, record, manifest, message);
      case 'sidetone.saveChoice':
        return handleSaveChoice(id, manifest, message);
      case 'sidetone.saveSettings':
        return handleSaveSettings(id, manifest, message);
      case 'sidetone.testChoice':
        return handleTestChoice(id, record, manifest, message);
    }
  }

  async function sendPanelMessageInner(rawId: unknown, rawMessage: unknown): Promise<ExtensionPanelResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    if (!acceptsSignals(record)) {
      return {
        ok: false,
        error: extensionError('LOAD_FAILED', `Extension "${id}" is not active and ready.`),
      };
    }
    const checked = validateExtensionPanelMessage(rawMessage);
    if (!checked.ok) {
      const error = extensionError(
        'INVALID_CONFIG',
        `The panel message for extension "${id}" is invalid: ${checked.errors.join('; ')}.`,
      );
      if (
        isRecord(rawMessage) &&
        isExtensionPanelProtocolType(rawMessage.type) &&
        rawMessage.type !== EXTENSION_PANEL_RESPONSE_TYPE &&
        host.isPanelOpen(id)
      ) {
        const requestId =
          isRecord(rawMessage.payload) && isExtensionPanelRequestId(rawMessage.payload.requestId)
            ? rawMessage.payload.requestId
            : null;
        return panelRequestError(id, requestId, error);
      }
      return { ok: false, error };
    }
    if (isExtensionPanelProtocolType(checked.value.type)) {
      return handleHostPanelMessage(id, record, checked.value);
    }
    let outcome: ExtensionHostResult;
    try {
      outcome = await awaitHostOutcome(host.emitPanelMessage(id, checked.value), id, 'onPanelMessage');
    } catch (err) {
      const message = extensionErrorMessage(err);
      const prefix = `Extension "${id}" onPanelMessage failed: `;
      outcome = {
        ok: false,
        error: extensionError('LOAD_FAILED', message.startsWith(prefix) ? message : `${prefix}${message}`),
      };
    }
    if (!outcome.ok) {
      const current = findRecord(id);
      if (current && acceptsSignals(current)) {
        log(`[extensions] ${outcome.error.message}`);
        await runExclusive(async () => {
          const latest = findRecord(id);
          if (!latest || !acceptsSignals(latest)) return;
          latest.error = copyError(outcome.error);
          const saveError = await saveState();
          if (saveError) log(`[extensions] could not save the last error for ${id}: ${saveError.message}`);
        });
      }
      return { ok: false, error: copyError(outcome.error) };
    }
    return { ok: true };
  }

  async function details(rawId: string): Promise<ExtensionDetailsResult> {
    const id = idText(rawId);
    if (!isExtensionId(id)) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', 'The extension id is not valid.') };
    }
    const record = findRecord(id);
    if (!record) {
      return { ok: false, error: extensionError('EXTENSION_NOT_FOUND', `Extension "${id}" is not installed.`) };
    }
    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok) return { ok: false, extension: cloneInstalledExtension(record), error: loaded.error };
    manifests.set(id, loaded.manifest);
    const extension = cloneInstalledExtension(record);
    extension.settings = extensionSettingsForHost(loaded.manifest.settings, record.settings);
    let icon: string | undefined;
    try {
      const info = await fsp.stat(loaded.iconPath);
      if (info.isFile() && info.size <= MAX_DETAIL_ICON_BYTES) {
        const bytes = await fsp.readFile(loaded.iconPath);
        if (
          bytes.length >= PNG_SIGNATURE.length &&
          bytes.length <= MAX_DETAIL_ICON_BYTES &&
          bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
        ) {
          icon = `data:image/png;base64,${bytes.toString('base64')}`;
        }
      }
    } catch {
      /* the icon is optional for the detail page */
    }
    return {
      ok: true,
      extension,
      manifest: loaded.manifest,
      secrets: secretStore.info(id, loaded.manifest.secrets ?? []),
      secureStorageAvailable: secretStore.isAvailable(),
      ...(icon ? { icon } : {}),
    };
  }

  return {
    start: () => {
      if (!startPromise) startPromise = runExclusive(startInner);
      return startPromise;
    },
    ready: () => startPromise ?? Promise.resolve(),
    shutdown: () =>
      runExclusive(async () => {
        await host.stopAll();
      }),
    restart: () => {
      const task = runExclusive(async () => {
        await host.stopAll();
        await activateStoredExtensions();
      });
      startPromise = task;
      return task;
    },
    async listAvailable() {
      const result = await fetchExtensionIndex(fetchImpl);
      if (!result.ok) log(`[extensions] index unavailable: ${result.error.message}`);
      else lastIndexEntries = result.extensions;
      return result;
    },
    listInstalled: () => file.extensions.map(cloneInstalledExtension),
    storeWarning: () => storeWarning,
    getDetails: (id) => details(id),
    getIcon: (id) => getIconInner(id),
    panelHtml: (id) => panelHtmlInner(id),
    install: (id) => runExclusive(() => installInner(id)),
    enable: (id) => runExclusive(() => enableInner(id)),
    disable: (id) => runExclusive(() => disableInner(id)),
    saveSettings: (id, settings) => runExclusive(() => saveSettingsInner(id, settings)),
    saveChoice: (id, soundId, choice) => runExclusive(() => saveChoiceInner(id, soundId, choice)),
    saveSecret: (id, name, value) => runExclusive(() => saveSecretInner(id, name, value)),
    clearSecret: (id, name) => runExclusive(() => clearSecretInner(id, name)),
    clearData: (id) => runExclusive(() => clearDataInner(id)),
    getLog: (id) => getLogInner(id),
    clearLog: (id) => clearLogInner(id),
    removeExtension: (id) => runExclusive(() => removeExtensionInner(id)),
    emitSignal: (signal) => emitSignalInner(signal),
    testSignal: (id, soundId) => testSignalInner(id, soundId),
    sendPanelMessage: (id, message) => sendPanelMessageInner(id, message),
    setPanelOpen: (id, open) => {
      if (!isExtensionId(id)) return;
      host.setPanelOpen(id, open === true);
    },
    clearPanelOpen: () => host.clearOpenPanels(),
  };
}
