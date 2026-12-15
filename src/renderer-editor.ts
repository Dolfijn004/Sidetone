import {
  applyEditorFields,
  createHistory,
  editorFields,
  record as recordHistory,
  redo as redoHistory,
  redoLabel,
  undo as undoHistory,
  undoLabel,
  type DisplacedHotkey,
  type EditorHistory,
} from './editor-history.js';
import { autoPreviewRange, clampPreviewFrom, needsLoudnessForNormalize, previewSound, remainingPreviewSeconds, type PreviewField } from './editor-preview.js';
import {
  DEFAULT_SOUND_SETTINGS,
  applySoundSettings,
  isDefaultSoundSettings,
  sameSoundSettings,
  soundSettings,
  type SoundSettings,
} from './editor-settings.js';
import {
  FADE_HANDLE_RADIUS,
  atMaxZoom,
  clampView,
  fitView,
  fractionAtX,
  hitPlayhead,
  hitWave,
  panView,
  panViewByPixels,
  peaksForRange,
  playheadX,
  waveGeometry,
  wheelZoomFactor,
  zoomLabel,
  zoomView,
  zoomViewBy,
  type WaveGeometry,
  type WaveHit,
  type WaveView,
} from './editor-wave.js';
import { appShellEl, closeAddDialog, editorEl, engine, firstGrapheme, formatClock, gridEl, h, lastSent, peaks, playLength, save, state, toast, updatePadDuration } from './renderer-core.js';
import { measureLoudness, renderAll, renderGrid, renderScenes } from './renderer-library.js';
import { closeLink } from './renderer-link.js';
import { closeRecord } from './renderer-recording.js';
import { closeBackup, closePack, closeProfile } from './renderer-sharing.js';
import { closeTts } from './renderer-tts.js';
import { fillDuration } from './renderer.js';
import type { PlaybackMode, Sound, SoundOutput } from './types.js';

// ------------------------------------------------------------------- editor

export let editorReturnFocus: HTMLElement | null = null;

// ------------------------------------------------------------------ preview

let previewOnChange = true;
let previewTone: 'now' | 'before' = 'now';
let previewBaseline: SoundSettings | null = null;
let previewSoundId: string | null = null;
let previewFrame = 0;
let autoPreviewTimer = 0;
let previewRequest = 0;
let pausedFraction: number | null = null;
let pausedMaxSeconds: number | undefined;
let scrubFraction: number | null = null;
let activePreview: { field?: PreviewField; compare?: boolean; maxSeconds?: number } = {};
let previewStartedAt = 0;
let syncCompareDisplay: (() => void) | null = null;
let transportUi: { playBtn: HTMLButtonElement; pauseBtn: HTMLButtonElement } | null = null;

// ------------------------------------------------------------------ history

let editorHistory: EditorHistory | null = null;
let settingsClipboard: SoundSettings | null = null;
let historyUi: { undoBtn: HTMLButtonElement; redoBtn: HTMLButtonElement } | null = null;
let actionUi: { copyBtn: HTMLButtonElement; pasteBtn: HTMLButtonElement; resetBtn: HTMLButtonElement } | null = null;
let compareUi: HTMLButtonElement | null = null;

function editingSound(): Sound | undefined {
  return state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
}

function refreshHistoryButtons(): void {
  if (!historyUi || !editorHistory) return;
  const undoText = undoLabel(editorHistory);
  const redoText = redoLabel(editorHistory);
  historyUi.undoBtn.disabled = undoText === null;
  historyUi.undoBtn.title = undoText ? `Undo: ${undoText}` : 'Nothing to undo';
  historyUi.undoBtn.setAttribute('aria-label', historyUi.undoBtn.title);
  historyUi.redoBtn.disabled = redoText === null;
  historyUi.redoBtn.title = redoText ? `Redo: ${redoText}` : 'Nothing to redo';
  historyUi.redoBtn.setAttribute('aria-label', historyUi.redoBtn.title);
}

function refreshActionButtons(sound: Sound): void {
  if (!actionUi) return;
  const before = isBeforeView(sound);
  actionUi.copyBtn.disabled = before;
  actionUi.pasteBtn.disabled = before || settingsClipboard === null;
  actionUi.resetBtn.disabled = before || isDefaultSoundSettings(soundSettings(sound));
}

function compareIsDirty(sound: Sound): boolean {
  return previewBaseline !== null && !sameSoundSettings(soundSettings(sound), previewBaseline);
}

function isBeforeView(sound: Sound): boolean {
  return previewTone === 'before' && previewBaseline !== null && compareIsDirty(sound);
}

/** The settings the editor shows: Now, or the saved Before version while A/B is on Before. */
function displaySoundFor(sound: Sound): Sound {
  return previewSound(sound, previewBaseline, previewTone);
}

function refreshCompareButton(sound: Sound): void {
  const dirty = compareIsDirty(sound);
  if (!dirty) previewTone = 'now';
  if (!compareUi) return;
  compareUi.disabled = !dirty;
  compareUi.classList.toggle('active', dirty && previewTone === 'before');
  compareUi.textContent = previewTone === 'before' ? 'A/B: Before' : 'A/B: Now';
  compareUi.title = !dirty
    ? 'No changes to compare yet'
    : previewTone === 'before'
      ? 'Before: the sound as it was when you opened the editor. Click to hear Now.'
      : 'Now: the sound with your changes. Click to hear Before.';
}

function recordEditor(sound: Sound, key: string, label: string, displaced?: DisplacedHotkey[]): void {
  if (!editorHistory) editorHistory = createHistory(editorFields(sound));
  recordHistory(editorHistory, editorFields(sound), { key, label, at: Date.now(), displaced });
  const wasBefore = previewTone === 'before';
  previewTone = 'now';
  if (wasBefore && (engine.isPreviewing() || previewSoundId !== null || pausedFraction !== null)) {
    stopPreview(false);
  } else {
    discardPausedPreview();
  }
  refreshHistoryButtons();
  refreshActionButtons(sound);
  refreshCompareButton(sound);
  if (wasBefore) syncCompareDisplay?.();
}

export function recordEditorHotkey(soundId: string, displaced: DisplacedHotkey[]): void {
  if (state.editing !== soundId) return;
  const sound = editingSound();
  if (sound) recordEditor(sound, 'hotkey', 'Hotkey', displaced);
}

