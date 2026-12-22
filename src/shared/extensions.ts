/**
 * Extension contract, step 1. Extension authors and the app use these exact
 * names and shapes. Keep EXTENSIONS.md in sync with this file.
 */

export const EXTENSION_MANIFEST_FILE = 'sidetone-extension.json';
export const EXTENSION_INDEX_FILE = 'extensions/index.json';
export const EXTENSION_INDEX_SCHEMA_VERSION = 1;

export const EXTENSION_PERMISSIONS = ['obs', 'local-overlay', 'network'] as const;
export type ExtensionPermissionName = (typeof EXTENSION_PERMISSIONS)[number];
export const EXTENSION_PERMISSION_LABELS: Record<ExtensionPermissionName, string> = {
  obs: 'Connect to OBS',
  'local-overlay': 'Run a local overlay',
  network: 'Use the network',
};

export const EXTENSION_TRIGGERS = ['sound.play'] as const;
export type ExtensionTrigger = (typeof EXTENSION_TRIGGERS)[number];

export const SOUND_PLAY_SOURCES = ['deck', 'hotkey', 'ui', 'preview'] as const;
export type SoundPlaySource = (typeof SOUND_PLAY_SOURCES)[number];

export const EXTENSION_STATUSES = ['off', 'ready', 'needs_setup', 'error'] as const;
export type ExtensionStatus = (typeof EXTENSION_STATUSES)[number];

export const EXTENSION_STATUS_LABELS: Record<ExtensionStatus, string> = {
  off: 'Off',
  ready: 'Ready',
  needs_setup: 'Needs setup',
  error: 'Error',
};

export const EXTENSION_ERROR_CODES = [
  'OBS_NOT_CONNECTED',
  'OBS_AUTH_FAILED',
  'OVERLAY_PORT_IN_USE',
  'INVALID_CONFIG',
  'ASSET_MISSING',
  'INDEX_UNAVAILABLE',
  'EXTENSION_NOT_FOUND',
  'DOWNLOAD_FAILED',
  'HASH_MISMATCH',
  'INVALID_PACKAGE',
  'INSTALL_FAILED',
  'LOAD_FAILED',
  'SECRET_STORE_UNAVAILABLE',
] as const;
export type ExtensionErrorCode = (typeof EXTENSION_ERROR_CODES)[number];

export const EXTENSIONS_FILE_VERSION = 1;
export const EXTENSION_PACKAGE_MAX_BYTES = 64 * 1024 * 1024;
export const EXTENSION_MANIFEST_MAX_BYTES = 256 * 1024;
export const EXTENSION_ICON_MAX_BYTES = 2 * 1024 * 1024;
export const EXTENSION_SCHEMA_MAX_PROPERTIES = 100;
export const EXTENSION_SCHEMA_MAX_NODES = 1000;
export const EXTENSION_MAX_SECRETS = 10;
export const EXTENSION_SECRET_VALUE_MAX_CHARS = 4096;
export const EXTENSION_LOG_BUFFER_LINES = 50;
export const EXTENSION_PANEL_MAX_BYTES = 512 * 1024;
export const EXTENSION_PANEL_MESSAGE_MAX_BYTES = 64 * 1024;
export const EXTENSION_PANEL_SCHEME = 'sidetone-panel';
/** Exact reserved panel message types for host-handled requests and responses. */
export const EXTENSION_PANEL_RESPONSE_TYPE = 'sidetone.response';
export const EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE = 'sidetone.openChoiceForm';
export const EXTENSION_PANEL_HOST_REQUEST_TYPES = [
  'sidetone.getSoundLibrary',
  'sidetone.saveChoice',
  'sidetone.saveSettings',
  'sidetone.testChoice',
] as const;
export type ExtensionPanelHostRequestType = (typeof EXTENSION_PANEL_HOST_REQUEST_TYPES)[number];
export const EXTENSION_PANEL_LIBRARY_DEFAULT_LIMIT = 50;
export const EXTENSION_PANEL_LIBRARY_MAX_LIMIT = 100;
export const EXTENSION_PANEL_REQUEST_ID_MAX_CHARS = 80;

