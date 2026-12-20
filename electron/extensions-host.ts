import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  extensionError,
  extensionErrorMessage,
  type ExtensionError,
  type ExtensionManifest,
} from '../src/shared/extensions.js';

export type ExtensionEnableContext = {
  id: string;
  version: string;
  directory: string;
  settings: Record<string, unknown>;
};

export type ExtensionSignalContext = {
  choice: Record<string, unknown> | null;
  /** True only for the Test button signal, never for a real library sound. */
  test: boolean;
};

type ExtensionModule = {
  onEnable?: (context: ExtensionEnableContext) => unknown;
  onDisable?: () => unknown;
  onSignal?: (signal: unknown, context: ExtensionSignalContext) => unknown;
};

export type ExtensionHostResult = { ok: true } | { ok: false; error: ExtensionError };

export type ExtensionHost = {
  enable(input: {
    manifest: ExtensionManifest;
    directory: string;
    entryPath: string;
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
  stopAll(): Promise<void>;
};

const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<unknown>;

export const DEFAULT_ENABLE_TIMEOUT_MS = 10_000;
export const DEFAULT_DISABLE_TIMEOUT_MS = 5_000;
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

function boundedTimeout(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(MAX_TIMER_MS, Math.floor(value)));
}

function withTimeout<T>(value: T | PromiseLike<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`${label} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    Promise.resolve(value).then(
      (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Host for installed first-party extensions. Each enable imports the entry as
 * a fresh ES module, calls onEnable if present and keeps the module active
 * until disable or stopAll. Extension modules have no imports from this file;
 * they only receive the fixed API: onEnable(context), onDisable(),
 * onSignal(signal, { choice, test }).
 * A lifecycle function that never settles is stopped by a timeout and fails
 * with LOAD_FAILED, so a broken extension cannot hang startup or toggle.
 */
export function createExtensionHost(
  options: { log?: (message: string) => void; enableTimeoutMs?: number; disableTimeoutMs?: number } = {},
): ExtensionHost {
  const log = options.log ?? (() => undefined);
  const enableTimeoutMs = boundedTimeout(options.enableTimeoutMs, DEFAULT_ENABLE_TIMEOUT_MS);
  const disableTimeoutMs = boundedTimeout(options.disableTimeoutMs, DEFAULT_DISABLE_TIMEOUT_MS);
  const active = new Map<string, ExtensionModule>();

  async function cleanupAfterFailedEnable(module: ExtensionModule): Promise<void> {
    const onDisable = module.onDisable;
    if (!onDisable) return;
    try {
      await withTimeout(
        Promise.resolve().then(() => onDisable()),
        disableTimeoutMs,
        `Extension "onDisable"`,
      );
    } catch {
      /* best effort cleanup after a failed enable */
    }
  }

  async function enable(input: {
    manifest: ExtensionManifest;
    directory: string;
    entryPath: string;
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

    let loaded: unknown;
    try {
      const url = `${pathToFileURL(entry).href}?sidetone=${++importSequence}`;
      loaded = await withTimeout(
        nativeImport(url),
        enableTimeoutMs,
        `Extension "${id}" load`,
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
    for (const name of ['onEnable', 'onDisable', 'onSignal'] as const) {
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
    };

    const onEnable = module.onEnable;
    if (onEnable) {
      try {
        await withTimeout(
          Promise.resolve().then(() =>
            onEnable({
              id,
              version: input.manifest.version,
              directory: root,
              settings: cloneContextSettings(input.settings),
            }),
          ),
          enableTimeoutMs,
          `Extension "${id}" onEnable`,
        );
      } catch (err) {
        await cleanupAfterFailedEnable(module);
        return {
          ok: false,
          error: extensionError('LOAD_FAILED', `Extension "${id}" failed to enable: ${extensionErrorMessage(err)}`),
        };
      }
    }

    active.set(id, module);
    return { ok: true };
  }

  async function disable(id: string): Promise<ExtensionHostResult> {
    const module = active.get(id);
    if (!module) return { ok: true };
    active.delete(id);
    const onDisable = module.onDisable;
    if (!onDisable) return { ok: true };
    try {
      await withTimeout(
        Promise.resolve().then(() => onDisable()),
        disableTimeoutMs,
        `Extension "${id}" onDisable`,
      );
      return { ok: true };
    } catch (err) {
      const error = extensionError('LOAD_FAILED', `Extension "${id}" failed to disable: ${extensionErrorMessage(err)}`);
      log(`[extensions] ${error.message}`);
      return { ok: false, error };
    }
  }

  return {
    enable,
    disable,
    isActive: (id) => active.has(id),
    emitSignal(id, signal, choice = null, test = false) {
      const module = active.get(id);
      if (!module) {
        return { ok: false, error: extensionError('LOAD_FAILED', `Extension "${id}" is not loaded.`) };
      }
      const onSignal = module.onSignal;
      if (!onSignal) return { ok: true };
      const context: ExtensionSignalContext = { choice: choice ?? null, test: test === true };
      let result: unknown;
      try {
        result = onSignal(signal, context);
      } catch (err) {
        return {
          ok: false,
          error: extensionError('LOAD_FAILED', `Extension "${id}" onSignal failed: ${extensionErrorMessage(err)}`),
        };
      }
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).then(
          () => ({ ok: true as const }),
          (err) => ({
            ok: false as const,
            error: extensionError('LOAD_FAILED', `Extension "${id}" onSignal failed: ${extensionErrorMessage(err)}`),
          }),
        );
      }
      return { ok: true };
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
