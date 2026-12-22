import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  EXTENSION_SECRET_VALUE_MAX_CHARS,
  extensionErrorMessage,
  isExtensionId,
  isExtensionSecretName,
  type ExtensionSecretDeclaration,
  type ExtensionSecretInfo,
} from '../src/shared/extensions.js';
import { createActivityPause, type ActivityPause } from './extensions-timeout.js';

export const EXTENSION_SECRETS_FILE_NAME = 'extension-secrets.json';
export const EXTENSION_SECRETS_FILE_VERSION = 1;
export const EXTENSION_SECRET_SCHEME = 'safeStorage-v1';

export type ExtensionSecretsFile = {
  version: typeof EXTENSION_SECRETS_FILE_VERSION;
  extensions: Record<string, Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }>>;
};

export type ExtensionSecretsSnapshot = {
  extensionId: string;
  entries: Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }> | null;
};

export type ExtensionSecretCipher = {
  isAvailable(): boolean;
  encrypt(plaintext: string): Buffer;
  decrypt(encrypted: Buffer): string;
};

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  getSelectedStorageBackend?: () => string;
};

export type ExtensionSecretsStore = {
  /** Read the secrets file once at startup. A damaged file is backed up and reported. */
  load(): { warning?: string };
  isAvailable(): boolean;
  info(extensionId: string, declarations: readonly ExtensionSecretDeclaration[]): ExtensionSecretInfo[];
  describe(extensionId: string, declaration: ExtensionSecretDeclaration): ExtensionSecretInfo;
  getSecret(extensionId: string, name: string): string | null;
  saveSecret(extensionId: string, name: string, value: string): Promise<void>;
  clearSecret(extensionId: string, name: string): Promise<void>;
  prune(extensionId: string, keepNames: ReadonlySet<string>): Promise<void>;
  snapshotExtension(extensionId: string): ExtensionSecretsSnapshot;
  restoreExtension(snapshot: ExtensionSecretsSnapshot): Promise<void>;
  removeExtension(extensionId: string): Promise<void>;
};

function secretStateError(code: 'INVALID_CONFIG' | 'INSTALL_FAILED' | 'SECRET_STORE_UNAVAILABLE', message: string): Error {
  const error = new Error(message);
  (error as Error & { code?: string }).code = code;
  return error;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

export function extensionSecretsFilePath(userData: string): string {
  return path.join(userData, EXTENSION_SECRETS_FILE_NAME);
}

/** Wrap Electron's safeStorage and refuse the Linux basic_text and unknown backends. */
export function createSafeStorageCipher(
  safeStorage: SafeStorageLike,
  platform: string = process.platform,
): ExtensionSecretCipher {
  return {
    isAvailable() {
      try {
        if (!safeStorage.isEncryptionAvailable()) return false;
        if (platform === 'linux') {
          if (typeof safeStorage.getSelectedStorageBackend !== 'function') return false;
          const backend = safeStorage.getSelectedStorageBackend();
          if (!backend || backend === 'basic_text' || backend === 'unknown') return false;
        }
        return true;
      } catch {
        return false;
      }
    },
    encrypt(plaintext: string) {
      return safeStorage.encryptString(plaintext);
    },
    decrypt(encrypted: Buffer) {
      return safeStorage.decryptString(encrypted);
    },
  };
}

/** Default in tests and headless runs: no key store, so no secrets can be saved or read. */
export function createUnavailableSecretCipher(): ExtensionSecretCipher {
  const unavailable = (): never => {
    throw secretStateError('SECRET_STORE_UNAVAILABLE', 'Secure storage is not available.');
  };
  return {
    isAvailable: () => false,
    encrypt: unavailable,
    decrypt: unavailable,
  };
}

function emptySecretsFile(): ExtensionSecretsFile {
  return { version: EXTENSION_SECRETS_FILE_VERSION, extensions: {} };
}

function cloneEntries(
  entries: Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }>,
): Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }> {
  const copy: Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }> = {};
  for (const [name, entry] of Object.entries(entries)) {
    setOwn(copy, name, { scheme: entry.scheme, value: entry.value });
  }
  return copy;
}

function cloneSecretsFile(file: ExtensionSecretsFile): ExtensionSecretsFile {
  const extensions: ExtensionSecretsFile['extensions'] = {};
  for (const [id, entries] of Object.entries(file.extensions)) {
    setOwn(extensions, id, cloneEntries(entries));
  }
  return { version: EXTENSION_SECRETS_FILE_VERSION, extensions };
}

function validBase64(value: string): boolean {
  if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length > 0 && bytes.toString('base64') === value;
}

