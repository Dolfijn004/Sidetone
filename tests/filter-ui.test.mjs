// Filter behavior and UI logic on the Sounds page with a small fake DOM.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

let deleteRequests = [];
let exportRequests = [];
let stopAllCalls = 0;

const dom = installAppDom({
  api: {
    deleteSounds: async (ids) => {
      deleteRequests.push([...ids]);
      return { token: 'bulk-token', hotkeyFailures: [] };
    },
    undoDelete: async () => ({ restored: [], hotkeyFailures: [] }),
    exportLibrary: async (ids) => {
      exportRequests.push(ids ? [...ids] : null);
      return { path: 'C:\\out.sbpack', count: ids?.length ?? 0, missing: 0 };
    },
  },
});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const library = await import('../dist/renderer/renderer-library.js');
const selection = await import('../dist/renderer/renderer-selection.js');
const filterUi = await import('../dist/renderer/renderer-filter.js');

core.engine.stopAll = async () => {
  stopAllCalls += 1;
};
core.clearFilterBtn.setAttribute('aria-label', 'Clear filter');
core.clearFilterBtn.title = 'Clear filter';
renderer.bindEvents();

function sound(overrides = {}) {
  return {
    id: 'a',
    name: 'Sound',
    emoji: '🔊',
    color: '#7c5cff',
    file: 'a.wav',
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
    ...overrides,
  };
}

function sample() {
  return [
    sound({ id: 'air', name: 'Air horn', favorite: true, hotkey: 'Ctrl+1', loop: false, scene: 'Taunts', order: 0 }),
    sound({ id: 'bruh', name: 'Bruh', favorite: false, hotkey: '', loop: true, scene: '', order: 1 }),
    sound({ id: 'yay', name: 'Yay', favorite: true, hotkey: 'Alt+Y', loop: true, scene: 'Taunts', order: 2 }),
    sound({ id: 'drum', name: 'Drum', favorite: false, hotkey: '', loop: false, scene: '', order: 3 }),
  ];
}

function seed(sounds, settings = {}) {
  filterUi.closeFilterMenu(false);
  core.state.lib = {
    version: 1,
    sounds,
    scenes: ['Taunts'],
    tags: [],
    settings: { ...core.state.lib.settings, sortBy: 'default', ...settings },
  };
  core.state.scene = 'all';
  core.state.query = '';
  core.state.filters = [];
  core.state.selected = new Set();
  core.state.selecting = false;
  core.state.editing = null;
  core.state.missing = new Set();
  core.state.hotkeyFailures = [];
  core.libraryState.dragging = null;
  core.libraryState.draggingScene = null;
  core.searchInput.value = '';
  core.toastsEl.replaceChildren();
  dom.body.replaceChildren();
  deleteRequests = [];
  exportRequests = [];
  stopAllCalls = 0;
  library.renderScenes();
  library.renderGrid();
}

const padIds = () => core.gridEl.querySelectorAll('.pad').map((pad) => pad.getAttribute('data-id'));

function pick(menu, key) {
  const item = menu
    .querySelectorAll('.filterMenu .padMenuItem')
    .find((entry) => entry.getAttribute('data-filter') === key);
  assert.ok(item, `the menu has a ${key} option`);
  item.click();
}

test('the filter and clear controls start idle and show the visible count', () => {
  seed(sample());
  assert.equal(core.clearFilterBtn.hidden, true, 'the clear button is hidden without a filter');
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.filterBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds');
  assert.equal(core.filterBtn.title, 'Filter sounds');
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
});

