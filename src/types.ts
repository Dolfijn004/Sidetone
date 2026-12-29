import type { Library, Settings, Sound } from './shared/helpers.js';
import type {
  ThemeCssDeleteRequest,
  ThemeCssDeleteResult,
  ThemeCssEnabledRequest,
  ThemeCssList,
  ThemeCssRenameRequest,
  ThemeCssSaveRequest,
  ThemeCssSnippet,
} from './shared/theme-css.js';
import type {
  ThemeAccentInfo,
  ThemeDeleteResult,
  ThemeDuplicateResult,
  ThemeEditorInfo,
  ThemeEditorSaveRequest,
  ThemeEditorSaveResult,
  ThemeExportResult,
  ThemeImportResolution,
  ThemeImportResponse,
  ThemePayload,
  ThemeSummary,
} from './shared/themes.js';
import type {
  ExtensionActionResult,
  ExtensionDetailsResult,
  ExtensionIconResult,
  ExtensionIndexResult,
  ExtensionLogClearResult,
  ExtensionLogResult,
  ExtensionPanelResult,
  ExtensionRemoveResult,
  ExtensionSecretActionResult,
  ExtensionSignalResult,
  ExtensionTestSignalResult,
  InstalledExtension,
} from './shared/extensions.js';

export { TTS_MAX_TEXT, defaultSettings } from './shared/helpers.js';
export type { Library, Settings, Sound } from './shared/helpers.js';

export type SoundOutput = 'both' | 'board' | 'monitor';
export type PlaybackMode = 'overlap' | 'restart' | 'exclusive';
export type RecordChannel = 'both' | 'left' | 'right';

export type SortBy = 'default' | 'name' | 'newest' | 'plays' | 'manual';

export type LinkFormat = 'mp3' | 'm4a' | 'wav';

export type SaveResult = { hotkeyFailures: string[] };

export type UpdateStatus =
  | 'unavailable'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'up-to-date'
  | 'error';

/** Which update path a copy uses: installer, AppImage, a distro package, or none. */
export type UpdateMode = 'installer' | 'appimage' | 'package' | 'none';

/** Keep in sync with electron/updater.ts. */
export type UpdateState = {
  status: UpdateStatus;
  currentVersion: string;
  availableVersion?: string;
  progress: number;
  error?: string;
  mode: UpdateMode;
  /** The command that installs the new version with the package manager. */
  command?: string;
  /** The release file that belongs to this copy. */
  asset?: string;
  /** The release page, for the button in package mode. */
  releasePage?: string;
};

/** One release's notes, bundled from release-notes/v<version>.md. */
export type ReleaseNote = { version: string; notes: string };

/** Release notes for the What's new window, newest first. */
export type WhatsNewInfo = {
  currentVersion: string;
  releases: ReleaseNote[];
  /** True once after an app update, when the window should open by itself. */
  showAfterUpdate: boolean;
};

export type CableInstallResult = { ok: boolean; message: string };

/** One audio device as the renderer sees it, for the diagnostics report. */
export type DiagnosticsDevice = { kind: string; label: string; deviceId: string };

export type RefreshResult = { added: Sound[]; missing: string[] };

/** Import outcome: `skipped` counts files that were already in the library. */
export type ImportResult = { created: Sound[]; skipped: number };

export type LibraryPackInfo = {
  path: string;
  name: string;
  exportedAt: string;
  soundCount: number;
  collections: string[];
  bytes: number;
};

/**
 * Where imported sounds land: keep each sound's own collection from the pack,
 * put everything in the main list, or put everything in one collection.
 */
export type LibraryImportTarget =
  | { mode: 'keep' }
  | { mode: 'main' }
  | { mode: 'collection'; collection: string };

export type LibraryImportResult = {
  created: Sound[];
  skipped: number;
  collections: string[];
  /** Own colours of collections after the import, including colours carried by the pack. */
  collectionColors?: Record<string, string>;
  /** The library tag list after the import, including unused tags carried by the pack. */
  tags: string[];
};

