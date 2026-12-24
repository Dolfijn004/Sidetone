import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EXTENSION_LOG_BUFFER_LINES,
  extensionError,
  extensionErrorMessage,
  isExtensionErrorCode,
  validateExtensionPanelMessage,
  type ExtensionError,
  type ExtensionManifest,
  type ExtensionPanelMessage,
  type ExtensionPermissionName,
} from '../src/shared/extensions.js';
import { withTimeout, type ActivityPause } from './extensions-timeout.js';

export type ExtensionPermissionContext = {
  /** Frozen list of permission names declared in the manifest. */
  list: readonly ExtensionPermissionName[];
  /** True when the manifest declares this permission name. */
  has(name: string): boolean;
};

export type ExtensionLog = (message: unknown) => void;

/** Read-only access to secrets that the manifest declares. */
export type ExtensionSecretsContext = {
  get(name: string): Promise<string | null>;
};

export type ExtensionSecretReader = (id: string, name: string) => string | null;

export type ExtensionEnableContext = {
  id: string;
  version: string;
  directory: string;
  /** Writable folder outside the install folder; kept across reinstall and removal. */
  dataDirectory: string;
  settings: Record<string, unknown>;
  permissions: ExtensionPermissionContext;
  secrets: ExtensionSecretsContext;
  log: ExtensionLog;
};

export type ExtensionSignalContext = {
  choice: Record<string, unknown> | null;
  /** True only for the Test button signal, never for a real library sound. */
  test: boolean;
  dataDirectory: string;
  permissions: ExtensionPermissionContext;
  secrets: ExtensionSecretsContext;
  log: ExtensionLog;
};

/** Panel context: read-only declared secrets plus legacy read/write helpers for panels. */
export type ExtensionPanelContext = {
  dataDirectory: string;
  permissions: ExtensionPermissionContext;
  secrets: ExtensionSecretsContext;
  log: ExtensionLog;
  /** Send a JSON panel message to the open panel frame. Returns false when it is invalid, no panel is open or the context is closed. */
  post(message: unknown): boolean;
  /** Older fork contract: read one declared secret by key. */
  getSecret(name: string): Promise<string | null>;
  /** Older fork contract: store one declared secret by key. */
  setSecret(name: string, value: string): Promise<void>;
  /** Older fork contract: remove one declared secret by key. */
  deleteSecret(name: string): Promise<void>;
};

type ExtensionModule = {
  onEnable?: (context: ExtensionEnableContext) => unknown;
  onDisable?: () => unknown;
  onSignal?: (signal: unknown, context: ExtensionSignalContext) => unknown;
  onPanelMessage?: (message: unknown, context: ExtensionPanelContext) => unknown;
};

type ActiveExtension = {
  module: ExtensionModule;
  dataDirectory: string;
  permissions: ExtensionPermissionContext;
  secrets: ExtensionSecretsContext;
  declaredSecrets: ReadonlySet<string>;
  log: ExtensionLog;
};

export type ExtensionHostResult =
  | { ok: true; status?: 'needs_setup'; result?: string; skipped?: true }
  | { ok: false; error: ExtensionError };

export type ExtensionHost = {
  enable(input: {
    manifest: ExtensionManifest;
    directory: string;
    entryPath: string;
    /** Writable folder outside the install folder; kept across reinstall and removal. */
    dataDirectory: string;
    settings?: Record<string, unknown>;
  }): Promise<ExtensionHostResult>;
  disable(id: string): Promise<ExtensionHostResult>;
  isActive(id: string): boolean;
  /** Calls onSignal once with its per-sound choice. A synchronous throw is returned at once; a promise settles later. */
  emitSignal(
    id: string,
    signal: unknown,
    choice?: Record<string, unknown> | null,
    test?: boolean,
  ): ExtensionHostResult | Promise<ExtensionHostResult>;
  /** Calls onPanelMessage for one validated panel message. */
  emitPanelMessage(id: string, message: unknown): ExtensionHostResult | Promise<ExtensionHostResult>;
  /** Marks whether the renderer currently shows this extension's panel view. */
  setPanelOpen(id: string, open: boolean): void;
  /** True while the renderer currently shows this extension's panel view. */
  isPanelOpen(id: string): boolean;
  /** Forget every open panel, for example when the app page reloads. */
  clearOpenPanels(): void;
  stopAll(): Promise<void>;
  /** Last context.log lines for one extension, oldest first. Memory only. */
  logs(id: string): string[];
  clearLogs(id: string): void;
};

