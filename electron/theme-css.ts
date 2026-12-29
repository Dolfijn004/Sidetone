/**
 * File store for custom CSS snippets in userData/themes/.
 *
 * Snippets are loose `<name>.css` files next to the `.sbtheme` files. Each
 * file keeps its display name and theme link in a comment header, so editing
 * the CSS or renaming the file later never changes the snippet name. The
 * renderer only sees validated CSS and bare file names.
 */
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_CSS_SNIPPETS,
  THEME_CSS_EXTENSION,
  ThemeCssError,
  isSnippetFileName,
  normalizeThemeCssText,
  normalizeThemeElement,
  parseThemeCssFile,
  serializeThemeCssFile,
  themeCssFileStem,
  validateSnippetCss,
  validateSnippetName,
  validateThemeCss,
  type ThemeCssDeleteResult,
  type ThemeCssEnabledRequest,
  type ThemeCssList,
  type ThemeCssSnippet,
  type ThemeCssSnippetRecord,
  type ThemeCssSnippetSummary,
  type ThemeElementId,
} from '../src/shared/theme-css.js';
import { MAX_TOTAL_THEME_BYTES } from '../src/shared/theme-format.js';
import { resolveThemeId } from '../src/shared/themes.js';
import { isUserThemeId } from '../src/shared/theme-id.js';
import { createActionQueue } from './theme-service.js';
import { themesFolderBytes } from './theme-budget.js';

export type ThemeCssStoreOptions = {
  userData: string;
  log?: (message: string) => void;
  maxSnippets?: number;
  maxBytes?: number;
  /** Combined theme and snippet budget shared with the theme service. */
  maxTotalBytes?: number;
};

export type ThemeCssStore = {
  list(themeId: unknown): Promise<ThemeCssList>;
  load(themeId: unknown, file: unknown): Promise<ThemeCssSnippet>;
  save(request: unknown): Promise<ThemeCssSnippet>;
  rename(request: unknown): Promise<ThemeCssSnippet>;
  setEnabled(request: unknown): Promise<ThemeCssSnippet>;
  remove(request: unknown): Promise<ThemeCssDeleteResult>;
  deleteForTheme(themeId: string): Promise<number>;
  /** CSS of the active snippet for a theme when it is on; null when none is on. */
  activeCss(themeId: unknown): Promise<string | null>;
  /** Active snippet CSS for every theme that has one, read in one folder scan. */
  activeCssByTheme(): Promise<Record<string, string>>;
  /** Every valid snippet in the themes folder, including off snippets. */
  snapshotAll(): Promise<ThemeCssSnippetRecord[]>;
};

const META_READ_LIMIT = 4096;
const MAX_STORED_OVERHEAD = 1024;

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function maxBytesLabel(maxBytes: number): string {
  return maxBytes % 1024 === 0 ? `${maxBytes / 1024} KB` : `${maxBytes} bytes`;
}

function cleanThemeId(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) {
    throw new ThemeCssError('INVALID_THEME_ID', 'This is not a valid theme.');
  }
  const builtIn = resolveThemeId(raw);
  if (builtIn) return builtIn;
  if (isUserThemeId(raw)) return raw;
  throw new ThemeCssError('INVALID_THEME_ID', 'This is not a valid theme.');
}

function cleanFile(raw: unknown): string {
  if (!isSnippetFileName(raw)) {
    throw new ThemeCssError('INVALID_FILE', 'This is not a valid custom CSS file name.');
  }
  return raw;
}

