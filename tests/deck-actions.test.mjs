import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_REPEAT_MS,
  DECK_STATE_VERSION,
  MAX_REPEAT_MS,
  MIN_REPEAT_MS,
  actionForInput,
  clampRepeatMs,
  controlSound,
  defaultDeckState,
  nextSlot,
  normalizeDeckState,
  setControlSound,
  slotSound,
} = require('../dist/electron/deck-actions.js');
const { createDeck, deckStatePath, readDeckState } = require('../dist/electron/deck.js');

function stateWith(slots, selected = 0) {
  return normalizeDeckState({ enabled: true, slots, selected });
}

test('a new deck starts with every control free and the deck switched off', () => {
  const state = defaultDeckState();
  assert.equal(state.enabled, false);
  assert.equal(state.version, DECK_STATE_VERSION);
  assert.equal(state.pages.length, 1, 'one empty page to start on');
  assert.equal(state.pages[0].name, 'Page 1');
  assert.equal(state.page, 0);
  assert.deepEqual(state.pages[0].keys, Array.from({ length: 36 }, () => ''), 'room for a 36-key deck');
  assert.deepEqual(state.side, ['', '', '']);
  assert.deepEqual(state.encoders, ['', '', '']);
  assert.equal(state.selected, 0);
  assert.equal(state.repeatMs, DECK_REPEAT_MS, 'a held key repeats every 150 ms by default');
});

test('a broken file still gives every key, three side keys and three encoders', () => {
  const state = normalizeDeckState({
    enabled: 'yes',
    slots: ['a', 7, null, 'b'],
    side: ['s1', 3],
    encoders: ['e1'],
    selected: 99,
  });
  assert.equal(state.enabled, false, 'only a real true switches the deck on');
  assert.deepEqual(
    state.pages[0].keys,
    ['a', '', '', 'b', ...Array.from({ length: 32 }, () => '')],
    'what an older file kept in slots becomes the keys of the first page',
  );
  assert.deepEqual(state.side, ['s1', '', '']);
  assert.deepEqual(state.encoders, ['e1', '', '']);
  assert.equal(state.selected, 35, 'clamped to the last slot');

  const short = normalizeDeckState({ slots: ['a', 'b'] });
  assert.equal(short.pages[0].keys.length, 36);
  assert.equal(short.side.length, 3);
  assert.equal(short.encoders.length, 3);
  assert.equal(normalizeDeckState(null).pages[0].keys.length, 36);
});

test('the repeat tempo from deck.json is kept between 80 and 1000 ms', () => {
  assert.equal(normalizeDeckState({ repeatMs: 200 }).repeatMs, 200);
  assert.equal(normalizeDeckState({ repeatMs: 10 }).repeatMs, MIN_REPEAT_MS);
  assert.equal(normalizeDeckState({ repeatMs: 4000 }).repeatMs, MAX_REPEAT_MS);
  assert.equal(normalizeDeckState({ repeatMs: 'fast' }).repeatMs, DECK_REPEAT_MS);
  assert.equal(normalizeDeckState({}).repeatMs, DECK_REPEAT_MS);
  assert.equal(clampRepeatMs(150), 150);
});

test('a screen key asks for a press and a release', () => {
  const state = stateWith(['sound-1', '', 'sound-3']);
  assert.deepEqual(actionForInput({ type: 'key', index: 0, down: true }, state), {
    type: 'press',
    control: 'key-0',
    soundId: 'sound-1',
  });
  assert.deepEqual(actionForInput({ type: 'key', index: 0, down: false }, state), {
    type: 'release',
    control: 'key-0',
  });
  assert.equal(actionForInput({ type: 'key', index: 1, down: true }, state), null, 'empty slot');
  assert.equal(actionForInput({ type: 'key', index: 1, down: false }, state), null, 'empty slot release');
});

test('the side keys are the navigation bar while they carry no sound', () => {
  const state = stateWith([], 3);
  assert.deepEqual(actionForInput({ type: 'key', index: 6, down: true }, state), { type: 'nav', job: 'prev' });
  assert.deepEqual(actionForInput({ type: 'key', index: 7, down: true }, state), { type: 'nav', job: 'back' });
  assert.deepEqual(actionForInput({ type: 'key', index: 8, down: true }, state), { type: 'nav', job: 'next' });
  assert.equal(actionForInput({ type: 'key', index: 7, down: false }, state), null);
});

test('a side key or an encoder press with a sound asks for a press and a release', () => {
  let state = normalizeDeckState({ enabled: true });
  state = setControlSound(state, 'side', 0, 'side-sound');
  assert.deepEqual(actionForInput({ type: 'key', index: 6, down: true }, state), {
    type: 'press',
    control: 'side-0',
    soundId: 'side-sound',
  });
  assert.deepEqual(actionForInput({ type: 'key', index: 6, down: false }, state), {
    type: 'release',
    control: 'side-0',
  });
  assert.deepEqual(
    actionForInput({ type: 'key', index: 8, down: true }, state),
    { type: 'nav', job: 'next' },
    'the other side keys keep their job',
  );

  state = setControlSound(state, 'encoder', 1, 'encoder-sound');
  assert.deepEqual(actionForInput({ type: 'encoderPress', index: 1, down: true }, state), {
    type: 'press',
    control: 'encoder-1',
    soundId: 'encoder-sound',
  });
  assert.deepEqual(actionForInput({ type: 'encoderPress', index: 1, down: false }, state), {
    type: 'release',
    control: 'encoder-1',
  });
  assert.deepEqual(actionForInput({ type: 'encoderPress', index: 0, down: true }, state), {
    type: 'mute',
    target: 'sounds',
  }, 'an empty encoder keeps its job');
  assert.equal(actionForInput({ type: 'encoderPress', index: 0, down: false }, state), null);
});

