/**
 * Core logic for importing, exporting and deleting custom themes.
 *
 * This layer is independent of the Settings → Appearance UI so a dedicated
 * themes panel can move the controls later without changing the rules.
 * The service queue serialises file writes; the optional shared queue keeps
 * selection, accent edits and management actions in one order.
 */
import type { Library } from '../src/shared/helpers.js';
import { THEME_EXTENSION, ThemeFormatError, isUserThemeId } from '../src/shared/theme-format.js';
import {
  DEFAULT_THEME_ID,
  type ThemeDeleteResult,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeSummary,
} from '../src/shared/themes.js';
import { activeThemePayload, listThemeSummaries } from './theme-selection.js';
import { ThemeServiceError, type ThemeService } from './theme-service.js';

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
  | 'PERSIST_FAILED';

export class ThemeManagementError extends Error {
  readonly code: ThemeManagementErrorCode;

  constructor(code: ThemeManagementErrorCode, message: string) {
    super(message);
    this.name = 'ThemeManagementError';
    this.code = code;
  }
}

type ActionQueue = <T>(task: () => Promise<T> | T) => Promise<T>;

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

const importMessages: Record<string, string> = {
  FILE_TOO_LARGE: 'Het themabestand is te groot. Maximaal 64 KB per bestand.',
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
          "De themalimiet is bereikt: je kunt maximaal 200 eigen thema's bewaren.",
        );
      case 'TOTAL_TOO_LARGE':
        return new ThemeManagementError(
          'THEME_IO',
          "De thema-opslag is vol: eigen thema's mogen samen maximaal 5 MB gebruiken, inclusief back-ups.",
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
      if (id === 'dark' || id === 'light') {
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
