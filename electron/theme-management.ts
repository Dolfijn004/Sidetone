/**
 * Core logic for importing, exporting and deleting custom themes.
 *
 * This layer is independent of the Settings → Appearance UI so a dedicated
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
  ThemeFormatError,
  isUserThemeId,
  serializeThemeDocument,
  validateThemeDocument,
  type ThemeDocumentRecord,
} from '../src/shared/theme-format.js';
import {
  DEFAULT_THEME_ID,
  resolveThemeId,
  type ThemeDeleteResult,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeSummary,
} from '../src/shared/themes.js';
import { activeThemePayload, listThemeSummaries } from './theme-selection.js';
import { ThemeServiceError, type ActionQueue, type ThemeService } from './theme-service.js';

export type ThemeManagementErrorCode =
  | 'SERVICE_UNAVAILABLE'
  | 'INVALID_THEME_ID'
  | 'BUILT_IN_PROTECTED'
  | 'THEME_NOT_FOUND'
  | 'DUPLICATE_THEME'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_VERSION'
  | 'INVALID_THEME_FILE'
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
};

export type ThemeManager = {
  listThemes(): ThemeSummary[];
  importTheme(filePath: unknown): Promise<ThemeImportResult>;
  exportTheme(id: unknown, targetPath: unknown): Promise<ThemeExportResult>;
  deleteTheme(id: unknown): Promise<ThemeDeleteResult>;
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

/** Validate the optional themes list in a profile without failing the profile. */
export function parseProfileThemes(raw: unknown): ParsedProfileThemes {
  if (raw === undefined) return { present: false, themes: [], skipped: [] };
  if (!Array.isArray(raw)) {
    return {
      present: true,
      themes: [],
      skipped: [{ id: '', name: 'themes', reason: 'de themalijst is geen lijst' }],
    };
  }
  const themes: ThemeDocumentRecord[] = [];
  const skipped: ProfileThemeIssue[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const id = entry && typeof entry === 'object' ? (entry as { id?: unknown }).id : undefined;
    const label = typeof id === 'string' && id ? id : '';
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      skipped.push({ id: '', name: label, reason: 'geen thema-object' });
      continue;
    }
    const record = entry as { id?: unknown; document?: unknown };
    if (!isUserThemeId(record.id)) {
      skipped.push({ id: label, name: label, reason: 'ongeldige thema-id' });
      continue;
    }
    if (seen.has(record.id)) {
      skipped.push({ id: record.id, name: record.id, reason: 'dubbele thema-id' });
      continue;
    }
    try {
      const document = validateThemeDocument(record.document);
      seen.add(record.id);
      themes.push({ id: record.id, document });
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

function limitBytesLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Number.isInteger(bytes / (1024 * 1024)) ? bytes / (1024 * 1024) : (bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

/** Warn in the profile preview when restoring its themes would hit a limit. */
export function profileThemeLimitWarning(entries: ThemeDocumentRecord[]): string | null {
  const refused = 'Bij terugzetten wordt het profiel geweigerd en blijft je huidige bibliotheek ongewijzigd.';
  if (entries.length > MAX_THEMES) {
    return `Dit profiel bevat te veel eigen thema's: maximaal ${MAX_THEMES} eigen thema's kunnen worden teruggezet. ${refused}`;
  }
  let total = 0;
  for (const entry of entries) {
    const bytes = Buffer.byteLength(serializeThemeDocument(entry.document), 'utf8');
    if (bytes > MAX_THEME_FILE_BYTES) {
      return `Het thema "${entry.document.name}" in dit profiel is te groot: maximaal ${limitBytesLabel(
        MAX_THEME_FILE_BYTES,
      )} per themabestand. ${refused}`;
    }
    total += bytes;
    if (total > MAX_TOTAL_THEME_BYTES) {
      return `De thema's in dit profiel zijn samen te groot: maximaal ${limitBytesLabel(
        MAX_TOTAL_THEME_BYTES,
      )} inclusief back-ups. ${refused}`;
    }
  }
  return null;
}

/** Snapshot stored themes for a profile or automatic backup. */
export async function snapshotThemesForProfile(service: ThemeService | null): Promise<ThemeDocumentRecord[]> {
  if (!service) return [];
  return service.snapshotThemes();
}

/** Replace all custom themes with the profile set, with Dutch limit messages. */
export async function restoreProfileThemes(
  service: ThemeService | null,
  entries: ThemeDocumentRecord[],
): Promise<ProfileThemeRestore> {
  if (!service) {
    throw new ThemeManagementError(
      'SERVICE_UNAVAILABLE',
      'Themabeheer is nu niet beschikbaar. Er is niets gewijzigd.',
    );
  }
  try {
    const result = await service.replaceThemes(entries);
    return { count: result.count, commit: result.swap.commit, rollback: result.swap.rollback };
  } catch (err) {
    if (err instanceof ThemeServiceError) {
      switch (err.code) {
        case 'SERVICE_STOPPED':
          throw new ThemeManagementError(
            'SERVICE_UNAVAILABLE',
            'Themabeheer is nu niet beschikbaar. Er is niets gewijzigd.',
          );
        case 'TOO_MANY_THEMES':
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `Het profiel bevat te veel eigen thema's: maximaal ${MAX_THEMES} eigen thema's kunnen worden teruggezet. Er is niets gewijzigd.`,
          );
        case 'TOTAL_TOO_LARGE':
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `De thema's in dit profiel zijn samen te groot: maximaal ${limitBytesLabel(MAX_TOTAL_THEME_BYTES)} inclusief back-ups. Er is niets gewijzigd.`,
          );
        case 'THEME_TOO_LARGE': {
          const name = err.details?.themeName ?? 'een thema';
          throw new ThemeManagementError(
            'THEME_LIMIT',
            `Het thema "${name}" in dit profiel is te groot. Maximaal ${limitBytesLabel(MAX_THEME_FILE_BYTES)} per themabestand. Er is niets gewijzigd.`,
          );
        }
        default:
          break;
      }
    }
    throw new ThemeManagementError(
      'THEME_IO',
      "De thema's uit dit profiel konden niet worden teruggezet. Er is niets gewijzigd.",
    );
  }
}

const importMessages: Record<string, string> = {
  FILE_TOO_LARGE: `Het themabestand is te groot. Maximaal ${limitBytesLabel(MAX_THEME_FILE_BYTES)} per bestand.`,
  INVALID_JSON: 'Het themabestand is geen geldige JSON.',
  UNSUPPORTED_VERSION:
    'Deze themaversie wordt niet ondersteund. Gebruik een versie 1 .sbtheme-bestand.',
  UNKNOWN_FIELD: 'Het themabestand bevat een onbekend veld.',
  UNKNOWN_TOKEN: 'Het themabestand bevat een onbekend token of een lettertype-token.',
  MISSING_TOKEN: 'Het themabestand mist verplichte kleur-tokens.',
  INVALID_COLOR: 'Het themabestand bevat een ongeldige kleur.',
};

const genericInvalidFile = 'Het gekozen bestand is geen geldig .sbtheme-bestand (versie 1).';

function translateImportError(err: unknown): ThemeManagementError {
  if (err instanceof ThemeManagementError) return err;
  if (err instanceof ThemeServiceError) {
    switch (err.code) {
      case 'SERVICE_STOPPED':
        return new ThemeManagementError('SERVICE_UNAVAILABLE', 'Themabeheer is nu niet beschikbaar.');
      case 'DUPLICATE_THEME': {
        const name = err.details?.existingName ?? 'dit thema';
        return new ThemeManagementError(
          'DUPLICATE_THEME',
          `Dit thema is een duplicaat: er bestaat al een thema met de naam "${name}". Er is niets geïmporteerd en het bestaande thema is niet overschreven.`,
        );
      }
      case 'TOO_MANY_THEMES':
        return new ThemeManagementError(
          'THEME_IO',
          `De themalimiet is bereikt: je kunt maximaal ${MAX_THEMES} eigen thema's bewaren.`,
        );
      case 'TOTAL_TOO_LARGE':
        return new ThemeManagementError(
          'THEME_IO',
          `De thema-opslag is vol: eigen thema's mogen samen maximaal ${limitBytesLabel(MAX_TOTAL_THEME_BYTES)} gebruiken, inclusief back-ups.`,
        );
      case 'THEME_IO':
        return new ThemeManagementError(
          'THEME_IO',
          'Het themabestand kon niet worden gelezen. Kies een bestaand .sbtheme-bestand.',
        );
      default:
        return new ThemeManagementError('INVALID_THEME_FILE', genericInvalidFile);
    }
  }
  if (err instanceof ThemeFormatError) {
    return new ThemeManagementError(
      err.code === 'FILE_TOO_LARGE'
        ? 'FILE_TOO_LARGE'
        : err.code === 'UNSUPPORTED_VERSION'
          ? 'UNSUPPORTED_VERSION'
          : 'INVALID_THEME_FILE',
      importMessages[err.code] ?? genericInvalidFile,
    );
  }
  return new ThemeManagementError('INVALID_THEME_FILE', 'Het importeren van het thema is mislukt.');
}

function translateExportError(err: unknown): ThemeManagementError {
  if (err instanceof ThemeManagementError) return err;
  if (err instanceof ThemeServiceError) {
    switch (err.code) {
      case 'SERVICE_STOPPED':
        return new ThemeManagementError('SERVICE_UNAVAILABLE', 'Themabeheer is nu niet beschikbaar.');
      case 'THEME_NOT_FOUND':
        return new ThemeManagementError('THEME_NOT_FOUND', 'Dit thema bestaat niet meer.');
      case 'INVALID_THEME_ID':
        return new ThemeManagementError('INVALID_THEME_ID', 'Dit is geen geldig thema.');
      default:
        return new ThemeManagementError(
          'THEME_IO',
          'Het themabestand kon niet worden opgeslagen. Kies een andere locatie.',
        );
    }
  }
  return new ThemeManagementError(
    'THEME_IO',
    'Het themabestand kon niet worden opgeslagen. Kies een andere locatie.',
  );
}

/** Create the theme management layer for one service and library. */
export function createThemeManager(deps: ThemeManagerDeps): ThemeManager {
  const run: ActionQueue = deps.enqueue ?? (async (task) => task());

  function requireService(): ThemeService {
    if (!deps.service) {
      throw new ThemeManagementError('SERVICE_UNAVAILABLE', 'Themabeheer is nu niet beschikbaar.');
    }
    return deps.service;
  }

  function listThemes(): ThemeSummary[] {
    return listThemeSummaries(deps.service);
  }

  function importTheme(filePath: unknown): Promise<ThemeImportResult> {
    return run(async () => {
      if (typeof filePath !== 'string' || !filePath.trim()) {
        throw new ThemeManagementError(
          'INVALID_THEME_FILE',
          'Kies een .sbtheme-bestand om te importeren.',
        );
      }
      const service = requireService();
      try {
        const stored = await service.importTheme(filePath, { rejectDuplicate: true });
        return {
          id: stored.id,
          name: stored.name,
          description: stored.description,
          base: stored.base,
        };
      } catch (err) {
        throw translateImportError(err);
      }
    });
  }

  function exportTheme(id: unknown, targetPath: unknown): Promise<ThemeExportResult> {
    return run(async () => {
      if (typeof id !== 'string' || !id) {
        throw new ThemeManagementError('INVALID_THEME_ID', 'Dit is geen geldig thema.');
      }
      if (typeof targetPath !== 'string' || !targetPath.trim()) {
        throw new ThemeManagementError(
          'THEME_IO',
          'Kies waar je het themabestand wilt opslaan.',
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
          "Ingebouwde thema's kunnen niet worden verwijderd.",
        );
      }
      if (!isUserThemeId(id)) {
        throw new ThemeManagementError(
          'INVALID_THEME_ID',
          'Dit is geen eigen thema en kan niet worden verwijderd.',
        );
      }
      const service = requireService();
      const existing = service.getTheme(id);
      if (!existing || existing.source !== 'user') {
        throw new ThemeManagementError('THEME_NOT_FOUND', 'Dit thema bestaat niet meer.');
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
            'Het thema kon niet worden verwijderd: de themakeuze kon niet worden bewaard.',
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
        throw new ThemeManagementError('THEME_IO', 'Het thema kon niet worden verwijderd.');
      }
      if (!removed) {
        if (fellBack) {
          library.settings.themeId = previousThemeId;
          await deps.persist(false).catch(() => undefined);
        }
        throw new ThemeManagementError('THEME_NOT_FOUND', 'Dit thema bestaat niet meer.');
      }
      if (fellBack) deps.setWindowTheme(DEFAULT_THEME_ID);
      const activeId = library.settings.themeId;
      const active = activeThemePayload(service, activeId, deps.log);
      deps.log(`[theme] removed custom theme "${existing.name}" (${id})`);
      return { deletedId: id, deletedName: existing.name, fellBack, activeId, active };
    });
  }

  return { listThemes, importTheme, exportTheme, deleteTheme };
}
