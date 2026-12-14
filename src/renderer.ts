import { AudioEngine } from './audio.js';
import { mountDeck, type DeckPanel } from './deck.js';
import { analyzeChannels } from './loudness.js';
import { defaultSettings } from './types.js';
import type {
  BackupInfo,
  ImportResult,
  Library,
  LibraryImportTarget,
  LibraryPackInfo,
  LinkFormat,
  PlaybackMode,
  ProfileInfo,
  ProfileRestoreResult,
  RecordChannel,
  Settings,
  SortBy,
  Sound,
  SoundOutput,
  SpotifyMatch,
  SpotifyPreview,
  SpotifyTrack,
  TtsRequest,
  TtsVoice,
  UpdateState,
} from './types.js';

const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'webm']);
const CABLE_RE = /cable|vb-audio|voicemeeter|virtual|blackhole|loopback|soundflower|soundboard/i;
/** Narrower than CABLE_RE: only a real cable hides the install button. */
const CABLE_PRESENT_RE = /vb-?audio|vb-?cable|voicemeeter/i;
const isWindows = window.api.platform === 'win32';
const TTS_LINUX_HINT =
  'Sidetone uses espeak-ng on Linux. Install it with sudo apt install espeak-ng (Debian/Ubuntu) or sudo pacman -S espeak-ng (Arch).';

const engine = new AudioEngine(async (file) => {
  const data = await window.api.readAudio(file);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
});

/** The deck card in Settings; null until the window is ready to draw it. */
let deckPanel: DeckPanel | null = null;

const state = {
  lib: { version: 1, sounds: [], scenes: [], settings: defaultSettings() } as Library,
  devices: [] as MediaDeviceInfo[],
  view: 'sounds' as 'sounds' | 'deck' | 'routing' | 'settings',
  scene: 'all',
  query: '',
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

const peaks = new Map<string, Float32Array>();
const coverCache = new Map<string, string>();

/** Cover art is stored beside the library; load each file once per session. */
async function loadCover(file: string): Promise<string> {
  const known = coverCache.get(file);
  if (known !== undefined) return known;
  const data = await window.api.readCover(file);
  coverCache.set(file, data);
  return data;
}
let dragging: string | null = null;
let draggingScene: string | null = null;
let dismissPadMenu: (() => void) | null = null;
let pendingSceneSound: string | null = null;

window.addEventListener('error', (event) => {
  console.error(`uncaught error: ${event.message}`);
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason as { message?: string } | undefined;
  console.error(`unhandled rejection: ${reason?.message ?? String(event.reason)}`);
});

// ------------------------------------------------------------------ helpers

function h<K extends keyof HTMLElementTagNameMap>(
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

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const boardSel = $<HTMLSelectElement>('devBoard');
const monitorSel = $<HTMLSelectElement>('devMonitor');
const micSel = $<HTMLSelectElement>('devMic');
const searchInput = $<HTMLInputElement>('search');
const sortSel = $<HTMLSelectElement>('sort');
const gridEl = $<HTMLElement>('grid');
const emptyEl = $<HTMLElement>('empty');
const scenesEl = $<HTMLElement>('scenes');
const newCollectionBtn = $<HTMLButtonElement>('btnNewCollection');
const statusEl = $<HTMLElement>('statusText');
const voicesEl = $<HTMLElement>('voices');
const sideVoicesEl = $<HTMLElement>('sideVoices');
const editorEl = $<HTMLElement>('editor');
const appShellEl = document.querySelector<HTMLElement>('.appShell') as HTMLElement;
const toastsEl = $<HTMLElement>('toasts');
const metaEl = $<HTMLElement>('libMeta');
const routeSummaryEl = $<HTMLElement>('routeSummary');
const routeDotEl = $<HTMLElement>('routeDot');
const warningEl = $<HTMLElement>('deviceWarning');
const ttsPanelEl = $<HTMLElement>('ttsPanel');
const ttsTextEl = $<HTMLTextAreaElement>('ttsText');
const ttsVoiceEl = $<HTMLSelectElement>('ttsVoice');
const ttsRateEl = $<HTMLInputElement>('ttsRate');
const ttsRateOut = $<HTMLOutputElement>('outTtsRate');
const ttsVoiceHintEl = $<HTMLElement>('ttsVoiceHint');
const linkPanelEl = $<HTMLElement>('linkPanel');
const linkUrlEl = $<HTMLInputElement>('linkUrl');
const linkFormatEl = $<HTMLSelectElement>('linkFormat');
const linkStatusEl = $<HTMLElement>('linkStatus');
const linkPreviewEl = $<HTMLElement>('linkPreview');
const linkPreviewTitleEl = $<HTMLElement>('linkPreviewTitle');
const linkPreviewMetaEl = $<HTMLElement>('linkPreviewMeta');
const linkSuccessEl = $<HTMLElement>('linkSuccess');
const linkSuccessTitleEl = $<HTMLElement>('linkSuccessTitle');
const linkSuccessMetaEl = $<HTMLElement>('linkSuccessMeta');
const linkDoneButton = $<HTMLButtonElement>('btnLinkDone');
const spotifyBlockEl = $<HTMLElement>('spotifyBlock');
const spotifyCoverEl = $<HTMLImageElement>('spotifyCover');
const spotifyNameEl = $<HTMLElement>('spotifyName');
const spotifyMetaEl = $<HTMLElement>('spotifyMeta');
const spotifyListEl = $<HTMLElement>('spotifyList');
const spotifyCountEl = $<HTMLElement>('spotifyCount');
const selectBtn = $<HTMLButtonElement>('btnSelect');
const selectionBarEl = $<HTMLElement>('selectionBar');
const selectionCountEl = $<HTMLElement>('selectionCount');
const deleteSelectedBtn = $<HTMLButtonElement>('btnDeleteSelected');
const exportSelectedBtn = $<HTMLButtonElement>('btnExportSelected');
const favoriteSelectedBtn = $<HTMLButtonElement>('btnFavoriteSelected');
const bulkCollectionEl = $<HTMLSelectElement>('bulkCollection');
const clearSelectionBtn = $<HTMLButtonElement>('btnClearSelection');
const panicBtn = $<HTMLButtonElement>('btnPanic');
const panicClearBtn = $<HTMLButtonElement>('btnPanicClear');
const micMeterEl = $<HTMLElement>('micMeter');
const micMeterFillEl = $<HTMLElement>('micMeterFill');
const duckCheck = $<HTMLInputElement>('chkDuck');
const duckThresholdEl = $<HTMLInputElement>('duckThreshold');
const duckAmountEl = $<HTMLInputElement>('duckAmount');
const duckThresholdOut = $<HTMLOutputElement>('outDuckThreshold');
const duckAmountOut = $<HTMLOutputElement>('outDuckAmount');
const duckHintEl = $<HTMLElement>('duckHint');
const packPanelEl = $<HTMLElement>('packPanel');
const packSummaryEl = $<HTMLElement>('packSummary');
const packModeEl = $<HTMLSelectElement>('packMode');
const packTargetRowEl = $<HTMLElement>('packTargetRow');
const packTargetEl = $<HTMLSelectElement>('packTarget');
const packNewCollectionEl = $<HTMLInputElement>('packNewCollection');
const packStatusEl = $<HTMLElement>('packStatus');
const exportBtn = $<HTMLButtonElement>('btnExport');
const importBtn = $<HTMLButtonElement>('btnImport');
const packCloseBtn = $<HTMLButtonElement>('btnPackClose');
const packCancelBtn = $<HTMLButtonElement>('btnPackCancel');
const packImportBtn = $<HTMLButtonElement>('btnPackImport');
const backupPanelEl = $<HTMLElement>('backupPanel');
const backupListEl = $<HTMLElement>('backupList');
const backupStatusEl = $<HTMLElement>('backupStatus');
const backupsBtn = $<HTMLButtonElement>('btnBackups');
const backupCloseBtn = $<HTMLButtonElement>('btnBackupClose');
const backupFolderBtn = $<HTMLButtonElement>('btnBackupFolder');
const profilePanelEl = $<HTMLElement>('profilePanel');
const profileSummaryEl = $<HTMLElement>('profileSummary');
const profileWarningsEl = $<HTMLElement>('profileWarnings');
const profileStatusEl = $<HTMLElement>('profileStatus');
const profileBackupBtn = $<HTMLButtonElement>('btnProfileBackup');
const profileRestoreBtn = $<HTMLButtonElement>('btnProfileRestore');
const profileCloseBtn = $<HTMLButtonElement>('btnProfileClose');
const profileCancelBtn = $<HTMLButtonElement>('btnProfileCancel');
const profileRestoreGoBtn = $<HTMLButtonElement>('btnProfileRestoreGo');
const closeToTrayCheck = $<HTMLInputElement>('chkCloseToTray');
const openAtLoginCheck = $<HTMLInputElement>('chkOpenAtLogin');
const showHotkeyBtn = $<HTMLButtonElement>('btnShowHotkey');
const showHotkeyClearBtn = $<HTMLButtonElement>('btnShowHotkeyClear');
const recordPanelEl = $<HTMLElement>('recordPanel');
const recordSourceEl = $<HTMLSelectElement>('recordSource');
const recordSourceHintEl = $<HTMLElement>('recordSourceHint');
const recordChannelEl = $<HTMLSelectElement>('recordChannel');
const recordStatusEl = $<HTMLElement>('recordStatus');
const recordHotkeyBtn = $<HTMLButtonElement>('btnRecordHotkey');
const recordHotkeyClearBtn = $<HTMLButtonElement>('btnRecordHotkeyClear');
const recordGoBtn = $<HTMLButtonElement>('btnRecordGo');
const recordRefreshBtn = $<HTMLButtonElement>('btnRecordRefresh');
const recordCloseBtn = $<HTMLButtonElement>('btnRecordClose');
const recordBarEl = $<HTMLElement>('recordBar');
const recordTimeEl = $<HTMLElement>('recordTime');
const recordBarSourceEl = $<HTMLElement>('recordBarSource');
const recordBarStopBtn = $<HTMLButtonElement>('btnRecordBarStop');
const updateVersionEl = $<HTMLElement>('updateVersion');
const updateStatusEl = $<HTMLElement>('updateStatus');
const updateProgressEl = $<HTMLProgressElement>('updateProgress');
const updateActionBtn = $<HTMLButtonElement>('btnUpdateAction');
const diagnosticsBtn = $<HTMLButtonElement>('btnDiagnostics');
const openLogBtn = $<HTMLButtonElement>('btnOpenLog');
const sourceBtn = $<HTMLButtonElement>('btnSource');
const diagStatusEl = $<HTMLElement>('diagStatus');
const soundsViewEl = $<HTMLElement>('soundsView');
const deckViewEl = $<HTMLElement>('deckView');
const routingViewEl = $<HTMLElement>('routingView');
const settingsViewEl = $<HTMLElement>('settingsView');
const navSoundsEl = $<HTMLButtonElement>('navSounds');
const navDeckEl = $<HTMLButtonElement>('navDeck');
const navRoutingEl = $<HTMLButtonElement>('navRouting');
const navSettingsEl = $<HTMLButtonElement>('navSettings');
const libCountEl = $<HTMLElement>('libCount');
const settingsLibraryCountEl = $<HTMLElement>('settingsLibraryCount');
const addDialogEl = $<HTMLDialogElement>('addDialog');
const addFilesBtn = $<HTMLButtonElement>('btnAddFiles');
const addLinkBtn = $<HTMLButtonElement>('btnAddLink');
const addLibraryBtn = $<HTMLButtonElement>('btnAddLibrary');
const addRecordBtn = $<HTMLButtonElement>('btnAddRecord');
const addCloseBtn = $<HTMLButtonElement>('btnAddClose');
const sideRecordBtn = $<HTMLButtonElement>('btnSideRecord');
const sideStopBtn = $<HTMLButtonElement>('btnSideStop');
const sideCableStateEl = $<HTMLElement>('sideCableState');
const sideCableDeviceEl = $<HTMLElement>('sideCableDevice');
const sideMicStateEl = $<HTMLElement>('sideMicState');
const navRouteDotEl = $<HTMLElement>('navRouteDot');
const routeStatusPillEl = $<HTMLElement>('routeStatusPill');
const routeStatusDotEl = $<HTMLElement>('routeStatusDot');
const routeStatusTextEl = $<HTMLElement>('routeStatusText');
const cableCheckStateEl = $<HTMLElement>('cableCheckState');
const cableCheckIconEl = $<HTMLElement>('cableCheckIcon');
const cableCheckBoardEl = $<HTMLElement>('cableCheckBoard');
const cableCheckMicEl = $<HTMLElement>('cableCheckMic');
const cableCheckBoardMarkEl = $<HTMLElement>('cableCheckBoardMark');
const cableCheckMicMarkEl = $<HTMLElement>('cableCheckMicMark');
const cableHelpTitleEl = $<HTMLElement>('cableHelpTitle');
const cableStep1El = $<HTMLElement>('cableStep1');
const cableStep2El = $<HTMLElement>('cableStep2');
const cableStep3El = $<HTMLElement>('cableStep3');
const cableInstallBtn = $<HTMLButtonElement>('btnCableInstall');
const cableInstallStateEl = $<HTMLElement>('cableInstallState');
const cableCreditEl = $<HTMLElement>('cableCredit');
const cableSiteBtn = $<HTMLButtonElement>('btnCableSite');
const micTransportCheck = $<HTMLInputElement>('chkMicTransport');

let cableInstallBusy = false;
let cableInstallDone = false;
const transportMicStateEl = $<HTMLElement>('transportMicState');
const soundsVolumeEl = $<HTMLInputElement>('soundsVolume');
const soundsVolumeOut = $<HTMLOutputElement>('outSounds');
const routeMicVolumeEl = $<HTMLInputElement>('routeMicVolume');
const routeMicVolumeOut = $<HTMLOutputElement>('outRouteMicVol');
const routeSoundsVolumeEl = $<HTMLInputElement>('routeSoundsVolume');
const routeSoundsVolumeOut = $<HTMLOutputElement>('outRouteSounds');
const routeMasterVolumeEl = $<HTMLInputElement>('routeMasterVolume');
const routeMasterVolumeOut = $<HTMLOutputElement>('outRouteMaster');

let updateState: UpdateState | null = null;

function renderUpdateState(next: UpdateState): void {
  updateState = next;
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

async function copyDiagnostics(): Promise<void> {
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

type ViewName = 'sounds' | 'deck' | 'routing' | 'settings';

function setView(view: ViewName): void {
  state.view = view;
  soundsViewEl.hidden = view !== 'sounds';
  deckViewEl.hidden = view !== 'deck';
  routingViewEl.hidden = view !== 'routing';
  settingsViewEl.hidden = view !== 'settings';
  for (const [name, button] of [
    ['sounds', navSoundsEl],
    ['deck', navDeckEl],
    ['routing', navRoutingEl],
    ['settings', navSettingsEl],
  ] as [ViewName, HTMLButtonElement][]) {
    const active = name === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (view === 'routing') updateRouteSummary();
  if (view === 'settings') settingsLibraryCountEl.textContent = `${state.lib.sounds.length} sound${state.lib.sounds.length === 1 ? '' : 's'}`;
}

function openAddDialog(): void {
  if (!addDialogEl.open) addDialogEl.showModal();
}

function closeAddDialog(): void {
  if (addDialogEl.open) addDialogEl.close();
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function syncVolumeControls(settings: Settings): void {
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

function toast(message: string, bad = false, action?: { label: string; run: () => void }): void {
  const node = h('div', { class: bad ? 'toast bad' : 'toast' }, h('span', { class: 'toastText', text: message }));
  if (action) {
    node.append(
      h('button', {
        class: 'toastAction',
        text: action.label,
        onclick: () => {
          node.remove();
          action.run();
        },
      }),
    );
  }
  toastsEl.append(node);
  window.setTimeout(() => node.remove(), action ? 9000 : bad ? 6000 : 3200);
}

const emojiSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function firstGrapheme(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  for (const part of emojiSegmenter.segment(trimmed)) return part.segment;
  return '';
}

function formatClock(seconds: number): string {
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
function playLength(sound: Sound): number {
  const duration = sound.duration || 0;
  if (!duration) return 0;
  const start = Math.max(0, Math.min(1, sound.trimStart));
  const end = Math.max(start, Math.min(1, sound.trimEnd));
  const speed = Math.max(0.25, Math.min(4, sound.speed || 1));
  return ((end - start) * duration) / speed;
}

function updatePadDuration(sound: Sound): void {
  const meta = gridEl.querySelector(`.pad[data-id="${sound.id}"] .meta span:last-child`);
  if (!(meta instanceof HTMLElement)) return;
  meta.textContent = state.missing.has(sound.id)
    ? 'file missing'
    : sound.duration
      ? formatClock(playLength(sound))
      : '—';
  meta.title = sound.duration ? `Full file length ${formatClock(sound.duration)}` : '';
}

function isTyping(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node) return false;
  const tag = node.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable;
}

// -------------------------------------------------------------------- saves

// The main process owns the library. This side only sends the objects that actually
// changed, so a save can never overwrite a sound that arrived from the folder watcher,
// an import or a link download in the meantime.
const lastSent = {
  sounds: new Map<string, string>(),
  settings: '',
  scenes: '',
};

let saveTimer: number | null = null;
let flushing = false;
let flushAgain = false;
let libraryLoaded = false;
let savesSuspended = false;
let profileBusy = false;

function markLibrarySynced(): void {
  lastSent.sounds.clear();
  for (const sound of state.lib.sounds) lastSent.sounds.set(sound.id, JSON.stringify(sound));
  lastSent.settings = JSON.stringify(state.lib.settings);
  lastSent.scenes = JSON.stringify(state.lib.scenes);
}

function save(): void {
  if (savesSuspended) return;
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void flushSave();
  }, 220);
}

async function flushSave(): Promise<void> {
  if (savesSuspended) return;
  if (flushing) {
    flushAgain = true;
    return;
  }
  flushing = true;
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

    if (failures) state.hotkeyFailures = failures;
  } catch (err) {
    toast(`Could not save: ${(err as Error).message}`, true);
  } finally {
    flushing = false;
    if (flushAgain) {
      flushAgain = false;
      void flushSave();
    }
  }
  renderStatus();
  renderGrid();
}

/** Synchronous last save when the window is unloading; async IPC would not finish. */
function flushOnUnload(): void {
  if (savesSuspended) return;
  if (!libraryLoaded) return;
  try {
    const alive = new Set(state.lib.sounds.map((sound) => sound.id));
    const deletedIds = [...lastSent.sounds.keys()].filter((id) => !alive.has(id));
    const sounds = state.lib.sounds.filter((sound) => lastSent.sounds.get(sound.id) !== JSON.stringify(sound));
    window.api.flushSync({ sounds, deletedIds, settings: state.lib.settings, scenes: state.lib.scenes });
  } catch {
    /* the app is closing */
  }
}

/** Let any save that is already running finish before a profile replaces the library. */
async function settleSaves(): Promise<void> {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  await flushSave();
  while (flushing) await new Promise((resolve) => window.setTimeout(resolve, 25));
}

// ------------------------------------------------------------------ devices

function resolveId(kind: MediaDeviceKind, id: string, label: string): string {
  // "default" and "communications" are enumerateDevices pseudo-IDs. Web Audio's
  // setSinkId wants an empty string for the system default, so never persist those.
  const normalized = id === 'default' || id === 'communications' ? '' : id;
  if (!normalized) return '';
  const devices = state.devices.filter((device) => device.kind === kind && device.deviceId);
  if (!devices.length) return normalized;
  if (devices.some((device) => device.deviceId === normalized)) return normalized;
  if (label) {
    const byLabel = devices.find((device) => device.label === label);
    const byLabelId = byLabel?.deviceId;
    if (byLabelId && byLabelId !== 'default' && byLabelId !== 'communications') return byLabelId;
  }
  return '';
}

function effectiveSettings(): Settings {
  const settings = state.lib.settings;
  const board = state.devices.find((d) => d.kind === 'audiooutput' && d.deviceId === resolveId('audiooutput', settings.boardDeviceId, settings.boardDeviceLabel));
  const monitor = state.devices.find((d) => d.kind === 'audiooutput' && d.deviceId === resolveId('audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel));
  const mic = state.devices.find((d) => d.kind === 'audioinput' && d.deviceId === resolveId('audioinput', settings.micDeviceId, settings.micDeviceLabel));
  return {
    ...settings,
    boardDeviceId: resolveId('audiooutput', settings.boardDeviceId, settings.boardDeviceLabel),
    boardDeviceLabel: board?.label ?? settings.boardDeviceLabel,
    monitorDeviceId: resolveId('audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel),
    monitorDeviceLabel: monitor?.label ?? settings.monitorDeviceLabel,
    micDeviceId: resolveId('audioinput', settings.micDeviceId, settings.micDeviceLabel),
    micDeviceLabel: mic?.label ?? settings.micDeviceLabel,
  };
}

function adoptResolvedDevices(): void {
  const settings = state.lib.settings;
  const effective = effectiveSettings();
  let changed = false;
  const adopt = (
    idKey: 'boardDeviceId' | 'monitorDeviceId' | 'micDeviceId',
    labelKey: 'boardDeviceLabel' | 'monitorDeviceLabel' | 'micDeviceLabel',
  ): void => {
    if (settings[idKey] === 'default' || settings[idKey] === 'communications') {
      settings[idKey] = '';
      changed = true;
    }
    const id = effective[idKey];
    const label = effective[labelKey];
    if (!id) return;
    if (settings[idKey] !== id) {
      settings[idKey] = id;
      changed = true;
    }
    if (label && settings[labelKey] !== label) {
      settings[labelKey] = label;
      changed = true;
    }
  };
  adopt('boardDeviceId', 'boardDeviceLabel');
  adopt('monitorDeviceId', 'monitorDeviceLabel');
  adopt('micDeviceId', 'micDeviceLabel');
  if (changed) save();
}

/**
 * Windows gives a freshly installed cable a new id and, after the restart that
 * finishes the driver, a new name: "Speakers (VB-Audio Virtual Cable)" becomes
 * "CABLE Input (VB-Audio Virtual Cable)". When the saved soundboard device is
 * gone but it was a cable, keep the soundboard on the cable instead of falling
 * back to the system default.
 */
function recoverCableOutput(): void {
  if (!isWindows || boardSel.value) return;
  if (!CABLE_PRESENT_RE.test(state.lib.settings.boardDeviceLabel ?? '')) return;
  const cable = cableOutput();
  if (!cable) return;
  state.lib.settings.boardDeviceId = cable.deviceId;
  state.lib.settings.boardDeviceLabel = cable.label;
  boardSel.value = cable.deviceId;
  save();
  toast(`Sidetone output → ${cable.label}`);
}

function fillSelect(select: HTMLSelectElement, kind: MediaDeviceKind, id: string, label: string): void {
  const devices = state.devices.filter(
    (device) =>
      device.kind === kind &&
      device.deviceId &&
      device.deviceId !== 'default' &&
      device.deviceId !== 'communications',
  );
  select.replaceChildren();
  select.append(h('option', { value: '', text: kind === 'audioinput' ? 'System default microphone' : 'System default output' }));
  const seen = new Set<string>();
  for (const device of devices) {
    if (seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    select.append(h('option', { value: device.deviceId, text: device.label || 'Unnamed device' }));
  }
  select.value = resolveId(kind, id, label);
}

function findCable(devices: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  return devices.find(
    (device) => device.kind === 'audiooutput' && device.deviceId && CABLE_RE.test(device.label),
  );
}

function cableOutput(): MediaDeviceInfo | undefined {
  return findCable(state.devices);
}

function selectCable(cable: MediaDeviceInfo): void {
  state.lib.settings.boardDeviceId = cable.deviceId;
  state.lib.settings.boardDeviceLabel = cable.label;
  boardSel.value = cable.deviceId;
  save();
  void applyRouting(true);
}

/**
 * Chromium lists a new PulseAudio sink a moment after pactl makes it, so the
 * list right after the call can still be empty. Poll the device list, then
 * refresh the panel once when the sink shows up.
 */
async function refreshUntilCable(): Promise<MediaDeviceInfo | undefined> {
  const deadline = Date.now() + 3000;
  for (;;) {
    const cable = findCable(await navigator.mediaDevices.enumerateDevices());
    if (cable) {
      await refreshDevices();
      return cableOutput() ?? cable;
    }
    if (Date.now() >= deadline) return undefined;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/**
 * The install button shows while no cable is present. After a Windows run it
 * stays away for this session: the vendor's setup removes a cable it finds, so a
 * second press would undo the first.
 */
function updateCableCard(): void {
  const settings = state.lib.settings;
  const outputs = state.devices.filter((device) => device.kind === 'audiooutput');
  // Chromium can list the outputs without names while the page starts. Only
  // then, use the saved names: a cable that was removed must not keep the
  // install button hidden for good.
  const named = outputs.map((device) => device.label).filter(Boolean);
  const labels = named.length ? named : [settings.boardDeviceLabel, settings.monitorDeviceLabel];
  const present = labels.some((label) => (isWindows ? CABLE_PRESENT_RE : /soundboard/i).test(label));
  const onCable = present && CABLE_RE.test(boardSel.selectedOptions[0]?.text ?? '');
  const micName = isWindows ? 'CABLE Output' : 'Monitor of Soundboard';

  // Once the cable is there, the card moves on to the steps that are left.
  cableHelpTitleEl.textContent = present ? 'Cable ready' : 'First time with a cable?';
  if (present) {
    cableStep1El.textContent = onCable
      ? '1. Sounds go to your cable.'
      : '1. Press Use cable to pick your cable.';
    cableStep2El.textContent = `2. Set Discord's mic to ${micName}.`;
    cableStep3El.textContent = '3. Play a sound to test.';
  } else {
    cableStep1El.textContent = isWindows
      ? '1. Install VB-CABLE and reboot if it asks.'
      : '1. Press Create audio sink.';
    cableStep2El.textContent = '2. Pick your cable as the Sidetone output.';
    cableStep3El.textContent = `3. Set Discord's mic to ${micName}.`;
  }

  const show = !present && !cableInstallDone;
  cableInstallBtn.hidden = !show;
  cableInstallBtn.textContent = isWindows ? 'Install VB-CABLE' : 'Create audio sink';
  // The vendor's licence asks for these two lines, including after the install.
  cableCreditEl.hidden = !isWindows;
  cableInstallBtn.disabled = cableInstallBusy;
}

async function installCable(): Promise<void> {
  if (cableInstallBusy) return;
  cableInstallBusy = true;
  cableInstallStateEl.hidden = false;
  cableInstallStateEl.textContent = isWindows ? 'Downloading VB-CABLE…' : 'Creating the Soundboard sink…';
  updateCableCard();
  try {
    if (!isWindows) {
      const made = await window.api.createCableSink();
      cableInstallStateEl.textContent = made.message;
      if (!made.ok) return;
      const sink = await refreshUntilCable();
      if (sink) {
        selectCable(sink);
        cableInstallStateEl.textContent = 'The Soundboard sink is ready and selected.';
      } else {
        // Chromium keeps an old device list if PulseAudio restarted under it.
        cableInstallStateEl.textContent = 'The Soundboard sink is ready. Restart Sidetone if it does not appear.';
      }
      return;
    }
    const result = await window.api.installVbCable();
    if (!result.ok) {
      cableInstallStateEl.textContent = result.message;
      return;
    }
    cableInstallDone = true;
    await refreshDevices();
    const cable = cableOutput();
    if (!cable) {
      cableInstallStateEl.textContent = 'Restart Windows to finish the VB-CABLE install.';
      return;
    }
    selectCable(cable);
    cableInstallStateEl.textContent = "VB-CABLE is installed and selected. Set Discord's mic to CABLE Output.";
  } catch (err) {
    cableInstallStateEl.textContent = (err as Error).message;
  } finally {
    cableInstallBusy = false;
    updateCableCard();
  }
}

async function refreshDevices(): Promise<void> {
  try {
    state.devices = await navigator.mediaDevices.enumerateDevices();
  } catch (err) {
    state.devices = [];
    toast(`Could not list audio devices: ${(err as Error).message}`, true);
  }
  const settings = state.lib.settings;
  fillSelect(boardSel, 'audiooutput', settings.boardDeviceId, settings.boardDeviceLabel);
  fillSelect(monitorSel, 'audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel);
  fillSelect(micSel, 'audioinput', settings.micDeviceId, settings.micDeviceLabel);
  adoptResolvedDevices();
  recoverCableOutput();
  if (!recordPanelEl.hidden) fillRecordSources();
  await engine.applySinks(effectiveSettings());
  updateRouteSummary();
  updateWarning();
}

function updateRouteSummary(): void {
  const settings = state.lib.settings;
  const boardName = boardSel.selectedOptions[0]?.text ?? 'System default';
  const monitorName = monitorSel.selectedOptions[0]?.text ?? 'System default';
  const parts = [`Sounds → ${boardName}`, `You → ${monitorName}`];
  if (settings.micPassthrough) parts.push('mic through');
  routeSummaryEl.textContent = parts.join('  ·  ');
  const selectedOutput = boardSel.value;
  const cable = !!selectedOutput && CABLE_RE.test(boardName);
  routeDotEl.classList.toggle('ok', cable);
  navRouteDotEl.classList.toggle('ok', cable);
  routeStatusDotEl.classList.toggle('ok', cable);
  routeStatusPillEl.classList.toggle('ok', cable);
  routeStatusTextEl.textContent = cable ? 'Cable connected' : state.devices.length ? 'No cable selected' : 'Checking devices…';

  // The sidebar card reports what is actually selected, not a guess.
  sideCableStateEl.textContent = cable ? 'Cable connected' : selectedOutput ? 'Output selected' : 'System default output';
  const sideDetail = selectedOutput ? boardName : 'Pick a virtual cable';
  sideCableDeviceEl.textContent = sideDetail;
  sideCableDeviceEl.title = sideDetail;

  cableCheckStateEl.textContent = cable ? 'Looks good' : 'Needs a cable';
  cableCheckIconEl.textContent = cable ? '✓' : '!';
  cableCheckIconEl.classList.toggle('successIcon', cable);
  cableCheckIconEl.classList.toggle('warnIcon', !cable);
  cableCheckBoardMarkEl.textContent = cable ? '✓' : '•';
  cableCheckBoardEl.textContent = cable
    ? `Sidetone output → ${boardName}`
    : `Sidetone output → ${boardName} (pick your cable)`;
  cableCheckMicMarkEl.textContent = settings.micPassthrough ? '✓' : '•';
  cableCheckMicEl.textContent = settings.micPassthrough
    ? 'Mic passthrough → on'
    : 'Mic stays on your own microphone only';

  updateCableCard();

  settingsLibraryCountEl.textContent = `${state.lib.sounds.length} sound${state.lib.sounds.length === 1 ? '' : 's'}`;
}

function updateWarning(): void {
  const boardName = boardSel.selectedOptions[0]?.text ?? '';
  const problems: string[] = [];

  if (!engine.supportsSinkSelection) {
    problems.push('This Chromium build cannot select audio outputs, so everything plays on your system default device.');
  }
  if (!boardSel.value) {
    problems.push('The soundboard is on your system default output — most voice-chat apps will not hear it. Pick your virtual cable as the Sidetone output.');
  } else if (!CABLE_RE.test(boardName)) {
    problems.push(`Sounds and mic are being sent to "${boardName}". If that is a speaker, use headphones to avoid feedback; if it is a cable, you are all set.`);
  }

  warningEl.hidden = problems.length === 0;
  warningEl.textContent = problems.join(' ');
}

async function applyRouting(restartMic = false): Promise<void> {
  const effective = effectiveSettings();
  await engine.applySinks(effective);
  engine.setLevels(effective);
  if (state.lib.settings.micPassthrough) {
    if (restartMic) await engine.startMic(effective.micDeviceId);
  }
  updateRouteSummary();
  updateWarning();
}

async function enableMic(): Promise<void> {
  engine.setLevels(effectiveSettings());
  const ok = await engine.startMic(effectiveSettings().micDeviceId);
  if (ok) state.lib.settings.micPassthrough = true;
  else state.lib.settings.micPassthrough = false;
  ($<HTMLInputElement>('chkPassthrough')).checked = state.lib.settings.micPassthrough;
  save();
  refreshControls();
  updateWarning();
}

async function disableMic(): Promise<void> {
  engine.stopMic();
  state.lib.settings.micPassthrough = false;
  save();
  refreshControls();
  updateWarning();
}

// ------------------------------------------------------------------- render

function sortList(list: Sound[], sortBy: SortBy): Sound[] {
  if (sortBy === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  } else if (sortBy === 'newest') {
    list.sort((a, b) => b.createdAt - a.createdAt);
  } else if (sortBy === 'plays') {
    list.sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0) || a.name.localeCompare(b.name));
  } else if (sortBy === 'manual') {
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }
  return list;
}

/** Case- and accent-insensitive text, so "cafe" finds "Café". */
function foldSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function visibleSounds(): Sound[] {
  const tokens = foldSearch(state.query)
    .split(/\s+/)
    .filter(Boolean);
  const filtered = state.lib.sounds.filter((sound) => {
    if (state.scene === 'favorites' && !sound.favorite) return false;
    if (state.scene !== 'all' && state.scene !== 'favorites' && sound.scene !== state.scene) return false;
    return true;
  });
  const sortBy = state.lib.settings.sortBy;
  if (!tokens.length) return sortList(filtered, sortBy);

  // Every word must appear somewhere, in any order. Pads whose name contains all the
  // words come first, then names with some of them, then scene/emoji/hotkey matches.
  const buckets: Sound[][] = [[], [], []];
  for (const sound of filtered) {
    const name = foldSearch(sound.name);
    const rest = foldSearch(`${sound.scene} ${sound.emoji} ${sound.hotkey}`);
    let nameHits = 0;
    let found = 0;
    for (const token of tokens) {
      if (name.includes(token)) {
        nameHits += 1;
        found += 1;
      } else if (rest.includes(token)) {
        found += 1;
      }
    }
    if (found !== tokens.length) continue;
    const rank = nameHits === tokens.length ? 0 : nameHits > 0 ? 1 : 2;
    buckets[rank].push(sound);
  }
  return buckets.flatMap((bucket) => sortList(bucket, sortBy));
}

const measuring = new Set<string>();
let preloadTimer: number | null = null;

/** Measure each file once, in the background, so loudness matching is ready on first play. */
async function measureLoudness(sound: Sound): Promise<void> {
  if (sound.lufs !== undefined && sound.peak !== undefined) return;
  if (measuring.has(sound.id)) return;
  measuring.add(sound.id);
  try {
    const buffer = await engine.getBuffer(sound, 'board');
    if (!buffer || buffer.duration > 600) return;
    const channels: Float32Array[] = [];
    for (let index = 0; index < buffer.numberOfChannels; index += 1) channels.push(buffer.getChannelData(index));
    const result = analyzeChannels(channels, buffer.sampleRate);
    if (!Number.isFinite(result.lufs)) return;
    sound.lufs = Math.round(result.lufs * 10) / 10;
    sound.peak = Math.round(result.peak * 10000) / 10000;
    save();
  } finally {
    measuring.delete(sound.id);
  }
}

function schedulePreload(): void {
  if (preloadTimer !== null) window.clearTimeout(preloadTimer);
  preloadTimer = window.setTimeout(() => {
    preloadTimer = null;
    void preloadVisible();
  }, 350);
}

async function preloadVisible(): Promise<void> {
  const sounds = visibleSounds().slice(0, 30);
  if (!sounds.length) return;
  const started = performance.now();
  let warmed = 0;
  try {
    for (const sound of sounds) {
      warmed += await engine.preload([sound]);
      await measureLoudness(sound);
    }
  } catch {
    /* warm-up is best effort */
  }
  if (warmed) {
    console.log(`preload: warmed ${warmed} of ${sounds.length} visible pads in ${Math.round(performance.now() - started)} ms`);
  }
}

function nextOrder(): number {
  return state.lib.sounds.reduce((max, sound) => Math.max(max, sound.order ?? 0), -1) + 1;
}

/** Every sound that enters the app gets a manual-order slot at the end. */
function adoptSound(sound: Sound): void {
  if (state.lib.sounds.some((entry) => entry.id === sound.id)) return;
  sound.order = nextOrder();
  state.lib.sounds.push(sound);
}

function clearDropMarks(): void {
  for (const node of gridEl.querySelectorAll('.pad.dropBefore, .pad.dropAfter')) {
    node.classList.remove('dropBefore', 'dropAfter');
  }
}

function moveSound(movedId: string, targetId: string, after: boolean): void {
  // Work on the manual order itself, not the array order, so a drag lands where the
  // user sees it even when the array and the pads disagree.
  const order = [...state.lib.sounds].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const from = order.findIndex((entry) => entry.id === movedId);
  if (from < 0 || !order.some((entry) => entry.id === targetId)) return;
  const [moved] = order.splice(from, 1);
  const target = order.findIndex((entry) => entry.id === targetId);
  order.splice(target + (after ? 1 : 0), 0, moved);
  order.forEach((entry, index) => {
    entry.order = index;
  });
  state.lib.sounds.splice(0, state.lib.sounds.length, ...order);
  save();
  renderGrid();
}

/** Move one step in the visible list, so filters never scramble the rest. */
function moveByOffset(id: string, delta: number): void {
  const visible = visibleSounds();
  const index = visible.findIndex((entry) => entry.id === id);
  const neighbor = visible[index + delta];
  if (!neighbor) return;
  moveSound(id, neighbor.id, delta > 0);
}

function bindPadDrag(pad: HTMLElement, sound: Sound): void {
  pad.addEventListener('dragstart', (event) => {
    dragging = sound.id;
    pad.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', sound.id);
    }
  });
  pad.addEventListener('dragend', () => {
    dragging = null;
    pad.classList.remove('dragging');
    clearDropMarks();
  });
  pad.addEventListener('dragover', (event) => {
    if (!dragging || dragging === sound.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = pad.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    pad.classList.toggle('dropAfter', after);
    pad.classList.toggle('dropBefore', !after);
  });
  pad.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && pad.contains(event.relatedTarget)) return;
    pad.classList.remove('dropBefore', 'dropAfter');
  });
  pad.addEventListener('drop', (event) => {
    event.preventDefault();
    const rect = pad.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    const moved = dragging;
    clearDropMarks();
    if (!moved || moved === sound.id) return;
    moveSound(moved, sound.id, after);
  });
}

function sceneNameTaken(name: string, except?: string): boolean {
  const normalized = name.toLowerCase();
  if (normalized === 'all' || normalized === 'favorites') return true;
  return state.lib.scenes.some((scene) => scene !== except && scene.toLowerCase() === normalized);
}

function selectScene(key: string): void {
  if (state.scene === key) return;
  state.scene = key;
  for (const node of scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')) {
    const active = node.dataset.scene === key;
    node.classList.toggle('active', active);
    if (active) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  }
  renderGrid();
}

function beginSceneRename(tab: HTMLButtonElement, name: string): void {
  const input = h('input', {
    class: 'sceneInput',
    value: name,
    maxlength: '24',
    title: 'Enter to rename · Esc or click away to cancel',
  });
  tab.replaceWith(input);
  let finished = false;

  const focusInput = (select: boolean): void => {
    if (finished || !input.isConnected) return;
    input.focus({ preventScroll: true });
    if (select) input.select();
  };
  const onWindowFocus = (): void => {
    window.setTimeout(() => focusInput(false), 0);
  };
  const stopListening = (): void => {
    window.removeEventListener('focus', onWindowFocus);
  };

  const cancel = (focusTab = false): void => {
    if (finished) return;
    finished = true;
    stopListening();
    if (input.isConnected) input.replaceWith(tab);
    if (focusTab && tab.isConnected) tab.focus({ preventScroll: true });
  };
  const commit = (): void => {
    if (finished) return;
    const next = input.value.trim();
    if (!next || next === name) {
      cancel();
      return;
    }
    if (sceneNameTaken(next, name)) {
      toast('A collection with that name already exists.', true);
      cancel();
      return;
    }
    finished = true;
    stopListening();
    state.lib.scenes = state.lib.scenes.map((scene) => (scene === name ? next : scene));
    for (const sound of state.lib.sounds) if (sound.scene === name) sound.scene = next;
    if (state.scene === name) state.scene = next;
    save();
    renderScenes();
    renderGrid();
    if (state.editing) renderEditor();
    toast(`Renamed collection to “${next}”`);
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel(true);
    }
  });

  // The click that opens the editor can steal focus back after this handler.
  // Focus on the next turn, and if the whole window briefly loses focus (as
  // Windows does around some clicks), keep the editor alive and focus it when
  // the window comes back instead of cancelling the rename.
  window.addEventListener('focus', onWindowFocus);
  window.setTimeout(() => focusInput(true), 0);
  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (finished || !input.isConnected) return;
      if (document.hasFocus() && document.activeElement !== input) cancel();
    }, 0);
  });
}

