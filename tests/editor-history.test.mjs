// Undo/redo per editor session, plus reset and copy/paste sound settings.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyEditorFields,
  canRedo,
  canUndo,
  createHistory,
  editorFields,
  record,
  redo,
  redoLabel,
  undo,
  undoLabel,
} from '../dist/renderer/editor-history.js';
import {
  DEFAULT_SOUND_SETTINGS,
  applySoundSettings,
  isDefaultSoundSettings,
  soundSettings,
} from '../dist/renderer/editor-settings.js';

const baseSound = (overrides = {}) => ({
  id: 'a',
  name: 'Air horn',
  file: 'airhorn.mp3',
  emoji: '📣',
  color: '#8b74ff',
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
  createdAt: 1,
  order: 2,
  duration: 10,
  plays: 3,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  lufs: -14.2,
  peak: 0.5,
  artist: 'Singer',
  album: 'Record',
  cover: 'cover.jpg',
  ...overrides,
});

const fields = (overrides = {}) => editorFields(baseSound(overrides));

test('editor fields copy only what the editor edits', () => {
  const source = baseSound({ speed: undefined, fadeIn: undefined, fadeOut: undefined, playback: undefined, output: undefined });
  const copy = editorFields(source);
  assert.equal(copy.speed, 1);
  assert.equal(copy.fadeIn, 0);
  assert.equal(copy.fadeOut, 0);
  assert.equal(copy.playback, 'overlap');
  assert.equal(copy.output, 'both');

  const target = baseSound({ id: 'b', file: 'other.wav', plays: 99, favorite: true, lufs: -9.1, peak: 0.9 });
  applyEditorFields(target, fields({ name: 'Klaxon', emoji: '🚨', color: '#ff0000', scene: 'Intro', hotkey: 'Ctrl+1', volume: 0.4, speed: 1.5, trimStart: 0.1, trimEnd: 0.8, fadeIn: 250, fadeOut: 500, normalize: true, loop: true, toggle: true, playback: 'exclusive', output: 'monitor' }));
  assert.equal(target.name, 'Klaxon');
  assert.equal(target.hotkey, 'Ctrl+1');
  assert.equal(target.trimEnd, 0.8);
  assert.equal(target.playback, 'exclusive');
  assert.equal(target.id, 'b');
  assert.equal(target.file, 'other.wav');
  assert.equal(target.plays, 99);
  assert.equal(target.favorite, true);
  assert.equal(target.lufs, -9.1);
  assert.equal(target.peak, 0.9);
  assert.equal(target.duration, 10);
  assert.equal(target.createdAt, 1);
  assert.equal(target.artist, 'Singer');
  assert.equal(target.order, 2);
});

test('a change equal to the current snapshot is ignored', () => {
  const history = createHistory(fields());
  assert.equal(record(history, fields(), { key: 'volume', label: 'Volume', at: 1000 }), false);
  assert.equal(canUndo(history), false);
  assert.equal(undoLabel(history), null);
  assert.equal(undo(history), null);
});

test('same key within the coalesce window is one step', () => {
  const history = createHistory(fields());
  assert.equal(record(history, fields({ volume: 0.8 }), { key: 'volume', label: 'Volume', at: 1000 }), true);
  assert.equal(record(history, fields({ volume: 0.6 }), { key: 'volume', label: 'Volume', at: 1500 }), true);
  assert.equal(record(history, fields({ volume: 0.4 }), { key: 'volume', label: 'Volume', at: 2200 }), true);
  assert.equal(history.past.length, 1);
  const step = undo(history, fields({ volume: 0.4 }));
  assert.equal(step.fields.volume, 1);
  assert.equal(canUndo(history), false);
  assert.equal(redoLabel(history), 'Volume');
});

test('a new key or a pause starts a new step', () => {
  const history = createHistory(fields());
  record(history, fields({ volume: 0.8 }), { key: 'volume', label: 'Volume', at: 1000 });
  record(history, fields({ volume: 0.8, trimStart: 0.2 }), { key: 'trimStart', label: 'Trim start', at: 1100 });
  assert.equal(history.past.length, 2);
  record(history, fields({ volume: 0.8, trimStart: 0.2, volume: 0.7 }), { key: 'volume', label: 'Volume', at: 5000 });
  assert.equal(history.past.length, 3);
  assert.equal(undoLabel(history), 'Volume');

  const slow = createHistory(fields());
  record(slow, fields({ volume: 0.8 }), { key: 'volume', label: 'Volume', at: 1000 });
  record(slow, fields({ volume: 0.6 }), { key: 'volume', label: 'Volume', at: 2201 });
  assert.equal(slow.past.length, 2, '1201 ms apart is a new step');
});

