// The menu behind a key of the deck drawing: every action a key can have, the
// action the key does now, and where the menu fits next to the key.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  deckMenu,
  filterMenu,
  folderIdOf,
  folderRef,
  menuItems,
  menuPlacement,
  navJobOf,
  navRef,
  stepMenu,
} from '../dist/renderer/deck-menu.js';

const sounds = [
  { id: 'sound-1', name: 'Air horn', emoji: '📢' },
  { id: 'sound-2', name: 'Bruh', emoji: '😐' },
];

test('the find field keeps only the lines that match', () => {
  const found = filterMenu(menu(), 'air');
  assert.equal(found.length, 1, 'one group is left');
  assert.equal(found[0].id, 'sounds');
  assert.deepEqual(found[0].items.map((item) => item.label), ['Air horn']);
});

test('the find field ignores case and finds folders and navigation too', () => {
  assert.deepEqual(
    filterMenu(menu(), 'TAUNT')[0].items.map((item) => item.value),
    ['folder:folder-1'],
    'a folder name matches',
  );
  assert.deepEqual(
    filterMenu(menu(), 'page')[0].items.map((item) => item.label),
    ['Page back', 'Page on'],
    'a navigation job matches, and Back does not',
  );
});

test('the find field drops the empty groups and the explainers', () => {
  const plain = deckMenu({ value: '', sounds: [], folders: [], nav: false });
  assert.equal(filterMenu(plain, 'taunt').length, 0, 'a disabled line is not a choice');
  assert.equal(filterMenu(plain, '').length, 3, 'with no text every group stays');
  assert.equal(filterMenu(menu(), 'zzz').length, 0, 'no match leaves nothing');
  const all = menu();
  assert.deepEqual(filterMenu(all, '   '), all, 'spaces are not a search');
});
const folders = [{ id: 'folder-1', name: 'Taunts' }];

/** The menu of one key, with the easy parts filled in. */
const menu = (extra = {}) =>
  deckMenu({ value: '', sounds, folders, nav: true, ...extra });

test('a key value says what the key does', () => {
  assert.equal(navRef('next'), 'nav:next');
  assert.equal(navJobOf('nav:next'), 'next');
  assert.equal(navJobOf('nav:loud'), null);
  assert.equal(navJobOf('sound-1'), null);
  assert.equal(folderRef('folder-1'), 'folder:folder-1');
  assert.equal(folderIdOf('folder:folder-1'), 'folder-1');
  assert.equal(folderIdOf('sound-1'), '');
});

test('the menu lists every action a key can have, in four groups', () => {
  const groups = menu();
  assert.deepEqual(
    groups.map((group) => group.id),
    ['sounds', 'folders', 'nav', 'empty'],
  );
  assert.deepEqual(
    groups.map((group) => group.title),
    ['Sounds', 'Folders', 'Navigation', 'Empty'],
  );
  const flat = menuItems(groups).map((item) => item.value);
  assert.deepEqual(flat, [
    'sound-1',
    'sound-2',
    'folder:folder-1',
    'nav:prev',
    'nav:back',
    'nav:next',
    '',
  ]);
  assert.equal(groups[2].items[0].label, 'Page back');
  assert.equal(groups[2].items[1].label, 'Back');
  assert.equal(groups[2].items[2].label, 'Page on');
});

test('a key that holds a sound marks that sound, and nothing else', () => {
  const groups = menu({ value: 'sound-2' });
  const marked = menuItems(groups).filter((item) => item.on);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].value, 'sound-2');
  assert.equal(marked[0].auto, undefined);
});

test('a key that holds a folder marks that folder', () => {
  const marked = menuItems(menu({ value: 'folder:folder-1' })).filter((item) => item.on);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].value, 'folder:folder-1');
  assert.equal(marked[0].label, 'Taunts');
});

test('a key with a page action by hand marks that action', () => {
  const marked = menuItems(menu({ value: 'nav:next' })).filter((item) => item.on);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].value, 'nav:next');
  assert.equal(marked[0].label, 'Page on');
  assert.equal(marked[0].auto, undefined);
});

test('a key the bar gave a job marks that job as automatic, not as empty', () => {
  const groups = menu({ auto: 'next' });
  const marked = menuItems(groups).filter((item) => item.on);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].value, 'nav:next');
  assert.equal(marked[0].auto, true);
  const empty = groups.find((group) => group.id === 'empty').items[0];
  assert.equal(empty.on, false, 'an automatic job is not an empty key');
});

test('a free key marks Empty', () => {
  const groups = menu();
  const marked = menuItems(groups).filter((item) => item.on);
  assert.equal(marked.length, 1);
  assert.equal(marked[0].value, '');
  assert.equal(marked[0].label, 'Empty key');
  assert.equal(marked[0].auto, undefined);
});

test('with no sounds and no folders the groups explain why they are empty', () => {
  const groups = deckMenu({ value: '', sounds: [], folders: [], nav: true });
  const folderGroup = groups.find((group) => group.id === 'folders');
  assert.equal(folderGroup.items.length, 1);
  assert.equal(folderGroup.items[0].disabled, true);
  const flat = menuItems(groups).map((item) => item.value);
  assert.deepEqual(flat, ['nav:prev', 'nav:back', 'nav:next', ''], 'no empty choice is offered');
});

test('inside a folder there is no Navigation group', () => {
  const groups = deckMenu({ value: '', sounds, folders, nav: false });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['sounds', 'folders', 'empty'],
  );
});

test('the arrow keys walk the menu and wrap at both ends', () => {
  assert.equal(stepMenu(0, 3, 'ArrowDown'), 1);
  assert.equal(stepMenu(2, 3, 'ArrowDown'), 0, 'down from the last goes to the first');
  assert.equal(stepMenu(0, 3, 'ArrowUp'), 2, 'up from the first goes to the last');
  assert.equal(stepMenu(1, 3, 'Home'), 0);
  assert.equal(stepMenu(1, 3, 'End'), 2);
  assert.equal(stepMenu(1, 3, 'Enter'), 1, 'Enter does not move the mark');
  assert.equal(stepMenu(1, 3, 'a'), 1);
  assert.equal(stepMenu(-4, 3, 'ArrowDown'), 1, 'a mark outside the list is pulled in');
  assert.equal(stepMenu(0, 0, 'ArrowDown'), -1);
});

test('the menu opens to the right of the key', () => {
  const place = menuPlacement(
    { x: 100, y: 100, width: 64, height: 64 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.deepEqual(place, { x: 172, y: 100, side: 'right', below: true });
});

test('the menu flips to the left near the right edge of the window', () => {
  const place = menuPlacement(
    { x: 900, y: 100, width: 64, height: 64 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.equal(place.side, 'left');
  assert.equal(place.x, 900 - 220 - 8);
});

test('the menu flips above the key near the bottom of the window', () => {
  const place = menuPlacement(
    { x: 100, y: 740, width: 64, height: 60 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.equal(place.below, false, 'the menu opens above the key');
  assert.ok(place.y < 740, 'the whole menu sits above the key');
  assert.ok(place.y + 300 <= 800 - 8, 'and inside the window');
});

test('the menu never leaves the window, even when it is larger than the window', () => {
  const place = menuPlacement(
    { x: 0, y: 0, width: 10, height: 10 },
    { width: 220, height: 300 },
    { width: 200, height: 260 },
  );
  assert.ok(place.x >= 8, 'the left edge stays inside');
  assert.ok(place.y >= 8, 'the top edge stays inside');
});