function applyHistoryStep(direction: 'undo' | 'redo'): void {
  const sound = editingSound();
  if (!sound || !editorHistory) return;
  const current = editorFields(sound);
  if (direction === 'undo') {
    const step = undoHistory(editorHistory, current);
    if (!step) return;
    stopPreview(false);
    applyEditorFields(sound, step.fields);
    for (const item of step.restore) {
      const other = state.lib.sounds.find((entry) => entry.id === item.id);
      if (other) other.hotkey = item.hotkey;
    }
  } else {
    const step = redoHistory(editorHistory, current);
    if (!step) return;
    stopPreview(false);
    applyEditorFields(sound, step.fields);
    for (const id of step.clear) {
      const other = state.lib.sounds.find((entry) => entry.id === id);
      if (other) other.hotkey = '';
    }
  }
  previewTone = 'now';
  save();
  renderScenes();
  renderGrid();
  renderEditor();
}

export function undoEditor(): void {
  applyHistoryStep('undo');
}

export function redoEditor(): void {
  applyHistoryStep('redo');
}

function redrawWaveIfEditing(): void {
  const sound = editingSound();
  const canvas = editorEl.querySelector<HTMLCanvasElement>('.peWave');
  if (sound && canvas) drawWave(canvas, sound);
}

/** The white line: the live preview position, or the point where the preview was paused. */
function playheadFractionFor(soundId: string): number | null {
  if (previewSoundId !== soundId) return null;
  if (scrubFraction !== null) return scrubFraction;
  if (pausedFraction !== null) return pausedFraction;
  return engine.isPreviewing() ? engine.previewFraction() : null;
}

function refreshTransportUi(): void {
  if (!transportUi) return;
  const playing = engine.isPreviewing();
  transportUi.pauseBtn.disabled = !playing;
  const paused = !playing && previewSoundId !== null && (pausedFraction !== null || scrubFraction !== null);
  transportUi.playBtn.title = paused
    ? 'Continue playing from the paused point in your headphones'
    : 'Play only in your headphones; nothing goes to the soundboard output';
}

function discardPausedPreview(): void {
  if (pausedFraction === null && scrubFraction === null) return;
  pausedFraction = null;
  pausedMaxSeconds = undefined;
  scrubFraction = null;
  if (!engine.isPreviewing()) {
    previewSoundId = null;
    redrawWaveIfEditing();
  }
  refreshTransportUi();
}

