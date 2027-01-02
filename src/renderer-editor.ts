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
} from './editor-history.js';
import { autoPreviewRange, clampPreviewFrom, needsLoudnessForNormalize, previewChangeMode, previewSound, remainingPreviewSeconds, type PreviewField } from './editor-preview.js';
import {
  beginPreviewState,
  clearPausedPreview,
  createEditorState,
  hasEditorSessionState,
  nextPreviewRequest,
  pausePreviewState,
  playheadFractionForPreview,
  previewIsPaused,
  resetPreviewPlayback,
  resetPreviewSession,
  resetWaveState,
  scrubPreviewState,
  type ZoomUi,
} from './editor-session.js';
import {
  DEFAULT_SOUND_SETTINGS,
  applySoundSettings,
  isDefaultSoundSettings,
  sameSoundSettings,
  soundSettings,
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
import { LONG_SOUND_SECONDS } from './audio.js';
import { appShellEl, closeAddDialog, editorEl, engine, finePeaks, firstGrapheme, formatClock, gridEl, h, lastSent, libraryCacheState, peaks, playLength, save, state, stopCapture, toast, uiThemeAccent, uiThemeColors, undoState, updatePadDuration } from './renderer-core.js';
import { normalizePadColor } from './shared/pad-color.js';
import { parseColor } from './shared/theme-color.js';
import { editorPickerHex } from './shared/theme-editor.js';
import { fillDuration, measureLoudness, renderAll, renderGrid, renderScenes, resetLibraryInteraction, resetLibraryTransient, resetNewCollection } from './renderer-library.js';
import { closeLink } from './renderer-link.js';
import { closeRecord } from './renderer-recording.js';
import { closeBackup, closePack, closeProfile } from './renderer-sharing.js';
import { closeTts, resetTtsState } from './renderer-tts.js';
import { signalSoundPlay } from './extension-signals.js';
import type { PlaybackMode, Sound, SoundOutput } from './types.js';

// ------------------------------------------------------------------- editor

const editorState = createEditorState();
const preview = editorState.preview;
const wave = editorState.wave;
const session = editorState.session;
const ui = editorState.ui;

function cancelAutoPreviewTimer(): void {
  if (!preview.autoPreviewTimer) return;
  window.clearTimeout(preview.autoPreviewTimer);
  preview.autoPreviewTimer = 0;
}

function cancelPreviewTimers(): void {
  cancelAutoPreviewTimer();
  if (!preview.previewFrame) return;
  window.cancelAnimationFrame(preview.previewFrame);
  preview.previewFrame = 0;
}

/** DOM references belong to the last render; the return focus stays until the editor closes. */
function resetEditorUi(clearReturnFocus = true): void {
  ui.syncCompareDisplay = null;
  ui.transportUi = null;
  ui.historyUi = null;
  ui.actionUi = null;
  ui.compareUi = null;
  ui.zoomUi = null;
  if (clearReturnFocus) ui.returnFocus = null;
}

function editingSound(): Sound | undefined {
  return state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
}

function refreshHistoryButtons(): void {
  if (!ui.historyUi || !session.editorHistory) return;
  const undoText = undoLabel(session.editorHistory);
  const redoText = redoLabel(session.editorHistory);
  ui.historyUi.undoBtn.disabled = undoText === null;
  ui.historyUi.undoBtn.title = undoText ? `Undo: ${undoText}` : 'Nothing to undo';
  ui.historyUi.undoBtn.setAttribute('aria-label', ui.historyUi.undoBtn.title);
  ui.historyUi.redoBtn.disabled = redoText === null;
  ui.historyUi.redoBtn.title = redoText ? `Redo: ${redoText}` : 'Nothing to redo';
  ui.historyUi.redoBtn.setAttribute('aria-label', ui.historyUi.redoBtn.title);
}

function refreshActionButtons(sound: Sound): void {
  if (!ui.actionUi) return;
  const before = isBeforeView(sound);
  ui.actionUi.copyBtn.disabled = before;
  ui.actionUi.pasteBtn.disabled = before || session.settingsClipboard === null;
  ui.actionUi.resetBtn.disabled = before || isDefaultSoundSettings(soundSettings(sound));
}

function compareIsDirty(sound: Sound): boolean {
  return preview.previewBaseline !== null && !sameSoundSettings(soundSettings(sound), preview.previewBaseline);
}

function isBeforeView(sound: Sound): boolean {
  return preview.previewTone === 'before' && preview.previewBaseline !== null && compareIsDirty(sound);
}

/** The settings the editor shows: Now, or the saved Before version while A/B is on Before. */
function displaySoundFor(sound: Sound): Sound {
  return previewSound(sound, preview.previewBaseline, preview.previewTone);
}

function refreshCompareButton(sound: Sound): void {
  const dirty = compareIsDirty(sound);
  if (!dirty) preview.previewTone = 'now';
  if (!ui.compareUi) return;
  ui.compareUi.disabled = !dirty;
  ui.compareUi.classList.toggle('active', dirty && preview.previewTone === 'before');
  ui.compareUi.textContent = preview.previewTone === 'before' ? 'A/B: Before' : 'A/B: Now';
  ui.compareUi.title = !dirty
    ? 'No changes to compare yet'
    : preview.previewTone === 'before'
      ? 'Before: the sound as it was when you opened the editor. Click to hear Now.'
      : 'Now: the sound with your changes. Click to hear Before.';
}

function recordEditor(sound: Sound, key: string, label: string, displaced?: DisplacedHotkey[], keepPreview = false): void {
  if (!session.editorHistory) session.editorHistory = createHistory(editorFields(sound));
  recordHistory(session.editorHistory, editorFields(sound), { key, label, at: Date.now(), displaced });
  const wasBefore = preview.previewTone === 'before';
  preview.previewTone = 'now';
  if (wasBefore && !keepPreview && (engine.isPreviewing() || preview.previewSoundId !== null || preview.pausedFraction !== null)) {
    stopPreview(false);
  } else {
    discardPausedPreview();
  }
  refreshHistoryButtons();
  refreshActionButtons(sound);
  refreshCompareButton(sound);
  if (wasBefore) ui.syncCompareDisplay?.();
}

export function recordEditorHotkey(soundId: string, displaced: DisplacedHotkey[]): void {
  if (state.editing !== soundId) return;
  const sound = editingSound();
  if (sound) recordEditor(sound, 'hotkey', 'Hotkey', displaced);
}

function applyHistoryStep(direction: 'undo' | 'redo'): void {
  const sound = editingSound();
  if (!sound || !session.editorHistory) return;
  const current = editorFields(sound);
  if (direction === 'undo') {
    const step = undoHistory(session.editorHistory, current);
    if (!step) return;
    stopPreview(false);
    applyEditorFields(sound, step.fields);
    for (const item of step.restore) {
      const other = state.lib.sounds.find((entry) => entry.id === item.id);
      if (other) other.hotkey = item.hotkey;
    }
  } else {
    const step = redoHistory(session.editorHistory, current);
    if (!step) return;
    stopPreview(false);
    applyEditorFields(sound, step.fields);
    for (const id of step.clear) {
      const other = state.lib.sounds.find((entry) => entry.id === id);
      if (other) other.hotkey = '';
    }
  }
  preview.previewTone = 'now';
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
  const engineFraction = engine.isPreviewing() ? engine.previewFraction() : null;
  return playheadFractionForPreview(preview, soundId, engineFraction);
}

function refreshTransportUi(): void {
  if (!ui.transportUi) return;
  const playing = engine.isPreviewing();
  ui.transportUi.pauseBtn.disabled = !playing;
  const paused = previewIsPaused(preview, playing);
  ui.transportUi.playBtn.title = paused
    ? 'Continue playing from the paused point in your headphones'
    : 'Play only in your headphones; nothing goes to the soundboard output';
}

function discardPausedPreview(): void {
  if (preview.pausedFraction === null && preview.scrubFraction === null) return;
  clearPausedPreview(preview);
  if (!engine.isPreviewing()) {
    preview.previewSoundId = null;
    redrawWaveIfEditing();
  }
  refreshTransportUi();
}

/** Drop a pointer scrub without starting playback, for a cancelled grab or a redraw. */
function abortPointerScrub(): void {
  if (preview.scrubFraction === null) return;
  preview.scrubFraction = null;
  if (!engine.isPreviewing()) preview.previewSoundId = null;
  refreshTransportUi();
}

/** Stop any running preview but keep the line, so the playhead can follow the pointer. */
function beginPlayheadScrub(sound: Sound, fraction: number): void {
  cancelPreviewTimers();
  nextPreviewRequest(preview);
  engine.stopPreview();
  scrubPreviewState(preview, sound.id, fraction);
  refreshTransportUi();
  redrawWaveIfEditing();
}

function startPreviewLoop(): void {
  if (preview.previewFrame) return;
  preview.previewFrame = window.requestAnimationFrame(function tick() {
    preview.previewFrame = 0;
    const sound = editingSound();
    if (!sound) return;
    if (!engine.isPreviewing()) {
      resetPreviewPlayback(preview);
      refreshTransportUi();
      redrawWaveIfEditing();
      return;
    }
    redrawWaveIfEditing();
    preview.previewFrame = window.requestAnimationFrame(tick);
  });
}

function stopPreview(redraw = true): void {
  nextPreviewRequest(preview);
  cancelPreviewTimers();
  engine.stopPreview();
  resetPreviewPlayback(preview);
  refreshTransportUi();
  if (redraw) redrawWaveIfEditing();
}

function startEditorSession(sound: Sound): void {
  stopPreview(false);
  preview.previewOnChange = true;
  preview.previewTone = 'now';
  preview.previewBaseline = soundSettings(sound);
  session.editorHistory = createHistory(editorFields(sound));
  resetWaveState(wave);
  resetEditorUi(false);
}

export function endEditorSession(): void {
  stopPreview(false);
  resetPreviewSession(preview);
  session.editorHistory = null;
  resetWaveState(wave);
  resetEditorUi();
}

async function beginPreview(
  sound: Sound,
  spec: { field?: PreviewField; compare?: boolean },
  from: number,
  loop: boolean,
  maxSeconds: number | undefined,
): Promise<void> {
  const source = previewSound(sound, preview.previewBaseline, preview.previewTone);
  cancelPreviewTimers();
  const request = nextPreviewRequest(preview);
  beginPreviewState(preview, sound.id, { field: spec.field, compare: spec.compare, maxSeconds }, performance.now());
  refreshTransportUi();
  const started = await engine.preview(source, { from, maxSeconds, loop });
  if (request !== preview.previewRequest || state.editing !== sound.id) return;
  if (!started) {
    resetPreviewPlayback(preview);
    refreshTransportUi();
    redrawWaveIfEditing();
    return;
  }
  signalSoundPlay(source, 'preview', state.lib.settings);
  syncPreviewChange(sound, 'start');
  redrawWaveIfEditing();
  refreshTransportUi();
  startPreviewLoop();
}

async function playPreview(
  sound: Sound,
  options: { field?: PreviewField; explicitFrom?: number; compare?: boolean } = {},
): Promise<void> {
  if (state.editing !== sound.id || state.missing.has(sound.id)) return;
  const source = previewSound(sound, preview.previewBaseline, preview.previewTone);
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
  const fraction = preview.pausedFraction;
  if (fraction === null) return;
  const source = previewSound(sound, preview.previewBaseline, preview.previewTone);
  const loop = preview.activePreview.compare || preview.activePreview.field ? false : source.loop;
  const maxSeconds = preview.activePreview.maxSeconds !== undefined ? preview.pausedMaxSeconds : undefined;
  const from = clampPreviewFrom(source, fraction);
  await beginPreview(
    sound,
    { field: preview.activePreview.field, compare: preview.activePreview.compare },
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
  let maxSeconds: number | undefined;
  if (preview.activePreview.maxSeconds !== undefined) {
    const elapsed = Math.max(0, (performance.now() - preview.previewStartedAt) / 1000);
    maxSeconds = Math.max(0.05, remainingPreviewSeconds(preview.activePreview.maxSeconds, elapsed));
  }
  pausePreviewState(preview, sound.id, fraction, maxSeconds);
  cancelPreviewTimers();
  nextPreviewRequest(preview);
  engine.stopPreview();
  refreshTransportUi();
  redrawWaveIfEditing();
}

/** One route for every edit made while a preview is running. */
function syncPreviewChange(sound: Sound, field: PreviewField | 'loop'): void {
  if (!engine.isPreviewing() || preview.previewSoundId !== sound.id) return;
  if (previewChangeMode(field) === 'restart') {
    void restartPreviewAtCurrentPosition(sound);
    return;
  }
  const source = previewSound(sound, preview.previewBaseline, preview.previewTone);
  engine.updatePreview(source);
}

/** Trim and loop change the source boundaries, so restart at the same playhead. */
async function restartPreviewAtCurrentPosition(sound: Sound): Promise<void> {
  if (!engine.isPreviewing() || preview.previewSoundId !== sound.id) return;
  const source = previewSound(sound, preview.previewBaseline, preview.previewTone);
  const fraction = engine.previewFraction() ?? source.trimStart;
  const active = preview.activePreview;
  let maxSeconds = active.maxSeconds;
  if (maxSeconds !== undefined) {
    const elapsed = Math.max(0, (performance.now() - preview.previewStartedAt) / 1000);
    maxSeconds = remainingPreviewSeconds(maxSeconds, elapsed);
    if (maxSeconds <= 0.02) {
      stopPreview();
      return;
    }
  }
  const loop = active.compare || active.field ? false : source.loop;
  await beginPreview(
    sound,
    { field: active.field, compare: active.compare },
    clampPreviewFrom(source, fraction),
    loop,
    maxSeconds,
  );
}

function autoPreview(field: PreviewField): void {
  if (!preview.previewOnChange) return;
  const sound = editingSound();
  if (!sound || state.missing.has(sound.id)) return;
  if (engine.isPreviewing() && preview.previewSoundId === sound.id) return;
  cancelAutoPreviewTimer();
  preview.autoPreviewTimer = window.setTimeout(() => {
    preview.autoPreviewTimer = 0;
    const current = editingSound();
    if (!current) return;
    if (engine.isPreviewing() && preview.previewSoundId === current.id) return;
    void playPreview(current, { field });
  }, 180);
}

export function startEditorPreview(): void {
  const sound = editingSound();
  if (!sound) return;
  if (!engine.isPreviewing() && preview.pausedFraction !== null && preview.previewSoundId === sound.id) {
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
  if (preview.pausedFraction !== null && preview.previewSoundId === sound.id) {
    void resumePreview(sound);
    return;
  }
  void playPreview(sound);
}

function toggleCompare(sound: Sound): void {
  if (!preview.previewBaseline || !compareIsDirty(sound)) return;
  preview.previewTone = preview.previewTone === 'before' ? 'now' : 'before';
  clearPausedPreview(preview);
  refreshCompareButton(sound);
  ui.syncCompareDisplay?.();
  void playPreview(sound, { compare: true });
}

// -------------------------------------------------------------------- wave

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
  if (wave.viewPeaks?.key === key) return wave.viewPeaks.data;
  const buffer = wave.waveBuffer;
  if (buffer?.id === sound.id) {
    wave.viewPeaks = {
      key,
      data: peaksForRange(buffer.buffer.getChannelData(0), view.start, view.end, 900),
    };
    return wave.viewPeaks.data;
  }
  const fine = finePeaks.get(sound.id);
  if (fine) {
    wave.viewPeaks = { key, data: peaksForRange(fine, view.start, view.end, 900) };
    return wave.viewPeaks.data;
  }
  return undefined;
}

async function ensureViewPeaks(sound: Sound): Promise<void> {
  const view = wave.waveView;
  if (view.start <= 0 && view.end >= 1) return;
  if (viewPeaksFor(sound, view)) return;
  wave.viewRequest += 1;
  const request = wave.viewRequest;
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer || request !== wave.viewRequest || state.editing !== sound.id) return;
  if (buffer.duration > LONG_SOUND_SECONDS) {
    // Zoom on a long sound from a compact envelope, not from a pinned decoded buffer.
    const fine = peaksForRange(buffer.getChannelData(0), 0, 1, 900 * 32);
    finePeaks.set(sound.id, fine);
    if (!peaks.has(sound.id)) peaks.set(sound.id, peaksForRange(fine, 0, 1, 900));
    wave.waveBuffer = null;
  } else {
    wave.waveBuffer = { id: sound.id, buffer };
  }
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
  const colors = waveColors();
  const accent = viewSound.color || colors.accent;

  ctx.fillStyle = waveAlpha(colors.text, 0.05);
  ctx.fillRect(width * trimStart, 0, Math.max(1, width * (trimEnd - trimStart)), height);

  if (data) {
    const barWidth = area / data.length;
    ctx.fillStyle = waveAlpha(colors.text, 0.24);
    for (let i = 0; i < data.length; i += 1) {
      const barHeight = Math.max(1, data[i] * usable);
      ctx.fillRect(pad + i * barWidth, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
    }
  }

  ctx.fillStyle = waveAlpha(accent, 0.9);
  ctx.fillRect(pad + trimStart * area - 0.5, 0, 1, height);
  ctx.fillRect(pad + trimEnd * area - 0.5, 0, 1, height);

  const winStart = pad + wave.waveView.start * area;
  const winWidth = Math.max(4, (wave.waveView.end - wave.waveView.start) * area);
  ctx.fillStyle = waveAlpha(accent, 0.16);
  ctx.fillRect(winStart, 0, winWidth, height);
  ctx.strokeStyle = waveAlpha(accent, 0.95);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(winStart + 0.75, 0.75, Math.max(2, winWidth - 1.5), height - 1.5);
}

function refreshZoomUi(sound: Sound): void {
  const view = clampView(wave.waveView);
  const zoom = ui.zoomUi;
  if (zoom) {
    const atFull = view.start <= 0 && view.end >= 1;
    const atMax = atMaxZoom(view);
    zoom.outBtn.disabled = atFull;
    zoom.inBtn.disabled = atMax;
    zoom.fitBtn.disabled = atFull;
    zoom.levelEl.textContent = zoomLabel(view);
    zoom.rangeEl.textContent = zoomRangeText(sound, view);
  }
  const canvas = editorEl.querySelector<HTMLCanvasElement>('.peWave');
  if (canvas) drawWave(canvas, sound);
  const overview = editorEl.querySelector<HTMLCanvasElement>('.peOverview');
  if (overview) drawOverview(overview, sound);
}

function setWaveView(sound: Sound, next: WaveView): void {
  wave.waveView = clampView(next);
  refreshZoomUi(sound);
  void ensureViewPeaks(sound);
}

function zoomWaveStep(sound: Sound, direction: 1 | -1): void {
  const view = wave.waveView;
  const playhead = playheadFractionFor(sound.id);
  const anchor = playhead ?? wave.waveFocus ?? (view.start + view.end) / 2;
  setWaveView(sound, zoomView(view, direction, anchor));
}

function fitWaveView(sound: Sound): void {
  wave.waveFocus = null;
  setWaveView(sound, fitView());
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
    ui.returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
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
  const returnFocus = ui.returnFocus;
  endEditorSession();
  state.editing = null;
  stopCapture();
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
  resetLibraryInteraction();
}

/** Close all side panels and editor; used after a profile or backup restore. */
export function closeAllPanels(): void {
  closeEditor();
  closeRecord();
  closeTts();
  closeLink();
  closePack();
  closeProfile();
  closeBackup();
  resetTtsState();
  resetLibraryTransient();
  resetNewCollection();
}

export function renderEditor(): void {
  const sound = state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
  if (!sound) {
    if (hasEditorSessionState(editorState) || engine.isPreviewing()) endEditorSession();
    appShellEl.inert = false;
    editorEl.hidden = true;
    editorEl.replaceChildren();
    return;
  }
  editorEl.hidden = false;
  abortPointerScrub();
  resetEditorUi(false);
  editorEl.replaceChildren();

  const missing = state.missing.has(sound.id);
  const recordChange = (key: string, label: string, keepPreview = false): void =>
    recordEditor(sound, key, label, undefined, keepPreview);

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
      stopCapture();
      state.capturing = sound.id;
      renderEditor();
      focusEditorHotkey();
      return;
    }
    const next = state.capturing === sound.id ? null : sound.id;
    stopCapture();
    state.capturing = next;
    renderEditor();
    focusEditorHotkey();
  });

  const clearHotkey = h('button', {
    class: 'btn ghost small',
    text: 'Clear',
    onclick: () => {
      sound.hotkey = '';
      recordChange('hotkey', 'Hotkey');
      stopCapture();
      save();
      renderGrid();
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
  const zoomUi: ZoomUi = {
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
    levelEl: h('span', { class: 'peZoomLevel', text: zoomLabel(wave.waveView) }),
    rangeEl: h('span', { class: 'peZoomRange', text: zoomRangeText(sound, wave.waveView) }),
  };
  ui.zoomUi = zoomUi;
  const atFull = wave.waveView.start <= 0 && wave.waveView.end >= 1;
  zoomUi.outBtn.disabled = atFull;
  zoomUi.fitBtn.disabled = atFull;
  zoomUi.inBtn.disabled = atMaxZoom(wave.waveView);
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
  const viewZoomed = (): boolean => wave.waveView.start > 1e-6 || wave.waveView.end < 1 - 1e-6;
  const cursorFor = (geo: WaveGeometry, x: number, y: number): string => {
    if (!isBeforeView(sound)) {
      const hit = hitWave(geo, x, y);
      if (hit === 'fadeIn' || hit === 'fadeOut') return 'ew-resize';
      if (hit === 'trimStart' || hit === 'trimEnd') return 'col-resize';
    }
    const playhead = playheadFractionFor(sound.id);
    if (playhead !== null && hitPlayhead(playhead, wave.waveView, geo, x)) return 'ew-resize';
    if (x >= geo.startX && x <= geo.endX) return viewZoomed() ? 'grab' : 'pointer';
    return 'default';
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const { x, y, w, h } = canvasPoint(event);
    const viewSound = displaySoundFor(sound);
    const geo = waveGeometry(viewSound, wave.waveView, w, h);
    const kind = hitWave(geo, x, y);
    if (kind && !isBeforeView(sound)) {
      drag = { pointerId: event.pointerId, kind, moved: false };
      canvas.setPointerCapture?.(event.pointerId);
      if (engine.isPreviewing()) cancelAutoPreviewTimer();
      else stopPreview();
      event.preventDefault();
      return;
    }
    const playhead = playheadFractionFor(sound.id);
    if (playhead !== null && hitPlayhead(playhead, wave.waveView, geo, x)) {
      const start = clampPreviewFrom(viewSound, playhead);
      playheadDrag = { pointerId: event.pointerId, fraction: start, compare: preview.activePreview.compare === true };
      canvas.setPointerCapture?.(event.pointerId);
      canvas.style.cursor = 'ew-resize';
      beginPlayheadScrub(sound, start);
      event.preventDefault();
      return;
    }
    const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, wave.waveView));
    wavePan = { pointerId: event.pointerId, startX: x, startView: wave.waveView, moved: false, fraction };
    canvas.setPointerCapture?.(event.pointerId);
  });

  canvas.addEventListener('pointermove', (event) => {
    const { x, y, w, h } = canvasPoint(event);
    const geo = waveGeometry(displaySoundFor(sound), wave.waveView, w, h);
    if (playheadDrag && playheadDrag.pointerId === event.pointerId) {
      if (!canvas.isConnected) return;
      const raw = Math.max(wave.waveView.start, Math.min(wave.waveView.end, fractionAtX(x, geo.pad, w - geo.pad * 2, wave.waveView)));
      const next = clampPreviewFrom(displaySoundFor(sound), clamp01(raw));
      playheadDrag.fraction = next;
      preview.scrubFraction = next;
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
        wave.waveFocus = null;
        canvas.style.cursor = 'grabbing';
        setWaveView(sound, panViewByPixels(wavePan.startView, dx, Math.max(1, w - geo.pad * 2)));
        return;
      }
      canvas.style.cursor = cursorFor(geo, x, y);
      return;
    }
    const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, wave.waveView));
    const region = Math.max(1, geo.endX - geo.startX);
    const playSeconds = Math.max(0.01, playLength(sound));
    let changed = false;
    if (drag.kind === 'trimStart') {
      const next = Math.max(0, Math.min(sound.trimEnd - 0.01, Math.round(fraction * 1000) / 1000));
      if (next !== sound.trimStart) {
        sound.trimStart = next;
        wave.waveFocus = next;
        changed = true;
      }
    } else if (drag.kind === 'trimEnd') {
      const next = Math.min(1, Math.max(sound.trimStart + 0.01, Math.round(fraction * 1000) / 1000));
      if (next !== sound.trimEnd) {
        sound.trimEnd = next;
        wave.waveFocus = next;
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
    recordChange(drag.kind, WAVE_LABELS[drag.kind], true);
    if (drag.kind === 'fadeIn' || drag.kind === 'fadeOut') syncPreviewChange(sound, drag.kind);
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
        preview.scrubFraction = null;
        wave.waveFocus = fraction;
        void playPreview(sound, { explicitFrom: fraction, compare });
      } else {
        abortPointerScrub();
        redrawWaveIfEditing();
      }
      return;
    }
    if (drag && drag.pointerId === event.pointerId) {
      const { kind, moved } = drag;
      drag = null;
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture?.(event.pointerId);
      if (moved) {
        if (previewChangeMode(kind) === 'restart' && engine.isPreviewing()) syncPreviewChange(sound, kind);
        else autoPreview(kind);
      }
      return;
    }
    if (!wavePan || wavePan.pointerId !== event.pointerId) return;
    const { moved, fraction } = wavePan;
    wavePan = null;
    if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture?.(event.pointerId);
    canvas.style.cursor = '';
    if (event.type === 'pointerup' && !moved) {
      wave.waveFocus = fraction;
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
      const geo = waveGeometry(displaySoundFor(sound), wave.waveView, w, h);
      const fraction = clamp01(fractionAtX(x, geo.pad, w - geo.pad * 2, wave.waveView));
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
      wave.waveFocus = fraction;
      setWaveView(sound, zoomViewBy(wave.waveView, factor, fraction));
      event.preventDefault();
    },
    { passive: false },
  );

  canvas.addEventListener('dblclick', (event) => {
    const { x, y, w, h } = canvasPoint(event);
    const geo = waveGeometry(displaySoundFor(sound), wave.waveView, w, h);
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
    recordChange(kind, WAVE_LABELS[kind], true);
    save();
    updatePadDuration(sound);
    if (previewChangeMode(kind) === 'restart') {
      if (engine.isPreviewing()) syncPreviewChange(sound, kind);
      else autoPreview(kind);
    } else {
      syncPreviewChange(sound, kind);
      autoPreview(kind);
    }
  });

  let panDrag: { pointerId: number; grabOffset: number } | null = null;
  const overviewFraction = (event: PointerEvent): number => {
    const rect = overview.getBoundingClientRect();
    return clamp01((event.clientX - rect.left) / Math.max(1, rect.width));
  };
  overview.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const fraction = overviewFraction(event);
    const span = wave.waveView.end - wave.waveView.start;
    const inside = fraction >= wave.waveView.start && fraction <= wave.waveView.end;
    const offset = inside ? fraction - wave.waveView.start : span / 2;
    panDrag = { pointerId: event.pointerId, grabOffset: offset };
    overview.setPointerCapture?.(event.pointerId);
    wave.waveFocus = null;
    if (!inside) setWaveView(sound, panView(wave.waveView, fraction - offset));
    event.preventDefault();
  });
  overview.addEventListener('pointermove', (event) => {
    if (!panDrag || panDrag.pointerId !== event.pointerId) return;
    wave.waveFocus = null;
    setWaveView(sound, panView(wave.waveView, overviewFraction(event) - panDrag.grabOffset));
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
    recordChange('volume', 'Volume', true);
    syncPreviewChange(sound, 'volume');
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
    recordChange('speed', 'Speed / pitch', true);
    syncPreviewChange(sound, 'speed');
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
    recordChange('fadeIn', 'Fade in', true);
    syncPreviewChange(sound, 'fadeIn');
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
    recordChange('fadeOut', 'Fade out', true);
    syncPreviewChange(sound, 'fadeOut');
    save();
  });
  fadeOutRange.addEventListener('change', () => autoPreview('fadeOut'));

  const normalizeInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  normalizeInput.checked = sound.normalize === true;
  normalizeInput.addEventListener('change', () => {
    sound.normalize = normalizeInput.checked;
    recordChange('normalize', 'Match loudness', true);
    syncPreviewChange(sound, 'normalize');
    save();
    if (needsLoudnessForNormalize(sound, normalizeInput.checked)) {
      void measureLoudness(sound).then(() => {
        refreshLoudness();
        if (state.editing !== sound.id) return;
        syncPreviewChange(sound, 'normalize');
        autoPreview('normalize');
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

  const initialPadColor = normalizePadColor(sound.color);
  const colorValue = h('span', {
    class: 'peColorValue',
    text: initialPadColor ? initialPadColor.toUpperCase() : 'Theme colour',
  });
  const colorInput = h('input', {
    class: 'peColorInput',
    type: 'color',
    value: initialPadColor || uiThemeAccent(),
    'aria-label': 'Pad colour',
  }) as HTMLInputElement;
  const applyPadColor = (color: string): void => {
    const next = normalizePadColor(color);
    sound.color = next;
    colorValue.textContent = next ? next.toUpperCase() : 'Theme colour';
    if (!next) colorInput.value = uiThemeAccent();
    colorReset.disabled = !next;
    recordChange('color', 'Color');
    save();
    renderGrid();
    drawWave(canvas, sound);
  };
  const colorReset = h('button', {
    class: 'btn ghost small peColorReset',
    type: 'button',
    text: 'Use theme colour',
    disabled: !initialPadColor,
    onclick: () => applyPadColor(''),
  }) as HTMLButtonElement;
  colorInput.addEventListener('input', () => applyPadColor(colorInput.value));

  const loopInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  loopInput.checked = sound.loop;
  loopInput.addEventListener('change', () => {
    sound.loop = loopInput.checked;
    recordChange('loop', 'Loop', true);
    save();
    renderGrid();
    syncPreviewChange(sound, 'loop');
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
  ui.historyUi = { undoBtn, redoBtn };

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
          void measureLoudness(sound).then(() => {
            refreshLoudness();
            if (state.editing === sound.id) syncPreviewChange(sound, 'normalize');
          });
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
      session.settingsClipboard = soundSettings(sound);
      refreshActionButtons(sound);
      toast('Sound settings copied');
    },
  }) as HTMLButtonElement;
  const pasteSettings = h('button', {
    class: 'btn ghost small',
    text: 'Paste settings',
    title: 'Paste the copied sound settings into this pad',
    onclick: () => {
      if (!session.settingsClipboard) return;
      stopPreview();
      applySoundSettings(sound, session.settingsClipboard);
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
  ui.actionUi = { copyBtn: copySettings, pasteBtn: pasteSettings, resetBtn: resetSettings };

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
      colorReset,
    ),
    h('span', { class: 'peHint', text: 'Pad colour and emoji show in the grid.' }),
  );

  const deleteBtn = deleteButton(sound, '✕ Delete sound');
  deleteBtn.className = 'peDelete';

  const hearInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  hearInput.checked = preview.previewOnChange;
  hearInput.addEventListener('change', () => {
    preview.previewOnChange = hearInput.checked;
    if (!preview.previewOnChange) cancelAutoPreviewTimer();
  });

  const compareButton = h('button', {
    class: 'btn ghost small peCompare',
    text: preview.previewTone === 'before' ? 'A/B: Before' : 'A/B: Now',
    onclick: () => toggleCompare(sound),
  }) as HTMLButtonElement;
  ui.compareUi = compareButton;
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
  ui.transportUi = { playBtn: playButton, pauseBtn: pauseButton };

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

  ui.syncCompareDisplay = applyCompareDisplay;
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
    finePeaks.delete(sound.id);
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
  const generation = libraryCacheState.generation;
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer || generation !== libraryCacheState.generation) return;
  const channel = buffer.getChannelData(0);
  if (buffer.duration > LONG_SOUND_SECONDS) {
    // Keep only a high-resolution envelope, so a long file does not stay in memory
    // as decoded PCM while its editor is open.
    const fine = peaksForRange(channel, 0, 1, 900 * 32);
    finePeaks.set(sound.id, fine);
    peaks.set(sound.id, peaksForRange(fine, 0, 1, 900));
    if (state.editing === sound.id) wave.waveBuffer = null;
  } else {
    if (state.editing === sound.id) wave.waveBuffer = { id: sound.id, buffer };
    peaks.set(sound.id, peaksForRange(channel, 0, 1, 900));
  }
  if (!sound.duration) sound.duration = buffer.duration;
}

function computedThemeToken(token: string): string {
  try {
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
    return style?.getPropertyValue?.(token)?.trim() ?? '';
  } catch {
    return '';
  }
}

/** Resolve one theme token on its own, so one odd token does not force dark fallbacks. */
function themeWaveColor(raw: string, fallback: string, under: string): string {
  if (!raw) return fallback;
  const opaque = normalizePadColor(raw);
  if (opaque) return opaque;
  if (parseColor(raw)) return editorPickerHex(raw, under);
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return fallback;
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;visibility:hidden;color:${raw}`;
    document.body?.appendChild(probe);
    const resolved = typeof getComputedStyle === 'function' ? getComputedStyle(probe).color : '';
    probe.remove();
    return resolved && parseColor(resolved) ? editorPickerHex(resolved, under) : fallback;
  } catch {
    return fallback;
  }
}

export function waveColors(): { accent: string; text: string; ok: string; surface: string } {
  const colors = uiThemeColors();
  const surface = colors?.surface ?? themeWaveColor(computedThemeToken('--surface'), '#11141c', '#11141c');
  return {
    accent: colors?.accent ?? themeWaveColor(computedThemeToken('--accent'), '#6f4bf0', surface),
    text: colors?.text ?? themeWaveColor(computedThemeToken('--text'), '#e9edf6', surface),
    ok: themeWaveColor(computedThemeToken('--ok'), '#3ddc97', surface),
    surface,
  };
}

function waveAlpha(hex: string, alpha: number): string {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex : '#e9edf6';
  const r = Number.parseInt(value.slice(1, 3), 16);
  const g = Number.parseInt(value.slice(3, 5), 16);
  const b = Number.parseInt(value.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

  const colors = waveColors();
  const viewSound = displaySoundFor(sound);
  const accent = viewSound.color || colors.accent;
  const view = clampView(wave.waveView);
  const geo = waveGeometry(viewSound, view, width, height);
  const mid = height / 2;
  const { pad, top, usable, startX, endX, fadeInX, fadeOutX } = geo;
  const data = viewPeaksFor(sound, view);

  // A faint centre line keeps an empty region readable even when the clip is quiet.
  ctx.fillStyle = waveAlpha(colors.text, 0.06);
  ctx.fillRect(pad, mid, width - pad * 2, 1);

  if (!data) {
    ctx.fillStyle = waveAlpha(colors.text, 0.3);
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
    ctx.fillStyle = inside ? accent : waveAlpha(colors.text, 0.18);
    ctx.fillRect(x, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
  }

  // Fade-in and fade-out shape the volume, so show them where they act.
  const region = Math.max(1, endX - startX);
  const fadeInPx = Math.min(region, fadeInX - startX);
  const fadeOutPx = Math.min(region, endX - fadeOutX);
  ctx.strokeStyle = waveAlpha(colors.text, 0.5);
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

  ctx.fillStyle = accent;
  ctx.fillRect(startX - 1, top, 2, usable);
  ctx.fillRect(endX - 1, top, 2, usable);

  // Round handles at the point where each fade reaches full volume.
  const fadeY = top + 6;
  for (const handleX of [fadeInX, fadeOutX]) {
    if (handleX < -FADE_HANDLE_RADIUS || handleX > width + FADE_HANDLE_RADIUS) continue;
    ctx.beginPath();
    ctx.arc(handleX, fadeY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.text;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = accent;
    ctx.stroke();
  }

  ctx.fillStyle = waveAlpha(colors.ok, 0.95);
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
    ctx.fillStyle = waveAlpha(colors.text, 0.92);
    ctx.fillRect(fractionX - 1, top, 2, usable);
    ctx.beginPath();
    ctx.arc(fractionX, top + 10, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colors.text;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = waveAlpha(colors.surface, 0.7);
    ctx.stroke();
    if (preview.scrubFraction !== null) {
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
      ctx.fillStyle = waveAlpha(colors.surface, 0.94);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = waveAlpha(colors.text, 0.35);
      ctx.stroke();
      ctx.fillStyle = colors.text;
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

export async function undoDelete(token: string, generation: number): Promise<void> {
  if (generation !== undoState.generation) {
    toast('That delete can no longer be undone — the library was replaced.', true);
    return;
  }
  try {
    const result = await window.api.undoDelete(token);
    if (generation !== undoState.generation) return;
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
  finePeaks.delete(sound.id);
  if (state.editing === sound.id) {
    endEditorSession();
    state.editing = null;
    stopCapture();
  }
  renderAll();
  const undoToken = token;
  const generation = undoState.generation;
  toast(
    `Deleted “${sound.name}”`,
    false,
    undoToken ? { label: 'Undo', run: () => void undoDelete(undoToken, generation) } : undefined,
  );
}