export type LibraryExportResult = { path: string; count: number; missing: number };

export type ProfileExportResult = LibraryExportResult;

/** The private preview shown before a full profile restore. */
export type ProfileInfo = {
  path: string;
  name: string;
  exportedAt: string;
  bytes: number;
  soundCount: number;
  audioCount: number;
  favoriteCount: number;
  hotkeyCount: number;
  collections: string[];
  missingAudio: string[];
  hotkeyConflicts: string[];
  /** True when the profile contains a themes list; old profiles keep local themes. */
  themesIncluded: boolean;
  themeCount: number;
  skippedThemes: string[];
  snippetsIncluded: boolean;
  snippetCount: number;
  skippedSnippets: string[];
  /** English warning when restoring these themes would hit a theme limit. */
  themeLimitWarning?: string;
  settings: Settings;
  currentSounds: number;
  currentCollections: number;
};

export type ProfileRestoreResult = {
  library: Library;
  hotkeyFailures: string[];
  restored: number;
  skipped: number;
  collections: number;
  hotkeysCleared: number;
  backupPath: string;
  themesRestored: number;
  themesSkipped: number;
};

/** One entry in the backups folder: an automatic backup or a safety copy written before a restore. */
export type BackupInfo = {
  path: string;
  name: string;
  /** `auto` is a full backup made by Sidetone itself; `restore` is a copy made before a restore. */
  kind: 'auto' | 'restore';
  createdAt: string;
  soundCount: number;
  audioCount: number;
  collections: string[];
  bytes: number;
  missingAudio: string[];
  /** True when the backup carries a custom theme list (automatic or new safety copy). */
  themesIncluded: boolean;
  themeCount: number;
  snippetsIncluded: boolean;
  snippetCount: number;
};

export type DeleteResult = { hotkeyFailures: string[]; token: string | null; count: number };

export type UndoResult = { hotkeyFailures: string[]; restored: { sound: Sound; index: number }[] };

/** Sent once when the window closes so the last un-debounced edit is not lost. */
export type FlushPayload = {
  sounds: Sound[];
  deletedIds: string[];
  settings: Settings;
  scenes: string[];
  collectionColors?: Record<string, string>;
  tags: string[];
};

export type TtsVoice = {
  /** SAPI voice name, the WinRT voice id (a registry path), or an espeak-ng language. */
  id: string;
  name: string;
  culture: string;
  gender: string;
  engine: 'sapi' | 'winrt' | 'espeak';
};

export type TtsRequest = {
  text: string;
  voice: string;
  engine: 'sapi' | 'winrt' | 'espeak';
  rate: number;
};

export type RecordingSaveRequest = {
  name: string;
  scene: string;
  extension: 'webm' | 'ogg';
  data: Uint8Array;
};

export type LinkRequest = { url: string; format: LinkFormat };

export type SpotifyKind = 'track' | 'album' | 'playlist';

export type SpotifyTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Length in seconds; 0 when Spotify did not send one. */
  duration: number;
  playable: boolean;
};

/** One yt-dlp result the user can pick for a Spotify track. */
export type SpotifyMatch = { url: string; title: string; channel: string; duration: number };

export type SpotifyPreview = {
  kind: string;
  name: string;
  owner: string;
  /** Cover art as a data URL for the panel. */
  cover: string;
  /** The stored cover file, reused for every imported track. */
  coverFile: string;
  tracks: SpotifyTrack[];
  ignored: number;
};

export type LinkInfo = {
  title: string;
  uploader: string;
  duration: number;
  filesize: number | null;
  /** Best audio extension yt-dlp would use (m4a, webm, opus, …). */
  ext: string;
  live: boolean;
};

/** How the deck connection stands; keep in sync with electron/deck.ts. */
export type DeckStatus = 'off' | 'busy' | 'missing' | 'unsupported' | 'connected' | 'error';