test('the filter menu lists the options, checks All and closes with Escape', () => {
  seed(sample());
  core.filterBtn.click();
  const menu = dom.body.querySelector('.filterMenu');
  assert.ok(menu, 'clicking the filter button opens the menu');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.getAttribute('aria-label'), 'Filter sounds');
  assert.equal(core.filterBtn.getAttribute('aria-expanded'), 'true');

  const items = menu.querySelectorAll('.filterMenu .padMenuItem');
  assert.deepEqual(
    items.map((item) => item.querySelector('.padMenuLabel').textContent),
    ['All', 'Favorites', 'With hotkey', 'Without hotkey', 'Looping'],
  );
  assert.deepEqual(
    items.map((item) => item.getAttribute('role')),
    ['menuitemradio', 'menuitemradio', 'menuitemradio', 'menuitemradio', 'menuitemradio'],
  );
  assert.deepEqual(
    items.map((item) => item.getAttribute('aria-checked')),
    ['true', 'false', 'false', 'false', 'false'],
  );
  assert.equal(document.activeElement, items[0], 'the checked option gets focus');

  menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(document.activeElement, items[1], 'the arrow keys move through the options');
  menu.dispatch('keydown', { key: 'End' });
  assert.equal(document.activeElement, items[4]);
  menu.dispatch('keydown', { key: 'Home' });
  assert.equal(document.activeElement, items[0]);

  dom.window.dispatch('keydown', { key: 'Escape', target: items[0] });
  assert.equal(dom.body.querySelector('.filterMenu'), null, 'Escape closes the menu');
  assert.equal(core.filterBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(document.activeElement, core.filterBtn, 'focus returns to the filter button');
  assert.equal(stopAllCalls, 0, 'closing the menu does not stop the sounds');
});

test('the filter menu closes on a click outside or a second press on the filter button', () => {
  seed(sample());
  core.filterBtn.click();
  assert.ok(dom.body.querySelector('.filterMenu'));
  dom.document.dispatch('pointerdown', { target: core.searchInput });
  assert.equal(dom.body.querySelector('.filterMenu'), null, 'a click elsewhere closes the menu');
  assert.equal(core.filterBtn.getAttribute('aria-expanded'), 'false');

  core.filterBtn.click();
  assert.ok(dom.body.querySelector('.filterMenu'));
  core.filterBtn.click();
  assert.equal(dom.body.querySelector('.filterMenu'), null, 'a second press closes the menu');
  assert.equal(document.activeElement, core.filterBtn);
});

test('choosing Favorites narrows the list, lights the icon and updates the counter', () => {
  seed(sample());
  const before = JSON.stringify(core.state.lib);
  core.filterBtn.click();
  pick(dom.body.querySelector('.filterMenu'), 'favorites');

  assert.equal(dom.body.querySelector('.filterMenu'), null, 'the menu closes after a choice');
  assert.deepEqual(core.state.filters, ['favorites']);
  assert.equal(core.filterBtn.classList.contains('active'), true, 'the filter icon lights up');
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds: Favorites');
  assert.equal(core.filterBtn.title, 'Filter sounds: Favorites');
  assert.equal(core.filterBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(core.clearFilterBtn.hidden, false, 'the clear button appears next to the icon');
  assert.equal(core.filterCountEl.textContent, '2 of 4');
  assert.deepEqual(padIds(), ['air', 'yay']);
  assert.equal(document.activeElement, core.filterBtn);
  assert.equal(JSON.stringify(core.state.lib), before, 'filtering never changes the library');

  core.filterBtn.click();
  const menu = dom.body.querySelector('.filterMenu');
  const items = menu.querySelectorAll('.filterMenu .padMenuItem');
  assert.equal(
    items.find((item) => item.getAttribute('data-filter') === 'all').getAttribute('aria-checked'),
    'false',
  );
  assert.equal(
    items.find((item) => item.getAttribute('data-filter') === 'favorites').getAttribute('aria-checked'),
    'true',
  );
  pick(menu, 'all');
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
});

test('search and filter work together; the filter stays across collections; × clears only the filter', () => {
  seed(sample());
  filterUi.setFilter('favorites');
  core.searchInput.value = 'yay';
  core.searchInput.dispatch('input');
  assert.equal(core.state.query, 'yay');
  assert.deepEqual(padIds(), ['yay']);
  assert.equal(core.filterCountEl.textContent, '1 of 4');

  core.clearFilterBtn.click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.state.query, 'yay', 'the × leaves the search text alone');
  assert.equal(core.searchInput.value, 'yay');
  assert.deepEqual(padIds(), ['yay']);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.equal(document.activeElement, core.searchInput);

  core.searchInput.value = '';
  core.searchInput.dispatch('input');
  filterUi.setFilter('looping');
  assert.deepEqual(padIds(), ['bruh', 'yay']);
  library.selectScene('Taunts');
  assert.equal(core.state.scene, 'Taunts');
  assert.deepEqual(core.state.filters, ['looping'], 'the filter stays when the collection changes');
  assert.deepEqual(padIds(), ['yay']);
  assert.equal(core.filterCountEl.textContent, '1 of 2', 'the counter counts the current collection');
  library.selectScene('all');
  assert.deepEqual(core.state.filters, ['looping']);
  assert.deepEqual(padIds(), ['bruh', 'yay']);

  filterUi.resetFilter();
  assert.deepEqual(core.state.filters, []);
});