/** Fixed URL for an extension panel; the manifest chooses the file, not the URL. */
export function extensionPanelUrl(id: string): string {
  return `${EXTENSION_PANEL_SCHEME}://${id}/panel.html`;
}
/** The public index accepts only first-party owners until third-party sandboxing exists. */
export const EXTENSION_TRUSTED_OWNERS = ['Dolfijn004', 'GekkeTovie'] as const;

export type ExtensionPermission = {
  name: ExtensionPermissionName;
  reason: string;
};

export type ExtensionSecretDeclaration = {
  name: string;
  title: string;
  description?: string;
  /** Legacy settings key moved into this secret during an in-place update, when storage is available. */
  migrateFrom?: string;
};

/** The last signal delivery for an extension. Saved in extensions.json. */
export type ExtensionLastActivity = {
  /** ISO time when the signal arrived at the host. */
  at: string;
  ok: boolean;
  /** The error code when ok is false. */
  code?: ExtensionErrorCode;
  /** Short safe summary from onSignal, for example sent, 200. */
  detail?: string;
};

/** Metadata for one declared secret on the details page. Never holds the value. */
export type ExtensionSecretInfo = {
  name: string;
  title: string;
  description: string;
  configured: boolean;
  unreadable: boolean;
};

export type ExtensionManifest = {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Relative path to a PNG file in the extension. */
  icon: string;
  /** Relative path to the entry module in the extension, for example main.mjs. */
  entry: string;
  permissions: ExtensionPermission[];
  triggers: ExtensionTrigger[];
  /** "any" or a list of sound ids. */
  sounds: 'any' | string[];
  /** JSON Schema for the simple settings form. */
  settings: Record<string, unknown>;
  /** Optional JSON Schema for the settings of one sound. */
  soundSettings?: Record<string, unknown>;
  /** Optional secrets the user enters on the details page. */
  secrets?: ExtensionSecretDeclaration[];
  /** Optional relative path to a self-contained HTML panel shown in a sandboxed frame. */
  panel?: string;
};

export type ExtensionPanelMessage = {
  type: string;
  payload?: unknown;
};

/** Safe library sound metadata for a panel. Never contains files, paths or internal fields. */
export type ExtensionPanelSound = {
  id: string;
  name: string;
  tags: string[];
  emoji: string;
  color: string;
  duration: number;
};

export type ExtensionPanelLibraryPage = {
  sounds: ExtensionPanelSound[];
  /** Saved choices for the sounds in this page only. */
  choices: Record<string, Record<string, unknown>>;
  /** Number of library sounds allowed by the manifest sounds field. */
  total: number;
  offset: number;
  limit: number;
  /** Offset for the next request, or null when this page is the last one. */
  nextOffset: number | null;
};

export type ExtensionIndexEntry = {
  id: string;
  name: string;
  description: string;
  /** GitHub repository in owner/name form. */
  repo: string;
  releaseTag: string;
  /** Release zip asset file name. */
  asset: string;
  /** SHA-256 of the exact zip bytes, 64 lowercase hex characters. */
  sha256: string;
  /** Optional HTTPS URL of a PNG icon in the extension's own GitHub repository. */
  iconUrl?: string;
};

export type ExtensionIndex = {
  schemaVersion: typeof EXTENSION_INDEX_SCHEMA_VERSION;
  extensions: ExtensionIndexEntry[];
};

export type SoundPlaySignal = {
  type: 'sound.play';
  soundId: string;
  name: string;
  tags: string[];
  volume: number;
  source: SoundPlaySource;
  timestamp: number;
};

export type ExtensionError = {
  state: 'error';
  code: ExtensionErrorCode;
  message: string;
  recoverable: boolean;
};

export type ExtensionSource = {
  repo: string;
  releaseTag: string;
  asset: string;
  sha256: string;
};

