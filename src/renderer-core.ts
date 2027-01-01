import { AudioEngine } from './audio.js';
import type { DeckPanel } from './deck.js';
import { filterCountText, filterDescription, hasActiveFilters, type SoundFilterKey } from './filter.js';
import { renderGrid, renderStatus } from './renderer-library.js';
import { refreshDevices, updateRouteSummary } from './renderer-routing.js';
import { sortedLibraryTags } from './shared/tags.js';
import { PAD_FALLBACK_THEME, normalizePadColor, type PadColorTheme } from './shared/pad-color.js';
import { defaultSettings } from './types.js';
import type { BackupInfo, Library, LibraryPackInfo, ProfileInfo, Settings, Sound, UpdateState } from './types.js';

export const deckState = { panel: null as DeckPanel | null };
export const saveState = {
  libraryLoaded: false,
  savesSuspended: false,
  profileBusy: false,
  saveTimer: null as number | null,
  flushing: false,
  flushAgain: false,
};
export const selectionState = { armed: false, timer: 0 };
export const routingState = {
  cableBusy: false,
  cableDone: false,
  deviceChangeTimer: null as number | null,
  lastSideMic: '',
};
export const libraryState = {
  dragging: null as string | null,
  draggingScene: null as string | null,
  dismissPadMenu: null as (() => void) | null,
  pendingSceneSound: null as string | null,
  /** Set by bindEvents so the pad menu can open the tag editor without a module cycle. */
  openTagEditor: null as
    | ((ids: string[], opener?: HTMLElement | (() => HTMLElement | null) | null) => void)
    | null,
  measuring: new Set<string>(),
  preloadTimer: null as number | null,
  preloadGeneration: 0,
};
/** The open filter menu, if any, and the listeners that belong to it. */
export const filterState = {
  menu: null as HTMLElement | null,
  cleanup: null as (() => void) | null,
};

export const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'webm']);
export const CABLE_RE = /cable|vb-audio|voicemeeter|virtual|blackhole|loopback|soundflower|soundboard/i;
/** Narrower than CABLE_RE: only a real cable hides the install button. */
export const CABLE_PRESENT_RE = /vb-?audio|vb-?cable|voicemeeter/i;
export const isWindows = window.api.platform === 'win32';
export const TTS_LINUX_HINT =
  'Sidetone uses espeak-ng on Linux. Install it with sudo apt install espeak-ng (Debian/Ubuntu) or sudo pacman -S espeak-ng (Arch).';

export const engine = new AudioEngine(async (file) => {
  const data = await window.api.readAudio(file);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
});

/** Hooks the page modules register for views that load their own data. */
export const viewHooks = {
  extensions: null as (() => void) | null,
  /** Shows the panel page for an extension id, or hides all panel pages for null. */
  extensionPanel: null as ((id: string | null) => void) | null,
  /** Refreshes the Themes page and brings the active theme card into view. */
  themes: null as (() => void) | null,
  /** Recomputes readable text colours on pads and collection tabs after a theme change. */
  padColors: null as (() => void) | null,
};

/** The deck card in Settings; null until the window is ready to draw it. */

export const state = {
  lib: { version: 1, sounds: [], scenes: [], collectionColors: {}, tags: [], settings: defaultSettings() } as Library,
  devices: [] as MediaDeviceInfo[],
  view: 'sounds' as ViewName,
  scene: 'all',
  query: '',
  /** Temporary view filters; never saved, so a restart starts unfiltered. */
  filters: [] as SoundFilterKey[],
  editing: null as string | null,
  capturing: null as string | null,
  capturingPanic: false,
  capturingShow: false,
  capturingRecord: false,
  pack: null as LibraryPackInfo | null,
  profile: null as ProfileInfo | null,
  backups: [] as BackupInfo[],
  selecting: false,
  selected: new Set<string>(),
  missing: new Set<string>(),
  hotkeyFailures: [] as string[],
};

export function stopCapture(): void {
  state.capturing = null;
  state.capturingPanic = false;
  state.capturingShow = false;
  state.capturingRecord = false;
}

export const peaks = new Map<string, Float32Array>();
/** Detailed envelopes for long sounds, kept instead of their decoded buffer. */
export const finePeaks = new Map<string, Float32Array>();
export const coverCache = new Map<string, string>();
/** Changes whenever the library caches are cleared, so late async work can be dropped. */
export const libraryCacheState = { generation: 0 };
/** Changes when a restore replaces the library, so old delete toasts can no longer undo. */
export const undoState = { generation: 0 };

/** Drop the per-library caches after a restore or a pack import. */
export function clearLibraryCaches(): void {
  libraryCacheState.generation += 1;
  peaks.clear();
  finePeaks.clear();
  coverCache.clear();
  deckState.panel?.invalidateCovers();
}

