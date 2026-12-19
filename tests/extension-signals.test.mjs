// Step-5 sound.play signals from each playback source, payload and non-blocking audio.
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';
import { defaultSettings } from '../dist/renderer/shared/helpers.js';
import { buildSoundPlaySignal, effectiveSoundPlayVolume } from '../dist/renderer/shared/sound-signal.js';

const emitted = [];
let playCalls = [];
let previewCalls = [];
let enginePlayResult = true;
let enginePreviewResult = true;
let signalBehavior = 'resolve';

const dom = installAppDom({
  api: {
    emitExtensionSignal: (signal) => {
      emitted.push(signal);
      if (signalBehavior === 'throw') throw new Error('IPC is gone');
      if (signalBehavior === 'pending') return new Promise(() => {});
      return Promise.resolve({ ok: true, delivered: 1 });
    },
  },
});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const library = await import('../dist/renderer/renderer-library.js');
const editor = await import('../dist/renderer/renderer-editor.js');

core.engine.stopAll = async () => {};
core.engine.stop = () => {};
core.engine.stopPreview = () => {};
core.engine.updatePreview = () => true;
core.engine.isPreviewing = () => false;
renderer.bindEvents();

function sound(overrides = {}) {
  return {
    id: 'a',
    name: 'Boom',
    emoji: '🔊',
    color: '#7c5cff',
    file: 'a.wav',
    volume: 0.5,
    output: 'both',
    playback: 'overlap',
    toggle: false,
    scene: '',
    hotkey: '',
    trimStart: 0,
    trimEnd: 1,
    loop: false,
    favorite: false,
    tags: ['meme', 'loud'],
    createdAt: 1,
    order: 0,
    duration: 1,
    plays: 0,
    speed: 1,
    normalize: false,
    fadeIn: 0,
    fadeOut: 0,
    ...overrides,
  };
}

function seed(sounds, settings = {}) {
  core.state.lib = {
    version: 1,
    sounds,
    scenes: [],
    tags: [],
    settings: { ...defaultSettings(), ...settings },
  };
  core.state.scene = 'all';
  core.state.query = '';
  core.state.filters = [];
  core.state.selected = new Set();
  core.state.selecting = false;
  core.state.editing = null;
  core.state.missing = new Set();
  core.state.hotkeyFailures = [];
  core.searchInput.value = '';
  core.toastsEl.replaceChildren();
  dom.body.replaceChildren();
  core.engine.play = async (entry, target) => {
    playCalls.push([entry.id, target]);
    return enginePlayResult;
  };
  core.engine.preview = async (entry, options) => {
    previewCalls.push([entry.id, options]);
    return enginePreviewResult;
  };
  library.renderScenes();
  library.renderGrid();
}

beforeEach(() => {
  emitted.length = 0;
  playCalls = [];
  previewCalls = [];
  enginePlayResult = true;
  enginePreviewResult = true;
  signalBehavior = 'resolve';
});