export type InstalledExtension = {
  id: string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  installedAt: string;
  source: ExtensionSource;
  /** Last known machine status. */
  status: ExtensionStatus;
  /** The error when status is error. */
  error?: ExtensionError;
  /** Saved values for the extension settings form. Kept separate from library.json. */
  settings: Record<string, unknown>;
  /** Per-sound choices keyed by sound id. Mirrored from choicesByExtensionId. */
  choices: Record<string, unknown>;
  /** Last signal arrival and outcome, when a signal has reached this extension. */
  lastActivity?: ExtensionLastActivity;
};

export type ExtensionsFile = {
  version: typeof EXTENSIONS_FILE_VERSION;
  extensions: InstalledExtension[];
  /** Per-sound choices per extension id. Kept when an extension is removed. */
  choicesByExtensionId: Record<string, Record<string, unknown>>;
};

export type ExtensionIndexResult =
  | { ok: true; extensions: ExtensionIndexEntry[] }
  | { ok: false; extensions: []; error: ExtensionError };

export type ExtensionIconResult =
  | { ok: true; icon: string }
  | { ok: false; error: ExtensionError };

export type ExtensionActionResult =
  | { ok: true; extension: InstalledExtension }
  | { ok: false; extension?: InstalledExtension; error: ExtensionError };

export type ExtensionSecretActionResult =
  | { ok: true; extension: InstalledExtension; secret: ExtensionSecretInfo }
  | {
      ok: false;
      extension?: InstalledExtension;
      error: ExtensionError;
      /** True when the secret was stored or cleared before a later step failed. */
      secretChanged: boolean;
      secret?: ExtensionSecretInfo;
    };

export type ExtensionRemoveResult =
  | { ok: true; id: string }
  | { ok: false; extension?: InstalledExtension; error: ExtensionError };

export type ExtensionSignalResult =
  | { ok: true; delivered: number }
  | { ok: false; error: ExtensionError };

export type ExtensionTestSignalResult =
  | { ok: true; extension: InstalledExtension }
  | { ok: false; extension?: InstalledExtension; error: ExtensionError };

export type ExtensionLogResult =
  | { ok: true; lines: string[] }
  | { ok: false; error: ExtensionError };

export type ExtensionLogClearResult =
  | { ok: true }
  | { ok: false; error: ExtensionError };

export type ExtensionPanelResult = { ok: true } | { ok: false; error: ExtensionError };

export type ExtensionDetailsResult =
  | {
      ok: true;
      extension: InstalledExtension;
      manifest: ExtensionManifest;
      /** Metadata for declared secrets; never contains a secret value. */
      secrets: ExtensionSecretInfo[];
      /** Whether the OS key store can currently encrypt and decrypt secrets. */
      secureStorageAvailable: boolean;
      /** PNG data URL for the extension icon, when it can be read. */
      icon?: string;
    }
  | { ok: false; extension?: InstalledExtension; error: ExtensionError };

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export function extensionErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === 'string' && error.trim()) return error.trim();
  return 'Unknown error';
}

export function extensionError(code: ExtensionErrorCode, message: string, recoverable = true): ExtensionError {
  const clean = (typeof message === 'string' ? message.trim() : '').slice(0, 900);
  return { state: 'error', code, message: clean || 'Unknown error.', recoverable };
}

const EXTENSION_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXTENSION_SECRET_NAME_RE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const EXTENSION_SETTING_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$|clock\$)(?:\..*)?$/i;
const TRUSTED_OWNER_KEYS = new Set(EXTENSION_TRUSTED_OWNERS.map((owner) => owner.toLowerCase()));
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const REPO_PART_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const RELEASE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ZIP_ASSET_RE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.zip$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknown(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(record).sort()) {
    if (allowed.includes(key)) continue;
    errors.push(path ? `${path}.${key} is not allowed` : `${key} is not allowed`);
  }
}

function isBoundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