function deleteScene(name: string): void {
  const dialog = h('dialog', { class: 'confirmDialog', 'aria-label': `Delete collection “${name}”` });
  const title = h('h2', { text: 'Delete collection?' });
  const body = h('p', { text: `“${name}” will be removed. Its sounds move to Unsorted.` });
  const actions = h('div', { class: 'confirmActions' });
  const cancelBtn = h('button', { class: 'btn ghost', text: 'Cancel' });
  const removeBtn = h('button', { class: 'btn danger', text: 'Delete collection' });
  cancelBtn.addEventListener('click', () => dialog.close('cancel'));
  removeBtn.addEventListener('click', () => dialog.close('delete'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close('cancel');
  });
  dialog.addEventListener(
    'close',
    () => {
      const confirmed = dialog.returnValue === 'delete';
      dialog.remove();
      if (!confirmed) {
        [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')]
          .find((tab) => tab.dataset.scene === name)
          ?.focus({ preventScroll: true });
        return;
      }
      state.lib.scenes = state.lib.scenes.filter((scene) => scene !== name);
      for (const sound of state.lib.sounds) if (sound.scene === name) sound.scene = '';
      if (state.scene === name) state.scene = 'all';
      save();
      renderScenes();
      renderGrid();
      if (state.editing) renderEditor();
      toast(`Deleted collection “${name}”`);
      scenesEl.querySelector<HTMLButtonElement>('.tab[data-scene="all"]')?.focus({ preventScroll: true });
    },
    { once: true },
  );
  actions.append(cancelBtn, removeBtn);
  dialog.append(title, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  cancelBtn.focus();
}

function clearSceneDropMarks(): void {
  for (const node of scenesEl.querySelectorAll('.tab.sceneDropBefore, .tab.sceneDropAfter')) {
    node.classList.remove('sceneDropBefore', 'sceneDropAfter');
  }
}

function moveScene(moved: string, target: string, after: boolean): void {
  if (moved === target) return;
  const from = state.lib.scenes.indexOf(moved);
  if (from < 0 || state.lib.scenes.indexOf(target) < 0) return;
  const next = [...state.lib.scenes];
  next.splice(from, 1);
  const targetIndex = next.indexOf(target);
  next.splice(targetIndex + (after ? 1 : 0), 0, moved);
  if (next.every((scene, index) => scene === state.lib.scenes[index])) return;
  state.lib.scenes = next;
  save();
  renderScenes();
  [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')]
    .find((entry) => entry.dataset.scene === moved)
    ?.focus({ preventScroll: true });
}

function bindSceneDrag(button: HTMLButtonElement, name: string): void {
  button.draggable = true;
  button.addEventListener('dragstart', (event) => {
    draggingScene = name;
    button.classList.add('sceneDragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', name);
    }
  });
  button.addEventListener('dragend', () => {
    draggingScene = null;
    button.classList.remove('sceneDragging');
    clearSceneDropMarks();
  });
  button.addEventListener('dragover', (event) => {
    if (!draggingScene || draggingScene === name) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const rect = button.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    button.classList.toggle('sceneDropAfter', after);
    button.classList.toggle('sceneDropBefore', !after);
  });
  button.addEventListener('dragleave', (event) => {
    if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return;
    button.classList.remove('sceneDropBefore', 'sceneDropAfter');
  });
  button.addEventListener('drop', (event) => {
    if (!draggingScene || draggingScene === name) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = button.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    const moved = draggingScene;
    draggingScene = null;
    clearSceneDropMarks();
    moveScene(moved, name, after);
  });
}

function openSceneMenu(event: MouseEvent, name: string): void {
  document.querySelector('.sceneMenu')?.remove();
  const menu = h('div', { class: 'sceneMenu', role: 'menu' });
  const rename = h('button', { class: 'sceneMenuItem', role: 'menuitem', text: 'Rename collection' });
  const remove = h('button', { class: 'sceneMenuItem danger', role: 'menuitem', text: 'Delete collection' });
  const close = (): void => {
    menu.remove();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  };
  const onPointerDown = (evt: PointerEvent): void => {
    if (!menu.contains(evt.target as Node)) close();
  };
  const onKeyDown = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape') close();
  };
  rename.addEventListener('click', () => {
    close();
    const tab = [...scenesEl.querySelectorAll<HTMLButtonElement>('.tab[data-scene]')].find(
      (entry) => entry.dataset.scene === name,
    );
    if (tab) beginSceneRename(tab, name);
  });
  remove.addEventListener('click', () => {
    close();
    deleteScene(name);
  });
  menu.append(rename, remove);
  document.body.append(menu);
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, window.innerWidth - rect.width - 8)}px`;
  menu.style.top = `${Math.min(event.clientY, window.innerHeight - rect.height - 8)}px`;
  rename.focus();
  window.setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
  }, 0);
}

function openPadMenu(x: number, y: number, sound: Sound): void {
  dismissPadMenu?.();
  const menu = h('div', { class: 'padMenu', role: 'menu', 'aria-label': 'Pad actions' });
  let deleteTimer = 0;
  const close = (): void => {
    window.clearTimeout(deleteTimer);
    menu.remove();
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('scroll', onScroll, true);
    if (dismissPadMenu === close) dismissPadMenu = null;
  };
  const onPointerDown = (evt: PointerEvent): void => {
    if (!menu.contains(evt.target as Node)) close();
  };
  const onKeyDown = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape') {
      evt.preventDefault();
      evt.stopPropagation();
      close();
    }
  };
  const onScroll = (evt: Event): void => {
    if (evt.target instanceof Node && menu.contains(evt.target)) return;
    close();
  };
  dismissPadMenu = close;

  const item = (
    label: string,
    onSelect?: () => void,
    options: { danger?: boolean; checked?: boolean; radio?: boolean; disabled?: boolean } = {},
  ): HTMLButtonElement => {
    const button = h(
      'button',
      {
        class: `padMenuItem${options.danger ? ' danger' : ''}`,
        role: options.radio ? 'menuitemradio' : 'menuitem',
        'aria-checked': options.radio ? String(Boolean(options.checked)) : undefined,
        disabled: options.disabled,
      },
      h('span', { class: 'padMenuCheck', text: options.checked ? '✓' : '' }),
      h('span', { class: 'padMenuLabel', text: label }),
    );
    if (onSelect) button.addEventListener('click', onSelect);
    return button;
  };

  const edit = item('Edit', () => {
    close();
    openEditor(sound.id);
  });
  const locate = item('Locate file…', () => {
    close();
    void relinkSound(sound);
  });
  const favorite = item(sound.favorite ? 'Remove from favorites' : 'Add to favorites', () => {
    close();
    sound.favorite = !sound.favorite;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
    toast(sound.favorite ? `Added “${sound.name}” to favorites` : `Removed “${sound.name}” from favorites`);
  });
  const remove = item('Delete', undefined, { danger: true });
  const removeLabel = remove.querySelector<HTMLElement>('.padMenuLabel');
  let deleteArmed = false;
  remove.addEventListener('click', () => {
    if (!deleteArmed) {
      deleteArmed = true;
      if (removeLabel) removeLabel.textContent = 'Click again to delete';
      remove.classList.add('armed');
      deleteTimer = window.setTimeout(() => {
        deleteArmed = false;
        if (removeLabel) removeLabel.textContent = 'Delete';
        remove.classList.remove('armed');
      }, 4000);
      return;
    }
    close();
    void deleteSound(sound);
  });

  const group = h('div', { class: 'padMenuGroup' });
  const addTo = h(
    'button',
    {
      class: 'padMenuItem padMenuItemParent',
      role: 'menuitem',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
    },
    h('span', { class: 'padMenuCheck' }),
    h('span', { class: 'padMenuLabel', text: 'Add to collection' }),
    h('span', { class: 'padMenuArrow', text: '›' }),
  );
  const submenu = h('div', { class: 'padSubmenu', role: 'menu', 'aria-label': 'Collections' });
  const choose = (scene: string): void => {
    close();
    if (sound.scene === scene) return;
    sound.scene = scene;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
    toast(scene ? `Added “${sound.name}” to “${scene}”` : `Moved “${sound.name}” to Unsorted`);
  };
  submenu.append(item('Unsorted', () => choose(''), { checked: !sound.scene, radio: true }));
  if (state.lib.scenes.length) {
    submenu.append(h('div', { class: 'padMenuSep' }));
    for (const scene of state.lib.scenes) {
      submenu.append(item(scene, () => choose(scene), { checked: sound.scene === scene, radio: true }));
    }
  } else {
    submenu.append(item('No custom collections yet', undefined, { disabled: true }));
  }
  submenu.append(
    h('div', { class: 'padMenuSep' }),
    item('New collection…', () => {
      close();
      beginNewCollectionForSound(sound);
    }),
  );
  addTo.addEventListener('click', () => {
    const open = group.classList.toggle('open');
    addTo.setAttribute('aria-expanded', String(open));
  });
  group.append(addTo, submenu);

  menu.append(edit, locate, group, favorite, h('div', { class: 'padMenuSep' }), remove);
  document.body.append(menu);

  const margin = 8;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin));
  const top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const subRect = submenu.getBoundingClientRect();
  if (left + rect.width + subRect.width + margin > window.innerWidth) submenu.classList.add('left');
  const band = group.getBoundingClientRect();
  const subHeight = submenu.offsetHeight;
  if (band.top + subHeight > window.innerHeight - margin) {
    submenu.style.top = `${Math.max(margin - band.top, window.innerHeight - margin - band.top - subHeight)}px`;
  }

  edit.focus({ preventScroll: true });
  window.setTimeout(() => {
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
  }, 0);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  window.addEventListener('scroll', onScroll, true);
}

function beginNewCollectionForSound(sound: Sound): void {
  pendingSceneSound = sound.id;
  const input = document.querySelector<HTMLInputElement>('.soundToolbar .sceneInput');
  if (input) {
    input.focus({ preventScroll: true });
    input.select();
    return;
  }
  newCollectionBtn.click();
}

function beginNewCollection(): void {
  const input = h('input', {
    class: 'sceneInput',
    placeholder: 'Collection name',
    maxlength: '24',
    title: 'Enter to add · Esc or click away to cancel',
  });
  newCollectionBtn.replaceWith(input);
  let finished = false;
  const restoreButton = (): void => {
    if (input.isConnected) input.replaceWith(newCollectionBtn);
  };
  const cancel = (focusAdd = false): void => {
    if (finished) return;
    finished = true;
    pendingSceneSound = null;
    restoreButton();
    if (focusAdd && newCollectionBtn.isConnected) newCollectionBtn.focus({ preventScroll: true });
  };
  const commit = (): void => {
    if (finished) return;
    const name = input.value.trim();
    if (!name || sceneNameTaken(name)) {
      if (name) toast('A collection with that name already exists.', true);
      cancel();
      return;
    }
    finished = true;
    const movingId = pendingSceneSound;
    pendingSceneSound = null;
    state.lib.scenes.push(name);
    state.scene = name;
    const moving = movingId ? state.lib.sounds.find((sound) => sound.id === movingId) : undefined;
    if (moving) moving.scene = name;
    save();
    restoreButton();
    renderScenes();
    renderGrid();
    if (moving) {
      if (state.editing === moving.id) renderEditor();
      toast(`Added “${moving.name}” to “${name}”`);
    }
  };
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel(true);
    }
  });
  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (finished || !input.isConnected) return;
      if (document.hasFocus() && document.activeElement !== input) cancel();
    }, 0);
  });
  window.setTimeout(() => {
    if (finished || !input.isConnected) return;
    input.focus({ preventScroll: true });
    input.select();
  }, 0);
}

function renderScenes(): void {
  scenesEl.replaceChildren();
  const tabs: { key: string; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'favorites', label: '★ Favorites' },
    ...state.lib.scenes.map((scene) => ({ key: scene, label: scene })),
  ];
  for (const tab of tabs) {
    const fixed = tab.key === 'all' || tab.key === 'favorites';
    const button = h('button', {
      class: state.scene === tab.key ? 'tab active' : 'tab',
      text: tab.label,
      'data-scene': tab.key,
      'aria-current': state.scene === tab.key ? 'page' : undefined,
      title: fixed ? undefined : 'Drag to reorder · double-click to rename · right-click to delete',
      onclick: (event: MouseEvent) => {
        if (!fixed && event.detail === 2) {
          beginSceneRename(button, tab.key);
          return;
        }
        selectScene(tab.key);
      },
    });
    if (!fixed) {
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openSceneMenu(event, tab.key);
      });
      bindSceneDrag(button, tab.key);
    }
    scenesEl.append(button);
  }
  const activeTab = scenesEl.querySelector<HTMLElement>('.tab.active');
  if (activeTab && scenesEl.scrollWidth > scenesEl.clientWidth) {
    activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function padFor(sound: Sound): HTMLElement {
  const selected = state.selected.has(sound.id);
  const missing = state.missing.has(sound.id);
  const manual = state.lib.settings.sortBy === 'manual';
  const pad = h('div', {
    class: `pad${sound.favorite ? ' fav' : ''}${selected ? ' selected' : ''}${missing ? ' missing' : ''}`,
    style: `--accent:${sound.color}`,
    'data-id': sound.id,
    draggable: manual ? 'true' : undefined,
    title: `${sound.name}${sound.artist ? ` — ${sound.artist}` : ''}${sound.album ? ` · ${sound.album}` : ''}${missing ? ' (file missing)' : ''} — right-click for actions${manual ? ' · drag or Alt+←/→ to move' : ''}`,
  });
  if (manual) bindPadDrag(pad, sound);
  pad.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const anchor = pad.getBoundingClientRect();
    openPadMenu(event.clientX || anchor.left + 12, event.clientY || anchor.top + 12, sound);
  });

  const meta = h('span', { class: 'meta' });
  if (sound.hotkey) {
    const failed = state.hotkeyFailures.some((entry) => entry.includes(sound.hotkey));
    meta.append(h('span', { class: failed ? 'keycap bad' : 'keycap', text: sound.hotkey }));
  }
  meta.append(
    h('span', {
      text: missing ? 'file missing' : sound.duration ? formatClock(playLength(sound)) : '—',
      title: sound.duration ? `Full file length ${formatClock(sound.duration)}` : undefined,
    }),
  );

  const art = sound.cover ? h('img', { class: 'padArt', alt: '', loading: 'lazy' }) : null;
  if (art && sound.cover) {
    void loadCover(sound.cover)
      .then((src) => {
        if (src) art.src = src;
      })
      .catch(() => undefined);
  }

  const hit = h(
    'button',
    {
      class: 'hit',
      'aria-label': `${sound.name}${missing ? ' — file missing' : ''}${sound.hotkey ? ` — hotkey ${sound.hotkey}` : ''}`,
      'aria-keyshortcuts': sound.hotkey || undefined,
      'aria-pressed': state.selecting ? String(selected) : undefined,
      onclick: () => {
        if (state.selecting) {
          toggleSelected(sound.id);
          return;
        }
        if (state.missing.has(sound.id)) {
          toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
          openEditor(sound.id);
          return;
        }
        void trigger(sound);
      },
    },
    art ?? h('span', { class: 'emoji', text: sound.emoji || '🔊' }),
    h('span', { class: 'name', text: sound.name }),
    sound.artist ? h('span', { class: 'padArtist', text: sound.artist }) : null,
    meta,
  );

  const tools = h(
    'div',
    { class: 'padTools' },
    h('button', {
      class: 'iconBtn',
      title: 'Stop this sound',
      'aria-label': 'Stop this sound',
      text: '■',
      onclick: (event: Event) => {
        event.stopPropagation();
        engine.stop(sound.id);
      },
    }),
    h('button', {
      class: 'iconBtn',
      title: 'Preview locally',
      'aria-label': 'Preview locally',
      text: '🎧',
      onclick: (event: Event) => {
        event.stopPropagation();
        void engine.play(sound, 'monitor');
      },
    }),
  );

  pad.append(hit, tools, h('span', { class: 'selectTick', text: selected ? '✓' : '', 'aria-hidden': 'true' }));
  if (sound.favorite) {
    pad.append(h('span', { class: 'favBadge', text: '★', title: 'Favorite', role: 'img', 'aria-label': 'Favorite' }));
  }
  return pad;
}

function renderEmptyState(sounds: Sound[]): void {
  const total = state.lib.sounds.length;
  const query = state.query.trim();
  let icon = '🎵';
  let title = 'No sounds yet';
  let message = 'Drag audio files anywhere in this window, or press Add sounds.';
  let action: HTMLButtonElement | null = null;
  let tiny = '.mp3 .wav .ogg .opus .flac .m4a .aac .webm';

  if (total === 0) {
    // The library itself is empty, so there is no search or collection to explain.
  } else if (!sounds.length && query) {
    icon = '🔎';
    title = 'No matches';
    const scope = state.scene === 'all' ? 'your library' : state.scene === 'favorites' ? 'your favorites' : `“${state.scene}”`;
    message = `Nothing in ${scope} matches “${query}”.`;
    action = h('button', {
      class: 'btn primary small',
      text: 'Clear search',
      onclick: () => {
        state.query = '';
        searchInput.value = '';
        renderGrid();
        searchInput.focus();
      },
    });
    tiny = 'Tip: search checks names, collections, emoji and hotkeys.';
  } else if (!sounds.length && state.scene === 'favorites') {
    icon = '☆';
    title = 'No favorites yet';
    message = 'Right-click a sound and choose Favorite, or select several pads and use ☆ Favorite.';
    tiny = '';
  } else if (!sounds.length && state.scene !== 'all') {
    icon = '📁';
    title = 'This collection is empty';
    message = 'Right-click a sound and choose Add to collection to put it here.';
    tiny = '';
  } else {
    emptyEl.hidden = true;
    emptyEl.replaceChildren();
    return;
  }

  emptyEl.replaceChildren(
    h('div', { class: 'emptyIcon', text: icon }),
    h('h2', { text: title }),
    h('p', { text: message }),
    ...(action ? [action] : []),
    ...(tiny ? [h('p', { class: 'tiny', text: tiny })] : []),
  );
  emptyEl.hidden = false;
}

function renderGrid(): void {
  const scroll = gridEl.scrollTop;
  const focusedPad = (document.activeElement as HTMLElement | null)?.closest('.pad') as HTMLElement | null;
  const focusedId = focusedPad?.dataset.id;
  const sounds = visibleSounds();
  const visible = new Set(sounds.map((sound) => sound.id));
  for (const id of [...state.selected]) {
    if (!visible.has(id)) state.selected.delete(id);
  }
  gridEl.replaceChildren();
  const fragment = document.createDocumentFragment();
  for (const sound of sounds) fragment.append(padFor(sound));
  gridEl.append(fragment);
  renderSelectionBar();
  gridEl.scrollTop = scroll;
  if (focusedId) {
    gridEl.querySelector<HTMLElement>(`.pad[data-id="${focusedId}"] .hit`)?.focus({ preventScroll: true });
  }

  renderEmptyState(sounds);

  const total = state.lib.sounds.length;
  const hotkeys = state.lib.sounds.filter((sound) => sound.hotkey).length;
  metaEl.textContent = `${total} sound${total === 1 ? '' : 's'} · ${hotkeys} hotkey${hotkeys === 1 ? '' : 's'} · ${state.lib.scenes.length} collection${state.lib.scenes.length === 1 ? '' : 's'}`;
  libCountEl.textContent = String(total);
  settingsLibraryCountEl.textContent = `${total} sound${total === 1 ? '' : 's'}`;
  renderStatus();
  schedulePreload();
}

function renderStatus(): void {
  const panic = state.lib.settings.panicHotkey;
  const parts = [
    panic ? `${panic} = stop anywhere` : '',
    'Esc = stop (window)',
    '1–9 = fire the first pads',
    'hotkeys work while other apps are focused',
  ].filter(Boolean);
  if (state.hotkeyFailures.length) parts.unshift(`⚠ hotkeys unavailable: ${state.hotkeyFailures.join(', ')}`);
  statusEl.textContent = parts.join('  ·  ');
}

function renderAll(): void {
  renderScenes();
  renderGrid();
  renderEditor();
  deckPanel?.render();
}

// ------------------------------------------------------------------ trigger

/** A pad's own output wins; the global local-monitor switch still gates "both". */
function padOutputTarget(sound: Sound): 'both' | 'board' | 'monitor' {
  if (sound.output === 'monitor' || sound.output === 'board') return sound.output;
  return state.lib.settings.localMonitor ? 'both' : 'board';
}

async function trigger(sound: Sound): Promise<void> {
  // Global hotkeys and the tray can still fire a pad while its editor is open.
  if (state.missing.has(sound.id)) {
    toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
    openEditor(sound.id);
    return;
  }
  const target = padOutputTarget(sound);
  const pad = gridEl.querySelector(`.pad[data-id="${sound.id}"]`);

  // A toggle pad is a start/stop switch: the second press (pad or global
  // hotkey) stops the loop instead of stacking another copy on top.
  if (sound.toggle && engine.isPlaying(sound.id)) {
    engine.stop(sound.id);
    pad?.classList.add('flash');
    window.setTimeout(() => pad?.classList.remove('flash'), 200);
    deckPanel?.sync();
    return;
  }
  if (sound.playback === 'restart') engine.stop(sound.id);
  else if (sound.playback === 'exclusive') await engine.stopAll();

  pad?.classList.add('loading');
  try {
    await engine.play(sound, target);
  } finally {
    pad?.classList.remove('loading');
  }
  sound.plays = (sound.plays ?? 0) + 1;
  save();
  pad?.classList.add('flash');
  window.setTimeout(() => pad?.classList.remove('flash'), 200);
  deckPanel?.sync();
}

/**
 * One more copy for a deck control that is held down. No toggle, no restart and
 * no exclusive jump: the copies that already play keep going, so a held key
 * sounds like a drum roll instead of a stutter.
 */
function startDeckCopy(sound: Sound): void {
  if (state.missing.has(sound.id)) {
    toast(`"${sound.name}" is missing its audio file. Use Locate to relink it.`, true);
    return;
  }
  void engine.play(sound, padOutputTarget(sound));
  deckPanel?.sync();
}

// ------------------------------------------------------------------- editor

let editorReturnFocus: HTMLElement | null = null;

function openEditor(id: string): void {
  closePanelsExcept('editor');
  closeAddDialog();
  if (!state.editing) {
    const active = document.activeElement;
    editorReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  state.editing = id;
  appShellEl.inert = true;
  renderEditor();
  editorEl.querySelector<HTMLButtonElement>('.peBack')?.focus({ preventScroll: true });
}

function closeEditor(): void {
  const id = state.editing;
  if (!id) return;
  const returnFocus = editorReturnFocus;
  editorReturnFocus = null;
  state.editing = null;
  state.capturing = null;
  renderEditor();
  const fallback = gridEl.querySelector<HTMLElement>(`.pad[data-id="${id}"] .hit`);
  const target = returnFocus?.isConnected ? returnFocus : fallback;
  target?.focus({ preventScroll: true });
}

function focusEditorHotkey(): void {
  editorEl.querySelector<HTMLButtonElement>('.peShortcutCard .hotkeyBtn')?.focus({ preventScroll: true });
}

/** Keep Tab inside the editor: the shell is inert, but overlays outside it are not. */
function trapEditorTab(event: KeyboardEvent): boolean {
  if (!state.editing || event.key !== 'Tab') return false;
  const items = [...editorEl.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.offsetParent !== null);
  if (!items.length) return false;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey && (active === first || !editorEl.contains(active))) {
    event.preventDefault();
    last.focus({ preventScroll: true });
    return true;
  }
  if (!event.shiftKey && (active === last || !editorEl.contains(active))) {
    event.preventDefault();
    first.focus({ preventScroll: true });
    return true;
  }
  return false;
}

type PanelName = 'editor' | 'record' | 'tts' | 'link' | 'pack' | 'profile' | 'backup';

/** Close every side panel except the one about to open. */
function closePanelsExcept(except: PanelName): void {
  if (except !== 'editor') closeEditor();
  if (except !== 'record') closeRecord();
  if (except !== 'tts') closeTts();
  if (except !== 'link') closeLink();
  if (except !== 'pack') closePack();
  if (except !== 'profile') closeProfile();
  if (except !== 'backup') closeBackup();
}

function renderEditor(): void {
  const sound = state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
  if (!sound) {
    appShellEl.inert = false;
    editorEl.hidden = true;
    editorEl.replaceChildren();
    return;
  }
  editorEl.hidden = false;
  editorEl.replaceChildren();

  const missing = state.missing.has(sound.id);

  const nameInput = h('input', {
    class: 'edName',
    value: sound.name,
    maxlength: '80',
    spellcheck: 'false',
    'aria-label': 'Sound name',
  }) as HTMLInputElement;
  nameInput.addEventListener('input', () => {
    sound.name = nameInput.value;
    save();
    renderGrid();
  });

  const emojiTile = h('div', { class: 'peEmoji', text: sound.emoji || '🔊', 'aria-hidden': 'true' });

  const hotkeyBtn = h('button', {
    class: state.capturing === sound.id ? 'hotkeyBtn recording' : 'hotkeyBtn',
    text: state.capturing === sound.id ? 'Press keys…' : sound.hotkey || 'None',
    'aria-label':
      state.capturing === sound.id
        ? 'Press keys for the global hotkey'
        : `Global hotkey: ${sound.hotkey || 'none'}`,
  });
  hotkeyBtn.addEventListener('click', () => {
    if (sound.hotkey && state.capturing !== sound.id) {
      state.capturing = sound.id;
      renderEditor();
      focusEditorHotkey();
      return;
    }
    state.capturing = state.capturing === sound.id ? null : sound.id;
    renderEditor();
    focusEditorHotkey();
  });

  const clearHotkey = h('button', {
    class: 'btn ghost small',
    text: 'Clear',
    onclick: () => {
      sound.hotkey = '';
      state.capturing = null;
      save();
      renderEditor();
      focusEditorHotkey();
    },
  });

  const canvas = h('canvas', { class: 'peWave' }) as HTMLCanvasElement;
  const startRange = h('input', {
    type: 'range',
    min: '0',
    max: '1000',
    value: String(Math.round(sound.trimStart * 1000)),
    'aria-label': 'Trim start',
  }) as HTMLInputElement;
  const endRange = h('input', {
    type: 'range',
    min: '0',
    max: '1000',
    value: String(Math.round(sound.trimEnd * 1000)),
    'aria-label': 'Trim end',
  }) as HTMLInputElement;

  startRange.addEventListener('input', () => {
    sound.trimStart = Math.min(Number(startRange.value) / 1000, sound.trimEnd - 0.01);
    startRange.value = String(Math.round(sound.trimStart * 1000));
    refreshMeta();
    drawWave(canvas, sound);
    save();
    updatePadDuration(sound);
  });
  endRange.addEventListener('input', () => {
    sound.trimEnd = Math.max(Number(endRange.value) / 1000, sound.trimStart + 0.01);
    endRange.value = String(Math.round(sound.trimEnd * 1000));
    refreshMeta();
    drawWave(canvas, sound);
    save();
    updatePadDuration(sound);
  });

  const volumeOut = h('output', { text: `${Math.round(sound.volume * 100)}%` });
  const volumeRange = h('input', {
    type: 'range',
    min: '0',
    max: '150',
    step: '1',
    value: String(Math.round(sound.volume * 100)),
    'aria-label': 'Volume',
  }) as HTMLInputElement;
  volumeRange.addEventListener('input', () => {
    sound.volume = Number(volumeRange.value) / 100;
    volumeOut.textContent = `${volumeRange.value}%`;
    save();
  });

  const speedOut = h('output', { text: `${Math.round((sound.speed ?? 1) * 100)}%` });
  const speedRange = h('input', {
    type: 'range',
    min: '50',
    max: '200',
    step: '5',
    value: String(Math.round((sound.speed ?? 1) * 100)),
    'aria-label': 'Speed and pitch',
  }) as HTMLInputElement;
  speedRange.addEventListener('input', () => {
    sound.speed = Number(speedRange.value) / 100;
    speedOut.textContent = `${speedRange.value}%`;
    refreshMeta();
    save();
    updatePadDuration(sound);
  });

  const fadeInOut = h('output', { text: `${sound.fadeIn ?? 0} ms` });
  const fadeInRange = h('input', {
    type: 'range',
    min: '0',
    max: '3000',
    step: '25',
    value: String(sound.fadeIn ?? 0),
    'aria-label': 'Fade in',
  }) as HTMLInputElement;
  fadeInRange.addEventListener('input', () => {
    sound.fadeIn = Number(fadeInRange.value);
    fadeInOut.textContent = `${fadeInRange.value} ms`;
    drawWave(canvas, sound);
    save();
  });

  const fadeOutOut = h('output', { text: `${sound.fadeOut ?? 0} ms` });
  const fadeOutRange = h('input', {
    type: 'range',
    min: '0',
    max: '3000',
    step: '25',
    value: String(sound.fadeOut ?? 0),
    'aria-label': 'Fade out',
  }) as HTMLInputElement;
  fadeOutRange.addEventListener('input', () => {
    sound.fadeOut = Number(fadeOutRange.value);
    fadeOutOut.textContent = `${fadeOutRange.value} ms`;
    drawWave(canvas, sound);
    save();
  });

  const normalizeInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  normalizeInput.checked = sound.normalize === true;
  normalizeInput.addEventListener('change', () => {
    sound.normalize = normalizeInput.checked;
    save();
    if (normalizeInput.checked && sound.lufs === undefined) void measureLoudness(sound).then(refreshLoudness);
  });

  const emojiInput = h('input', {
    class: 'peEmojiInput',
    value: sound.emoji,
    'aria-label': 'Emoji',
  }) as HTMLInputElement;
  emojiInput.addEventListener('input', () => {
    const next = firstGrapheme(emojiInput.value) || '🔊';
    if (emojiInput.value !== next) emojiInput.value = next;
    sound.emoji = next;
    emojiTile.textContent = next;
    save();
    renderGrid();
  });

  const colorValue = h('span', { class: 'peColorValue', text: sound.color.toUpperCase() });
  const colorInput = h('input', {
    class: 'peColorInput',
    type: 'color',
    value: sound.color,
    'aria-label': 'Pad color',
  }) as HTMLInputElement;
  colorInput.addEventListener('input', () => {
    sound.color = colorInput.value;
    colorValue.textContent = colorInput.value.toUpperCase();
    save();
    renderGrid();
    drawWave(canvas, sound);
  });

  const loopInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  loopInput.checked = sound.loop;
  loopInput.addEventListener('change', () => {
    sound.loop = loopInput.checked;
    save();
  });

  const outputSelect = h(
    'select',
    { class: 'edSelect', 'aria-label': 'Pad output' },
    h('option', { value: 'both', text: 'Sidetone and my headphones' }),
    h('option', { value: 'board', text: 'Sidetone only (other people)' }),
    h('option', { value: 'monitor', text: 'My headphones only' }),
  ) as HTMLSelectElement;
  outputSelect.value = sound.output ?? 'both';
  outputSelect.addEventListener('change', () => {
    sound.output = outputSelect.value as SoundOutput;
    save();
  });

  const playbackSelect = h(
    'select',
    { class: 'edSelect', 'aria-label': 'Behaviour when this pad is already playing' },
    h('option', { value: 'overlap', text: 'Let both play (overlap)' }),
    h('option', { value: 'restart', text: 'Restart this pad' }),
    h('option', { value: 'exclusive', text: 'Stop every other sound' }),
  ) as HTMLSelectElement;
  playbackSelect.value = sound.playback ?? 'overlap';
  playbackSelect.addEventListener('change', () => {
    sound.playback = playbackSelect.value as PlaybackMode;
    save();
  });

  const toggleInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  toggleInput.checked = sound.toggle === true;
  toggleInput.addEventListener('change', () => {
    sound.toggle = toggleInput.checked;
    save();
  });

  const playsText = (): string => (sound.duration ? formatClock(playLength(sound)) : '—');
  const fullText = () => (sound.duration ? formatClock(sound.duration) : '—');
  const waveMetaEl = h(
    'div',
    { class: 'peWaveMeta' },
    h('span', { text: `Plays ${playsText()}` }),
    h('span', { text: `Full file ${fullText()}` }),
  );
  const trimStartTimeEl = h('output', { text: sound.duration ? formatClock(sound.duration * sound.trimStart) : '—' });
  const trimEndTimeEl = h('output', { text: sound.duration ? formatClock(sound.duration * sound.trimEnd) : '—' });
  const refreshMeta = (): void => {
    waveMetaEl.replaceChildren(
      h('span', { text: `Plays ${playsText()}` }),
      h('span', { text: `Full file ${fullText()}` }),
    );
    trimStartTimeEl.textContent = sound.duration ? formatClock(sound.duration * sound.trimStart) : '—';
    trimEndTimeEl.textContent = sound.duration ? formatClock(sound.duration * sound.trimEnd) : '—';
  };

  const loudnessValueEl = h('span', { class: 'peStatValue', text: loudnessLufs(sound) });
  const peakValueEl = h('span', { class: 'peStatValue', text: loudnessPeak(sound) });
  const refreshLoudness = (): void => {
    loudnessValueEl.textContent = loudnessLufs(sound);
    peakValueEl.textContent = loudnessPeak(sound);
  };

  const collectionSelect = h('select', { class: 'peCollection', 'aria-label': 'Collection' }) as HTMLSelectElement;
  collectionSelect.append(h('option', { value: '', text: 'Unsorted' }));
  for (const scene of state.lib.scenes) collectionSelect.append(h('option', { value: scene, text: scene }));
  collectionSelect.value = state.lib.scenes.includes(sound.scene) ? sound.scene : '';
  collectionSelect.addEventListener('change', () => {
    const next = collectionSelect.value;
    if (next === sound.scene) return;
    sound.scene = next;
    save();
    renderScenes();
    renderGrid();
    refreshMeta();
  });

  const head = h(
    'header',
    { class: 'peHead' },
    h('button', { class: 'peBack', text: '←', title: 'Back to sounds (Esc)', 'aria-label': 'Close editor', onclick: closeEditor }),
    h('span', { class: 'peHeadDivider' }),
    emojiTile,
    h(
      'div',
      { class: 'peHeadCopy' },
      h('span', { class: 'peKicker', text: 'EDIT SOUND' }),
      nameInput,
    ),
    collectionSelect,
    h('span', { class: 'peHeadSpacer' }),
    h('div', { class: 'peSaved' }, h('span', { text: '✓' }), h('span', { text: 'Saved automatically' })),
  );

  const fileType = (sound.file.split('.').pop() ?? '').toUpperCase() || 'AUDIO';

  const waveCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▤' }), h('h3', { text: 'Waveform' })),
      h('span', { class: 'peHint', text: `${playsText()} of ${fullText()}` }),
    ),
    canvas,
    h(
      'div',
      { class: 'peTrimField' },
      h('div', { class: 'peTrimHead' }, h('label', { text: 'START' }), trimStartTimeEl),
      startRange,
    ),
    h(
      'div',
      { class: 'peTrimField' },
      h('div', { class: 'peTrimHead' }, h('label', { text: 'END' }), trimEndTimeEl),
      endRange,
    ),
    waveMetaEl,
  );

  const fileCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▣' }), h('h3', { text: 'Audio file' })),
      h('span', { class: 'peBadge', text: fileType }),
    ),
    h(
      'div',
      { class: 'peStats' },
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'DURATION' }), h('span', { class: 'peStatValue', text: fullText() })),
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'LOUDNESS' }), loudnessValueEl),
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'PEAK' }), peakValueEl),
    ),
    h(
      'div',
      { class: 'peNormalizeRow' },
      h('label', { class: 'peSwitch' }, normalizeInput, h('span', { text: 'Match loudness to other pads (LUFS)' })),
      h('button', {
        class: 'btn ghost small',
        text: 'Re-measure',
        onclick: () => {
          sound.lufs = undefined;
          sound.peak = undefined;
          save();
          refreshLoudness();
          void measureLoudness(sound).then(refreshLoudness);
        },
      }),
    ),
    h(
      'div',
      { class: 'peLocate' },
      h('span', { text: missing ? '⚠' : '⌂' }),
      h('span', { text: missing ? 'The audio file for this pad is missing.' : 'Relink a moved or renamed file without losing this pad.' }),
      h('button', { class: 'btn ghost small', text: 'Locate file…', onclick: () => void relinkSound(sound) }),
    ),
  );

  const soundCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '≡' }), h('h3', { text: 'Sound' })),
      h('span', { class: 'peHint', text: 'Per-pad level and shape' }),
    ),
    h(
      'div',
      { class: 'peSliderField' },
      h('div', { class: 'peSliderHead' }, h('label', {}, h('span', { text: 'Volume' })), volumeOut),
      volumeRange,
    ),
    h(
      'div',
      { class: 'peSliderField' },
      h('div', { class: 'peSliderHead' }, h('label', {}, h('span', { text: 'Speed / pitch' })), speedOut),
      speedRange,
    ),
    h(
      'div',
      { class: 'peFadeRow' },
      h('div', { class: 'peSliderField' }, h('div', { class: 'peSliderHead' }, h('label', { text: 'Fade in' }), fadeInOut), fadeInRange),
      h('div', { class: 'peSliderField' }, h('div', { class: 'peSliderHead' }, h('label', { text: 'Fade out' }), fadeOutOut), fadeOutRange),
    ),
  );

  const playbackCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▶' }), h('h3', { text: 'Playback' })),
      h('span', { class: 'peHint', text: 'Where and how it fires' }),
    ),
    h('div', { class: 'peSelectRow' }, h('label', { text: 'PLAYS TO' }), outputSelect),
    h('div', { class: 'peSelectRow' }, h('label', { text: 'ALREADY PLAYING' }), playbackSelect),
    h('label', { class: 'peToggleRow' }, h('span', { text: 'Press again to stop' }), toggleInput),
    h('label', { class: 'peToggleRow' }, h('span', { text: 'Loop until stopped' }), loopInput),
    h('span', { class: 'peHint', text: 'Pad settings win over the global local-monitor switch.' }),
  );

  const shortcutCard = h(
    'section',
    { class: 'peCard peShortcutCard' },
    h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '⌨' }), h('h3', { text: 'Shortcut' })),
    h('span', { class: 'peHint', text: 'GLOBAL HOTKEY' }),
    h('div', { class: 'peShortcutRow' }, hotkeyBtn, clearHotkey),
    h('span', { class: 'peHint', text: 'Works while another app is focused.' }),
  );

  const appearanceCard = h(
    'section',
    { class: 'peCard' },
    h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '✨' }), h('h3', { text: 'Appearance' })),
    h(
      'div',
      { class: 'peAppearanceRow' },
      emojiInput,
      colorInput,
      colorValue,
    ),
    h('span', { class: 'peHint', text: 'Pad color and emoji show in the grid.' }),
  );

  const deleteBtn = deleteButton(sound, '✕ Delete sound');
  deleteBtn.className = 'peDelete';

  const footer = h(
    'footer',
    { class: 'peFooter' },
    deleteBtn,
    h('span', { class: 'peDeleteHint', text: 'Deletes ask first' }),
    h('span', { class: 'peFooterSpacer' }),
    h('button', {
      class: 'btn ghost',
      text: '▶ Test locally',
      title: 'Play only in your headphones; nothing goes to the soundboard output',
      onclick: () => void engine.play(sound, 'monitor'),
    }),
    h('button', {
      class: 'btn ghost',
      text: '■ Stop',
      title: 'Stop this sound',
      onclick: () => engine.stop(sound.id),
    }),
    h('button', { class: 'btn primary', text: '✓ Done', title: 'Close the editor (Esc)', onclick: closeEditor }),
  );

  editorEl.append(
    head,
    h(
      'div',
      { class: 'peBody' },
      h('div', { class: 'peLeft' }, waveCard, fileCard),
      h('div', { class: 'peRight' }, soundCard, playbackCard, h('div', { class: 'peMetaRow' }, shortcutCard, appearanceCard)),
    ),
    footer,
  );

  if (!missing) {
    void computePeaks(sound).then(() => {
      drawWave(canvas, sound);
      refreshMeta();
    });
  }
}

async function relinkSound(sound: Sound): Promise<void> {
  try {
    const updated = await window.api.relinkSound(sound.id);
    if (!updated) return;
    Object.assign(sound, updated);
    state.missing.delete(sound.id);
    engine.forget(sound.id);
    peaks.delete(sound.id);
    sound.lufs = undefined;
    sound.peak = undefined;
    await fillDuration(sound);
    renderAll();
    toast(`Relinked "${sound.name}"`);
  } catch (err) {
    toast(`Could not relink: ${(err as Error).message}`, true);
  }
}

async function computePeaks(sound: Sound): Promise<void> {
  if (peaks.has(sound.id)) return;
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer) return;
  const data = buffer.getChannelData(0);
  const buckets = 900;
  const step = Math.max(1, Math.floor(data.length / buckets));
  const result = new Float32Array(buckets);
  for (let i = 0; i < buckets; i += 1) {
    let max = 0;
    const offset = i * step;
    for (let j = 0; j < step; j += 1) {
      const value = Math.abs(data[offset + j] ?? 0);
      if (value > max) max = value;
    }
    result[i] = max;
  }
  peaks.set(sound.id, result);
  if (!sound.duration) sound.duration = buffer.duration;
}

function drawWave(canvas: HTMLCanvasElement, sound: Sound): void {
  const data = peaks.get(sound.id);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 640;
  const height = canvas.clientHeight || 180;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const mid = height / 2;
  const pad = 8;
  const top = pad;
  const usable = height - pad * 2;
  const startX = pad + Math.round(sound.trimStart * (width - pad * 2));
  const endX = pad + Math.round(sound.trimEnd * (width - pad * 2));

  // A faint centre line keeps an empty region readable even when the clip is quiet.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(pad, mid, width - pad * 2, 1);

  if (!data) {
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '11px "Segoe UI", system-ui';
    ctx.fillText('waveform unavailable', 14, mid + 4);
    return;
  }

  // Peak envelope: bars outside the trim fade back, the selection keeps the pad colour.
  const barWidth = (width - pad * 2) / data.length;
  for (let i = 0; i < data.length; i += 1) {
    const x = pad + i * barWidth;
    const inside = x >= startX && x <= endX;
    const barHeight = Math.max(1, data[i] * usable);
    ctx.fillStyle = inside ? sound.color || '#8b74ff' : 'rgba(255,255,255,0.18)';
    ctx.fillRect(x, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
  }

  // Fade-in and fade-out shape the volume, so show them where they act.
  const region = Math.max(1, endX - startX);
  const fadeInPx = Math.min(region, ((sound.fadeIn ?? 0) / 1000 / Math.max(0.01, playLength(sound))) * region);
  const fadeOutPx = Math.min(region, ((sound.fadeOut ?? 0) / 1000 / Math.max(0.01, playLength(sound))) * region);
  ctx.strokeStyle = 'rgba(233,237,246,0.5)';
  ctx.lineWidth = 1.5;
  if (fadeInPx > 1) {
    ctx.beginPath();
    ctx.moveTo(startX, top + usable);
    ctx.lineTo(startX + fadeInPx, top);
    ctx.stroke();
  }
  if (fadeOutPx > 1) {
    ctx.beginPath();
    ctx.moveTo(endX - fadeOutPx, top);
    ctx.lineTo(endX, top + usable);
    ctx.stroke();
  }

  ctx.fillStyle = sound.color || '#8b74ff';
  ctx.fillRect(startX, top, 2, usable);
  ctx.fillRect(endX - 2, top, 2, usable);

  ctx.fillStyle = 'rgba(61,220,151,0.95)';
  ctx.font = '600 9px "Segoe UI", system-ui';
  ctx.fillText('IN', Math.min(width - 16, Math.max(pad, startX + 4)), height - 3);
  const outLabel = 'OUT';
  ctx.fillText(outLabel, Math.min(width - 24, Math.max(pad, endX - 24)), height - 3);
}

function deleteButton(sound: Sound, label = 'Delete'): HTMLButtonElement {
  const button = h('button', { class: 'btn del', text: label }) as HTMLButtonElement;
  let armed = false;
  let timer = 0;
  button.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      button.classList.add('armed');
      button.textContent = 'Click again to delete';
      timer = window.setTimeout(() => {
        armed = false;
        button.classList.remove('armed');
        button.textContent = label;
      }, 4000);
      return;
    }
    window.clearTimeout(timer);
    void deleteSound(sound);
  });
  return button;
}

function loudnessLufs(sound: Sound): string {
  return sound.lufs === undefined ? 'Not measured' : `${sound.lufs.toFixed(1)} LUFS`;
}

function loudnessPeak(sound: Sound): string {
  return sound.peak !== undefined && sound.peak > 0 ? `${(20 * Math.log10(sound.peak)).toFixed(1)} dBFS` : '—';
}

async function undoDelete(token: string): Promise<void> {
  try {
    const result = await window.api.undoDelete(token);
    state.hotkeyFailures = result.hotkeyFailures;
    if (!result.restored.length) {
      toast('That delete can no longer be undone — the file is already in the Recycle Bin.', true);
      return;
    }
    for (const entry of result.restored) {
      const index = Math.min(entry.index, state.lib.sounds.length);
      state.lib.sounds.splice(index, 0, entry.sound);
      lastSent.sounds.set(entry.sound.id, JSON.stringify(entry.sound));
      state.missing.delete(entry.sound.id);
    }
    renderAll();
    toast(
      result.restored.length === 1
        ? `Restored “${result.restored[0].sound.name}”`
        : `Restored ${result.restored.length} sounds`,
    );
  } catch (err) {
    toast(`Could not undo: ${(err as Error).message}`, true);
  }
}

async function deleteSound(sound: Sound): Promise<void> {
  let token: string | null = null;
  try {
    const result = await window.api.deleteSound(sound.id);
    state.hotkeyFailures = result.hotkeyFailures;
    token = result.token;
  } catch (err) {
    toast(`Could not delete "${sound.name}": ${(err as Error).message}`, true);
    return;
  }
  state.lib.sounds = state.lib.sounds.filter((entry) => entry.id !== sound.id);
  lastSent.sounds.delete(sound.id);
  state.missing.delete(sound.id);
  engine.forget(sound.id);
  peaks.delete(sound.id);
  if (state.editing === sound.id) {
    state.editing = null;
    state.capturing = null;
  }
  renderAll();
  toast(
    `Deleted “${sound.name}”`,
    false,
    token ? { label: 'Undo', run: () => void undoDelete(token as string) } : undefined,
  );
}

// --------------------------------------------------------------- selection

let bulkArmed = false;
let bulkTimer = 0;

function resetBulkDelete(): void {
  bulkArmed = false;
  window.clearTimeout(bulkTimer);
  deleteSelectedBtn.textContent = 'Delete';
}

function setSelecting(on: boolean): void {
  state.selecting = on;
  state.selected.clear();
  resetBulkDelete();
  selectBtn.textContent = on ? '✓ Done' : '☑ Select';
  selectBtn.setAttribute('aria-pressed', String(on));
  selectBtn.classList.toggle('primary', on);
  renderGrid();
}

function renderBulkCollectionOptions(): void {
  bulkCollectionEl.replaceChildren(
    h('option', { value: '', text: 'Move to collection…', disabled: true, selected: true }),
    h('option', { value: '__unsorted', text: 'Unsorted' }),
    ...state.lib.scenes.map((scene) => h('option', { value: scene, text: scene })),
  );
  bulkCollectionEl.value = '';
  bulkCollectionEl.disabled = state.selected.size === 0;
}

function favoriteSelected(): void {
  const ids = new Set(state.selected);
  const sounds = state.lib.sounds.filter((sound) => ids.has(sound.id));
  if (!sounds.length) return;
  const favorite = !sounds.every((sound) => sound.favorite);
  for (const sound of sounds) sound.favorite = favorite;
  save();
  renderGrid();
  if (state.editing && ids.has(state.editing)) renderEditor();
  toast(`${favorite ? 'Favorited' : 'Unfavorited'} ${sounds.length} sound${sounds.length === 1 ? '' : 's'}`);
}

function moveSelectedToCollection(scene: string): void {
  const ids = new Set(state.selected);
  const sounds = state.lib.sounds.filter((sound) => ids.has(sound.id));
  const changed = sounds.filter((sound) => sound.scene !== scene);
  const target = scene ? `“${scene}”` : 'Unsorted';
  if (!changed.length) {
    toast(`Those sounds are already in ${target}.`);
    return;
  }
  for (const sound of changed) sound.scene = scene;
  save();
  renderGrid();
  if (state.editing && ids.has(state.editing)) renderEditor();
  toast(`Moved ${changed.length} sound${changed.length === 1 ? '' : 's'} to ${target}`);
}

function renderSelectionBar(): void {
  selectionBarEl.hidden = !state.selecting;
  gridEl.classList.toggle('selecting', state.selecting);
  if (!state.selecting) return;
  selectionCountEl.textContent = `${state.selected.size} selected`;
  deleteSelectedBtn.disabled = state.selected.size === 0;
  exportSelectedBtn.disabled = state.selected.size === 0;
  favoriteSelectedBtn.disabled = state.selected.size === 0;
  const selectedSounds = state.lib.sounds.filter((sound) => state.selected.has(sound.id));
  const allFavorite = selectedSounds.length > 0 && selectedSounds.every((sound) => sound.favorite);
  favoriteSelectedBtn.textContent = allFavorite ? '★ Unfavorite' : '☆ Favorite';
  favoriteSelectedBtn.title = allFavorite
    ? 'Remove all selected sounds from favorites'
    : 'Add all selected sounds to favorites';
  renderBulkCollectionOptions();
}

function toggleSelected(id: string): void {
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  resetBulkDelete();
  renderGrid();
}

async function deleteSelected(): Promise<void> {
  const ids = [...state.selected];
  const wanted = new Set(ids);
  if (!ids.length) return;
  let token: string | null = null;
  try {
    const result = await window.api.deleteSounds(ids);
    state.hotkeyFailures = result.hotkeyFailures;
    token = result.token;
  } catch (err) {
    toast(`Could not delete: ${(err as Error).message}`, true);
    return;
  }
  state.lib.sounds = state.lib.sounds.filter((sound) => !wanted.has(sound.id));
  for (const id of ids) {
    lastSent.sounds.delete(id);
    state.missing.delete(id);
    engine.forget(id);
    peaks.delete(id);
  }
  if (state.editing && ids.includes(state.editing)) {
    state.editing = null;
    state.capturing = null;
  }
  setSelecting(false);
  renderAll();
  toast(
    `Deleted ${ids.length} sound${ids.length === 1 ? '' : 's'}`,
    false,
    token ? { label: 'Undo', run: () => void undoDelete(token as string) } : undefined,
  );
}

// ---------------------------------------------------------------- hotkeys

function toAccelerator(event: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (event.ctrlKey) mods.push('Control');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Super');

  const key = event.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;

  let name = '';
  if (/^F\d{1,2}$/.test(key)) name = key;
  else if (key.length === 1 && /[a-zA-Z0-9]/.test(key)) name = key.toUpperCase();
  else {
    const map: Record<string, string> = {
      ' ': 'Space',
      Escape: 'Escape',
      Enter: 'Return',
      Tab: 'Tab',
      Backspace: 'Backspace',
      Delete: 'Delete',
      ArrowUp: 'Up',
      ArrowDown: 'Down',
      ArrowLeft: 'Left',
      ArrowRight: 'Right',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      Insert: 'Insert',
      '-': '-',
      '=': '=',
      '+': 'Plus',
      ',': 'Comma',
      '.': 'Period',
      '/': 'Slash',
      ';': 'Semicolon',
      "'": "'",
      '[': '[',
      ']': ']',
      '\\': '\\',
      '`': '`',
    };
    name = map[key] ?? '';
  }
  if (!name) return null;
  return [...mods, name].join('+');
}

type GlobalHotkeySlot = 'panic' | 'show' | 'record';

function globalHotkeyOwner(
  accelerator: string,
  ignore?: GlobalHotkeySlot,
): { label: string; hotkey: string } | null {
  const key = accelerator.trim().toLowerCase();
  if (!key) return null;
  const entries: { slot: GlobalHotkeySlot; label: string; hotkey: string }[] = [
    { slot: 'panic', label: 'Stop everything', hotkey: state.lib.settings.panicHotkey },
    { slot: 'show', label: 'Show Sidetone', hotkey: state.lib.settings.showHotkey },
    { slot: 'record', label: 'Record', hotkey: state.lib.settings.recordHotkey },
  ];
  return (
    entries.find(
      (entry) => entry.slot !== ignore && entry.hotkey && entry.hotkey.trim().toLowerCase() === key,
    ) ?? null
  );
}

function soundHotkeyOwner(accelerator: string, exceptId = ''): { name: string; hotkey: string } | null {
  const key = accelerator.trim().toLowerCase();
  if (!key) return null;
  const sound = state.lib.sounds.find(
    (entry) => entry.id !== exceptId && entry.hotkey && entry.hotkey.trim().toLowerCase() === key,
  );
  return sound ? { name: sound.name, hotkey: sound.hotkey } : null;
}

function assignHotkey(soundId: string, accelerator: string): boolean {
  const global = globalHotkeyOwner(accelerator);
  if (global) {
    toast(`That hotkey is already used by ${global.label} (${global.hotkey}). Choose another.`, true);
    return false;
  }
  for (const sound of state.lib.sounds) {
    if (sound.id !== soundId && sound.hotkey.toLowerCase() === accelerator.toLowerCase()) {
      sound.hotkey = '';
    }
  }
  const sound = state.lib.sounds.find((entry) => entry.id === soundId);
  if (!sound) return false;
  sound.hotkey = accelerator;
  save();
  toast(`Hotkey set: ${accelerator}`);
  renderGrid();
  return true;
}

// ------------------------------------------------------------------- events

function bindEvents(): void {
  navSoundsEl.addEventListener('click', () => setView('sounds'));
  navDeckEl.addEventListener('click', () => setView('deck'));
  navRoutingEl.addEventListener('click', () => setView('routing'));
  navSettingsEl.addEventListener('click', () => setView('settings'));

  $<HTMLButtonElement>('btnAdd').addEventListener('click', openAddDialog);
  addCloseBtn.addEventListener('click', closeAddDialog);
  addDialogEl.addEventListener('click', (event) => {
    if (event.target === addDialogEl) closeAddDialog();
  });
  addFilesBtn.addEventListener('click', () => {
    closeAddDialog();
    void importViaDialog();
  });
  addLinkBtn.addEventListener('click', () => {
    closeAddDialog();
    openLink();
  });
  addLibraryBtn.addEventListener('click', () => {
    closeAddDialog();
    void inspectLibraryPack();
  });
  addRecordBtn.addEventListener('click', () => {
    closeAddDialog();
    void openRecord();
  });

  sideStopBtn.addEventListener('click', () => void engine.stopAll());

  newCollectionBtn.addEventListener('click', beginNewCollection);
  selectBtn.addEventListener('click', () => setSelecting(!state.selecting));
  clearSelectionBtn.addEventListener('click', () => setSelecting(false));
  exportSelectedBtn.addEventListener('click', () => {
    if (!state.selected.size) return;
    void exportLibrary([...state.selected]);
  });
  favoriteSelectedBtn.addEventListener('click', favoriteSelected);
  bulkCollectionEl.addEventListener('change', () => {
    const target = bulkCollectionEl.value;
    bulkCollectionEl.value = '';
    if (!target || !state.selected.size) return;
    moveSelectedToCollection(target === '__unsorted' ? '' : target);
  });
  deleteSelectedBtn.addEventListener('click', () => {
    if (!state.selected.size) return;
    if (!bulkArmed) {
      bulkArmed = true;
      deleteSelectedBtn.textContent = `Confirm: move ${state.selected.size} to Recycle Bin`;
      bulkTimer = window.setTimeout(resetBulkDelete, 4000);
      return;
    }
    void deleteSelected();
  });

  panicBtn.addEventListener('click', () => {
    state.capturingPanic = !state.capturingPanic;
    state.capturingShow = false;
    state.capturingRecord = false;
    refreshControls();
  });
  showHotkeyBtn.addEventListener('click', () => {
    state.capturingShow = !state.capturingShow;
    state.capturingPanic = false;
    state.capturingRecord = false;
    state.capturing = null;
    refreshControls();
  });
  showHotkeyClearBtn.addEventListener('click', () => {
    state.lib.settings.showHotkey = '';
    state.capturingShow = false;
    save();
    refreshControls();
  });
  closeToTrayCheck.addEventListener('change', () => {
    state.lib.settings.closeToTray = closeToTrayCheck.checked;
    save();
  });
  openAtLoginCheck.addEventListener('change', () => {
    state.lib.settings.openAtLogin = openAtLoginCheck.checked;
    save();
  });
  updateActionBtn.addEventListener('click', () => {
    if (!updateState) return;
    const action = updateState;
    void (async () => {
      try {
        if (action.status === 'available') await window.api.downloadUpdate();
        else if (action.status === 'ready') await window.api.installUpdate();
        else await window.api.checkForUpdates();
      } catch (err) {
        toast(`Update failed: ${(err as Error).message}`, true);
      }
    })();
  });

  exportBtn.addEventListener('click', () => void exportLibrary());
  importBtn.addEventListener('click', () => void inspectLibraryPack());
  profileBackupBtn.addEventListener('click', () => void exportProfile());
  profileRestoreBtn.addEventListener('click', () => void inspectProfile());
  backupsBtn.addEventListener('click', () => void openBackups());
  backupCloseBtn.addEventListener('click', closeBackup);
  backupFolderBtn.addEventListener('click', () => void window.api.openBackupsFolder());
  packCloseBtn.addEventListener('click', closePack);
  packCancelBtn.addEventListener('click', closePack);
  packImportBtn.addEventListener('click', () => void runPackImport());
  packModeEl.addEventListener('change', () => {
    packTargetRowEl.hidden = packModeEl.value !== 'single';
  });
  packTargetEl.addEventListener('change', () => {
    const isNew = packTargetEl.value === '__new';
    packNewCollectionEl.hidden = !isNew;
    if (isNew) packNewCollectionEl.focus();
  });
  profileCloseBtn.addEventListener('click', closeProfile);
  profileCancelBtn.addEventListener('click', closeProfile);
  profileRestoreGoBtn.addEventListener('click', () => void runProfileRestore());
  panicClearBtn.addEventListener('click', () => {
    state.lib.settings.panicHotkey = '';
    state.capturingPanic = false;
    save();
    refreshControls();
    renderStatus();
  });

  window.addEventListener('beforeunload', flushOnUnload);
  window.api.onStopAll(() => void engine.stopAll());
  $<HTMLButtonElement>('btnCable').addEventListener('click', () => {
    const cable = cableOutput();
    if (!cable) {
      toast(
        isWindows
          ? 'No virtual cable output found. Press Install VB-CABLE in this panel.'
          : 'No virtual sink found. Create one with pactl load-module module-null-sink sink_name=Soundboard, then press Refresh.',
        true,
      );
      return;
    }
    selectCable(cable);
    toast(`Sidetone output → ${cable.label}`);
  });
  cableInstallBtn.addEventListener('click', () => void installCable());
  cableSiteBtn.addEventListener('click', () => void window.api.openCableSite());

  $<HTMLButtonElement>('btnMicPerm').addEventListener('click', () => void grantAccess());
  $<HTMLButtonElement>('btnFolder').addEventListener('click', () => void window.api.openSoundsFolder());
  diagnosticsBtn.addEventListener('click', () => void copyDiagnostics());
  openLogBtn.addEventListener('click', () => void window.api.openLogFolder());
  sourceBtn.addEventListener('click', () => void window.api.openSource());

  sideRecordBtn.addEventListener('click', () => {
    if (recordPanelEl.hidden) void openRecord();
    else closeRecord();
  });
  recordCloseBtn.addEventListener('click', closeRecord);
  recordRefreshBtn.addEventListener('click', () => {
    void refreshDevices().then(fillRecordSources);
  });
  recordSourceEl.addEventListener('change', rememberRecordSource);
  recordChannelEl.addEventListener('change', rememberRecordChannel);
  recordGoBtn.addEventListener('click', () => {
    if (recording.active) stopRecording();
    else void startRecording();
  });
  recordBarStopBtn.addEventListener('click', stopRecording);
  recordHotkeyBtn.addEventListener('click', () => {
    state.capturingRecord = !state.capturingRecord;
    state.capturingPanic = false;
    state.capturingShow = false;
    state.capturing = null;
    refreshControls();
  });
  recordHotkeyClearBtn.addEventListener('click', () => {
    state.lib.settings.recordHotkey = '';
    state.capturingRecord = false;
    save();
    refreshControls();
  });

  $<HTMLButtonElement>('btnTts').addEventListener('click', () => {
    if (ttsPanelEl.hidden) openTts();
    else closeTts();
  });
  $<HTMLButtonElement>('btnTtsClose').addEventListener('click', closeTts);
  $<HTMLButtonElement>('btnSay').addEventListener('click', () => void speak(false));
  $<HTMLButtonElement>('btnTtsLocal').addEventListener('click', () => void speak(true));
  $<HTMLButtonElement>('btnTtsSave').addEventListener('click', () => void saveSpeak());
  ttsVoiceEl.addEventListener('change', () => {
    state.lib.settings.ttsVoice = ttsVoiceEl.value;
    save();
  });
  ttsRateEl.addEventListener('input', () => {
    state.lib.settings.ttsRate = Number(ttsRateEl.value);
    ttsRateOut.textContent = ttsRateEl.value;
    save();
  });
  ttsTextEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void speak(false);
    }
  });
  $<HTMLButtonElement>('btnTtsRefresh').addEventListener('click', () => void loadTtsVoices(true));
  const ttsDutchBtn = $<HTMLButtonElement>('btnTtsDutch');
  // espeak-ng is installed by the package manager, so there is nothing to open.
  if (!isWindows) ttsDutchBtn.hidden = true;
  ttsDutchBtn.addEventListener('click', () => void window.api.openSpeechSettings());
  if (!isWindows) $<HTMLElement>('ttsLinuxHint').hidden = false;
  if (!isWindows) $<HTMLElement>('ttsLinuxHint').textContent = TTS_LINUX_HINT;
  $<HTMLElement>('openAtLoginTitle').textContent = isWindows ? 'Start with Windows' : 'Start at login';
  if (!isWindows) {
    // The cable steps name Windows tools; Linux has the same thing as a sink.
    $<HTMLElement>('platformName').textContent = 'Linux';
    $<HTMLElement>('platformLine').textContent = 'Linux';
    $<HTMLElement>('cableCheckDiscord').textContent = "Check in Discord: set its input to Monitor of Soundboard.";
    $<HTMLElement>('cableCheckHint').textContent =
      'A null sink is where sounds go in; Discord listens to its monitor.';
    $<HTMLElement>('recordHint').textContent =
      'Input covers microphones, line-in and virtual sinks. To record what the computer plays, pick the “Monitor of …” input of your sink.';
  }

  $<HTMLButtonElement>('btnLinkClose').addEventListener('click', closeLink);
  linkDoneButton.addEventListener('click', closeLink);
  $<HTMLButtonElement>('btnLinkGo').addEventListener('click', () => void downloadLink());
  $<HTMLButtonElement>('btnLinkCancel').addEventListener('click', () => {
    linkStatusEl.textContent = 'Cancelling…';
    void window.api.cancelLink();
  });
  $<HTMLButtonElement>('btnLinkUpdate').addEventListener('click', () => void updateDownloader());
  linkUrlEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void downloadLink();
    }
  });
  linkUrlEl.addEventListener('input', clearLinkPreview);
  linkFormatEl.addEventListener('change', () => {
    state.lib.settings.linkFormat = linkFormatEl.value as LinkFormat;
    save();
  });
  $<HTMLButtonElement>('btnLinkInfo').addEventListener('click', () => void inspectLink());
  $<HTMLButtonElement>('btnSpotifyAll').addEventListener('click', () => setSpotifySelection(true));
  $<HTMLButtonElement>('btnSpotifyNone').addEventListener('click', () => setSpotifySelection(false));

  boardSel.addEventListener('change', () => {
    state.lib.settings.boardDeviceId = boardSel.value;
    state.lib.settings.boardDeviceLabel = boardSel.value ? boardSel.selectedOptions[0]?.text ?? '' : '';
    save();
    void applyRouting();
  });
  monitorSel.addEventListener('change', () => {
    state.lib.settings.monitorDeviceId = monitorSel.value;
    state.lib.settings.monitorDeviceLabel = monitorSel.value ? monitorSel.selectedOptions[0]?.text ?? '' : '';
    save();
    void applyRouting();
  });
  micSel.addEventListener('change', () => {
    state.lib.settings.micDeviceId = micSel.value;
    state.lib.settings.micDeviceLabel = micSel.value ? micSel.selectedOptions[0]?.text ?? '' : '';
    save();
    if (state.lib.settings.micPassthrough) void applyRouting(true);
    else updateWarning();
  });

  const passthrough = $<HTMLInputElement>('chkPassthrough');
  passthrough.addEventListener('change', () => {
    if (passthrough.checked) void enableMic();
    else void disableMic();
  });

  duckCheck.addEventListener('change', () => {
    state.lib.settings.duckSounds = duckCheck.checked;
    void engine.setDucking(duckCheck.checked);
    save();
    refreshControls();
  });

  duckThresholdEl.addEventListener('input', () => {
    state.lib.settings.duckThreshold = Number(duckThresholdEl.value);
    duckThresholdOut.textContent = `${duckThresholdEl.value} dB`;
    engine.setLevels(effectiveSettings());
    save();
  });

  duckAmountEl.addEventListener('input', () => {
    state.lib.settings.duckAmount = Number(duckAmountEl.value) / 100;
    duckAmountOut.textContent = `${duckAmountEl.value}%`;
    engine.setLevels(effectiveSettings());
    save();
  });

  const local = $<HTMLInputElement>('chkLocal');
  local.addEventListener('change', () => {
    state.lib.settings.localMonitor = local.checked;
    save();
  });

  const bindVolume = (
    inputs: HTMLInputElement[],
    key: 'micVolume' | 'soundsVolume' | 'masterVolume',
  ): void => {
    for (const input of inputs) {
      input.addEventListener('input', () => {
        state.lib.settings[key] = Number(input.value);
        syncVolumeControls(state.lib.settings);
        engine.setLevels(effectiveSettings());
        save();
      });
    }
  };
  bindVolume([$<HTMLInputElement>('micVolume'), routeMicVolumeEl], 'micVolume');
  bindVolume([soundsVolumeEl, routeSoundsVolumeEl], 'soundsVolume');
  bindVolume([$<HTMLInputElement>('masterVolume'), routeMasterVolumeEl], 'masterVolume');

  micTransportCheck.addEventListener('change', () => {
    if (micTransportCheck.checked) void enableMic();
    else void disableMic();
  });

  navigator.mediaDevices?.addEventListener('devicechange', () => void handleDeviceChange());

  let focusRefreshTimer = 0;
  window.addEventListener('focus', () => {
    window.clearTimeout(focusRefreshTimer);
    focusRefreshTimer = window.setTimeout(() => void refreshFromDisk(true), 500);
  });

  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    renderGrid();
  });

  sortSel.addEventListener('change', () => {
    const next = sortSel.value as SortBy;
    if (next === state.lib.settings.sortBy) return;
    if (next === 'manual') {
      // Start from the order the pads are in right now, so nothing jumps.
      sortList([...state.lib.sounds], state.lib.settings.sortBy).forEach((sound, index) => {
        sound.order = index;
      });
    }
    state.lib.settings.sortBy = next;
    save();
    renderGrid();
  });

  window.addEventListener(
    'keydown',
    (event) => {
      if (state.capturingPanic) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
          state.capturingPanic = false;
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the panic key does not steal normal typing.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'panic');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.panicHotkey = accelerator;
        state.capturingPanic = false;
        save();
        refreshControls();
        renderStatus();
        toast(`Stop everything: ${accelerator}`);
        return;
      }

      if (state.capturingShow) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          state.capturingShow = false;
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the hotkey works from other apps.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'show');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.showHotkey = accelerator;
        state.capturingShow = false;
        save();
        refreshControls();
        toast(`Show Sidetone: ${accelerator}`);
        return;
      }

      if (state.capturingRecord) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          state.capturingRecord = false;
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the record hotkey works from other apps.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'record');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.recordHotkey = accelerator;
        state.capturingRecord = false;
        save();
        refreshControls();
        toast(`Record hotkey: ${accelerator}`);
        return;
      }

      if (state.capturing) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          state.capturing = null;
          renderEditor();
          focusEditorHotkey();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        const isFunctionKey = /^F\d{1,2}$/.test(accelerator);
        if (!isFunctionKey && !/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt (or use an F-key) so the hotkey does not steal normal typing.', true);
          return;
        }
        const soundId = state.capturing;
        if (assignHotkey(soundId, accelerator)) {
          state.capturing = null;
          renderEditor();
          focusEditorHotkey();
        }
        return;
      }

      if (state.editing && event.key === 'Tab' && trapEditorTab(event)) return;

      if (state.editing && event.key === 'Escape') {
        event.preventDefault();
        closeEditor();
        return;
      }

      if (isTyping(event.target)) return;

      if (
        state.lib.settings.sortBy === 'manual' &&
        event.altKey &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      ) {
        const pad = (document.activeElement as HTMLElement | null)?.closest('.pad') as HTMLElement | null;
        const id = pad?.dataset.id;
        if (id) {
          event.preventDefault();
          moveByOffset(id, event.key === 'ArrowLeft' ? -1 : 1);
          return;
        }
      }

      if (event.key === 'Escape' && state.selecting) {
        event.preventDefault();
        setSelecting(false);
        return;
      }

      if (event.key === 'Escape') {
        // A drawer or the editor closes first; only a bare window press stops everything.
        if (!ttsPanelEl.hidden) return void closeTts();
        if (!linkPanelEl.hidden) return void closeLink();
        if (!packPanelEl.hidden) return void closePack();
        if (!profilePanelEl.hidden) return void closeProfile();
        if (!backupPanelEl.hidden) return void closeBackup();
        if (!recordPanelEl.hidden) return void closeRecord();
        if (state.editing) return void closeEditor();
        if (addDialogEl.open) return void closeAddDialog();
        void engine.stopAll();
        return;
      }
      if (state.editing) return;
      if (/^[1-9]$/.test(event.key) && !state.selecting) {
        const sound = visibleSounds()[Number(event.key) - 1];
        if (sound) {
          event.preventDefault();
          void trigger(sound);
        }
      }
    },
    true,
  );

  // Dropping files still works everywhere; nothing is drawn over the window for it.
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (!event.dataTransfer) return;
    // A pad drag only allows "move"; claiming "copy" here would cancel the drop.
    event.dataTransfer.dropEffect = dragging || draggingScene ? 'move' : 'copy';
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    if (draggingScene) return;
    void importDropped(event);
  });
}

async function importDropped(event: DragEvent): Promise<void> {
  try {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const accepted: { name: string; data: Uint8Array }[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (!AUDIO_EXT.has(ext)) {
        rejected.push(file.name);
        continue;
      }
      const buffer = await file.arrayBuffer();
      accepted.push({ name: file.name, data: new Uint8Array(buffer) });
    }
    if (rejected.length) toast(`Skipped unsupported file${rejected.length === 1 ? '' : 's'}: ${rejected.join(', ')}`, true);
    if (!accepted.length) return;
    await afterImport(await window.api.importBuffers(accepted));
  } catch (err) {
    toast(`Could not add dropped files: ${cleanIpcError(err)}`, true);
  }
}

async function importViaDialog(): Promise<void> {
  try {
    await afterImport(await window.api.importFiles());
  } catch (err) {
    toast(`Could not add files: ${cleanIpcError(err)}`, true);
  }
}

async function afterImport(result: ImportResult): Promise<void> {
  if (result.skipped) {
    toast(
      `${result.skipped} file${result.skipped === 1 ? ' is' : 's are'} already in the library — not added again.`,
      true,
    );
  }
  if (!result.created.length) return;
  for (const sound of result.created) adoptSound(sound);
  renderAll();
  for (const sound of result.created) void fillDuration(sound);
  toast(`Added ${result.created.length} sound${result.created.length === 1 ? '' : 's'}`);
  save();
}

async function refreshFromDisk(announce: boolean): Promise<void> {
  try {
    const result = await window.api.refreshLibrary();
    const previousMissing = state.missing;
    const nextMissing = new Set(result.missing);
    const missingChanged =
      previousMissing.size !== nextMissing.size || [...nextMissing].some((id) => !previousMissing.has(id));
    state.missing = nextMissing;
    let added = 0;
    for (const sound of result.added) {
      if (state.lib.sounds.some((entry) => entry.id === sound.id)) continue;
      adoptSound(sound);
      added += 1;
    }
    if (added) {
      for (const sound of result.added) void fillDuration(sound);
      renderScenes();
      renderGrid();
      if (announce) toast(`Found ${added} new sound${added === 1 ? '' : 's'} in the sounds folder`);
    } else if (missingChanged) {
      renderGrid();
    }
  } catch {
    /* the sounds folder may be temporarily unavailable */
  }
}

async function fillDuration(sound: Sound): Promise<void> {
  if (sound.duration) return;
  const buffer = await engine.getBuffer(sound, 'board');
  if (buffer && !sound.duration) {
    sound.duration = buffer.duration;
    save();
    renderGrid();
    if (state.editing === sound.id) renderEditor();
  }
}

async function backfillDurations(): Promise<void> {
  for (const sound of [...state.lib.sounds]) {
    if (sound.duration) continue;
    await fillDuration(sound);
  }
}

async function grantAccess(): Promise<void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    toast('Microphone access granted — device names are now visible.');
  } catch (err) {
    toast(`Could not access the microphone: ${(err as Error).message}`, true);
  }
  await refreshDevices();
  if (state.lib.settings.micPassthrough) await applyRouting(true);
}

// ---------------------------------------------------------------- recording

type RecordingState = {
  active: boolean;
  starting: boolean;
  stream: MediaStream | null;
  rawStream: MediaStream | null;
  channelContext: AudioContext | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  startedAt: number;
  timer: number | null;
  sourceLabel: string;
  channelLabel: string;
};

const recording: RecordingState = {
  active: false,
  starting: false,
  stream: null,
  rawStream: null,
  channelContext: null,
  recorder: null,
  chunks: [],
  startedAt: 0,
  timer: null,
  sourceLabel: '',
  channelLabel: 'Both channels',
};

function recordingSourceLabel(source: string): string {
  if (source === '__system') return 'System audio';
  const device = state.devices.find((entry) => entry.kind === 'audioinput' && entry.deviceId === source);
  return device?.label || (source ? 'Audio input' : 'System default input');
}

function recordingChannelLabel(channel: RecordChannel): string {
  if (channel === 'left') return 'Left channel';
  if (channel === 'right') return 'Right channel';
  return 'Both channels';
}

function currentRecordChannel(): RecordChannel {
  if (recordPanelEl.hidden) return state.lib.settings.recordChannel;
  return recordChannelEl.value === 'left' || recordChannelEl.value === 'right' ? recordChannelEl.value : 'both';
}

/** Route one side of a stereo input into a separate stream for MediaRecorder. */
async function isolateRecordingChannel(
  raw: MediaStream,
  channel: RecordChannel,
): Promise<{ stream: MediaStream; context: AudioContext | null; label: string }> {
  if (channel === 'both') return { stream: raw, context: null, label: 'Both channels' };
  const track = raw.getAudioTracks()[0];
  const channelCount = track?.getSettings().channelCount ?? 0;
  if (channelCount === 1) {
    toast('That source is mono; recording both channels instead.', true);
    return { stream: raw, context: null, label: 'Both channels (mono source)' };
  }
  const context = new AudioContext();
  try {
    const source = context.createMediaStreamSource(raw);
    const splitter = context.createChannelSplitter(2);
    const destination = context.createMediaStreamDestination();
    source.connect(splitter);
    splitter.connect(destination, channel === 'left' ? 0 : 1);
    await context.resume();
    return {
      stream: destination.stream,
      context,
      label: recordingChannelLabel(channel),
    };
  } catch (err) {
    await context.close().catch(() => undefined);
    throw err;
  }
}

function fillRecordSources(): void {
  const current = state.lib.settings.recordSourceId;
  const inputs = state.devices.filter(
    (device) =>
      device.kind === 'audioinput' &&
      device.deviceId &&
      device.deviceId !== 'default' &&
      device.deviceId !== 'communications',
  );
  const options: [string, string][] = [['', 'System default input']];
  for (const device of inputs) options.push([device.deviceId, device.label || 'Unnamed input']);
  // Chromium captures the computer's own output on Windows only. On Linux the
  // PulseAudio/PipeWire "Monitor of …" input does the same job.
  if (isWindows) options.push(['__system', 'System audio (what you hear)']);
  recordSourceEl.replaceChildren(...options.map(([value, label]) => h('option', { value, text: label })));
  recordSourceEl.value = options.some(([value]) => value === current) ? current : '';
  recordChannelEl.value =
    state.lib.settings.recordChannel === 'left' || state.lib.settings.recordChannel === 'right'
      ? state.lib.settings.recordChannel
      : 'both';
  const labelsHidden = inputs.length > 0 && inputs.every((device) => !device.label);
  recordSourceHintEl.textContent = labelsHidden
    ? 'Device names are hidden until you grant microphone access under Audio routing.'
    : recordSourceEl.value === '__system'
      ? 'Captures everything this computer plays, including the soundboard.'
      : !isWindows && !inputs.some((device) => /monitor/i.test(device.label))
        ? 'To record system audio on Linux, load a monitor source: pactl load-module module-null-sink sink_name=Soundboard, then pick “Monitor of Soundboard”.'
        : '';
}

function rememberRecordSource(): void {
  state.lib.settings.recordSourceId = recordSourceEl.value;
  state.lib.settings.recordSourceLabel = recordSourceEl.selectedOptions[0]?.text ?? '';
  recordSourceHintEl.textContent =
    recordSourceEl.value === '__system'
      ? 'Captures everything this computer plays, including the soundboard.'
      : '';
  save();
}

function rememberRecordChannel(): void {
  state.lib.settings.recordChannel = currentRecordChannel();
  save();
}

function updateRecordUi(): void {
  recordHotkeyBtn.textContent = state.capturingRecord ? 'Press keys…' : state.lib.settings.recordHotkey || 'None';
  recordHotkeyBtn.classList.toggle('recording', state.capturingRecord);
  recordGoBtn.textContent = recording.active ? '■ Stop recording' : recording.starting ? 'Starting…' : '● Start recording';
  recordGoBtn.disabled = recording.starting;
  recordGoBtn.classList.toggle('danger', recording.active);
  recordGoBtn.classList.toggle('primary', !recording.active);
  recordSourceEl.disabled = recording.active || recording.starting;
  recordChannelEl.disabled = recording.active || recording.starting;
  recordHotkeyBtn.disabled = recording.active || recording.starting;
  recordHotkeyClearBtn.disabled = recording.active || recording.starting;
  recordBarSourceEl.textContent = recording.active
    ? `${recording.sourceLabel} · ${recording.channelLabel}`
    : '';
}

async function openRecord(): Promise<void> {
  closePanelsExcept('record');
  recordPanelEl.hidden = false;
  fillRecordSources();
  updateRecordUi();
  recordStatusEl.textContent = recording.active ? 'Recording…' : '';
  await refreshDevices();
  fillRecordSources();
  updateRecordUi();
}

function closeRecord(): void {
  recordPanelEl.hidden = true;
  if (state.capturingRecord) {
    state.capturingRecord = false;
    refreshControls();
  }
}

function startRecordClock(): void {
  if (recording.timer !== null) window.clearInterval(recording.timer);
  const tick = (): void => {
    if (!recording.active) return;
    const elapsed = (Date.now() - recording.startedAt) / 1000;
    recordTimeEl.textContent = formatClock(elapsed);
    if (!recordPanelEl.hidden) recordStatusEl.textContent = `Recording… ${formatClock(elapsed)}`;
  };
  tick();
  recording.timer = window.setInterval(tick, 250);
}

function stopRecordClock(): void {
  if (recording.timer === null) return;
  window.clearInterval(recording.timer);
  recording.timer = null;
}

async function startRecording(): Promise<void> {
  if (recording.active || recording.starting) return;
  state.capturingRecord = false;
  recording.starting = true;
  updateRecordUi();
  recordStatusEl.textContent = 'Starting…';
  let stream: MediaStream | null = null;
  let rawStream: MediaStream | null = null;
  let channelContext: AudioContext | null = null;
  try {
    const requested = recordPanelEl.hidden ? state.lib.settings.recordSourceId : recordSourceEl.value;
    let source = requested;
    if (source === '__system') {
      if (navigator.userActivation && !navigator.userActivation.isActive) {
        void openRecord();
        throw new Error(
          'System audio needs one click to start. Press “Start recording” in the Record panel; the global hotkey works with microphones and other inputs.',
        );
      }
      stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
    } else {
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: source ? { ...baseAudio, deviceId: { exact: source } } : baseAudio,
          video: false,
        });
      } catch (err) {
        if (!source) throw err;
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio, video: false });
        source = '';
        toast('That input was unavailable; recording from the system default instead.', true);
      }
    }
    if (!stream.getAudioTracks().length) throw new Error('That source has no audio.');

    rawStream = stream;
    const channel = currentRecordChannel();
    const isolated = await isolateRecordingChannel(rawStream, channel);
    stream = isolated.stream;
    channelContext = isolated.context;

    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recording.stream = stream;
    recording.rawStream = rawStream;
    recording.channelContext = channelContext;
    recording.recorder = recorder;
    recording.chunks = [];
    recording.startedAt = Date.now();
    recording.sourceLabel = recordingSourceLabel(source);
    recording.channelLabel = isolated.label;
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size) recording.chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => finishRecording(recorder.mimeType));
    recorder.addEventListener('error', () => {
      toast('The recorder stopped unexpectedly.', true);
      stopRecording();
    });
    recorder.start(250);

    recording.active = true;
    recording.starting = false;
    recordBarEl.hidden = false;
    recordTimeEl.textContent = '0:00';
    startRecordClock();
    updateRecordUi();
    recordStatusEl.textContent = 'Recording… press the hotkey again or Stop when done.';
    if (!recordPanelEl.hidden) {
      recordSourceEl.value = source;
      recordChannelEl.value = channel;
    }
    const shortcut = state.lib.settings.recordHotkey;
    toast(
      `Recording from ${recording.sourceLabel} (${recording.channelLabel})${shortcut ? ` — press ${shortcut} to finish` : ' — press Stop when done'}.`,
    );
  } catch (err) {
    stream?.getTracks().forEach((track) => track.stop());
    rawStream?.getTracks().forEach((track) => track.stop());
    if (channelContext) void channelContext.close().catch(() => undefined);
    recording.stream = null;
    recording.rawStream = null;
    recording.channelContext = null;
    recording.recorder = null;
    recording.active = false;
    recording.starting = false;
    recordStatusEl.textContent = '';
    updateRecordUi();
    toast(`Could not start recording: ${(err as Error).message}`, true);
  }
}

function stopRecording(): void {
  const recorder = recording.recorder;
  if (!recorder || recorder.state === 'inactive') return;
  recordStatusEl.textContent = 'Stopping…';
  recorder.stop();
}

function finishRecording(mimeType: string): void {
  const stream = recording.stream;
  const rawStream = recording.rawStream;
  const channelContext = recording.channelContext;
  const chunks = recording.chunks;
  const duration = Math.max(0.1, (Date.now() - recording.startedAt) / 1000);
  recording.active = false;
  recording.starting = false;
  recording.stream = null;
  recording.rawStream = null;
  recording.channelContext = null;
  recording.recorder = null;
  recording.chunks = [];
  recording.channelLabel = 'Both channels';
  stopRecordClock();
  stream?.getTracks().forEach((track) => track.stop());
  rawStream?.getTracks().forEach((track) => track.stop());
  if (channelContext) void channelContext.close().catch(() => undefined);
  recordBarEl.hidden = true;
  updateRecordUi();
  void window.api.showWindow().catch(() => undefined);

  const type = mimeType || chunks[0]?.type || 'audio/webm';
  const blob = new Blob(chunks, { type });
  if (blob.size < 512) {
    recordStatusEl.textContent = 'That recording was empty.';
    toast('The recording was empty — check the selected source.', true);
    return;
  }
  const extension: 'ogg' | 'webm' = type.includes('ogg') ? 'ogg' : 'webm';
  recordStatusEl.textContent = `Recorded ${formatClock(duration)} — name it and save.`;
  openRecordingSaveDialog(blob, duration, extension);
}

function defaultRecordingName(): string {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `Recording ${time}`;
}

function openRecordingSaveDialog(blob: Blob, duration: number, extension: 'webm' | 'ogg'): void {
  const url = URL.createObjectURL(blob);
  const dialog = h('dialog', { class: 'confirmDialog recordDialog', 'aria-label': 'Save recording' });
  const title = h('h2', { text: 'Save recording' });
  const meta = h('div', { class: 'recordMeta', text: `${formatClock(duration)} · ${formatBytes(blob.size)}` });
  const audio = h('audio', { class: 'recordPreview', controls: '', src: url }) as HTMLAudioElement;
  const nameInput = h('input', {
    class: 'edInput',
    value: defaultRecordingName(),
    maxlength: '80',
    'aria-label': 'Recording name',
  }) as HTMLInputElement;
  const sceneSelect = h('select', { class: 'edSelect', 'aria-label': 'Recording collection' }) as HTMLSelectElement;
  sceneSelect.append(h('option', { value: '', text: 'Unsorted' }));
  for (const scene of state.lib.scenes) sceneSelect.append(h('option', { value: scene, text: scene }));
  sceneSelect.append(h('option', { value: '__new', text: 'New collection…' }));
  if (state.scene !== 'all' && state.scene !== 'favorites' && state.lib.scenes.includes(state.scene)) {
    sceneSelect.value = state.scene;
  }
  const newScene = h('input', {
    class: 'edInput',
    placeholder: 'New collection name',
    maxlength: '24',
    hidden: true,
  }) as HTMLInputElement;
  sceneSelect.addEventListener('change', () => {
    newScene.hidden = sceneSelect.value !== '__new';
    if (!newScene.hidden) newScene.focus();
  });

  const actions = h('div', { class: 'confirmActions' });
  const discard = h('button', { class: 'btn ghost', text: 'Discard' });
  const saveBtn = h('button', { class: 'btn primary', text: 'Save and edit' });
  let closed = false;
  let saving = false;
  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    URL.revokeObjectURL(url);
    dialog.remove();
  };
  discard.addEventListener('click', () => dialog.close('discard'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !saving) dialog.close('discard');
  });
  dialog.addEventListener('cancel', (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener('close', cleanup, { once: true });
  saveBtn.addEventListener('click', () => {
    void (async () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return;
      }
      let scene = sceneSelect.value === '__new' ? newScene.value.trim() : sceneSelect.value;
      if (sceneSelect.value === '__new' && !scene) {
        newScene.focus();
        return;
      }
      if (/^(all|favorites)$/i.test(scene)) {
        toast('“All” and “Favorites” are reserved names.', true);
        newScene.focus();
        return;
      }
      scene = state.lib.scenes.find((entry) => entry.toLowerCase() === scene.toLowerCase()) ?? scene;
      saving = true;
      saveBtn.disabled = true;
      discard.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const data = new Uint8Array(await blob.arrayBuffer());
        const sound = await window.api.saveRecording({ name, scene, extension, data });
        if (scene && !state.lib.scenes.some((entry) => entry.toLowerCase() === scene.toLowerCase())) {
          state.lib.scenes.push(scene);
        }
        dialog.close('saved');
        adoptSound(sound);
        renderAll();
        void fillDuration(sound);
        save();
        closeRecord();
        openEditor(sound.id);
        window.setTimeout(() => {
          const input = editorEl.querySelector<HTMLInputElement>('.edName');
          input?.focus();
          input?.select();
        }, 0);
        toast(`Saved recording “${sound.name}”`);
      } catch (err) {
        saving = false;
        saveBtn.disabled = false;
        discard.disabled = false;
        saveBtn.textContent = 'Save and edit';
        toast(`Could not save the recording: ${cleanIpcError(err)}`, true);
      }
    })();
  });

  actions.append(discard, saveBtn);
  dialog.append(
    title,
    meta,
    audio,
    h('div', { class: 'edRow' }, h('label', { text: 'Name' }), nameInput),
    h('div', { class: 'edRow' }, h('label', { text: 'Collection' }), sceneSelect, newScene),
    actions,
  );
  document.body.append(dialog);
  dialog.showModal();
  nameInput.focus();
  nameInput.select();
}

function toggleRecording(): void {
  if (recording.active) {
    stopRecording();
    return;
  }
  if (recording.starting || document.querySelector('dialog.recordDialog')) return;
  void startRecording();
}

// --------------------------------------------------------------- text to speech

let ttsVoicesLoaded = false;

const voiceValue = (voice: TtsVoice): string => JSON.stringify([voice.engine, voice.id]);

async function loadTtsVoices(force = false): Promise<void> {
  if (ttsVoicesLoaded && !force) return;
  try {
    const voices = await window.api.ttsVoices(force);
    ttsVoiceEl.replaceChildren();
    if (!voices.length) {
      ttsVoiceEl.append(h('option', { value: '', text: 'No voices installed' }));
      ttsVoiceHintEl.hidden = false;
      ttsVoiceHintEl.textContent = isWindows
        ? 'No Windows voices were found. Open Windows Settings → Time & language → Language & region.'
        : `No espeak-ng voices were found. ${TTS_LINUX_HINT}`;
      return;
    }
    for (const voice of voices) {
      ttsVoiceEl.append(h('option', { value: voiceValue(voice), text: `${voice.name} · ${voice.culture}` }));
    }
    const saved = state.lib.settings.ttsVoice;
    const savedVoice = saved
      ? voices.find((voice) => voiceValue(voice) === saved) ??
        voices.find((voice) => voice.name === saved || voice.id === saved)
      : undefined;
    const dutch = voices.find((voice) => voice.culture.toLowerCase().startsWith('nl'));
    ttsVoiceEl.value = voiceValue(savedVoice ?? dutch ?? voices[0]);
    ttsVoicesLoaded = true;
    ttsVoiceHintEl.hidden = !!dutch;
    ttsVoiceHintEl.textContent = dutch
      ? ''
      : isWindows
        ? 'No Dutch voice on this PC yet. Windows Settings → Time & language → Language & region → Add a language → Nederlands, tick Speech, install it, then press Refresh voices.'
        : 'No Dutch voice in espeak-ng. Install the language pack (for example sudo apt install espeak-ng-data) and press Refresh voices.';
  } catch (err) {
    ttsVoiceEl.replaceChildren(h('option', { value: '', text: 'Voices unavailable' }));
    toast(`Could not list the voices: ${(err as Error).message}`, true);
  }
}

function openTts(): void {
  closePanelsExcept('tts');
  ttsPanelEl.hidden = false;
  void loadTtsVoices();
  ttsTextEl.focus();
}

function closeTts(): void {
  ttsPanelEl.hidden = true;
}

let speaking = false;

async function speak(previewOnly: boolean): Promise<void> {
  if (speaking) return;
  const text = ttsTextEl.value.trim();
  if (!text) {
    toast('Type something for the voice to say.', true);
    ttsTextEl.focus();
    return;
  }
  speaking = true;
  const speakBtn = $<HTMLButtonElement>('btnSay');
  const previewBtn = $<HTMLButtonElement>('btnTtsLocal');
  const label = speakBtn.textContent ?? '▶ Speak';
  speakBtn.disabled = true;
  previewBtn.disabled = true;
  speakBtn.textContent = 'Generating…';
  try {
    const voice = currentVoice();
    const bytes = await window.api.ttsSpeak({
      text,
      voice: voice.id,
      engine: voice.engine,
      rate: Number(ttsRateEl.value),
    });
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const target: 'board' | 'monitor' | 'both' = previewOnly
      ? 'monitor'
      : state.lib.settings.localMonitor
        ? 'both'
        : 'board';
    const played = await engine.playBytes(buffer, target);
    if (!played) toast('The line was generated but could not be played.', true);
  } catch (err) {
    toast(`Text to speech failed: ${(err as Error).message}`, true);
  } finally {
    speaking = false;
    speakBtn.disabled = false;
    previewBtn.disabled = false;
    speakBtn.textContent = label;
  }
}

function currentVoice(): { engine: TtsRequest['engine']; id: string } {
  try {
    const parsed = JSON.parse(ttsVoiceEl.value) as [unknown, unknown];
    if (Array.isArray(parsed)) {
      const engine =
        parsed[0] === 'winrt' ? 'winrt' : parsed[0] === 'espeak' ? 'espeak' : 'sapi';
      return { engine, id: String(parsed[1] ?? '') };
    }
  } catch {
    /* no voice selected */
  }
  return { engine: 'sapi', id: '' };
}

async function saveSpeak(): Promise<void> {
  if (speaking) return;
  const text = ttsTextEl.value.trim();
  if (!text) {
    toast('Type something for the voice to say.', true);
    ttsTextEl.focus();
    return;
  }
  speaking = true;
  const speakBtn = $<HTMLButtonElement>('btnSay');
  const previewBtn = $<HTMLButtonElement>('btnTtsLocal');
  const saveBtn = $<HTMLButtonElement>('btnTtsSave');
  const labels = [speakBtn.textContent ?? '', previewBtn.textContent ?? '', saveBtn.textContent ?? ''];
  for (const button of [speakBtn, previewBtn, saveBtn]) button.disabled = true;
  saveBtn.textContent = 'Saving…';
  try {
    const voice = currentVoice();
    const sound = await window.api.saveTts({
      text,
      voice: voice.id,
      engine: voice.engine,
      rate: Number(ttsRateEl.value),
    });
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    save();
    toast(`Saved “${sound.name}” to the soundboard`);
  } catch (err) {
    toast(`Could not save the voice line: ${cleanIpcError(err)}`, true);
  } finally {
    speaking = false;
    speakBtn.disabled = false;
    previewBtn.disabled = false;
    saveBtn.disabled = false;
    speakBtn.textContent = labels[0];
    previewBtn.textContent = labels[1];
    saveBtn.textContent = labels[2];
  }
}

// ---------------------------------------------------------- library sharing

function closePack(): void {
  packPanelEl.hidden = true;
  state.pack = null;
  packStatusEl.textContent = '';
}

function closeProfile(): void {
  profilePanelEl.hidden = true;
  state.profile = null;
  profileStatusEl.textContent = '';
}

function closeBackup(): void {
  backupPanelEl.hidden = true;
  backupStatusEl.textContent = '';
}

function backupDate(info: BackupInfo): string {
  const date = new Date(info.createdAt);
  return Number.isNaN(date.getTime()) ? info.name : date.toLocaleString();
}

function renderBackupList(): void {
  if (!state.backups.length) {
    backupListEl.replaceChildren(
      h('div', {
        class: 'backupEmpty',
        text: 'No safety copies yet. One is made automatically before each profile or backup restore.',
      }),
    );
    return;
  }
  backupListEl.replaceChildren(
    ...state.backups.map((info) => {
      const missing = info.missingAudio.length
        ? ` · ${info.missingAudio.length} missing audio file${info.missingAudio.length === 1 ? '' : 's'}`
        : '';
      const collections = info.collections.length
        ? `${info.collections.length} collection${info.collections.length === 1 ? '' : 's'}`
        : 'no collections';
      return h(
        'div',
        { class: 'backupItem' },
        h(
          'div',
          {},
          h('div', { class: 'linkPreviewTitle', text: backupDate(info) }),
          h('div', {
            class: 'linkPreviewMeta',
            text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${collections} · ${formatBytes(info.bytes)}${missing}`,
          }),
        ),
        h('button', {
          class: 'btn small',
          text: 'Restore',
          onclick: () => confirmBackupRestore(info),
        }),
      );
    }),
  );
}