/** Keep the search bar buttons and the visible counter in step with the list. */
export function syncFilterUi(visibleCount: number, totalCount: number): void {
  const active = hasActiveFilters(state.filters);
  clearFilterBtn.hidden = !active;
  filterBtn.classList.toggle('active', active);
  filterBtn.setAttribute('aria-expanded', String(Boolean(filterState.menu)));
  const tags = sortedLibraryTags(state.lib.tags, state.lib.sounds);
  const labels = state.filters.map((key) => filterDescription(key, tags)).filter(Boolean);
  const label = active && labels.length ? `Filter sounds: ${labels.join(', ')}` : 'Filter sounds';
  filterBtn.setAttribute('aria-label', label);
  filterBtn.title = label;
  filterCountEl.textContent = filterCountText(visibleCount, totalCount);
}

/** Cover art is stored beside the library; load each file once per session. */
export async function loadCover(file: string): Promise<string> {
  const known = coverCache.get(file);
  if (known !== undefined) return known;
  const generation = libraryCacheState.generation;
  const data = await window.api.readCover(file);
  if (generation === libraryCacheState.generation) coverCache.set(file, data);
  return data;
}

window.addEventListener('error', (event) => {
  console.error(`uncaught error: ${event.message}`);
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason as { message?: string } | undefined;
  console.error(`unhandled rejection: ${reason?.message ?? String(event.reason)}`);
});

// ------------------------------------------------------------------ helpers

/**
 * Read the active theme colours from :root. Tests without a CSS engine keep the
 * fallbacks. When a real theme uses a token value the contrast helper cannot
 * measure, this returns null so pads with an own colour fall back to the plain
 * theme accent instead of using ink for the wrong background.
 */
export function uiThemeColors(): PadColorTheme | null {
  let style: CSSStyleDeclaration | null = null;
  try {
    if (typeof getComputedStyle === 'function' && document?.documentElement) {
      style = getComputedStyle(document.documentElement);
    }
  } catch {
    style = null;
  }
  const raw = (name: string): string => style?.getPropertyValue?.(name)?.trim() ?? '';
  const surface = normalizePadColor(raw('--surface'));
  const surfacePadEnd = normalizePadColor(raw('--surface-pad-end'));
  const text = normalizePadColor(raw('--text'));
  const muted = normalizePadColor(raw('--muted'));
  const accent = normalizePadColor(raw('--accent'));
  if (surface && surfacePadEnd && text && muted && accent) {
    return { surface, surfacePadEnd, text, muted, accent };
  }
  if (style && (raw('--surface') || raw('--text') || raw('--accent'))) return null;
  return PAD_FALLBACK_THEME;
}

/** Fallback value for the editor colour input when the active accent cannot be read. */
export function uiThemeAccent(): string {
  return uiThemeColors()?.accent ?? PAD_FALLBACK_THEME.accent;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'style') node.setAttribute('style', String(value));
    else if (key === 'value') (node as unknown as { value: string }).value = String(value);
    else node.setAttribute(key, String(value));
  }
  for (const kid of kids) {
    if (kid !== null && kid !== undefined && kid !== false) node.append(kid);
  }
  return node;
}

