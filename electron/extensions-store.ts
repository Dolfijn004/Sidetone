import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  EXTENSIONS_FILE_VERSION,
  isExtensionErrorCode,
  isExtensionId,
  isExtensionStatus,
  isSha256,
  validateExtensionError,
  type ExtensionError,
  type ExtensionsFile,
  type ExtensionLastActivity,
  type ExtensionSource,
  type InstalledExtension,
} from '../src/shared/extensions.js';

export const EXTENSIONS_FILE_NAME = 'extensions.json';
export const EXTENSIONS_DIR_NAME = 'extensions';
export const EXTENSION_DATA_DIR_NAME = 'extension-data';

export function extensionsFilePath(userData: string): string {
  return path.join(userData, EXTENSIONS_FILE_NAME);
}

export function extensionsDir(userData: string): string {
  return path.join(userData, EXTENSIONS_DIR_NAME);
}

/** Writable per-extension folders that stay across reinstall and removal. */
export function extensionDataDir(userData: string): string {
  return path.join(userData, EXTENSION_DATA_DIR_NAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

export function cloneChoices(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  try {
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    return isRecord(copy) ? copy : {};
  } catch {
    return {};
  }
}

export function cloneChoicesByExtensionId(
  map: Record<string, Record<string, unknown>>,
): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  for (const [id, choices] of Object.entries(map)) {
    if (!isExtensionId(id)) continue;
    setOwn(result, id, cloneChoices(choices));
  }
  return result;
}

export function emptyExtensionsFile(): ExtensionsFile {
  return { version: EXTENSIONS_FILE_VERSION, extensions: [], choicesByExtensionId: {} };
}

function cloneJsonValue(value: unknown): unknown {
  try {
    const copy = JSON.parse(JSON.stringify(value)) as unknown;
    return copy === undefined ? null : copy;
  } catch {
    return null;
  }
}

export function mergeChoices(existing: unknown, incoming: unknown): Record<string, unknown> {
  const merged = cloneChoices(existing);
  for (const [soundId, choice] of Object.entries(cloneChoices(incoming))) {
    if (!Object.prototype.hasOwnProperty.call(merged, soundId)) {
      setOwn(merged, soundId, cloneJsonValue(choice));
    }
  }
  return merged;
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

function normalizeLastActivity(raw: unknown): ExtensionLastActivity | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.at !== 'string' || raw.at.length === 0 || raw.at.length > 40) return undefined;
  if (Number.isNaN(Date.parse(raw.at))) return undefined;
  if (typeof raw.ok !== 'boolean') return undefined;
  const activity: ExtensionLastActivity = { at: raw.at, ok: raw.ok };
  if (raw.code !== undefined) {
    if (!isExtensionErrorCode(raw.code)) return undefined;
    activity.code = raw.code;
  }
  if (raw.detail !== undefined) {
    if (typeof raw.detail !== 'string' || raw.detail.length > 120) return undefined;
    const detail = raw.detail.replace(/[\r\n]+/g, ' ').trim();
    if (detail) activity.detail = detail;
  }
  return activity;
}

function normalizeRecord(raw: unknown): InstalledExtension | null {
  if (!isRecord(raw) || !isExtensionId(raw.id)) return null;
  const enabled = raw.enabled === true;
  let status = isExtensionStatus(raw.status) ? raw.status : 'off';
  let error: ExtensionError | undefined;
  if (status === 'error' || status === 'ready') {
    const checked = validateExtensionError(raw.error);
    if (checked.ok) error = checked.value;
    else if (status === 'error') status = 'off';
  }
  if (!enabled && status === 'ready') status = 'off';
  const id = raw.id;
  const lastActivity = normalizeLastActivity(raw.lastActivity);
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
    ...(lastActivity ? { lastActivity } : {}),
    settings: cloneChoices(raw.settings),
    choices: cloneChoices(raw.choices),
  };
}