test('undo and redo walk the steps in order and clear redo on a new change', () => {
  const history = createHistory(fields());
  record(history, fields({ volume: 0.8 }), { key: 'volume', label: 'Volume', at: 1000 });
  record(history, fields({ volume: 0.8, trimStart: 0.2 }), { key: 'trimStart', label: 'Trim start', at: 2000 });
  assert.equal(canUndo(history), true);
  assert.equal(canRedo(history), false);
  assert.equal(undoLabel(history), 'Trim start');

  const first = undo(history, fields({ volume: 0.8, trimStart: 0.2 }));
  assert.equal(first.fields.trimStart, 0);
  assert.equal(first.fields.volume, 0.8);
  assert.equal(undoLabel(history), 'Volume');
  assert.equal(redoLabel(history), 'Trim start');
  assert.equal(canRedo(history), true);

  const second = undo(history, first.fields);
  assert.equal(second.fields.volume, 1);
  assert.equal(canUndo(history), false);
  assert.equal(undo(history, second.fields), null);

  const forward = redo(history, second.fields);
  assert.equal(forward.fields.volume, 0.8);
  assert.equal(forward.fields.trimStart, 0);
  const forward2 = redo(history, forward.fields);
  assert.equal(forward2.fields.trimStart, 0.2);
  assert.equal(redo(history, forward2.fields), null);

  undo(history, forward2.fields);
  record(history, fields({ volume: 0.05 }), { key: 'volume', label: 'Volume', at: 9000 });
  assert.equal(canRedo(history), false);
  assert.equal(redoLabel(history), null);
  assert.equal(undoLabel(history), 'Volume');
  const cleared = undo(history, fields({ volume: 0.05 }));
  assert.equal(cleared.fields.volume, 0.8);
  assert.equal(cleared.fields.trimStart, 0, 'the undone trim change stays undone');
});

test('history keeps at most 50 undo steps', () => {
  const history = createHistory(fields());
  for (let i = 0; i < 55; i += 1) {
    record(history, fields({ volume: (i + 1) / 100 }), { key: `change-${i}`, label: `Step ${i}`, at: i * 2000 });
  }
  assert.equal(history.past.length, 50);
  let undone = 0;
  let current = fields({ volume: 0.55 });
  for (;;) {
    const step = undo(history, current);
    if (!step) break;
    undone += 1;
    current = step.fields;
  }
  assert.equal(undone, 50);
  assert.equal(canUndo(history), false);
  let redone = 0;
  for (;;) {
    const step = redo(history, current);
    if (!step) break;
    redone += 1;
    current = step.fields;
  }
  assert.equal(redone, 50);
  assert.equal(current.volume, 0.55);
});

test('undo puts displaced hotkeys back and redo clears them again', () => {
  const history = createHistory(fields());
  record(history, fields({ hotkey: 'Ctrl+1' }), {
    key: 'hotkey',
    label: 'Hotkey',
    at: 1000,
    displaced: [{ id: 'other', hotkey: 'Ctrl+1' }],
  });
  const step = undo(history, fields({ hotkey: 'Ctrl+1' }));
  assert.equal(step.fields.hotkey, '');
  assert.deepEqual(step.restore, [{ id: 'other', hotkey: 'Ctrl+1' }]);

  const forward = redo(history, step.fields);
  assert.equal(forward.fields.hotkey, 'Ctrl+1');
  assert.deepEqual(forward.clear, ['other']);
  assert.deepEqual(step.restore, [{ id: 'other', hotkey: 'Ctrl+1' }], 'the caller cannot change stored history');
});

test('coalesced hotkey steps keep every displaced hotkey from before the step', () => {
  const history = createHistory(fields());
  record(history, fields({ hotkey: 'Ctrl+1' }), {
    key: 'hotkey',
    label: 'Hotkey',
    at: 1000,
    displaced: [{ id: 'a', hotkey: 'Ctrl+1' }],
  });
  record(history, fields({ hotkey: 'Ctrl+2' }), {
    key: 'hotkey',
    label: 'Hotkey',
    at: 1400,
    displaced: [{ id: 'b', hotkey: 'Ctrl+2' }],
  });
  assert.equal(history.past.length, 1);
  const step = undo(history, fields({ hotkey: 'Ctrl+2' }));
  assert.deepEqual(
    step.restore.sort((x, y) => x.id.localeCompare(y.id)),
    [
      { id: 'a', hotkey: 'Ctrl+1' },
      { id: 'b', hotkey: 'Ctrl+2' },
    ],
  );
  assert.equal(redo(history, step.fields).clear.length, 2);
});