export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export const boardSel = $<HTMLSelectElement>('devBoard');
export const monitorSel = $<HTMLSelectElement>('devMonitor');
export const micSel = $<HTMLSelectElement>('devMic');
export const searchInput = $<HTMLInputElement>('search');
export const filterBtn = $<HTMLButtonElement>('btnFilter');
export const clearFilterBtn = $<HTMLButtonElement>('btnClearFilter');
export const filterCountEl = $<HTMLElement>('filterCount');
export const sortSel = $<HTMLSelectElement>('sort');
export const gridEl = $<HTMLElement>('grid');
export const emptyEl = $<HTMLElement>('empty');
export const scenesEl = $<HTMLElement>('scenes');
export const newCollectionBtn = $<HTMLButtonElement>('btnNewCollection');
export const statusEl = $<HTMLElement>('statusText');
export const voicesEl = $<HTMLElement>('voices');
export const sideVoicesEl = $<HTMLElement>('sideVoices');
export const editorEl = $<HTMLElement>('editor');
export const dropZoneEl = $<HTMLElement>('dropZone');
export const appShellEl = document.querySelector<HTMLElement>('.appShell') as HTMLElement;
export const toastLiveEl = $<HTMLElement>('toastLive');
export const toastsEl = $<HTMLElement>('toasts');
export const metaEl = $<HTMLElement>('libMeta');
export const routeSummaryEl = $<HTMLElement>('routeSummary');
export const routeDotEl = $<HTMLElement>('routeDot');
export const warningEl = $<HTMLElement>('deviceWarning');
export const ttsPanelEl = $<HTMLElement>('ttsPanel');
export const ttsTextEl = $<HTMLTextAreaElement>('ttsText');
export const ttsVoiceEl = $<HTMLSelectElement>('ttsVoice');
export const ttsRateEl = $<HTMLInputElement>('ttsRate');
export const ttsRateOut = $<HTMLOutputElement>('outTtsRate');
export const ttsVoiceHintEl = $<HTMLElement>('ttsVoiceHint');
export const linkPanelEl = $<HTMLElement>('linkPanel');
export const linkUrlEl = $<HTMLInputElement>('linkUrl');
export const linkFormatEl = $<HTMLSelectElement>('linkFormat');
export const linkStatusEl = $<HTMLElement>('linkStatus');
export const linkPreviewEl = $<HTMLElement>('linkPreview');
export const linkPreviewTitleEl = $<HTMLElement>('linkPreviewTitle');
export const linkPreviewMetaEl = $<HTMLElement>('linkPreviewMeta');
export const linkSuccessEl = $<HTMLElement>('linkSuccess');
export const linkSuccessTitleEl = $<HTMLElement>('linkSuccessTitle');
export const linkSuccessMetaEl = $<HTMLElement>('linkSuccessMeta');
export const linkDoneButton = $<HTMLButtonElement>('btnLinkDone');
export const spotifyBlockEl = $<HTMLElement>('spotifyBlock');
export const spotifyCoverEl = $<HTMLImageElement>('spotifyCover');
export const spotifyNameEl = $<HTMLElement>('spotifyName');
export const spotifyMetaEl = $<HTMLElement>('spotifyMeta');
export const spotifyListEl = $<HTMLElement>('spotifyList');
export const spotifyCountEl = $<HTMLElement>('spotifyCount');
export const selectBtn = $<HTMLButtonElement>('btnSelect');
export const selectionBarEl = $<HTMLElement>('selectionBar');
export const selectionCountEl = $<HTMLElement>('selectionCount');
export const deleteSelectedBtn = $<HTMLButtonElement>('btnDeleteSelected');
export const exportSelectedBtn = $<HTMLButtonElement>('btnExportSelected');
export const favoriteSelectedBtn = $<HTMLButtonElement>('btnFavoriteSelected');
export const tagSelectedBtn = $<HTMLButtonElement>('btnTagSelected');
export const bulkCollectionEl = $<HTMLSelectElement>('bulkCollection');
export const clearSelectionBtn = $<HTMLButtonElement>('btnClearSelection');
export const panicBtn = $<HTMLButtonElement>('btnPanic');
export const panicClearBtn = $<HTMLButtonElement>('btnPanicClear');
export const micMeterEl = $<HTMLElement>('micMeter');
export const micMeterFillEl = $<HTMLElement>('micMeterFill');
export const duckCheck = $<HTMLInputElement>('chkDuck');
export const duckThresholdEl = $<HTMLInputElement>('duckThreshold');
export const duckAmountEl = $<HTMLInputElement>('duckAmount');
export const duckThresholdOut = $<HTMLOutputElement>('outDuckThreshold');
export const duckAmountOut = $<HTMLOutputElement>('outDuckAmount');
export const duckHintEl = $<HTMLElement>('duckHint');
export const packPanelEl = $<HTMLElement>('packPanel');
export const packSummaryEl = $<HTMLElement>('packSummary');
export const packModeEl = $<HTMLSelectElement>('packMode');
export const packTargetRowEl = $<HTMLElement>('packTargetRow');
export const packTargetEl = $<HTMLSelectElement>('packTarget');
export const packNewCollectionEl = $<HTMLInputElement>('packNewCollection');
export const packStatusEl = $<HTMLElement>('packStatus');
export const exportBtn = $<HTMLButtonElement>('btnExport');
export const importBtn = $<HTMLButtonElement>('btnImport');
export const packCloseBtn = $<HTMLButtonElement>('btnPackClose');
export const packCancelBtn = $<HTMLButtonElement>('btnPackCancel');
export const packImportBtn = $<HTMLButtonElement>('btnPackImport');
export const backupPanelEl = $<HTMLElement>('backupPanel');
export const backupListEl = $<HTMLElement>('backupList');
export const backupStatusEl = $<HTMLElement>('backupStatus');
export const backupsBtn = $<HTMLButtonElement>('btnBackups');
export const backupCloseBtn = $<HTMLButtonElement>('btnBackupClose');
export const backupFolderBtn = $<HTMLButtonElement>('btnBackupFolder');
export const backupAutoFolderBtn = $<HTMLButtonElement>('btnBackupAutoFolder');
export const profilePanelEl = $<HTMLElement>('profilePanel');
export const profileSummaryEl = $<HTMLElement>('profileSummary');
export const profileWarningsEl = $<HTMLElement>('profileWarnings');
export const profileStatusEl = $<HTMLElement>('profileStatus');
export const profileBackupBtn = $<HTMLButtonElement>('btnProfileBackup');
export const profileRestoreBtn = $<HTMLButtonElement>('btnProfileRestore');
export const profileCloseBtn = $<HTMLButtonElement>('btnProfileClose');
export const profileCancelBtn = $<HTMLButtonElement>('btnProfileCancel');
export const profileRestoreGoBtn = $<HTMLButtonElement>('btnProfileRestoreGo');
export const closeToTrayCheck = $<HTMLInputElement>('chkCloseToTray');
export const openAtLoginCheck = $<HTMLInputElement>('chkOpenAtLogin');
export const showHotkeyBtn = $<HTMLButtonElement>('btnShowHotkey');
export const showHotkeyClearBtn = $<HTMLButtonElement>('btnShowHotkeyClear');
export const recordPanelEl = $<HTMLElement>('recordPanel');
export const recordSourceEl = $<HTMLSelectElement>('recordSource');
export const recordSourceHintEl = $<HTMLElement>('recordSourceHint');
export const recordChannelEl = $<HTMLSelectElement>('recordChannel');
export const recordStatusEl = $<HTMLElement>('recordStatus');
export const recordHotkeyBtn = $<HTMLButtonElement>('btnRecordHotkey');
export const recordHotkeyClearBtn = $<HTMLButtonElement>('btnRecordHotkeyClear');
export const recordGoBtn = $<HTMLButtonElement>('btnRecordGo');
export const recordRefreshBtn = $<HTMLButtonElement>('btnRecordRefresh');
export const recordCloseBtn = $<HTMLButtonElement>('btnRecordClose');
export const recordBarEl = $<HTMLElement>('recordBar');
export const recordTimeEl = $<HTMLElement>('recordTime');
export const recordBarSourceEl = $<HTMLElement>('recordBarSource');
export const recordBarStopBtn = $<HTMLButtonElement>('btnRecordBarStop');
export const updateVersionEl = $<HTMLElement>('updateVersion');
export const updateStatusEl = $<HTMLElement>('updateStatus');
export const updateProgressEl = $<HTMLProgressElement>('updateProgress');
export const updateActionBtn = $<HTMLButtonElement>('btnUpdateAction');
export const diagnosticsBtn = $<HTMLButtonElement>('btnDiagnostics');
export const openLogBtn = $<HTMLButtonElement>('btnOpenLog');
export const sourceBtn = $<HTMLButtonElement>('btnSource');
export const diagStatusEl = $<HTMLElement>('diagStatus');
export const topBarPageEl = $<HTMLElement>('topBarPage');
export const soundsViewEl = $<HTMLElement>('soundsView');
export const deckViewEl = $<HTMLElement>('deckView');
export const routingViewEl = $<HTMLElement>('routingView');
export const extensionsViewEl = $<HTMLElement>('extensionsView');
export const settingsViewEl = $<HTMLElement>('settingsView');
export const themesViewEl = $<HTMLElement>('themesView');
export const navSoundsEl = $<HTMLButtonElement>('navSounds');
export const navDeckEl = $<HTMLButtonElement>('navDeck');
export const navThemesEl = $<HTMLButtonElement>('navThemes');
export const navRoutingEl = $<HTMLButtonElement>('navRouting');
export const navExtensionsEl = $<HTMLButtonElement>('navExtensions');
export const navSettingsEl = $<HTMLButtonElement>('navSettings');
export const libCountEl = $<HTMLElement>('libCount');
export const settingsLibraryCountEl = $<HTMLElement>('settingsLibraryCount');
export const addDialogEl = $<HTMLDialogElement>('addDialog');
export const addFilesBtn = $<HTMLButtonElement>('btnAddFiles');
export const addLinkBtn = $<HTMLButtonElement>('btnAddLink');
export const addLibraryBtn = $<HTMLButtonElement>('btnAddLibrary');
export const addRecordBtn = $<HTMLButtonElement>('btnAddRecord');
export const addCloseBtn = $<HTMLButtonElement>('btnAddClose');
export const sideRecordBtn = $<HTMLButtonElement>('btnSideRecord');
export const sideStopBtn = $<HTMLButtonElement>('btnSideStop');
export const sideCableStateEl = $<HTMLElement>('sideCableState');
export const sideCableDeviceEl = $<HTMLElement>('sideCableDevice');
export const sideMicStateEl = $<HTMLElement>('sideMicState');
export const navRouteDotEl = $<HTMLElement>('navRouteDot');
export const routeStatusPillEl = $<HTMLElement>('routeStatusPill');
export const routeStatusDotEl = $<HTMLElement>('routeStatusDot');
export const routeStatusTextEl = $<HTMLElement>('routeStatusText');
export const cableCheckStateEl = $<HTMLElement>('cableCheckState');
export const cableCheckIconEl = $<HTMLElement>('cableCheckIcon');
export const cableCheckBoardEl = $<HTMLElement>('cableCheckBoard');
export const cableCheckMicEl = $<HTMLElement>('cableCheckMic');
export const cableCheckBoardMarkEl = $<HTMLElement>('cableCheckBoardMark');
export const cableCheckMicMarkEl = $<HTMLElement>('cableCheckMicMark');
export const cableHelpTitleEl = $<HTMLElement>('cableHelpTitle');
export const cableStep1El = $<HTMLElement>('cableStep1');
export const cableStep2El = $<HTMLElement>('cableStep2');
export const cableStep3El = $<HTMLElement>('cableStep3');
export const cableInstallBtn = $<HTMLButtonElement>('btnCableInstall');
export const cableInstallStateEl = $<HTMLElement>('cableInstallState');
export const cableCreditEl = $<HTMLElement>('cableCredit');
export const cableSiteBtn = $<HTMLButtonElement>('btnCableSite');
export const micTransportCheck = $<HTMLInputElement>('chkMicTransport');

