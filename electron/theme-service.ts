/**
 * Main-process service for custom themes in userData/themes/.
 *
 * Version 1 themes are single `<user-id>.sbtheme` files. Version 2 themes are
 * folders `<user-id>/theme.json` plus an optional `theme.css`. Existing loose
 * files are never migrated and keep loading and saving as version 1.
 */
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  MAX_THEME_FILE_BYTES,
  MAX_THEMES,
  MAX_THEME_PORTABLE_BYTES,
  MAX_TOTAL_THEME_BYTES,
  THEME_CSS_FILE,
  THEME_EXTENSION,
  THEME_FOLDER_FILE,
  THEME_FORMAT,
  THEME_VERSION,
  THEME_VERSION_V2,
  ThemeFormatError,
  freeThemeCopyName,
  isUserThemeId,
  parseThemePortableText,
  resolveThemeTokens,
  serializeThemeDocument,
  serializeThemeFile,
  validateFolderThemeDocument,
  validateThemeDocument,
  type ThemeAccentSource,
  type ThemeBase,
  type ThemeDocument,
  type ThemeDocumentRecord,
  type ThemeDocumentV1,
  type ThemeDocumentV2,
  type ThemePortableSnippet,
} from '../src/shared/theme-format.js';
import {
  COLOR_TOKENS,
  THEMES,
  resolveThemeId,
  type ThemeExportResult,
  type ThemeImportAction,
  type ThemeImportConflict,
  type ThemeImportResolution,
} from '../src/shared/themes.js';
import { looseCssBytes } from './theme-budget.js';
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_CSS_SNIPPETS,
  ThemeCssError,
  isSnippetFileName,
  isThemeElementId,
  normalizeSnippetCssInput,
  normalizeThemeCssText,
  parseThemeCssFile,
  serializeThemeCssFile,
  themeCssFileStem,
  validateSnippetCss,
  validateSnippetName,
  validateThemeCss,
  type ThemeCssSnippetRecord,
} from '../src/shared/theme-css.js';

export type ThemeInfo = {
  id: string;
  name: string;
  description: string;
  base: ThemeBase;
  source: 'built-in' | 'user';
  formatVersion?: 1 | 2;
  /** Present when this custom theme is an accent copy of another theme. */
  accentFrom?: ThemeAccentSource;
  /** Validated CSS from a version 2 folder theme's theme.css. */
  themeCss?: string;
  /** Full resolved token set, including inherited optional tokens and fonts. */
  tokens: Record<string, string>;
};

export type UserTheme = ThemeInfo & {
  source: 'user';
  formatVersion: 1 | 2;
  /** The colour overrides stored in theme.json / the .sbtheme file. */
  overrides: Record<string, string>;
};

export type ThemeSaveOptions = {
  /** Version 2 folder themes only: set or replace theme.css, or null to remove it. */
  css?: string | null;
};

export type ThemeImportOptions = {
  /** Refuse a clash instead of the legacy unique-name copy. */
  rejectDuplicate?: boolean;
  /** Resolve a name or id clash: replace the existing theme or add a free copy. */
  resolution?: ThemeImportResolution;
};

export type ThemeImportOutcome = {
  theme: UserTheme;
  /** Added under a new name, added as a free copy, or replaced the clashing theme. */
  action: ThemeImportAction;
  snippetCount: number;
};

export type ThemeImportInspection = {
  sourceKind: 'folder' | 'file';
  name: string;
  /** Source id from a portable file; empty when the file has none. */
  sourceId: string;
  hasThemeCss: boolean;
  snippetCount: number;
  conflict: ThemeImportConflict | null;
};