function parseSecretsFile(raw: unknown): ExtensionSecretsFile | null {
  if (!isRecord(raw) || raw.version !== EXTENSION_SECRETS_FILE_VERSION || !isRecord(raw.extensions)) return null;
  if (Object.keys(raw).some((key) => key !== 'version' && key !== 'extensions')) return null;
  const extensions: ExtensionSecretsFile['extensions'] = {};
  for (const [id, entries] of Object.entries(raw.extensions)) {
    if (!isExtensionId(id) || !isRecord(entries)) return null;
    const clean: Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }> = {};
    for (const [name, entry] of Object.entries(entries)) {
      if (!isExtensionSecretName(name) || !isRecord(entry)) return null;
      if (Object.keys(entry).some((key) => key !== 'scheme' && key !== 'value')) return null;
      if (entry.scheme !== EXTENSION_SECRET_SCHEME || typeof entry.value !== 'string' || !validBase64(entry.value)) {
        return null;
      }
      setOwn(clean, name, { scheme: EXTENSION_SECRET_SCHEME, value: entry.value });
    }
    setOwn(extensions, id, clean);
  }
  return { version: EXTENSION_SECRETS_FILE_VERSION, extensions };
}

function backupCorruptSecretsFile(filePath: string, now: Date): string | null {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const base = `${filePath}.corrupt-${stamp}`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const target = attempt === 0 ? base : `${base}-${attempt}`;
    try {
      if (fs.existsSync(target)) continue;
      fs.copyFileSync(filePath, target, fs.constants.COPYFILE_EXCL);
      return target;
    } catch {
      return null;
    }
  }
  return null;
}

function damagedWarning(filePath: string, now: Date, problem: string): { warning: string } {
  const backup = backupCorruptSecretsFile(filePath, now);
  return {
    warning: backup
      ? `The saved extension secrets file ${problem}. A copy is kept as ${path.basename(backup)}. Saved secrets must be entered again.`
      : `The saved extension secrets file ${problem} and no backup could be made. Saved secrets must be entered again.`,
  };
}