test('no results with a filter says so and offers a Clear filter button', () => {
  seed([sound({ id: 'bruh', name: 'Bruh', scene: 'Taunts' })]);
  filterUi.setFilter('favorites');
  assert.equal(core.emptyEl.hidden, false);
  assert.equal(core.emptyEl.querySelector('h2').textContent, 'No sounds with this filter');
  const buttons = core.emptyEl.querySelectorAll('button');
  assert.deepEqual(buttons.map((button) => button.textContent), ['Clear filter']);
  buttons[0].click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.emptyEl.hidden, true);
  assert.deepEqual(padIds(), ['bruh']);
  assert.equal(core.filterCountEl.textContent, '1 of 1');
  assert.equal(document.activeElement, core.searchInput);
});

test('no filter results with a search keeps the search text when clearing the filter', () => {
  seed(sample());
  core.searchInput.value = 'air';
  core.searchInput.dispatch('input');
  filterUi.setFilter('looping');
  assert.equal(core.emptyEl.hidden, false);
  assert.equal(core.emptyEl.querySelector('h2').textContent, 'No matches');
  const buttons = core.emptyEl.querySelectorAll('button');
  assert.deepEqual(
    buttons.map((button) => button.textContent),
    ['Clear filter', 'Clear search'],
  );
  buttons[0].click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.state.query, 'air');
  assert.equal(core.searchInput.value, 'air');
  assert.deepEqual(padIds(), ['air']);
  assert.equal(core.emptyEl.hidden, true);
});

test('a status change while filtering updates the list immediately', () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('favorites');
  assert.deepEqual(padIds(), ['air', 'yay']);

  core.state.selected = new Set(['air']);
  library.renderGrid();
  selection.favoriteSelected();
  assert.equal(sounds[0].favorite, false);
  assert.deepEqual(padIds(), ['yay'], 'an unfavorited sound leaves the Favorites view');
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.equal(core.state.selected.size, 0, 'the hidden selection is dropped');

  filterUi.setFilter('looping');
  assert.deepEqual(padIds(), ['bruh', 'yay']);
  sounds[3].loop = true;
  library.renderGrid();
  assert.deepEqual(padIds(), ['bruh', 'yay', 'drum']);
  assert.equal(core.filterCountEl.textContent, '3 of 4');

  filterUi.setFilter('withHotkey');
  assert.deepEqual(padIds(), ['air', 'yay']);
  sounds[0].hotkey = '';
  library.renderGrid();
  assert.deepEqual(padIds(), ['yay'], 'a cleared hotkey leaves the With hotkey view');
});

test('unfavoriting from the pad menu updates a filtered list', () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('favorites');
  assert.deepEqual(padIds(), ['air', 'yay']);
  const air = sounds.find((entry) => entry.id === 'air');
  library.openPadMenu(10, 10, air);
  const menu = document.body.querySelector('.padMenu');
  assert.ok(menu, 'the pad menu opens');
  const favoriteItem = menu
    .querySelectorAll('.padMenuItem')
    .find((item) => item.textContent.includes('Remove from favorites'));
  assert.ok(favoriteItem, 'the pad menu offers Remove from favorites');
  favoriteItem.click();
  assert.equal(air.favorite, false);
  assert.deepEqual(padIds(), ['yay'], 'the unfavorited sound leaves the Favorites view at once');
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.equal(document.body.querySelector('.padMenu'), null, 'the pad menu closed');
});

