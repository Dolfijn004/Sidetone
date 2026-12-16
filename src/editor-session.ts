import type { EditorHistory } from './editor-history.js';
import type { PreviewField } from './editor-preview.js';
import type { SoundSettings } from './editor-settings.js';
import type { WaveView } from './editor-wave.js';

/**
 * The state of one sound editor session. The fields are grouped by who owns them:
 * preview/transport, waveform view, history/session and DOM references. Only the
 * helpers in this file and the matching reset functions in renderer-editor write them.
 */
export type ActivePreview = { field?: PreviewField; compare?: boolean; maxSeconds?: number };

export type EditorPreviewState = {
  previewOnChange: boolean;
  previewTone: 'now' | 'before';
  previewBaseline: SoundSettings | null;
  previewSoundId: string | null;
  previewFrame: number;
  autoPreviewTimer: number;
  previewRequest: number;
  pausedFraction: number | null;
  pausedMaxSeconds: number | undefined;
  scrubFraction: number | null;
  activePreview: ActivePreview;
  previewStartedAt: number;
};

export type EditorWaveState = {
  waveView: WaveView;
  waveFocus: number | null;
  waveBuffer: { id: string; buffer: AudioBuffer } | null;
  viewPeaks: { key: string; data: Float32Array } | null;
  viewRequest: number;
};

export type EditorHistoryState = {
  editorHistory: EditorHistory | null;
  settingsClipboard: SoundSettings | null;
};

export type ZoomUi = {
  outBtn: HTMLButtonElement;
  inBtn: HTMLButtonElement;
  fitBtn: HTMLButtonElement;
  levelEl: HTMLElement;
  rangeEl: HTMLElement;
};

export type EditorUiState = {
  syncCompareDisplay: (() => void) | null;
  transportUi: { playBtn: HTMLButtonElement; pauseBtn: HTMLButtonElement } | null;
  historyUi: { undoBtn: HTMLButtonElement; redoBtn: HTMLButtonElement } | null;
  actionUi: { copyBtn: HTMLButtonElement; pasteBtn: HTMLButtonElement; resetBtn: HTMLButtonElement } | null;
  compareUi: HTMLButtonElement | null;
  zoomUi: ZoomUi | null;
  returnFocus: HTMLElement | null;
};

export type EditorState = {
  preview: EditorPreviewState;
  wave: EditorWaveState;
  session: EditorHistoryState;
  ui: EditorUiState;
};

export function createEditorState(): EditorState {
  return {
    preview: {
      previewOnChange: true,
      previewTone: 'now',
      previewBaseline: null,
      previewSoundId: null,
      previewFrame: 0,
      autoPreviewTimer: 0,
      previewRequest: 0,
      pausedFraction: null,
      pausedMaxSeconds: undefined,
      scrubFraction: null,
      activePreview: {},
      previewStartedAt: 0,
    },
    wave: {
      waveView: { start: 0, end: 1 },
      waveFocus: null,
      waveBuffer: null,
      viewPeaks: null,
      viewRequest: 0,
    },
    session: {
      editorHistory: null,
      settingsClipboard: null,
    },
    ui: {
      syncCompareDisplay: null,
      transportUi: null,
      historyUi: null,
      actionUi: null,
      compareUi: null,
      zoomUi: null,
      returnFocus: null,
    },
  };
}

/** Clear every field that belongs to one playback or pause point. */
export function resetPreviewPlayback(preview: EditorPreviewState): void {
  preview.previewSoundId = null;
  preview.pausedFraction = null;
  preview.pausedMaxSeconds = undefined;
  preview.scrubFraction = null;
  preview.activePreview = {};
  preview.previewStartedAt = 0;
}

/** Clear the pause point and the active preview spec, but keep the sound id. */
export function clearPausedPreview(preview: EditorPreviewState): void {
  preview.pausedFraction = null;
  preview.pausedMaxSeconds = undefined;
  preview.scrubFraction = null;
  preview.activePreview = {};
  preview.previewStartedAt = 0;
}

export function resetPreviewSession(preview: EditorPreviewState): void {
  resetPreviewPlayback(preview);
  preview.previewOnChange = true;
  preview.previewTone = 'now';
  preview.previewBaseline = null;
}

/** Reset only the waveform view. The preview owns `scrubFraction`, so it stays untouched. */
export function resetWaveState(wave: EditorWaveState): void {
  wave.waveView = { start: 0, end: 1 };
  wave.waveFocus = null;
  wave.waveBuffer = null;
  wave.viewPeaks = null;
  wave.viewRequest += 1;
}

/** True when the editor still has preview, history or DOM references to clear. */
export function hasEditorSessionState(state: EditorState): boolean {
  return (
    state.preview.previewBaseline !== null ||
    state.preview.previewSoundId !== null ||
    state.preview.pausedFraction !== null ||
    state.preview.scrubFraction !== null ||
    state.session.editorHistory !== null ||
    state.ui.syncCompareDisplay !== null ||
    state.ui.transportUi !== null ||
    state.ui.historyUi !== null ||
    state.ui.actionUi !== null ||
    state.ui.compareUi !== null ||
    state.ui.zoomUi !== null ||
    state.ui.returnFocus !== null
  );
}

/** The one place that decides where the playhead is drawn. */
export function playheadFractionForPreview(
  preview: EditorPreviewState,
  soundId: string,
  engineFraction: number | null,
): number | null {
  if (preview.previewSoundId !== soundId) return null;
  if (preview.scrubFraction !== null) return preview.scrubFraction;
  if (preview.pausedFraction !== null) return preview.pausedFraction;
  return engineFraction;
}

export function previewIsPaused(preview: EditorPreviewState, playing: boolean): boolean {
  return !playing && preview.previewSoundId !== null && (preview.pausedFraction !== null || preview.scrubFraction !== null);
}

/** Invalidate older async preview requests and return the new token. */
export function nextPreviewRequest(preview: EditorPreviewState): number {
  preview.previewRequest += 1;
  return preview.previewRequest;
}

export function beginPreviewState(
  preview: EditorPreviewState,
  soundId: string,
  active: ActivePreview,
  startedAt: number,
): void {
  preview.pausedFraction = null;
  preview.pausedMaxSeconds = undefined;
  preview.scrubFraction = null;
  preview.activePreview = active;
  preview.previewStartedAt = startedAt;
  preview.previewSoundId = soundId;
}

export function pausePreviewState(
  preview: EditorPreviewState,
  soundId: string,
  fraction: number,
  maxSeconds: number | undefined,
): void {
  preview.previewSoundId = soundId;
  preview.scrubFraction = null;
  preview.pausedFraction = fraction;
  preview.pausedMaxSeconds = maxSeconds;
}

export function scrubPreviewState(preview: EditorPreviewState, soundId: string, fraction: number): void {
  preview.previewSoundId = soundId;
  preview.pausedFraction = null;
  preview.pausedMaxSeconds = undefined;
  preview.activePreview = {};
  preview.scrubFraction = fraction;
}
