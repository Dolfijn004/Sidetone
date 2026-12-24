/**
 * Main-process service for custom themes in userData/themes/.
 *
 * Version 1 themes are single `<user-id>.sbtheme` files. A later version 2 can
 * add `<user-id>/theme.json` + `theme.css` without changing existing files.
 */
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  MAX_THEME_FILE_BYTES,
  MAX_THEMES,
  MAX_TOTAL_THEME_BYTES,
  THEME_EXTENSION,
  THEME_FORMAT,
  THEME_VERSION,
  ThemeFormatError,
  isUserThemeId,
  parseThemeText,
  resolveThemeTokens,
  serializeThemeDocument,
  validateThemeDocument,
  type ThemeAccentSource,
  type ThemeBase,
  type ThemeDocumentRecord,
  type ThemeDocumentV1,
} from '../src/shared/theme-format.js';
import { COLOR_TOKENS, THEMES, resolveThemeId, type ThemeExportResult } from '../src/shared/themes.js';
import { parseThemeCssFile } from '../src/shared/theme-css.js';

export type ThemeInfo = {
  id: string;
  name: string;
  description: string;
  base: ThemeBase;
  source: 'built-in' | 'user';
  formatVersion?: 1;
  /** Present when this custom theme is an accent copy of another theme. */
  accentFrom?: ThemeAccentSource;
  /** Full resolved token set, including inherited optional tokens and fonts. */
  tokens: Record<string, string>;
};

export type UserTheme = ThemeInfo & {
  source: 'user';
  formatVersion: 1;
  /** The colour overrides stored in the .sbtheme file. */
  overrides: Record<string, string>;
};

export type ThemeService = {
  start(): Promise<void>;
  stop(): Promise<void>;
  listThemes(): ThemeInfo[];
  getTheme(id: string): ThemeInfo | null;
  saveTheme(id: string, input: unknown): Promise<UserTheme>;
  uniqueThemeId(name: string): Promise<string>;
  importTheme(filePath: string, options?: { rejectDuplicate?: boolean }): Promise<UserTheme>;
  exportTheme(id: string, targetPath: string): Promise<ThemeExportResult>;
  deleteTheme(id: string): Promise<boolean>;
  /** Snapshot every stored custom theme with its id, for profiles and backups. */
  snapshotThemes(): Promise<ThemeDocumentRecord[]>;
  /** Atomically replace all custom themes with a validated profile set. */
  replaceThemes(entries: ThemeDocumentRecord[]): Promise<ThemeSwapResult>;
};

export type ThemeSwap = {
  /** Remove the saved previous theme folder after the profile write succeeded. */
  commit(): Promise<void>;
  /** Put the previous themes and files back after a failed profile restore. */
  rollback(): Promise<void>;
};

export type ThemeSwapResult = {
  count: number;
  swap: ThemeSwap;
};

export type ThemeServiceOptions = {
  userData: string;
  log?: (message: string) => void;
  maxThemes?: number;
  maxTotalBytes?: number;
  maxFileBytes?: number;
};

export type ThemeServiceErrorCode =
  | 'SERVICE_STOPPED'
  | 'INVALID_THEME_ID'
  | 'TOO_MANY_THEMES'
  | 'TOTAL_TOO_LARGE'
  | 'THEME_TOO_LARGE'
  | 'THEME_IO'
  | 'DUPLICATE_THEME'
  | 'THEME_NOT_FOUND';

export class ThemeServiceError extends Error {
  readonly code: ThemeServiceErrorCode;
  readonly details?: { existingName?: string; themeName?: string };

  constructor(
    code: ThemeServiceErrorCode,
    message: string,
    details?: { existingName?: string; themeName?: string },
  ) {
    super(message);
    this.name = 'ThemeServiceError';
    this.code = code;
    this.details = details;
  }
}

export type ActionQueue = <T>(task: () => Promise<T> | T) => Promise<T>;

