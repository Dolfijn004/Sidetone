import * as path from 'node:path';
import {
  EXTENSIONS_FILE_VERSION,
  extensionError,
  extensionErrorMessage,
  isExtensionId,
  type ExtensionActionResult,
  type ExtensionError,
  type ExtensionIndexResult,
  type ExtensionsFile,
  type InstalledExtension,
} from '../src/shared/extensions.js';
import { downloadExtensionAsset, fetchExtensionIndex, type FetchLike } from './extensions-index.js';
import { installExtensionPackage, readInstalledExtension } from './extensions-package.js';
import { createExtensionHost } from './extensions-host.js';
import {
  cloneInstalledExtension,
  extensionsDir,
  extensionsFilePath,
  readExtensionsFile,
  writeExtensionsFile,
} from './extensions-store.js';

export type ExtensionsManagerOptions = {
  userData: string;
  log?: (message: string) => void;
  fetchImpl?: FetchLike;
};

export type ExtensionsManager = {
  /** Load extensions.json and activate the extensions that were on. Never throws for a broken install. */
  start(): Promise<void>;
  /** Stop all active extension modules without changing the stored on/off choice. */
  shutdown(): Promise<void>;
  /** Read the raw main index. A broken or unavailable index returns an error result. */
  listAvailable(): Promise<ExtensionIndexResult>;
  listInstalled(): InstalledExtension[];
  install(id: string): Promise<ExtensionActionResult>;
  enable(id: string): Promise<ExtensionActionResult>;
  disable(id: string): Promise<ExtensionActionResult>;
};

function idText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function copyError(error: ExtensionError): ExtensionError {
  return { ...error };
}

export function createExtensionsManager(options: ExtensionsManagerOptions): ExtensionsManager {
  const userData = options.userData;
  const log = options.log ?? (() => undefined);
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const rootDir = extensionsDir(userData);
  const stateFile = extensionsFilePath(userData);
  const host = createExtensionHost({ log });

  let file: ExtensionsFile = { version: EXTENSIONS_FILE_VERSION, extensions: [] };
  let queue: Promise<unknown> = Promise.resolve();
  let writeChain: Promise<void> = Promise.resolve();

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

  function persist(): Promise<void> {
    const snapshot: ExtensionsFile = {
      version: EXTENSIONS_FILE_VERSION,
      extensions: file.extensions.map(cloneInstalledExtension),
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

  function installFolder(id: string): string {
    return path.join(rootDir, id);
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
    const entry = index.extensions.find((item) => item.id === id);
    if (!entry) {
      return notFound(`Extension "${id}" is not in the index.`);
    }
    const download = await downloadExtensionAsset(entry, fetchImpl);
    if (!download.ok) {
      log(`[extensions] download ${id} failed: ${download.error.message}`);
      return { ok: false, error: download.error };
    }
    const installed = await installExtensionPackage({
      zip: download.bytes,
      entry,
      extensionsRoot: rootDir,
    });
    if (!installed.ok) {
      log(`[extensions] install ${id} failed: ${installed.error.message}`);
      return { ok: false, error: installed.error };
    }

    const previousIndex = file.extensions.findIndex((item) => item.id === id);
    const previous = previousIndex >= 0 ? file.extensions[previousIndex] : null;
    if (previous?.enabled) {
      const stopped = await host.disable(id);
      if (!stopped.ok) log(`[extensions] ${stopped.error.message}`);
    }
    const record: InstalledExtension = {
      id,
      name: installed.manifest.name,
      description: installed.manifest.description,
      version: installed.manifest.version,
      enabled: false,
      installedAt: installed.installedAt,
      source: installed.source,
      status: 'off',
      choices: previous ? previous.choices : {},
    };
    if (previousIndex >= 0) file.extensions[previousIndex] = record;
    else file.extensions.push(record);

    const saveError = await saveState();
    if (saveError) {
      if (previousIndex >= 0 && previous) file.extensions[previousIndex] = previous;
      else file.extensions = file.extensions.filter((item) => item.id !== id);
      return { ok: false, error: saveError };
    }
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
    if (record.enabled && record.status === 'ready' && host.isActive(id)) {
      return { ok: true, extension: cloneInstalledExtension(record) };
    }

    let activationError: ExtensionError | null = null;
    const loaded = readInstalledExtension(installFolder(id), id, record.version);
    if (!loaded.ok) {
      activationError = loaded.error;
    } else {
      const result = await host.enable({
        manifest: loaded.manifest,
        directory: loaded.directory,
        entryPath: loaded.entryPath,
      });
      if (!result.ok) activationError = result.error;
    }

    record.enabled = true;
    if (activationError) {
      record.status = 'error';
      record.error = copyError(activationError);
      log(`[extensions] enable ${id} failed: ${activationError.message}`);
    } else {
      record.status = 'ready';
      delete record.error;
      log(`[extensions] enabled ${id} ${record.version}`);
    }

    const saveError = await saveState();
    if (saveError) return { ok: false, extension: cloneInstalledExtension(record), error: saveError };
    if (activationError) {
      return { ok: false, extension: cloneInstalledExtension(record), error: copyError(activationError) };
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

  async function startInner(): Promise<void> {
    file = readExtensionsFile(stateFile);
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
      const before = JSON.stringify({ status: record.status, error: record.error ?? null });
      let activationError: ExtensionError | null = null;
      const loaded = readInstalledExtension(installFolder(record.id), record.id, record.version);
      if (!loaded.ok) {
        activationError = loaded.error;
      } else {
        const result = await host.enable({
          manifest: loaded.manifest,
          directory: loaded.directory,
          entryPath: loaded.entryPath,
        });
        if (!result.ok) activationError = result.error;
      }
      if (activationError) {
        record.status = 'error';
        record.error = copyError(activationError);
        log(`[extensions] enable ${record.id} failed: ${activationError.message}`);
      } else {
        record.status = 'ready';
        delete record.error;
        log(`[extensions] enabled ${record.id} ${record.version}`);
      }
      if (before !== JSON.stringify({ status: record.status, error: record.error ?? null })) changed = true;
    }
    if (changed) await saveState();
  }

  return {
    start: () => runExclusive(startInner),
    shutdown: () =>
      runExclusive(async () => {
        await host.stopAll();
      }),
    async listAvailable() {
      const result = await fetchExtensionIndex(fetchImpl);
      if (!result.ok) log(`[extensions] index unavailable: ${result.error.message}`);
      return result;
    },
    listInstalled: () => file.extensions.map(cloneInstalledExtension),
    install: (id) => runExclusive(() => installInner(id)),
    enable: (id) => runExclusive(() => enableInner(id)),
    disable: (id) => runExclusive(() => disableInner(id)),
  };
}