export function isSoundId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function isRelativeFile(value: unknown, extensions: readonly string[]): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 160) return false;
  if (value.includes('\\') || value.includes(':') || value.startsWith('/')) return false;
  const lower = value.toLowerCase();
  if (!extensions.some((extension) => lower.endsWith(extension))) return false;
  return value.split('/').every((part) =>
    part !== '.' &&
    part !== '..' &&
    !part.endsWith('.') &&
    /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part) &&
    !WINDOWS_RESERVED_NAME_RE.test(part),
  );
}

const JSON_SCHEMA_TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];

type SchemaBudget = { nodes: number; properties: number };

function isJsonSchemaNode(
  value: unknown,
  depth = 0,
  budget: SchemaBudget = { nodes: 0, properties: 0 },
): value is Record<string, unknown> {
  budget.nodes += 1;
  if (budget.nodes > EXTENSION_SCHEMA_MAX_NODES || depth > 20 || !isRecord(value)) return false;
  if ('type' in value) {
    const type = value.type;
    const single = typeof type === 'string' && JSON_SCHEMA_TYPES.includes(type);
    const multiple =
      Array.isArray(type) &&
      type.length > 0 &&
      type.every((entry) => typeof entry === 'string' && JSON_SCHEMA_TYPES.includes(entry));
    if (!single && !multiple) return false;
  }
  if ('properties' in value) {
    if (!isRecord(value.properties)) return false;
    const entries = Object.entries(value.properties);
    budget.properties += entries.length;
    if (budget.properties > EXTENSION_SCHEMA_MAX_PROPERTIES) return false;
    if (!entries.every(([, schema]) => isJsonSchemaNode(schema, depth + 1, budget))) return false;
  }
  if ('items' in value && !isJsonSchemaNode(value.items, depth + 1, budget)) return false;
  if ('required' in value) {
    if (!Array.isArray(value.required) || value.required.some((name) => !isBoundedText(name, 80))) {
      return false;
    }
  }
  if ('additionalProperties' in value) {
    const extra = value.additionalProperties;
    if (typeof extra !== 'boolean' && !isJsonSchemaNode(extra, depth + 1, budget)) return false;
  }
  return true;
}

function isSettingsSchema(value: unknown): value is Record<string, unknown> {
  return isJsonSchemaNode(value, 0, { nodes: 0, properties: 0 }) && value.type === 'object';
}

export function isExtensionId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && EXTENSION_ID_RE.test(value);
}

/** True only for the exact reserved sidetone.* panel protocol message types. */
export function isExtensionPanelProtocolType(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (
      (EXTENSION_PANEL_HOST_REQUEST_TYPES as readonly string[]).includes(value) ||
      value === EXTENSION_PANEL_RESPONSE_TYPE ||
      value === EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE
    )
  );
}

export function isExtensionPanelHostRequestType(value: unknown): value is ExtensionPanelHostRequestType {
  return (
    typeof value === 'string' &&
    (EXTENSION_PANEL_HOST_REQUEST_TYPES as readonly string[]).includes(value)
  );
}

export function isExtensionPanelRequestId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= EXTENSION_PANEL_REQUEST_ID_MAX_CHARS &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

export function isExtensionSecretName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && EXTENSION_SECRET_NAME_RE.test(value);
}

export function isSemver(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && SEMVER_RE.test(value);
}

function semverParts(value: string): { core: number[]; pre: string[] } | null {
  if (!isSemver(value)) return null;
  const [withoutBuild] = value.split('+');
  const dash = withoutBuild.indexOf('-');
  const coreText = dash >= 0 ? withoutBuild.slice(0, dash) : withoutBuild;
  const preText = dash >= 0 ? withoutBuild.slice(dash + 1) : '';
  return {
    core: coreText.split('.').map(Number),
    pre: preText ? preText.split('.') : [],
  };
}

