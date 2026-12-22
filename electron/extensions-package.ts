import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import {
  EXTENSION_ICON_MAX_BYTES,
  EXTENSION_MANIFEST_FILE,
  EXTENSION_MANIFEST_MAX_BYTES,
  EXTENSION_PACKAGE_MAX_BYTES,
  EXTENSION_PANEL_MAX_BYTES,
  extensionError,
  extensionErrorMessage,
  validateExtensionManifest,
  type ExtensionError,
  type ExtensionIndexEntry,
  type ExtensionManifest,
  type ExtensionSource,
} from '../src/shared/extensions.js';

export const MAX_EXTENSION_ZIP_BYTES = EXTENSION_PACKAGE_MAX_BYTES;
export const MAX_EXTENSION_FILES = 500;
export const MAX_EXTENSION_ENTRY_BYTES = 64 * 1024 * 1024;
export const MAX_EXTENSION_UNPACKED_BYTES = 128 * 1024 * 1024;
const MAX_ENTRY_NAME_BYTES = 240;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$|clock\$)(?:\..*)?$/i;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Compare the lowercase hex SHA-256 of the exact zip bytes. */
export function verifyExtensionSha256(bytes: Buffer, expected: string): boolean {
  return sha256Hex(bytes) === expected.trim().toLowerCase();
}

/** Accept the release tag for the manifest version, with or without a leading v. */
export function releaseTagMatchesVersion(releaseTag: string, version: string): boolean {
  return releaseTag === version || releaseTag === `v${version}`;
}

function unsafeZipSegment(part: string): boolean {
  return (
    !part ||
    part === '.' ||
    part === '..' ||
    part.startsWith(' ') ||
    part.endsWith(' ') ||
    part.endsWith('.') ||
    /[<>:"|?*\u0000-\u001f\u007f]/.test(part) ||
    WINDOWS_RESERVED_NAME_RE.test(part)
  );
}

function normalizeZipName(raw: string): { name: string; directory: boolean } {
  if (!raw || raw.length > MAX_ENTRY_NAME_BYTES) {
    throw new Error(`Unsafe path in extension package: ${raw || '(empty)'}`);
  }
  if (raw.includes('\\') || raw.startsWith('/')) {
    throw new Error(`Unsafe path in extension package: ${raw}`);
  }
  const directory = raw.endsWith('/');
  const body = directory ? raw.slice(0, -1) : raw;
  const parts = body.split('/');
  if (!body || parts.some(unsafeZipSegment)) {
    throw new Error(`Unsafe path in extension package: ${raw}`);
  }
  return { name: directory ? `${body}/` : body, directory };
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  if (buffer.length < 22) throw new Error('The package is not a valid zip file.');
  const start = Math.max(0, buffer.length - 22 - 0xffff);
  for (let at = buffer.length - 22; at >= start; at -= 1) {
    if (buffer.readUInt32LE(at) !== 0x06054b50) continue;
    if (at + 22 + buffer.readUInt16LE(at + 20) === buffer.length) return at;
  }
  throw new Error('The package is not a valid zip file.');
}

/**
 * Read an extension zip into memory with strict limits. Every path must stay
 * inside the package root; path traversal, absolute paths, drive letters,
 * backslashes, duplicates and zip bombs are rejected before anything is written.
 */
export function readExtensionZip(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length > MAX_EXTENSION_ZIP_BYTES) throw new Error('The extension package is too large.');
  const eocd = findEndOfCentralDirectory(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (count > MAX_EXTENSION_FILES) throw new Error(`The extension package has more than ${MAX_EXTENSION_FILES} files.`);
  if (centralOffset === 0xffffffff || centralSize === 0xffffffff) {
    throw new Error('ZIP64 extension packages are not supported.');
  }
  if (centralOffset + centralSize > eocd) throw new Error('The extension package is damaged.');

  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  let total = 0;
  let at = centralOffset;

  for (let index = 0; index < count; index += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) {
      throw new Error('The extension package is damaged.');
    }
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const uncompressedSize = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    if (at + 46 + nameLength + extraLength + commentLength > buffer.length) {
      throw new Error('The extension package is damaged.');
    }
    if (flags & 0x0001) throw new Error('Encrypted extension packages are not supported.');
    const rawName = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const { name, directory } = normalizeZipName(rawName);
    // Compare case-insensitively so Windows/macOS cannot overwrite one entry with another.
    const seenKey = name.replace(/\/$/, '').toLowerCase();
    if (seen.has(seenKey)) throw new Error(`Duplicate path in extension package: ${name}`);
    seen.add(seenKey);
    at += 46 + nameLength + extraLength + commentLength;

    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('ZIP64 extension packages are not supported.');
    }
    if (directory) {
      if (compressedSize !== 0 || uncompressedSize !== 0) {
        throw new Error(`Directory entry with data in extension package: ${name}`);
      }
      continue;
    }
    if (method !== 0 && method !== 8) throw new Error(`Unsupported compression in "${name}".`);
    if (uncompressedSize > MAX_EXTENSION_ENTRY_BYTES) throw new Error(`"${name}" is too large to install.`);
    total += uncompressedSize;
    if (total > MAX_EXTENSION_UNPACKED_BYTES) throw new Error('The extension package is too large when unpacked.');

    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('The extension package is damaged.');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    if (localOffset + 30 + localNameLength + localExtraLength > buffer.length) {
      throw new Error('The extension package is damaged.');
    }
    const localName = normalizeZipName(
      buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8'),
    );
    if (localName.name !== name || localName.directory !== directory) {
      throw new Error('The extension package is damaged.');
    }
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    if (localMethod !== method) throw new Error('The extension package is damaged.');
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) throw new Error('The extension package is damaged.');
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);

    let data: Buffer;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) throw new Error('The extension package is damaged.');
      data = Buffer.from(raw);
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: MAX_EXTENSION_ENTRY_BYTES });
      } catch {
        throw new Error(`Could not unpack "${name}".`);
      }
    }
    if (data.length !== uncompressedSize) throw new Error('The extension package is damaged.');
    if (crc32(data) !== crc) throw new Error(`"${name}" failed its integrity check.`);
    files.set(name, data);
  }

  return files;
}

