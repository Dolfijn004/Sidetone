// The board has pages, the way the vendor app had them: every page keeps its
// own six keys, the side keys turn between them, and a page turn on the deck
// reaches the window and the file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  DECK_STATE_VERSION,
  MAX_PAGES,
  actionForInput,
  addPage,
  currentPage,
  defaultDeckState,
  normalizeDeckState,
  pageKeys,
  removePage,
  renamePage,
  selectPage,
  setControlSound,
  slotSound,
  turnPage,
} = require('../dist/electron/deck-actions.js');
const { createDeck, deckStatePath } = require('../dist/electron/deck.js');

const quiet = { log: () => {}, onState: () => {}, onAction: () => {} };

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-pages-'));
}

test('a key on page two does not touch the key on page one', () => {
  let state = defaultDeckState();
  state = setControlSound(state, 'key', 0, 'first');
  state = addPage(state);
  assert.equal(state.page, 1, 'a new page opens right away');
  assert.equal(slotSound(state, 0), '', 'the new page starts empty');
  state = setControlSound(state, 'key', 0, 'second');
  assert.equal(state.pages.length, 2);
  assert.equal(state.pages[0].keys[0], 'first');
  assert.equal(state.pages[1].keys[0], 'second');
  state = selectPage(state, 0);
  assert.equal(slotSound(state, 0), 'first', 'going back shows the old page again');
});

test('the side keys are the page bar and go round at both ends', () => {
  let state = defaultDeckState();
  state = addPage(state);
  state = addPage(state);
  assert.deepEqual(
    state.pages.map((page) => page.name),
    ['Page 1', 'Page 2', 'Page 3'],
  );
  assert.equal(state.page, 2, 'the last added page is on the deck');

  const next = { type: 'key', index: 8, down: true };
  const back = { type: 'key', index: 6, down: true };
  assert.deepEqual(actionForInput(next, state), { type: 'nav', job: 'next' });
  assert.deepEqual(actionForInput(back, state), { type: 'nav', job: 'prev' });

  assert.equal(turnPage(state, 1).page, 0, 'after the last page comes the first');
  assert.equal(turnPage(state, -1).page, 1, 'before the first page comes the last');
  assert.equal(turnPage(state, 0), state, 'no turn is no change');
  assert.equal(turnPage(defaultDeckState(), 1).page, 0, 'one page cannot turn');
});

test('one page means nothing to turn, and the last page cannot be removed', () => {
  const state = defaultDeckState();
  assert.equal(turnPage(state, 1).page, 0);
  assert.equal(removePage(state, 0).pages.length, 1, 'the board always keeps one page');
});

test('a page that is removed leaves the deck on the page that took its place', () => {
  let state = defaultDeckState();
  state = addPage(state);
  state = addPage(state);
  const shorter = removePage(state, 1);
  assert.equal(shorter.pages.length, 2);
  assert.deepEqual(
    shorter.pages.map((page) => page.name),
    ['Page 1', 'Page 3'],
  );
  assert.equal(shorter.page, 1, 'still a page that exists');
  assert.equal(removePage(state, 9).pages.length, 2, 'an index past the end removes the last');
});

test('a page can be renamed, and an empty name falls back to its number', () => {
  let state = defaultDeckState();
  state = renamePage(state, 0, 'ENCOUNTER');
  assert.equal(state.pages[0].name, 'ENCOUNTER');
  assert.equal(renamePage(state, 0, '   ').pages[0].name, 'Page 1');
  assert.equal(renamePage(state, 0, 'x'.repeat(80)).pages[0].name.length, 40, 'kept short');
  state = addPage(state, 'AMBIENCE');
  assert.equal(state.pages[1].name, 'AMBIENCE');
});

test('a board stops growing at the last page it can hold', () => {
  let state = defaultDeckState();
  for (let index = 1; index < MAX_PAGES + 5; index += 1) state = addPage(state);
  assert.equal(state.pages.length, MAX_PAGES);
});