export const transportMicStateEl = $<HTMLElement>('transportMicState');
export const soundsVolumeEl = $<HTMLInputElement>('soundsVolume');
export const soundsVolumeOut = $<HTMLOutputElement>('outSounds');
export const routeMicVolumeEl = $<HTMLInputElement>('routeMicVolume');
export const routeMicVolumeOut = $<HTMLOutputElement>('outRouteMicVol');
export const routeSoundsVolumeEl = $<HTMLInputElement>('routeSoundsVolume');
export const routeSoundsVolumeOut = $<HTMLOutputElement>('outRouteSounds');
export const routeMasterVolumeEl = $<HTMLInputElement>('routeMasterVolume');
export const routeMasterVolumeOut = $<HTMLOutputElement>('outRouteMaster');

export const update = { state: null as UpdateState | null };

export function renderUpdateState(next: UpdateState): void {
  update.state = next;
  updateVersionEl.textContent = `Version ${next.currentVersion}`;
  const version = next.currentVersion.startsWith('v') ? next.currentVersion : `v${next.currentVersion}`;
  for (const label of document.querySelectorAll<HTMLElement>('.appVersion')) label.textContent = version;

  let message = 'Not checked yet.';
  let bad = false;
  if (next.status === 'unavailable')
    message = isWindows
      ? 'Updates are available in the installed app.'
      : 'This copy runs from the source tree. Update the checkout instead.';
  else if (next.status === 'checking') message = 'Checking for updates…';
  else if (next.status === 'available')
    message =
      next.mode === 'package'
        ? `Version ${next.availableVersion ?? 'new'} is out${next.asset ? ` as ${next.asset}` : ''}. Install it with: ${next.command ?? 'your package manager'}`
        : `Version ${next.availableVersion ?? 'new'} is available.`;
  else if (next.status === 'downloading') message = `Downloading ${next.progress}%…`;
  else if (next.status === 'ready') message = `Version ${next.availableVersion ?? 'new'} is ready. Restart to install.`;
  else if (next.status === 'up-to-date') message = "You're up to date.";
  else if (next.status === 'error') {
    bad = true;
    message = 'Could not check for updates. Try again in a moment.';
  }
  updateStatusEl.textContent = message;
  updateStatusEl.classList.toggle('bad', bad);
  updateStatusEl.title = next.error ?? '';

  updateProgressEl.hidden = next.status !== 'downloading';
  updateProgressEl.value = next.progress;

  if (next.status === 'available') {
    updateActionBtn.textContent = next.mode === 'package' ? 'Copy command and open release' : 'Download update';
    updateActionBtn.disabled = false;
  } else if (next.status === 'ready') {
    updateActionBtn.textContent = 'Restart and install';
    updateActionBtn.disabled = false;
  } else if (next.status === 'checking') {
    updateActionBtn.textContent = 'Checking…';
    updateActionBtn.disabled = true;
  } else if (next.status === 'downloading') {
    updateActionBtn.textContent = 'Downloading…';
    updateActionBtn.disabled = true;
  } else if (next.status === 'unavailable') {
    updateActionBtn.textContent = 'Updates unavailable';
    updateActionBtn.disabled = true;
  } else if (next.status === 'error') {
    updateActionBtn.textContent = 'Try again';
    updateActionBtn.disabled = false;
  } else {
    updateActionBtn.textContent = 'Check for updates';
    updateActionBtn.disabled = false;
  }
}