function isInside(parent: string, target: string): boolean {
  const root = path.resolve(parent);
  const full = path.resolve(target);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  return full.startsWith(prefix);
}

function resolveInside(root: string, relative: string): string | null {
  if (!relative || relative.includes('\\') || relative.includes(':') || relative.startsWith('/')) return null;
  const full = path.resolve(root, ...relative.split('/'));
  return isInside(root, full) ? full : null;
}

function isFileSync(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

async function pathExists(target: string): Promise<boolean> {
  return fsp
    .access(target)
    .then(() => true)
    .catch(() => false);
}

export type InstallPackageResult =
  | {
      ok: true;
      manifest: ExtensionManifest;
      installedAt: string;
      source: ExtensionSource;
    }
  | { ok: false; error: ExtensionError };

/**
 * Verify the hash, read the zip safely, validate the manifest against the index
 * entry, then write all files to `extensions/<id>/` with a swap for updates.
 * A failure leaves no partial install and no staging folder behind.
 */
export type InstallPackageCommit = {
  manifest: ExtensionManifest;
  installedAt: string;
  source: ExtensionSource;
};

export async function installExtensionPackage(input: {
  zip: Buffer;
  entry: ExtensionIndexEntry;
  extensionsRoot: string;
  now?: Date;
  /**
   * Called after the new files are in place but before the old copy is deleted.
   * Return an error to roll the files back; throwing is treated as INSTALL_FAILED.
   */
  commit?: (installed: InstallPackageCommit) => Promise<ExtensionError | null> | ExtensionError | null;
  /** Test hook for rollback filesystem failures. */
  rollbackFs?: {
    remove?: (target: string) => Promise<void>;
    rename?: (from: string, to: string) => Promise<void>;
  };
}): Promise<InstallPackageResult> {
  const { zip, entry, extensionsRoot } = input;
  if (!verifyExtensionSha256(zip, entry.sha256)) {
    return {
      ok: false,
      error: extensionError(
        'HASH_MISMATCH',
        `The download for extension "${entry.id}" did not match its SHA-256 hash. Nothing was installed.`,
      ),
    };
  }

  let files: Map<string, Buffer>;
  try {
    files = readExtensionZip(zip);
  } catch (err) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The extension package for "${entry.id}" is invalid: ${extensionErrorMessage(err)}.`,
      ),
    };
  }

  const manifestBytes = files.get(EXTENSION_MANIFEST_FILE);
  if (!manifestBytes) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The extension package for "${entry.id}" has no ${EXTENSION_MANIFEST_FILE} in its root.`,
      ),
    };
  }
  if (manifestBytes.length > EXTENSION_MANIFEST_MAX_BYTES) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The ${EXTENSION_MANIFEST_FILE} for "${entry.id}" is larger than ${EXTENSION_MANIFEST_MAX_BYTES} bytes.`,
      ),
    };
  }
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    return {
      ok: false,
      error: extensionError('INVALID_PACKAGE', `The ${EXTENSION_MANIFEST_FILE} for "${entry.id}" is not valid JSON.`),
    };
  }
  const checked = validateExtensionManifest(rawManifest);
  if (!checked.ok) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The extension manifest for "${entry.id}" is invalid: ${checked.errors.join('; ')}.`,
      ),
    };
  }
  const manifest = checked.value;

  if (manifest.id !== entry.id) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The extension id "${manifest.id}" does not match the index id "${entry.id}".`,
      ),
    };
  }
  if (!releaseTagMatchesVersion(entry.releaseTag, manifest.version)) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The extension version "${manifest.version}" does not match the release tag "${entry.releaseTag}".`,
      ),
    };
  }
  const requiredAsset = `${manifest.id}-${manifest.version}.zip`;
  if (entry.asset !== requiredAsset) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The release asset "${entry.asset}" does not match the required name "${requiredAsset}".`,
      ),
    };
  }
  if (!files.has(manifest.entry)) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The entry file "${manifest.entry}" is missing from the extension package.`,
      ),
    };
  }
  const iconBytes = files.get(manifest.icon);
  if (!iconBytes) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The icon file "${manifest.icon}" is missing from the extension package.`,
      ),
    };
  }
  if (iconBytes.length > EXTENSION_ICON_MAX_BYTES) {
    return {
      ok: false,
      error: extensionError('INVALID_PACKAGE', `The icon file "${manifest.icon}" is larger than 2 MB.`),
    };
  }
  if (iconBytes.length < PNG_SIGNATURE.length || !iconBytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return {
      ok: false,
      error: extensionError('INVALID_PACKAGE', `The icon file "${manifest.icon}" is not a PNG image.`),
    };
  }
  if (manifest.panel) {
    const panelBytes = files.get(manifest.panel);
    if (!panelBytes) {
      return {
        ok: false,
        error: extensionError(
          'INVALID_PACKAGE',
          `The panel file "${manifest.panel}" is missing from the extension package.`,
        ),
      };
    }
    if (panelBytes.length > EXTENSION_PANEL_MAX_BYTES) {
      return {
        ok: false,
        error: extensionError(
          'INVALID_PACKAGE',
          `The panel file "${manifest.panel}" is larger than ${EXTENSION_PANEL_MAX_BYTES / 1024} KB.`,
        ),
      };
    }
  }

  const root = path.resolve(extensionsRoot);
  const destination = path.resolve(root, entry.id);
  if (!isInside(root, destination)) {
    return {
      ok: false,
      error: extensionError('INVALID_PACKAGE', `The install folder for "${entry.id}" is outside the extensions folder.`),
    };
  }

  const staging = path.join(root, `.staging-${entry.id}-${randomUUID().slice(0, 8)}`);
  const backup = path.join(root, `.old-${entry.id}-${randomUUID().slice(0, 8)}`);
  let movedOld = false;
  let installedNew = false;
  const rollbackRemove =
    input.rollbackFs?.remove ?? ((target: string) => fsp.rm(target, { recursive: true, force: true }));
  const rollbackRename =
    input.rollbackFs?.rename ?? ((from: string, to: string) => fsp.rename(from, to));

  async function rollbackFiles(): Promise<string[]> {
    const failures: string[] = [];
    if (installedNew) {
      try {
        await rollbackRemove(destination);
        installedNew = false;
      } catch (err) {
        failures.push(`could not remove the new files (${extensionErrorMessage(err)})`);
      }
    }
    if (movedOld) {
      if (await pathExists(destination)) {
        failures.push(`the previous files are kept as ${path.basename(backup)}`);
      } else {
        try {
          await rollbackRename(backup, destination);
          movedOld = false;
        } catch (err) {
          failures.push(
            `could not restore the previous files (${extensionErrorMessage(err)}); the backup is kept as ${path.basename(backup)}`,
          );
        }
      }
    }
    try {
      await fsp.rm(staging, { recursive: true, force: true });
    } catch (err) {
      failures.push(`could not remove the staging folder (${extensionErrorMessage(err)})`);
    }
    return failures;
  }

  function rollbackError(error: ExtensionError, failures: string[]): ExtensionError {
    if (failures.length === 0) return error;
    return extensionError(
      error.code,
      `${error.message} Rollback incomplete: ${failures.join('; ')}.`,
      error.recoverable,
    );
  }

  let installedAt: string;
  let source: ExtensionSource;
  try {
    await fsp.mkdir(root, { recursive: true });
    await fsp.mkdir(staging);
    for (const [name, data] of files) {
      const target = path.resolve(staging, ...name.split('/'));
      if (!isInside(staging, target)) throw new Error(`Unsafe path in extension package: ${name}`);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, data);
    }

    if (await pathExists(destination)) {
      await fsp.rename(destination, backup);
      movedOld = true;
    }
    await fsp.rename(staging, destination);
    installedNew = true;
  } catch (err) {
    const rollbackFailures = await rollbackFiles();
    return {
      ok: false,
      error: rollbackError(
        extensionError(
          'INSTALL_FAILED',
          `Could not install extension "${entry.id}": ${extensionErrorMessage(err)}.`,
        ),
        rollbackFailures,
      ),
    };
  }

  installedAt = (input.now ?? new Date()).toISOString();
  source = {
    repo: entry.repo,
    releaseTag: entry.releaseTag,
    asset: entry.asset,
    sha256: entry.sha256.toLowerCase(),
  };

  if (input.commit) {
    let commitError: ExtensionError | null = null;
    try {
      commitError = await input.commit({ manifest, installedAt, source });
    } catch (err) {
      commitError = extensionError(
        'INSTALL_FAILED',
        `Could not install extension "${entry.id}": ${extensionErrorMessage(err)}.`,
      );
    }
    if (commitError) {
      const rollbackFailures = await rollbackFiles();
      return { ok: false, error: rollbackError(commitError, rollbackFailures) };
    }
  }

  if (movedOld) await fsp.rm(backup, { recursive: true, force: true }).catch(() => undefined);

  return { ok: true, manifest, installedAt, source };
}

export type InstalledExtensionFiles =
  | {
      ok: true;
      manifest: ExtensionManifest;
      directory: string;
      entryPath: string;
      iconPath: string;
      panelPath?: string;
    }
  | { ok: false; error: ExtensionError };

/** Read and check an installed extension before the host loads it. */
export function readInstalledExtension(
  directory: string,
  expectedId: string,
  expectedVersion?: string,
): InstalledExtensionFiles {
  const root = path.resolve(directory);
  const manifestPath = path.join(root, EXTENSION_MANIFEST_FILE);
  let raw: unknown;
  try {
    const info = fs.statSync(manifestPath);
    if (!info.isFile()) throw new Error('not a file');
    if (info.size > EXTENSION_MANIFEST_MAX_BYTES) {
      return {
        ok: false,
        error: extensionError(
          'INVALID_PACKAGE',
          `The installed manifest for extension "${expectedId}" is larger than ${EXTENSION_MANIFEST_MAX_BYTES} bytes.`,
        ),
      };
    }
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `Extension "${expectedId}" has no readable ${EXTENSION_MANIFEST_FILE}.`,
      ),
    };
  }
  const checked = validateExtensionManifest(raw);
  if (!checked.ok) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The installed manifest for extension "${expectedId}" is invalid: ${checked.errors.join('; ')}.`,
      ),
    };
  }
  const manifest = checked.value;
  if (manifest.id !== expectedId) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The installed manifest id "${manifest.id}" does not match "${expectedId}".`,
      ),
    };
  }
  if (expectedVersion && manifest.version !== expectedVersion) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The installed manifest version "${manifest.version}" does not match "${expectedVersion}".`,
      ),
    };
  }
  const entryPath = resolveInside(root, manifest.entry);
  if (!entryPath || !isFileSync(entryPath)) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The installed extension "${expectedId}" is missing its entry file "${manifest.entry}".`,
      ),
    };
  }
  const iconPath = resolveInside(root, manifest.icon);
  if (!iconPath || !isFileSync(iconPath)) {
    return {
      ok: false,
      error: extensionError(
        'INVALID_PACKAGE',
        `The installed extension "${expectedId}" is missing its icon file "${manifest.icon}".`,
      ),
    };
  }
  let panelPath: string | undefined;
  if (manifest.panel) {
    const resolved = resolveInside(root, manifest.panel);
    let info: fs.Stats | null = null;
    try {
      info = resolved ? fs.statSync(resolved) : null;
    } catch {
      info = null;
    }
    if (!resolved || !info || !info.isFile()) {
      return {
        ok: false,
        error: extensionError(
          'INVALID_PACKAGE',
          `The installed extension "${expectedId}" is missing its panel file "${manifest.panel}".`,
        ),
      };
    }
    if (info.size > EXTENSION_PANEL_MAX_BYTES) {
      return {
        ok: false,
        error: extensionError(
          'INVALID_PACKAGE',
          `The panel file "${manifest.panel}" is larger than ${EXTENSION_PANEL_MAX_BYTES / 1024} KB.`,
        ),
      };
    }
    panelPath = resolved;
  }
  return { ok: true, manifest, directory: root, entryPath, iconPath, ...(panelPath ? { panelPath } : {}) };
}