function readSecretsFile(filePath: string, now: Date): { file: ExtensionSecretsFile; warning?: string } {
  let contents: string;
  try {
    contents = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return { file: emptySecretsFile() };
    return { file: emptySecretsFile(), ...damagedWarning(filePath, now, 'could not be read') };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch {
    return { file: emptySecretsFile(), ...damagedWarning(filePath, now, 'is not valid JSON') };
  }
  const parsed = parseSecretsFile(raw);
  if (!parsed) {
    return { file: emptySecretsFile(), ...damagedWarning(filePath, now, 'has an invalid structure') };
  }
  return { file: parsed };
}

async function writeSecretsFile(filePath: string, file: ExtensionSecretsFile): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp`;
  try {
    await fsp.writeFile(temp, JSON.stringify(file, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(temp, filePath);
  } catch (err) {
    await fsp.rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export function createExtensionSecretsStore(options: {
  filePath: string;
  cipher: ExtensionSecretCipher;
  log?: (message: string) => void;
  activity?: ActivityPause;
  now?: () => Date;
}): ExtensionSecretsStore {
  const { filePath, cipher, log = () => undefined } = options;
  const activity = options.activity ?? createActivityPause();
  const now = options.now ?? (() => new Date());
  let file = emptySecretsFile();
  const unreadable = new Set<string>();

  const markKey = (id: string, name: string) => `${id}\u0000${name}`;
  const isUnreadable = (id: string, name: string) => unreadable.has(markKey(id, name));

  function clearMarks(id: string, name?: string): void {
    if (name !== undefined) {
      unreadable.delete(markKey(id, name));
      return;
    }
    const prefix = `${id}\u0000`;
    for (const key of [...unreadable]) {
      if (key.startsWith(prefix)) unreadable.delete(key);
    }
  }

  function available(): boolean {
    try {
      return activity.run(() => cipher.isAvailable());
    } catch {
      return false;
    }
  }

  async function commit(next: ExtensionSecretsFile): Promise<void> {
    try {
      await writeSecretsFile(filePath, next);
    } catch (err) {
      throw secretStateError('INSTALL_FAILED', extensionErrorMessage(err));
    }
    file = next;
  }

  function validateSecretId(id: string, name: string): void {
    if (!isExtensionId(id) || !isExtensionSecretName(name)) {
      throw secretStateError('INVALID_CONFIG', 'The extension id or secret name is not valid.');
    }
  }

  function describe(extensionId: string, declaration: ExtensionSecretDeclaration): ExtensionSecretInfo {
    const entry = file.extensions[extensionId]?.[declaration.name];
    return {
      name: declaration.name,
      title: declaration.title,
      description: declaration.description ?? '',
      configured: Boolean(entry),
      unreadable: Boolean(entry) && isUnreadable(extensionId, declaration.name),
    };
  }

  return {
    load() {
      const loaded = readSecretsFile(filePath, now());
      file = loaded.file;
      unreadable.clear();
      return loaded.warning ? { warning: loaded.warning } : {};
    },
    isAvailable: available,
    describe,
    info(extensionId, declarations) {
      return declarations.map((declaration) => describe(extensionId, declaration));
    },
    getSecret(extensionId, name) {
      const entry = file.extensions[extensionId]?.[name];
      if (!entry) return null;
      if (!available()) return null;
      try {
        const bytes = Buffer.from(entry.value, 'base64');
        const value = activity.run(() => cipher.decrypt(bytes));
        if (typeof value !== 'string') throw new Error('The decrypted secret is not text.');
        unreadable.delete(markKey(extensionId, name));
        return value;
      } catch {
        unreadable.add(markKey(extensionId, name));
        log(`[extensions] could not decrypt secret "${name}" for "${extensionId}"`);
        return null;
      }
    },
    async saveSecret(extensionId, name, value) {
      validateSecretId(extensionId, name);
      if (typeof value !== 'string' || value.length < 1 || value.length > EXTENSION_SECRET_VALUE_MAX_CHARS) {
        throw secretStateError('INVALID_CONFIG', 'The secret value is empty or too long.');
      }
      if (!available()) {
        throw secretStateError('SECRET_STORE_UNAVAILABLE', 'Secure storage is not available.');
      }
      let encrypted: Buffer;
      try {
        encrypted = activity.run(() => cipher.encrypt(value));
      } catch {
        throw secretStateError('SECRET_STORE_UNAVAILABLE', 'Secure storage could not encrypt the secret.');
      }
      if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) {
        throw secretStateError('SECRET_STORE_UNAVAILABLE', 'Secure storage could not encrypt the secret.');
      }
      const next = cloneSecretsFile(file);
      const entries = next.extensions[extensionId] ?? {};
      setOwn(entries, name, { scheme: EXTENSION_SECRET_SCHEME, value: encrypted.toString('base64') });
      next.extensions[extensionId] = entries;
      await commit(next);
      unreadable.delete(markKey(extensionId, name));
    },
    async clearSecret(extensionId, name) {
      validateSecretId(extensionId, name);
      const entries = file.extensions[extensionId];
      if (!entries || !Object.prototype.hasOwnProperty.call(entries, name)) {
        clearMarks(extensionId, name);
        return;
      }
      const next = cloneSecretsFile(file);
      delete next.extensions[extensionId][name];
      if (Object.keys(next.extensions[extensionId]).length === 0) delete next.extensions[extensionId];
      await commit(next);
      clearMarks(extensionId, name);
    },
    async prune(extensionId, keepNames) {
      const entries = file.extensions[extensionId];
      if (!entries) {
        clearMarks(extensionId);
        return;
      }
      const kept: Record<string, { scheme: typeof EXTENSION_SECRET_SCHEME; value: string }> = {};
      const removed: string[] = [];
      for (const [name, entry] of Object.entries(entries)) {
        if (keepNames.has(name)) setOwn(kept, name, entry);
        else removed.push(name);
      }
      if (removed.length === 0) return;
      const next = cloneSecretsFile(file);
      if (Object.keys(kept).length === 0) delete next.extensions[extensionId];
      else next.extensions[extensionId] = kept;
      await commit(next);
      for (const name of removed) clearMarks(extensionId, name);
    },
    snapshotExtension(extensionId) {
      const entries = file.extensions[extensionId];
      return { extensionId, entries: entries ? cloneEntries(entries) : null };
    },
    async restoreExtension(snapshot) {
      const next = cloneSecretsFile(file);
      if (snapshot.entries) next.extensions[snapshot.extensionId] = cloneEntries(snapshot.entries);
      else delete next.extensions[snapshot.extensionId];
      if (JSON.stringify(next) !== JSON.stringify(file)) await commit(next);
      clearMarks(snapshot.extensionId);
    },
    async removeExtension(extensionId) {
      const entries = file.extensions[extensionId];
      if (!entries) {
        clearMarks(extensionId);
        return;
      }
      const next = cloneSecretsFile(file);
      delete next.extensions[extensionId];
      await commit(next);
      clearMarks(extensionId);
    },
  };
}
