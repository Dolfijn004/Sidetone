// Editor session state: one owner per field, with reset and transition helpers that
// do not need a DOM or an audio device.
import assert from 'node:assert/strict';
import test from 'node:test';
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
} from '../dist/renderer/editor-session.js';

test('the playhead prefers a scrub point, then a pause point, then live audio', () => {
  const { preview } = createEditorState();
  assert.equal(playheadFractionForPreview(preview, 'a', 0.25), null, 'no preview yet');

  beginPreviewState(preview, 'a', { field: 'volume', maxSeconds: 4 }, 1000);
  assert.equal(playheadFractionForPreview(preview, 'a', 0.25), 0.25, 'live position');
  assert.equal(playheadFractionForPreview(preview, 'b', 0.25), null, 'another sound has no line');
  assert.equal(playheadFractionForPreview(preview, 'a', null), null, 'no engine position yet');

  pausePreviewState(preview, 'a', 0.4, 2.5);
  assert.equal(playheadFractionForPreview(preview, 'a', null), 0.4, 'pause point beats live audio');
  assert.equal(playheadFractionForPreview(preview, 'a', 0.9), 0.4);
  assert.equal(previewIsPaused(preview, true), false, 'playing is never shown as paused');
  assert.equal(previewIsPaused(preview, false), true);

  scrubPreviewState(preview, 'a', 0.7);
  assert.equal(playheadFractionForPreview(preview, 'a', 0.9), 0.7, 'scrub point beats pause point');
  assert.deepEqual(preview.activePreview, {}, 'scrub drops the old preview spec');
  assert.equal(preview.pausedFraction, null);
  assert.equal(preview.pausedMaxSeconds, undefined);
  assert.equal(previewIsPaused(preview, false), true, 'a scrub parks the line like a pause');
});

test('play, pause, resume, scrub and stop move one state through all transitions', () => {
  const { preview } = createEditorState();

  const first = nextPreviewRequest(preview);
  beginPreviewState(preview, 'a', { field: 'fadeIn', maxSeconds: 3 }, 1000);
  assert.equal(preview.previewRequest, first);
  assert.equal(preview.previewSoundId, 'a');
  assert.deepEqual(preview.activePreview, { field: 'fadeIn', maxSeconds: 3 });
  assert.equal(preview.previewStartedAt, 1000);
  assert.equal(playheadFractionForPreview(preview, 'a', 0.1), 0.1);

  // Pause captures the paused point and the time left in a limited preview.
  nextPreviewRequest(preview);
  pausePreviewState(preview, 'a', 0.35, 2.4);
  assert.equal(preview.pausedFraction, 0.35);
  assert.equal(preview.pausedMaxSeconds, 2.4);
  assert.equal(preview.scrubFraction, null);
  assert.equal(preview.previewStartedAt, 1000, 'pause keeps the preview spec for resume');
  assert.equal(playheadFractionForPreview(preview, 'a', null), 0.35);

  // Resume starts a new request and clears the old pause point.
  const resumed = nextPreviewRequest(preview);
  assert.notEqual(resumed, first);
  beginPreviewState(
    preview,
    'a',
    { field: preview.activePreview.field, compare: preview.activePreview.compare, maxSeconds: preview.pausedMaxSeconds },
    2000,
  );
  assert.equal(preview.pausedFraction, null);
  assert.equal(preview.pausedMaxSeconds, undefined);
  assert.equal(preview.scrubFraction, null);
  assert.equal(preview.previewStartedAt, 2000);
  assert.equal(playheadFractionForPreview(preview, 'a', 0.36), 0.36);

  // A stale result from the old request cannot match the new token.
  assert.notEqual(first, preview.previewRequest);
  assert.equal(resumed, preview.previewRequest, 'the newest request owns the state');

  // Dragging the playhead parks the line and drops the active spec.
  nextPreviewRequest(preview);
  scrubPreviewState(preview, 'a', 0.6);
  assert.equal(preview.activePreview.field, undefined);
  assert.equal(playheadFractionForPreview(preview, 'a', null), 0.6);

  // Releasing the scrub starts a fresh preview at that point.
  preview.scrubFraction = null;
  beginPreviewState(preview, 'a', { compare: true }, 3000);
  assert.equal(preview.scrubFraction, null);
  assert.equal(playheadFractionForPreview(preview, 'a', 0.6), 0.6);

  // Natural end or stop clears the whole playback group.
  resetPreviewPlayback(preview);
  assert.equal(preview.previewSoundId, null);
  assert.equal(preview.pausedFraction, null);
  assert.equal(preview.pausedMaxSeconds, undefined);
  assert.equal(preview.scrubFraction, null);
  assert.deepEqual(preview.activePreview, {});
  assert.equal(preview.previewStartedAt, 0);
  assert.equal(previewIsPaused(preview, false), false);
  assert.equal(playheadFractionForPreview(preview, 'a', null), null);
});