/** Create a snippet store for one userData folder. */
export function createThemeCssStore(options: ThemeCssStoreOptions): ThemeCssStore {
  const userData = path.resolve(options.userData);
  const dir = path.join(userData, 'themes');
  const log = options.log ?? (() => undefined);
  const maxSnippets = options.maxSnippets ?? MAX_THEME_CSS_SNIPPETS;
  const maxBytes = options.maxBytes ?? MAX_THEME_CSS_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_TOTAL_THEME_BYTES;
  const enqueue = createActionQueue();
  /** Last known metadata per file, used if a file loses its header after an external edit. */
  const known = new Map<
    string,
    { name: string; themeId: string; enabled: boolean; element?: ThemeElementId }
  >();
  /** Last loaded or saved snippet per theme, kept in memory for this process. */
  const active = new Map<string, string>();

  const exists = (target: string): Promise<boolean> =>
    fsp.access(target).then(
      () => true,
      () => false,
    );

  const snippetPath = (file: string): string => {
    const clean = cleanFile(file);
    const resolved = path.resolve(dir, clean);
    if (path.dirname(resolved) !== dir) {
      throw new ThemeCssError('INVALID_FILE', 'This is not a valid custom CSS file name.');
    }
    return resolved;
  };

  async function readFirstChunk(filePath: string, size: number): Promise<string> {
    const length = Math.min(size, META_READ_LIMIT);
    if (length <= 0) return '';
    const handle = await fsp.open(filePath, 'r');
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  }

  /** Throw when writing data over oldBytes would exceed the combined theme budget. */
  async function assertTotalBudget(oldBytes: number, newBytes: number): Promise<void> {
    let folderBytes = 0;
    try {
      folderBytes = await themesFolderBytes(dir);
    } catch (err) {
      throw new ThemeCssError(
        'THEME_CSS_IO',
        `Could not check the themes folder size: ${errorMessage(err)}. Nothing was changed.`,
      );
    }
    if (folderBytes - oldBytes + newBytes > maxTotalBytes) {
      throw new ThemeCssError(
        'CSS_TOO_LARGE',
        `Theme storage is full: custom themes and CSS snippets can use at most ${maxTotalBytes / (1024 * 1024)} MB together. Nothing was changed.`,
      );
    }
  }

  async function statSize(target: string): Promise<number> {
    try {
      return (await fsp.stat(target)).size;
    } catch {
      return 0;
    }
  }

  async function stageAndReplace(target: string, data: Buffer): Promise<void> {
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    try {
      const handle = await fsp.open(temp, 'w');
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fsp.rename(temp, target);
    } catch (err) {
      await fsp.rm(temp, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  function remember(
    file: string,
    name: string,
    themeId: string,
    enabled = true,
    element?: ThemeElementId,
  ): void {
    known.set(file, { name, themeId, enabled, ...(element !== undefined ? { element } : {}) });
  }

  type RawSnippet = {
    file: string;
    name: string;
    themeId: string;
    enabled: boolean;
    css: string;
    element?: ThemeElementId;
  };

  async function readMeta(
    themeId: string,
    file: string,
  ): Promise<{
    name: string;
    themeId: string;
    enabled: boolean;
    css: string | null;
    element?: ThemeElementId;
  }> {
    const target = snippetPath(file);
    let stat;
    try {
      stat = await fsp.stat(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new ThemeCssError('SNIPPET_NOT_FOUND', 'This custom CSS snippet no longer exists. Nothing was changed.');
      }
      throw new ThemeCssError('THEME_CSS_IO', `Could not read custom CSS snippet "${file}": ${errorMessage(err)}`);
    }
    if (!stat.isFile()) {
      throw new ThemeCssError('INVALID_FILE', 'The custom CSS snippet path is not a file.');
    }
    const knownMeta = known.get(file);
    const tooLarge = stat.size > maxBytes + MAX_STORED_OVERHEAD;
    // Only read the header chunk when the file is huge; load() reports the size error later.
    const text = tooLarge
      ? await readFirstChunk(target, stat.size).catch(() => '')
      : await fsp
          .readFile(target, 'utf8')
          .catch((err) => {
            throw new ThemeCssError('THEME_CSS_IO', `Could not read custom CSS snippet "${file}": ${errorMessage(err)}`);
          });
    const parsed = parseThemeCssFile(text);
    if (parsed) {
      if (parsed.themeId !== themeId) {
        // Keep the known metadata so another theme can still find its own file.
        remember(file, parsed.name, parsed.themeId, parsed.enabled, parsed.element);
        throw new ThemeCssError('INVALID_FILE', 'This custom CSS snippet belongs to another theme.');
      }
      remember(file, parsed.name, parsed.themeId, parsed.enabled, parsed.element);
      return {
        name: parsed.name,
        themeId: parsed.themeId,
        enabled: parsed.enabled,
        css: tooLarge ? null : parsed.css,
        ...(parsed.element !== undefined ? { element: parsed.element } : {}),
      };
    }
    if (knownMeta) {
      if (knownMeta.themeId !== themeId) {
        throw new ThemeCssError('INVALID_FILE', 'This custom CSS snippet belongs to another theme.');
      }
      return {
        name: knownMeta.name,
        themeId: knownMeta.themeId,
        enabled: knownMeta.enabled,
        css: tooLarge ? null : text,
        ...(knownMeta.element !== undefined ? { element: knownMeta.element } : {}),
      };
    }
    throw new ThemeCssError(
      'INVALID_FILE',
      `The file "${file}" has no Sidetone custom CSS metadata and is not linked to a theme.`,
    );
  }

  async function readSnippet(themeId: string, file: string): Promise<RawSnippet> {
    const target = snippetPath(file);
    let stat;
    try {
      stat = await fsp.stat(target);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new ThemeCssError('SNIPPET_NOT_FOUND', 'This custom CSS snippet no longer exists. Nothing was changed.');
      }
      throw new ThemeCssError('THEME_CSS_IO', `Could not read custom CSS snippet "${file}": ${errorMessage(err)}`);
    }
    if (!stat.isFile()) {
      throw new ThemeCssError('INVALID_FILE', 'The custom CSS snippet path is not a file.');
    }
    if (stat.size > maxBytes + MAX_STORED_OVERHEAD) {
      throw new ThemeCssError(
        'CSS_TOO_LARGE',
        `Custom CSS snippet "${file}" is too large (${stat.size} bytes). The maximum is ${maxBytesLabel(maxBytes)} per snippet.`,
      );
    }
    let data: Buffer;
    try {
      data = await fsp.readFile(target);
    } catch (err) {
      throw new ThemeCssError('THEME_CSS_IO', `Could not read custom CSS snippet "${file}": ${errorMessage(err)}`);
    }
    if (data.byteLength > maxBytes + MAX_STORED_OVERHEAD) {
      throw new ThemeCssError(
        'CSS_TOO_LARGE',
        `Custom CSS snippet "${file}" is too large (${data.byteLength} bytes). The maximum is ${maxBytesLabel(maxBytes)} per snippet.`,
      );
    }
    const text = data.toString('utf8');
    const parsed = parseThemeCssFile(text);
    const knownMeta = known.get(file);
    let name: string;
    let enabled: boolean;
    let css: string;
    let element: ThemeElementId | undefined;
    if (parsed) {
      remember(file, parsed.name, parsed.themeId, parsed.enabled, parsed.element);
      if (parsed.themeId !== themeId) {
        throw new ThemeCssError('INVALID_FILE', 'This custom CSS snippet belongs to another theme.');
      }
      name = parsed.name;
      enabled = parsed.enabled;
      css = parsed.css;
      element = parsed.element;
    } else if (knownMeta) {
      if (knownMeta.themeId !== themeId) {
        throw new ThemeCssError('INVALID_FILE', 'This custom CSS snippet belongs to another theme.');
      }
      name = knownMeta.name;
      enabled = knownMeta.enabled;
      css = text;
      element = knownMeta.element;
    } else {
      throw new ThemeCssError(
        'INVALID_FILE',
        `The file "${file}" has no Sidetone custom CSS metadata and is not linked to a theme.`,
      );
    }
    css = normalizeThemeCssText(css);
    try {
      validateSnippetCss(css, element);
    } catch (err) {
      if (err instanceof ThemeCssError) {
        throw new ThemeCssError(err.code, `Custom CSS snippet "${name}" cannot be loaded: ${err.message}`);
      }
      throw err;
    }
    return { file, name, themeId, enabled, css, ...(element !== undefined ? { element } : {}) };
  }

  async function readAllSummaries(): Promise<Map<string, ThemeCssSnippetSummary[]>> {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      throw new ThemeCssError('THEME_CSS_IO', `Could not read the themes folder: ${errorMessage(err)}`);
    }
    const byTheme = new Map<string, ThemeCssSnippetSummary[]>();
    const add = (themeId: string, summary: ThemeCssSnippetSummary): void => {
      const list = byTheme.get(themeId);
      if (list) list.push(summary);
      else byTheme.set(themeId, [summary]);
    };
    for (const entry of entries) {
      if (!entry.isFile() || !isSnippetFileName(entry.name)) continue;
      const filePath = path.join(dir, entry.name);
      let stat;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        continue;
      }
      let parsed: ReturnType<typeof parseThemeCssFile> = null;
      try {
        const text = await readFirstChunk(filePath, stat.size);
        parsed = parseThemeCssFile(text);
      } catch {
        parsed = null;
      }
      if (parsed) {
        remember(entry.name, parsed.name, parsed.themeId, parsed.enabled, parsed.element);
        add(parsed.themeId, {
          file: entry.name,
          name: parsed.name,
          themeId: parsed.themeId,
          enabled: parsed.enabled,
          ...(parsed.element !== undefined ? { element: parsed.element } : {}),
        });
        continue;
      }
      const knownMeta = known.get(entry.name);
      if (knownMeta) {
        add(knownMeta.themeId, {
          file: entry.name,
          name: knownMeta.name,
          themeId: knownMeta.themeId,
          enabled: knownMeta.enabled,
          ...(knownMeta.element !== undefined ? { element: knownMeta.element } : {}),
        });
      }
    }
    for (const list of byTheme.values()) {
      list.sort(
        (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.file.localeCompare(b.file),
      );
    }
    return byTheme;
  }

  async function readSummaries(themeId: string): Promise<ThemeCssSnippetSummary[]> {
    const all = await readAllSummaries();
    return all.get(themeId) ?? [];
  }

  type TurnedOffSnippet = {
    file: string;
    name: string;
    css: string;
    element?: ThemeElementId;
  };

  /** Save one snippet's on/off state without touching its CSS text. */
  async function writeEnabledState(
    themeId: string,
    file: string,
    name: string,
    css: string,
    enabled: boolean,
    element?: ThemeElementId,
  ): Promise<void> {
    const data = Buffer.from(serializeThemeCssFile(name, themeId, css, enabled, element), 'utf8');
    await stageAndReplace(snippetPath(file), data);
    remember(file, name, themeId, enabled, element);
  }

  /** Turn every other enabled snippet of a theme off; they keep their CSS text. */
  async function disableOtherSnippets(
    themeId: string,
    keepFile: string,
  ): Promise<TurnedOffSnippet[]> {
    const snippets = await readSummaries(themeId);
    const turnedOff: TurnedOffSnippet[] = [];
    for (const other of snippets) {
      if (!other.enabled || other.file === keepFile) continue;
      try {
        const snippet = await readSnippet(themeId, other.file);
        await writeEnabledState(themeId, snippet.file, snippet.name, snippet.css, false, snippet.element);
        turnedOff.push({
          file: snippet.file,
          name: snippet.name,
          css: snippet.css,
          ...(snippet.element !== undefined ? { element: snippet.element } : {}),
        });
        log(
          `[theme] turned custom CSS "${snippet.name}" off for ${themeId} (${snippet.file}); only one snippet can be active`,
        );
      } catch (err) {
        await restoreEnabledSnippets(themeId, turnedOff);
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not turn another custom CSS snippet off: ${errorMessage(err)}. Nothing was changed.`,
        );
      }
    }
    return turnedOff;
  }

  async function restoreEnabledSnippets(
    themeId: string,
    items: TurnedOffSnippet[],
  ): Promise<void> {
    for (const item of items) {
      try {
        await writeEnabledState(themeId, item.file, item.name, item.css, true, item.element);
      } catch (err) {
        log(
          `[theme] could not restore custom CSS "${item.file}" to on for ${themeId}: ${errorMessage(err)}`,
        );
      }
    }
  }

  /**
   * Older profiles or hand edits can leave several snippets on for one theme.
   * Keep one active snippet (the loaded one when possible) and turn the other
   * enabled ones off on disk without changing their CSS text.
   */
  async function enforceSingleEnabled(
    themeId: string,
    snippets: ThemeCssSnippetSummary[],
  ): Promise<ThemeCssSnippetSummary[]> {
    const enabled = snippets.filter((snippet) => snippet.enabled);
    if (enabled.length <= 1) return snippets;
    const preferred = active.get(themeId);
    const keep = enabled.find((snippet) => snippet.file === preferred) ?? enabled[0];
    const turnedOff = new Set<string>();
    for (const other of enabled) {
      if (other.file === keep.file) continue;
      try {
        const snippet = await readSnippet(themeId, other.file);
        await writeEnabledState(themeId, snippet.file, snippet.name, snippet.css, false, snippet.element);
        turnedOff.add(other.file);
        log(
          `[theme] turned custom CSS "${snippet.name}" off for ${themeId} (${snippet.file}); only one snippet can be active`,
        );
      } catch (err) {
        log(`[theme] could not normalise custom CSS "${other.file}" for ${themeId}: ${errorMessage(err)}`);
      }
    }
    if (turnedOff.size === 0) return snippets;
    return snippets.map((snippet) =>
      turnedOff.has(snippet.file) ? { ...snippet, enabled: false } : snippet,
    );
  }

  async function listSummaries(themeId: string): Promise<ThemeCssSnippetSummary[]> {
    return enforceSingleEnabled(themeId, await readSummaries(themeId));
  }

  function activeFrom(themeId: string, snippets: ThemeCssSnippetSummary[]): string | null {
    const enabled = snippets.find((snippet) => snippet.enabled);
    if (enabled) return enabled.file;
    const current = active.get(themeId);
    if (current && snippets.some((snippet) => snippet.file === current)) return current;
    return snippets[0]?.file ?? null;
  }

  /**
   * A file renamed in Explorer keeps its metadata name. When a caller still
   * holds the old file name, find the uniquely matching renamed snippet so a
   * save, rename or delete continues to work without a theme reload.
   */
  async function resolveMovedFile(themeId: string, file: string): Promise<string> {
    if (await exists(snippetPath(file))) return file;
    const oldMeta = known.get(file);
    if (!oldMeta || oldMeta.themeId !== themeId) return file;
    const snippets = await listSummaries(themeId);
    const wanted = oldMeta.name.trim().toLowerCase();
    const matches = snippets.filter((snippet) => snippet.name.trim().toLowerCase() === wanted);
    if (matches.length !== 1) return file;
    const moved = matches[0];
    known.delete(file);
    remember(moved.file, moved.name, themeId, moved.enabled, moved.element);
    if (active.get(themeId) === file) active.set(themeId, moved.file);
    log(`[theme] custom CSS file "${file}" was moved outside Sidetone to "${moved.file}"`);
    return moved.file;
  }

  async function uniqueTargetFile(name: string, currentFile?: string): Promise<string> {
    const stem = themeCssFileStem(name);
    let suffix = 1;
    for (;;) {
      const suffixText = suffix === 1 ? '' : `-${suffix}`;
      const room = 100 - suffixText.length;
      const candidate = `${stem.slice(0, room)}${suffixText}.${THEME_CSS_EXTENSION}`;
      if (currentFile && candidate.toLowerCase() === currentFile.toLowerCase()) return currentFile;
      if (!(await exists(path.join(dir, candidate)))) return candidate;
      suffix += 1;
    }
  }

  function validateRequestObject(request: unknown): Record<string, unknown> {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new ThemeCssError('INVALID_FILE', 'The custom CSS request is not valid. Nothing was changed.');
    }
    return request as Record<string, unknown>;
  }

  function list(themeIdRaw: unknown): Promise<ThemeCssList> {
    return enqueue(async () => {
      const themeId = cleanThemeId(themeIdRaw);
      const snippets = await listSummaries(themeId);
      return { themeId, snippets, activeFile: activeFrom(themeId, snippets) };
    });
  }

  function load(themeIdRaw: unknown, fileRaw: unknown): Promise<ThemeCssSnippet> {
    return enqueue(async () => {
      const themeId = cleanThemeId(themeIdRaw);
      const file = cleanFile(fileRaw);
      const snippet = await readSnippet(themeId, file);
      active.set(themeId, file);
      log(
        `[theme] loaded custom CSS "${snippet.name}" for ${themeId} (${file})${snippet.enabled ? '' : ' [off]'}`,
      );
      return {
        file: snippet.file,
        name: snippet.name,
        themeId,
        enabled: snippet.enabled,
        css: snippet.css,
        ...(snippet.element !== undefined ? { element: snippet.element } : {}),
      };
    });
  }

  function activeCssByTheme(): Promise<Record<string, string>> {
    return enqueue(async () => {
      const byTheme = await readAllSummaries();
      const result: Record<string, string> = {};
      for (const [themeId, raw] of byTheme) {
        const snippets = await enforceSingleEnabled(themeId, raw);
        const enabled = snippets.find((snippet) => snippet.enabled);
        if (!enabled) continue;
        try {
          const snippet = await readSnippet(themeId, enabled.file);
          if (snippet.enabled && snippet.css !== '') result[themeId] = snippet.css;
        } catch (err) {
          log(`[theme] could not read active custom CSS "${enabled.file}" for ${themeId}: ${errorMessage(err)}`);
        }
      }
      return result;
    });
  }

  function activeCss(themeIdRaw: unknown): Promise<string | null> {
    return enqueue(async () => {
      const themeId = cleanThemeId(themeIdRaw);
      const snippets = await listSummaries(themeId);
      const enabled = snippets.find((snippet) => snippet.enabled);
      if (!enabled) return null;
      try {
        const snippet = await readSnippet(themeId, enabled.file);
        return snippet.enabled && snippet.css !== '' ? snippet.css : null;
      } catch (err) {
        log(`[theme] could not read active custom CSS "${enabled.file}" for ${themeId}: ${errorMessage(err)}`);
        return null;
      }
    });
  }

  function snapshotAll(): Promise<ThemeCssSnippetRecord[]> {
    return enqueue(async () => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw new ThemeCssError('THEME_CSS_IO', `Could not read the themes folder: ${errorMessage(err)}`);
      }
      const records: ThemeCssSnippetRecord[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !isSnippetFileName(entry.name)) continue;
        let parsed: ReturnType<typeof parseThemeCssFile> = null;
        try {
          const filePath = path.join(dir, entry.name);
          const text = await readFirstChunk(filePath, (await fsp.stat(filePath)).size);
          parsed = parseThemeCssFile(text);
        } catch {
          parsed = null;
        }
        if (!parsed) continue;
        try {
          const snippet = await readSnippet(parsed.themeId, entry.name);
          records.push({
            file: snippet.file,
            name: snippet.name,
            themeId: snippet.themeId,
            enabled: snippet.enabled,
            css: snippet.css,
            ...(snippet.element !== undefined ? { element: snippet.element } : {}),
          });
        } catch (err) {
          log(`[theme] skipped custom CSS "${entry.name}" in profile snapshot: ${errorMessage(err)}`);
        }
      }
      const sorted = records.sort(
        (a, b) =>
          a.themeId.localeCompare(b.themeId) ||
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) ||
          a.file.localeCompare(b.file),
      );
      // A profile or backup carries at most one enabled snippet per theme.
      const activeThemes = new Set<string>();
      const normalized: ThemeCssSnippetRecord[] = [];
      for (const record of sorted) {
        if (!record.enabled) {
          normalized.push(record);
          continue;
        }
        if (!activeThemes.has(record.themeId)) {
          activeThemes.add(record.themeId);
          normalized.push(record);
          continue;
        }
        try {
          await writeEnabledState(
            record.themeId,
            record.file,
            record.name,
            record.css,
            false,
            record.element,
          );
          log(
            `[theme] turned custom CSS "${record.name}" off for ${record.themeId} (${record.file}); only one snippet can be active`,
          );
          normalized.push({ ...record, enabled: false });
        } catch (err) {
          log(
            `[theme] could not normalise custom CSS "${record.file}" for ${record.themeId}: ${errorMessage(err)}`,
          );
          // Keep the snapshot equal to disk when the rewrite fails.
          normalized.push(record);
        }
      }
      return normalized;
    });
  }

  function save(requestRaw: unknown): Promise<ThemeCssSnippet> {
    return enqueue(async () => {
      const request = validateRequestObject(requestRaw);
      const themeId = cleanThemeId(request.themeId);
      let requestedFile =
        request.file === undefined || request.file === null || request.file === ''
          ? null
          : cleanFile(request.file);

      if (requestedFile) {
        // Editing an existing snippet keeps its stored display name, even when
        // the file name was changed outside Sidetone.
        let element: ThemeElementId | undefined;
        let existing: Awaited<ReturnType<typeof readMeta>>;
        let cssInput: string;
        if (request.element !== undefined) {
          // Validate supplied CSS first, so a bad snippet still reports its CSS
          // error even when the file is missing. The renderer always sends the
          // target (null for colour tokens).
          element = normalizeThemeElement(request.element);
          cssInput = normalizeThemeCssText(validateSnippetCss(request.css, element));
          requestedFile = await resolveMovedFile(themeId, requestedFile);
          existing = await readMeta(themeId, requestedFile);
        } else {
          // Older callers omit element: keep the original CSS-first error order,
          // then re-check against the stored element target when there is one.
          let originalCssError: unknown = null;
          try {
            validateThemeCss(request.css);
          } catch (err) {
            originalCssError = err;
          }
          requestedFile = await resolveMovedFile(themeId, requestedFile);
          try {
            existing = await readMeta(themeId, requestedFile);
          } catch (err) {
            throw originalCssError ?? err;
          }
          element = existing.element;
          if (element === undefined) {
            if (originalCssError) throw originalCssError;
            cssInput = normalizeThemeCssText(validateThemeCss(request.css));
          } else {
            cssInput = normalizeThemeCssText(validateSnippetCss(request.css, element));
          }
        }
        // Editing keeps the on/off state; Save must never silently turn a snippet on.
        const data = Buffer.from(
          serializeThemeCssFile(existing.name, themeId, cssInput, existing.enabled, element),
          'utf8',
        );
        if (data.byteLength > maxBytes + MAX_STORED_OVERHEAD) {
          throw new ThemeCssError(
            'CSS_TOO_LARGE',
            `Custom CSS is too large (${Buffer.byteLength(cssInput, 'utf8')} bytes). The maximum is ${maxBytesLabel(maxBytes)} per snippet. The existing snippet was left unchanged.`,
          );
        }
        const target = snippetPath(requestedFile);
        await assertTotalBudget(await statSize(target), data.byteLength);
        // Editing an on snippet keeps it the only active snippet of this theme.
        let disabled: TurnedOffSnippet[] = [];
        if (existing.enabled) {
          disabled = await disableOtherSnippets(themeId, requestedFile);
        }
        try {
          await fsp.mkdir(dir, { recursive: true });
          await stageAndReplace(target, data);
        } catch (err) {
          if (disabled.length) await restoreEnabledSnippets(themeId, disabled);
          throw new ThemeCssError(
            'THEME_CSS_IO',
            `Could not save custom CSS snippet "${existing.name}": ${errorMessage(err)}. The existing snippet was left unchanged.`,
          );
        }
        remember(requestedFile, existing.name, themeId, existing.enabled, element);
        if (existing.enabled) active.set(themeId, requestedFile);
        log(`[theme] saved custom CSS "${existing.name}" for ${themeId} (${requestedFile})`);
        return {
          file: requestedFile,
          name: existing.name,
          themeId,
          enabled: existing.enabled,
          css: cssInput,
          ...(element !== undefined ? { element } : {}),
        };
      }

      const name = validateSnippetName(request.name);
      if (request.enabled !== undefined && typeof request.enabled !== 'boolean') {
        throw new ThemeCssError('INVALID_ENABLED', 'Choose whether the custom CSS snippet is on or off.');
      }
      const element = normalizeThemeElement(request.element);
      const enabled = request.enabled !== false;
      const cssInput = normalizeThemeCssText(validateSnippetCss(request.css, element));
      const existingSnippets = await listSummaries(themeId);
      if (existingSnippets.some((snippet) => snippet.name.trim().toLowerCase() === name.toLowerCase())) {
        throw new ThemeCssError(
          'DUPLICATE_NAME',
          `A custom CSS snippet named "${name}" already exists for this theme. Choose another name. Nothing was changed.`,
        );
      }
      if (existingSnippets.length >= maxSnippets) {
        throw new ThemeCssError(
          'SNIPPET_LIMIT',
          `Custom CSS snippet limit reached: a theme can have at most ${maxSnippets} snippets. Nothing was changed.`,
        );
      }
      let file: string;
      try {
        await fsp.mkdir(dir, { recursive: true });
        file = await uniqueTargetFile(name);
      } catch (err) {
        throw new ThemeCssError('THEME_CSS_IO', `Could not prepare the themes folder: ${errorMessage(err)}. Nothing was changed.`);
      }
      const data = Buffer.from(serializeThemeCssFile(name, themeId, cssInput, enabled, element), 'utf8');
      if (data.byteLength > maxBytes + MAX_STORED_OVERHEAD) {
        throw new ThemeCssError(
          'CSS_TOO_LARGE',
          `Custom CSS is too large (${Buffer.byteLength(cssInput, 'utf8')} bytes). The maximum is ${maxBytesLabel(maxBytes)} per snippet. Nothing was changed.`,
        );
      }
      await assertTotalBudget(0, data.byteLength);
      // A new on snippet becomes the only active snippet of this theme.
      let disabled: TurnedOffSnippet[] = [];
      if (enabled) {
        disabled = await disableOtherSnippets(themeId, file);
      }
      try {
        await stageAndReplace(snippetPath(file), data);
      } catch (err) {
        if (disabled.length) await restoreEnabledSnippets(themeId, disabled);
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not save custom CSS snippet "${name}": ${errorMessage(err)}. Nothing was changed.`,
        );
      }
      remember(file, name, themeId, enabled, element);
      if (enabled) active.set(themeId, file);
      log(`[theme] saved custom CSS "${name}" for ${themeId} (${file})`);
      return {
        file,
        name,
        themeId,
        enabled,
        css: cssInput,
        ...(element !== undefined ? { element } : {}),
      };
    });
  }

  function rename(requestRaw: unknown): Promise<ThemeCssSnippet> {
    return enqueue(async () => {
      const request = validateRequestObject(requestRaw);
      const themeId = cleanThemeId(request.themeId);
      let oldFile = cleanFile(request.file);
      const nextName = validateSnippetName(request.name);
      oldFile = await resolveMovedFile(themeId, oldFile);
      const existing = await readSnippet(themeId, oldFile);
      const snippets = await listSummaries(themeId);
      const wanted = nextName.toLowerCase();
      if (
        snippets.some(
          (snippet) => snippet.file !== oldFile && snippet.name.trim().toLowerCase() === wanted,
        )
      ) {
        throw new ThemeCssError(
          'DUPLICATE_NAME',
          `A custom CSS snippet named "${nextName}" already exists for this theme. Choose another name. Nothing was changed.`,
        );
      }
      let targetFile: string;
      try {
        await fsp.mkdir(dir, { recursive: true });
        targetFile = await uniqueTargetFile(nextName, oldFile);
      } catch (err) {
        throw new ThemeCssError('THEME_CSS_IO', `Could not prepare the themes folder: ${errorMessage(err)}. The existing snippet was left unchanged.`);
      }
      const data = Buffer.from(
        serializeThemeCssFile(nextName, themeId, existing.css, existing.enabled, existing.element),
        'utf8',
      );
      if (data.byteLength > maxBytes + MAX_STORED_OVERHEAD) {
        throw new ThemeCssError(
          'CSS_TOO_LARGE',
          `Custom CSS is too large (${Buffer.byteLength(existing.css, 'utf8')} bytes). The maximum is ${maxBytesLabel(maxBytes)} per snippet. The existing snippet was left unchanged.`,
        );
      }
      if (targetFile.toLowerCase() === oldFile.toLowerCase()) {
        // Same slug: only the metadata name changes; keep the actual file name.
        await assertTotalBudget(await statSize(snippetPath(oldFile)), data.byteLength);
        try {
          await stageAndReplace(snippetPath(oldFile), data);
        } catch (err) {
          throw new ThemeCssError(
            'THEME_CSS_IO',
            `Could not rename custom CSS snippet "${existing.name}": ${errorMessage(err)}. The existing snippet was left unchanged.`,
          );
        }
        remember(oldFile, nextName, themeId, existing.enabled, existing.element);
        if (active.get(themeId) === oldFile) active.set(themeId, oldFile);
        log(`[theme] renamed custom CSS "${existing.name}" to "${nextName}" for ${themeId} (${oldFile})`);
        return {
          file: oldFile,
          name: nextName,
          themeId,
          enabled: existing.enabled,
          css: existing.css,
          ...(existing.element !== undefined ? { element: existing.element } : {}),
        };
      }
      if (await exists(snippetPath(targetFile))) {
        throw new ThemeCssError(
          'DUPLICATE_NAME',
          `A custom CSS file named "${targetFile}" already exists. Choose another name. Nothing was changed.`,
        );
      }
      await assertTotalBudget(await statSize(snippetPath(oldFile)), data.byteLength);
      try {
        await stageAndReplace(snippetPath(targetFile), data);
      } catch (err) {
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not rename custom CSS snippet "${existing.name}": ${errorMessage(err)}. The existing snippet was left unchanged.`,
        );
      }
      try {
        await fsp.rm(snippetPath(oldFile), { force: false });
      } catch (err) {
        await fsp.rm(snippetPath(targetFile), { force: true }).catch(() => undefined);
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not rename custom CSS snippet "${existing.name}": ${errorMessage(err)}. The existing snippet was left unchanged.`,
        );
      }
      known.delete(oldFile);
      remember(targetFile, nextName, themeId, existing.enabled, existing.element);
      if (active.get(themeId) === oldFile) active.set(themeId, targetFile);
      log(`[theme] renamed custom CSS "${existing.name}" to "${nextName}" for ${themeId} (${oldFile} -> ${targetFile})`);
      return {
        file: targetFile,
        name: nextName,
        themeId,
        enabled: existing.enabled,
        css: existing.css,
        ...(existing.element !== undefined ? { element: existing.element } : {}),
      };
    });
  }

  function setEnabled(requestRaw: unknown): Promise<ThemeCssSnippet> {
    return enqueue(async () => {
      const request = validateRequestObject(requestRaw) as Partial<ThemeCssEnabledRequest>;
      const themeId = cleanThemeId(request.themeId);
      let file = cleanFile(request.file);
      if (typeof request.enabled !== 'boolean') {
        throw new ThemeCssError('INVALID_ENABLED', 'Choose whether the custom CSS snippet is on or off.');
      }
      const enabled = request.enabled;
      file = await resolveMovedFile(themeId, file);
      const existing = await readSnippet(themeId, file);
      // Check the combined budget before any side effect, including turning
      // the previously active snippet off.
      const currentBytes = await statSize(snippetPath(file));
      const nextBytes = Buffer.byteLength(
        serializeThemeCssFile(existing.name, themeId, existing.css, enabled, existing.element),
        'utf8',
      );
      await assertTotalBudget(currentBytes, nextBytes);
      // Turning a snippet on turns the currently active snippet of this theme
      // off first, so at most one snippet is on. Both keep their CSS text.
      let disabled: TurnedOffSnippet[] = [];
      if (enabled) {
        disabled = await disableOtherSnippets(themeId, file);
      }
      try {
        await writeEnabledState(themeId, file, existing.name, existing.css, enabled, existing.element);
      } catch (err) {
        if (disabled.length) await restoreEnabledSnippets(themeId, disabled);
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not turn custom CSS snippet "${existing.name}" ${enabled ? 'on' : 'off'}: ${errorMessage(err)}. The existing snippet was left unchanged.`,
        );
      }
      if (enabled) active.set(themeId, file);
      log(
        `[theme] turned custom CSS "${existing.name}" ${enabled ? 'on' : 'off'} for ${themeId} (${file})`,
      );
      return {
        file,
        name: existing.name,
        themeId,
        enabled,
        css: existing.css,
        ...(existing.element !== undefined ? { element: existing.element } : {}),
      };
    });
  }

  function remove(requestRaw: unknown): Promise<ThemeCssDeleteResult> {
    return enqueue(async () => {
      const request = validateRequestObject(requestRaw);
      const themeId = cleanThemeId(request.themeId);
      let file = cleanFile(request.file);
      file = await resolveMovedFile(themeId, file);
      const target = snippetPath(file);
      const meta = await readMeta(themeId, file);
      try {
        await fsp.rm(target, { force: false });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          known.delete(file);
          throw new ThemeCssError('SNIPPET_NOT_FOUND', 'This custom CSS snippet no longer exists.');
        }
        throw new ThemeCssError(
          'THEME_CSS_IO',
          `Could not delete custom CSS snippet "${meta.name}": ${errorMessage(err)}`,
        );
      }
      known.delete(file);
      if (active.get(themeId) === file) active.delete(themeId);
      const remaining = await listSummaries(themeId);
      const activeFile = activeFrom(themeId, remaining);
      if (activeFile) active.set(themeId, activeFile);
      log(`[theme] deleted custom CSS "${meta.name}" for ${themeId} (${file})`);
      return { deletedFile: file, activeFile };
    });
  }

  function deleteForTheme(themeIdRaw: string): Promise<number> {
    return enqueue(async () => {
      let themeId: string;
      try {
        themeId = cleanThemeId(themeIdRaw);
      } catch {
        return 0;
      }
      const snippets = await listSummaries(themeId).catch((err) => {
        log(`[theme] could not list custom CSS for ${themeId}: ${errorMessage(err)}`);
        return [] as ThemeCssSnippetSummary[];
      });
      let removed = 0;
      for (const snippet of snippets) {
        try {
          await fsp.rm(snippetPath(snippet.file), { force: false });
          known.delete(snippet.file);
          removed += 1;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            known.delete(snippet.file);
            continue;
          }
          log(`[theme] could not remove custom CSS "${snippet.file}" for ${themeId}: ${errorMessage(err)}`);
        }
      }
      active.delete(themeId);
      if (removed > 0) log(`[theme] removed ${removed} custom CSS snippet${removed === 1 ? '' : 's'} for ${themeId}`);
      return removed;
    });
  }

  return { list, load, save, rename, setEnabled, remove, deleteForTheme, activeCss, activeCssByTheme, snapshotAll };
}
