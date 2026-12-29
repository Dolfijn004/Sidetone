/**
 * Core logic for importing, exporting and deleting custom themes.
 *
 * This layer is independent of the Themes panel UI so a dedicated
 * themes panel can move the controls later without changing the rules.
 * The service queue serialises file writes; the optional shared queue keeps
 * selection, accent edits and management actions in one order.
 */
import type { Library } from '../src/shared/helpers.js';
import {
  MAX_THEME_FILE_BYTES,
  MAX_THEMES,
  MAX_TOTAL_THEME_BYTES,
  THEME_EXTENSION,
  THEME_FORMAT,
  THEME_VERSION,
  THEME_VERSION_V2,
  ThemeFormatError,
  freeThemeCopyName,
  serializeThemeDocument,
  validateThemeDocument,
  type ThemeDocument,
  type ThemeDocumentRecord,
} from '../src/shared/theme-format.js';
import { isUserThemeId } from '../src/shared/theme-id.js';
import {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_CSS_SNIPPETS,
  isSnippetFileName,
  isThemeElementId,
  keepOneEnabledPerTheme,
  normalizeThemeCssText,
  serializeThemeCssFile,
  validateSnippetCss,
  validateSnippetName,
  validateThemeCss,
  type ThemeCssSnippetRecord,
  type ThemeElementId,
} from '../src/shared/theme-css.js';
import {
  COLOR_TOKENS,
  CORE_COLOR_TOKENS,
  DEFAULT_THEME_ID,
  THEMES,
  getTheme,
  resolveThemeId,
  themePayloadFor,
  type ThemeDeleteResult,
  type ThemeDuplicateResult,
  type ThemeEditorInfo,
  type ThemeEditorSaveResult,
  type ThemeExportResult,
  type ThemeImportResolution,
  type ThemeImportResult,
  type ThemeSummary,
} from '../src/shared/themes.js';
import { accentCopyName } from '../src/shared/theme-accent.js';
import { editorValueHex } from '../src/shared/theme-editor.js';
import { activeThemePayload, listThemeSummaries, resolveThemeInfo } from './theme-selection.js';
import {
  ThemeServiceError,
  limitBytesLabel,
  type ActionQueue,
  type ThemeImportInspection,
  type ThemeService,
  type UserTheme,
} from './theme-service.js';

export type ThemeManagementErrorCode =
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_THEME_ID'
  | 'BUILT_IN_PROTECTED'
  | 'THEME_NOT_FOUND'
  | 'DUPLICATE_THEME'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_THEME_FILE'
  | 'INVALID_THEME'
  | 'THEME_IO'
  | 'THEME_LIMIT'
  | 'PERSIST_FAILED';

export class ThemeManagementError extends Error {
  readonly code: ThemeManagementErrorCode;

  constructor(code: ThemeManagementErrorCode, message: string) {
    super(message);
    this.name = 'ThemeManagementError';
    this.code = code;
  }
}

export type ThemeManagerDeps = {
  service: ThemeService | null;
  getLibrary(): Library;
  persist(register?: boolean): Promise<string[]>;
  setWindowTheme(themeId: string): void;
  log(message: string): void;
  /** Shared queue with theme selection and accent edits, when available. */
  enqueue?: ActionQueue;
  /** Remove loose .css snippets that belong to a deleted custom theme. */
  deleteThemeCss?: (themeId: string) => Promise<unknown>;
};

export type ThemeManager = {
  listThemes(): ThemeSummary[];
  /** Read and validate a file without writing; reports a name/id clash for the choice dialog. */
  inspectThemeImport(filePath: unknown): Promise<ThemeImportInspection>;
  importTheme(
    filePath: unknown,
    options?: { resolution?: ThemeImportResolution } | ThemeImportResolution,
  ): Promise<ThemeImportResult>;
  exportTheme(id: unknown, targetPath: unknown): Promise<ThemeExportResult>;
  deleteTheme(id: unknown): Promise<ThemeDeleteResult>;
  duplicateTheme(id: unknown, name?: unknown): Promise<ThemeDuplicateResult>;
  getThemeEditor(id: unknown): ThemeEditorInfo;
  saveThemeEditor(requested: unknown): Promise<ThemeEditorSaveResult>;
};

/** One invalid theme entry in a profile or backup, skipped on restore. */
export type ProfileThemeIssue = {
  id: string;
  name: string;
  reason: string;
};

export type ParsedProfileThemes = {
  /** False for a profile made before themes travelled with profiles. */
  present: boolean;
  themes: ThemeDocumentRecord[];
  skipped: ProfileThemeIssue[];
};

export type ProfileThemeRestore = {
  count: number;
  commit(): Promise<void>;
  rollback(): Promise<void>;
};

export type ParsedProfileSnippets = {
  /** False for a profile made before custom CSS snippets travelled with profiles. */
  present: boolean;
  snippets: ThemeCssSnippetRecord[];
  skipped: ProfileThemeIssue[];
};