/** Run tasks one after another, also after a failed task. */
export function createActionQueue(): ActionQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T> | T): Promise<T> => {
    const run = tail.then(() => task());
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/** bytes is the size of the stored .sbtheme file plus its .bak file, if present. */
type StoredTheme = {
  id: string;
  doc: ThemeDocumentV1;
  tokens: Record<string, string>;
  bytes: number;
};

const exists = (file: string): Promise<boolean> =>
  fsp.access(file).then(
    () => true,
    () => false,
  );

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    const kb = bytes / 1024;
    return `${Number.isInteger(kb) ? kb : kb.toFixed(1)} KB`;
  }
  return `${bytes} bytes`;
}

function fileLimitLabel(maxFileBytes: number): string {
  return maxFileBytes % 1024 === 0 ? `${maxFileBytes / 1024} KB` : `${maxFileBytes} bytes`;
}

function slugifyThemeName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return slug || 'theme';
}

function toUserTheme(record: StoredTheme): UserTheme {
  return {
    id: record.id,
    name: record.doc.name,
    description: record.doc.description ?? '',
    base: record.doc.base,
    source: 'user',
    formatVersion: 1,
    ...(record.doc.accentFrom ? { accentFrom: { ...record.doc.accentFrom } } : {}),
    tokens: { ...record.tokens },
    overrides: { ...record.doc.tokens },
  };
}

function builtInThemes(): ThemeInfo[] {
  return THEMES.map((theme) => ({
    id: theme.id,
    name: theme.name,
    description: theme.description,
    base: theme.base,
    source: 'built-in' as const,
    tokens: { ...theme.tokens },
  }));
}