test('reset applies the defaults as one undo step and default detection works', () => {
  const sound = baseSound({ volume: 0.35, trimStart: 0.2, trimEnd: 0.8, fadeIn: 250, normalize: true, loop: true, output: 'monitor', playback: 'restart' });
  const history = createHistory(editorFields(sound));
  assert.equal(isDefaultSoundSettings(soundSettings(sound)), false);
  applySoundSettings(sound, DEFAULT_SOUND_SETTINGS);
  assert.equal(isDefaultSoundSettings(soundSettings(sound)), true);
  assert.equal(sound.name, 'Air horn');
  assert.equal(sound.hotkey, '');
  assert.equal(record(history, editorFields(sound), { key: 'reset', label: 'Reset sound settings', at: 100 }), true);
  assert.equal(undoLabel(history), 'Reset sound settings');
  const step = undo(history, editorFields(sound));
  assert.equal(step.fields.volume, 0.35);
  assert.equal(step.fields.speed, 1);
  assert.equal(step.fields.fadeIn, 250);
  assert.equal(step.fields.normalize, true);
  assert.equal(step.fields.output, 'monitor');
  assert.equal(step.fields.playback, 'restart');
});

test('copy and paste keep sound settings only and do not share a reference', () => {
  const source = baseSound({
    id: 'src',
    name: 'Source',
    emoji: '🎉',
    color: '#ff0000',
    scene: 'Intro',
    hotkey: 'Ctrl+9',
    volume: 0.35,
    speed: 1.25,
    trimStart: 0.1,
    trimEnd: 0.8,
    fadeIn: 250,
    fadeOut: 500,
    normalize: true,
    loop: true,
    toggle: true,
    playback: 'restart',
    output: 'monitor',
    duration: 99,
    lufs: -9.9,
    peak: 0.9,
    favorite: true,
    plays: 42,
    order: 7,
  });
  const copied = soundSettings(source);
  for (const key of ['id', 'name', 'file', 'emoji', 'color', 'scene', 'hotkey', 'favorite', 'plays', 'order', 'duration', 'lufs', 'peak', 'createdAt', 'artist', 'album', 'cover']) {
    assert.equal(key in copied, false, `${key} is not part of sound settings`);
  }
  assert.deepEqual(Object.keys(copied).sort(), [
    'fadeIn',
    'fadeOut',
    'loop',
    'normalize',
    'output',
    'playback',
    'speed',
    'toggle',
    'trimEnd',
    'trimStart',
    'volume',
  ]);
  assert.notEqual(copied, source);

  const target = baseSound({ id: 'dst', name: 'Target', emoji: '🎯', color: '#00ff00', scene: 'Outro', hotkey: 'Ctrl+8', duration: 12, lufs: -20, peak: 0.2, plays: 5, favorite: false, order: 9 });
  applySoundSettings(target, copied);
  assert.equal(target.volume, 0.35);
  assert.equal(target.speed, 1.25);
  assert.equal(target.trimStart, 0.1);
  assert.equal(target.trimEnd, 0.8);
  assert.equal(target.fadeIn, 250);
  assert.equal(target.fadeOut, 500);
  assert.equal(target.normalize, true);
  assert.equal(target.loop, true);
  assert.equal(target.toggle, true);
  assert.equal(target.playback, 'restart');
  assert.equal(target.output, 'monitor');
  assert.equal(target.id, 'dst');
  assert.equal(target.name, 'Target');
  assert.equal(target.emoji, '🎯');
  assert.equal(target.color, '#00ff00');
  assert.equal(target.scene, 'Outro');
  assert.equal(target.hotkey, 'Ctrl+8');
  assert.equal(target.duration, 12);
  assert.equal(target.lufs, -20);
  assert.equal(target.peak, 0.2);
  assert.equal(target.plays, 5);
  assert.equal(target.favorite, false);
  assert.equal(target.order, 9);

  copied.volume = 0.1;
  assert.equal(source.volume, 0.35, 'editing the copy does not change the source');
  assert.equal(target.volume, 0.35, 'pasting copied values, not the clipboard object');
  const again = soundSettings(source);
  again.trimEnd = 0.5;
  assert.equal(source.trimEnd, 0.8, 'each read returns its own object');
  assert.equal(soundSettings(source).trimEnd, 0.8);
});