/** Validate the optional custom CSS snippet list in a profile or backup. */
export function parseProfileSnippets(raw: unknown): ParsedProfileSnippets {
  if (raw === undefined) return { present: false, snippets: [], skipped: [] };
  if (!Array.isArray(raw)) {
    return {
      present: true,
      snippets: [],
      skipped: [{ id: '', name: 'snippets', reason: 'the snippets list is not an array' }],
    };
  }
  const snippets: ThemeCssSnippetRecord[] = [];
  const skipped: ProfileThemeIssue[] = [];
  const seenFiles = new Set<string>();
  const seenNames = new Set<string>();
  const perTheme = new Map<string, number>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      skipped.push({ id: '', name: 'snippet', reason: 'not a snippet object' });
      continue;
    }
    const record = entry as Record<string, unknown>;
    const file = typeof record.file === 'string' ? record.file.trim() : '';
    const label = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : file || 'snippet';
    if (!isSnippetFileName(file)) {
      skipped.push({ id: file, name: label, reason: 'invalid snippet file name' });
      continue;
    }
    const themeId = typeof record.themeId === 'string' ? record.themeId.trim() : '';
    if (!themeId || (resolveThemeId(themeId) === null && !isUserThemeId(themeId))) {
      skipped.push({ id: file, name: label, reason: 'invalid theme id' });
      continue;
    }
    const fileKey = file.toLowerCase();
    if (seenFiles.has(fileKey)) {
      skipped.push({ id: file, name: label, reason: 'duplicate snippet file name' });
      continue;
    }
    let name: string;
    try {
      name = validateSnippetName(record.name);
    } catch (err) {
      skipped.push({ id: file, name: label, reason: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const nameKey = `${themeId}\u0000${name.toLowerCase()}`;
    if (seenNames.has(nameKey)) {
      skipped.push({ id: file, name, reason: 'duplicate snippet name for this theme' });
      continue;
    }
    if (record.enabled !== undefined && typeof record.enabled !== 'boolean') {
      skipped.push({ id: file, name, reason: 'snippet on/off state is not valid' });
      continue;
    }
    if (typeof record.css !== 'string') {
      skipped.push({ id: file, name, reason: 'snippet CSS is not text' });
      continue;
    }
    let element: ThemeElementId | undefined;
    if (record.element !== undefined) {
      if (!isThemeElementId(record.element)) {
        skipped.push({ id: file, name, reason: 'snippet targets an unknown UI element' });
        continue;
      }
      element = record.element;
    }
    let css: string;
    try {
      validateSnippetCss(record.css, element);
      css = normalizeThemeCssText(record.css);
    } catch (err) {
      skipped.push({ id: file, name, reason: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (Buffer.byteLength(css, 'utf8') > MAX_THEME_CSS_BYTES) {
      skipped.push({ id: file, name, reason: 'snippet CSS is too large' });
      continue;
    }
    const count = perTheme.get(themeId) ?? 0;
    if (count >= MAX_THEME_CSS_SNIPPETS) {
      skipped.push({ id: file, name, reason: 'too many snippets for this theme' });
      continue;
    }
    seenFiles.add(fileKey);
    seenNames.add(nameKey);
    perTheme.set(themeId, count + 1);
    snippets.push({
      file,
      name,
      themeId,
      enabled: record.enabled !== false,
      css,
      ...(element !== undefined ? { element } : {}),
    });
  }
  // Older profiles or edits can mark several snippets of one theme as on.
  // Keep the first enabled snippet per theme and turn the others off.
  return { present: true, snippets: keepOneEnabledPerTheme(snippets), skipped };
}

/** Validate the optional themes list in a profile without failing the profile. */
export function parseProfileThemes(raw: unknown): ParsedProfileThemes {
  if (raw === undefined) return { present: false, themes: [], skipped: [] };
  if (!Array.isArray(raw)) {
    return {
      present: true,
      themes: [],
      skipped: [{ id: '', name: 'themes', reason: 'the themes list is not an array' }],
    };
  }
  const themes: ThemeDocumentRecord[] = [];
  const skipped: ProfileThemeIssue[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined;
    const label = typeof id === 'string' && id ? id : '';
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      skipped.push({ id: '', name: label, reason: 'not a theme object' });
      continue;
    }
    const record = entry as { id?: unknown; document?: unknown; css?: unknown };
    if (!isUserThemeId(record.id)) {
      skipped.push({ id: label, name: label, reason: 'invalid theme id' });
      continue;
    }
    if (seen.has(record.id)) {
      skipped.push({ id: record.id, name: record.id, reason: 'duplicate theme id' });
      continue;
    }
    try {
      const document = validateThemeDocument(record.document);
      let css: string | undefined;
      if (record.css !== undefined) {
        if (document.version !== THEME_VERSION_V2) {
          throw new ThemeFormatError(
            'INVALID_FIELD',
            'Theme CSS is only valid for version 2 themes in a profile.',
          );
        }
        if (typeof record.css !== 'string') {
          throw new ThemeFormatError('INVALID_CSS', 'Theme CSS must be a string.');
        }
        validateThemeCss(record.css);
        const normalized = normalizeThemeCssText(record.css);
        if (normalized !== '') css = normalized;
      }
      seen.add(record.id);
      themes.push({ id: record.id, document, ...(css !== undefined ? { css } : {}) });
    } catch (err) {
      skipped.push({
        id: record.id,
        name: (record.document as { name?: unknown } | undefined)?.name
          ? String((record.document as { name?: unknown }).name)
          : record.id,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { present: true, themes, skipped };
}

/** Warn in the profile preview when restoring its themes would hit a limit. */
export function profileThemeLimitWarning(
  entries: ThemeDocumentRecord[],
  snippets: ThemeCssSnippetRecord[] = [],
): string | null {
  const refused = 'Restoring this profile is refused and your current library stays unchanged.';
  if (entries.length > MAX_THEMES) {
    return `This profile contains too many custom themes: at most ${MAX_THEMES} custom themes can be restored. ${refused}`;
  }
  let total = 0;
  for (const entry of entries) {
    const bytes = Buffer.byteLength(serializeThemeDocument(entry.document), 'utf8');
    if (bytes > MAX_THEME_FILE_BYTES) {
      return `The theme "${entry.document.name}" in this profile is too large: at most ${limitBytesLabel(
        MAX_THEME_FILE_BYTES,
      )} per theme file. ${refused}`;
    }
    const cssBytes = typeof entry.css === 'string' ? Buffer.byteLength(entry.css, 'utf8') : 0;
    if (cssBytes > MAX_THEME_CSS_BYTES) {
      return `The theme CSS for "${entry.document.name}" in this profile is too large: at most ${limitBytesLabel(
        MAX_THEME_CSS_BYTES,
      )} per theme CSS file. ${refused}`;
    }
    total += bytes + cssBytes;
    if (total > MAX_TOTAL_THEME_BYTES) {
      return `The themes in this profile are too large together: at most ${limitBytesLabel(
        MAX_TOTAL_THEME_BYTES,
      )} including backups and CSS snippets. ${refused}`;
    }
  }
  for (const snippet of snippets) {
    const snippetBytes = Buffer.byteLength(
      serializeThemeCssFile(snippet.name, snippet.themeId, snippet.css, snippet.enabled, snippet.element),
      'utf8',
    );
    if (Buffer.byteLength(snippet.css, 'utf8') > MAX_THEME_CSS_BYTES) {
      return `The custom CSS snippet "${snippet.name}" in this profile is too large: at most ${limitBytesLabel(
        MAX_THEME_CSS_BYTES,
      )} per snippet. ${refused}`;
    }
    total += snippetBytes;
    if (total > MAX_TOTAL_THEME_BYTES) {
      return `The themes in this profile are too large together: at most ${limitBytesLabel(
        MAX_TOTAL_THEME_BYTES,
      )} including backups and CSS snippets. ${refused}`;
    }
  }
  return null;
}

/** Snapshot stored themes for a profile or automatic backup. */
export async function snapshotThemesForProfile(service: ThemeService | null): Promise<ThemeDocumentRecord[]> {
  if (!service) return [];
  return service.snapshotThemes();
}

/** Snapshot stored custom CSS snippets, including off snippets, for profiles and backups. */
export async function snapshotSnippetsForProfile(
  store: { snapshotAll(): Promise<ThemeCssSnippetRecord[]> } | null | undefined,
): Promise<ThemeCssSnippetRecord[]> {
  if (!store) return [];
  return store.snapshotAll();
}

/** Replace all custom themes with the profile set, with English limit messages. */
export async function restoreProfileThemes(
  service: ThemeService | null,
  entries: ThemeDocumentRecord[],
  snippets?: ThemeCssSnippetRecord[],
): Promise<ProfileThemeRestore> {
  if (!service) {
    throw new ThemeManagementError(
      'SERVICE_UNAVAILABLE',
      'Theme management is not available right now. Nothing was changed.',
    );
  }
  try {
    const result = await service.replaceThemes(entries, snippets);
    return { count: result.count, commit: result.swap.commit, rollback: result.swap.rollback };
  } catch (err) {
    if (err instanceof ThemeServiceError) {
      switch (err.code) {
        case 'SERVICE_STOPPED':
          throw new ThemeManagementError(
            'SERVICE_UNAVAILABLE',
            'Theme management is not available right now. Nothing was changed.',
          );
        case 'TOO_MANY_THEMES':
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `This profile contains too many custom themes: at most ${MAX_THEMES} custom themes can be restored. Nothing was changed.`,
          );
        case 'TOTAL_TOO_LARGE':
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `The themes in this profile are too large together: at most ${limitBytesLabel(MAX_TOTAL_THEME_BYTES)} including backups and CSS snippets. Nothing was changed.`,
          );
        case 'THEME_TOO_LARGE': {
          const name = err.details?.themeName ?? 'a theme';
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `The theme "${name}" in this profile is too large. At most ${limitBytesLabel(MAX_THEME_FILE_BYTES)} per theme file. Nothing was changed.`,
          );
        }
        default:
          break;
      }
    }
    if (err instanceof ThemeFormatError) {
      if (err.code === 'INVALID_CSS') {
        throw new ThemeManagementError(
          'THEME_IO',
          `The theme CSS in this profile is not valid: ${err.message} Nothing was changed.`,
        );
      }
      throw new ThemeManagementError('THEME_IO', `${err.message} Nothing was changed.`);
    }
    throw new ThemeManagementError(
      'THEME_IO',
      'The themes in this profile could not be restored. Nothing was changed.',
    );
  }
}

const importMessages: Record<string, string> = {
  FILE_TOO_LARGE: `The theme file is too large. At most ${limitBytesLabel(MAX_THEME_FILE_BYTES)} per theme.json or version 1 file, ${limitBytesLabel(MAX_THEME_CSS_BYTES)} for theme CSS, ${limitBytesLabel(MAX_THEME_CSS_BYTES)} per CSS snippet and ${MAX_THEME_CSS_SNIPPETS} snippets per theme; a complete .sbtheme file also cannot exceed the size allowed for one theme with all its snippets.`,
  INVALID_JSON: 'The theme file is not valid JSON.',
  UNSUPPORTED_VERSION:
    'This theme version is not supported. Use a version 1 .sbtheme file, a version 2 .sbtheme file, or a version 2 theme folder with theme.json.',
  UNKNOWN_FIELD: 'The theme file contains an unknown field.',
  UNKNOWN_TOKEN: 'The theme file contains an unknown token or a font token.',
  MISSING_TOKEN: 'The theme file is missing required colour tokens.',
  INVALID_COLOR: 'The theme file contains an invalid colour.',
};

const genericInvalidFile = 'The chosen file is not a valid .sbtheme file (version 1 or 2) or version 2 theme folder.';

function translateImportError(err: unknown): ThemeManagementError {
  if (err instanceof ThemeManagementError) return err;
  if (err instanceof ThemeServiceError) {
    switch (err.code) {
      case 'SERVICE_STOPPED':
        return new ThemeManagementError('SERVICE_UNAVAILABLE', 'Theme management is not available right now.');
      case 'DUPLICATE_THEME': {
        const name = err.details?.existingName ?? 'this theme';
        return new ThemeManagementError(
          'DUPLICATE_THEME',
          `This theme clashes with a theme named "${name}". Nothing was imported and the existing theme was not overwritten.`,
        );
      }
      case 'TOO_MANY_THEMES':
        return new ThemeManagementError(
          'THEME_IO',
          `Theme limit reached: you can keep at most ${MAX_THEMES} custom themes.`,
        );
      case 'TOTAL_TOO_LARGE':
        return new ThemeManagementError(
          'THEME_IO',
          `Theme storage is full: custom themes can use at most ${limitBytesLabel(MAX_TOTAL_THEME_BYTES)} together, including backups and CSS snippets.`,
        );
      case 'INVALID_SNIPPET':
        return new ThemeManagementError(
          'INVALID_THEME_FILE',
          `${err.message} Nothing was imported and the existing theme was left unchanged.`,
        );
      case 'THEME_IO':
        if (/could not read/i.test(err.message)) {
          return new ThemeManagementError(
            'THEME_IO',
            'The theme file could not be read. Choose an existing .sbtheme file or theme folder.',
          );
        }
        return new ThemeManagementError(
          'THEME_IO',
          `${err.message} The existing theme was left unchanged.`,
        );
      default:
        return new ThemeManagementError('INVALID_THEME_FILE', genericInvalidFile);
    }
  }
  if (err instanceof ThemeFormatError) {
    if (err.code === 'INVALID_CSS') {
      return new ThemeManagementError('INVALID_THEME_FILE', `The theme CSS is not valid: ${err.message}`);
    }
    if (err.code === 'INVALID_SNIPPET') {
      return new ThemeManagementError(
        'INVALID_THEME_FILE',
        `A CSS snippet in the theme file is not valid: ${err.message}`,
      );
    }
    if (err.code === 'TOO_MANY_SNIPPETS') {
      return new ThemeManagementError(
        'INVALID_THEME_FILE',
        `The theme file contains too many CSS snippets: at most ${MAX_THEME_CSS_SNIPPETS} snippets are allowed per theme.`,
      );
    }
    if (err.code === 'INVALID_FIELD') {
      return new ThemeManagementError('INVALID_THEME_FILE', `The theme file is not valid: ${err.message}`);
    }
    return new ThemeManagementError(
      err.code === 'FILE_TOO_LARGE'
        ? 'FILE_TOO_LARGE'
        : err.code === 'UNSUPPORTED_VERSION'
          ? 'UNSUPPORTED_VERSION'
          : 'INVALID_THEME_FILE',
      importMessages[err.code] ?? genericInvalidFile,
    );
  }
  return new ThemeManagementError('INVALID_THEME_FILE', 'Importing the theme failed.');
}

function translateExportError(err: unknown): ThemeManagementError {
  if (err instanceof ThemeManagementError) return err;
  if (err instanceof ThemeServiceError) {
    switch (err.code) {
      case 'SERVICE_STOPPED':
        return new ThemeManagementError('SERVICE_UNAVAILABLE', 'Theme management is not available right now.');
      case 'THEME_NOT_FOUND':
        return new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
      case 'INVALID_THEME_ID':
        return new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
      default:
        return new ThemeManagementError(
          'THEME_IO',
          'The theme file could not be saved. Choose another location.',
        );
    }
  }
  return new ThemeManagementError(
    'THEME_IO',
    'The theme file could not be saved. Choose another location.',
  );
}

const COLOR_TOKEN_SET = new Set<string>(COLOR_TOKENS);

function colorValuesFor(
  tokens: Record<string, string>,
  baseTokens: Record<string, string>,
  keys: readonly string[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const token of keys) {
    const fallback = editorValueHex(baseTokens[token] ?? '', '#000000');
    values[token] = editorValueHex(tokens[token] ?? fallback, fallback);
  }
  return values;
}

function allColorValues(tokens: Record<string, string>, baseTokens: Record<string, string>): Record<string, string> {
  return colorValuesFor(tokens, baseTokens, COLOR_TOKENS);
}

function storedThemeDocument(theme: UserTheme): ThemeDocument {
  return validateThemeDocument({
    format: THEME_FORMAT,
    version: theme.formatVersion === 2 ? THEME_VERSION_V2 : THEME_VERSION,
    name: theme.name,
    ...(theme.description ? { description: theme.description } : {}),
    base: theme.base,
    ...(theme.accentFrom ? { accentFrom: { ...theme.accentFrom } } : {}),
    tokens: { ...theme.overrides },
  });
}

function translateEditorError(err: unknown): ThemeManagementError {
  if (err instanceof ThemeManagementError) return err;
  if (err instanceof ThemeServiceError) {
    switch (err.code) {
      case 'SERVICE_STOPPED':
        return new ThemeManagementError(
          'SERVICE_UNAVAILABLE',
          'Theme management is not available right now. Nothing was changed.',
        );
      case 'TOO_MANY_THEMES':
        return new ThemeManagementError(
          'THEME_LIMIT',
          `Theme limit reached: you can keep at most ${MAX_THEMES} custom themes. Nothing was changed.`,
        );
      case 'TOTAL_TOO_LARGE':
        return new ThemeManagementError(
          'THEME_LIMIT',
          `Theme storage is full: custom themes can use at most ${limitBytesLabel(MAX_TOTAL_THEME_BYTES)} together, including backups and CSS snippets. Nothing was changed.`,
        );
      default:
        return new ThemeManagementError(
          'THEME_IO',
          'The theme could not be saved. Nothing was changed.',
        );
    }
  }
  if (err instanceof ThemeFormatError) {
    if (err.code === 'FILE_TOO_LARGE') {
      return new ThemeManagementError(
        'FILE_TOO_LARGE',
        `The theme file is too large. At most ${limitBytesLabel(MAX_THEME_FILE_BYTES)} per file. Nothing was changed.`,
      );
    }
    return new ThemeManagementError('INVALID_THEME', err.message);
  }
  return new ThemeManagementError('THEME_IO', 'The theme could not be saved. Nothing was changed.');
}

/** Create the theme management layer for one service and library. */
export function createThemeManager(deps: ThemeManagerDeps): ThemeManager {
  const run: ActionQueue = deps.enqueue ?? (async (task) => task());

  function requireService(): ThemeService {
    if (!deps.service) {
      throw new ThemeManagementError('SERVICE_UNAVAILABLE', 'Theme management is not available right now.');
    }
    return deps.service;
  }

  function listThemes(): ThemeSummary[] {
    return listThemeSummaries(deps.service);
  }

  function inspectThemeImport(filePath: unknown): Promise<ThemeImportInspection> {
    return run(async () => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new ThemeManagementError(
          'INVALID_THEME_FILE',
          'Choose a .sbtheme file or theme folder to import.',
        );
      }
      const service = requireService();
      try {
        return await service.inspectImport(filePath);
      } catch (err) {
        throw translateImportError(err);
      }
    });
  }

  function importTheme(
    filePath: unknown,
    options?: { resolution?: ThemeImportResolution } | ThemeImportResolution,
  ): Promise<ThemeImportResult> {
    return run(async () => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new ThemeManagementError(
          'INVALID_THEME_FILE',
          'Choose a .sbtheme file or theme folder to import.',
        );
      }
      const resolution = typeof options === 'string' ? options : options?.resolution;
      if (resolution !== undefined && resolution !== 'replace' && resolution !== 'copy') {
        throw new ThemeManagementError('INVALID_THEME_FILE', 'Choose Replace existing theme or Add as a copy.');
      }
      const service = requireService();
      try {
        const outcome = await service.importThemeOutcome(
          filePath,
          resolution === undefined ? { rejectDuplicate: true } : { resolution },
        );
        const stored = outcome.theme;
        if (outcome.action === 'replaced' && deps.getLibrary().settings.themeId === stored.id) {
          deps.setWindowTheme(stored.id);
        }
        return {
          id: stored.id,
          name: stored.name,
          description: stored.description,
          base: stored.base,
          snippetCount: outcome.snippetCount,
          resolution: outcome.action,
        };
      } catch (err) {
        throw translateImportError(err);
      }
    });
  }

  function exportTheme(id: unknown, targetPath: unknown): Promise<ThemeExportResult> {
    return run(async () => {
      if (typeof id !== 'string' || !id) {
        throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
      }
      if (typeof targetPath !== 'string' || !targetPath.trim()) {
        throw new ThemeManagementError(
          'THEME_IO',
          'Choose where to save the theme file.',
        );
      }
      const service = requireService();
      let target = targetPath.trim();
      if (!target.toLowerCase().endsWith(`.${THEME_EXTENSION}`)) {
        target = `${target}.${THEME_EXTENSION}`;
      }
      try {
        return await service.exportTheme(id, target);
      } catch (err) {
        throw translateExportError(err);
      }
    });
  }

  function deleteTheme(id: unknown): Promise<ThemeDeleteResult> {
    return run(async () => {
      if (resolveThemeId(id) !== null) {
        throw new ThemeManagementError(
          'BUILT_IN_PROTECTED',
          'Built-in themes cannot be deleted.',
        );
      }
      if (!isUserThemeId(id)) {
        throw new ThemeManagementError(
          'INVALID_THEME_ID',
          'This is not a custom theme and cannot be deleted.',
        );
      }
      const service = requireService();
      const existing = service.getTheme(id);
      if (!existing || existing.source !== 'user') {
        throw new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
      }
      const library = deps.getLibrary();
      const previousThemeId = library.settings.themeId;
      const fellBack = previousThemeId === id;
      if (fellBack) {
        library.settings.themeId = DEFAULT_THEME_ID;
        try {
          await deps.persist(false);
        } catch {
          library.settings.themeId = previousThemeId;
          throw new ThemeManagementError(
            'PERSIST_FAILED',
            'The theme could not be deleted: the theme selection could not be saved.',
          );
        }
      }
      let removed = false;
      try {
        removed = await service.deleteTheme(id);
      } catch {
        if (fellBack) {
          library.settings.themeId = previousThemeId;
          await deps.persist(false).catch(() => undefined);
        }
        throw new ThemeManagementError('THEME_IO', 'The theme could not be deleted.');
      }
      if (!removed) {
        if (fellBack) {
          library.settings.themeId = previousThemeId;
          await deps.persist(false).catch(() => undefined);
        }
        throw new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
      }
      if (fellBack) deps.setWindowTheme(DEFAULT_THEME_ID);
      if (deps.deleteThemeCss) {
        try {
          await deps.deleteThemeCss(id);
        } catch (err) {
          deps.log(`[theme] could not remove custom CSS snippets for ${id}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const activeId = library.settings.themeId;
      const active = activeThemePayload(service, activeId, deps.log);
      deps.log(`[theme] removed custom theme "${existing.name}" (${id})`);
      return { deletedId: id, deletedName: existing.name, fellBack, activeId, active };
    });
  }

  function duplicateTheme(id: unknown, nameInput?: unknown): Promise<ThemeDuplicateResult> {
    return run(async () => {
      if (typeof id !== 'string' || !id) {
        throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
      }
      const service = requireService();
      const source = resolveThemeInfo(service, id);
      if (!source) {
        throw new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
      }
      const existingNames = service.listThemes().map((theme) => theme.name);
      let name: string;
      if (nameInput !== undefined && nameInput !== null && nameInput !== '') {
        if (typeof nameInput !== 'string' || !nameInput.trim()) {
          throw new ThemeManagementError('INVALID_THEME', 'Enter a theme name.');
        }
        name = freeThemeCopyName(nameInput, existingNames);
      } else {
        name = freeThemeCopyName(source.name, existingNames, { suffix: ' copy' });
      }
      const builtInId = resolveThemeId(id);
      let tokens: Record<string, string>;
      let accentFrom: { themeId: string; accent: string } | undefined;
      let version: 1 | 2 = THEME_VERSION;
      let cssOptions: { css: string } | undefined;
      if (builtInId) {
        const builtIn = THEMES.find((theme) => theme.id === builtInId)!;
        // A copy keeps every colour of the built-in, including deck and
        // semantic tokens, so it matches the selected theme exactly.
        tokens = allColorValues(builtIn.tokens, getTheme(builtIn.base).tokens);
      } else {
        const user = source as UserTheme;
        tokens = { ...user.overrides };
        if (user.accentFrom) accentFrom = { ...user.accentFrom };
        if (user.formatVersion === 2) {
          version = THEME_VERSION_V2;
          if (user.themeCss !== undefined) cssOptions = { css: user.themeCss };
        }
      }
      let doc: ThemeDocument;
      try {
        doc = validateThemeDocument({
          format: THEME_FORMAT,
          version,
          name,
          description: `Copy of ${source.name}.`,
          base: source.base,
          ...(accentFrom ? { accentFrom } : {}),
          tokens,
        });
      } catch (err) {
        throw translateEditorError(err);
      }
      const copyId = await service.uniqueThemeId(name);
      let stored: UserTheme;
      try {
        stored = await service.saveTheme(copyId, doc, cssOptions);
      } catch (err) {
        throw translateEditorError(err);
      }
      const library = deps.getLibrary();
      const previousThemeId = library.settings.themeId;
      if (previousThemeId !== stored.id) {
        library.settings.themeId = stored.id;
        try {
          await deps.persist(false);
        } catch {
          library.settings.themeId = previousThemeId;
          const rolledBack = await service.deleteTheme(stored.id).catch(() => false);
          throw new ThemeManagementError(
            'PERSIST_FAILED',
            rolledBack
              ? 'The theme could not be created: the theme selection could not be saved. Nothing was changed.'
              : 'The theme could not be created: the theme selection could not be saved, and the new custom theme could not be removed. Check the theme list.',
          );
        }
      }
      deps.setWindowTheme(stored.id);
      deps.log(`[theme] duplicated "${source.name}" as "${stored.name}" (${stored.id})`);
      return {
        id: stored.id,
        name: stored.name,
        description: stored.description,
        base: stored.base,
        active: themePayloadFor(stored),
      };
    });
  }

  function getThemeEditor(id: unknown): ThemeEditorInfo {
    if (typeof id !== 'string' || !id) {
      throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
    }
    const service = requireService();
    const builtInId = resolveThemeId(id);
    if (builtInId) {
      const builtIn = THEMES.find((theme) => theme.id === builtInId)!;
      const baseTheme = getTheme(builtIn.base);
      const baseValues = allColorValues(baseTheme.tokens, baseTheme.tokens);
      return {
        themeId: builtIn.id,
        source: 'built-in',
        name: builtIn.name,
        description: builtIn.description,
        base: builtIn.base,
        baseName: baseTheme.name,
        copyName: accentCopyName(
          builtIn.name,
          service.listThemes().map((theme) => theme.name),
        ),
        values: allColorValues(builtIn.tokens, baseTheme.tokens),
        baseValues,
        overrides: {},
      };
    }
    if (!isUserThemeId(id)) {
      throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
    }
    const found = service.getTheme(id);
    if (!found || found.source !== 'user') {
      throw new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
    }
    const existing = found as UserTheme;
    const baseTheme = getTheme(existing.base);
    const baseValues = allColorValues(baseTheme.tokens, baseTheme.tokens);
    return {
      themeId: existing.id,
      source: 'user',
      name: existing.name,
      description: existing.description,
      base: existing.base,
      baseName: baseTheme.name,
      copyName: existing.name,
      values: allColorValues(existing.tokens, baseTheme.tokens),
      baseValues,
      overrides: { ...existing.overrides },
      ...(existing.themeCss ? { themeCss: existing.themeCss } : {}),
    };
  }

  function saveThemeEditor(requested: unknown): Promise<ThemeEditorSaveResult> {
    return run(async () => {
      if (!requested || typeof requested !== 'object' || Array.isArray(requested)) {
        throw new ThemeManagementError('INVALID_THEME', 'The theme edits are not valid.');
      }
      const input = requested as {
        themeId?: unknown;
        name?: unknown;
        description?: unknown;
        tokens?: unknown;
        changedTokens?: unknown;
      };
      if (typeof input.themeId !== 'string' || !input.themeId) {
        throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
      }
      if (!input.tokens || typeof input.tokens !== 'object' || Array.isArray(input.tokens)) {
        throw new ThemeManagementError('INVALID_THEME', 'The theme colours are missing.');
      }
      const tokens = input.tokens as Record<string, unknown>;
      for (const key of Object.keys(tokens)) {
        if (!COLOR_TOKEN_SET.has(key)) {
          throw new ThemeManagementError(
            'INVALID_THEME',
            `The theme editor can change only Sidetone colour tokens; "${key}" cannot be edited here.`,
          );
        }
      }
      const missing = CORE_COLOR_TOKENS.filter((token) => !Object.prototype.hasOwnProperty.call(tokens, token));
      if (missing.length) {
        throw new ThemeManagementError(
          'INVALID_THEME',
          `The theme editor needs all 16 core colours; missing: ${missing.join(', ')}.`,
        );
      }
      let changedTokens: Set<string>;
      if (input.changedTokens === undefined) {
        changedTokens = new Set<string>(CORE_COLOR_TOKENS);
      } else {
        if (!Array.isArray(input.changedTokens)) {
          throw new ThemeManagementError('INVALID_THEME', 'The list of changed colours is not valid.');
        }
        changedTokens = new Set<string>();
        for (const entry of input.changedTokens) {
          if (typeof entry !== 'string' || !COLOR_TOKEN_SET.has(entry)) {
            throw new ThemeManagementError(
              'INVALID_THEME',
              `The theme editor can change only Sidetone colour tokens; "${String(entry)}" cannot be edited here.`,
            );
          }
          changedTokens.add(entry);
        }
      }

      const service = requireService();
      const library = deps.getLibrary();
      const previousThemeId = library.settings.themeId;
      const builtInId = resolveThemeId(input.themeId);
      let stored: UserTheme | null = null;
      let previousDoc: ThemeDocument | null = null;
      let created = false;
      let sourceName = '';

      try {
        if (builtInId) {
          const builtIn = THEMES.find((theme) => theme.id === builtInId)!;
          const baseTokens = getTheme(builtIn.base).tokens;
          const rawBuiltInTokens: Record<string, string> = {};
          for (const token of COLOR_TOKENS) {
            rawBuiltInTokens[token] = builtIn.tokens[token] ?? baseTokens[token] ?? '#000000';
          }
          const name = accentCopyName(
            builtIn.name,
            service.listThemes().map((theme) => theme.name),
          );
          // Validate every submitted colour, but keep the built-in raw values
          // (including translucent colours) for tokens the editor did not touch.
          validateThemeDocument({
            format: THEME_FORMAT,
            version: THEME_VERSION,
            name,
            description: `Custom theme based on ${builtIn.name}.`,
            base: builtIn.base,
            tokens: { ...rawBuiltInTokens, ...tokens },
          });
          const copyTokens: Record<string, string> = { ...rawBuiltInTokens };
          for (const token of changedTokens) {
            if (token in tokens) copyTokens[token] = tokens[token] as string;
          }
          const doc = validateThemeDocument({
            format: THEME_FORMAT,
            version: THEME_VERSION,
            name,
            description: `Custom theme based on ${builtIn.name}.`,
            base: builtIn.base,
            tokens: copyTokens,
          });
          const copyId = await service.uniqueThemeId(name);
          stored = await service.saveTheme(copyId, doc);
          created = true;
          sourceName = builtIn.name;
        } else if (isUserThemeId(input.themeId)) {
          const found = service.getTheme(input.themeId);
          if (!found || found.source !== 'user') {
            throw new ThemeManagementError('THEME_NOT_FOUND', 'This theme no longer exists.');
          }
          const existing = found as UserTheme;
          const name = input.name === undefined ? existing.name : input.name;
          const description = input.description === undefined ? existing.description : input.description;
          const accentFrom = existing.accentFrom ? { accentFrom: { ...existing.accentFrom } } : {};
          // Validate all submitted values (including ones the user did not
          // touch), then store only the changed core tokens on top of the raw
          // existing overrides so untouched translucent colours survive.
          validateThemeDocument({
            format: THEME_FORMAT,
            version: THEME_VERSION,
            name,
            description,
            base: existing.base,
            ...accentFrom,
            tokens: { ...existing.overrides, ...tokens },
          });
          const nextOverrides: Record<string, string> = { ...existing.overrides };
          for (const token of changedTokens) {
            if (token in tokens) nextOverrides[token] = tokens[token] as string;
          }
          const doc = validateThemeDocument({
            format: THEME_FORMAT,
            version: THEME_VERSION,
            name,
            description,
            base: existing.base,
            ...accentFrom,
            tokens: nextOverrides,
          });
          previousDoc = storedThemeDocument(existing);
          stored = await service.saveTheme(existing.id, doc);
        } else {
          throw new ThemeManagementError('INVALID_THEME_ID', 'This is not a valid theme.');
        }
      } catch (err) {
        throw translateEditorError(err);
      }
      if (!stored) {
        throw new ThemeManagementError('THEME_IO', 'The theme could not be saved. Nothing was changed.');
      }
      const saved = stored;
      if (previousThemeId !== saved.id) {
        library.settings.themeId = saved.id;
        try {
          await deps.persist(false);
        } catch {
          library.settings.themeId = previousThemeId;
          let rolledBack = true;
          if (created) {
            rolledBack = await service.deleteTheme(saved.id).catch(() => false);
          } else if (previousDoc) {
            try {
              await service.saveTheme(saved.id, previousDoc);
            } catch {
              rolledBack = false;
            }
          }
          throw new ThemeManagementError(
            'PERSIST_FAILED',
            rolledBack
              ? 'The theme could not be saved: the theme selection could not be saved. Nothing was changed.'
              : created
                ? 'The theme could not be saved: the theme selection could not be saved, and the new custom theme could not be removed. Check the theme list.'
                : 'The theme could not be saved: the theme selection could not be saved, and the previous version of the theme could not be restored. Check the theme list.',
          );
        }
      }
      deps.setWindowTheme(saved.id);
      deps.log(
        created
          ? `[theme] created custom theme "${saved.name}" (${saved.id}) based on ${sourceName}`
          : `[theme] updated custom theme "${saved.name}" (${saved.id})`,
      );
      return {
        id: saved.id,
        name: saved.name,
        description: saved.description,
        created,
        active: themePayloadFor(saved),
      };
    });
  }

  return {
    listThemes,
    inspectThemeImport,
    importTheme,
    exportTheme,
    deleteTheme,
    duplicateTheme,
    getThemeEditor,
    saveThemeEditor,
  };
}