/** Stop any running preview but keep the line, so the playhead can follow the pointer. */
function beginPlayheadScrub(sound: Sound, fraction: number): void {
  if (autoPreviewTimer) {
    window.clearTimeout(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
  previewRequest += 1;
  if (previewFrame) {
    window.cancelAnimationFrame(previewFrame);
    previewFrame = 0;
  }
  engine.stopPreview();
  previewSoundId = sound.id;
  pausedFraction = null;
  pausedMaxSeconds = undefined;
  activePreview = {};
  scrubFraction = fraction;
  refreshTransportUi();
  redrawWaveIfEditing();
}

function startPreviewLoop(): void {
  if (previewFrame) return;
  previewFrame = window.requestAnimationFrame(function tick() {
    previewFrame = 0;
    const sound = editingSound();
    if (!sound) return;
    if (!engine.isPreviewing()) {
      previewSoundId = null;
      pausedFraction = null;
      pausedMaxSeconds = undefined;
      scrubFraction = null;
      activePreview = {};
      refreshTransportUi();
      redrawWaveIfEditing();
      return;
    }
    redrawWaveIfEditing();
    previewFrame = window.requestAnimationFrame(tick);
  });
}

function stopPreview(redraw = true): void {
  previewRequest += 1;
  if (autoPreviewTimer) {
    window.clearTimeout(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
  engine.stopPreview();
  if (previewFrame) {
    window.cancelAnimationFrame(previewFrame);
    previewFrame = 0;
  }
  previewSoundId = null;
  pausedFraction = null;
  pausedMaxSeconds = undefined;
  scrubFraction = null;
  activePreview = {};
  refreshTransportUi();
  if (redraw) redrawWaveIfEditing();
}

function startEditorSession(sound: Sound): void {
  stopPreview(false);
  previewOnChange = true;
  previewTone = 'now';
  previewBaseline = soundSettings(sound);
  editorHistory = createHistory(editorFields(sound));
  resetWaveSession();
}

function endEditorSession(): void {
  stopPreview(false);
  previewBaseline = null;
  previewTone = 'now';
  previewOnChange = true;
  editorHistory = null;
  historyUi = null;
  actionUi = null;
  compareUi = null;
  transportUi = null;
  syncCompareDisplay = null;
  resetWaveSession();
}

async function beginPreview(
  sound: Sound,
  spec: { field?: PreviewField; compare?: boolean },
  from: number,
  loop: boolean,
  maxSeconds: number | undefined,
): Promise<void> {
  const source = previewSound(sound, previewBaseline, previewTone);
  if (autoPreviewTimer) {
    window.clearTimeout(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
  const request = (previewRequest += 1);
  if (previewFrame) {
    window.cancelAnimationFrame(previewFrame);
    previewFrame = 0;
  }
  pausedFraction = null;
  pausedMaxSeconds = undefined;
  scrubFraction = null;
  activePreview = { field: spec.field, compare: spec.compare, maxSeconds };
  previewStartedAt = performance.now();
  previewSoundId = sound.id;
  refreshTransportUi();
  const started = await engine.preview(source, { from, maxSeconds, loop });
  if (request !== previewRequest || state.editing !== sound.id) return;
  if (!started) {
    previewSoundId = null;
    activePreview = {};
    refreshTransportUi();
    redrawWaveIfEditing();
    return;
  }
  redrawWaveIfEditing();
  refreshTransportUi();
  startPreviewLoop();
}

async function playPreview(
  sound: Sound,
  options: { field?: PreviewField; explicitFrom?: number; compare?: boolean } = {},
): Promise<void> {
  if (state.editing !== sound.id || state.missing.has(sound.id)) return;
  const source = previewSound(sound, previewBaseline, previewTone);
  let from = source.trimStart;
  let maxSeconds: number | undefined;
  let loop = source.loop;
  if (options.compare) {
    loop = false;
    if (options.explicitFrom !== undefined) from = clampPreviewFrom(source, options.explicitFrom);
  } else if (options.explicitFrom !== undefined) {
    from = clampPreviewFrom(source, options.explicitFrom);
  } else if (options.field) {
    const range = autoPreviewRange(source, options.field);
    from = range.from;
    maxSeconds = range.maxSeconds;
    loop = false;
  }
  await beginPreview(sound, { field: options.field, compare: options.compare }, from, loop, maxSeconds);
}

async function resumePreview(sound: Sound): Promise<void> {
  if (state.editing !== sound.id || state.missing.has(sound.id)) return;
  const fraction = pausedFraction;
  if (fraction === null) return;
  const source = previewSound(sound, previewBaseline, previewTone);
  const loop = activePreview.compare || activePreview.field ? false : source.loop;
  const maxSeconds = activePreview.maxSeconds !== undefined ? pausedMaxSeconds : undefined;
  const from = clampPreviewFrom(source, fraction);
  await beginPreview(
    sound,
    { field: activePreview.field, compare: activePreview.compare },
    from,
    loop,
    maxSeconds,
  );
}

export function pauseEditorPreview(): void {
  const sound = editingSound();
  if (!sound || !engine.isPreviewing()) return;
  const fraction = engine.previewFraction();
  if (fraction === null) return;
  previewSoundId = sound.id;
  scrubFraction = null;
  pausedFraction = fraction;
  if (activePreview.maxSeconds !== undefined) {
    const elapsed = Math.max(0, (performance.now() - previewStartedAt) / 1000);
    pausedMaxSeconds = Math.max(0.05, remainingPreviewSeconds(activePreview.maxSeconds, elapsed));
  } else {
    pausedMaxSeconds = undefined;
  }
  if (autoPreviewTimer) {
    window.clearTimeout(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
  previewRequest += 1;
  engine.stopPreview();
  if (previewFrame) {
    window.cancelAnimationFrame(previewFrame);
    previewFrame = 0;
  }
  refreshTransportUi();
  redrawWaveIfEditing();
}

function autoPreview(field: PreviewField): void {
  if (!previewOnChange) return;
  const sound = editingSound();
  if (!sound || state.missing.has(sound.id)) return;
  if (autoPreviewTimer) window.clearTimeout(autoPreviewTimer);
  autoPreviewTimer = window.setTimeout(() => {
    autoPreviewTimer = 0;
    const current = editingSound();
    if (!current) return;
    void playPreview(current, { field });
  }, 180);
}

export function startEditorPreview(): void {
  const sound = editingSound();
  if (!sound) return;
  if (!engine.isPreviewing() && pausedFraction !== null && previewSoundId === sound.id) {
    void resumePreview(sound);
    return;
  }
  void playPreview(sound);
}

export function stopEditorPreview(): void {
  const sound = editingSound();
  stopPreview();
  if (sound) engine.stop(sound.id);
}

export function toggleEditorPreview(): void {
  const sound = editingSound();
  if (!sound) return;
  if (engine.isPreviewing()) {
    pauseEditorPreview();
    return;
  }
  if (pausedFraction !== null && previewSoundId === sound.id) {
    void resumePreview(sound);
    return;
  }
  void playPreview(sound);
}

function toggleCompare(sound: Sound): void {
  if (!previewBaseline || !compareIsDirty(sound)) return;
  previewTone = previewTone === 'before' ? 'now' : 'before';
  pausedFraction = null;
  pausedMaxSeconds = undefined;
  scrubFraction = null;
  refreshCompareButton(sound);
  syncCompareDisplay?.();
  void playPreview(sound, { compare: true });
}

// -------------------------------------------------------------------- wave

type ZoomUi = {
  outBtn: HTMLButtonElement;
  inBtn: HTMLButtonElement;
  fitBtn: HTMLButtonElement;
  levelEl: HTMLElement;
  rangeEl: HTMLElement;
};

let waveView: WaveView = { start: 0, end: 1 };
let waveFocus: number | null = null;
let waveBuffer: { id: string; buffer: AudioBuffer } | null = null;
let viewPeaks: { key: string; data: Float32Array } | null = null;
let viewRequest = 0;
let zoomUi: ZoomUi | null = null;

const WAVE_LABELS: Record<WaveHit, string> = {
  trimStart: 'Trim start',
  trimEnd: 'Trim end',
  fadeIn: 'Fade in',
  fadeOut: 'Fade out',
};

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
const viewKey = (id: string, view: WaveView): string => `${id}:${view.start.toFixed(5)}:${view.end.toFixed(5)}`;

function zoomRangeText(sound: Sound, view: WaveView): string {
  if (view.start <= 0 && view.end >= 1) return 'Full file';
  if (!sound.duration) return 'Zoomed';
  return `${formatClock(view.start * sound.duration)} – ${formatClock(view.end * sound.duration)}`;
}

function viewPeaksFor(sound: Sound, view: WaveView): Float32Array | undefined {
  if (view.start <= 0 && view.end >= 1) return peaks.get(sound.id);
  const key = viewKey(sound.id, view);
  if (viewPeaks?.key === key) return viewPeaks.data;
  if (waveBuffer?.id === sound.id) {
    viewPeaks = {
      key,
      data: peaksForRange(waveBuffer.buffer.getChannelData(0), view.start, view.end, 900),
    };
    return viewPeaks.data;
  }
  return undefined;
}

async function ensureViewPeaks(sound: Sound): Promise<void> {
  const view = waveView;
  if (view.start <= 0 && view.end >= 1) return;
  if (viewPeaksFor(sound, view)) return;
  const request = (viewRequest += 1);
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer || request !== viewRequest || state.editing !== sound.id) return;
  waveBuffer = { id: sound.id, buffer };
  redrawEditorWave();
}

function drawOverview(canvas: HTMLCanvasElement, sound: Sound): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const viewSound = displaySoundFor(sound);
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 640;
  const height = canvas.clientHeight || 18;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const pad = 4;
  const usable = Math.max(1, height - pad * 2);
  const mid = height / 2;
  const area = Math.max(1, width - pad * 2);
  const data = viewPeaksFor(viewSound, { start: 0, end: 1 });
  const trimStart = clamp01(viewSound.trimStart);
  const trimEnd = Math.max(trimStart, clamp01(viewSound.trimEnd));

  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.fillRect(width * trimStart, 0, Math.max(1, width * (trimEnd - trimStart)), height);

  if (data) {
    const barWidth = area / data.length;
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    for (let i = 0; i < data.length; i += 1) {
      const barHeight = Math.max(1, data[i] * usable);
      ctx.fillRect(pad + i * barWidth, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
    }
  }

  ctx.fillStyle = 'rgba(111,75,240,0.9)';
  ctx.fillRect(pad + trimStart * area - 0.5, 0, 1, height);
  ctx.fillRect(pad + trimEnd * area - 0.5, 0, 1, height);

  const winStart = pad + waveView.start * area;
  const winWidth = Math.max(4, (waveView.end - waveView.start) * area);
  ctx.fillStyle = 'rgba(167,139,250,0.16)';
  ctx.fillRect(winStart, 0, winWidth, height);
  ctx.strokeStyle = 'rgba(167,139,250,0.95)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(winStart + 0.75, 0.75, Math.max(2, winWidth - 1.5), height - 1.5);
}

function refreshZoomUi(sound: Sound): void {
  const view = clampView(waveView);
  if (zoomUi) {
    const atFull = view.start <= 0 && view.end >= 1;
    const atMax = atMaxZoom(view);
    zoomUi.outBtn.disabled = atFull;
    zoomUi.inBtn.disabled = atMax;
    zoomUi.fitBtn.disabled = atFull;
    zoomUi.levelEl.textContent = zoomLabel(view);
    zoomUi.rangeEl.textContent = zoomRangeText(sound, view);
  }
  const wave = editorEl.querySelector<HTMLCanvasElement>('.peWave');
  if (wave) drawWave(wave, sound);
  const overview = editorEl.querySelector<HTMLCanvasElement>('.peOverview');
  if (overview) drawOverview(overview, sound);
}

function setWaveView(sound: Sound, next: WaveView): void {
  waveView = clampView(next);
  refreshZoomUi(sound);
  void ensureViewPeaks(sound);
}

function zoomWaveStep(sound: Sound, direction: 1 | -1): void {
  const view = waveView;
  const playhead = playheadFractionFor(sound.id);
  const anchor = playhead ?? waveFocus ?? (view.start + view.end) / 2;
  setWaveView(sound, zoomView(view, direction, anchor));
}

function fitWaveView(sound: Sound): void {
  waveFocus = null;
  setWaveView(sound, fitView());
}

function resetWaveSession(): void {
  waveView = fitView();
  waveFocus = null;
  scrubFraction = null;
  waveBuffer = null;
  viewPeaks = null;
  viewRequest += 1;
  zoomUi = null;
}

export function redrawEditorWave(): void {
  if (!state.editing) return;
  const sound = state.lib.sounds.find((entry) => entry.id === state.editing);
  if (sound) refreshZoomUi(sound);
}

export function openEditor(id: string): void {
  closePanelsExcept('editor');
  closeAddDialog();
  const fresh = state.editing !== id;
  if (!state.editing) {
    const active = document.activeElement;
    editorReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  state.editing = id;
  if (fresh) {
    const sound = state.lib.sounds.find((entry) => entry.id === id);
    if (sound) startEditorSession(sound);
    else endEditorSession();
  }
  appShellEl.inert = true;
  renderEditor();
  editorEl.querySelector<HTMLButtonElement>('.peBack')?.focus({ preventScroll: true });
}

export function closeEditor(): void {
  const id = state.editing;
  if (!id) return;
  endEditorSession();
  const returnFocus = editorReturnFocus;
  editorReturnFocus = null;
  state.editing = null;
  state.capturing = null;
  renderEditor();
  const fallback = gridEl.querySelector<HTMLElement>(`.pad[data-id="${id}"] .hit`);
  const target = returnFocus?.isConnected ? returnFocus : fallback;
  target?.focus({ preventScroll: true });
}

export function focusEditorHotkey(): void {
  editorEl.querySelector<HTMLButtonElement>('.peShortcutCard .hotkeyBtn')?.focus({ preventScroll: true });
}

/** Keep Tab inside the editor: the shell is inert, but overlays outside it are not. */
export function trapEditorTab(event: KeyboardEvent): boolean {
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

export type PanelName = 'editor' | 'record' | 'tts' | 'link' | 'pack' | 'profile' | 'backup';

/** Close every side panel except the one about to open. */
export function closePanelsExcept(except: PanelName): void {
  if (except !== 'editor') closeEditor();
  if (except !== 'record') closeRecord();
  if (except !== 'tts') closeTts();
  if (except !== 'link') closeLink();
  if (except !== 'pack') closePack();
  if (except !== 'profile') closeProfile();
  if (except !== 'backup') closeBackup();
}

export function renderEditor(): void {
  const sound = state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
  if (!sound) {
    if (previewBaseline || previewSoundId || engine.isPreviewing()) endEditorSession();
    editorHistory = null;
    historyUi = null;
    actionUi = null;
    compareUi = null;
    zoomUi = null;
    syncCompareDisplay = null;
    transportUi = null;
    appShellEl.inert = false;
    editorEl.hidden = true;
    editorEl.replaceChildren();
    return;
  }
  editorEl.hidden = false;
  editorEl.replaceChildren();
  historyUi = null;
  actionUi = null;
  compareUi = null;
  syncCompareDisplay = null;
  transportUi = null;

  const missing = state.missing.has(sound.id);
  const recordChange = (key: string, label: string): void => recordEditor(sound, key, label);

  const nameInput = h('input', {
    class: 'edName',
    value: sound.name,
    maxlength: '80',
    spellcheck: 'false',
    'aria-label': 'Sound name',
  }) as HTMLInputElement;
  nameInput.addEventListener('input', () => {
    sound.name = nameInput.value;
    recordChange('name', 'Name');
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
      recordChange('hotkey', 'Hotkey');
      state.capturing = null;
      save();
      renderEditor();
      focusEditorHotkey();
    },
  });

  const canvas = h('canvas', {
    class: 'peWave',
    'aria-label':
      'Waveform. Drag the IN and OUT edges to trim, drag the fade points, click to play from that point, drag to move a zoomed view, or hold Ctrl and scroll to zoom.',
  }) as HTMLCanvasElement;
  const overview = h('canvas', { class: 'peOverview', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  zoomUi = {
    outBtn: h('button', {
      class: 'peZoomBtn',
      text: '−',
      title: 'Zoom out',
      'aria-label': 'Zoom out',
      onclick: () => zoomWaveStep(sound, -1),
    }),
    inBtn: h('button', {
      class: 'peZoomBtn',
      text: '+',
      title: 'Zoom in',
      'aria-label': 'Zoom in',
      onclick: () => zoomWaveStep(sound, 1),
    }),
    fitBtn: h('button', {
      class: 'peZoomBtn peZoomFit',
      text: 'Fit',
      title: 'Show the whole file',
      onclick: () => fitWaveView(sound),
    }),
    levelEl: h('span', { class: 'peZoomLevel', text: zoomLabel(waveView) }),
    rangeEl: h('span', { class: 'peZoomRange', text: zoomRangeText(sound, waveView) }),
  };
  const atFull = waveView.start <= 0 && waveView.end >= 1;
  zoomUi.outBtn.disabled = atFull;
  zoomUi.fitBtn.disabled = atFull;
  zoomUi.inBtn.disabled = atMaxZoom(waveView);
  const zoomRow = h(
    'div',
    { class: 'peZoomRow' },
    zoomUi.outBtn,
    zoomUi.inBtn,
    zoomUi.fitBtn,
    zoomUi.levelEl,
    h('span', { class: 'peZoomSpacer' }),
    zoomUi.rangeEl,
  );

  type WaveDrag = { pointerId: number; kind: WaveHit; moved: boolean };
  type WavePanDrag = { pointerId: number; startX: number; startView: WaveView; moved: boolean; fraction: number };
  let drag: WaveDrag | null = null;
  let wavePan: WavePanDrag | null = null;
  let playheadDrag: { pointerId: number; fraction: number; compare: boolean } | null = null;
  const canvasPoint = (event: { clientX: number; clientY: number }): { x: number; y: number; w: number; h: number } => {
    const rect = canvas.getBoundingClientRect();
    const w = canvas.clientWidth || rect.width || 640;
    const h = canvas.clientHeight || rect.height || 180;
    return {
      x: (event.clientX - rect.left) * (w / Math.max(1, rect.width)),
      y: (event.clientY - rect.top) * (h / Math.max(1, rect.height)),
      w,
      h,
    };
  };
  const viewZoomed = (): boolean => waveView.start > 1e-6 || waveView.end < 1 - 1e-6;
  const cursorFor = (geo: WaveGeometry, x: number, y: number): string => {
    if (!isBeforeView(sound)) {
      const hit = hitWave(geo, x, y);
      if (hit === 'fadeIn' || hit === 'fadeOut') return 'ew-resize';
      if (hit === 'trimStart' || hit === 'trimEnd') return 'col-resize';
    }
    const playhead = playheadFractionFor(sound.id);
    if (playhead !== null && hitPlayhead(playhead, waveView, geo, x)) return 'ew-resize';
    if (x >= geo.startX && x <= geo.endX) return viewZoomed() ? 'grab' : 'pointer';
    return 'default';
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const { x, y, w, h } = canvasPoint(event);
    const viewSound = displaySoundFor(sound);
    const geo = waveGeometry(viewSound, waveView, w, h);
    const kind = hitWave(geo, x, y);
    if (kind && !isBeforeView(sound)) {
      drag = { pointerId: event.pointerId, kind, moved: false };
      canvas.setPointerCapture?.(event.pointerId);
      stopPreview();
      event.preventDefault();
      return;
    }
    const playhead = playheadFractionFor(sound.id);
    if (playhead !== null && hitPlayhead(playhead, waveView, geo, x)) {
      const start = clampPreviewFrom(viewSound, playhead);
      playheadDrag = { pointerId: event.pointerId, fraction: start, compare: activePreview.compare === true };
      canvas.setPointerCapture?.(event.pointerId);
      canvas.style.cursor = 'ew-resize';
      beginPlayheadScrub(sound, start);
      event.preventDefault();
      return;
    }
    const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, waveView));
    wavePan = { pointerId: event.pointerId, startX: x, startView: waveView, moved: false, fraction };
    canvas.setPointerCapture?.(event.pointerId);
  });

  canvas.addEventListener('pointermove', (event) => {
    const { x, y, w, h } = canvasPoint(event);
    const geo = waveGeometry(displaySoundFor(sound), waveView, w, h);
    if (playheadDrag && playheadDrag.pointerId === event.pointerId) {
      const raw = Math.max(waveView.start, Math.min(waveView.end, fractionAtX(x, geo.pad, w - geo.pad * 2, waveView)));
      const next = clampPreviewFrom(displaySoundFor(sound), clamp01(raw));
      playheadDrag.fraction = next;
      scrubFraction = next;
      canvas.style.cursor = 'ew-resize';
      drawWave(canvas, sound);
      return;
    }
    if (!drag || drag.pointerId !== event.pointerId) {
      if (wavePan && wavePan.pointerId === event.pointerId) {
        const dx = x - wavePan.startX;
        if (!wavePan.moved && Math.abs(dx) < 4) return;
        wavePan.moved = true;
        if (!viewZoomed()) return;
        waveFocus = null;
        canvas.style.cursor = 'grabbing';
        setWaveView(sound, panViewByPixels(wavePan.startView, dx, Math.max(1, w - geo.pad * 2)));
        return;
      }
      canvas.style.cursor = cursorFor(geo, x, y);
      return;
    }
    const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, waveView));
    const region = Math.max(1, geo.endX - geo.startX);
    const playSeconds = Math.max(0.01, playLength(sound));
    let changed = false;
    if (drag.kind === 'trimStart') {
      const next = Math.max(0, Math.min(sound.trimEnd - 0.01, Math.round(fraction * 1000) / 1000));
      if (next !== sound.trimStart) {
        sound.trimStart = next;
        waveFocus = next;
        changed = true;
      }
    } else if (drag.kind === 'trimEnd') {
      const next = Math.min(1, Math.max(sound.trimStart + 0.01, Math.round(fraction * 1000) / 1000));
      if (next !== sound.trimEnd) {
        sound.trimEnd = next;
        waveFocus = next;
        changed = true;
      }
    } else if (drag.kind === 'fadeIn') {
      const ratio = clamp01((x - geo.startX) / region);
      const ms = Math.max(0, Math.min(3000, Math.round((ratio * playSeconds * 1000) / 25) * 25));
      if (ms !== (sound.fadeIn ?? 0)) {
        sound.fadeIn = ms;
        fadeInRange.value = String(ms);
        fadeInOut.textContent = `${ms} ms`;
        changed = true;
      }
    } else {
      const ratio = clamp01((geo.endX - x) / region);
      const ms = Math.max(0, Math.min(3000, Math.round((ratio * playSeconds * 1000) / 25) * 25));
      if (ms !== (sound.fadeOut ?? 0)) {
        sound.fadeOut = ms;
        fadeOutRange.value = String(ms);
        fadeOutOut.textContent = `${ms} ms`;
        changed = true;
      }
    }
    if (!changed) return;
    drag.moved = true;
    refreshMeta();
    drawWave(canvas, sound);
    drawOverview(overview, sound);
    recordChange(drag.kind, WAVE_LABELS[drag.kind]);
    save();
    updatePadDuration(sound);
  });

  const finishWavePointer = (event: PointerEvent): void => {
    if (playheadDrag && playheadDrag.pointerId === event.pointerId) {
      const { fraction, compare } = playheadDrag;
      playheadDrag = null;
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture?.(event.pointerId);
      canvas.style.cursor = '';
      if (event.type === 'pointerup') {
        scrubFraction = null;
        waveFocus = fraction;
        void playPreview(sound, { explicitFrom: fraction, compare });
      } else {
        scrubFraction = null;
        previewSoundId = null;
        refreshTransportUi();
        redrawWaveIfEditing();
      }
      return;
    }
    if (drag && drag.pointerId === event.pointerId) {
      const { kind, moved } = drag;
      drag = null;
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture?.(event.pointerId);
      if (moved) autoPreview(kind);
      return;
    }
    if (!wavePan || wavePan.pointerId !== event.pointerId) return;
    const { moved, fraction } = wavePan;
    wavePan = null;
    if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture?.(event.pointerId);
    canvas.style.cursor = '';
    if (event.type === 'pointerup' && !moved) {
      waveFocus = fraction;
      void playPreview(sound, { explicitFrom: fraction });
    }
  };
  canvas.addEventListener('pointerup', finishWavePointer);
  canvas.addEventListener('pointercancel', finishWavePointer);

  canvas.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const { x, w, h } = canvasPoint(event);
      const geo = waveGeometry(displaySoundFor(sound), waveView, w, h);
      const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, waveView));
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      waveFocus = fraction;
      setWaveView(sound, zoomViewBy(waveView, factor, fraction));
      event.preventDefault();
    },
    { passive: false },
  );

  canvas.addEventListener('dblclick', (event) => {
    const { x, y, w, h } = canvasPoint(event);
    const geo = waveGeometry(displaySoundFor(sound), waveView, w, h);
    const kind = hitWave(geo, x, y);
    if (!kind || isBeforeView(sound)) return;
    let changed = false;
    if (kind === 'trimStart' && sound.trimStart !== 0) {
      sound.trimStart = 0;
      changed = true;
    } else if (kind === 'trimEnd' && sound.trimEnd !== 1) {
      sound.trimEnd = 1;
      changed = true;
    } else if (kind === 'fadeIn' && (sound.fadeIn ?? 0) !== 0) {
      sound.fadeIn = 0;
      fadeInRange.value = '0';
      fadeInOut.textContent = '0 ms';
      changed = true;
    } else if (kind === 'fadeOut' && (sound.fadeOut ?? 0) !== 0) {
      sound.fadeOut = 0;
      fadeOutRange.value = '0';
      fadeOutOut.textContent = '0 ms';
      changed = true;
    }
    if (!changed) return;
    refreshMeta();
    drawWave(canvas, sound);
    drawOverview(overview, sound);
    recordChange(kind, WAVE_LABELS[kind]);
    save();
    updatePadDuration(sound);
    autoPreview(kind);
  });

  let panDrag: { pointerId: number; grabOffset: number } | null = null;
  const overviewFraction = (event: PointerEvent): number => {
    const rect = overview.getBoundingClientRect();
    return clamp01((event.clientX - rect.left) / Math.max(1, rect.width));
  };
  overview.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const fraction = overviewFraction(event);
    const span = waveView.end - waveView.start;
    const inside = fraction >= waveView.start && fraction <= waveView.end;
    const offset = inside ? fraction - waveView.start : span / 2;
    panDrag = { pointerId: event.pointerId, grabOffset: offset };
    overview.setPointerCapture?.(event.pointerId);
    waveFocus = null;
    if (!inside) setWaveView(sound, panView(waveView, fraction - offset));
    event.preventDefault();
  });
  overview.addEventListener('pointermove', (event) => {
    if (!panDrag || panDrag.pointerId !== event.pointerId) return;
    waveFocus = null;
    setWaveView(sound, panView(waveView, overviewFraction(event) - panDrag.grabOffset));
  });
  const finishPan = (event: PointerEvent): void => {
    if (panDrag && panDrag.pointerId === event.pointerId) panDrag = null;
  };
  overview.addEventListener('pointerup', finishPan);
  overview.addEventListener('pointercancel', finishPan);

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
    recordChange('volume', 'Volume');
    save();
  });
  volumeRange.addEventListener('change', () => autoPreview('volume'));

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
    recordChange('speed', 'Speed / pitch');
    save();
    updatePadDuration(sound);
  });
  speedRange.addEventListener('change', () => autoPreview('speed'));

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
    recordChange('fadeIn', 'Fade in');
    save();
  });
  fadeInRange.addEventListener('change', () => autoPreview('fadeIn'));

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
    recordChange('fadeOut', 'Fade out');
    save();
  });
  fadeOutRange.addEventListener('change', () => autoPreview('fadeOut'));

  const normalizeInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  normalizeInput.checked = sound.normalize === true;
  normalizeInput.addEventListener('change', () => {
    sound.normalize = normalizeInput.checked;
    recordChange('normalize', 'Match loudness');
    save();
    if (needsLoudnessForNormalize(sound, normalizeInput.checked)) {
      void measureLoudness(sound).then(() => {
        refreshLoudness();
        if (state.editing === sound.id) autoPreview('normalize');
      });
    } else {
      autoPreview('normalize');
    }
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
    recordChange('emoji', 'Emoji');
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
    recordChange('color', 'Color');
    save();
    renderGrid();
    drawWave(canvas, sound);
  });

  const loopInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  loopInput.checked = sound.loop;
  loopInput.addEventListener('change', () => {
    sound.loop = loopInput.checked;
    recordChange('loop', 'Loop');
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
    recordChange('output', 'Output');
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
    recordChange('playback', 'Playback mode');
    save();
  });

  const toggleInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  toggleInput.checked = sound.toggle === true;
  toggleInput.addEventListener('change', () => {
    sound.toggle = toggleInput.checked;
    recordChange('toggle', 'Press again to stop');
    save();
  });

  const playsText = (): string => {
    const source = displaySoundFor(sound);
    return source.duration ? formatClock(playLength(source)) : '—';
  };
  const fullText = () => (sound.duration ? formatClock(sound.duration) : '—');
  const trimText = (): string => {
    const source = displaySoundFor(sound);
    return source.duration
      ? `${formatClock(source.duration * source.trimStart)} – ${formatClock(source.duration * source.trimEnd)}`
      : '—';
  };
  const waveHintEl = h('span', { class: 'peHint', text: `${playsText()} of ${fullText()}` });
  const waveMetaEl = h(
    'div',
    { class: 'peWaveMeta' },
    h('span', { text: `Trim ${trimText()}` }),
    h('span', { text: `Plays ${playsText()} of ${fullText()}` }),
  );
  const refreshMeta = (): void => {
    waveMetaEl.replaceChildren(
      h('span', { text: `Trim ${trimText()}` }),
      h('span', { text: `Plays ${playsText()} of ${fullText()}` }),
    );
    waveHintEl.textContent = `${playsText()} of ${fullText()}`;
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
    recordChange('collection', 'Collection');
    save();
    renderScenes();
    renderGrid();
    refreshMeta();
  });

  const undoBtn = h('button', {
    class: 'peHistoryBtn',
    text: '↶',
    onclick: undoEditor,
  }) as HTMLButtonElement;
  const redoBtn = h('button', {
    class: 'peHistoryBtn',
    text: '↷',
    onclick: redoEditor,
  }) as HTMLButtonElement;
  historyUi = { undoBtn, redoBtn };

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
    undoBtn,
    redoBtn,
    h('div', { class: 'peSaved' }, h('span', { text: '✓' }), h('span', { text: 'Saved automatically' })),
  );

  const fileType = (sound.file.split('.').pop() ?? '').toUpperCase() || 'AUDIO';

  const waveCard = h(
    'section',
    { class: 'peCard peWaveCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▤' }), h('h3', { text: 'Waveform' })),
      waveHintEl,
    ),
    canvas,
    overview,
    zoomRow,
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

  const copySettings = h('button', {
    class: 'btn ghost small',
    text: 'Copy settings',
    title: 'Copy level, trim, fades and playback settings',
    onclick: () => {
      settingsClipboard = soundSettings(sound);
      refreshActionButtons(sound);
      toast('Sound settings copied');
    },
  }) as HTMLButtonElement;
  const pasteSettings = h('button', {
    class: 'btn ghost small',
    text: 'Paste settings',
    title: 'Paste the copied sound settings into this pad',
    onclick: () => {
      if (!settingsClipboard) return;
      stopPreview();
      applySoundSettings(sound, settingsClipboard);
      recordEditor(sound, 'paste', 'Paste settings');
      save();
      renderGrid();
      renderEditor();
    },
  }) as HTMLButtonElement;
  const resetSettings = h('button', {
    class: 'btn ghost small',
    text: 'Reset sound settings',
    title: 'Reset volume, trim, fades and playback settings to defaults',
    onclick: () => {
      stopPreview();
      applySoundSettings(sound, DEFAULT_SOUND_SETTINGS);
      recordEditor(sound, 'reset', 'Reset sound settings');
      save();
      renderGrid();
      renderEditor();
    },
  }) as HTMLButtonElement;
  actionUi = { copyBtn: copySettings, pasteBtn: pasteSettings, resetBtn: resetSettings };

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
    h('div', { class: 'peSoundActions' }, copySettings, pasteSettings, resetSettings),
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

  const hearInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  hearInput.checked = previewOnChange;
  hearInput.addEventListener('change', () => {
    previewOnChange = hearInput.checked;
    if (!previewOnChange && autoPreviewTimer) {
      window.clearTimeout(autoPreviewTimer);
      autoPreviewTimer = 0;
    }
  });

  const compareButton = h('button', {
    class: 'btn ghost small peCompare',
    text: previewTone === 'before' ? 'A/B: Before' : 'A/B: Now',
    onclick: () => toggleCompare(sound),
  }) as HTMLButtonElement;
  compareUi = compareButton;
  refreshCompareButton(sound);
  const compareNotice = h('span', {
    class: 'peCompareNotice',
    text: 'Showing Before settings (read-only)',
    title: 'These are the settings from when you opened the editor. Click A/B or change a control to return to Now.',
    hidden: true,
  });
  const playButton = h('button', {
    class: 'btn ghost',
    text: '▶ Play',
    title: 'Play only in your headphones; nothing goes to the soundboard output',
    onclick: startEditorPreview,
  }) as HTMLButtonElement;
  const pauseButton = h('button', {
    class: 'btn ghost',
    text: '⏸ Pause',
    title: 'Pause the preview; the white line stays and Play continues from there',
    onclick: pauseEditorPreview,
  }) as HTMLButtonElement;
  transportUi = { playBtn: playButton, pauseBtn: pauseButton };

  const footer = h(
    'footer',
    { class: 'peFooter' },
    deleteBtn,
    h('span', { class: 'peDeleteHint', text: 'Deletes ask first' }),
    h('span', { class: 'peFooterSpacer' }),
    h(
      'label',
      { class: 'peSwitch peHear', title: 'Play a short preview after changing a sound control' },
      hearInput,
      h('span', { text: 'Hear changes' }),
    ),
    compareNotice,
    compareButton,
    playButton,
    pauseButton,
    h('button', {
      class: 'btn ghost',
      text: '■ Stop',
      title: 'Stop the preview and any playing copy of this sound',
      onclick: stopEditorPreview,
    }),
    h('button', { class: 'btn primary', text: '✓ Done', title: 'Close the editor (Esc)', onclick: closeEditor }),
  );

  const applyCompareDisplay = (): void => {
    const viewSound = displaySoundFor(sound);
    const before = isBeforeView(sound);
    const volumePercent = Math.round(viewSound.volume * 100);
    volumeRange.value = String(volumePercent);
    volumeOut.textContent = `${volumePercent}%`;
    const speedPercent = Math.round((viewSound.speed ?? 1) * 100);
    speedRange.value = String(speedPercent);
    speedOut.textContent = `${speedPercent}%`;
    const fadeIn = viewSound.fadeIn ?? 0;
    fadeInRange.value = String(fadeIn);
    fadeInOut.textContent = `${fadeIn} ms`;
    const fadeOut = viewSound.fadeOut ?? 0;
    fadeOutRange.value = String(fadeOut);
    fadeOutOut.textContent = `${fadeOut} ms`;
    normalizeInput.checked = viewSound.normalize === true;
    loopInput.checked = viewSound.loop === true;
    outputSelect.value = viewSound.output ?? 'both';
    playbackSelect.value = viewSound.playback ?? 'overlap';
    toggleInput.checked = viewSound.toggle === true;
    const controls: (HTMLInputElement | HTMLSelectElement)[] = [
      volumeRange,
      speedRange,
      fadeInRange,
      fadeOutRange,
      normalizeInput,
      loopInput,
      outputSelect,
      playbackSelect,
      toggleInput,
    ];
    for (const control of controls) control.disabled = before;
    compareNotice.hidden = !before;
    refreshActionButtons(sound);
    refreshMeta();
    drawWave(canvas, sound);
    drawOverview(overview, sound);
  };

  editorEl.append(
    head,
    h(
      'div',
      { class: 'peBody' },
      waveCard,
      h(
        'div',
        { class: 'peColumns' },
        h('div', { class: 'peLeft' }, fileCard),
        h('div', { class: 'peRight' }, soundCard, playbackCard, h('div', { class: 'peMetaRow' }, shortcutCard, appearanceCard)),
      ),
    ),
    footer,
  );

  syncCompareDisplay = applyCompareDisplay;
  refreshHistoryButtons();
  refreshActionButtons(sound);
  refreshTransportUi();
  applyCompareDisplay();

  if (missing) {
    refreshZoomUi(sound);
  } else {
    void computePeaks(sound).then(() => {
      if (state.editing !== sound.id) return;
      refreshMeta();
      refreshZoomUi(sound);
    });
  }
}