async function openBackups(): Promise<void> {
  closePanelsExcept('backup');
  backupPanelEl.hidden = false;
  backupStatusEl.textContent = '';
  backupListEl.replaceChildren(h('div', { class: 'backupEmpty', text: 'Loading backups…' }));
  try {
    state.backups = await window.api.listBackups();
    renderBackupList();
  } catch (err) {
    backupListEl.replaceChildren(
      h('div', { class: 'backupEmpty', text: `Could not read the backups: ${cleanIpcError(err)}` }),
    );
    toast(`Could not read the backups: ${cleanIpcError(err)}`, true);
  }
}

function confirmBackupRestore(info: BackupInfo): void {
  const dialog = h('dialog', { class: 'confirmDialog', 'aria-label': 'Restore backup' });
  const title = h('h2', { text: 'Restore this backup?' });
  const body = h('p', {
    text: `This replaces your current library, collections and settings with the copy from ${backupDate(
      info,
    )}. A fresh safety copy is written first.`,
  });
  const actions = h('div', { class: 'confirmActions' });
  const cancel = h('button', { class: 'btn ghost', text: 'Cancel' });
  const restore = h('button', { class: 'btn danger', text: 'Restore backup' });
  cancel.addEventListener('click', () => dialog.close('cancel'));
  restore.addEventListener('click', () => dialog.close('restore'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close('cancel');
  });
  dialog.addEventListener(
    'close',
    () => {
      const confirmed = dialog.returnValue === 'restore';
      dialog.remove();
      if (confirmed) void runBackupRestore(info);
    },
    { once: true },
  );
  actions.append(cancel, restore);
  dialog.append(title, body, actions);
  document.body.append(dialog);
  dialog.showModal();
  cancel.focus();
}