export type ThemeService = {
  start(): Promise<void>;
  stop(): Promise<void>;
  listThemes(): ThemeInfo[];
  getTheme(id: string): ThemeInfo | null;
  saveTheme(id: string, input: unknown, options?: ThemeSaveOptions): Promise<UserTheme>;
  uniqueThemeId(name: string): Promise<string>;
  inspectImport(filePath: string): Promise<ThemeImportInspection>;
  importTheme(filePath: string, options?: ThemeImportOptions): Promise<UserTheme>;
  /** Import and report which action was taken, so callers do not decide conflicts themselves. */
  importThemeOutcome(filePath: string, options?: ThemeImportOptions): Promise<ThemeImportOutcome>;
  exportTheme(id: string, targetPath: string): Promise<ThemeExportResult>;
  deleteTheme(id: string): Promise<boolean>;
  /** Snapshot every stored custom theme with its id, for profiles and backups. */
  snapshotThemes(): Promise<ThemeDocumentRecord[]>;
  /**
   * Atomically replace all custom themes with a validated profile set.
   * When `snippets` is given, replace the loose custom CSS snippets too;
   * otherwise keep local snippets as older profiles did.
   */
  replaceThemes(
    entries: ThemeDocumentRecord[],
    snippets?: ThemeCssSnippetRecord[],
  ): Promise<ThemeSwapResult>;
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
  | 'THEME_NOT_FOUND'
  | 'INVALID_SNIPPET';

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

/**
 * bytes is the managed disk size: for version 1 the .sbtheme file plus its .bak
 * file; for version 2 theme.json and theme.css plus their .bak files, if present.
 */
type StoredTheme = {
  id: string;
  doc: ThemeDocument;
  formatVersion: 1 | 2;
  /** Validated theme.css for a version 2 folder theme; null when there is none. */
  css: string | null;
  tokens: Record<string, string>;
  bytes: number;
};

type LoadCandidate =
  | { kind: 'loose'; primary?: string; backup?: string }
  | { kind: 'folder'; folder: string };

const exists = (file: string): Promise<boolean> =>
  fsp.access(file).then(
    () => true,
    () => false,
  );

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function limitBytesLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${Number.isInteger(bytes / (1024 * 1024)) ? bytes / (1024 * 1024) : (bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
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

async function writeSyncedFile(file: string, data: Buffer): Promise<void> {
  const handle = await fsp.open(file, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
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
    formatVersion: record.formatVersion,
    ...(record.doc.accentFrom ? { accentFrom: { ...record.doc.accentFrom } } : {}),
    ...(record.css !== null ? { themeCss: record.css } : {}),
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
  const folderPath = (id: string): string => path.join(dir, id);
  const folderJson = (id: string): string => path.join(folderPath(id), THEME_FOLDER_FILE);
  const folderJsonBackup = (id: string): string => `${folderJson(id)}.bak`;
  const folderCss = (id: string): string => path.join(folderPath(id), THEME_CSS_FILE);
  const folderCssBackup = (id: string): string => `${folderCss(id)}.bak`;

  function cssFormatError(err: unknown): ThemeFormatError {
    if (err instanceof ThemeFormatError) return err;
    if (err instanceof ThemeCssError) return new ThemeFormatError('INVALID_CSS', err.message);
    return new ThemeFormatError('INVALID_CSS', `Theme CSS is not valid: ${errorMessage(err)}`);
  }

  /** Validate CSS with the shared snippet validator and return normalized text, or null when empty. */
  function validateThemeCssValue(raw: string): string | null {
    try {
      validateThemeCss(raw);
    } catch (err) {
      throw cssFormatError(err);
    }
    const normalized = normalizeThemeCssText(raw);
    return normalized === '' ? null : normalized;
  }

  async function folderManagedBytes(id: string): Promise<number> {
    return (
      (await fileSize(folderJson(id))) +
      (await fileSize(folderJsonBackup(id))) +
      (await fileSize(folderCss(id))) +
      (await fileSize(folderCssBackup(id)))
    );
  }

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

  async function readAndValidateLoose(filePath: string): Promise<{ doc: ThemeDocumentV1; bytes: number }> {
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
    const doc = parseThemeTextV1(data.toString('utf8'), data.byteLength);
    return { doc, bytes: data.byteLength };
  }

  /** Loose .sbtheme files keep using version 1; version 2 lives in folders or portable import files. */
  function parseThemeTextV1(text: string, bytes: number): ThemeDocumentV1 {
    const doc = validateThemeDocument(parseJsonTheme(text));
    if (doc.version !== THEME_VERSION) {
      throw new ThemeFormatError(
        'INVALID_FIELD',
        'Loose .sbtheme files use format version 1. Version 2 themes are folders with theme.json and theme.css, or portable version 2 .sbtheme files for import.',
      );
    }
    if (bytes > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${bytes} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    return doc;
  }

  function parseJsonTheme(text: string): unknown {
    const content = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    try {
      return JSON.parse(content);
    } catch (err) {
      throw new ThemeFormatError('INVALID_JSON', `Theme file is not valid JSON: ${errorMessage(err)}`);
    }
  }

  async function readThemeFile(filePath: string, maxBytes: number, largeMessage: string): Promise<Buffer> {
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (!stat.isFile()) {
      throw new ThemeFormatError('INVALID_THEME', `The theme path "${path.basename(filePath)}" is not a file.`);
    }
    if (stat.size > maxBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${stat.size} bytes). ${largeMessage}`,
      );
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (data.byteLength > maxBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${data.byteLength} bytes). ${largeMessage}`,
      );
    }
    return data;
  }

  async function readFolderDocument(filePath: string): Promise<ThemeDocumentV2> {
    const jsonData = await readThemeFile(
      filePath,
      maxFileBytes,
      `The maximum is ${fileLimitLabel(maxFileBytes)}.`,
    );
    return validateFolderThemeDocument(parseJsonTheme(jsonData.toString('utf8')));
  }

  async function readFolderCssFile(filePath: string): Promise<string | null> {
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (!stat.isFile()) {
      throw new ThemeFormatError('INVALID_CSS', `"${path.basename(filePath)}" is not a file.`);
    }
    if (stat.size > MAX_THEME_CSS_BYTES) {
      throw new ThemeFormatError(
        'INVALID_CSS',
        `Theme CSS is too large (${stat.size} bytes). The maximum is ${MAX_THEME_CSS_BYTES / 1024} KB.`,
      );
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(filePath);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read ${path.basename(filePath)}: ${errorMessage(err)}`);
    }
    if (data.byteLength > MAX_THEME_CSS_BYTES) {
      throw new ThemeFormatError(
        'INVALID_CSS',
        `Theme CSS is too large (${data.byteLength} bytes). The maximum is ${MAX_THEME_CSS_BYTES / 1024} KB.`,
      );
    }
    const text = data.toString('utf8');
    try {
      validateThemeCss(text);
    } catch (err) {
      throw cssFormatError(err);
    }
    const normalized = normalizeThemeCssText(text);
    return normalized === '' ? null : normalized;
  }

  /** Read a folder theme's JSON and optional CSS; invalid CSS is rejected with an English error. */
  async function readFolderTheme(folder: string): Promise<{ doc: ThemeDocumentV2; css: string | null }> {
    const doc = await readFolderDocument(path.join(folder, THEME_FOLDER_FILE));
    const cssPath = path.join(folder, THEME_CSS_FILE);
    const css = (await exists(cssPath)) ? await readFolderCssFile(cssPath) : null;
    return { doc, css };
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

  type RawFileState = { kind: 'file'; data: Buffer } | { kind: 'missing' } | { kind: 'other' };

  async function readRawState(target: string): Promise<RawFileState> {
    try {
      const stat = await fsp.lstat(target);
      if (!stat.isFile()) return { kind: 'other' };
      return { kind: 'file', data: await fsp.readFile(target) };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
      return { kind: 'other' };
    }
  }

  async function restoreRawState(target: string, state: RawFileState): Promise<void> {
    try {
      if (state.kind === 'file') {
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await replaceFile(target, state.data);
      } else if (state.kind === 'missing') {
        await fsp.rm(target, { recursive: true, force: true });
      }
    } catch {
      // Best effort rollback; keep the original error.
    }
  }

  async function snapshotRawFiles(files: string[]): Promise<Map<string, RawFileState>> {
    const states = new Map<string, RawFileState>();
    for (const file of files) states.set(file, await readRawState(file));
    return states;
  }

  async function restoreRawFiles(states: Map<string, RawFileState>): Promise<void> {
    for (const [file, state] of states) await restoreRawState(file, state);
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
    const candidates = new Map<string, LoadCandidate>();
    const suffix = `.${THEME_EXTENSION}`;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) {
        if (
          isUserThemeId(entry.name) &&
          ((await exists(folderJson(entry.name))) || (await exists(folderJsonBackup(entry.name))))
        ) {
          const previous = candidates.get(entry.name);
          if (previous?.kind === 'loose') {
            log(
              `[theme] ignored folder theme "${entry.name}": a loose .sbtheme file with the same id exists`,
            );
          } else {
            candidates.set(entry.name, { kind: 'folder', folder: folderPath(entry.name) });
          }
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
      const previous = candidates.get(id);
      let slot: { primary?: string; backup?: string };
      if (previous?.kind === 'folder') {
        log(`[theme] ignored folder theme "${id}": a loose .sbtheme file with the same id exists`);
        slot = {};
      } else {
        slot = previous ?? {};
      }
      if (kind === 'primary') slot.primary = path.join(dir, name);
      else slot.backup = path.join(dir, name);
      candidates.set(id, { kind: 'loose', ...slot });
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
      if (slot.kind === 'loose') {
        const managedBytes =
          (slot.primary ? await fileSize(slot.primary) : 0) + (slot.backup ? await fileSize(slot.backup) : 0);
        let loaded: { doc: ThemeDocumentV1; bytes: number } | null = null;
        let recovered = false;
        const files: { file: string; backup: boolean }[] = [];
        if (slot.primary) files.push({ file: slot.primary, backup: false });
        if (slot.backup) files.push({ file: slot.backup, backup: true });
        for (const candidate of files) {
          try {
            loaded = await readAndValidateLoose(candidate.file);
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
        records.set(id, {
          id,
          doc: loaded.doc,
          formatVersion: 1,
          css: null,
          tokens: resolveThemeTokens(loaded.doc),
          bytes: managedBytes,
        });
        if (recovered) log(`[theme] recovered theme "${id}" from its backup`);
        continue;
      }

      const managedBytes = await folderManagedBytes(id);
      let loadedDoc: ThemeDocumentV2 | null = null;
      let recoveredJson = false;
      for (const candidate of [
        { file: folderJson(id), backup: false },
        { file: folderJsonBackup(id), backup: true },
      ]) {
        if (!(await exists(candidate.file))) continue;
        try {
          loadedDoc = await readFolderDocument(candidate.file);
          recoveredJson = candidate.backup;
          break;
        } catch (err) {
          log(`[theme] could not load ${id}/${path.basename(candidate.file)}: ${errorMessage(err)}`);
        }
      }
      if (!loadedDoc) {
        log(`[theme] skipped folder theme "${id}": no valid theme.json or backup`);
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
      let css: string | null = null;
      for (const candidate of [
        { file: folderCss(id), backup: false },
        { file: folderCssBackup(id), backup: true },
      ]) {
        if (!(await exists(candidate.file))) continue;
        try {
          const loadedCss = await readFolderCssFile(candidate.file);
          css = loadedCss;
          if (candidate.backup && loadedCss !== null) {
            log(`[theme] recovered theme CSS for "${id}" from its backup`);
          }
          break;
        } catch (err) {
          log(
            `[theme] ignored ${candidate.backup ? `${THEME_CSS_FILE}.bak` : THEME_CSS_FILE} for "${id}": ${errorMessage(err)}`,
          );
          css = null;
        }
      }
      loadedBytes += managedBytes;
      records.set(id, {
        id,
        doc: loadedDoc,
        formatVersion: 2,
        css,
        tokens: resolveThemeTokens(loadedDoc),
        bytes: managedBytes,
      });
      if (recoveredJson) log(`[theme] recovered theme "${id}" from its backup`);
    }
  }

  async function uniqueUserId(name: string): Promise<string> {
    const base = `user-${slugifyThemeName(name)}`;
    let candidate = base;
    let suffix = 2;
    while (
      records.has(candidate) ||
      (await exists(themeFile(candidate))) ||
      (await exists(folderPath(candidate)))
    ) {
      const suffixText = `-${suffix}`;
      const room = 64 - suffixText.length;
      candidate = `${base.slice(0, room)}${suffixText}`;
      suffix += 1;
    }
    return candidate;
  }

  function asVersion2(doc: ThemeDocument): ThemeDocumentV2 {
    if (doc.version === THEME_VERSION_V2) return doc;
    return { ...doc, version: THEME_VERSION_V2 };
  }

  async function saveRecord(
    id: string,
    doc: ThemeDocument,
    cssOption: { cssProvided: boolean; css: string | null } = { cssProvided: false, css: null },
    options: { allowUpgrade?: boolean } = {},
  ): Promise<UserTheme> {
    const existing = records.get(id);
    if (!existing && records.size >= maxThemes) {
      throw new ThemeServiceError(
        'TOO_MANY_THEMES',
        `Theme limit reached: Sidetone can store at most ${maxThemes} custom themes.`,
      );
    }
    const wantsVersion2 =
      doc.version === THEME_VERSION_V2 || (cssOption.cssProvided && cssOption.css !== null);
    const formatVersion: 1 | 2 = existing
      ? existing.formatVersion === 1 && wantsVersion2 && options.allowUpgrade
        ? 2
        : existing.formatVersion
      : wantsVersion2
        ? 2
        : 1;
    if (formatVersion === 1) {
      if (doc.version !== THEME_VERSION) {
        throw new ThemeFormatError(
          'INVALID_FIELD',
          'Version 1 custom themes stay single .sbtheme files. Save a new theme to use version 2 folder format.',
        );
      }
      if (cssOption.cssProvided && cssOption.css !== null) {
        throw new ThemeFormatError(
          'INVALID_CSS',
          'Theme CSS is only available for version 2 folder themes with theme.json and theme.css.',
        );
      }
      return saveLooseRecord(id, doc, existing);
    }
    if (existing && existing.formatVersion === 1) {
      if (!options.allowUpgrade) {
        throw new ThemeFormatError(
          'INVALID_FIELD',
          'Version 1 custom themes stay single .sbtheme files. Save a new theme to use version 2 folder format.',
        );
      }
      return upgradeLooseToFolder(
        id,
        asVersion2(doc),
        cssOption.cssProvided ? cssOption.css : null,
      );
    }
    const storedDoc = asVersion2(doc);
    const css = cssOption.cssProvided
      ? cssOption.css
      : existing && existing.formatVersion === 2
        ? existing.css
        : null;
    return saveFolderRecord(id, storedDoc, css, existing, cssOption.cssProvided);
  }

  /** Import replacement may move an existing version 1 loose theme to a version 2 folder. */
  async function upgradeLooseToFolder(
    id: string,
    doc: ThemeDocumentV2,
    css: string | null,
  ): Promise<UserTheme> {
    const folder = folderPath(id);
    const folderExisted = await exists(folder);
    const looseFiles = [themeFile(id), backupFile(id)];
    const states = await snapshotRawFiles(looseFiles);
    // A same-id folder may exist but be ignored while the loose file loads.
    // Snapshot its managed files so stale ones are cleared and can be restored.
    const staleFiles = folderExisted
      ? [folderJson(id), folderJsonBackup(id), folderCss(id), folderCssBackup(id)]
      : [];
    const staleStates = await snapshotRawFiles(staleFiles);
    const moved: { original: string; temp: string }[] = [];
    try {
      // Clear stale folder files first. While the loose files sit in their temp
      // names no folder theme exists, so startup recovery can tell a finished
      // upgrade (new folder theme) from an interrupted one (no folder theme).
      for (const file of staleFiles) await fsp.rm(file, { force: true }).catch(() => undefined);
      for (const [original, state] of states) {
        if (state.kind !== 'file') continue;
        const kind = original === backupFile(id) ? 'backup' : 'primary';
        const temp = path.join(userData, `.theme-upgrade-${id}.${kind}-${randomUUID()}.tmp`);
        await fsp.rename(original, temp);
        moved.push({ original, temp });
      }
      const stored = await saveFolderRecord(id, doc, css, undefined, true);
      for (const entry of moved) await fsp.rm(entry.temp, { force: true }).catch(() => undefined);
      return stored;
    } catch (err) {
      if (!folderExisted) await fsp.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      for (const entry of moved.reverse()) {
        await fsp.rename(entry.temp, entry.original).catch(() => undefined);
      }
      await restoreRawFiles(states);
      await restoreRawFiles(staleStates);
      if (err instanceof ThemeServiceError || err instanceof ThemeFormatError) throw err;
      throw new ThemeServiceError('THEME_IO', `Could not store theme "${id}": ${errorMessage(err)}`);
    }
  }

  async function saveLooseRecord(
    id: string,
    doc: ThemeDocumentV1,
    existing: StoredTheme | undefined,
  ): Promise<UserTheme> {
    const text = serializeThemeDocument(doc);
    const data = Buffer.from(text, 'utf8');
    if (data.byteLength > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    const backupData = existing ? Buffer.from(serializeThemeDocument(existing.doc), 'utf8') : Buffer.alloc(0);
    const snippetsBytes = await looseCssBytes(dir);
    if (totalBytes(id) + snippetsBytes + data.byteLength + backupData.byteLength > maxTotalBytes) {
      throw new ThemeServiceError(
        'TOTAL_TOO_LARGE',
        `Theme storage limit reached: stored themes and CSS snippets may use at most ${formatBytes(maxTotalBytes)} in total.`,
      );
    }
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not create the themes folder: ${errorMessage(err)}`);
    }
    const target = themeFile(id);
    const backup = backupFile(id);
    const rawStates = await snapshotRawFiles([target, backup]);
    let temp: string;
    try {
      temp = await stageTempFile(target, data);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not write theme "${id}": ${errorMessage(err)}`);
    }
    try {
      if (existing) {
        // Keep the last valid version as a backup, not a possibly broken primary file.
        await replaceFile(backup, backupData);
      }
      await fsp.rename(temp, target);
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      await restoreRawFiles(rawStates);
      throw new ThemeServiceError('THEME_IO', `Could not store theme "${id}": ${errorMessage(err)}`);
    }
    const record: StoredTheme = {
      id,
      doc,
      formatVersion: 1,
      css: null,
      tokens: resolveThemeTokens(doc),
      bytes: data.byteLength + backupData.byteLength,
    };
    records.set(id, record);
    return toUserTheme(record);
  }

  async function saveFolderRecord(
    id: string,
    doc: ThemeDocumentV2,
    css: string | null,
    existing: StoredTheme | undefined,
    cssProvided: boolean,
  ): Promise<UserTheme> {
    const jsonText = serializeThemeDocument(doc);
    const jsonData = Buffer.from(jsonText, 'utf8');
    if (jsonData.byteLength > maxFileBytes) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${jsonData.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
      );
    }
    const cssData = css !== null ? Buffer.from(css, 'utf8') : null;
    if (cssData && cssData.byteLength > MAX_THEME_CSS_BYTES) {
      throw new ThemeFormatError(
        'INVALID_CSS',
        `Theme CSS is too large (${cssData.byteLength} bytes). The maximum is ${MAX_THEME_CSS_BYTES / 1024} KB.`,
      );
    }
    const previousJsonData =
      existing && existing.formatVersion === 2
        ? Buffer.from(serializeThemeDocument(existing.doc), 'utf8')
        : Buffer.alloc(0);
    const previousCssData =
      existing && existing.formatVersion === 2 && existing.css !== null
        ? Buffer.from(existing.css, 'utf8')
        : Buffer.alloc(0);
    const preservedCssBytes = !cssProvided && existing && existing.formatVersion === 2
      ? (await fileSize(folderCss(id))) + (await fileSize(folderCssBackup(id)))
      : 0;
    const nextCssBackupBytes = cssProvided
      ? css !== null && existing && existing.formatVersion === 2 && existing.css !== null
        ? previousCssData.byteLength
        : 0
      : preservedCssBytes;
    const nextBytes =
      jsonData.byteLength +
      previousJsonData.byteLength +
      (cssProvided ? cssData?.byteLength ?? 0 : preservedCssBytes) +
      (cssProvided ? nextCssBackupBytes : 0);
    const snippetsBytes = await looseCssBytes(dir);
    if (totalBytes(id) + snippetsBytes + nextBytes > maxTotalBytes) {
      throw new ThemeServiceError(
        'TOTAL_TOO_LARGE',
        `Theme storage limit reached: stored themes and CSS snippets may use at most ${formatBytes(maxTotalBytes)} in total.`,
      );
    }
    const folder = folderPath(id);
    const folderExisted = await exists(folder);
    const rawStates = await snapshotRawFiles([
      folderJson(id),
      folderJsonBackup(id),
      folderCss(id),
      folderCssBackup(id),
    ]);
    try {
      await fsp.mkdir(folder, { recursive: true });
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not create the theme folder: ${errorMessage(err)}`);
    }
    let jsonTemp: string | null = null;
    let cssTemp: string | null = null;
    try {
      jsonTemp = await stageTempFile(folderJson(id), jsonData);
      if (cssData !== null) {
        cssTemp = await stageTempFile(folderCss(id), cssData);
      }
      if (existing && existing.formatVersion === 2) {
        await replaceFile(folderJsonBackup(id), previousJsonData);
        if (cssProvided) {
          if (css !== null && existing.css !== null) {
            await replaceFile(folderCssBackup(id), previousCssData);
          } else if (css !== null) {
            await fsp.rm(folderCssBackup(id), { force: true });
          }
        }
      }
      await fsp.rename(jsonTemp, folderJson(id));
      jsonTemp = null;
      if (cssTemp !== null) {
        await fsp.rename(cssTemp, folderCss(id));
        cssTemp = null;
      } else if (cssProvided && css === null && existing && existing.formatVersion === 2) {
        // Remove CSS only after theme.json succeeded, so a failed JSON write
        // cannot leave the theme without the CSS that matches its old colours.
        await fsp.rm(folderCss(id), { force: true });
        await fsp.rm(folderCssBackup(id), { force: true });
      }
    } catch (err) {
      if (jsonTemp) await fsp.rm(jsonTemp, { force: true }).catch(() => undefined);
      if (cssTemp) await fsp.rm(cssTemp, { force: true }).catch(() => undefined);
      // Put every previous theme file (including backups and CSS) back exactly.
      await restoreRawFiles(rawStates);
      if (!folderExisted) await fsp.rm(folder, { recursive: true, force: true }).catch(() => undefined);
      throw new ThemeServiceError('THEME_IO', `Could not store theme "${id}": ${errorMessage(err)}`);
    }
    const recordBytes = await folderManagedBytes(id);
    const record: StoredTheme = {
      id,
      doc,
      formatVersion: 2,
      css,
      tokens: resolveThemeTokens(doc),
      bytes: recordBytes,
    };
    records.set(id, record);
    return toUserTheme(record);
  }

  const WRITE_TEMP_RE =
    /\.\d+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

  /** Remove staging files left inside the themes folder by a crash during a write. */
  async function removeStaleWriteFiles(root: string): Promise<void> {
    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) {
        await removeStaleWriteFiles(full);
        continue;
      }
      if (!entry.isFile() || !WRITE_TEMP_RE.test(entry.name)) continue;
      await fsp.rm(full, { force: true }).catch((err) => {
        log(`[theme] could not clean temporary file ${entry.name}: ${errorMessage(err)}`);
      });
    }
  }

  async function cleanupInterruptedWork(): Promise<void> {
    let entries: string[];
    try {
      entries = await fsp.readdir(userData);
    } catch {
      return;
    }
    // A crash between moving the themes folder aside and moving the staged
    // restore into place leaves no themes folder. Put the previous folder back
    // before touching anything else; it is the user's last complete theme set.
    if (!(await exists(dir))) {
      const before = entries.filter((name) => name.startsWith('.themes-before-'));
      let newest = '';
      let newestTime = Number.NEGATIVE_INFINITY;
      for (const name of before) {
        try {
          const stat = await fsp.stat(path.join(userData, name));
          if (stat.mtimeMs > newestTime) {
            newestTime = stat.mtimeMs;
            newest = name;
          }
        } catch {
          // An unreadable candidate is skipped; another one may still restore.
        }
      }
      if (!newest && before.length) newest = before.sort()[before.length - 1];
      if (newest) {
        try {
          await fsp.rename(path.join(userData, newest), dir);
          entries = entries.filter((name) => name !== newest);
          log('[theme] restored the themes folder from an interrupted profile restore');
        } catch (err) {
          log(`[theme] could not restore the themes folder from ${newest}: ${errorMessage(err)}`);
        }
      }
    }
    const upgradeTemps = new Map<string, { kind: 'primary' | 'backup' | 'unknown'; name: string }[]>();
    const keepUpgradeTemp = (id: string, kind: 'primary' | 'backup' | 'unknown', name: string): void => {
      const list = upgradeTemps.get(id) ?? [];
      list.push({ kind, name });
      upgradeTemps.set(id, list);
    };
    for (const name of entries) {
      const source = path.join(userData, name);
      if (name.startsWith('.themes-restore-') || name.startsWith('.themes-failed-')) {
        await fsp.rm(source, { recursive: true, force: true }).catch((err) => {
          log(`[theme] could not clean interrupted theme folder ${name}: ${errorMessage(err)}`);
        });
        continue;
      }
      if (name.startsWith('.themes-before-')) {
        // The themes folder is in place, so this backup is no longer needed.
        if (await exists(dir)) {
          await fsp.rm(source, { recursive: true, force: true }).catch((err) => {
            log(`[theme] could not clean old theme backup ${name}: ${errorMessage(err)}`);
          });
        }
        continue;
      }
      const typed =
        /^\.theme-upgrade-(.+?)\.(primary|backup)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/.exec(
          name,
        );
      if (typed) {
        keepUpgradeTemp(typed[1], typed[2] as 'primary' | 'backup', name);
        continue;
      }
      const legacy =
        /^\.theme-upgrade-(.+)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/.exec(
          name,
        );
      if (legacy) keepUpgradeTemp(legacy[1], 'unknown', name);
    }
    for (const [id, temps] of upgradeTemps) {
      const target = path.join(dir, `${id}.${THEME_EXTENSION}`);
      const backup = `${target}.bak`;
      const primaryExists = await exists(target);
      const folderExists = (await exists(folderJson(id))) || (await exists(folderJsonBackup(id)));
      for (const temp of temps) {
        const source = path.join(userData, temp.name);
        const destination = temp.kind === 'backup' ? backup : target;
        if (
          !folderExists &&
          !primaryExists &&
          isUserThemeId(id) &&
          !(await exists(destination))
        ) {
          try {
            await fsp.mkdir(dir, { recursive: true });
            await fsp.rename(source, destination);
            log(`[theme] restored loose theme "${id}" from an interrupted upgrade`);
          } catch (err) {
            log(`[theme] could not restore loose theme "${id}" from ${temp.name}: ${errorMessage(err)}`);
          }
          continue;
        }
        await fsp.rm(source, { force: true }).catch((err) => {
          log(`[theme] could not clean interrupted upgrade ${temp.name}: ${errorMessage(err)}`);
        });
      }
    }
    await removeStaleWriteFiles(dir);
  }

  async function start(): Promise<void> {
    if (active) return;
    if (startPromise) return startPromise;
    startPromise = enqueue(async () => {
      records.clear();
      await cleanupInterruptedWork();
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

  function saveTheme(id: string, input: unknown, options?: ThemeSaveOptions): Promise<UserTheme> {
    return enqueue(async () => {
      assertActive();
      const cleanId = validateUserId(id);
      const raw = input as Record<string, unknown> | null;
      let docInput = input;
      let cssProvided = options !== undefined && Object.prototype.hasOwnProperty.call(options, 'css');
      let rawCss: unknown = options?.css;
      let embeddedCss = false;
      if (
        !cssProvided &&
        typeof raw === 'object' &&
        raw !== null &&
        !Array.isArray(raw) &&
        Object.prototype.hasOwnProperty.call(raw, 'css')
      ) {
        const { css, ...rest } = raw;
        docInput = rest;
        cssProvided = true;
        embeddedCss = true;
        rawCss = css;
      }
      const doc = validateThemeDocument(docInput);
      if (embeddedCss && doc.version !== THEME_VERSION_V2) {
        throw new ThemeFormatError('INVALID_FIELD', 'Theme "css" is only allowed in version 2 theme files.');
      }
      let css: string | null = null;
      if (cssProvided) {
        if (rawCss === null || rawCss === '') css = null;
        else if (typeof rawCss === 'string') css = validateThemeCssValue(rawCss);
        else throw new ThemeFormatError('INVALID_CSS', 'Theme CSS must be a string or null.');
      }
      const stored = await saveRecord(cleanId, doc, { cssProvided, css });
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

  type PreparedThemeImport = {
    source: string;
    sourceKind: 'folder' | 'file';
    doc: ThemeDocument;
    css: string | null;
    snippets: ThemePortableSnippet[];
    portableId: string;
  };

  async function prepareImport(filePath: string): Promise<PreparedThemeImport> {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      throw new ThemeServiceError('THEME_IO', 'Choose a .sbtheme file or theme folder to import.');
    }
    const source = path.resolve(filePath);
    let stat;
    try {
      stat = await fsp.stat(source);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read theme file: ${errorMessage(err)}`);
    }
    if (stat.isDirectory()) {
      if (!(await exists(path.join(source, THEME_FOLDER_FILE)))) {
        throw new ThemeFormatError(
          'INVALID_THEME',
          'Choose a .sbtheme file or a version 2 theme folder with theme.json.',
        );
      }
      const folderTheme = await readFolderTheme(source);
      return {
        source,
        sourceKind: 'folder',
        doc: folderTheme.doc,
        css: folderTheme.css,
        snippets: [],
        portableId: '',
      };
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
    if (stat.size > MAX_THEME_PORTABLE_BYTES) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${stat.size} bytes). The maximum is ${Math.round(MAX_THEME_PORTABLE_BYTES / 1024)} KB.`,
      );
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(source);
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not read theme file: ${errorMessage(err)}`);
    }
    if (data.byteLength > MAX_THEME_PORTABLE_BYTES) {
      throw new ThemeFormatError(
        'FILE_TOO_LARGE',
        `Theme file is too large (${data.byteLength} bytes). The maximum is ${Math.round(MAX_THEME_PORTABLE_BYTES / 1024)} KB.`,
      );
    }
    const parsed = parseThemePortableText(data.toString('utf8'), data.byteLength, MAX_THEME_PORTABLE_BYTES);
    return {
      source,
      sourceKind: 'file',
      doc: parsed.document,
      css: parsed.css ?? null,
      snippets: parsed.snippets ?? [],
      portableId: parsed.id ?? '',
    };
  }

  /** Name or source id clash with a replaceable custom theme; built-ins never clash. */
  function findImportConflict(doc: ThemeDocument, portableId: string): ThemeImportConflict | null {
    const idRecord = portableId && isUserThemeId(portableId) ? records.get(portableId) ?? null : null;
    const lowerName = doc.name.trim().toLowerCase();
    const nameRecord =
      [...records.values()].find((record) => record.doc.name.trim().toLowerCase() === lowerName) ?? null;
    const existing = idRecord ?? nameRecord;
    if (!existing) return null;
    return {
      importedName: doc.name,
      importedId: portableId,
      existingId: existing.id,
      existingName: existing.doc.name,
      idConflict: Boolean(idRecord),
      nameConflict: Boolean(nameRecord),
      suggestedName: freeThemeCopyName(
        doc.name,
        [...records.values()].map((record) => record.doc.name),
        { numbering: 'parentheses' },
      ),
      snippetCount: 0,
    };
  }

  type RawSnippetState = { file: string; data: Buffer };
  type NewSnippetFile = { file: string; data: Buffer };

  async function readRawSnippetsForTheme(themeId: string): Promise<RawSnippetState[]> {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw new ThemeServiceError('THEME_IO', `Could not read the themes folder: ${errorMessage(err)}`);
    }
    const recordsList: RawSnippetState[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !isSnippetFileName(entry.name)) continue;
      const filePath = path.join(dir, entry.name);
      let data: Buffer;
      try {
        data = await fsp.readFile(filePath);
      } catch {
        continue;
      }
      const parsed = parseThemeCssFile(data.toString('utf8'));
      if (parsed?.themeId === themeId) recordsList.push({ file: entry.name, data });
    }
    return recordsList;
  }

  function snippetFileNameFor(name: string, occupied: Set<string>): string {
    const stem = themeCssFileStem(name);
    let candidate = `${stem}.${'css'}`;
    let suffix = 2;
    while (occupied.has(candidate.toLowerCase())) {
      candidate = `${stem}-${suffix}.css`;
      suffix += 1;
    }
    occupied.add(candidate.toLowerCase());
    return candidate;
  }

  async function planSnippetFiles(
    themeId: string,
    snippets: ThemePortableSnippet[],
    oldRaw: RawSnippetState[],
  ): Promise<NewSnippetFile[]> {
    let existingNames: string[] = [];
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      existingNames = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.css'))
        .map((entry) => entry.name);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new ThemeServiceError('THEME_IO', `Could not read the themes folder: ${errorMessage(err)}`);
      }
    }
    const oldSet = new Set(oldRaw.map((entry) => entry.file.toLowerCase()));
    const occupied = new Set(existingNames.map((name) => name.toLowerCase()).filter((name) => !oldSet.has(name)));
    const sorted = [...snippets].sort(
      (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name),
    );
    // A portable file can mark several snippets of one theme as on. Keep one
    // active snippet (the first by name) and turn the other ones off.
    let activeChosen = false;
    const planned: NewSnippetFile[] = [];
    for (const snippet of sorted) {
      let css: string;
      try {
        css = normalizeSnippetCssInput(snippet.css);
      } catch (err) {
        throw new ThemeServiceError(
          'INVALID_SNIPPET',
          `CSS snippet "${snippet.name}" is not valid: ${errorMessage(err)}`,
        );
      }
      const enabled = snippet.enabled && !activeChosen;
      if (enabled) activeChosen = true;
      const file = snippetFileNameFor(snippet.name, occupied);
      const data = Buffer.from(
        serializeThemeCssFile(snippet.name, themeId, css, enabled),
        'utf8',
      );
      if (data.byteLength > MAX_THEME_CSS_BYTES + 1024) {
        throw new ThemeServiceError(
          'INVALID_SNIPPET',
          `CSS snippet "${snippet.name}" is too large. The maximum is 64 KB per snippet.`,
        );
      }
      planned.push({ file, data });
    }
    return planned;
  }

  async function writeSnippetFiles(
    oldRaw: RawSnippetState[],
    newFiles: NewSnippetFile[],
  ): Promise<void> {
    try {
      await fsp.mkdir(dir, { recursive: true });
    } catch (err) {
      throw new ThemeServiceError('THEME_IO', `Could not create the themes folder: ${errorMessage(err)}`);
    }
    const temps: { file: string; temp: string }[] = [];
    const finalWritten: string[] = [];
    try {
      for (const entry of newFiles) {
        const temp = await stageTempFile(path.join(dir, entry.file), entry.data);
        temps.push({ file: entry.file, temp });
      }
      for (const old of oldRaw) {
        await fsp.rm(path.join(dir, old.file), { force: true });
      }
      for (const entry of temps) {
        await fsp.rename(entry.temp, path.join(dir, entry.file));
        finalWritten.push(entry.file);
      }
    } catch (err) {
      for (const entry of temps) await fsp.rm(entry.temp, { force: true }).catch(() => undefined);
      for (const file of finalWritten) await fsp.rm(path.join(dir, file), { force: true }).catch(() => undefined);
      for (const old of oldRaw) {
        await restoreRawState(path.join(dir, old.file), { kind: 'file', data: old.data });
      }
      throw new ThemeServiceError(
        'THEME_IO',
        `Could not store CSS snippets in the themes folder: ${errorMessage(err)}`,
      );
    }
  }

  async function restoreSnippetFiles(oldRaw: RawSnippetState[], newFiles: NewSnippetFile[]): Promise<void> {
    for (const entry of newFiles) {
      await fsp.rm(path.join(dir, entry.file), { force: true }).catch(() => undefined);
    }
    for (const old of oldRaw) {
      await restoreRawState(path.join(dir, old.file), { kind: 'file', data: old.data });
    }
  }

  async function assertImportFits(
    targetId: string,
    existing: StoredTheme | undefined,
    targetDoc: ThemeDocument,
    css: string | null,
    oldRaw: RawSnippetState[],
    newFiles: NewSnippetFile[],
  ): Promise<void> {
    const v2 = existing
      ? existing.formatVersion === 2 || targetDoc.version === THEME_VERSION_V2 || css !== null
      : targetDoc.version === THEME_VERSION_V2 || css !== null;
    const storedDoc = v2 ? asVersion2(targetDoc) : targetDoc;
    const jsonBytes = Buffer.byteLength(serializeThemeDocument(storedDoc), 'utf8');
    const cssBytes = css !== null ? Buffer.byteLength(css, 'utf8') : 0;
    let nextThemeBytes: number;
    if (v2) {
      if (existing && existing.formatVersion === 2) {
        const previousJsonBytes = Buffer.byteLength(serializeThemeDocument(existing.doc), 'utf8');
        const previousCssBytes = existing.css !== null ? Buffer.byteLength(existing.css, 'utf8') : 0;
        nextThemeBytes =
          jsonBytes +
          previousJsonBytes +
          (css !== null ? cssBytes + previousCssBytes : 0);
      } else {
        nextThemeBytes = jsonBytes + cssBytes;
      }
    } else {
      const previousJsonBytes = existing ? Buffer.byteLength(serializeThemeDocument(existing.doc), 'utf8') : 0;
      nextThemeBytes = jsonBytes + previousJsonBytes;
    }
    const oldSet = new Set(oldRaw.map((entry) => entry.file.toLowerCase()));
    let otherCssBytes = 0;
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.css')) continue;
        if (oldSet.has(entry.name.toLowerCase())) continue;
        otherCssBytes += await fileSize(path.join(dir, entry.name));
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new ThemeServiceError('THEME_IO', `Could not read the themes folder: ${errorMessage(err)}`);
      }
    }
    const newCssBytes = newFiles.reduce((sum, entry) => sum + entry.data.byteLength, 0);
    if (totalBytes(targetId) + nextThemeBytes + otherCssBytes + newCssBytes > maxTotalBytes) {
      throw new ThemeServiceError(
        'TOTAL_TOO_LARGE',
        `Theme storage limit reached: stored themes and CSS snippets may use at most ${formatBytes(maxTotalBytes)} in total.`,
      );
    }
  }

  function inspectImport(filePath: string): Promise<ThemeImportInspection> {
    return enqueue(async () => {
      assertActive();
      const prepared = await prepareImport(filePath);
      const conflict = findImportConflict(prepared.doc, prepared.portableId);
      return {
        sourceKind: prepared.sourceKind,
        name: prepared.doc.name,
        sourceId: prepared.portableId,
        hasThemeCss: prepared.css !== null,
        snippetCount: prepared.snippets.length,
        conflict: conflict ? { ...conflict, snippetCount: prepared.snippets.length } : null,
      };
    });
  }

  /** Decide what an import does with a clash: replace, add a free copy, reject, or add under a free id. */
  async function resolveImportTarget(
    prepared: PreparedThemeImport,
    options: ThemeImportOptions,
  ): Promise<{ id: string; doc: ThemeDocument; action: ThemeImportAction }> {
    const conflict = findImportConflict(prepared.doc, prepared.portableId);
    if (conflict && options.resolution === 'replace') {
      return { id: conflict.existingId, doc: prepared.doc, action: 'replaced' };
    }
    if (conflict && options.resolution === 'copy') {
      const freeName = freeThemeCopyName(
        prepared.doc.name,
        [...records.values()].map((record) => record.doc.name),
        { numbering: 'parentheses' },
      );
      return {
        id: await uniqueUserId(freeName),
        doc: validateThemeDocument({ ...prepared.doc, name: freeName }),
        action: 'copied',
      };
    }
    if (conflict && options.rejectDuplicate) {
      throw new ThemeServiceError(
        'DUPLICATE_THEME',
        `A custom theme named "${conflict.existingName}" already exists with the same name or id. Choose Replace existing theme or Add as a copy.`,
        { existingName: conflict.existingName },
      );
    }
    if (conflict) {
      const freeName = freeThemeCopyName(
        prepared.doc.name,
        [...records.values()].map((record) => record.doc.name),
        { numbering: 'parentheses' },
      );
      return {
        id: await uniqueUserId(freeName),
        doc: validateThemeDocument({ ...prepared.doc, name: freeName }),
        action: 'copied',
      };
    }
    return {
      id: await uniqueUserId(prepared.doc.name),
      doc: prepared.doc,
      action: options.resolution === 'copy' ? 'copied' : 'added',
    };
  }

  async function runImport(filePath: string, options: ThemeImportOptions): Promise<ThemeImportOutcome> {
    if (options.resolution !== undefined && options.resolution !== 'replace' && options.resolution !== 'copy') {
      throw new ThemeServiceError('THEME_IO', 'Choose Replace existing theme or Add as a copy.');
    }
    const prepared = await prepareImport(filePath);
    const target = await resolveImportTarget(prepared, options);
    const existing = records.get(target.id);
    if (!existing && records.size >= maxThemes) {
      throw new ThemeServiceError(
        'TOO_MANY_THEMES',
        `Theme limit reached: Sidetone can store at most ${maxThemes} custom themes.`,
      );
    }
    const oldRaw = await readRawSnippetsForTheme(target.id);
    const newFiles = await planSnippetFiles(target.id, prepared.snippets, oldRaw);
    await assertImportFits(target.id, existing, target.doc, prepared.css, oldRaw, newFiles);
    await writeSnippetFiles(oldRaw, newFiles);
    let stored: UserTheme;
    try {
      stored = await saveRecord(
        target.id,
        target.doc,
        { cssProvided: true, css: prepared.css },
        { allowUpgrade: true },
      );
    } catch (err) {
      await restoreSnippetFiles(oldRaw, newFiles);
      throw err;
    }
    const snippetLabel = `${prepared.snippets.length} CSS snippet${prepared.snippets.length === 1 ? '' : 's'}`;
    log(
      target.action === 'replaced'
        ? `[theme] replaced "${stored.name}" (${target.id}) from ${prepared.sourceKind} ${path.basename(prepared.source)} with ${snippetLabel}`
        : `[theme] imported "${stored.name}" from ${prepared.sourceKind} ${path.basename(prepared.source)} as ${target.id}${target.doc.version === 2 ? ' (version 2 folder)' : ''} with ${snippetLabel}`,
    );
    return { theme: stored, action: target.action, snippetCount: prepared.snippets.length };
  }

  function importThemeOutcome(filePath: string, options: ThemeImportOptions = {}): Promise<ThemeImportOutcome> {
    return enqueue(async () => {
      assertActive();
      return runImport(filePath, options);
    });
  }

  function importTheme(filePath: string, options: ThemeImportOptions = {}): Promise<UserTheme> {
    return importThemeOutcome(filePath, options).then((outcome) => outcome.theme);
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
      let doc: ThemeDocument;
      let name: string;
      let exportId: string;
      let exportCss: string | null = null;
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
        exportCss = record.css;
      }
      const exportSnippets: ThemePortableSnippet[] = [];
      const rawSnippets = await readRawSnippetsForTheme(exportId);
      for (const raw of rawSnippets) {
        const parsed = parseThemeCssFile(raw.data.toString('utf8'));
        if (!parsed) continue;
        if (Buffer.byteLength(parsed.css, 'utf8') > MAX_THEME_CSS_BYTES) {
          throw new ThemeServiceError(
            'THEME_IO',
            `Could not export theme "${name}": CSS snippet "${parsed.name}" is too large for the new format. The maximum is ${MAX_THEME_CSS_BYTES / 1024} KB per snippet.`,
          );
        }
        try {
          validateSnippetCss(parsed.css);
        } catch (err) {
          log(`[theme] skipped invalid custom CSS "${raw.file}" for export: ${errorMessage(err)}`);
          continue;
        }
        exportSnippets.push({
          name: parsed.name,
          css: normalizeSnippetCssInput(parsed.css),
          enabled: parsed.enabled,
        });
      }
      exportSnippets.sort(
        (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name),
      );
      // An export carries at most one enabled snippet per theme.
      let activeExported = false;
      for (const snippet of exportSnippets) {
        if (!snippet.enabled) continue;
        if (activeExported) snippet.enabled = false;
        else activeExported = true;
      }
      const text = serializeThemeFile(doc, exportCss, { id: exportId, snippets: exportSnippets });
      const data = Buffer.from(text, 'utf8');
      if (data.byteLength > MAX_THEME_PORTABLE_BYTES) {
        throw new ThemeFormatError(
          'FILE_TOO_LARGE',
          `Theme file is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(MAX_THEME_PORTABLE_BYTES)}.`,
        );
      }
      try {
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await replaceFile(target, data);
      } catch (err) {
        throw new ThemeServiceError('THEME_IO', `Could not export theme "${name}": ${errorMessage(err)}`);
      }
      log(
        `[theme] exported "${name}" (${exportId}) to ${target}${
          exportSnippets.length ? ` with ${exportSnippets.length} CSS snippet${exportSnippets.length === 1 ? '' : 's'}` : ''
        }`,
      );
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
          document: JSON.parse(JSON.stringify(record.doc)) as ThemeDocument,
          ...(record.formatVersion === 2 && record.css !== null ? { css: record.css } : {}),
        })),
    );
  }

  function replaceThemes(
    entries: ThemeDocumentRecord[],
    snippets?: ThemeCssSnippetRecord[],
  ): Promise<ThemeSwapResult> {
    return enqueue(async () => {
      assertActive();
      if (!Array.isArray(entries)) {
        throw new ThemeServiceError('THEME_IO', 'The profile theme list is invalid.');
      }
      if (snippets !== undefined && !Array.isArray(snippets)) {
        throw new ThemeServiceError('THEME_IO', 'The profile custom CSS snippet list is invalid.');
      }
      if (entries.length > maxThemes) {
        throw new ThemeServiceError(
          'TOO_MANY_THEMES',
          `Theme limit reached: Sidetone can store at most ${maxThemes} custom themes.`,
        );
      }
      type PreparedTheme = {
        id: string;
        kind: 1 | 2;
        data: Buffer;
        css: string | null;
        cssData: Buffer | null;
        bytes: number;
        doc: ThemeDocument;
        tokens: Record<string, string>;
      };
      const prepared: PreparedTheme[] = [];
      const seen = new Set<string>();
      let total = 0;
      for (const entry of entries) {
        const id = validateUserId(entry?.id);
        if (seen.has(id)) {
          throw new ThemeServiceError('THEME_IO', `Duplicate theme id "${id}" in the profile.`);
        }
        seen.add(id);
        const doc = validateThemeDocument(entry.document);
        let css: string | null = null;
        if (entry.css !== undefined && entry.css !== null) {
          if (doc.version !== THEME_VERSION_V2) {
            throw new ThemeFormatError(
              'INVALID_FIELD',
              'Theme CSS is only valid for version 2 themes in a profile.',
            );
          }
          if (typeof entry.css !== 'string') {
            throw new ThemeFormatError('INVALID_FIELD', 'Theme CSS must be a string.');
          }
          css = validateThemeCssValue(entry.css);
        }
        const text = serializeThemeDocument(doc);
        const data = Buffer.from(text, 'utf8');
        if (data.byteLength > maxFileBytes) {
          throw new ThemeServiceError(
            'THEME_TOO_LARGE',
            `Theme file "${doc.name}" is too large (${data.byteLength} bytes). The maximum is ${fileLimitLabel(maxFileBytes)}.`,
            { themeName: doc.name },
          );
        }
        const cssData = css !== null ? Buffer.from(css, 'utf8') : null;
        const itemBytes = data.byteLength + (cssData?.byteLength ?? 0);
        total += itemBytes;
        if (total > maxTotalBytes) {
          throw new ThemeServiceError(
            'TOTAL_TOO_LARGE',
            `Theme storage limit reached: stored themes may use at most ${formatBytes(maxTotalBytes)} in total.`,
          );
        }
        prepared.push({
          id,
          kind: doc.version === THEME_VERSION_V2 ? 2 : 1,
          data,
          css,
          cssData,
          bytes: itemBytes,
          doc,
          tokens: resolveThemeTokens(doc),
        });
      }

      // Validate a profile snippet set before staging anything, so a bad
      // snippet cannot half-replace the themes folder.
      const stagedSnippets: { file: string; data: Buffer }[] = [];
      const activeSnippetThemes = new Set<string>();
      if (snippets !== undefined) {
        const seenFiles = new Set<string>();
        const seenNames = new Set<string>();
        const perTheme = new Map<string, number>();
        for (const rawSnippet of snippets) {
          if (!rawSnippet || typeof rawSnippet !== 'object' || Array.isArray(rawSnippet)) {
            throw new ThemeServiceError('THEME_IO', 'A custom CSS snippet in the profile is invalid.');
          }
          const snippet = rawSnippet as Partial<ThemeCssSnippetRecord>;
          if (!isSnippetFileName(snippet.file)) {
            throw new ThemeServiceError('THEME_IO', 'A custom CSS snippet in the profile has an invalid file name.');
          }
          const file = snippet.file as string;
          const themeId = typeof snippet.themeId === 'string' ? snippet.themeId.trim() : '';
          if (!themeId || (resolveThemeId(themeId) === null && !isUserThemeId(themeId))) {
            throw new ThemeServiceError('THEME_IO', 'A custom CSS snippet in the profile has an invalid theme id.');
          }
          if (resolveThemeId(themeId) === null && !seen.has(themeId)) {
            log(`[theme] ignored custom CSS "${file}" for theme not in profile (${themeId})`);
            continue;
          }
          const fileKey = file.toLowerCase();
          if (seenFiles.has(fileKey)) {
            throw new ThemeServiceError('THEME_IO', `Duplicate custom CSS file "${file}" in the profile.`);
          }
          let name: string;
          try {
            name = validateSnippetName(snippet.name);
          } catch (err) {
            throw new ThemeServiceError('THEME_IO', `A custom CSS snippet in the profile has an invalid name: ${errorMessage(err)}`);
          }
          const nameKey = `${themeId}\u0000${name.toLowerCase()}`;
          if (seenNames.has(nameKey)) {
            throw new ThemeServiceError('THEME_IO', `Duplicate custom CSS snippet "${name}" in the profile.`);
          }
          const count = perTheme.get(themeId) ?? 0;
          if (count >= MAX_THEME_CSS_SNIPPETS) {
            throw new ThemeServiceError('THEME_IO', `Too many custom CSS snippets for theme "${themeId}" in the profile.`);
          }
          if (typeof snippet.css !== 'string') {
            throw new ThemeServiceError('THEME_IO', `Custom CSS snippet "${name}" in the profile has no CSS text.`);
          }
          const legacyElement = (snippet as { element?: unknown }).element;
          if (legacyElement !== undefined && !isThemeElementId(legacyElement)) {
            throw new ThemeServiceError(
              'THEME_IO',
              `Custom CSS snippet "${name}" in the profile targets an unknown UI element.`,
            );
          }
          let css: string;
          try {
            css = normalizeSnippetCssInput(snippet.css, legacyElement);
          } catch (err) {
            throw new ThemeServiceError(
              'THEME_IO',
              `Custom CSS snippet "${name}" in the profile is not valid: ${errorMessage(err)}`,
            );
          }
          if (snippet.enabled !== undefined && typeof snippet.enabled !== 'boolean') {
            throw new ThemeServiceError('THEME_IO', `Custom CSS snippet "${name}" in the profile has an invalid on/off state.`);
          }
          const wantsEnabled = snippet.enabled !== false;
          // At most one enabled snippet per theme survives a profile restore.
          const enabled = wantsEnabled && !activeSnippetThemes.has(themeId);
          if (enabled) activeSnippetThemes.add(themeId);
          const cssBytes = Buffer.byteLength(css, 'utf8');
          const itemBytes = Buffer.byteLength(serializeThemeCssFile(name, themeId, css, enabled), 'utf8');
          total += itemBytes;
          if (total > maxTotalBytes) {
            throw new ThemeServiceError(
              'TOTAL_TOO_LARGE',
              `Theme storage limit reached: stored themes may use at most ${formatBytes(maxTotalBytes)} in total.`,
            );
          }
          if (cssBytes > MAX_THEME_CSS_BYTES) {
            throw new ThemeServiceError(
              'THEME_IO',
              `Custom CSS snippet "${name}" in the profile is too large. The maximum is ${MAX_THEME_CSS_BYTES / 1024} KB per snippet.`,
            );
          }
          seenFiles.add(fileKey);
          seenNames.add(nameKey);
          perTheme.set(themeId, count + 1);
          stagedSnippets.push({
            file,
            data: Buffer.from(serializeThemeCssFile(name, themeId, css, enabled), 'utf8'),
          });
        }
      }

      if (snippets === undefined && (await exists(dir))) {
        // Old profiles carry no snippets, so local snippets stay. Count the
        // ones kept by this restore against the combined budget first.
        let keptSnippetBytes = 0;
        try {
          const entries = await fsp.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.css')) continue;
            const source = path.join(dir, entry.name);
            let keep = true;
            try {
              const parsed = parseThemeCssFile(await fsp.readFile(source, 'utf8'));
              if (parsed && resolveThemeId(parsed.themeId) === null && !seen.has(parsed.themeId)) {
                keep = false;
              }
            } catch {
              // A file that cannot be read is left to the staging step and counted.
            }
            if (keep) keptSnippetBytes += await fileSize(source);
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw new ThemeServiceError('THEME_IO', `Could not read the themes folder: ${errorMessage(err)}`);
          }
        }
        if (total + keptSnippetBytes > maxTotalBytes) {
          throw new ThemeServiceError(
            'TOTAL_TOO_LARGE',
            `Theme storage limit reached: stored themes and CSS snippets may use at most ${formatBytes(maxTotalBytes)} in total.`,
          );
        }
      }

      const stage = path.join(userData, `.themes-restore-${randomUUID()}.tmp`);
      try {
        await fsp.mkdir(stage, { recursive: true });
        for (const item of prepared) {
          if (item.kind === 1) {
            await writeSyncedFile(path.join(stage, `${item.id}.${THEME_EXTENSION}`), item.data);
          } else {
            const folder = path.join(stage, item.id);
            await fsp.mkdir(folder, { recursive: true });
            await writeSyncedFile(path.join(folder, THEME_FOLDER_FILE), item.data);
            if (item.cssData !== null) {
              await writeSyncedFile(path.join(folder, THEME_CSS_FILE), item.cssData);
            }
          }
        }
        if (snippets !== undefined) {
          // The profile's snippet list, including off snippets, is authoritative.
          for (const snippet of stagedSnippets) {
            await writeSyncedFile(path.join(stage, snippet.file), snippet.data);
          }
        } else if (await exists(dir)) {
          // Old profiles carry no snippets: keep local snippets for built-in
          // themes and for custom themes in the restored profile; drop
          // snippets of custom themes the profile removes.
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
        records.set(item.id, {
          id: item.id,
          doc: item.doc,
          formatVersion: item.kind,
          css: item.kind === 2 ? item.css : null,
          tokens: item.tokens,
          bytes: item.bytes,
        });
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
    inspectImport,
    importTheme,
    importThemeOutcome,
    exportTheme,
    deleteTheme,
    snapshotThemes,
    replaceThemes,
  };
}