const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<unknown>;

export const DEFAULT_ENABLE_TIMEOUT_MS = 10_000;
export const DEFAULT_DISABLE_TIMEOUT_MS = 5_000;
export const MAX_EXTENSION_LOG_CHARS = 1000;
const MAX_TIMER_MS = 60_000;
let importSequence = 0;

function insideDirectory(directory: string, file: string): boolean {
  const root = path.resolve(directory);
  const full = path.resolve(file);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return full.startsWith(prefix);
}

function cloneContextSettings(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  try {
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    return copy && typeof copy === 'object' && !Array.isArray(copy) ? (copy as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function createPermissions(manifest: ExtensionManifest): ExtensionPermissionContext {
  const list = Object.freeze(manifest.permissions.map((entry) => entry.name));
  return Object.freeze({
    list,
    has(name: string) {
      return typeof name === 'string' && (list as readonly string[]).includes(name);
    },
  });
}

function createExtensionLog(
  id: string,
  sink: (message: string) => void,
  onLine?: (line: string) => void,
): ExtensionLog {
  return (message: unknown) => {
    let text: string;
    if (typeof message === 'string') {
      text = message;
    } else if (message instanceof Error) {
      text = message.message || message.name;
    } else {
      try {
        text = JSON.stringify(message) ?? String(message);
      } catch {
        text = String(message);
      }
    }
    const clean = text.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_EXTENSION_LOG_CHARS);
    const line = clean || '(empty message)';
    if (onLine) {
      try {
        onLine(line);
      } catch {
        /* the log buffer must never break an extension */
      }
    }
    try {
      sink(`[extensions:${id}] ${line}`);
    } catch {
      /* a log sink must never break an extension */
    }
  };
}

/** Extract the optional short result summary an onSignal may return. */
function signalResultSummary(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = (value as { result?: unknown }).result;
  if (typeof raw !== 'string') return undefined;
  const clean = raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  return clean || undefined;
}

/** false means the extension deliberately ignored the signal; do not record activity. */
function signalOutcome(value: unknown): ExtensionHostResult {
  if (value === false) return { ok: true, skipped: true };
  const summary = signalResultSummary(value);
  return summary ? { ok: true, result: summary } : { ok: true };
}

function reportedHostError(id: string, action: string, err: unknown): ExtensionError {
  const record = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
  const code = record && isExtensionErrorCode(record.code) ? record.code : 'LOAD_FAILED';
  const recoverable = record && typeof record.recoverable === 'boolean' ? record.recoverable : true;
  return extensionError(code, `Extension "${id}" ${action}: ${extensionErrorMessage(err)}`, recoverable);
}

function boundedTimeout(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(MAX_TIMER_MS, Math.floor(value)));
}

function createSecrets(
  id: string,
  manifest: ExtensionManifest,
  readSecret: ExtensionSecretReader,
  activity?: ActivityPause,
): ExtensionSecretsContext {
  const declared = new Set((manifest.secrets ?? []).map((entry) => entry.name));
  return Object.freeze({
    async get(name: string): Promise<string | null> {
      if (typeof name !== 'string' || !declared.has(name)) {
        const label = typeof name === 'string' ? name.slice(0, 80) : '';
        const error = new Error(`Secret "${label}" is not declared by extension "${id}".`);
        (error as Error & { code?: string }).code = 'INVALID_CONFIG';
        throw error;
      }
      try {
        const value = activity ? activity.run(() => readSecret(id, name)) : readSecret(id, name);
        return typeof value === 'string' ? value : null;
      } catch {
        return null;
      }
    },
  });
}

/**
 * Host for installed first-party extensions. Each enable imports the entry as
 * a fresh ES module, calls onEnable if present and keeps the module active
 * until disable or stopAll. Extension modules have no imports from this file;
 * they only receive the fixed API: onEnable(context), onDisable(),
 * onSignal(signal, { choice, test, dataDirectory, permissions, secrets, log }).
 * A lifecycle function that never settles is stopped by a timeout and fails
 * with LOAD_FAILED, so a broken extension cannot hang startup or toggle.
 * A thrown Error with a known extension error code keeps that code; an onEnable
 * return value of { status: 'needs_setup' } keeps the extension active but not ready.
 */
export function createExtensionHost(
  options: {
    log?: (message: string) => void;
    enableTimeoutMs?: number;
    disableTimeoutMs?: number;
    readSecret?: ExtensionSecretReader;
    writeSecret?: (id: string, name: string, value: string, isActive?: () => boolean) => Promise<void> | void;
    deleteSecret?: (id: string, name: string, isActive?: () => boolean) => Promise<void> | void;
    activity?: ActivityPause;
    /** Sink for messages an extension posts to its panel. False means the message was not sent. */
    panelSink?: (id: string, message: ExtensionPanelMessage) => boolean | void;
  } = {},
): ExtensionHost {
  const log = options.log ?? (() => undefined);
  const enableTimeoutMs = boundedTimeout(options.enableTimeoutMs, DEFAULT_ENABLE_TIMEOUT_MS);
  const disableTimeoutMs = boundedTimeout(options.disableTimeoutMs, DEFAULT_DISABLE_TIMEOUT_MS);
  const readSecret: ExtensionSecretReader = options.readSecret ?? (() => null);
  const activity = options.activity;
  const panelSink = options.panelSink ?? (() => false);
  const active = new Map<string, ActiveExtension>();
  const openPanels = new Set<string>();
  const logBuffers = new Map<string, string[]>();

  function panelPost(activeEntry: ActiveExtension, id: string): (message: unknown) => boolean {
    return (message: unknown) => {
      if (active.get(id) !== activeEntry || !openPanels.has(id)) return false;
      const checked = validateExtensionPanelMessage(message);
      if (!checked.ok) return false;
      try {
        return panelSink(id, checked.value) !== false;
      } catch {
        return false;
      }
    };
  }

  function panelSecretContext(activeEntry: ActiveExtension, id: string): Pick<ExtensionPanelContext, 'secrets' | 'getSecret' | 'setSecret' | 'deleteSecret'> {
    const contextActive = (): boolean => active.get(id) === activeEntry;
    const requireActive = (): void => {
      if (!contextActive()) {
        const error = new Error(`The panel context for extension "${id}" is closed.`);
        (error as Error & { code?: string }).code = 'LOAD_FAILED';
        throw error;
      }
    };
    const requireDeclared = (name: string): void => {
      requireActive();
      if (typeof name !== 'string' || !activeEntry.declaredSecrets.has(name)) {
        const error = new Error(`Secret "${typeof name === 'string' ? name.slice(0, 80) : ''}" is not declared by extension "${id}".`);
        (error as Error & { code?: string }).code = 'INVALID_CONFIG';
        throw error;
      }
    };
    const secrets: ExtensionSecretsContext = Object.freeze({
      async get(name: string): Promise<string | null> {
        requireActive();
        return activeEntry.secrets.get(name);
      },
    });
    return {
      secrets,
      async getSecret(name: string): Promise<string | null> {
        requireDeclared(name);
        try {
          return await activeEntry.secrets.get(name);
        } catch {
          return null;
        }
      },
      async setSecret(name: string, value: string): Promise<void> {
        requireDeclared(name);
        if (!options.writeSecret) throw new Error('The secret store is not available.');
        await options.writeSecret(id, name, value, contextActive);
      },
      async deleteSecret(name: string): Promise<void> {
        requireDeclared(name);
        if (!options.deleteSecret) throw new Error('The secret store is not available.');
        await options.deleteSecret(id, name, contextActive);
      },
    };
  }

  function appendLogLine(id: string, line: string): void {
    const lines = logBuffers.get(id) ?? [];
    lines.push(line);
    if (lines.length > EXTENSION_LOG_BUFFER_LINES) lines.splice(0, lines.length - EXTENSION_LOG_BUFFER_LINES);
    logBuffers.set(id, lines);
  }

  async function cleanupAfterFailedEnable(module: ExtensionModule): Promise<void> {
    const onDisable = module.onDisable;
    if (!onDisable) return;
    try {
      await withTimeout(
        Promise.resolve().then(() => onDisable()),
        disableTimeoutMs,
        `Extension "onDisable"`,
        activity,
      );
    } catch {
      /* best effort cleanup after a failed enable */
    }
  }

  async function enable(input: {
    manifest: ExtensionManifest;
    directory: string;
    entryPath: string;
    dataDirectory: string;
    settings?: Record<string, unknown>;
  }): Promise<ExtensionHostResult> {
    const id = input.manifest.id;
    if (active.has(id)) return { ok: true };
    const root = path.resolve(input.directory);
    const entry = path.resolve(input.entryPath);
    if (!insideDirectory(root, entry)) {
      return {
        ok: false,
        error: extensionError('INVALID_PACKAGE', `The entry file for extension "${id}" is outside its folder.`),
      };
    }
    const isFile = await fsp
      .stat(entry)
      .then((info) => info.isFile())
      .catch(() => false);
    if (!isFile) {
      return {
        ok: false,
        error: extensionError('LOAD_FAILED', `The entry file for extension "${id}" is missing.`),
      };
    }

    const rawDataDirectory = typeof input.dataDirectory === 'string' ? input.dataDirectory.trim() : '';
    if (!rawDataDirectory) {
      return {
        ok: false,
        error: extensionError('LOAD_FAILED', `The data folder for extension "${id}" is missing.`),
      };
    }
    const dataDirectory = path.resolve(rawDataDirectory);
    if (
      dataDirectory === root ||
      insideDirectory(root, dataDirectory) ||
      insideDirectory(dataDirectory, root)
    ) {
      return {
        ok: false,
        error: extensionError(
          'LOAD_FAILED',
          `The data folder for extension "${id}" must be separate from its install folder.`,
        ),
      };
    }

    let loaded: unknown;
    try {
      const url = `${pathToFileURL(entry).href}?sidetone=${++importSequence}`;
      loaded = await withTimeout(
        nativeImport(url),
        enableTimeoutMs,
        `Extension "${id}" load`,
        activity,
      );
    } catch (err) {
      return {
        ok: false,
        error: extensionError('LOAD_FAILED', `Could not load extension "${id}": ${extensionErrorMessage(err)}`),
      };
    }
    if (!loaded || typeof loaded !== 'object') {
      return {
        ok: false,
        error: extensionError('LOAD_FAILED', `Extension "${id}" did not export a module.`),
      };
    }

    const exports = loaded as Record<string, unknown>;
    for (const name of ['onEnable', 'onDisable', 'onSignal', 'onPanelMessage'] as const) {
      if (name in exports && typeof exports[name] !== 'function') {
        return {
          ok: false,
          error: extensionError('LOAD_FAILED', `The export "${name}" of extension "${id}" must be a function.`),
        };
      }
    }
    const module: ExtensionModule = {
      onEnable:
        typeof exports.onEnable === 'function'
          ? (exports.onEnable as (context: ExtensionEnableContext) => unknown)
          : undefined,
      onDisable: typeof exports.onDisable === 'function' ? (exports.onDisable as () => unknown) : undefined,
      onSignal:
        typeof exports.onSignal === 'function'
          ? (exports.onSignal as (signal: unknown, context: ExtensionSignalContext) => unknown)
          : undefined,
      onPanelMessage:
        typeof exports.onPanelMessage === 'function'
          ? (exports.onPanelMessage as (message: unknown, context: ExtensionPanelContext) => unknown)
          : undefined,
    };

    const permissions = createPermissions(input.manifest);
    const secrets = createSecrets(id, input.manifest, readSecret, activity);
    const extensionLog = createExtensionLog(id, log, (line) => appendLogLine(id, line));
    try {
      await fsp.mkdir(dataDirectory, { recursive: true });
    } catch (err) {
      return {
        ok: false,
        error: extensionError(
          'LOAD_FAILED',
          `Could not create the data folder for extension "${id}": ${extensionErrorMessage(err)}`,
        ),
      };
    }

    let needsSetup = false;
    const onEnable = module.onEnable;
    if (onEnable) {
      let enableResult: unknown;
      try {
        enableResult = await withTimeout(
          Promise.resolve().then(() =>
            onEnable({
              id,
              version: input.manifest.version,
              directory: root,
              dataDirectory,
              settings: cloneContextSettings(input.settings),
              permissions,
              secrets,
              log: extensionLog,
            }),
          ),
          enableTimeoutMs,
          `Extension "${id}" onEnable`,
          activity,
        );
      } catch (err) {
        await cleanupAfterFailedEnable(module);
        return {
          ok: false,
          error: reportedHostError(id, 'failed to enable', err),
        };
      }
      needsSetup =
        typeof enableResult === 'object' &&
        enableResult !== null &&
        (enableResult as { status?: unknown }).status === 'needs_setup';
    }

    const declaredSecrets = new Set((input.manifest.secrets ?? []).map((entry) => entry.name));
    openPanels.delete(id);
    active.set(id, { module, dataDirectory, permissions, secrets, declaredSecrets, log: extensionLog });
    return needsSetup ? { ok: true, status: 'needs_setup' } : { ok: true };
  }

  async function disable(id: string): Promise<ExtensionHostResult> {
    const activeEntry = active.get(id);
    if (!activeEntry) return { ok: true };
    active.delete(id);
    openPanels.delete(id);
    const onDisable = activeEntry.module.onDisable;
    if (!onDisable) return { ok: true };
    try {
      await withTimeout(
        Promise.resolve().then(() => onDisable()),
        disableTimeoutMs,
        `Extension "${id}" onDisable`,
        activity,
      );
      return { ok: true };
    } catch (err) {
      const error = reportedHostError(id, 'failed to disable', err);
      log(`[extensions] ${error.message}`);
      return { ok: false, error };
    }
  }

  return {
    enable,
    disable,
    isActive: (id) => active.has(id),
    emitSignal(id, signal, choice = null, test = false) {
      const activeEntry = active.get(id);
      if (!activeEntry) {
        return { ok: false, error: extensionError('LOAD_FAILED', `Extension "${id}" is not loaded.`) };
      }
      const onSignal = activeEntry.module.onSignal;
      if (!onSignal) return { ok: true };
      const context: ExtensionSignalContext = {
        choice: choice ?? null,
        test: test === true,
        dataDirectory: activeEntry.dataDirectory,
        permissions: activeEntry.permissions,
        secrets: activeEntry.secrets,
        log: activeEntry.log,
      };
      let result: unknown;
      try {
        result = onSignal(signal, context);
      } catch (err) {
        return {
          ok: false,
          error: reportedHostError(id, 'onSignal failed', err),
        };
      }
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).then(
          (resolved) => signalOutcome(resolved),
          (err) => ({
            ok: false as const,
            error: reportedHostError(id, 'onSignal failed', err),
          }),
        );
      }
      return signalOutcome(result);
    },
    emitPanelMessage(id, message) {
      const activeEntry = active.get(id);
      if (!activeEntry) {
        return { ok: false, error: extensionError('LOAD_FAILED', `Extension "${id}" is not loaded.`) };
      }
      const checked = validateExtensionPanelMessage(message);
      if (!checked.ok) {
        return {
          ok: false,
          error: extensionError(
            'INVALID_CONFIG',
            `The panel message for extension "${id}" is invalid: ${checked.errors.join('; ')}.`,
          ),
        };
      }
      const onPanelMessage = activeEntry.module.onPanelMessage;
      if (!onPanelMessage) return { ok: true };
      const context: ExtensionPanelContext = {
        dataDirectory: activeEntry.dataDirectory,
        permissions: activeEntry.permissions,
        log: activeEntry.log,
        post: panelPost(activeEntry, id),
        ...panelSecretContext(activeEntry, id),
      };
      let result: unknown;
      try {
        result = onPanelMessage(checked.value, context);
      } catch (err) {
        return {
          ok: false,
          error: reportedHostError(id, 'onPanelMessage failed', err),
        };
      }
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).then(
          () => ({ ok: true as const }),
          (err) => ({
            ok: false as const,
            error: reportedHostError(id, 'onPanelMessage failed', err),
          }),
        );
      }
      return { ok: true };
    },
    logs: (id) => [...(logBuffers.get(id) ?? [])],
    clearLogs: (id) => {
      logBuffers.delete(id);
    },
    setPanelOpen(id, open) {
      if (open && active.has(id)) openPanels.add(id);
      else openPanels.delete(id);
    },
    isPanelOpen: (id) => openPanels.has(id),
    clearOpenPanels() {
      openPanels.clear();
    },
    async stopAll() {
      const ids = [...active.keys()];
      await Promise.all(
        ids.map(async (id) => {
          const result = await disable(id);
          if (!result.ok) log(`[extensions] ${result.error.message}`);
        }),
      );
    },
  };
}