test('drag and reorder are off in a filtered list and return when the filter clears', () => {
  const sounds = sample();
  seed(sounds, { sortBy: 'manual' });
  assert.equal(core.gridEl.querySelectorAll('.pad')[0].getAttribute('draggable'), 'true');

  filterUi.setFilter('favorites');
  const pads = core.gridEl.querySelectorAll('.pad');
  assert.equal(pads.length, 2);
  for (const pad of pads) {
    assert.equal(pad.getAttribute('draggable'), null, 'filtered pads are not draggable');
    assert.doesNotMatch(pad.getAttribute('title'), /drag/);
  }
  pads[0].dispatch('dragstart', { dataTransfer: { effectAllowed: '', setData() {} } });
  assert.equal(core.libraryState.dragging, null, 'a drag cannot start on a filtered pad');

  const orders = () => core.state.lib.sounds.map((entry) => `${entry.id}:${entry.order}`).join(',');
  const before = orders();
  library.moveByOffset('air', 1);
  library.moveSound('air', 'yay', true);
  assert.equal(orders(), before, 'reordering does nothing while a filter is on');

  filterUi.clearFilter();
  assert.equal(core.gridEl.querySelectorAll('.pad')[0].getAttribute('draggable'), 'true');
  library.moveByOffset('air', 1);
  assert.notEqual(orders(), before);
  assert.deepEqual(
    [...core.state.lib.sounds].sort((a, b) => a.order - b.order).map((entry) => entry.id),
    ['bruh', 'air', 'yay', 'drum'],
  );
});

test('bulk actions only touch visible selected sounds', async () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('looping'); // visible: bruh, yay
  const hidden = sounds.find((entry) => entry.id === 'air');
  const visible = sounds.find((entry) => entry.id === 'bruh');
  const hiddenDrum = sounds.find((entry) => entry.id === 'drum');

  core.state.selected = new Set(['air', 'bruh', 'drum']);
  assert.deepEqual(selection.visibleSelectedIds(), ['bruh']);
  library.renderGrid();
  assert.deepEqual([...core.state.selected], ['bruh'], 'hidden pads leave the selection');

  core.state.selected = new Set(['air', 'bruh', 'drum']);
  selection.moveSelectedToCollection('New');
  assert.equal(visible.scene, 'New');
  assert.equal(hidden.scene, 'Taunts', 'the hidden air sound keeps its collection');
  assert.equal(hiddenDrum.scene, '', 'the hidden drum sound stays in Unsorted');

  core.state.selected = new Set(['air', 'drum']);
  selection.favoriteSelected();
  assert.equal(hidden.favorite, true, 'hidden selected sounds are left alone');
  assert.equal(hiddenDrum.favorite, false, 'hidden selected sounds are left alone');
  core.state.selected = new Set(['bruh', 'drum']);
  selection.favoriteSelected();
  assert.equal(visible.favorite, true);
  assert.equal(hiddenDrum.favorite, false);

  seed(sample());
  filterUi.setFilter('looping'); // visible: bruh, yay
  core.state.selecting = true;
  core.state.selected = new Set(['air', 'bruh']);
  await selection.deleteSelected();
  assert.deepEqual(deleteRequests, [['bruh']], 'only the visible selected sound is deleted');
  assert.deepEqual(core.state.lib.sounds.map((entry) => entry.id), ['air', 'yay', 'drum']);
  assert.equal(core.state.selecting, false);

  seed(sample());
  filterUi.setFilter('favorites'); // visible: air, yay
  core.state.selecting = true;
  core.state.selected = new Set(['air', 'bruh', 'yay']);
  core.exportSelectedBtn.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(exportRequests, [['air', 'yay']], 'only the visible selected sounds are exported');
});

test('hidden sounds still play through their library entry', async () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('favorites');
  const hidden = sounds.find((entry) => entry.id === 'bruh');
  assert.equal(padIds().includes('bruh'), false, 'bruh is hidden by the filter');

  let played = null;
  core.engine.play = async (entry) => {
    played = entry;
  };
  await library.trigger(hidden);
  assert.equal(played, hidden, 'a hidden sound still fires');
  assert.equal(hidden.plays, 1);
  assert.deepEqual(core.state.lib.sounds.map((entry) => entry.id), ['air', 'bruh', 'yay', 'drum']);
  assert.deepEqual(core.state.filters, ['favorites']);
});