/** Create a theme service for one userData folder. */
export function createThemeService(options: ThemeServiceOptions): ThemeService {
  const userData = path.resolve(options.userData);
  const dir = path.join(userData, 'themes');
  const log = options.log ?? (() => undefined);
  const maxThemes = options.maxThemes ?? MAX_THEMES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_THEME_BYTES;
  const maxFileBytes = options.maxFileBytes ?? MAX_THEME_FILE_BYTES;

  const records = new Map<string, StoredTheme>();
  const enqueue = createActionQueue();
  let active = false;
  let startPromise: Promise<void> | null = null;

  const themeFile = (id: string): string => path.join(dir, `${id}.${THEME_EXTENSION}`);
  const backupFile = (id: string): string => `${themeFile(id)}.bak`;

  function assertActive(): void {
    if (!active) throw new ThemeServiceError('SERVICE_STOPPED', 'The theme service is not running.');
  }

  function validateUserId(id: unknown): string {
    if (resolveThemeId(id) !== null) {
      throw new ThemeServiceError('INVALID_THEME_ID', `Theme id "${id}" is reserved for a built-in theme.`);
    }
    if (!isUserThemeId(id)) {
      throw new ThemeServiceError(
        'INVALID_THEME_ID',
        'Custom theme ids must start with "user-" and use lowercase letters, digits and single hyphens.',
      );
    }
    return id;
  }

  function totalBytes(excludingId?: string): number {
    let total = 0;
    for (const record of records.values()) {
      if (record.id !== excludingId) total += record.bytes;
    }
    return total;
  }

  async function readAndValidate(filePath: string): Promise<{ doc: ThemeDocumentV1; bytes: number }> {
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (!stat.isFile()) {
      throw new ThemeFormatError('INVALID_THEME', 'The theme path is not a file.');
    }
    if (stat.size > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${stat.size} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (data.byteLength > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    return { doc: parseThemeText(data.toString('utf8'), data.byteLength), bytes: data.byteLength };
  }

  async function fileSize(filePath: string): Promise<number> {
    try {
      const stat = await fsp.stat(filePath);
      return stat.isFile() ? stat.size : 0;
    } catch {
      return 0;
    }
  }

  async function stageTempFile(target: string, data: Buffer): Promise<string> {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const handle = await fsp.open(temp, 'w');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      return temp;
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async function replaceFile(target: string, data: Buffer): Promise<void> {
    const temp = await stageTempFile(target, data);
    try {
      await fsp.rename(temp, target);
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async function loadFromDisk(): Promise<void> {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') log(`[theme] could not read themes folder ${dir}: ${errorMessage(err)}`);
      return;
    }
    const candidates = new Map<string, { primary?: string; backup?: string }>();
    const suffix = `.${THEME_EXTENSION}`;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (isUserThemeId(entry.name) && (await exists(path.join(dir, entry.name, 'theme.json')))) {
          log(`[theme] skipped folder theme "${entry.name}": folder themes (version 2) are not supported yet`);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const name = entry.name;
      let id = '';
      let kind: 'primary' | 'backup' | null = null;
      if (name.endsWith(`${suffix}.bak`)) {
        id = name.slice(0, -(suffix.length + 4));
        kind = 'backup';
      } else if (name.endsWith(suffix)) {
        id = name.slice(0, -suffix.length);
        kind = 'primary';
      } else {
        continue;
      }
      if (!isUserThemeId(id)) {
        log(
          `[theme] ignored "${name}": custom theme files must use a "user-..." id with lowercase letters, digits and single hyphens`,
        );
        continue;
      }
      const slot = candidates.get(id) ?? {};
      if (kind === 'primary') slot.primary = path.join(dir, name);
      else slot.backup = path.join(dir, name);
      candidates.set(id, slot);
    }
    let loadedBytes = 0;
    let countLimitLogged = false;
    let sizeLimitLogged = false;
    for (const id of [...candidates.keys()].sort()) {
      if (records.size >= maxThemes) {
        if (!countLimitLogged) {
          log(`[theme] theme limit reached (${maxThemes}); extra files in ${dir} are ignored`);
          countLimitLogged = true;
        }
        continue;
      }
      const slot = candidates.get(id)!;
      const managedBytes = (slot.primary ? await fileSize(slot.primary) : 0) + (slot.backup ? await fileSize(slot.backup) : 0);
      let loaded: { doc: ThemeDocumentV1; bytes: number } | null = null;
      let recovered = false;
      const files: { file: string; backup: boolean }[] = [];
      if (slot.primary) files.push({ file: slot.primary, backup: false });
      if (slot.backup) files.push({ file: slot.backup, backup: true });
      for (const candidate of files) {
        try {
          loaded = await readAndValidate(candidate.file);
          recovered = candidate.backup;
          break;
        } catch (err) {
          log(`[theme] could not load ${path.basename(candidate.file)}: ${errorMessage(err)}`);
        }
      }
      if (!loaded) {
        log(`[theme] skipped theme "${id}": no valid theme file or backup`);
        continue;
      }
      if (loadedBytes + managedBytes > maxTotalBytes) {
        if (!sizeLimitLogged) {
          log(
            `[theme] total theme size limit reached (${formatBytes(maxTotalBytes)}); extra files in ${dir} are ignored`,
          );
          sizeLimitLogged = true;
        }
        continue;
      }
      loadedBytes += managedBytes;
      records.set(id, { id, doc: loaded.doc, tokens: resolveThemeTokens(loaded.doc), bytes: managedBytes });
      if (recovered) log(`[theme] recovered theme "${id}" from its backup`);
    }
  }

  /** Same name (case-insensitive) or identical base, tokens and accent source. */
  function findDuplicate(doc: ThemeDocumentV1): StoredTheme | null {
    const name = doc.name.trim().toLowerCase();
    const content = (value: ThemeDocumentV1): string =>
      JSON.stringify({
        base: value.base,
        tokens: value.tokens,
        ...(value.accentFrom ? { accentFrom: value.accentFrom } : {}),
      });
    const wanted = content(doc);
    for (const record of records.values()) {
      if (record.doc.name.trim().toLowerCase() === name) return record;
      if (content(record.doc) === wanted) return record;
    }
    return null;
  }

  async function uniqueUserId(name: string): Promise<string> {
    const base = `user-${slugifyThemeName(name)}`;
    let candidate = base;
    let suffix = 2;
    while (records.has(candidate) || (await exists(themeFile(candidate)))) {
      const suffixText = `-${suffix}`;
      const room = 64 - suffixText.length;
      candidate = `${base.slice(0, room)}${suffixText}`;
      suffix += 1;
    }
    return candidate;
  }

  async function saveRecord(id: string, doc: ThemeDocumentV1): Promise<UserTheme> {
    const text = serializeThemeDocument(doc);
    const data = Buffer.from(text, 'utf8');
    if (data.byteLength > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    const existing = records.get(id);
    if (!existing && records.size >= maxThemes) {
      throw new ThemeServiceError(
        'TOO_MANY_THEMES',
        `Theme limit reached: Sidetone can store at most ${maxThemes} custom themes.`,
      );
    }
    const backupData = existing ? Buffer.from(serializeThemeDocument(existing.doc), 'utf8') : Buffer.alloc(0);
    if (totalBytes(id) + data.byteLength + backupData.byteLength > maxTotalBytes) {
      throw new ThemeServiceError(
        'TOTAL_TOO_LARGE',
        `Theme storage limit reached: stored themes may use at most ${formatBytes(maxTotalBytes)} in total.`,
      );
    }
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not create the themes folder: ${errorMessage(err)}`);
    }
    const target = themeFile(id);
    let temp: string;
    try {
      temp = await stageTempFile(target, data);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not write theme "${id}": ${errorMessage(err)}`);
    }
    try {
      if (existing) {
        // Keep the last valid version as a backup, not a possibly broken primary file.
        await replaceFile(backupFile(id), backupData);
      }
      await fsp.rename(temp, target);
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      throw new ThemeServiceError('THEME_IO', `Could not store theme "${id}": ${errorMessage(err)}`);
    }
    const record: StoredTheme = {
      id,
      doc,
      tokens: resolveThemeTokens(doc),
      bytes: data.byteLength + backupData.byteLength,
    };
    records.set(id, record);
    return toUserTheme(record);
  }

  async function start(): Promise<void> {
    if (active) return;
    if (startPromise) return startPromise;
    startPromise = enqueue(async () => {
      records.clear();
      try {
        await fsp.mkdir(dir, { recursive: true });
      } catch (err) {
        log(`[theme] could not create themes folder ${dir}: ${errorMessage(err)}`);
      }
      try {
        await loadFromDisk();
      } catch (err) {
        log(`[theme] could not load custom themes: ${errorMessage(err)}`);
      }
      active = true;
      const count = records.size;
      log(`[theme] service ready: ${count} custom theme${count === 1 ? '' : 's'} in ${dir}`);
    }).finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  function stop(): Promise<void> {
    return enqueue(() => {
      if (!active) return;
      active = false;
      log('[theme] service stopped');
    });
  }

  function listThemes(): ThemeInfo[] {
    const custom = [...records.values()]
      .sort((a, b) => a.doc.name.localeCompare(b.doc.name) || a.id.localeCompare(b.id))
      .map(toUserTheme);
    return [...builtInThemes(), ...custom];
  }

  function getTheme(id: string): ThemeInfo | null {
    const builtIn = THEMES.find((theme) => theme.id === id);
    if (builtIn) {
      return {
        id: builtIn.id,
        name: builtIn.name,
        description: builtIn.description,
        base: builtIn.base,
        source: 'built-in',
        tokens: { ...builtIn.tokens },
      };
    }
    const record = records.get(id);
    return record ? toUserTheme(record) : null;
  }

  function saveTheme(id: string, input: unknown): Promise<UserTheme> {
    return enqueue(async () => {
      assertActive();
      const cleanId = validateUserId(id);
      const doc = validateThemeDocument(input);
      const stored = await saveRecord(cleanId, doc);
      log(`[theme] saved "${stored.name}" as ${cleanId}`);
      return stored;
    });
  }

  /** A free `user-...` id for a new theme with this name. */
  function uniqueThemeId(name: string): Promise<string> {
    return enqueue(async () => {
      assertActive();
      return uniqueUserId(typeof name === 'string' ? name : '');
    });
  }

  function importTheme(filePath: string, options?: { rejectDuplicate?: boolean }): Promise<UserTheme> {
    return enqueue(async () => {
      assertActive();
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new ThemeServiceError('THEME_IO', 'Choose a theme file to import.');
      }
      const source = path.resolve(filePath);
      let stat;
      try {
        stat = await fsp.stat(source);
      } catch (err) {
        throw new ThemeServiceError('THEME_IO', `Could not read theme file: ${errorMessage(err)}`);
      }
      if (stat.isDirectory()) {
        if (await exists(path.join(source, 'theme.json'))) {
          throw new ThemeFormatError(
            'UNSUPPORTED_VERSION',
            'Folder themes (theme.json and theme.css, version 2) are not supported by this version of Sidetone. Import a version 1 .sbtheme file.',
          );
        }
        throw new ThemeFormatError('INVALID_THEME', 'Choose a version 1 .sbtheme file, not a folder.');
      }
      if (!stat.isFile()) {
        throw new ThemeFormatError('INVALID_THEME', 'The theme path is not a file.');
      }
      if (path.extname(source).toLowerCase() !== `.${THEME_EXTENSION}`) {
        throw new ThemeFormatError(
          'INVALID_THEME',
          `Theme files must use the .${THEME_EXTENSION} extension.`,
        );
      }
      const { doc } = await readAndValidate(source);
      if (options?.rejectDuplicate) {
        const duplicate = findDuplicate(doc);
        if (duplicate) {
          throw new ThemeServiceError(
            'DUPLICATE_THEME',
            `A custom theme named "${duplicate.doc.name}" already exists with the same name or content.`,
            { existingName: duplicate.doc.name },
          );
        }
      }
      const id = await uniqueUserId(doc.name);
      const stored = await saveRecord(id, doc);
      log(`[theme] imported "${doc.name}" from ${path.basename(source)} as ${id}`);
      return stored;
    });
  }

  function exportTheme(id: string, targetPath: string): Promise<ThemeExportResult> {
    return enqueue(async () => {
      assertActive();
      if (typeof targetPath !== 'string' || !targetPath.trim()) {
        throw new ThemeServiceError('THEME_IO', 'Choose where to save the theme file.');
      }
      const target = path.resolve(targetPath.trim());
      if (path.extname(target).toLowerCase() !== `.${THEME_EXTENSION}`) {
        throw new ThemeFormatError('INVALID_THEME', `Theme files must use the .${THEME_EXTENSION} extension.`);
      }
      let doc: ThemeDocumentV1;
      let name: string;
      let exportId: string;
      const builtIn = THEMES.find((theme) => theme.id === id);
      if (builtIn) {
        exportId = builtIn.id;
        name = builtIn.name;
        const tokens: Record<string, string> = {};
        for (const token of COLOR_TOKENS) tokens[token] = builtIn.tokens[token];
        doc = validateThemeDocument({
          format: THEME_FORMAT,
          version: THEME_VERSION,
          name: builtIn.name,
          description: builtIn.description,
          base: builtIn.base,
          tokens,
        });
      } else {
        const cleanId = validateUserId(id);
        const record = records.get(cleanId);
        if (!record) {
          throw new ThemeServiceError('THEME_NOT_FOUND', `Theme "${cleanId}" does not exist.`);
        }
        exportId = cleanId;
        name = record.doc.name;
        doc = record.doc;
      }
      const data = Buffer.from(serializeThemeDocument(doc), 'utf8');
      if (data.byteLength > maxFileBytes) {
        throw new ThemeFormatError(
          'FILE_TOO_LARGE',
          `Theme file is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
        );
      }
      try {
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await replaceFile(target, data);
      } catch (err) {
        throw new ThemeServiceError('THEME_IO', `Could not export theme "${name}": ${errorMessage(err)}`);
      }
      log(`[theme] exported "${name}" (${exportId}) to ${target}`);
      return { path: target, id: exportId, name };
    });
  }

  function deleteTheme(id: string): Promise<boolean> {
    return enqueue(async () => {
      assertActive();
      const cleanId = validateUserId(id);
      const existing = records.get(cleanId);
      let removed = false;
      // Remove the primary file last so a failed cleanup leaves a loadable theme.
      for (const target of [backupFile(cleanId), path.join(dir, cleanId), themeFile(cleanId)]) {
        try {
          await fsp.lstat(target);
          await fsp.rm(target, { recursive: true, force: true });
          removed = true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw new ThemeServiceError('THEME_IO', `Could not delete theme "${cleanId}": ${errorMessage(err)}`);
          }
        }
      }
      // Loose custom CSS files are linked to the theme id in their metadata
      // header. Remove them with the theme so no snippet is left behind for a
      // later theme that happens to get the same id.
      try {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        let removedCss = 0;
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.css')) continue;
          const target = path.join(dir, entry.name);
          try {
            const parsed = parseThemeCssFile(await fsp.readFile(target, 'utf8'));
            if (parsed?.themeId !== cleanId) continue;
            await fsp.rm(target, { force: true });
            removedCss += 1;
          } catch (err) {
            log(`[theme] could not remove custom CSS "${entry.name}" for ${cleanId}: ${errorMessage(err)}`);
          }
        }
        if (removedCss > 0) {
          log(`[theme] removed ${removedCss} custom CSS snippet${removedCss === 1 ? '' : 's'} for ${cleanId}`);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          log(`[theme] could not clean custom CSS for ${cleanId}: ${errorMessage(err)}`);
        }
      }
      records.delete(cleanId);
      if (existing || removed) {
        log(`[theme] deleted ${cleanId}`);
        return true;
      }
      return false;
    });
  }

  function snapshotThemes(): Promise<ThemeDocumentRecord[]> {
    return enqueue(() =>
      [...records.values()]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((record) => ({
          id: record.id,
          document: JSON.parse(JSON.stringify(record.doc)) as ThemeDocumentV1,
        })),
    );
  }

  function replaceThemes(entries: ThemeDocumentRecord[]): Promise<ThemeSwapResult> {
    return enqueue(async () => {
      assertActive();
      if (!Array.isArray(entries)) {
        throw new ThemeServiceError('THEME_IO', 'The profile theme list is invalid.');
      }
      if (entries.length > maxThemes) {
        throw new ThemeServiceError(
          'TOO_MANY_THEMES',
          `Theme limit reached: Sidetone can store at most ${maxThemes} custom themes.`,
        );
      }
      const prepared: { id: string; data: Buffer; bytes: number; doc: ThemeDocumentV1; tokens: Record<string, string> }[] = [];
      const seen = new Set<string>();
      let total = 0;
      for (const entry of entries) {
        const id = validateUserId(entry?.id);
        if (seen.has(id)) {
          throw new ThemeServiceError('THEME_IO', `Duplicate theme id "${id}" in the profile.`);
        }
        seen.add(id);
        const doc = validateThemeDocument(entry.document);
        const text = serializeThemeDocument(doc);
        const data = Buffer.from(text, 'utf8');
        if (data.byteLength > maxFileBytes) {
          throw new ThemeServiceError(
            'THEME_TOO_LARGE',
            `Theme file "${doc.name}" is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
            { themeName: doc.name },
          );
        }
        total += data.byteLength;
        if (total > maxTotalBytes) {
          throw new ThemeServiceError(
            'TOTAL_TOO_LARGE',
            `Theme storage limit reached: stored themes may use at most ${formatBytes(maxTotalBytes)} in total.`,
          );
        }
        prepared.push({ id, data, bytes: data.byteLength, doc, tokens: resolveThemeTokens(doc) });
      }

      const stage = path.join(userData, `.themes-restore-${randomUUID()}.tmp`);
      try {
        await fsp.mkdir(stage, { recursive: true });
        for (const item of prepared) {
          await fsp.writeFile(path.join(stage, `${item.id}.${THEME_EXTENSION}`), item.data);
        }
        // Custom CSS snippets are separate .css files tied to theme ids. Keep
        // snippets for built-in themes and for custom themes in the restored
        // profile; drop snippets of custom themes the profile removes.
        if (await exists(dir)) {
          const entries = await fsp.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.css')) continue;
            const source = path.join(dir, entry.name);
            const parsed = parseThemeCssFile(await fsp.readFile(source, 'utf8'));
            if (
              parsed &&
              resolveThemeId(parsed.themeId) === null &&
              !seen.has(parsed.themeId)
            ) {
              log(`[theme] removed custom CSS "${entry.name}" for theme not in profile (${parsed.themeId})`);
              continue;
            }
            await fsp.copyFile(source, path.join(stage, entry.name));
          }
        }
      } catch (err) {
        await fsp.rm(stage, { recursive: true, force: true }).catch(() => undefined);
        throw new ThemeServiceError('THEME_IO', `Could not stage restored themes: ${errorMessage(err)}`);
      }

      let oldDir: string | null = null;
      if (await exists(dir)) {
        oldDir = path.join(userData, `.themes-before-${randomUUID()}.tmp`);
        try {
          await fsp.rename(dir, oldDir);
        } catch (err) {
          await fsp.rm(stage, { recursive: true, force: true }).catch(() => undefined);
          throw new ThemeServiceError('THEME_IO', `Could not replace themes: ${errorMessage(err)}`);
        }
      }
      try {
        await fsp.rename(stage, dir);
      } catch (err) {
        if (oldDir) await fsp.rename(oldDir, dir).catch(() => undefined);
        await fsp.rm(stage, { recursive: true, force: true }).catch(() => undefined);
        throw new ThemeServiceError('THEME_IO', `Could not replace themes: ${errorMessage(err)}`);
      }

      const previousRecords = new Map(records);
      records.clear();
      for (const item of prepared) {
        records.set(item.id, { id: item.id, doc: item.doc, tokens: item.tokens, bytes: item.bytes });
      }
      let state: 'active' | 'committed' | 'rolledBack' = 'active';
      log(`[theme] restored ${prepared.length} custom theme${prepared.length === 1 ? '' : 's'} from profile`);
      return {
        count: prepared.length,
        swap: {
          commit: async () => {
            if (state !== 'active') return;
            state = 'committed';
            if (oldDir) {
              await fsp.rm(oldDir, { recursive: true, force: true }).catch((err) => {
                log(`[theme] could not remove old theme backup ${path.basename(oldDir!)}: ${errorMessage(err)}`);
              });
            }
          },
          rollback: async () => {
            if (state !== 'active') return;
            state = 'rolledBack';
            await enqueue(async () => {
              records.clear();
              for (const [id, record] of previousRecords) records.set(id, record);
              try {
                if (oldDir) {
                  const failed = path.join(userData, `.themes-failed-${randomUUID()}.tmp`);
                  let movedNew = false;
                  try {
                    await fsp.rename(dir, failed);
                    movedNew = true;
                  } catch (err) {
                    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
                  }
                  try {
                    await fsp.rename(oldDir, dir);
                  } catch (err) {
                    if (movedNew) await fsp.rename(failed, dir).catch(() => undefined);
                    throw err;
                  }
                  if (movedNew) await fsp.rm(failed, { recursive: true, force: true }).catch(() => undefined);
                } else {
                  await fsp.rm(dir, { recursive: true, force: true });
                }
              } catch (err) {
                log(`[theme] could not roll back restored themes: ${errorMessage(err)}`);
                throw new ThemeServiceError('THEME_IO', `Could not roll back themes: ${errorMessage(err)}`);
              }
            });
          },
        },
      };
    });
  }

  return {
    start,
    stop,
    listThemes,
    getTheme,
    saveTheme,
    uniqueThemeId,
    importTheme,
    exportTheme,
    deleteTheme,
    snapshotThemes,
    replaceThemes,
  };
}