test('discarding a pause clears the pause group but leaves a playing sound id alone', () => {
  const { preview } = createEditorState();
  beginPreviewState(preview, 'a', { field: 'volume', maxSeconds: 4 }, 1000);
  nextPreviewRequest(preview);
  pausePreviewState(preview, 'a', 0.5, 2);
  clearPausedPreview(preview);
  assert.equal(preview.pausedFraction, null);
  assert.equal(preview.pausedMaxSeconds, undefined);
  assert.equal(preview.scrubFraction, null);
  assert.deepEqual(preview.activePreview, {});
  assert.equal(preview.previewStartedAt, 0);
  assert.equal(preview.previewSoundId, 'a', 'the sound id is reset by the caller when nothing plays');
});

test('an editor session reports work only while preview, history or DOM state is left', () => {
  const state = createEditorState();
  assert.equal(hasEditorSessionState(state), false, 'a fresh state has nothing to clear');

  beginPreviewState(state.preview, 'a', { field: 'volume' }, 1000);
  assert.equal(hasEditorSessionState(state), true, 'an active preview is work');
  resetPreviewPlayback(state.preview);
  assert.equal(hasEditorSessionState(state), false);

  state.preview.previewBaseline = { volume: 1 };
  assert.equal(hasEditorSessionState(state), true, 'a session baseline is work');
  resetPreviewSession(state.preview);
  assert.equal(hasEditorSessionState(state), false);

  state.session.editorHistory = { past: [] };
  assert.equal(hasEditorSessionState(state), true, 'history is work');
  state.session.editorHistory = null;

  state.ui.compareUi = {};
  assert.equal(hasEditorSessionState(state), true, 'a DOM reference is work');
  state.ui.compareUi = null;
  assert.equal(hasEditorSessionState(state), false);
});

test('a new session resets preview settings without touching the clipboard', () => {
  const state = createEditorState();
  state.session.settingsClipboard = { volume: 0.5 };
  state.preview.previewOnChange = false;
  state.preview.previewTone = 'before';
  state.preview.previewBaseline = { volume: 1 };
  beginPreviewState(state.preview, 'a', { compare: true }, 1000);
  resetPreviewSession(state.preview);
  assert.equal(state.preview.previewOnChange, true);
  assert.equal(state.preview.previewTone, 'now');
  assert.equal(state.preview.previewBaseline, null);
  assert.equal(state.preview.previewSoundId, null);
  assert.deepEqual(state.session.settingsClipboard, { volume: 0.5 });
});

test('resetting the wave view leaves the preview scrub point to the preview owner', () => {
  const state = createEditorState();
  state.wave.waveView = { start: 0.25, end: 0.75 };
  state.wave.waveFocus = 0.5;
  state.wave.waveBuffer = { id: 'a' };
  state.wave.viewPeaks = { key: 'a', data: Float32Array.from([0.5]) };
  state.preview.scrubFraction = 0.6;
  const request = state.wave.viewRequest;

  resetWaveState(state.wave);

  assert.deepEqual(state.wave.waveView, { start: 0, end: 1 });
  assert.equal(state.wave.waveFocus, null);
  assert.equal(state.wave.waveBuffer, null);
  assert.equal(state.wave.viewPeaks, null);
  assert.equal(state.wave.viewRequest, request + 1, 'older peak requests are invalidated');
  assert.equal(state.preview.scrubFraction, 0.6, 'the wave reset does not clear transport state');
});