/** The model the app drives, as the page needs it: key count, grid and picture. */
export type DeckModelCard = {
  id: string;
  name: string;
  keys: number;
  displays: number;
  side: number;
  encoders: number;
  cols: number;
  rows: number;
  image: { width: number; rotation: 0 | 90 | 180 | 270; format: 'jpeg' | 'bmp' };
};

/** One page of screen keys, with the name the user gave it. */
export type DeckPageCard = {
  name: string;
  /** Sound id, `folder:<id>`, or '' for a free key. */
  keys: string[];
};

/** One folder of sounds. A folder holds sounds, never another folder. */
export type DeckFolderCard = {
  id: string;
  name: string;
  /** Sound id per key of the folder, or ''. */
  sounds: string[];
};

/** One fixed navigation key: the page before, back, or the page after. */
export type DeckNavJob = 'prev' | 'back' | 'next';
export type DeckNavCard = { job: DeckNavJob; kind: 'key' | 'side'; index: number };

export type DeckSnapshot = {
  enabled: boolean;
  status: DeckStatus;
  message: string;
  device: { name: string; serial: string } | null;
  /** Null until a deck is recognised; the page then draws the Ajazz layout. */
  model: DeckModelCard | null;
  /** Every page of the board, in order. */
  pages: DeckPageCard[];
  /** The page that is on the deck right now. */
  page: number;
  /** Every folder of the board, in the order the user made them. */
  folders: DeckFolderCard[];
  /** The folder that is open on the deck, or '' when a page is shown. */
  openFolder: string;
  /** Sound id or `folder:<id>` per screen key of what the deck shows. */
  slots: string[];
  /** Screen keys that show a sound; the others are the navigation bar. */
  soundKeys: number;
  /** The navigation bar of the model, in fixed places on every page. */
  nav: DeckNavCard[];
  /** Sound id per side key, or '' for its normal job. */
  side: string[];
  /** Sound id per encoder press, or '' for its normal job. */
  encoders: string[];
  selected: number;
  /** How often a held control starts its sound again, in milliseconds. */
  repeatMs: number;
  /** The last change that can be undone, and how many are kept. */
  undo: { label: string; count: number } | null;
  /** The change an undo took away, so it can be put back. */
  redo: { label: string; count: number } | null;
  /** The last thing that happened to the undo list, for the line on the page. */
  last: { label: string; kind: 'change' | 'undo' | 'redo'; seq: number } | null;
};

/** What a press on the deck asks the window to do. */
export type DeckAction =
  | { type: 'press'; control: string; soundId: string }
  | { type: 'release'; control: string }
  | { type: 'stopAll' }
  | { type: 'page'; delta: number }
  | { type: 'nav'; job: DeckNavJob }
  | { type: 'folder'; folder: string }
  | { type: 'volume'; target: 'sounds' | 'master'; delta: number }
  | { type: 'mute'; target: 'sounds' | 'master' }
  | { type: 'select'; slot: number };

/** What bringing the Stream Dock board over did, for the line on the page. */
export type DeckImportResult = {
  ok: boolean;
  message: string;
  sounds: number;
  pages: number;
  /** The names of the sounds whose file is not on this PC. */
  missing: string[];
};