export async function copyDiagnostics(): Promise<void> {
  diagnosticsBtn.disabled = true;
  diagStatusEl.textContent = 'Collecting…';
  try {
    await refreshDevices();
    await window.api.copyDiagnostics(
      state.devices.map((device) => ({
        kind: device.kind,
        label: device.label,
        deviceId: device.deviceId,
      })),
    );
    diagStatusEl.textContent = 'Copied. Paste it into your message.';
    window.setTimeout(() => {
      if (diagStatusEl.textContent?.startsWith('Copied')) diagStatusEl.textContent = '';
    }, 6000);
  } catch (err) {
    diagStatusEl.textContent = `Could not copy: ${(err as Error).message}`;
  } finally {
    diagnosticsBtn.disabled = false;
  }
}

export type BaseViewName = 'sounds' | 'deck' | 'themes' | 'routing' | 'extensions' | 'settings';
export const EXTENSION_PANEL_VIEW_PREFIX = 'extension:';
export type ExtensionPanelViewName = `${typeof EXTENSION_PANEL_VIEW_PREFIX}${string}`;
export type ViewName = BaseViewName | ExtensionPanelViewName;

/** The view name for an extension panel page, for example extension:sidetone-camera-fx. */
export function extensionPanelView(id: string): ExtensionPanelViewName {
  return `${EXTENSION_PANEL_VIEW_PREFIX}${id}`;
}

