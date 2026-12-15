// The drawing on the Deck page: every control in its real place, and a click on
// a tile that opens the menu of that same control.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AJAZZ, SOUNDS, byClassOne, findAll, findOne, openDeck } from './fixtures/deck-dom.mjs';

const {
  DECK_LAYOUT,
  ENCODER_LABELS,
  SIDE_LABELS,
  buildDeckLayout,
  controlId,
  hasStrip,
  tileLabel,
  tilesOf,
} = await import('../dist/renderer/deck-layout.js');

test('the drawing carries every control exactly once', () => {
  assert.equal(DECK_LAYOUT.length, 12, 'six keys, three side keys and three encoders');
  const names = DECK_LAYOUT.map((tile) => tile.control);
  assert.equal(new Set(names).size, 12, 'no control is drawn twice');
  assert.deepEqual(tilesOf('key').map((tile) => tile.index), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(tilesOf('side').map((tile) => tile.index), [0, 1, 2]);
  assert.deepEqual(tilesOf('encoder').map((tile) => tile.index), [0, 1, 2]);
});

test('the six screen keys sit in two rows of three', () => {
  const keys = tilesOf('key');
  assert.deepEqual(
    keys.map((tile) => [tile.row, tile.column]),
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
      [1, 2],
    ],
  );
});

test('the side keys are a row under the keys and the encoders sit under that row', () => {
  assert.deepEqual(
    tilesOf('side').map((tile) => [tile.row, tile.column]),
    [
      [2, 0],
      [2, 1],
      [2, 2],
    ],
    'the plain side keys run under the grid, as they sit on the Ajazz',
  );
  assert.deepEqual(
    tilesOf('encoder').map((tile) => [tile.row, tile.column]),
    [
      [3, 0],
      [3, 1],
      [3, 2],
    ],
    'the dials take the row under the side keys',
  );
});

test('an MK.2 draws fifteen keys in three rows of five and nothing else', () => {
  const layout = buildDeckLayout({ displays: 15, cols: 5, rows: 3, side: 0, encoders: 0 });
  assert.equal(layout.length, 15, 'no side keys and no encoders');
  assert.deepEqual(
    tilesOf('key', layout).map((tile) => [tile.row, tile.column]),
    [
      [0, 0],
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [1, 0],
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [2, 0],
      [2, 1],
      [2, 2],
      [2, 3],
      [2, 4],
    ],
  );
  assert.equal(tilesOf('side', layout).length, 0);
  assert.equal(tilesOf('encoder', layout).length, 0);
  assert.equal(tileLabel('key', 14), 'Key 15');
});

test('a deck without side keys keeps its dials on the row under the keys', () => {
  // The Stream Deck + : four columns, two rows of keys and four dials.
  const plus = buildDeckLayout({ displays: 8, cols: 4, rows: 2, side: 0, encoders: 4 });
  assert.equal(plus.length, 12, 'eight keys and four dials');
  assert.deepEqual(
    tilesOf('encoder', plus).map((tile) => [tile.row, tile.column]),
    [
      [2, 0],
      [2, 1],
      [2, 2],
      [2, 3],
    ],
  );
});

test('only the deck with four dials has a touch strip', () => {
  assert.equal(hasStrip({ displays: 8, cols: 4, rows: 2, side: 0, encoders: 4 }), true, 'the Plus');
  assert.equal(hasStrip(DECK_LAYOUT), false, 'the Ajazz has three dials');
  assert.equal(hasStrip({ displays: 15, cols: 5, rows: 3, side: 0, encoders: 0 }), false, 'the MK.2');
  // A model can say so itself, and that wins.
  assert.equal(hasStrip({ displays: 8, cols: 4, rows: 2, side: 0, encoders: 4, strip: false }), false);
  assert.equal(hasStrip({ displays: 6, cols: 3, rows: 2, side: 3, encoders: 3, strip: true }), true);
});

test('a tile is called the same as its list row', () => {
  assert.equal(controlId('key', 3), 'key-3');
  assert.equal(controlId('side', 1), 'side-1');
  assert.equal(controlId('encoder', 2), 'encoder-2');
  assert.equal(tileLabel('key', 4), 'Key 5');
  assert.equal(tileLabel('side', 1), SIDE_LABELS[1]);
  assert.equal(tileLabel('encoder', 0), ENCODER_LABELS[0]);
});

test('a tile carries the name the deck state uses', async () => {
  const { root } = await openDeck({ board: AJAZZ, sounds: SOUNDS });
  const layout = buildDeckLayout(AJAZZ.model, AJAZZ.nav);
  const tiles = findAll(root, (node) => node.dataset?.control && node.classList?.contains('deckTile'));
  assert.deepEqual(
    tiles.map((node) => node.dataset.control).sort(),
    layout.map((tile) => tile.control).sort(),
    'every control of the state has one tile with the same name',
  );
  const encoder = tiles.find((node) => node.dataset.control === 'encoder-2');
  assert.equal(encoder.classList.contains('deckTile-encoder'), true);
});

test('the page draws the deck, opens the menu of a key and lights up what plays', async () => {
  const { root, document } = await openDeck({
    board: AJAZZ,
    sounds: SOUNDS,
    playing: (id) => id === 's1',
  });
  const map = byClassOne(root, 'deckMap');
  assert.ok(byClassOne(map, 'deckMapKeys'), 'the screen keys have their grid');
  assert.ok(byClassOne(map, 'deckMapSide'), 'the side keys have their row');
  assert.ok(byClassOne(map, 'deckMapEncoders'), 'the encoders have their row');
  assert.equal(map.getAttribute('aria-label'), 'The deck in front of you');
  const playing = findOne(root, (node) => node.dataset?.control === 'key-0');
  const quiet = findOne(root, (node) => node.dataset?.control === 'key-1');
  assert.equal(playing.classList.contains('deckTilePlaying'), true, 'the key that plays is lit');
  assert.equal(quiet.classList.contains('deckTilePlaying'), false, 'a quiet key is not');

  playing.dispatch('click');
  assert.ok(byClassOne(document.body, 'deckMenu'), 'a click opens the menu of that key');
});

test('the touch strip follows the dials of the model, not its name', async () => {
  const plus = {
    ...AJAZZ,
    model: {
      id: 'stream-deck-plus',
      name: 'Stream Deck +',
      keys: 8,
      displays: 8,
      side: 0,
      encoders: 4,
      cols: 4,
      rows: 2,
      image: { width: 120, rotation: 0, format: 'jpeg' },
    },
    pages: [{ name: 'Main', keys: Array.from({ length: 8 }, (_, index) => (index === 0 ? 's1' : '')) }],
    slots: ['s1', '', '', '', '', '', '', ''],
    nav: [],
    side: [],
    encoders: ['', '', '', ''],
  };
  const { root, panel } = await openDeck({ board: plus, sounds: SOUNDS });
  const strip = byClassOne(root, 'deckStrip');
  assert.equal(strip.hidden, false, 'the four-dial deck shows the strip');
  assert.equal(findAll(strip, (node) => node.classList?.contains('deckStripSeg')).length, 4);

  panel.applyState(AJAZZ);
  assert.equal(byClassOne(root, 'deckStrip').hidden, true, 'the Ajazz has no strip');
});
