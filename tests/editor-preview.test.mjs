// Preview ranges and A/B copies for the sound editor, without a DOM or audio device.
import assert from 'node:assert/strict';
import test from 'node:test';
import { autoPreviewRange, clampPreviewFrom, needsLoudnessForNormalize, previewChangeMode, previewSound, remainingPreviewSeconds } from '../dist/renderer/editor-preview.js';
import { soundSettings } from '../dist/renderer/editor-settings.js';

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`);

const sound = (overrides = {}) => ({
  id: 's1',
  name: 'Test',
  file: 'test.mp3',
  emoji: '🔊',
  color: '#7c5cff',
  volume: 1,
  output: 'both',
  playback: 'overlap',
  toggle: false,
  scene: '',
  hotkey: '',
  trimStart: 0,
  trimEnd: 1,
  loop: false,
  favorite: false,
  createdAt: 0,
  order: 0,
  duration: 20,
  plays: 0,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  ...overrides,
});

test('a trim start preview starts at the new start and stops after a few seconds', () => {
  const range = autoPreviewRange(sound({ trimStart: 0.25, trimEnd: 0.75 }), 'trimStart');
  assert.equal(range.from, 0.25);
  assert.equal(range.maxSeconds, 4);
});

test('a trim end preview starts a few seconds before the new end', () => {
  const range = autoPreviewRange(sound({ trimStart: 0.2, trimEnd: 0.8 }), 'trimEnd');
  close(range.from, 0.8 - 2.5 / 20);
  assert.equal(range.maxSeconds, 4);

  const short = autoPreviewRange(sound({ duration: 1 }), 'trimEnd');
  assert.equal(short.from, 0, 'a short clip plays from its start');
  assert.equal(short.maxSeconds, 1, 'and never runs past its end');
});

test('the trim end window follows the playback speed', () => {
  const range = autoPreviewRange(sound({ trimEnd: 0.5, speed: 2 }), 'trimEnd');
  // 2.5 s of playback at 2x is 5 s of source, a quarter of the 20 s file.
  close(range.from, 0.25);
  assert.equal(range.maxSeconds, 4);
});

test('a fade-in preview lasts long enough to hear the fade', () => {
  const two = autoPreviewRange(sound({ fadeIn: 2000 }), 'fadeIn');
  assert.equal(two.from, 0);
  assert.equal(two.maxSeconds, 2.5);

  const none = autoPreviewRange(sound({ fadeIn: 0 }), 'fadeIn');
  assert.equal(none.maxSeconds, 1.5);

  const long = autoPreviewRange(sound({ fadeIn: 5000 }), 'fadeIn');
  assert.equal(long.maxSeconds, 4.5, 'the preview stays short even with the longest fade');

  const short = autoPreviewRange(sound({ duration: 1, fadeIn: 2000 }), 'fadeIn');
  assert.equal(short.maxSeconds, 1, 'a short clip is never cut before its end');
});

test('a fade-out preview starts early enough to hear the fade', () => {
  const range = autoPreviewRange(sound({ trimEnd: 1, fadeOut: 3000 }), 'fadeOut');
  close(range.from, 1 - 3.3 / 20);
  assert.equal(range.maxSeconds, 3.3);

  const short = autoPreviewRange(sound({ duration: 1, fadeOut: 3000 }), 'fadeOut');
  assert.equal(short.from, 0);
  assert.equal(short.maxSeconds, 1);
});

test('volume, speed, loudness and start previews play from the trim start', () => {
  for (const field of ['volume', 'speed', 'normalize', 'start']) {
    const range = autoPreviewRange(sound({ duration: 10, trimStart: 0.1, trimEnd: 0.6, speed: 2 }), field);
    assert.equal(range.from, 0.1, field);
    assert.equal(range.maxSeconds, 2.5, `${field} is capped by the play length`);
  }
  const long = autoPreviewRange(sound(), 'volume');
  assert.equal(long.maxSeconds, 4);
});

test('an unknown duration does not produce a broken range', () => {
  const range = autoPreviewRange(sound({ duration: 0, trimStart: 0.3 }), 'fadeOut');
  assert.equal(range.from, 0.3);
  assert.equal(range.maxSeconds, 4);
  assert.ok(Number.isFinite(range.from) && Number.isFinite(range.maxSeconds));
});

test('volume, speed, fades and loudness update live; trim and loop restart at the same position', () => {
  for (const field of ['volume', 'speed', 'fadeIn', 'fadeOut', 'normalize']) {
    assert.equal(previewChangeMode(field), 'live', field);
  }
  for (const field of ['trimStart', 'trimEnd', 'loop']) {
    assert.equal(previewChangeMode(field), 'restart', field);
  }
});

test('the before version uses the settings saved when the editor opened', () => {
  const before = soundSettings(
    sound({ volume: 0.5, trimStart: 0.2, trimEnd: 0.8, loop: true, speed: 1.5, fadeIn: 250, fadeOut: 500, normalize: true }),
  );
  const current = sound({
    volume: 1.5,
    trimStart: 0.4,
    trimEnd: 0.9,
    loop: false,
    speed: 0.75,
    fadeIn: 0,
    fadeOut: 0,
    normalize: false,
  });
  const beforeSound = previewSound(current, before, 'before');
  assert.notEqual(beforeSound, current);
  assert.equal(beforeSound.volume, 0.5);
  assert.equal(beforeSound.trimStart, 0.2);
  assert.equal(beforeSound.trimEnd, 0.8);
  assert.equal(beforeSound.loop, true);
  assert.equal(beforeSound.speed, 1.5, 'the editor shows the Before speed');
  assert.equal(beforeSound.fadeIn, 250, 'the editor shows the Before fade in');
  assert.equal(beforeSound.fadeOut, 500, 'the editor shows the Before fade out');
  assert.equal(beforeSound.normalize, true, 'the editor shows the Before loudness setting');
  assert.equal(beforeSound.id, current.id, 'the buffer cache still knows the sound');
  assert.equal(beforeSound.file, current.file);
  assert.equal(current.volume, 1.5, 'the current sound is not changed');
  assert.equal(previewSound(current, before, 'now'), current);
  assert.equal(previewSound(current, null, 'before'), current);
});

test('a click on the wave starts inside the trimmed part of the version being played', () => {
  const trimmed = sound({ trimStart: 0.2, trimEnd: 0.6 });
  assert.equal(clampPreviewFrom(trimmed, 0.05), 0.2);
  assert.equal(clampPreviewFrom(trimmed, 0.4), 0.4);
  close(clampPreviewFrom(trimmed, 0.95), 0.599);
  assert.equal(clampPreviewFrom(sound(), Number.NaN), 0, 'a missing point falls back to the trim start');

  const before = soundSettings(sound({ trimStart: 0.1, trimEnd: 0.5 }));
  const current = sound({ trimStart: 0.4, trimEnd: 0.9 });
  const beforeSound = previewSound(current, before, 'before');
  close(clampPreviewFrom(beforeSound, 0.8), 0.499, 1e-9, 'the before version stops at its own trim end');
  close(clampPreviewFrom(beforeSound, 0.2), 0.2);
  assert.equal(clampPreviewFrom(sound({ trimStart: 0.3, trimEnd: 0.3 }), 0.9), 0.3);
});

test('a paused limited preview keeps only the time it has left', () => {
  close(remainingPreviewSeconds(4, 1.5), 2.5);
  assert.equal(remainingPreviewSeconds(4, 9), 0, 'a finished limit has no time left');
  assert.equal(remainingPreviewSeconds(0, 1), 0);
  assert.equal(remainingPreviewSeconds(4, -2), 4, 'a negative elapsed time counts as the start');
});

test('loudness matching waits for a measurement only when one is missing', () => {
  assert.equal(needsLoudnessForNormalize(sound(), true), true);
  assert.equal(needsLoudnessForNormalize(sound(), false), false);
  assert.equal(needsLoudnessForNormalize(sound({ lufs: -14, peak: 0.5 }), true), false);
  assert.equal(needsLoudnessForNormalize(sound({ lufs: -14 }), true), true, 'a missing peak still needs measuring');
});