/** The extension id in a panel view name, or null for a normal page. */
export function extensionPanelId(view: string): string | null {
  return view.startsWith(EXTENSION_PANEL_VIEW_PREFIX) ? view.slice(EXTENSION_PANEL_VIEW_PREFIX.length) : null;
}

const pageHeadByView = new WeakMap<HTMLElement, HTMLElement>();

function activeViewElement(view: ViewName): HTMLElement | null {
  if (view === 'sounds') return soundsViewEl;
  if (view === 'deck') return deckViewEl;
  if (view === 'routing') return routingViewEl;
  if (view === 'extensions') return extensionsViewEl;
  if (view === 'settings') return settingsViewEl;
  if (view === 'themes') return themesViewEl;
  const panelId = extensionPanelId(view);
  if (!panelId) return null;
  try {
    return document.querySelector<HTMLElement>(`[data-extension-panel-view="${panelId}"]`);
  } catch {
    return null;
  }
}

/** Clear or fill the window bar page slot for the active view. */
function syncTopBarPage(view: ViewName): void {
  if (!topBarPageEl) return;
  const themesMain = $<HTMLElement>('themePageMain');
  if (view === 'themes' && themesMain?.hidden) {
    topBarPageEl.replaceChildren();
    return;
  }
  const viewEl = activeViewElement(view);
  if (!viewEl) {
    topBarPageEl.replaceChildren();
    return;
  }
  let head = pageHeadByView.get(viewEl) ?? null;
  if (!head) {
    head = viewEl.querySelector<HTMLElement>('.pageHead');
    if (!head) {
      topBarPageEl.replaceChildren();
      return;
    }
    pageHeadByView.set(viewEl, head);
  }
  topBarPageEl.replaceChildren(head);
}

/** Refresh the window bar page header after a view or theme editor visibility change. */
export function refreshWindowBarHeader(): void {
  syncTopBarPage(state.view);
}

