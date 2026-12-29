// The pure filter model: each option checks one sound field, and several
// active filters can be combined with AND later.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FILTER_OPTIONS,
  filterCountText,
  filterLabel,
  hasActiveFilters,
  matchesFilters,
} from '../dist/renderer/filter.js';

const base = {
  id: 's',
  name: 'Sound',
  file: 's.wav',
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
  createdAt: 1,
  order: 0,
  duration: 1,
  plays: 0,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
};

test('the filter menu lists All and the four single-property filters in order', () => {
  assert.deepEqual(
    FILTER_OPTIONS.map((option) => [option.key, option.label]),
    [
      ['all', 'All'],
      ['favorites', 'Favorites'],
      ['withHotkey', 'With hotkey'],
      ['withoutHotkey', 'Without hotkey'],
      ['looping', 'Looping'],
    ],
  );
  assert.equal(FILTER_OPTIONS[0].matches, null, 'All does not filter anything');
});

test('each filter matches the sounds it describes', () => {
  const favorite = { ...base, favorite: true };
  const hotkey = { ...base, hotkey: 'Ctrl+1' };
  const looping = { ...base, loop: true };
  const plain = { ...base };

  assert.deepEqual(matchesFilters(favorite, ['favorites']), true);
  assert.deepEqual(matchesFilters(plain, ['favorites']), false);
  assert.deepEqual(matchesFilters(hotkey, ['withHotkey']), true);
  assert.deepEqual(matchesFilters({ ...base, hotkey: '  ' }, ['withHotkey']), false);
  assert.deepEqual(matchesFilters(plain, ['withoutHotkey']), true);
  assert.deepEqual(matchesFilters(hotkey, ['withoutHotkey']), false);
  assert.deepEqual(matchesFilters(looping, ['looping']), true);
  assert.deepEqual(matchesFilters(plain, ['looping']), false);
});

test('no filters match everything and unknown filter names are ignored', () => {
  const sound = { ...base };
  assert.equal(matchesFilters(sound, []), true);
  assert.equal(matchesFilters(sound, ['unknown']), true);
  assert.equal(hasActiveFilters([]), false);
  assert.equal(hasActiveFilters(['unknown']), false);
  assert.equal(hasActiveFilters(['favorites']), true);
});

test('several filters combine with AND so adding a second filter needs no change here', () => {
  const favoriteLoop = { ...base, favorite: true, loop: true };
  const favoriteOnly = { ...base, favorite: true };
  const loopOnly = { ...base, loop: true };

  assert.equal(matchesFilters(favoriteLoop, ['favorites', 'looping']), true);
  assert.equal(matchesFilters(favoriteOnly, ['favorites', 'looping']), false);
  assert.equal(matchesFilters(loopOnly, ['favorites', 'looping']), false);
  assert.equal(matchesFilters({ ...base, favorite: true, hotkey: 'Ctrl+1' }, ['favorites', 'withHotkey']), true);
  assert.equal(matchesFilters({ ...base, loop: true, hotkey: '' }, ['looping', 'withHotkey']), false);
});

test('labels and the counter text read as plain words', () => {
  assert.equal(filterLabel('favorites'), 'Favorites');
  assert.equal(filterLabel('withHotkey'), 'With hotkey');
  assert.equal(filterLabel('withoutHotkey'), 'Without hotkey');
  assert.equal(filterLabel('looping'), 'Looping');
  assert.equal(filterCountText(8, 32), '8 of 32');
});

test('the search bar markup puts the clear button left of the filter button with labels', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const searchStart = html.indexOf('class="searchWrap"');
  const clearAt = html.indexOf('id="btnClearFilter"', searchStart);
  assert.match(html.slice(searchStart, clearAt), /class="searchInput"/, 'sounds search shares the searchInput class');
  const filterAt = html.indexOf('id="btnFilter"', searchStart);
  assert.ok(searchStart >= 0, 'the search bar is present');
  assert.ok(clearAt > searchStart, 'the clear button is in the search bar');
  assert.ok(filterAt > clearAt, 'the filter button sits right of the clear button');
  const clearTag = html.slice(clearAt, html.indexOf('>', clearAt) + 1);
  const filterTag = html.slice(filterAt, html.indexOf('>', filterAt) + 1);
  assert.match(clearTag, /aria-label="Clear filter"/);
  assert.match(clearTag, /title="Clear filter"/);
  assert.match(filterTag, /aria-label="Filter sounds"/);
  assert.match(filterTag, /title="Filter sounds"/);
  assert.match(filterTag, /aria-haspopup="menu"/);
  assert.match(filterTag, /aria-expanded="false"/);
  assert.match(clearTag, /\bhidden\b/, 'the clear button starts hidden');
});
