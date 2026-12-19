import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  EXTENSIONS_FILE_VERSION,
  isExtensionId,
  isExtensionStatus,
  isSha256,
  validateExtensionError,
  type ExtensionError,
  type ExtensionsFile,
  type ExtensionSource,
  type InstalledExtension,
} from '../src/shared/extensions.js';

export const EXTENSIONS_FILE_NAME = 'extensions.json';
export const EXTENSIONS_DIR_NAME = 'extensions';

export function extensionsFilePath(userData: string): string {
  return path.join(userData, EXTENSIONS_FILE_NAME);
}

export function extensionsDir(userData: string): string {
  return path.join(userData, EXTENSIONS_DIR_NAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function cloneChoices(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  try {
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    return isRecord(copy) ? copy : {};
  } catch {
    return {};
  }
}

function normalizeSource(raw: unknown): ExtensionSource {
  const value = isRecord(raw) ? raw : {};
  return {
    repo: text(value.repo),
    releaseTag: text(value.releaseTag),
    asset: text(value.asset),
    sha256: isSha256(value.sha256) ? value.sha256 : '',
  };
}

function normalizeRecord(raw: unknown): InstalledExtension | null {
  if (!isRecord(raw) || !isExtensionId(raw.id)) return null;
  const enabled = raw.enabled === true;
  let status = isExtensionStatus(raw.status) ? raw.status : 'off';
  let error: ExtensionError | undefined;
  if (status === 'error') {
    const checked = validateExtensionError(raw.error);
    if (checked.ok) error = checked.value;
    else status = 'off';
  }
  if (!enabled && status === 'ready') status = 'off';
  const id = raw.id;
  return {
    id,
    name: text(raw.name, id),
    description: text(raw.description),
    version: text(raw.version, '0.0.0'),
    enabled,
    installedAt: text(raw.installedAt),
    source: normalizeSource(raw.source),
    status,
    ...(error ? { error } : {}),
    settings: cloneChoices(raw.settings),
    choices: cloneChoices(raw.choices),
  };
}

/** Accept an extensions.json written by this version or a damaged/older one without crashing. */
export function normalizeExtensionsFile(raw: unknown): ExtensionsFile {
  const value = isRecord(raw) ? raw : {};
  const seen = new Set<string>();
  const extensions: InstalledExtension[] = [];
  if (Array.isArray(value.extensions)) {
    for (const entry of value.extensions) {
      const record = normalizeRecord(entry);
      if (!record || seen.has(record.id)) continue;
      seen.add(record.id);
      extensions.push(record);
    }
  }
  return { version: EXTENSIONS_FILE_VERSION, extensions };
}

export function readExtensionsFile(filePath: string): ExtensionsFile {
  try {
    return normalizeExtensionsFile(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return { version: EXTENSIONS_FILE_VERSION, extensions: [] };
  }
}

export async function writeExtensionsFile(filePath: string, file: ExtensionsFile): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp`;
  try {
    await fsp.writeFile(temp, JSON.stringify(file, null, 2), 'utf8');
    await fsp.rename(temp, filePath);
  } catch (err) {
    await fsp.rm(temp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export function cloneInstalledExtension(record: InstalledExtension): InstalledExtension {
  return {
    ...record,
    source: { ...record.source },
    ...(record.error ? { error: { ...record.error } } : {}),
    settings: cloneChoices(record.settings),
    choices: cloneChoices(record.choices),
  };
}