function normalizeExtensionsFileReport(raw: unknown): { file: ExtensionsFile; invalidEntries: boolean } {
  const value = isRecord(raw) ? raw : {};
  let invalidEntries = false;
  const choicesByExtensionId: Record<string, Record<string, unknown>> = {};
  if (isRecord(value.choicesByExtensionId)) {
    for (const [id, choices] of Object.entries(value.choicesByExtensionId)) {
      if (!isExtensionId(id) || !isRecord(choices)) {
        invalidEntries = true;
        continue;
      }
      setOwn(choicesByExtensionId, id, cloneChoices(choices));
    }
  } else if (value.choicesByExtensionId !== undefined) {
    invalidEntries = true;
  }
  const seen = new Set<string>();
  const extensions: InstalledExtension[] = [];
  if (Array.isArray(value.extensions)) {
    for (const entry of value.extensions) {
      const record = normalizeRecord(entry);
      if (!record) {
        invalidEntries = true;
        continue;
      }
      if (seen.has(record.id)) {
        invalidEntries = true;
        continue;
      }
      seen.add(record.id);
      const hasSaved = Object.prototype.hasOwnProperty.call(choicesByExtensionId, record.id);
      // Old files kept choices on the record only; move them to the top-level map.
      const merged = mergeChoices(
        hasSaved ? choicesByExtensionId[record.id] : undefined,
        record.choices,
      );
      setOwn(choicesByExtensionId, record.id, merged);
      record.choices = cloneChoices(merged);
      extensions.push(record);
    }
  } else if (value.extensions !== undefined) {
    invalidEntries = true;
  }
  return {
    file: { version: EXTENSIONS_FILE_VERSION, extensions, choicesByExtensionId },
    invalidEntries,
  };
}

/** Accept an extensions.json written by this version or a damaged/older one without crashing. */
export function normalizeExtensionsFile(raw: unknown): ExtensionsFile {
  return normalizeExtensionsFileReport(raw).file;
}

export type ExtensionsFileLoad = {
  file: ExtensionsFile;
  /** Set when extensions.json was damaged or unreadable, so the UI can show a warning. */
  warning?: string;
};

function backupCorruptExtensionsFile(filePath: string, now: Date): string | null {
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

function readErrorDetail(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'unknown error';
}

/** Back up a damaged state file and return the empty state plus the exact warning text. */
function damagedStateWarning(
  filePath: string,
  now: Date,
  problem: string,
  detail?: string,
): ExtensionsFileLoad {
  const backup = backupCorruptExtensionsFile(filePath, now);
  const reason = detail === undefined ? problem : `${problem} (${detail})`;
  const warning = backup
    ? `The saved extensions file ${reason}. A copy is kept as ${path.basename(backup)}. Installed extensions start empty.`
    : `The saved extensions file ${reason} and no backup could be made. Installed extensions start empty.`;
  return { file: emptyExtensionsFile(), warning };
}

function hasExtensionsFileStructure(raw: unknown): raw is Record<string, unknown> {
  if (!isRecord(raw) || !Array.isArray(raw.extensions)) return false;
  if (
    Object.prototype.hasOwnProperty.call(raw, 'choicesByExtensionId') &&
    !isRecord(raw.choicesByExtensionId)
  ) {
    return false;
  }
  return true;
}

/**
 * Read the stored extension state. A missing file is normal and starts empty.
 * A damaged or unreadable file is copied aside as extensions.json.corrupt-*,
 * so a later save can never destroy the only copy of the old state silently.
 */
export function loadExtensionsFile(filePath: string, now: Date = new Date()): ExtensionsFileLoad {
  let contents: string;
  try {
    contents = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { file: emptyExtensionsFile() };
    }
    return damagedStateWarning(filePath, now, 'could not be read', readErrorDetail(err));
  }

  let raw: unknown;
  try {
    raw = JSON.parse(contents);
  } catch (err) {
    return damagedStateWarning(filePath, now, 'is not valid JSON', readErrorDetail(err));
  }
  if (!hasExtensionsFileStructure(raw)) {
    return damagedStateWarning(filePath, now, 'has an invalid structure');
  }
  const normalized = normalizeExtensionsFileReport(raw);
  if (normalized.invalidEntries) {
    return damagedStateWarning(filePath, now, 'contains invalid extension data');
  }
  return { file: normalized.file };
}

export function readExtensionsFile(filePath: string): ExtensionsFile {
  return loadExtensionsFile(filePath).file;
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
    ...(record.lastActivity ? { lastActivity: { ...record.lastActivity } } : {}),
    settings: cloneChoices(record.settings),
    choices: cloneChoices(record.choices),
  };
}