/** Compare two semver strings; build metadata is ignored. Returns null for invalid input. */
export function compareExtensionVersions(left: unknown, right: unknown): number | null {
  if (!isSemver(left) || !isSemver(right)) return null;
  const a = semverParts(left);
  const b = semverParts(right);
  if (!a || !b) return null;
  for (let index = 0; index < 3; index += 1) {
    if (a.core[index] !== b.core[index]) return a.core[index] < b.core[index] ? -1 : 1;
  }
  if (a.pre.length === 0 || b.pre.length === 0) {
    if (a.pre.length === b.pre.length) return 0;
    return a.pre.length === 0 ? 1 : -1;
  }
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    const leftPart = a.pre[index];
    const rightPart = b.pre[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) return Number(leftPart) < Number(rightPart) ? -1 : 1;
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

/** True when an index release tag names a semver newer than the installed version. */
export function isNewerExtensionRelease(releaseTag: unknown, installedVersion: unknown): boolean {
  if (typeof releaseTag !== 'string' || !isSemver(installedVersion)) return false;
  const candidate = releaseTag.startsWith('v') ? releaseTag.slice(1) : releaseTag;
  return compareExtensionVersions(candidate, installedVersion) === 1;
}

export function isSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256_RE.test(value);
}

function isPermissionName(value: unknown): value is ExtensionPermissionName {
  return typeof value === 'string' && (EXTENSION_PERMISSIONS as readonly string[]).includes(value);
}

function isTrigger(value: unknown): value is ExtensionTrigger {
  return typeof value === 'string' && (EXTENSION_TRIGGERS as readonly string[]).includes(value);
}

function isSoundPlaySource(value: unknown): value is SoundPlaySource {
  return typeof value === 'string' && (SOUND_PLAY_SOURCES as readonly string[]).includes(value);
}

export function isExtensionErrorCode(value: unknown): value is ExtensionErrorCode {
  return typeof value === 'string' && (EXTENSION_ERROR_CODES as readonly string[]).includes(value);
}

function isRepo(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 140) return false;
  const parts = value.split('/');
  return (
    parts.length === 2 &&
    parts.every((part) => part.length <= 100 && REPO_PART_RE.test(part) && !part.includes('..'))
  );
}

/**
 * The GitHub owner from an extension repository ("owner/repo" -> "owner"),
 * shown as "by: owner" on cards and in Details. Returns undefined when the
 * repo is missing or not a valid "owner/repo" string, so the UI hides the line.
 */
export function extensionAuthorFromRepo(repo: unknown): string | undefined {
  if (!isRepo(repo)) return undefined;
  return repo.split('/')[0];
}

function isReleaseTag(value: unknown): value is string {
  return typeof value === 'string' && RELEASE_TAG_RE.test(value) && !value.includes('..');
}

function isZipAsset(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 160 &&
    ZIP_ASSET_RE.test(value) &&
    !value.includes('..')
  );
}

/**
 * An index icon URL must point at a PNG in the same GitHub repository as the extension.
 * Only the fixed raw host is accepted, with no query, redirects, credentials or dot segments.
 */
function isExtensionIconUrl(value: unknown, repo: unknown): boolean {
  if (typeof value !== 'string' || value.length > 400) return false;
  if (!isRepo(repo)) return false;
  if (value.includes('\\') || /[\u0000-\u001f\u007f\s]/.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com') return false;
  if (url.port || url.username || url.password || url.search || url.hash) return false;
  if (url.href !== value) return false;
  const parts = url.pathname.split('/').slice(1);
  if (parts.length < 4) return false;
  if (
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        !/^[A-Za-z0-9._-]+$/.test(part),
    )
  ) {
    return false;
  }
  const [owner, name] = repo.split('/');
  if (parts[0].toLowerCase() !== (owner ?? '').toLowerCase()) return false;
  if (parts[1].toLowerCase() !== (name ?? '').toLowerCase()) return false;
  const fileName = parts[parts.length - 1];
  return fileName.toLowerCase().endsWith('.png') && fileName.length > 4;
}