function renderPackPanel(): void {
  const info = state.pack;
  if (!info) return;
  closePanelsExcept('pack');
  packPanelEl.hidden = false;
  const exported = info.exportedAt ? new Date(info.exportedAt) : null;
  packSummaryEl.replaceChildren(
    h('div', { class: 'linkPreviewTitle', text: info.name }),
    h('div', {
      class: 'linkPreviewMeta',
      text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${info.collections.length} collection${
        info.collections.length === 1 ? '' : 's'
      } · ${formatBytes(info.bytes)}${exported && !Number.isNaN(exported.getTime()) ? ` · exported ${exported.toLocaleDateString()}` : ''}`,
    }),
    h('div', {
      class: 'linkPreviewMeta',
      text: info.collections.length
        ? `Collections: ${info.collections.slice(0, 8).join(', ')}${info.collections.length > 8 ? '…' : ''}`
        : 'No collections in this pack.',
    }),
  );
  packModeEl.value = 'keep';
  packTargetRowEl.hidden = true;
  packTargetEl.replaceChildren(
    h('option', { value: '', text: 'Main list (Unsorted)' }),
    ...state.lib.scenes.map((collection) => h('option', { value: `c:${collection}`, text: collection })),
    h('option', { value: '__new', text: 'New collection…' }),
  );
  packTargetEl.value = '';
  packNewCollectionEl.hidden = true;
  packNewCollectionEl.value = '';
  packStatusEl.textContent = '';
}

async function exportLibrary(ids?: string[]): Promise<void> {
  try {
    const result = await window.api.exportLibrary(ids);
    if (!result) return;
    const missing = result.missing
      ? ` · skipped ${result.missing} missing file${result.missing === 1 ? '' : 's'}`
      : '';
    const scope = ids ? 'selected ' : '';
    toast(`Exported ${result.count} ${scope}sound${result.count === 1 ? '' : 's'}${missing}`);
  } catch (err) {
    toast(`Could not export ${ids ? 'the selected sounds' : 'the library'}: ${cleanIpcError(err)}`, true);
  }
}

async function inspectLibraryPack(): Promise<void> {
  try {
    const info = await window.api.inspectLibraryPack();
    if (!info) return;
    state.pack = info;
    renderPackPanel();
  } catch (err) {
    toast(`Could not read that library: ${cleanIpcError(err)}`, true);
  }
}

async function runPackImport(): Promise<void> {
  const info = state.pack;
  if (!info) return;
  let target: LibraryImportTarget;
  if (packModeEl.value === 'keep') {
    target = { mode: 'keep' };
  } else {
    const choice = packTargetEl.value;
    if (choice === '__new') {
      const collection = packNewCollectionEl.value.trim();
      if (!collection) {
        packStatusEl.textContent = 'Type a name for the new collection.';
        packNewCollectionEl.focus();
        return;
      }
      target = { mode: 'collection', collection };
    } else if (choice.startsWith('c:')) {
      target = { mode: 'collection', collection: choice.slice(2) };
    } else {
      target = { mode: 'main' };
    }
  }

  packStatusEl.textContent = 'Importing…';
  packImportBtn.disabled = true;
  try {
    const result = await window.api.importLibraryPack(info.path, target);
    for (const collection of result.collections) {
      if (!state.lib.scenes.some((scene) => scene.toLowerCase() === collection.toLowerCase())) {
        state.lib.scenes.push(collection);
      }
    }
    for (const sound of result.created) adoptSound(sound);
    if (!result.created.length) {
      packStatusEl.textContent = result.skipped
        ? 'Nothing new: those sounds are already in your library.'
        : 'Nothing could be imported from that pack.';
      return;
    }
    renderAll();
    for (const sound of result.created) void fillDuration(sound);
    save();
    closePack();
    const where =
      target.mode === 'keep'
        ? "the pack's collections"
        : target.mode === 'collection'
          ? `“${target.collection}”`
          : 'the main list';
    const skipped = result.skipped
      ? ` · ${result.skipped} skipped`
      : '';
    const addedCollections = result.collections.length
      ? ` · ${result.collections.length} new collection${result.collections.length === 1 ? '' : 's'}`
      : '';
    toast(
      `Imported ${result.created.length} sound${result.created.length === 1 ? '' : 's'} into ${where}${addedCollections}${skipped}`,
    );
  } catch (err) {
    packStatusEl.textContent = '';
    toast(`Could not import that library: ${cleanIpcError(err)}`, true);
  } finally {
    packImportBtn.disabled = false;
  }
}

function profileMissingDevices(settings: Settings): string[] {
  if (!state.devices.length) return [];
  const checks: { kind: MediaDeviceKind; id: string; label: string; name: string }[] = [
    { kind: 'audiooutput', id: settings.boardDeviceId, label: settings.boardDeviceLabel, name: 'soundboard output' },
    { kind: 'audiooutput', id: settings.monitorDeviceId, label: settings.monitorDeviceLabel, name: 'monitor output' },
    { kind: 'audioinput', id: settings.micDeviceId, label: settings.micDeviceLabel, name: 'microphone' },
  ];
  const missing: string[] = [];
  for (const check of checks) {
    const id = check.id === 'default' || check.id === 'communications' ? '' : check.id;
    if (!id && !check.label) continue;
    const found = state.devices.some(
      (device) =>
        device.kind === check.kind &&
        ((!!id && device.deviceId === id) || (!!check.label && device.label === check.label)),
    );
    if (!found) missing.push(check.name);
  }
  return missing;
}

function namesForWarning(names: string[], max = 4): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

function addProfileWarning(message: string, danger = false): void {
  profileWarningsEl.append(h('div', { class: `profileWarning${danger ? ' danger' : ''}`, text: message }));
}

function renderProfilePanel(): void {
  const info = state.profile;
  if (!info) return;
  closePanelsExcept('profile');
  profilePanelEl.hidden = false;
  profileStatusEl.textContent = '';

  const exported = info.exportedAt ? new Date(info.exportedAt) : null;
  const date = exported && !Number.isNaN(exported.getTime()) ? ` · saved ${exported.toLocaleString()}` : '';
  profileSummaryEl.replaceChildren(
    h('div', { class: 'linkPreviewTitle', text: info.name }),
    h('div', {
      class: 'linkPreviewMeta',
      text: `${info.soundCount} sound${info.soundCount === 1 ? '' : 's'} · ${info.collections.length} collection${
        info.collections.length === 1 ? '' : 's'
      } · ${info.favoriteCount} favorite${info.favoriteCount === 1 ? '' : 's'} · ${info.hotkeyCount} pad hotkey${
        info.hotkeyCount === 1 ? '' : 's'
      } · ${formatBytes(info.bytes)}${date}`,
    }),
    h('div', {
      class: 'linkPreviewMeta',
      text: 'Includes every setting, global hotkey, collection, favorite and sound trim/volume option.',
    }),
  );

  profileWarningsEl.replaceChildren();
  addProfileWarning(
    `Restoring replaces your current ${info.currentSounds} sound${info.currentSounds === 1 ? '' : 's'} and ${info.currentCollections} collection${
      info.currentCollections === 1 ? '' : 's'
    }, plus all settings and hotkeys. A safety copy is written to the Sidetone backups folder first.`,
    true,
  );
  if (!info.soundCount) {
    addProfileWarning('This profile has no sounds. Restoring it leaves an empty library.');
  }
  if (info.missingAudio.length) {
    addProfileWarning(
      `${info.missingAudio.length} sound${info.missingAudio.length === 1 ? ' has' : 's have'} no audio in the file and will be skipped: ${namesForWarning(
        info.missingAudio,
      )}.`,
    );
  }
  if (info.hotkeyConflicts.length) {
    addProfileWarning(
      `Some pad hotkeys conflict with another hotkey in this profile. Those pads will be restored without one: ${namesForWarning(
        info.hotkeyConflicts,
      )}.`,
    );
  }
  const missingDevices = profileMissingDevices(info.settings);
  if (missingDevices.length) {
    addProfileWarning(
      `This computer does not currently list the ${missingDevices.join(
        ' or ',
      )} saved in the profile. Those settings are kept, and missing devices fall back to the system default until you pick one.`,
    );
  }
}

async function exportProfile(): Promise<void> {
  profileBackupBtn.disabled = true;
  try {
    const result = await window.api.exportProfile();
    if (!result) return;
    const missing = result.missing
      ? ` · skipped ${result.missing} missing file${result.missing === 1 ? '' : 's'}`
      : '';
    toast(`Backed up ${result.count} sound${result.count === 1 ? '' : 's'} and all settings${missing}`);
  } catch (err) {
    toast(`Could not back up the profile: ${cleanIpcError(err)}`, true);
  } finally {
    profileBackupBtn.disabled = false;
  }
}

async function inspectProfile(): Promise<void> {
  try {
    const info = await window.api.inspectProfile();
    if (!info) return;
    state.profile = info;
    renderProfilePanel();
  } catch (err) {
    toast(`Could not read that profile: ${cleanIpcError(err)}`, true);
  }
}

async function applyRestoredLibrary(result: ProfileRestoreResult): Promise<void> {
  state.lib = result.library;
  state.missing.clear();
  state.scene = 'all';
  state.query = '';
  searchInput.value = '';
  state.editing = null;
  state.capturing = null;
  state.capturingPanic = false;
  state.capturingShow = false;
  state.capturingRecord = false;
  state.hotkeyFailures = result.hotkeyFailures;
  closeProfile();
  closeBackup();
  setSelecting(false);
  markLibrarySynced();
  libraryLoaded = true;
  savesSuspended = false;
  await refreshDevices();
  refreshControls();
  renderAll();

  if (state.lib.settings.micPassthrough) {
    const ok = await engine.startMic(effectiveSettings().micDeviceId);
    if (!ok) {
      state.lib.settings.micPassthrough = false;
      refreshControls();
      save();
      toast('The restored settings wanted mic passthrough, but the microphone could not be opened.', true);
    }
  } else {
    engine.stopMic();
  }
}

async function runProfileRestore(): Promise<void> {
  const info = state.profile;
  if (!info || profileBusy) return;
  profileBusy = true;
  profileRestoreGoBtn.disabled = true;
  profileStatusEl.textContent = 'Restoring…';
  try {
    await settleSaves();
    savesSuspended = true;
    await engine.stopAll();
    const result = await window.api.restoreProfile(info.path);
    try {
      await applyRestoredLibrary(result);
      const skipped = result.skipped ? ` · ${result.skipped} skipped` : '';
      const cleared = result.hotkeysCleared
        ? ` · ${result.hotkeysCleared} conflicting hotkey${result.hotkeysCleared === 1 ? '' : 's'} cleared`
        : '';
      toast(`Restored ${result.restored} sounds and all settings${skipped}${cleared}`);
    } catch (err) {
      toast(`The profile was restored, but the window could not refresh: ${cleanIpcError(err)}`, true);
    }
  } catch (err) {
    profileStatusEl.textContent = `Could not restore: ${cleanIpcError(err)}`;
    toast(`Could not restore that profile: ${cleanIpcError(err)}`, true);
  } finally {
    savesSuspended = false;
    profileBusy = false;
    profileRestoreGoBtn.disabled = false;
  }
}

async function runBackupRestore(info: BackupInfo): Promise<void> {
  if (profileBusy) return;
  profileBusy = true;
  backupStatusEl.textContent = `Restoring the backup from ${backupDate(info)}…`;
  backupListEl.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    button.disabled = true;
  });
  try {
    await settleSaves();
    savesSuspended = true;
    await engine.stopAll();
    const result = await window.api.restoreBackup(info.path);
    try {
      await applyRestoredLibrary(result);
      const skipped = result.skipped ? ` · ${result.skipped} skipped` : '';
      const cleared = result.hotkeysCleared
        ? ` · ${result.hotkeysCleared} conflicting hotkey${result.hotkeysCleared === 1 ? '' : 's'} cleared`
        : '';
      toast(`Restored the backup from ${backupDate(info)}${skipped}${cleared}`);
      closeBackup();
    } catch (err) {
      toast(`The backup was restored, but the window could not refresh: ${cleanIpcError(err)}`, true);
    }
  } catch (err) {
    backupStatusEl.textContent = `Could not restore: ${cleanIpcError(err)}`;
    toast(`Could not restore that backup: ${cleanIpcError(err)}`, true);
  } finally {
    savesSuspended = false;
    profileBusy = false;
    backupListEl.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
      button.disabled = false;
    });
  }
}

// ------------------------------------------------------------- link importer

let linkBusy = false;

function openLink(): void {
  closePanelsExcept('link');
  linkFormatEl.value = state.lib.settings.linkFormat;
  clearLinkPreview();
  linkPanelEl.hidden = false;
  linkUrlEl.focus();
}

function closeLink(): void {
  linkPanelEl.hidden = true;
  clearLinkSuccess();
}

function clearLinkSuccess(): void {
  linkSuccessEl.hidden = true;
  linkSuccessTitleEl.textContent = '';
  linkSuccessMetaEl.textContent = '';
  linkDoneButton.hidden = true;
}

function showLinkSuccess(sound: Sound): void {
  linkSuccessTitleEl.textContent = `Added “${sound.name}”`;
  linkSuccessMetaEl.textContent = `${linkFormatEl.value.toUpperCase()} · now in Sounds`;
  linkSuccessEl.hidden = false;
  linkDoneButton.hidden = false;
}

function clearLinkPreview(): void {
  linkPreviewEl.hidden = true;
  linkPreviewTitleEl.textContent = '';
  linkPreviewMetaEl.textContent = '';
  linkPreviewMetaEl.classList.remove('bad');
  linkStatusEl.textContent = '';
  resetSpotifyPanel();
  clearLinkSuccess();
}

function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
}

function formatBytes(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function inspectLink(): Promise<void> {
  if (linkBusy) return;
  const url = linkUrlEl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    toast('Paste a full http(s) link.', true);
    linkUrlEl.focus();
    return;
  }
  if (isSpotifyLink(url)) {
    await loadSpotifyPreview(url);
    return;
  }
  clearLinkSuccess();
  const infoButton = $<HTMLButtonElement>('btnLinkInfo');
  const downloadButton = $<HTMLButtonElement>('btnLinkGo');
  linkBusy = true;
  infoButton.disabled = true;
  downloadButton.disabled = true;
  linkStatusEl.textContent = 'Reading link…';
  try {
    const info = await window.api.inspectLink({ url });
    linkPreviewTitleEl.textContent = info.title;
    const hiddenSize = info.filesize === null;
    const parts = [
      info.uploader,
      info.live ? 'live' : info.duration ? formatClock(info.duration) : '',
      info.ext ? info.ext.toUpperCase() : '',
      info.filesize !== null ? `~${formatBytes(info.filesize)}` : 'size hidden',
    ].filter(Boolean);
    linkPreviewMetaEl.textContent = parts.join('  ·  ');
    const tooBig = info.filesize !== null && info.filesize > 60 * 1024 * 1024;
    if (tooBig) linkPreviewMetaEl.textContent += '  ·  larger than 60 MB';
    else if (hiddenSize && !info.live) linkPreviewMetaEl.textContent += '  ·  stops at 60 MB';
    if (info.live) linkPreviewMetaEl.textContent += '  ·  live link';
    linkPreviewMetaEl.classList.toggle('bad', tooBig || info.live);
    linkPreviewMetaEl.classList.toggle('warn', hiddenSize && !tooBig && !info.live);
    linkPreviewEl.hidden = false;
    linkStatusEl.textContent = tooBig
      ? 'That source is over the 60 MB import limit.'
      : info.live
        ? 'Live streams need to finish first; yt-dlp cannot import an active stream.'
        : hiddenSize
          ? 'This site hides the file size, so the download stops automatically at 60 MB.'
          : 'Preview loaded.';
  } catch (err) {
    clearLinkPreview();
    linkStatusEl.textContent = '';
    toast(`Could not read link: ${cleanIpcError(err)}`, true);
  } finally {
    linkBusy = false;
    infoButton.disabled = false;
    downloadButton.disabled = false;
  }
}

async function downloadLink(): Promise<void> {
  if (linkBusy) return;
  const url = linkUrlEl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    toast('Paste a full http(s) link.', true);
    linkUrlEl.focus();
    return;
  }
  if (isSpotifyLink(url)) {
    await spotifyAction(url);
    return;
  }
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  const label = button.textContent ?? 'Download and add';
  linkBusy = true;
  button.disabled = true;
  button.textContent = 'Working…';
  cancelButton.hidden = false;
  linkStatusEl.textContent = 'Starting…';
  try {
    const sound = await window.api.downloadLink({ url, format: linkFormatEl.value as LinkFormat });
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    save();
    toast(`Added “${sound.name}”`);
    linkUrlEl.value = '';
    clearLinkPreview();
    showLinkSuccess(sound);
    linkUrlEl.focus();
  } catch (err) {
    toast(`Download failed: ${cleanIpcError(err)}`, true);
  } finally {
    linkBusy = false;
    button.disabled = false;
    button.textContent = label;
    cancelButton.hidden = true;
    linkStatusEl.textContent = '';
  }
}

// ------------------------------------------------------------ spotify importer

const SPOTIFY_LINK_RE =
  /^https?:\/\/open\.spotify\.com\/(?:embed\/)?(?:intl-[a-z]{2,3}(?:-[a-z]{2,4})?\/)?(?:track|album|playlist)\//i;

type SpotifyRow = {
  track: SpotifyTrack;
  on: boolean;
  matches: SpotifyMatch[];
  pick: number;
  status: string;
  bad: boolean;
};

let spotifyState: {
  url: string;
  preview: SpotifyPreview;
  rows: SpotifyRow[];
  phase: 'preview' | 'matches';
} | null = null;

function isSpotifyLink(value: string): boolean {
  return SPOTIFY_LINK_RE.test(value.trim());
}

function resetSpotifyPanel(): void {
  spotifyState = null;
  spotifyBlockEl.hidden = true;
  spotifyListEl.replaceChildren();
  spotifyNameEl.textContent = '';
  spotifyMetaEl.textContent = '';
  spotifyCountEl.textContent = '';
  spotifyCoverEl.hidden = true;
  spotifyCoverEl.removeAttribute('src');
  $<HTMLButtonElement>('btnLinkGo').textContent = 'Download and add';
}

function updateSpotifyCount(): void {
  if (!spotifyState) {
    spotifyCountEl.textContent = '';
    return;
  }
  const chosen = spotifyState.rows.filter((row) => row.on).length;
  spotifyCountEl.textContent = `${chosen} of ${spotifyState.rows.length} selected`;
}

function setSpotifySelection(on: boolean): void {
  if (!spotifyState) return;
  for (const row of spotifyState.rows) row.on = on;
  renderSpotifyRows();
  updateSpotifyCount();
}

function renderSpotifyRows(): void {
  if (!spotifyState) return;
  const picking = spotifyState.phase === 'matches';
  spotifyListEl.replaceChildren();
  for (const row of spotifyState.rows) {
    const check = h('input', {
      type: 'checkbox',
      class: 'spotifyCheck',
      'aria-label': `Include ${row.track.title}`,
    }) as HTMLInputElement;
    check.checked = row.on;
    check.addEventListener('change', () => {
      row.on = check.checked;
      updateSpotifyCount();
    });
    const copy = h(
      'div',
      { class: 'spotifyRowCopy' },
      h('span', { class: 'spotifyRowTitle', text: row.track.title }),
      h('span', {
        class: 'spotifyRowMeta',
        text: [row.track.artist, row.track.album, row.track.duration ? formatClock(row.track.duration) : '']
          .filter(Boolean)
          .join('  ·  '),
      }),
    );
    const line = h(
      'div',
      { class: 'spotifyRow' },
      check,
      copy,
      h('span', { class: row.bad ? 'spotifyRowState bad' : 'spotifyRowState', text: row.status }),
    );
    if (picking && row.matches.length) {
      const pick = h('select', { class: 'edSelect spotifyPick', 'aria-label': `Result for ${row.track.title}` });
      row.matches.forEach((match, index) => {
        pick.append(
          h('option', {
            value: String(index),
            text: [match.title, match.channel, match.duration ? formatClock(match.duration) : ''].filter(Boolean).join(' · '),
          }),
        );
      });
      pick.value = String(Math.min(row.pick, row.matches.length - 1));
      pick.addEventListener('change', () => {
        row.pick = Math.max(0, Number(pick.value) || 0);
      });
      line.append(pick);
    }
    spotifyListEl.append(line);
  }
  updateSpotifyCount();
}

function renderSpotifyPanel(): void {
  if (!spotifyState) {
    spotifyBlockEl.hidden = true;
    return;
  }
  const { preview, rows } = spotifyState;
  spotifyBlockEl.hidden = false;
  if (preview.cover) {
    spotifyCoverEl.src = preview.cover;
    spotifyCoverEl.hidden = false;
  } else {
    spotifyCoverEl.hidden = true;
  }
  spotifyNameEl.textContent = preview.name;
  const kind = preview.kind === 'playlist' ? 'Playlist' : preview.kind === 'album' ? 'Album' : 'Track';
  const parts = [kind, preview.owner, `${rows.length} track${rows.length === 1 ? '' : 's'}`].filter(Boolean);
  if (preview.ignored) parts.push(`${preview.ignored} entry skipped`);
  spotifyMetaEl.textContent = parts.join('  ·  ');
  renderSpotifyRows();
}

async function loadSpotifyPreview(url: string): Promise<void> {
  if (linkBusy) return;
  const button = $<HTMLButtonElement>('btnLinkGo');
  const infoButton = $<HTMLButtonElement>('btnLinkInfo');
  clearLinkSuccess();
  linkPreviewEl.hidden = true;
  linkBusy = true;
  infoButton.disabled = true;
  button.disabled = true;
  button.textContent = 'Reading…';
  linkStatusEl.textContent = 'Reading the Spotify link…';
  try {
    const preview = await window.api.inspectSpotify({ url });
    spotifyState = {
      url,
      preview,
      rows: preview.tracks.map((track) => ({ track, on: true, matches: [], pick: 0, status: '', bad: false })),
      phase: 'preview',
    };
    renderSpotifyPanel();
    button.textContent = 'Find matches';
    linkStatusEl.textContent = preview.tracks.length
      ? 'Spotify sends the track details, not the audio. Sidetone searches each track on YouTube, and you pick the right result.'
      : 'Spotify listed no tracks for this link. Paste the separate track links instead.';
    if (!preview.tracks.length) spotifyBlockEl.hidden = true;
  } catch (err) {
    resetSpotifyPanel();
    linkStatusEl.textContent = '';
    toast(`Could not read the Spotify link: ${cleanIpcError(err)}`, true);
  } finally {
    linkBusy = false;
    infoButton.disabled = false;
    button.disabled = false;
  }
}

async function findSpotifyMatches(): Promise<void> {
  if (!spotifyState || linkBusy) return;
  const chosen = spotifyState.rows.filter((row) => row.on);
  if (!chosen.length) {
    toast('Select at least one track.', true);
    return;
  }
  const stateNow = spotifyState;
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  linkBusy = true;
  button.disabled = true;
  button.textContent = 'Searching…';
  cancelButton.hidden = false;
  try {
    for (const [index, row] of chosen.entries()) {
      row.status = 'Searching…';
      row.bad = false;
      renderSpotifyRows();
      linkStatusEl.textContent = `Searching ${index + 1} of ${chosen.length}: ${row.track.title}`;
      try {
        const matches = await window.api.searchSpotify({ track: row.track });
        row.matches = matches;
        row.pick = 0;
        if (matches.length) {
          row.status = `${matches.length} result${matches.length === 1 ? '' : 's'}`;
        } else {
          row.bad = true;
          row.status = 'No match found. Add this one by link instead.';
        }
      } catch (err) {
        row.matches = [];
        row.bad = true;
        row.status = cleanIpcError(err);
      }
      renderSpotifyRows();
    }
    stateNow.phase = 'matches';
    renderSpotifyRows();
    const found = stateNow.rows.filter((row) => row.on && row.matches.length).length;
    linkStatusEl.textContent = `Found a match for ${found} of ${chosen.length} track${chosen.length === 1 ? '' : 's'}. Check the list, then download.`;
    button.textContent = found ? 'Download selected' : 'Find matches';
  } finally {
    linkBusy = false;
    button.disabled = false;
    cancelButton.hidden = true;
  }
}

async function importSpotifyTracks(): Promise<void> {
  if (!spotifyState || linkBusy) return;
  const stateNow = spotifyState;
  const chosen = stateNow.rows.filter((row) => row.on && row.matches.length);
  if (!chosen.length) {
    toast('No track has a match to download.', true);
    return;
  }
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  const format = linkFormatEl.value as LinkFormat;
  let added = 0;
  const failed: string[] = [];
  linkBusy = true;
  button.disabled = true;
  button.textContent = 'Downloading…';
  cancelButton.hidden = false;
  try {
    for (const [index, row] of chosen.entries()) {
      const match = row.matches[Math.min(row.pick, row.matches.length - 1)];
      row.status = 'Downloading…';
      row.bad = false;
      renderSpotifyRows();
      linkStatusEl.textContent = `Downloading ${index + 1} of ${chosen.length}: ${row.track.title}`;
      try {
        const sound = await window.api.downloadSpotify({
          track: row.track,
          url: match.url,
          coverFile: stateNow.preview.coverFile,
          format,
        });
        adoptSound(sound);
        void fillDuration(sound);
        added += 1;
        row.status = 'Added';
      } catch (err) {
        // A failed track keeps its row, so nothing disappears without a reason.
        const message = cleanIpcError(err);
        row.status = message;
        row.bad = true;
        failed.push(message);
      }
      renderSpotifyRows();
    }
    renderAll();
    save();
    const summary = `${added} track${added === 1 ? '' : 's'} added${failed.length ? `, ${failed.length} failed` : ''}`;
    linkStatusEl.textContent = failed.length
      ? `${summary}. ${failed.slice(0, 3).join('  ·  ')}${failed.length > 3 ? '  ·  …' : ''}`
      : summary;
    if (added) toast(summary);
    if (failed.length) toast(`${failed.length} track${failed.length === 1 ? '' : 's'} failed. See the list.`, true);
  } finally {
    linkBusy = false;
    button.disabled = false;
    button.textContent = 'Download selected';
    cancelButton.hidden = true;
  }
}

async function spotifyAction(url: string): Promise<void> {
  if (!spotifyState || spotifyState.url !== url) {
    await loadSpotifyPreview(url);
    return;
  }
  if (spotifyState.phase === 'preview') {
    await findSpotifyMatches();
    return;
  }
  await importSpotifyTracks();
}

async function updateDownloader(): Promise<void> {
  const button = $<HTMLButtonElement>('btnLinkUpdate');
  button.disabled = true;
  linkStatusEl.textContent = 'Updating yt-dlp…';
  try {
    const message = await window.api.updateYtDlp();
    linkStatusEl.textContent = message;
    toast('yt-dlp is up to date');
  } catch (err) {
    linkStatusEl.textContent = '';
    toast(`Could not update yt-dlp: ${(err as Error).message}`, true);
  } finally {
    button.disabled = false;
  }
}

let deviceChangeTimer: number | null = null;

function handleMicLost(): void {
  if (!state.lib.settings.micPassthrough) return;
  engine.stopMic();
  state.lib.settings.micPassthrough = false;
  $<HTMLInputElement>('chkPassthrough').checked = false;
  save();
  refreshControls();
  updateWarning();
  toast('Microphone disconnected — passthrough is off. Pick a device and enable it again.', true);
}

async function handleDeviceChange(): Promise<void> {
  if (deviceChangeTimer !== null) window.clearTimeout(deviceChangeTimer);
  deviceChangeTimer = window.setTimeout(() => {
    deviceChangeTimer = null;
    void (async () => {
      const beforeMic = effectiveSettings().micDeviceId;
      await refreshDevices();
      const afterMic = effectiveSettings().micDeviceId;
      if (state.lib.settings.micPassthrough) {
        // Only touch the mic stream when the microphone actually changed or died;
        // an output being plugged in used to cause a pointless mic dropout.
        if (afterMic !== beforeMic || !engine.micRunning) {
          const ok = await engine.startMic(afterMic);
          if (!ok) {
            handleMicLost();
            return;
          }
        }
      }
      await applyRouting(false);
    })();
  }, 600);
}

let lastSideMic = '';

function renderSideMic(rawLevel: number, active: boolean): void {
  let label = 'Mic off';
  if (active) {
    const db = Math.max(-60, Math.min(0, Math.round(20 * Math.log10(Math.max(rawLevel, 0.000001)))));
    label = `Mic ${db < 0 ? `−${Math.abs(db)}` : '0'} dB`;
  }
  if (label === lastSideMic) return;
  lastSideMic = label;
  sideMicStateEl.textContent = label;
  sideMicStateEl.classList.toggle('on', active);
}

function pumpMicMeter(): void {
  const active = state.lib.settings.micPassthrough && engine.micRunning;
  micMeterEl.classList.toggle('off', !active);
  const raw = engine.getMicLevel();
  renderSideMic(raw, active);
  const level = active ? Math.min(1, Math.sqrt(raw) * 2.4) : 0;
  micMeterFillEl.style.width = `${Math.round(level * 100)}%`;
  window.requestAnimationFrame(pumpMicMeter);
}

function refreshControls(): void {
  const settings = state.lib.settings;
  $<HTMLInputElement>('chkPassthrough').checked = settings.micPassthrough;
  $<HTMLInputElement>('chkDuck').checked = settings.duckSounds;
  $<HTMLInputElement>('chkLocal').checked = settings.localMonitor;
  syncVolumeControls(settings);
  ttsRateEl.value = String(settings.ttsRate);
  ttsRateOut.textContent = ttsRateEl.value;
  sortSel.value = settings.sortBy;
  linkFormatEl.value = settings.linkFormat;
  duckCheck.checked = settings.duckSounds;
  duckCheck.disabled = !settings.micPassthrough;
  const duckAdjustable = settings.micPassthrough && settings.duckSounds;
  duckThresholdEl.disabled = !duckAdjustable;
  duckAmountEl.disabled = !duckAdjustable;
  duckThresholdEl.value = String(Math.round(settings.duckThreshold));
  duckThresholdOut.textContent = `${Math.round(settings.duckThreshold)} dB`;
  const duckPercent = Math.round(settings.duckAmount * 100);
  duckAmountEl.value = String(duckPercent);
  duckAmountOut.textContent = `${duckPercent}%`;
  duckHintEl.textContent = !settings.micPassthrough
    ? 'Enable mic passthrough above to use ducking.'
    : settings.duckSounds
      ? 'Sounds drop when your mic passes the threshold, and return 6 dB below it.'
      : 'Tick “Lower sounds while I’m talking” to use ducking.';
  panicBtn.textContent = state.capturingPanic ? 'Press keys…' : settings.panicHotkey || 'None';
  panicBtn.classList.toggle('recording', state.capturingPanic);
  showHotkeyBtn.textContent = state.capturingShow ? 'Press keys…' : settings.showHotkey || 'None';
  showHotkeyBtn.classList.toggle('recording', state.capturingShow);
  closeToTrayCheck.checked = settings.closeToTray;
  openAtLoginCheck.checked = settings.openAtLogin;
  updateRecordUi();
  updateRouteSummary();
}

// --------------------------------------------------------------------- boot

async function boot(): Promise<void> {
  try {
    state.lib = await window.api.getLibrary();
    libraryLoaded = true;
  } catch (err) {
    toast(`Could not load the library: ${(err as Error).message}`, true);
  }
  try {
    state.hotkeyFailures = await window.api.getHotkeyFailures();
  } catch {
    /* the status bar simply shows no failures */
  }
  state.lib.settings = { ...defaultSettings(), ...state.lib.settings };
  void window.api
    .fuseStatus()
    .then((fuse) => {
      if (fuse.present || !fuse.hint) return;
      const banner = $<HTMLElement>('fuseWarning');
      banner.textContent = fuse.hint;
      banner.hidden = false;
    })
    .catch(() => undefined);
  markLibrarySynced();
  await refreshFromDisk(false);

  refreshControls();
  try {
    renderUpdateState(await window.api.getUpdateState());
  } catch {
    /* updates are optional; the rest of the app still works */
  }
  window.api.onUpdateState(renderUpdateState);
  await engine.init(effectiveSettings());
  engine.onVoices = (count) => {
    voicesEl.textContent = count > 0 ? `${count} playing` : '';
    sideVoicesEl.textContent = count > 0 ? `${count} playing` : '';
    sideVoicesEl.hidden = count === 0;
    deckPanel?.sync();
  };
  engine.onNotice = (message) => toast(message, true);
  engine.onMicEnded = handleMicLost;

  for (const type of ['pointerdown', 'keydown'] as const) {
    window.addEventListener(type, () => void engine.resume(), { once: true });
  }

  deckPanel = mountDeck($<HTMLElement>('deckPage'), {
    sounds: () => state.lib.sounds,
    isPlaying: (id) => engine.isPlaying(id),
    repeat: (sound) => startDeckCopy(sound),
    stop: (soundId) => {
      engine.stop(soundId);
      deckPanel?.sync();
    },
    stopAll: () => void engine.stopAll(),
    volume: (target) =>
      target === 'sounds' ? state.lib.settings.soundsVolume : state.lib.settings.masterVolume,
    setVolume: (target, value) => {
      if (target === 'sounds') state.lib.settings.soundsVolume = value;
      else state.lib.settings.masterVolume = value;
      syncVolumeControls(state.lib.settings);
      engine.setLevels(effectiveSettings());
      save();
    },
    toast: (message, bad) => toast(message, bad),
  });

  bindEvents();
  setView('sounds');
  await refreshDevices();

  if (state.lib.settings.micPassthrough) {
    const ok = await engine.startMic(effectiveSettings().micDeviceId);
    if (!ok) {
      state.lib.settings.micPassthrough = false;
      refreshControls();
      save();
    }
  }

  renderAll();
  updateWarning();
  window.requestAnimationFrame(pumpMicMeter);
  void backfillDurations();

  window.api.onTrigger((id) => {
    const sound = state.lib.sounds.find((entry) => entry.id === id);
    if (sound) void trigger(sound);
  });
  window.api.onRecordToggle(() => toggleRecording());
  console.log(
    `ready: ${state.lib.sounds.length} sounds, ${state.devices.length} audio devices, board output "${boardSel.selectedOptions[0]?.text ?? ''}"`,
  );

  window.api.onLinkStatus((message) => {
    linkStatusEl.textContent = message;
  });

  window.api.onCableState((next) => {
    if (!cableInstallBusy) return;
    cableInstallStateEl.hidden = false;
    cableInstallStateEl.textContent = next.message;
  });

  window.api.onFolderImport((sound) => {
    if (state.lib.sounds.some((entry) => entry.id === sound.id)) return;
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    toast(`Found new sound: ${sound.name}`);
  });

  // A board brought over from the Stream Dock app arrives as one list, so the
  // window says it once and draws the pads once.
  window.api.onSoundsImported((sounds) => {
    const fresh = sounds.filter((sound) => !state.lib.sounds.some((entry) => entry.id === sound.id));
    if (!fresh.length) return;
    for (const sound of fresh) {
      adoptSound(sound);
      void fillDuration(sound);
    }
    renderAll();
    toast(`Added ${fresh.length} sounds from the Stream Dock board`);
  });

  window.api.onSettingsChanged((settings) => {
    state.lib.settings = { ...defaultSettings(), ...settings };
    refreshControls();
    renderGrid();
  });

  window.addEventListener('resize', () => {
    if (!state.editing) return;
    const canvas = editorEl.querySelector<HTMLCanvasElement>('.peWave');
    const sound = state.lib.sounds.find((entry) => entry.id === state.editing);
    if (canvas && sound) drawWave(canvas, sound);
  });
}

void boot();