export async function relinkSound(sound: Sound): Promise<void> {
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

export async function computePeaks(sound: Sound): Promise<void> {
  if (peaks.has(sound.id)) return;
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer) return;
  if (state.editing === sound.id) waveBuffer = { id: sound.id, buffer };
  peaks.set(sound.id, peaksForRange(buffer.getChannelData(0), 0, 1, 900));
  if (!sound.duration) sound.duration = buffer.duration;
}

export function drawWave(canvas: HTMLCanvasElement, sound: Sound): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 640;
  const height = canvas.clientHeight || 180;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const viewSound = displaySoundFor(sound);
  const view = clampView(waveView);
  const geo = waveGeometry(viewSound, view, width, height);
  const mid = height / 2;
  const { pad, top, usable, startX, endX, fadeInX, fadeOutX } = geo;
  const data = viewPeaksFor(sound, view);

  // A faint centre line keeps an empty region readable even when the clip is quiet.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(pad, mid, width - pad * 2, 1);

  if (!data) {
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '11px "Segoe UI", system-ui';
    const fullView = view.start <= 0 && view.end >= 1;
    ctx.fillText(fullView ? 'waveform unavailable' : 'loading waveform…', 14, mid + 4);
    return;
  }

  // Peak envelope: bars outside the trim fade back, the selection keeps the pad colour.
  const barWidth = (width - pad * 2) / data.length;
  const span = view.end - view.start;
  const trimStart = clamp01(viewSound.trimStart);
  const trimEnd = clamp01(viewSound.trimEnd);
  for (let i = 0; i < data.length; i += 1) {
    const fraction = view.start + (i / data.length) * span;
    const x = pad + i * barWidth;
    const inside = fraction >= trimStart && fraction <= trimEnd;
    const barHeight = Math.max(1, data[i] * usable);
    ctx.fillStyle = inside ? viewSound.color || '#8b74ff' : 'rgba(255,255,255,0.18)';
    ctx.fillRect(x, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
  }

  // Fade-in and fade-out shape the volume, so show them where they act.
  const region = Math.max(1, endX - startX);
  const fadeInPx = Math.min(region, fadeInX - startX);
  const fadeOutPx = Math.min(region, endX - fadeOutX);
  ctx.strokeStyle = 'rgba(233,237,246,0.5)';
  ctx.lineWidth = 1.5;
  if (fadeInPx > 1) {
    ctx.beginPath();
    ctx.moveTo(startX, top + usable);
    ctx.lineTo(fadeInX, top);
    ctx.stroke();
  }
  if (fadeOutPx > 1) {
    ctx.beginPath();
    ctx.moveTo(fadeOutX, top);
    ctx.lineTo(endX, top + usable);
    ctx.stroke();
  }

  ctx.fillStyle = viewSound.color || '#8b74ff';
  ctx.fillRect(startX - 1, top, 2, usable);
  ctx.fillRect(endX - 1, top, 2, usable);

  // Round handles at the point where each fade reaches full volume.
  const fadeY = top + 6;
  for (const handleX of [fadeInX, fadeOutX]) {
    if (handleX < -FADE_HANDLE_RADIUS || handleX > width + FADE_HANDLE_RADIUS) continue;
    ctx.beginPath();
    ctx.arc(handleX, fadeY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#e9edf6';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = viewSound.color || '#8b74ff';
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(61,220,151,0.95)';
  ctx.font = '600 9px "Segoe UI", system-ui';
  if (startX >= 0 && startX <= width) {
    ctx.fillText('IN', Math.min(width - 16, Math.max(pad, startX + 4)), height - 3);
  }
  if (endX >= 0 && endX <= width) {
    ctx.fillText('OUT', Math.min(width - 24, Math.max(pad, endX - 24)), height - 3);
  }

  const fraction = playheadFractionFor(viewSound.id);
  if (fraction !== null && fraction >= view.start && fraction <= view.end) {
    const fractionX = playheadX(fraction, view, geo);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(fractionX - 1, top, 2, usable);
    ctx.beginPath();
    ctx.arc(fractionX, top + 10, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(17,20,28,0.7)';
    ctx.stroke();
    if (scrubFraction !== null) {
      const duration = Math.max(0, Number.isFinite(viewSound.duration) ? viewSound.duration : 0);
      const label = formatClock(fraction * duration);
      ctx.font = '600 10.5px "Segoe UI", system-ui';
      const labelWidth = Math.ceil(ctx.measureText(label).width) + 14;
      const labelHeight = 20;
      const labelX = Math.max(pad, Math.min(width - pad - labelWidth, fractionX - labelWidth / 2));
      const labelY = top + 20;
      const radius = 6;
      ctx.beginPath();
      ctx.moveTo(labelX + radius, labelY);
      ctx.lineTo(labelX + labelWidth - radius, labelY);
      ctx.quadraticCurveTo(labelX + labelWidth, labelY, labelX + labelWidth, labelY + radius);
      ctx.lineTo(labelX + labelWidth, labelY + labelHeight - radius);
      ctx.quadraticCurveTo(labelX + labelWidth, labelY + labelHeight, labelX + labelWidth - radius, labelY + labelHeight);
      ctx.lineTo(labelX + radius, labelY + labelHeight);
      ctx.quadraticCurveTo(labelX, labelY + labelHeight, labelX, labelY + labelHeight - radius);
      ctx.lineTo(labelX, labelY + radius);
      ctx.quadraticCurveTo(labelX, labelY, labelX + radius, labelY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(18,21,30,0.94)';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, labelX + 7, labelY + labelHeight / 2 + 0.5);
      ctx.textBaseline = 'alphabetic';
    }
  }
}

export function deleteButton(sound: Sound, label = 'Delete'): HTMLButtonElement {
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

export function loudnessLufs(sound: Sound): string {
  return sound.lufs === undefined ? 'Not measured' : `${sound.lufs.toFixed(1)} LUFS`;
}

export function loudnessPeak(sound: Sound): string {
  return sound.peak !== undefined && sound.peak > 0 ? `${(20 * Math.log10(sound.peak)).toFixed(1)} dBFS` : '—';
}

export async function undoDelete(token: string): Promise<void> {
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

export async function deleteSound(sound: Sound): Promise<void> {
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