function failed<T>(errors: string[]): ValidationResult<T> {
  return { ok: false, errors };
}

export function validateExtensionManifest(value: unknown): ValidationResult<ExtensionManifest> {
  if (!isRecord(value)) return failed(['manifest must be a JSON object']);
  const errors: string[] = [];
  rejectUnknown(
    value,
    [
      'id',
      'name',
      'version',
      'description',
      'icon',
      'entry',
      'permissions',
      'triggers',
      'sounds',
      'settings',
      'soundSettings',
      'secrets',
      'panel',
    ],
    '',
    errors,
  );

  if (!isExtensionId(value.id)) {
    errors.push('id must be lowercase letters and digits with single hyphens (at most 64 characters)');
  }
  if (!isBoundedText(value.name, 80)) {
    errors.push('name must be a non-empty string of at most 80 characters');
  }
  if (!isSemver(value.version)) {
    errors.push('version must be semver, for example 0.1.0');
  }
  if (!isBoundedText(value.description, 500)) {
    errors.push('description must be a non-empty string of at most 500 characters');
  }
  if (!isRelativeFile(value.icon, ['.png'])) {
    errors.push('icon must be a relative path to a .png file');
  }
  if (!isRelativeFile(value.entry, ['.mjs', '.js'])) {
    errors.push('entry must be a relative path to a .mjs or .js file');
  }

  if (!Array.isArray(value.permissions)) {
    errors.push('permissions must be a list');
  } else {
    const names = new Set<string>();
    value.permissions.forEach((entry, index) => {
      const path = `permissions[${index}]`;
      if (!isRecord(entry)) {
        errors.push(`${path} must be an object with name and reason`);
        return;
      }
      rejectUnknown(entry, ['name', 'reason'], path, errors);
      if (!isPermissionName(entry.name)) {
        errors.push(`${path}.name must be one of: ${EXTENSION_PERMISSIONS.join(', ')}`);
      } else if (names.has(entry.name)) {
        errors.push(`${path}.name is used more than once`);
      } else {
        names.add(entry.name);
      }
      if (!isBoundedText(entry.reason, 200)) {
        errors.push(`${path}.reason must be a non-empty string of at most 200 characters`);
      }
    });
  }

  if (!Array.isArray(value.triggers)) {
    errors.push('triggers must be a list');
  } else {
    const seen = new Set<string>();
    value.triggers.forEach((entry, index) => {
      if (!isTrigger(entry)) {
        errors.push(`triggers[${index}] must be one of: ${EXTENSION_TRIGGERS.join(', ')}`);
      } else if (seen.has(entry)) {
        errors.push(`triggers[${index}] is used more than once`);
      } else {
        seen.add(entry);
      }
    });
  }

  if (value.sounds !== 'any') {
    if (!Array.isArray(value.sounds)) {
      errors.push('sounds must be "any" or a list of sound ids');
    } else {
      const ids = new Set<string>();
      value.sounds.forEach((entry, index) => {
        if (!isSoundId(entry)) {
          errors.push(`sounds[${index}] must be a non-empty sound id`);
        } else if (ids.has(entry)) {
          errors.push(`sounds[${index}] is used more than once`);
        } else {
          ids.add(entry);
        }
      });
    }
  }

  if (!isSettingsSchema(value.settings)) {
    errors.push('settings must be a JSON Schema object with type "object"');
  }
  if ('soundSettings' in value && !isSettingsSchema(value.soundSettings)) {
    errors.push('soundSettings must be a JSON Schema object with type "object"');
  }
  if ('panel' in value && !isRelativeFile(value.panel, ['.html'])) {
    errors.push('panel must be a relative path to a .html file');
  }

  if ('secrets' in value) {
    if (!Array.isArray(value.secrets)) {
      errors.push('secrets must be a list');
    } else {
      if (value.secrets.length > EXTENSION_MAX_SECRETS) {
        errors.push(`secrets may have at most ${EXTENSION_MAX_SECRETS} entries`);
      }
      const secretNames = new Set<string>();
      value.secrets.forEach((entry, index) => {
        const path = `secrets[${index}]`;
        if (!isRecord(entry)) {
          errors.push(`${path} must be an object with name and title`);
          return;
        }
        rejectUnknown(entry, ['name', 'title', 'description', 'migrateFrom'], path, errors);
        if (!isExtensionSecretName(entry.name)) {
          errors.push(
            `${path}.name must be lowercase letters and digits with single dots or hyphens (at most 64 characters)`,
          );
        } else if (secretNames.has(entry.name)) {
          errors.push(`${path}.name is used more than once`);
        } else {
          secretNames.add(entry.name);
        }
        if (!isBoundedText(entry.title, 80)) {
          errors.push(`${path}.title must be a non-empty string of at most 80 characters`);
        }
        if ('description' in entry && (typeof entry.description !== 'string' || entry.description.length > 200)) {
          errors.push(`${path}.description must be a string of at most 200 characters`);
        }
        if (
          'migrateFrom' in entry &&
          (typeof entry.migrateFrom !== 'string' || !EXTENSION_SETTING_KEY_RE.test(entry.migrateFrom))
        ) {
          errors.push(`${path}.migrateFrom must be a flat settings key of at most 80 characters`);
        }
      });
    }
  }

  return errors.length ? failed(errors) : { ok: true, value: value as unknown as ExtensionManifest };
}