async function waitFor(check, label = 'condition') {
  for (let index = 0; index < 200; index += 1) {
    if (await check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

function exactKeys(signal) {
  assert.deepEqual(Object.keys(signal), [
    'type',
    'soundId',
    'name',
    'tags',
    'volume',
    'source',
    'timestamp',
  ]);
}

test('the effective playback volume multiplies the sound, sounds and master volumes and clamps to 0..1', () => {
  assert.equal(effectiveSoundPlayVolume(0.5, 0.8, 0.5), 0.2);
  assert.equal(effectiveSoundPlayVolume(2, 1, 1), 1);
  assert.equal(effectiveSoundPlayVolume(1, 2, 3), 1);
  assert.equal(effectiveSoundPlayVolume(-1, 1, 1), 0);
  assert.equal(effectiveSoundPlayVolume(0.8, 1, 1), 0.8);
  const signal = buildSoundPlaySignal(
    { id: 'a', name: 'Boom', tags: ['meme'], volume: 0.8 },
    'deck',
    { soundsVolume: 1, masterVolume: 1 },
    1234,
  );
  assert.deepEqual(signal, {
    type: 'sound.play',
    soundId: 'a',
    name: 'Boom',
    tags: ['meme'],
    volume: 0.8,
    source: 'deck',
    timestamp: 1234,
  });
});

test('clicking a pad sends one exact sound.play signal with source ui and the effective volume', async () => {
  const entry = sound();
  seed([entry], { soundsVolume: 0.8, masterVolume: 0.5 });
  const before = Date.now();
  const hit = core.gridEl.querySelector('.pad[data-id="a"] .hit');
  assert.ok(hit, 'the pad hit button exists');
  hit.click();
  await waitFor(() => emitted.length === 1, 'the UI signal');
  const after = Date.now();
  const signal = emitted[0];
  exactKeys(signal);
  assert.equal(signal.type, 'sound.play');
  assert.equal(signal.soundId, 'a');
  assert.equal(signal.name, 'Boom');
  assert.deepEqual(signal.tags, ['meme', 'loud']);
  assert.notEqual(signal.tags, entry.tags, 'tags are sent as a copy');
  assert.ok(Math.abs(signal.volume - 0.2) < 1e-9);
  assert.equal(signal.source, 'ui');
  assert.equal(Number.isSafeInteger(signal.timestamp), true);
  assert.equal(signal.timestamp >= before && signal.timestamp <= after, true);
  assert.deepEqual(playCalls, [['a', 'both']]);
  assert.equal(entry.plays, 1);
});

test('a trigger from the main process (global hotkey) uses source hotkey', async () => {
  const entry = sound({ volume: 1 });
  seed([entry]);
  renderer.handleMainTrigger(entry.id);
  await waitFor(() => emitted.length === 1, 'the hotkey signal');
  exactKeys(emitted[0]);
  assert.equal(emitted[0].source, 'hotkey');
  assert.equal(emitted[0].soundId, 'a');
  assert.equal(emitted[0].volume, 1);
  assert.deepEqual(playCalls, [['a', 'both']]);
  renderer.handleMainTrigger('missing');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(emitted.length, 1, 'an unknown hotkey id sends no signal');
});

test('a deck press or held repeat uses source deck', async () => {
  const entry = sound();
  seed([entry], { soundsVolume: 0.5, masterVolume: 1 });
  library.startDeckCopy(entry);
  await waitFor(() => emitted.length === 1, 'the deck signal');
  exactKeys(emitted[0]);
  assert.equal(emitted[0].source, 'deck');
  assert.equal(emitted[0].soundId, 'a');
  assert.ok(Math.abs(emitted[0].volume - 0.25) < 1e-9);
  assert.deepEqual(playCalls, [['a', 'both']]);
});

test('the pad preview button uses source preview and only plays in the monitor', async () => {
  const entry = sound();
  seed([entry]);
  const pad = core.gridEl.querySelector('.pad[data-id="a"]');
  const tools = pad.querySelectorAll('.padTools .iconBtn');
  assert.equal(tools.length, 2);
  tools[1].click();
  await waitFor(() => emitted.length === 1, 'the local preview signal');
  exactKeys(emitted[0]);
  assert.equal(emitted[0].source, 'preview');
  assert.equal(emitted[0].soundId, 'a');
  assert.deepEqual(playCalls, [['a', 'monitor']]);
  assert.equal(entry.plays, 0, 'a preview is not counted as a play');
});

test('the editor preview uses source preview once per started preview', async () => {
  const entry = sound({ name: 'Editor Sound', volume: 0.75, tags: ['edit'] });
  seed([entry], { soundsVolume: 1, masterVolume: 1 });
  core.state.editing = entry.id;
  try {
    editor.startEditorPreview();
    await waitFor(() => emitted.length === 1, 'the editor preview signal');
    exactKeys(emitted[0]);
    assert.equal(emitted[0].soundId, 'a');
    assert.equal(emitted[0].name, 'Editor Sound');
    assert.deepEqual(emitted[0].tags, ['edit']);
    assert.equal(emitted[0].volume, 0.75);
    assert.equal(emitted[0].source, 'preview');
    assert.equal(previewCalls.length, 1);
    previewCalls.length = 0;
    emitted.length = 0;
    enginePreviewResult = false;
    enginePlayResult = true;
    editor.endEditorSession();
    editor.startEditorPreview();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(emitted.length, 0, 'a preview that did not start sends no signal');
  } finally {
    core.state.editing = null;
    editor.endEditorSession();
  }
});

test('a sound that did not start sends no signal', async () => {
  const entry = sound();
  seed([entry]);
  enginePlayResult = false;
  await library.trigger(entry, 'ui');
  library.startDeckCopy(entry);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(emitted.length, 0);
  assert.equal(playCalls.length, 2);
});

test('audio starts at once while a slow or broken signal IPC never blocks playback', async () => {
  const entry = sound();
  seed([entry]);
  signalBehavior = 'pending';
  await library.trigger(entry, 'ui');
  assert.deepEqual(playCalls, [['a', 'both']]);
  assert.equal(emitted.length, 1);
  assert.equal(entry.plays, 1, 'the play is counted without waiting for the IPC reply');

  signalBehavior = 'throw';
  await library.trigger(entry, 'ui');
  assert.deepEqual(playCalls, [['a', 'both'], ['a', 'both']]);
  assert.equal(emitted.length, 2, 'the signal was attempted');
  assert.equal(entry.plays, 2, 'a throwing IPC does not stop the sound');
  assert.equal(core.toastsEl.children.length, 0, 'no error toast for a failed signal');
});