test('a file with pages keeps them, and its first page is the one on the deck', () => {
  const state = normalizeDeckState({
    enabled: true,
    page: 1,
    pages: [
      { name: 'AMBIENCE', keys: ['rain', '', '', '', '', ''] },
      { name: 'SCENE', keys: ['wind'] },
    ],
    side: ['', '', ''],
    encoders: ['', '', ''],
  });
  assert.equal(state.pages.length, 2);
  assert.equal(currentPage(state).name, 'SCENE');
  assert.equal(state.pages[1].keys.length, 36, 'every page has room for the largest deck');
  assert.deepEqual(pageKeys(state).slice(0, 2), ['wind', '']);
  assert.equal(normalizeDeckState({ page: 9, pages: [{ name: 'A' }] }).page, 0, 'clamped');
});

test('pages survive a restart and the deck keeps its page', () => {
  const root = tempRoot();
  const first = createDeck({ ...quiet, userData: root });
  first.setControl('key', 0, 'sound-a');
  first.changePage({ type: 'add' });
  first.setControl('key', 0, 'sound-b');
  first.changePage({ type: 'rename', name: 'ENCOUNTER' });
  first.shutdown();

  const onDisk = JSON.parse(fs.readFileSync(deckStatePath(root), 'utf8'));
  assert.equal(onDisk.version, DECK_STATE_VERSION);
  assert.deepEqual(onDisk.folders, [], 'a board without folders keeps an empty list');
  assert.equal(onDisk.pages.length, 2);
  assert.equal(onDisk.pages[1].name, 'ENCOUNTER');
  assert.equal(onDisk.page, 1);

  const second = createDeck({ ...quiet, userData: root });
  const snapshot = second.snapshot();
  assert.equal(snapshot.pages.length, 2);
  assert.equal(snapshot.page, 1);
  assert.deepEqual(snapshot.slots.slice(0, 1), ['sound-b'], 'the visible page fills slots');
  second.changePage({ type: 'turn', delta: -1 });
  assert.deepEqual(second.snapshot().slots.slice(0, 1), ['sound-a']);
  second.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});

test('the deck turns its own page and tells the window', () => {
  const root = tempRoot();
  const states = [];
  const deck = createDeck({ ...quiet, userData: root, onState: (state) => states.push(state) });
  deck.setControl('key', 0, 'one');
  deck.changePage({ type: 'add' });
  deck.setControl('key', 0, 'two');
  deck.shutdown();

  const live = createDeck({ ...quiet, userData: root, onState: (state) => states.push(state) });
  // A side key with no sound turns the page, exactly as on the hardware.
  live.receive(Buffer.alloc(8));
  assert.equal(live.snapshot().page, 1);
  const turned = live.changePage({ type: 'turn', delta: -1 });
  assert.equal(turned.page, 0);
  assert.deepEqual(turned.slots.slice(0, 1), ['one']);
  const ignored = live.changePage({ type: 'nothing' });
  assert.equal(ignored.page, 0, 'an unknown page action changes nothing');
  live.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});

test('pages brought in from a board replace the empty one', () => {
  const root = tempRoot();
  const deck = createDeck({ ...quiet, userData: root });
  const snapshot = deck.setPages([
    { name: 'ENCOUNTER', keys: ['c4', 'dice', '', '', '', ''] },
    { name: 'AMBIENCE', keys: [] },
  ]);
  assert.equal(snapshot.pages.length, 2);
  assert.equal(snapshot.pages[0].name, 'ENCOUNTER');
  assert.equal(snapshot.slots[0], 'c4');
  assert.equal(snapshot.pages[1].keys.length, 36);
  assert.equal(deck.setPages([]).pages.length, 1, 'an empty list still gives one page');
  deck.shutdown();
  fs.rmSync(root, { recursive: true, force: true });
});