test('a control can be cleared again', () => {
  let state = normalizeDeckState({ enabled: true });
  state = setControlSound(state, 'key', 2, 'keep');
  state = setControlSound(state, 'key', 2, '');
  assert.equal(slotSound(state, 2), '');
  assert.equal(controlSound(state, 'key', 2), '');
  assert.equal(actionForInput({ type: 'key', index: 2, down: true }, state), null);
});

test('an unknown control or index changes nothing', () => {
  const state = defaultDeckState();
  assert.equal(setControlSound(state, 'key', 36, 'x'), state);
  assert.equal(setControlSound(state, 'key', -1, 'x'), state);
  assert.equal(setControlSound(state, 'encoder', 3, 'x'), state);
  assert.equal(controlSound(state, 'side', 3), '');
  assert.equal(controlSound(state, 'other', 0), '');
});

test('the first encoder is the sounds volume', () => {
  const state = stateWith([]);
  assert.deepEqual(actionForInput({ type: 'encoderTwist', index: 0, delta: 1 }, state), {
    type: 'volume',
    target: 'sounds',
    delta: 1,
  });
  assert.deepEqual(actionForInput({ type: 'encoderPress', index: 0, down: true }, state), {
    type: 'mute',
    target: 'sounds',
  });
});

test('the middle encoder points at a slot and plays it like that key', () => {
  const state = stateWith(['', 'sound-2'], 0);
  assert.deepEqual(actionForInput({ type: 'encoderTwist', index: 1, delta: 1 }, state), {
    type: 'select',
    slot: 1,
  });
  assert.deepEqual(
    actionForInput({ type: 'encoderPress', index: 1, down: true }, stateWith(['', 'sound-2'], 1)),
    { type: 'press', control: 'encoder-1', soundId: 'sound-2' },
    'its press does what that key does',
  );
  assert.deepEqual(
    actionForInput({ type: 'encoderPress', index: 1, down: false }, stateWith(['', 'sound-2'], 1)),
    { type: 'release', control: 'encoder-1' },
  );
  assert.equal(actionForInput({ type: 'encoderPress', index: 1, down: true }, state), null, 'empty slot');
});

test('the last encoder is the master volume', () => {
  const state = stateWith([]);
  assert.deepEqual(actionForInput({ type: 'encoderTwist', index: 2, delta: -1 }, state), {
    type: 'volume',
    target: 'master',
    delta: -1,
  });
  assert.deepEqual(actionForInput({ type: 'encoderPress', index: 2, down: true }, state), {
    type: 'mute',
    target: 'master',
  });
});

test('the pointed slot wraps around', () => {
  assert.equal(nextSlot(0, -1), 5);
  assert.equal(nextSlot(5, 1), 0);
  assert.equal(slotSound(stateWith(['a']), 9), '');
});

test('an empty slot is drawn as empty, not as a sound', () => {
  const state = normalizeDeckState({ slots: ['  keep-me  ', '', '', '', '', ''] });
  assert.equal(slotSound(state, 0), 'keep-me');
  assert.equal(slotSound(state, 1), '');
});

test('assignments for every control are written to deck.json and read back', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  const options = {
    userData: root,
    log: () => {},
    onState: () => {},
    onAction: () => {},
  };

  const first = createDeck(options);
  first.setControl('key', 0, 'sound-1');
  first.setControl('key', 3, 'sound-4');
  first.setControl('side', 1, 'stop-jingle');
  first.setControl('encoder', 2, 'volume-blip');
  first.selectSlot(2);
  first.shutdown();

  const file = deckStatePath(root);
  assert.equal(fs.existsSync(file), true, 'deck.json sits in the data folder');
  assert.equal(path.basename(file), 'deck.json');

  const second = createDeck(options);
  const snapshot = second.snapshot();
  assert.deepEqual(snapshot.slots, ['sound-1', '', '', 'sound-4', ...Array.from({ length: 32 }, () => '')]);
  assert.deepEqual(snapshot.side, ['', 'stop-jingle', '']);
  assert.deepEqual(snapshot.encoders, ['', '', 'volume-blip']);
  assert.equal(snapshot.selected, 2);
  assert.equal(snapshot.enabled, false);
  assert.equal(snapshot.repeatMs, DECK_REPEAT_MS);

  second.setControl('side', 1, '');
  assert.deepEqual(second.snapshot().side, ['', '', ''], 'a cleared assignment stays cleared');
  second.shutdown();

  fs.rmSync(root, { recursive: true, force: true });
});

test('a repeat tempo written by hand in deck.json is used', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  fs.writeFileSync(path.join(root, 'deck.json'), JSON.stringify({ repeatMs: 120 }), 'utf8');
  const deck = createDeck({
    userData: root,
    log: () => {},
    onState: () => {},
    onAction: () => {},
  });
  assert.equal(deck.snapshot().repeatMs, 120);
  deck.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});

test('a missing deck.json is not an error', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  const state = readDeckState(deckStatePath(root));
  assert.equal(state.enabled, false);
  assert.equal(state.pages[0].keys.length, 36);
  assert.equal(state.side.length, 3);
  fs.rmSync(root, { recursive: true, force: true });
});

test('images are only sent while the deck is connected', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-deck-'));
  const deck = createDeck({
    userData: root,
    log: () => {},
    onState: () => {},
    onAction: () => {},
  });
  assert.equal(deck.snapshot().status, 'off');
  assert.doesNotThrow(() => deck.pushImage(0, 'data:image/jpeg;base64,AAAA'));
  deck.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});
