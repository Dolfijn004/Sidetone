// Custom tags: normalization, library tag lists and tag filters (pure model).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  FILTER_OPTIONS,
  filterCountText,
  filterDescription,
  filterLabel,
  hasActiveFilters,
  libraryTagFilters,
  matchesFilters,
  pruneTagFilters,
  tagFilterKey,
  tagFilterName,
} from '../dist/renderer/filter.js';
import {
  cleanTagName,
  libraryTagList,
  libraryTags,
  MAX_TAGS_PER_SOUND,
  mergeTagLists,
  normalizeTagList,
  normalizeTags,
  sortedLibraryTags,
  soundHasTag,
  TAG_MAX_LENGTH,
  tagKey,
} from '../dist/renderer/shared/tags.js';

const require = createRequire(import.meta.url);
const mainTags = require('../dist/src/shared/tags.js');
const { packSoundFrom, profileSoundFrom } = require('../dist/electron/ipc-library-shared.js');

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
  tags: [],
  createdAt: 1,
  order: 0,
  duration: 1,
  plays: 0,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
};

test('tag names are trimmed, capped at the maximum length and compared without case', () => {
  assert.equal(cleanTagName('  Live  '), 'Live');
  assert.equal(cleanTagName('   '), '');
  assert.equal(cleanTagName(42), '');
  assert.equal(cleanTagName(null), '');
  assert.equal(TAG_MAX_LENGTH, 24);
  const long = cleanTagName(`  ${'a'.repeat(40)}  `);
  assert.equal(long.length, TAG_MAX_LENGTH);
  assert.equal(cleanTagName(`${'a'.repeat(23)}😀`), `${'a'.repeat(23)}😀`, 'an emoji at the limit stays whole');
  assert.equal(cleanTagName(`${'a'.repeat(24)}😀`), 'a'.repeat(24));
  assert.equal(tagKey('  Live  '), 'live');
  assert.equal(tagKey('LIVE'), 'live');
  assert.equal(tagKey(''), '');
});

test('normalizeTags trims, drops duplicates without case and keeps at most eight tags', () => {
  assert.deepEqual(normalizeTags(null), []);
  assert.deepEqual(normalizeTags('not a list'), []);
  assert.deepEqual(
    normalizeTags(['  Live ', 'live', 'FUNNY', ' funny ', '', 7, null, '  Game night  ']),
    ['Live', 'FUNNY', 'Game night'],
  );
  const many = Array.from({ length: MAX_TAGS_PER_SOUND + 4 }, (_, index) => `tag${index + 1}`);
  assert.equal(MAX_TAGS_PER_SOUND, 8);
  assert.deepEqual(normalizeTags(many), many.slice(0, MAX_TAGS_PER_SOUND));
  assert.deepEqual(normalizeTags([` ${'x'.repeat(30)} `]), ['x'.repeat(TAG_MAX_LENGTH)]);
});

test('soundHasTag and libraryTags compare without case, keep the first spelling and sort A-Z', () => {
  assert.equal(soundHasTag(undefined, 'Live'), false);
  assert.equal(soundHasTag([], 'Live'), false);
  assert.equal(soundHasTag(['Live'], 'live'), true);
  assert.equal(soundHasTag([' Live '], 'LIVE'), true);
  const tags = libraryTags([
    { tags: ['Zebra', 'alpha'] },
    { tags: ['ALPHA', 'beta', 'beta'] },
    { tags: undefined },
    { tags: ['  beta  '] },
  ]);
  assert.deepEqual(tags, ['alpha', 'beta', 'Zebra']);
});

test('normalizeTagList cleans without a count cap and the library list migrates old libraries', () => {
  assert.deepEqual(normalizeTagList(null), []);
  assert.deepEqual(normalizeTagList('not a list'), []);
  const many = Array.from({ length: 12 }, (_, index) => `T${index + 1}`);
  assert.deepEqual(normalizeTagList(['  Live ', 'live', 'FUNNY', '', 7, ...many]), [
    'Live',
    'FUNNY',
    ...many,
  ]);
  assert.deepEqual(mergeTagLists(['One', 'two'], ['TWO', ' three ']), ['One', 'two', 'three']);

  const sounds = [{ tags: ['Zebra', 'alpha'] }, { tags: ['ALPHA', ' beta '] }, {}];
  assert.deepEqual(libraryTagList(undefined, sounds), ['Zebra', 'alpha', 'beta'], 'old libraries collect tags from sounds');
  assert.deepEqual(libraryTagList(['Unused', 'alpha'], sounds), ['Unused', 'alpha', 'Zebra', 'beta']);
  assert.deepEqual(
    sortedLibraryTags(['Unused', 'alpha'], sounds),
    ['alpha', 'beta', 'Unused', 'Zebra'],
    'unused global tags are listed and sorted with the rest',
  );
  assert.deepEqual(sortedLibraryTags(undefined, sounds), ['alpha', 'beta', 'Zebra']);
});

