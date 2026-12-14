// The palette behind a key of the deck drawing: every action a key can have, the
// action the key does now, and where the palette fits next to the key.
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
const folders = [{ id: 'folder-1', name: 'Taunts' }];

/** The palette of one key, with the easy parts filled in. */
const menu = (extra = {}) => deckMenu({ value: '', sounds, folders, nav: true, ...extra });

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
  assert.equal(plain.length, 2, 'a free key on a deck without a bar has folders and sounds');
  assert.equal(filterMenu(plain, 'taunt').length, 0, 'a disabled line is not a choice');
  assert.equal(filterMenu(plain, '').length, 2, 'with no text every group stays');
  assert.equal(filterMenu(menu(), 'zzz').length, 0, 'no match leaves nothing');
  const all = menu();
  assert.deepEqual(filterMenu(all, '   '), all, 'spaces are not a search');
});

test('a key value says what the key does', () => {
  assert.equal(navRef('next'), 'nav:next');
  assert.equal(navJobOf('nav:next'), 'next');
  assert.equal(navJobOf('nav:loud'), null);
  assert.equal(navJobOf('sound-1'), null);
  assert.equal(folderRef('folder-1'), 'folder:folder-1');
  assert.equal(folderIdOf('folder:folder-1'), 'folder-1');
  assert.equal(folderIdOf('sound-1'), '');
});

test('a free key offers navigation, folders and sounds, in that order', () => {
  const groups = menu();
  assert.deepEqual(
    groups.map((group) => group.id),
    ['nav', 'folders', 'sounds'],
  );
  assert.deepEqual(
    groups.map((group) => group.title),
    ['Navigation', 'Folders', 'Sounds'],
  );
  assert.deepEqual(
    menuItems(groups).map((item) => item.value),
    ['nav:prev', 'nav:back', 'nav:next', 'folder:folder-1', 'sound-1', 'sound-2'],
  );
  assert.equal(groups[0].items[0].label, 'Page back');
  assert.equal(groups[0].items[1].label, 'Back');
  assert.equal(groups[0].items[2].label, 'Page on');
  assert.equal(groups[0].items[1].hint, 'to page 1', 'Back says where it goes');
});

test('a key that holds something opens on what it holds, then offers the rest', () => {
  const groups = menu({ value: 'sound-2' });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['on', 'nav', 'folders', 'sounds', 'clear'],
  );
  assert.equal(groups[0].title, 'On this key');
  assert.equal(groups[0].items.length, 1);
  assert.equal(groups[0].items[0].label, 'Bruh');
  assert.equal(groups[0].items[0].icon, '😐');
  assert.equal(groups[0].items[0].on, true);
  const clear = groups.at(-1);
  assert.equal(clear.items[0].label, 'Clear key');
  assert.equal(clear.items[0].value, '');
  assert.equal(clear.items[0].danger, true, 'clearing is drawn as a danger');
});

test('a key that holds a sound marks that sound, wherever it is listed', () => {
  const groups = menu({ value: 'sound-2' });
  const marked = menuItems(groups).filter((item) => item.on);
  assert.deepEqual(
    marked.map((item) => item.value),
    ['sound-2', 'sound-2'],
    'the line on the key and the line in the library',
  );
  assert.deepEqual(
    marked.map((item) => item.auto),
    [undefined, undefined],
    'nothing here came from the bar',
  );
  assert.equal(menuItems(groups)[0].value, 'sound-2', 'the key line is the first choice');
});

test('a key that holds a folder marks that folder, in both places', () => {
  const groups = menu({ value: 'folder:folder-1' });
  const on = groups.find((group) => group.id === 'on').items[0];
  assert.equal(on.label, 'Open Taunts', 'the line on the key says what a click would do');
  const marked = menuItems(groups).filter((item) => item.on);
  assert.deepEqual(marked.map((item) => item.value), ['folder:folder-1', 'folder:folder-1']);
});

test('a key with a page action by hand marks that action', () => {
  const groups = menu({ value: 'nav:next' });
  const on = groups.find((group) => group.id === 'on').items[0];
  assert.equal(on.label, 'Page on');
  assert.equal(on.auto, undefined, 'a hand-placed job is not the bar');
  const marked = menuItems(groups).filter((item) => item.on);
  assert.deepEqual(marked.map((item) => item.value), ['nav:next', 'nav:next']);
  assert.equal(groups.length, 5, 'the key still offers everything else');
});

test('a key the bar gave a job is fixed: it shows that job and nothing else', () => {
  const groups = menu({ auto: 'next' });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['nav'],
    'one group only',
  );
  const items = groups[0].items;
  assert.deepEqual(
    items.map((item) => [item.value, item.on, item.disabled, item.hint]),
    [
      ['nav:prev', false, true, 'fixed'],
      ['nav:back', false, true, 'fixed'],
      ['nav:next', true, undefined, 'from the bar'],
    ],
  );
  assert.equal(items[2].auto, true, 'the bar put it there');
  assert.deepEqual(menuItems(groups).map((item) => item.value), ['nav:next']);
});

test('a free key marks nothing, because it does nothing yet', () => {
  const groups = menu();
  assert.deepEqual(menuItems(groups).filter((item) => item.on), []);
  assert.equal(groups.some((group) => group.id === 'on'), false, 'there is no line on the key');
  assert.equal(groups.some((group) => group.id === 'clear'), false, 'and nothing to clear');
});

test('with no sounds and no folders the groups explain why they are empty', () => {
  const groups = deckMenu({ value: '', sounds: [], folders: [], nav: true });
  const folderGroup = groups.find((group) => group.id === 'folders');
  assert.equal(folderGroup.items.length, 1);
  assert.equal(folderGroup.items[0].disabled, true);
  const soundGroup = groups.find((group) => group.id === 'sounds');
  assert.equal(soundGroup.items[0].disabled, true);
  assert.deepEqual(
    menuItems(groups).map((item) => item.value),
    ['nav:prev', 'nav:back', 'nav:next'],
    'no empty choice is offered',
  );
});

test('inside a folder there is no Navigation group', () => {
  const groups = deckMenu({ value: '', sounds, folders, nav: false });
  assert.deepEqual(
    groups.map((group) => group.id),
    ['folders', 'sounds'],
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

test('the menu opens under the key, centred on it', () => {
  const place = menuPlacement(
    { x: 500, y: 100, width: 64, height: 64 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.deepEqual(place, { x: 422, y: 172, side: 'below' });
  assert.equal(place.x + 110, 532, 'the middle of the menu sits on the middle of the key');
});

test('the menu stays inside the window near the right edge', () => {
  const place = menuPlacement(
    { x: 940, y: 100, width: 64, height: 64 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.equal(place.x, 772, 'pushed back to the 8 px margin');
  assert.equal(place.side, 'below');
});

test('the menu flips above the key near the bottom of the window', () => {
  const place = menuPlacement(
    { x: 100, y: 740, width: 64, height: 60 },
    { width: 220, height: 300 },
    { width: 1000, height: 800 },
  );
  assert.equal(place.side, 'above', 'the menu opens above the key');
  assert.equal(place.y, 432, 'the whole menu sits above the key, 8 px clear of it');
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
  assert.equal(place.side, 'above', 'there is no room below either');
});
