// The drawing on the Deck page: every control in its real place, and a click on
// a tile that opens the menu of that same control.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const { DECK_LAYOUT, ENCODER_LABELS, SIDE_LABELS, buildDeckLayout, controlId, tileLabel, tilesOf } =
  await import('../dist/renderer/deck-layout.js');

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

test('the side keys are a column on the left and the encoders sit under the keys', () => {
  assert.deepEqual(
    tilesOf('side').map((tile) => [tile.row, tile.column]),
    [
      [0, -1],
      [1, -1],
      [2, -1],
    ],
  );
  assert.deepEqual(
    tilesOf('encoder').map((tile) => [tile.row, tile.column]),
    [
      [2, 0],
      [2, 1],
      [2, 2],
    ],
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

test('a tile is called the same as its list row', () => {
  assert.equal(controlId('key', 3), 'key-3');
  assert.equal(controlId('side', 1), 'side-1');
  assert.equal(controlId('encoder', 2), 'encoder-2');
  assert.equal(tileLabel('key', 4), 'Key 5');
  assert.equal(tileLabel('side', 1), SIDE_LABELS[1]);
  assert.equal(tileLabel('encoder', 0), ENCODER_LABELS[0]);
});

test('a tile is named the same as its list row', () => {
  assert.equal(tilesOf('key')[3].control, 'key-3');
  assert.equal(tilesOf('encoder')[2].control, 'encoder-2', 'and the encoders have theirs too');

  // The tile and the list row take the name from the same helper, so the two
  // can never drift apart.
  const source = readFileSync(new URL('../src/deck.ts', import.meta.url), 'utf8');
  assert.match(source, /pick\.dataset\.control = controlId\(kind, index\)/);
  assert.match(source, /node\.dataset\.control = tile\.control/);
});

test('the built page draws the deck and lights up what plays', () => {
  const deck = readFileSync(new URL('../dist/renderer/deck.js', import.meta.url), 'utf8');
  for (const part of ['deckMap', 'deckMapKeys', 'deckMapSide', 'deckMapEncoders', 'deckTilePlaying']) {
    assert.ok(deck.includes(part), `${part} is in the built page`);
  }
  assert.ok(deck.includes('deckMenu'), 'a click opens the menu of that key');
  assert.ok(deck.includes('contextmenu'), 'a right-click opens the same menu');
  assert.ok(deck.includes('The deck in front of you'), 'the drawing has its own heading');
});