export function validateExtensionIndex(value: unknown): ValidationResult<ExtensionIndex> {
  if (!isRecord(value)) return failed(['index must be a JSON object']);
  const errors: string[] = [];
  rejectUnknown(value, ['schemaVersion', 'extensions'], '', errors);

  if (value.schemaVersion !== EXTENSION_INDEX_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${EXTENSION_INDEX_SCHEMA_VERSION}`);
  }

  if (!Array.isArray(value.extensions)) {
    errors.push('extensions must be a list');
  } else {
    const ids = new Set<string>();
    value.extensions.forEach((entry, index) => {
      const path = `extensions[${index}]`;
      if (!isRecord(entry)) {
        errors.push(`${path} must be an object`);
        return;
      }
      rejectUnknown(entry, ['id', 'name', 'description', 'repo', 'releaseTag', 'asset', 'sha256', 'iconUrl'], path, errors);
      if (!isExtensionId(entry.id)) {
        errors.push(`${path}.id must be lowercase letters and digits with single hyphens (at most 64 characters)`);
      } else if (ids.has(entry.id)) {
        errors.push(`${path}.id is used more than once`);
      } else {
        ids.add(entry.id);
      }
      if (!isBoundedText(entry.name, 80)) {
        errors.push(`${path}.name must be a non-empty string of at most 80 characters`);
      }
      if (!isBoundedText(entry.description, 500)) {
        errors.push(`${path}.description must be a non-empty string of at most 500 characters`);
      }
      if (!isRepo(entry.repo)) {
        errors.push(`${path}.repo must be "owner/repo"`);
      } else if (!TRUSTED_OWNER_KEYS.has(entry.repo.split('/')[0].toLowerCase())) {
        errors.push(
          `${path}.repo must belong to a first-party owner (${EXTENSION_TRUSTED_OWNERS.join(', ')})`,
        );
      }
      if (!isReleaseTag(entry.releaseTag)) {
        errors.push(`${path}.releaseTag must be a release tag such as v0.1.0`);
      }
      if (!isZipAsset(entry.asset)) {
        errors.push(`${path}.asset must be a .zip file name`);
      }
      if (!isSha256(entry.sha256)) {
        errors.push(`${path}.sha256 must be 64 lowercase hex characters`);
      }
      if ('iconUrl' in entry && !isExtensionIconUrl(entry.iconUrl, entry.repo)) {
        errors.push(
          `${path}.iconUrl must be an HTTPS URL to a .png file in the extension's own GitHub repository`,
        );
      }
    });
  }

  return errors.length ? failed(errors) : { ok: true, value: value as unknown as ExtensionIndex };
}