export interface Api {
  platform: string;
  /** True when this session started in safe mode (flag or held Escape). */
  safeMode: boolean;
  /** True when theme.css and custom CSS snippets are skipped for this session. */
  themeCssDisabled: boolean;
  /** Restart the app without safe mode or session-only CSS flags. */
  restartNormally(): Promise<boolean>;
  /** Active theme data for the blocking boot script. */
  initialTheme: { id: string; css: string };
  fuseStatus(): Promise<{ present: boolean; hint: string }>;
  getLibrary(): Promise<Library>;
  /** Built-in and custom themes for the Themes panel. */
  listThemes(): Promise<ThemeSummary[]>;
  /** The active theme id and token CSS, with fallback already applied. */
  getActiveTheme(): Promise<ThemePayload>;
  /** Saves and applies a theme; returns the resolved theme payload. */
  setActiveTheme(themeId: string): Promise<ThemePayload>;
  /** Accent picker state for the active theme, including a saved copy's original accent. */
  getThemeAccent(previewCss?: string): Promise<ThemeAccentInfo>;
  /** Applies an accent to the active copy, or creates a copy of the active theme first. */
  setThemeAccent(accent: string): Promise<ThemePayload>;
  /** Restores the accent of the theme the active accent copy came from. */
  resetThemeAccent(): Promise<ThemePayload>;
  /**
   * Opens a .sbtheme picker and imports the theme; null when cancelled.
   * Without a resolution, a name or id clash returns `{ conflict }` instead
   * of importing; pass 'replace' or 'copy' to finish that pending import.
   */
  importTheme(resolution?: ThemeImportResolution): Promise<ThemeImportResponse | null>;
  /** Clear a pending conflict import when the dialog is cancelled. */
  cancelThemeImport(): Promise<void>;
  /** Opens a save dialog and exports the theme; null when cancelled. */
  exportTheme(themeId: string): Promise<ThemeExportResult | null>;
  /** Deletes a custom theme, falling back to Dark when it was active. */
  deleteTheme(themeId: string): Promise<ThemeDeleteResult>;
  /** Copies a built-in or custom theme into a new custom theme and makes it active. */
  duplicateTheme(themeId: string, name?: string): Promise<ThemeDuplicateResult>;
  /** Loads the core colours and metadata for the theme editor. */
  getThemeEditor(themeId: string): Promise<ThemeEditorInfo>;
  /** Saves editor changes through the theme service and makes the result active. */
  saveThemeEditor(request: ThemeEditorSaveRequest): Promise<ThemeEditorSaveResult>;
  /** Custom CSS snippets for one theme (built-in or custom). */
  listThemeCss(themeId: string): Promise<ThemeCssList>;
  /** Loads and validates one snippet; invalid CSS is rejected with an English error. */
  loadThemeCss(themeId: string, file: string): Promise<ThemeCssSnippet>;
  /** Saves an existing snippet in place, or creates a new named snippet when file is omitted. */
  saveThemeCss(request: ThemeCssSaveRequest): Promise<ThemeCssSnippet>;
  /** Renames a snippet and updates its metadata and file name. */
  renameThemeCss(request: ThemeCssRenameRequest): Promise<ThemeCssSnippet>;
  /** Turns one snippet on or off without changing its CSS text. */
  setThemeCssEnabled(request: ThemeCssEnabledRequest): Promise<ThemeCssSnippet>;
  /** Deletes one loose .css snippet file. */
  deleteThemeCss(request: ThemeCssDeleteRequest): Promise<ThemeCssDeleteResult>;
  /** Extension API for the Extensions page. */
  listAvailableExtensions(): Promise<ExtensionIndexResult>;
  listInstalledExtensions(): Promise<InstalledExtension[]>;
  getExtensionStoreWarning(): Promise<string | null>;
  getExtensionDetails(id: string): Promise<ExtensionDetailsResult>;
  /** Downloads the index icon of an extension as a PNG data URL. */
  getExtensionIcon(id: string): Promise<ExtensionIconResult>;
  installExtension(id: string): Promise<ExtensionActionResult>;
  enableExtension(id: string): Promise<ExtensionActionResult>;
  disableExtension(id: string): Promise<ExtensionActionResult>;
  saveExtensionSettings(id: string, settings: Record<string, unknown>): Promise<ExtensionActionResult>;
  /** Saves the settings for one sound, or clears them with null. */
  saveExtensionChoice(
    id: string,
    soundId: string,
    choice: Record<string, unknown> | null,
  ): Promise<ExtensionActionResult>;
  /** Stores one declared secret; the value never comes back to the page. */
  saveExtensionSecret(id: string, name: string, value: string): Promise<ExtensionSecretActionResult>;
  /** Removes one declared secret. */
  clearExtensionSecret(id: string, name: string): Promise<ExtensionSecretActionResult>;
  /** Clears extension-data, per-sound choices and last activity. Settings and secrets stay. */
  clearExtensionData(id: string): Promise<ExtensionActionResult>;
  /** Reads the in-memory context.log lines for an installed extension. */
  getExtensionLog(id: string): Promise<ExtensionLogResult>;
  /** Clears the in-memory context.log lines for an installed extension. */
  clearExtensionLog(id: string): Promise<ExtensionLogClearResult>;
  removeExtension(id: string): Promise<ExtensionRemoveResult>;
  emitExtensionSignal(signal: unknown): Promise<ExtensionSignalResult>;
  /** Test one extension; an optional sound id sends that sound's saved choice. */
  testExtensionSignal(id: string, soundId?: string): Promise<ExtensionTestSignalResult>;
  /** Relay one message from a sandboxed extension panel to its extension. */
  sendExtensionPanelMessage(id: string, message: unknown): Promise<ExtensionPanelResult>;
  /** Tells the main process whether this extension's panel dialog is open. */
  setExtensionPanelOpen(id: string, open: boolean): Promise<void>;
  /** Receive messages an extension posts to its open panel; returns an unsubscribe function. */
  onExtensionPanelMessage(cb: (payload: { id: string; message: unknown }) => void): () => void;
  getDeck(): Promise<DeckSnapshot>;
  setDeckEnabled(enabled: boolean): Promise<DeckSnapshot>;
  /** Points one key, side key or encoder at a sound, or at nothing. */
  setDeckControl(
    kind: 'key' | 'side' | 'encoder',
    index: number,
    soundId: string,
  ): Promise<DeckSnapshot>;
  selectDeckSlot(slot: number): Promise<DeckSnapshot>;
  /** Turns, picks, adds, removes or renames a page of the board. */
  setDeckPage(
    payload:
      | { type: 'select'; index: number }
      | { type: 'turn'; delta: number }
      | { type: 'add' }
      | { type: 'remove'; index?: number }
      | { type: 'rename'; index?: number; name: string }
      /** The same press the deck's navigation bar makes. */
      | { type: 'nav'; job: DeckNavJob },
  ): Promise<DeckSnapshot>;
  /** Makes, names, opens, places or deletes a folder of the board. */
  setDeckFolder(
    payload:
      | { type: 'add'; name?: string; slot?: number }
      | { type: 'rename'; id: string; name: string }
      | { type: 'remove'; id: string }
      | { type: 'open'; id: string }
      | { type: 'close' }
      | { type: 'place'; id: string; slot: number },
  ): Promise<DeckSnapshot>;
  /** Puts the board back the way it was before the last change a user regrets. */
  undoDeck(): Promise<DeckSnapshot>;
  /** Puts back the change an undo took away. */
  redoDeck(): Promise<DeckSnapshot>;
  /** Reads the Stream Dock app's soundboard into this library and the deck pages. */
  importStreamDockBoard(): Promise<DeckImportResult>;
  setDeckImages(images: { slot: number; data: string }[]): Promise<void>;
  /** Copies the deck report (HID devices, chosen model, first reports) and returns it. */
  copyDeckReport(): Promise<string>;
  /** Feeds one deck report, for a live check without a finger. */
  injectDeckReport(bytes: number[]): Promise<boolean>;
  onDeckState(cb: (state: DeckSnapshot) => void): void;
  onDeckAction(cb: (action: DeckAction) => void): void;
  patchSound(sound: Sound): Promise<SaveResult>;
  patchSettings(settings: Settings): Promise<SaveResult>;
  setScenes(scenes: string[]): Promise<SaveResult>;
  setCollectionColors(colors: Record<string, string>): Promise<SaveResult>;
  setTags(tags: string[]): Promise<SaveResult>;
  importFiles(): Promise<ImportResult>;
  importBuffers(items: { name: string; data: Uint8Array }[]): Promise<ImportResult>;
  /** The local path of a file dropped from the operating system. */
  pathForFile(file: File): string;
  readAudio(file: string): Promise<Uint8Array>;
  deleteSound(id: string): Promise<DeleteResult>;
  deleteSounds(ids: string[]): Promise<DeleteResult>;
  undoDelete(token: string): Promise<UndoResult>;
  getHotkeyFailures(): Promise<string[]>;
  refreshLibrary(): Promise<RefreshResult>;
  relinkSound(id: string): Promise<Sound | null>;
  flushSync(payload: FlushPayload): void;
  openSoundsFolder(): Promise<void>;
  ttsVoices(force?: boolean): Promise<TtsVoice[]>;
  ttsSpeak(request: TtsRequest): Promise<Uint8Array>;
  saveTts(request: TtsRequest): Promise<Sound>;
  openSpeechSettings(): Promise<void>;
  downloadLink(request: LinkRequest): Promise<Sound>;
  inspectLink(request: { url: string }): Promise<LinkInfo>;
  inspectSpotify(request: { url: string }): Promise<SpotifyPreview>;
  searchSpotify(request: { track: SpotifyTrack }): Promise<SpotifyMatch[]>;
  downloadSpotify(request: { track: SpotifyTrack; url: string; coverFile: string; format: LinkFormat }): Promise<Sound>;
  readCover(file: string): Promise<string>;
  /** Fetches covers for linked tracks that have none yet; returns the changed sounds. */
  fetchArtwork(): Promise<Sound[]>;
  cancelLink(): Promise<void>;
  updateYtDlp(): Promise<string>;
  exportLibrary(ids?: string[]): Promise<LibraryExportResult | null>;
  inspectLibraryPack(): Promise<LibraryPackInfo | null>;
  importLibraryPack(path: string, target: LibraryImportTarget): Promise<LibraryImportResult>;
  exportProfile(): Promise<ProfileExportResult | null>;
  inspectProfile(): Promise<ProfileInfo | null>;
  restoreProfile(path: string): Promise<ProfileRestoreResult>;
  saveRecording(request: RecordingSaveRequest): Promise<Sound>;
  showWindow(): Promise<void>;
  windowMinimize(): Promise<void>;
  windowToggleMaximize(): Promise<boolean>;
  windowClose(): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximized(cb: (maximized: boolean) => void): void;
  /** Writes a support report (version, update state, devices, log tail) to the clipboard. */
  copyDiagnostics(devices: DiagnosticsDevice[]): Promise<void>;
  openLogFolder(): Promise<void>;
  /** Opens the public source repository in the default browser. */
  openSource(): Promise<void>;
  /** Downloads and runs VB-Audio's own VB-CABLE setup. Windows only. */
  installVbCable(): Promise<CableInstallResult>;
  /** Makes the Soundboard sink again. Linux only. */
  createCableSink(): Promise<CableInstallResult>;
  /** Opens the VB-CABLE page, which the vendor's licence asks the app to name. */
  openCableSite(): Promise<void>;
  /** The progress line, e.g. "Windows asks for permission…". */
  onCableState(cb: (state: { message: string }) => void): void;
  getUpdateState(): Promise<UpdateState>;
  checkForUpdates(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  onUpdateState(cb: (state: UpdateState) => void): void;
  /** Release notes bundled with this build, and whether to open them once after an update. */
  getWhatsNew(): Promise<WhatsNewInfo>;
  listBackups(): Promise<BackupInfo[]>;
  restoreBackup(path: string): Promise<ProfileRestoreResult>;
  openBackupsFolder(): Promise<void>;
  openAutoBackupsFolder(): Promise<void>;
  onSettingsChanged(cb: (settings: Settings) => void): void;
  onLinkStatus(cb: (message: string) => void): void;
  onTrigger(cb: (id: string) => void): void;
  onStopAll(cb: () => void): void;
  onRecordToggle(cb: () => void): void;
  onFolderImport(cb: (sound: Sound) => void): void;
  /** Every sound a board import added, in one message. */
  onSoundsImported(cb: (sounds: Sound[]) => void): void;
}

declare global {
  interface Window {
    api: Api;
  }
}