test('the tag section lists library tags sorted and tag filters match case-insensitively', () => {
  const tagged = { ...base, tags: ['Taunt', 'Loud'] };
  const lower = { ...base, id: 'b', tags: ['taunt', 'funny'] };
  const plain = { ...base, id: 'c' };
  const sounds = [tagged, lower, plain];
  const tags = ['Unused', 'Taunt', 'Loud', 'funny'];
  const sorted = sortedLibraryTags(tags, sounds);

  assert.equal(tagFilterKey('  Taunt  '), 'tag:taunt');
  assert.equal(tagFilterName('tag:taunt'), 'taunt');
  assert.equal(tagFilterName('favorites'), '');
  assert.deepEqual(
    libraryTagFilters(sorted).map((entry) => [entry.key, entry.label]),
    [
      ['tag:funny', 'funny'],
      ['tag:loud', 'Loud'],
      ['tag:taunt', 'Taunt'],
      ['tag:unused', 'Unused'],
    ],
    'global tags with no sounds stay in the sorted tag section',
  );
  assert.deepEqual(
    FILTER_OPTIONS.map((option) => option.key),
    ['all', 'favorites', 'withHotkey', 'withoutHotkey', 'looping'],
  );
  assert.equal(matchesFilters(tagged, ['tag:taunt']), true);
  assert.equal(matchesFilters(lower, ['tag:taunt']), true);
  assert.equal(matchesFilters(plain, ['tag:taunt']), false);
  assert.equal(matchesFilters({ ...base, favorite: true, tags: ['Taunt'] }, ['favorites', 'tag:taunt']), true);
  assert.equal(matchesFilters({ ...base, favorite: true, tags: [] }, ['favorites', 'tag:taunt']), false);
  assert.equal(hasActiveFilters(['tag:taunt']), true);
  assert.equal(hasActiveFilters(['tag:']), false);
  assert.equal(matchesFilters(plain, ['tag:']), true, 'an empty tag filter is ignored');
  assert.equal(filterLabel('tag:taunt', sorted), 'Taunt');
  assert.equal(filterLabel('tag:MISSING', sorted), 'MISSING');
  assert.equal(filterDescription('tag:taunt', sorted), 'tag “Taunt”');
  assert.equal(filterDescription('favorites', sorted), 'Favorites');
  assert.equal(filterCountText(1, 2), '1 of 2');
});

test('tag filters stay while the tag is in the library list and drop when it is removed', () => {
  const tagged = { ...base, tags: ['Live'] };
  assert.deepEqual(pruneTagFilters(['favorites', 'tag:live'], sortedLibraryTags(['Live'], [tagged])), [
    'favorites',
    'tag:live',
  ]);
  assert.deepEqual(
    pruneTagFilters(['favorites', 'tag:live'], sortedLibraryTags(['Live'], [base])),
    ['favorites', 'tag:live'],
    'a tag with zero sounds stays selectable while it is in the global list',
  );
  assert.deepEqual(pruneTagFilters(['favorites', 'tag:live'], ['Other']), ['favorites']);
  assert.deepEqual(pruneTagFilters(['tag:live'], []), []);
  assert.deepEqual(pruneTagFilters(['looping', 'withHotkey'], []), ['looping', 'withHotkey']);
});

test('main and renderer copies of the tag helpers behave the same', () => {
  for (const sample of [['  Live ', 'live', 'FUNNY'], null, Array.from({ length: 10 }, (_, i) => `T${i}`)]) {
    assert.deepEqual(mainTags.normalizeTags(sample), normalizeTags(sample));
  }
  assert.equal(mainTags.cleanTagName('  Live  '), cleanTagName('  Live  '));
  assert.equal(mainTags.tagKey('Live'), tagKey('Live'));
  assert.deepEqual(mainTags.normalizeTagList([' One ', 'one', 'Two']), normalizeTagList([' One ', 'one', 'Two']));
  assert.deepEqual(mainTags.libraryTagList(undefined, [{ tags: ['B', 'A'] }]), libraryTagList(undefined, [{ tags: ['B', 'A'] }]));
});

test('packaged and profile sounds carry normalized tags', () => {
  const sound = { ...base, tags: ['  Live ', 'live', 'Funny'] };
  assert.deepEqual(packSoundFrom(sound).tags, ['Live', 'Funny']);
  assert.deepEqual(profileSoundFrom(sound).tags, ['Live', 'Funny']);
  assert.deepEqual(packSoundFrom({ ...base, tags: undefined }).tags, []);
});

test('the selection bar has a labelled Tags button for selected sounds', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const barAt = html.indexOf('id="selectionBar"');
  const favoriteAt = html.indexOf('id="btnFavoriteSelected"', barAt);
  const tagsAt = html.indexOf('id="btnTagSelected"', barAt);
  const collectionAt = html.indexOf('id="bulkCollection"', barAt);
  assert.ok(barAt >= 0 && favoriteAt > barAt && tagsAt > favoriteAt && collectionAt > tagsAt);
  const tag = html.slice(tagsAt, html.indexOf('>', tagsAt) + 1);
  assert.match(tag, /type="button"|class="btn ghost"/);
  assert.match(tag, /disabled/);
  assert.match(tag, /title="Add, remove or rename tags for the selected sounds"/);
});