export function validateSoundPlaySignal(value: unknown): ValidationResult<SoundPlaySignal> {
  if (!isRecord(value)) return failed(['signal must be a JSON object']);
  const errors: string[] = [];
  rejectUnknown(value, ['type', 'soundId', 'name', 'tags', 'volume', 'source', 'timestamp'], '', errors);

  if (value.type !== 'sound.play') errors.push('type must be "sound.play"');
  if (!isSoundId(value.soundId)) errors.push('soundId must be a non-empty sound id');
  if (!isBoundedText(value.name, 200)) {
    errors.push('name must be a non-empty string of at most 200 characters');
  }
  if (
    !Array.isArray(value.tags) ||
    value.tags.some((tag) => !isBoundedText(tag, 64))
  ) {
    errors.push('tags must be a list of non-empty strings');
  }
  if (
    typeof value.volume !== 'number' ||
    !Number.isFinite(value.volume) ||
    value.volume < 0 ||
    value.volume > 1
  ) {
    errors.push('volume must be a number from 0 to 1');
  }
  if (!isSoundPlaySource(value.source)) {
    errors.push(`source must be one of: ${SOUND_PLAY_SOURCES.join(', ')}`);
  }
  if (
    typeof value.timestamp !== 'number' ||
    !Number.isSafeInteger(value.timestamp) ||
    value.timestamp < 0
  ) {
    errors.push('timestamp must be a non-negative whole number of milliseconds since epoch');
  }

  return errors.length ? failed(errors) : { ok: true, value: value as unknown as SoundPlaySignal };
}

export function validateExtensionPanelMessage(value: unknown): ValidationResult<ExtensionPanelMessage> {
  if (!isRecord(value)) return failed(['panel message must be a JSON object']);
  const errors: string[] = [];
  rejectUnknown(value, ['type', 'payload'], '', errors);
  if (
    typeof value.type !== 'string' ||
    value.type.trim().length === 0 ||
    value.type.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(value.type)
  ) {
    errors.push('type must be a non-empty string of at most 80 characters');
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = '';
  }
  if (!serialized) {
    errors.push('panel message must be JSON');
  } else if (new TextEncoder().encode(serialized).length > EXTENSION_PANEL_MESSAGE_MAX_BYTES) {
    errors.push(`panel message must be at most ${EXTENSION_PANEL_MESSAGE_MAX_BYTES} bytes`);
  }
  if (errors.length > 0) return failed(errors);
  return { ok: true, value: JSON.parse(serialized) as ExtensionPanelMessage };
}

export function validateExtensionError(value: unknown): ValidationResult<ExtensionError> {
  if (!isRecord(value)) return failed(['error must be a JSON object']);
  const errors: string[] = [];
  rejectUnknown(value, ['state', 'code', 'message', 'recoverable'], '', errors);

  if (value.state !== 'error') errors.push('state must be "error"');
  if (!isExtensionErrorCode(value.code)) {
    errors.push(`code must be one of: ${EXTENSION_ERROR_CODES.join(', ')}`);
  }
  if (!isBoundedText(value.message, 1000)) {
    errors.push('message must be a non-empty string of at most 1000 characters');
  }
  if (typeof value.recoverable !== 'boolean') {
    errors.push('recoverable must be true or false');
  }

  return errors.length ? failed(errors) : { ok: true, value: value as unknown as ExtensionError };
}

export function isExtensionStatus(value: unknown): value is ExtensionStatus {
  return typeof value === 'string' && (EXTENSION_STATUSES as readonly string[]).includes(value);
}

/** The UI text for a machine status, or an empty string for an unknown value. */
export function extensionStatusLabel(value: unknown): string {
  return isExtensionStatus(value) ? EXTENSION_STATUS_LABELS[value] : '';
}