export function setView(view: ViewName): void {
  state.view = view;
  const panelId = extensionPanelId(view);
  soundsViewEl.hidden = view !== 'sounds';
  deckViewEl.hidden = view !== 'deck';
  routingViewEl.hidden = view !== 'routing';
  extensionsViewEl.hidden = view !== 'extensions';
  settingsViewEl.hidden = view !== 'settings';
  themesViewEl.hidden = view !== 'themes';
  for (const [name, button] of [
    ['sounds', navSoundsEl],
    ['deck', navDeckEl],
    ['themes', navThemesEl],
    ['routing', navRoutingEl],
    ['extensions', navExtensionsEl],
    ['settings', navSettingsEl],
  ] as [BaseViewName, HTMLButtonElement][]) {
    const active = name === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  viewHooks.extensionPanel?.(panelId);
  syncTopBarPage(view);
  if (view === 'themes') viewHooks.themes?.();
  if (view === 'routing') updateRouteSummary();
  if (view === 'extensions') viewHooks.extensions?.();
  if (view === 'settings') {
    settingsLibraryCountEl.textContent = `${state.lib.sounds.length} sound${state.lib.sounds.length === 1 ? '' : 's'}`;
  }
}

export function openAddDialog(): void {
  if (!addDialogEl.open) addDialogEl.showModal();
}

export function closeAddDialog(): void {
  if (addDialogEl.open) addDialogEl.close();
}

export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function syncVolumeControls(settings: Settings): void {
  const values: [HTMLInputElement, HTMLOutputElement, number][] = [
    [$<HTMLInputElement>('micVolume'), $<HTMLOutputElement>('outMicVol'), settings.micVolume],
    [routeMicVolumeEl, routeMicVolumeOut, settings.micVolume],
    [soundsVolumeEl, soundsVolumeOut, settings.soundsVolume],
    [routeSoundsVolumeEl, routeSoundsVolumeOut, settings.soundsVolume],
    [$<HTMLInputElement>('masterVolume'), $<HTMLOutputElement>('outMaster'), settings.masterVolume],
    [routeMasterVolumeEl, routeMasterVolumeOut, settings.masterVolume],
  ];
  for (const [input, output, value] of values) {
    input.value = String(value);
    output.textContent = percent(value);
  }
  micTransportCheck.checked = settings.micPassthrough;
  transportMicStateEl.textContent = settings.micPassthrough ? 'Live' : 'Off';
  transportMicStateEl.classList.toggle('on', settings.micPassthrough);
}

const toastTimers = new WeakMap<HTMLElement, Set<number>>();
const TOAST_OUT_MS = 260;

function trackToastTimer(node: HTMLElement, timer: number): void {
  let timers = toastTimers.get(node);
  if (!timers) {
    timers = new Set();
    toastTimers.set(node, timers);
  }
  timers.add(timer);
}

function clearToastTimers(node: HTMLElement): void {
  const timers = toastTimers.get(node);
  if (!timers) return;
  for (const timer of timers) window.clearTimeout(timer);
  toastTimers.delete(node);
}

function removeToastNow(node: HTMLElement): void {
  clearToastTimers(node);
  node.remove();
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Slide a toast out, then remove it and clean up every timer it owns. */
function dismissToast(node: HTMLElement): void {
  clearToastTimers(node);
  if (prefersReducedMotion()) {
    node.remove();
    return;
  }
  if (node.classList.contains('leaving')) return;
  // Start the collapse at the real toast height so the stack slides at once.
  const rect = node.getBoundingClientRect?.();
  if (rect && rect.height > 0) node.style.maxHeight = `${Math.ceil(rect.height)}px`;
  let gap = 8;
  try {
    const rawGap = parseFloat(getComputedStyle(toastsEl).rowGap || getComputedStyle(toastsEl).gap || '');
    if (Number.isFinite(rawGap) && rawGap >= 0) gap = rawGap;
  } catch {
    /* keep the stylesheet gap in tests and older engines */
  }
  if (typeof node.style.setProperty === 'function') node.style.setProperty('--toast-gap', `${gap}px`);
  node.classList.add('leaving');
  let finished = false;
  const finish = (): void => {
    if (finished) return;
    finished = true;
    node.removeEventListener('animationend', finish);
    clearToastTimers(node);
    node.remove();
  };
  node.addEventListener('animationend', finish);
  trackToastTimer(node, window.setTimeout(finish, TOAST_OUT_MS));
}

export function toast(message: string, bad = false, action?: { label: string; run: () => void }): void {
  const node = h('div', { class: bad ? 'toast bad' : 'toast' }, h('span', { class: 'toastText', text: message }));
  if (action) {
    node.append(
      h('button', {
        class: 'toastAction',
        type: 'button',
        text: action.label,
        onclick: () => {
          removeToastNow(node);
          action.run();
        },
      }),
    );
  }
  node.append(
    h('button', {
      class: 'toastClose',
      type: 'button',
      'aria-label': 'Close notification',
      title: 'Close notification',
      onclick: () => dismissToast(node),
    }),
  );
  toastLiveEl.textContent = message;
  toastsEl.append(node);
  const timer = window.setTimeout(() => dismissToast(node), action ? 9000 : bad ? 6000 : 3200);
  trackToastTimer(node, timer);
}

/** Drop open undo toasts after a restore; their delete token belongs to the old library. */
export function invalidateUndoToasts(): void {
  undoState.generation += 1;
  for (const node of [...toastsEl.querySelectorAll<HTMLElement>('.toast')]) {
    if (node.querySelector('.toastAction')) removeToastNow(node);
  }
}

export const emojiSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function firstGrapheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  for (const part of emojiSegmenter.segment(trimmed)) return part.segment;
  return '';
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  // Short clips need a decimal, otherwise a 0.6 s sped-up pad would read 0:00.
  if (seconds < 10) {
    const tenths = Math.max(0.1, Math.round(seconds * 10) / 10);
    const whole = Math.floor(tenths);
    return `0:${String(whole).padStart(2, '0')}.${Math.round((tenths - whole) * 10)}`;
  }
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** What the pad actually plays: trimmed portion at the current speed. */
export function playLength(sound: Sound): number {
  const duration = sound.duration || 0;
  if (!duration) return 0;
  const start = Math.max(0, Math.min(1, sound.trimStart));
  const end = Math.max(start, Math.min(1, sound.trimEnd));
  const speed = Math.max(0.25, Math.min(4, sound.speed || 1));
  return ((end - start) * duration) / speed;
}

export function updatePadDuration(sound: Sound): void {
  const meta = gridEl.querySelector(`.pad[data-id="${sound.id}"] .meta span:last-child`);
  if (!(meta instanceof HTMLElement)) return;
  meta.textContent = state.missing.has(sound.id)
    ? 'file missing'
    : sound.duration
      ? formatClock(playLength(sound))
      : '—';
  meta.title = sound.duration ? `Full file length ${formatClock(sound.duration)}` : '';
}

export function isTyping(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node) return false;
  const tag = node.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable;
}

// -------------------------------------------------------------------- saves

// The main process owns the library. This side only sends the objects that actually
// changed, so a save can never overwrite a sound that arrived from the folder watcher,
// an import or a link download in the meantime.
export const lastSent = {
  sounds: new Map<string, string>(),
  settings: '',
  scenes: '',
  collectionColors: '{}',
  tags: '',
};

export function cancelSaveTimer(): void {
  if (saveState.saveTimer === null) return;
  window.clearTimeout(saveState.saveTimer);
  saveState.saveTimer = null;
}

export function markLibrarySynced(): void {
  lastSent.sounds.clear();
  for (const sound of state.lib.sounds) lastSent.sounds.set(sound.id, JSON.stringify(sound));
  lastSent.settings = JSON.stringify(state.lib.settings);
  lastSent.scenes = JSON.stringify(state.lib.scenes);
  lastSent.collectionColors = JSON.stringify(state.lib.collectionColors ?? {});
  lastSent.tags = JSON.stringify(state.lib.tags ?? []);
}

export function save(): void {
  if (saveState.savesSuspended) return;
  cancelSaveTimer();
  saveState.saveTimer = window.setTimeout(() => {
    saveState.saveTimer = null;
    void flushSave();
  }, 220);
}

export async function flushSave(): Promise<void> {
  if (saveState.savesSuspended) return;
  if (saveState.flushing) {
    saveState.flushAgain = true;
    return;
  }
  saveState.flushing = true;
  try {
    let failures: string[] | null = null;
    const alive = new Set(state.lib.sounds.map((sound) => sound.id));

    for (const id of [...lastSent.sounds.keys()]) {
      if (alive.has(id)) continue;
      const result = await window.api.deleteSound(id);
      failures = result?.hotkeyFailures ?? failures;
      lastSent.sounds.delete(id);
    }

    for (const sound of state.lib.sounds) {
      const snapshot = JSON.stringify(sound);
      if (lastSent.sounds.get(sound.id) === snapshot) continue;
      const result = await window.api.patchSound(sound);
      failures = result?.hotkeyFailures ?? failures;
      lastSent.sounds.set(sound.id, snapshot);
    }

    const settings = JSON.stringify(state.lib.settings);
    if (settings !== lastSent.settings) {
      const result = await window.api.patchSettings(state.lib.settings);
      failures = result?.hotkeyFailures ?? failures;
      lastSent.settings = settings;
    }

    const scenes = JSON.stringify(state.lib.scenes);
    if (scenes !== lastSent.scenes) {
      const result = await window.api.setScenes(state.lib.scenes);
      failures = result?.hotkeyFailures ?? failures;
      lastSent.scenes = scenes;
    }

    const collectionColors = JSON.stringify(state.lib.collectionColors ?? {});
    if (collectionColors !== lastSent.collectionColors && typeof window.api.setCollectionColors === 'function') {
      const result = await window.api.setCollectionColors(state.lib.collectionColors ?? {});
      failures = result?.hotkeyFailures ?? failures;
      lastSent.collectionColors = collectionColors;
    }

    const tags = JSON.stringify(state.lib.tags ?? []);
    if (tags !== lastSent.tags) {
      const result = await window.api.setTags(state.lib.tags ?? []);
      failures = result?.hotkeyFailures ?? failures;
      lastSent.tags = tags;
    }

    if (failures) state.hotkeyFailures = failures;
  } catch (err) {
    toast(`Could not save: ${(err as Error).message}`, true);
  } finally {
    saveState.flushing = false;
    if (saveState.flushAgain) {
      saveState.flushAgain = false;
      void flushSave();
    }
  }
  renderStatus();
  renderGrid();
}

/** Synchronous last save when the window is unloading; async IPC would not finish. */
export function flushOnUnload(): void {
  if (saveState.savesSuspended) return;
  if (!saveState.libraryLoaded) return;
  try {
    const alive = new Set(state.lib.sounds.map((sound) => sound.id));
    const deletedIds = [...lastSent.sounds.keys()].filter((id) => !alive.has(id));
    const sounds = state.lib.sounds.filter((sound) => lastSent.sounds.get(sound.id) !== JSON.stringify(sound));
    window.api.flushSync({
      sounds,
      deletedIds,
      settings: state.lib.settings,
      scenes: state.lib.scenes,
      collectionColors: state.lib.collectionColors ?? {},
      tags: state.lib.tags ?? [],
    });
  } catch {
    /* the app is closing */
  }
}

/** Let any save that is already running finish before a profile replaces the library. */
export async function settleSaves(): Promise<void> {
  cancelSaveTimer();
  await flushSave();
  while (saveState.flushing) await new Promise((resolve) => window.setTimeout(resolve, 25));
}