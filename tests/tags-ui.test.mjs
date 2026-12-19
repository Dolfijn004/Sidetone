// Custom tag UI on the Sounds page: tag editor dialog, tag chips, tag filter
// menu entries and their interplay with search, collections and filters.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

let stopAllCalls = 0;

const dom = installAppDom({});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const library = await import('../dist/renderer/renderer-library.js');
const selection = await import('../dist/renderer/renderer-selection.js');
const filterUi = await import('../dist/renderer/renderer-filter.js');
const tagsUi = await import('../dist/renderer/renderer-tags.js');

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
    tags: [],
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
    sound({
      id: 'air',
      name: 'Air horn',
      favorite: true,
      hotkey: 'Ctrl+1',
      scene: 'Taunts',
      tags: ['Taunt', 'Loud'],
      order: 0,
    }),
    sound({
      id: 'bruh',
      name: 'Bruh',
      loop: true,
      tags: ['Funny', 'taunt'],
      order: 1,
    }),
    sound({
      id: 'yay',
      name: 'Yay',
      favorite: true,
      hotkey: 'Alt+Y',
      loop: true,
      scene: 'Taunts',
      tags: ['Party'],
      order: 2,
    }),
    sound({ id: 'drum', name: 'Drum', hotkey: '', order: 3 }),
  ];
}

function seed(sounds, settings = {}) {
  tagsUi.closeTagDialog();
  core.libraryState.dismissPadMenu?.();
  core.libraryState.dismissPadMenu = null;
  filterUi.closeFilterMenu(false);
  core.state.lib = {
    version: 1,
    sounds,
    scenes: ['Taunts'],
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
  stopAllCalls = 0;
  library.renderScenes();
  library.renderGrid();
}

const padIds = () => core.gridEl.querySelectorAll('.pad').map((pad) => pad.getAttribute('data-id'));
const inLibrary = (sounds, id) => sounds.find((entry) => entry.id === id);
const filterMenu = () => dom.body.querySelector('.filterMenu');
const tagDialog = () => dom.body.querySelector('.tagDialog');
const tagStatus = () => tagDialog()?.querySelector('.tagStatus');
const tagLabels = () =>
  [...(tagDialog()?.querySelectorAll('.tagRowName') ?? [])].map((node) => node.textContent);
const tagRow = (key) =>
  [...(tagDialog()?.querySelectorAll('.tagRow') ?? [])].find(
    (row) => row.getAttribute('data-tag-key') === key,
  );
const tagInput = () => tagDialog().querySelector('.tagInput');
const addButton = () => tagDialog().querySelector('.tagAddRow').querySelector('button');

function addTagThroughDialog(value, via = 'click') {
  const input = tagInput();
  input.value = value;
  if (via === 'enter') input.dispatch('keydown', { key: 'Enter' });
  else addButton().click();
}

function filterLabels() {
  return [...filterMenu().querySelectorAll('.filterMenuSection .padMenuItem')].map(
    (item) => item.querySelector('.padMenuLabel').textContent,
  );
}

function pickFilter(key) {
  const item = [...filterMenu().querySelectorAll('.filterMenu .padMenuItem')].find(
    (entry) => entry.getAttribute('data-filter') === key,
  );
  assert.ok(item, `the filter menu has ${key}`);
  item.click();
}

test('the filter menu shows a sorted Tags section with accessible radio items and keyboard support', () => {
  seed(sample());
  core.filterBtn.click();
  const menu = filterMenu();
  assert.ok(menu);
  const section = menu.querySelector('.filterMenuSection');
  assert.ok(section, 'the tag section is in the filter menu');
  assert.equal(section.getAttribute('role'), 'group');
  const heading = section.querySelector('.filterMenuHeading');
  assert.equal(heading.textContent, 'Tags');
  assert.equal(heading.id, 'filterTagsHeading');
  assert.equal(section.getAttribute('aria-labelledby'), 'filterTagsHeading');
  assert.deepEqual(filterLabels(), ['Funny', 'Loud', 'Party', 'Taunt']);

  const items = menu.querySelectorAll('.filterMenu .padMenuItem');
  assert.deepEqual(
    items.map((item) => item.querySelector('.padMenuLabel').textContent),
    ['All', 'Favorites', 'With hotkey', 'Without hotkey', 'Looping', 'Funny', 'Loud', 'Party', 'Taunt'],
  );
  for (const item of items) {
    assert.equal(item.getAttribute('role'), 'menuitemradio');
  }
  assert.equal(items[0].getAttribute('aria-checked'), 'true', 'All starts checked');
  for (const item of items.slice(1)) assert.equal(item.getAttribute('aria-checked'), 'false');
  assert.equal(document.activeElement, items[0]);

  menu.dispatch('keydown', { key: 'End' });
  assert.equal(document.activeElement, items[8], 'End jumps to the last tag');
  menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(document.activeElement, items[0], 'the arrow keys move across the Tag section');
  menu.dispatch('keydown', { key: 'End' });
  menu.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(document.activeElement, items[7]);
  menu.dispatch('keydown', { key: 'Home' });
  assert.equal(document.activeElement, items[0]);
  for (let step = 0; step < 5; step += 1) menu.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(document.activeElement, items[5], 'arrowing down from Looping reaches the first tag');

  dom.window.dispatch('keydown', { key: 'Escape', target: items[5] });
  assert.equal(filterMenu(), null);
  assert.equal(document.activeElement, core.filterBtn);
  assert.equal(stopAllCalls, 0);

  filterUi.setFilter('tag:taunt');
  core.filterBtn.click();
  const reopened = filterMenu().querySelectorAll('.filterMenu .padMenuItem');
  assert.equal(document.activeElement, reopened[8], 'the checked tag gets focus when the menu opens');
  assert.equal(reopened[8].getAttribute('aria-checked'), 'true');
  assert.equal(reopened[0].getAttribute('aria-checked'), 'false');
  dom.window.dispatch('keydown', { key: 'Escape', target: reopened[8] });
});

test('choosing a tag filters the list; search and × work together with it', () => {
  seed(sample());
  core.filterBtn.click();
  pickFilter('tag:taunt');
  assert.equal(filterMenu(), null);
  assert.deepEqual(core.state.filters, ['tag:taunt']);
  assert.deepEqual(padIds(), ['air', 'bruh']);
  assert.equal(core.filterBtn.classList.contains('active'), true);
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds: tag “Taunt”');
  assert.equal(core.filterBtn.title, 'Filter sounds: tag “Taunt”');
  assert.equal(core.clearFilterBtn.hidden, false);
  assert.equal(core.filterCountEl.textContent, '2 of 4');

  const airPad = core.gridEl.querySelector('.pad[data-id="air"]');
  assert.deepEqual(
    airPad.querySelectorAll('.padTag').map((tag) => tag.textContent),
    ['Taunt', 'Loud'],
  );
  assert.match(airPad.querySelector('.hit').getAttribute('aria-label'), /tags Taunt, Loud/);
  assert.match(airPad.getAttribute('title'), /tags: Taunt, Loud/);

  core.searchInput.value = 'air';
  core.searchInput.dispatch('input');
  assert.equal(core.state.query, 'air');
  assert.deepEqual(padIds(), ['air']);
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.deepEqual(core.state.filters, ['tag:taunt'], 'typing keeps the tag filter');

  core.clearFilterBtn.click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.state.query, 'air', '× clears only the filter');
  assert.equal(core.searchInput.value, 'air');
  assert.deepEqual(padIds(), ['air']);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds');
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.equal(document.activeElement, core.searchInput);

  core.filterBtn.click();
  const items = filterMenu().querySelectorAll('.filterMenu .padMenuItem');
  assert.equal(items.find((item) => item.getAttribute('data-filter') === 'all').getAttribute('aria-checked'), 'true');
  assert.equal(items.find((item) => item.getAttribute('data-filter') === 'tag:taunt').getAttribute('aria-checked'), 'false');
  filterUi.closeFilterMenu(false);

  filterUi.setFilter('tag:taunt');
  filterUi.resetFilter();
  assert.deepEqual(core.state.filters, []);
});

test('search finds tags, and a tag filter combines with search and collection switches', () => {
  seed(sample());
  core.searchInput.value = 'party';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['yay'], 'search checks tag names');
  assert.equal(core.filterCountEl.textContent, '1 of 4');

  core.searchInput.value = 'funny';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['bruh']);

  core.searchInput.value = 'taunt';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay'], 'tag names match; the Taunts collection name also contains taunt');

  filterUi.setFilter('tag:taunt');
  core.searchInput.value = 'air';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['air'], 'only sounds that match both the tag and the search stay');
  core.searchInput.value = 'funny';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['bruh'], 'the search still checks tag names next to the filter');
  assert.equal(core.filterCountEl.textContent, '1 of 4');

  core.searchInput.value = '';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['air', 'bruh']);
  library.selectScene('Taunts');
  assert.equal(core.state.scene, 'Taunts');
  assert.deepEqual(core.state.filters, ['tag:taunt'], 'the tag filter stays across collections');
  assert.deepEqual(padIds(), ['air']);
  assert.equal(core.filterCountEl.textContent, '1 of 2', 'the counter counts the current collection');
  library.selectScene('all');
  assert.deepEqual(padIds(), ['air', 'bruh']);

  filterUi.setFilter('tag:funny');
  library.selectScene('Taunts');
  assert.equal(core.emptyEl.hidden, false);
  assert.equal(core.emptyEl.querySelector('h2').textContent, 'No sounds with this filter');
  assert.equal(core.emptyEl.querySelector('p').textContent, 'Nothing in “Taunts” matches this filter.');
  const clear = core.emptyEl.querySelectorAll('button');
  assert.deepEqual(clear.map((button) => button.textContent), ['Clear filter']);
  clear[0].click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.emptyEl.hidden, true);
  assert.deepEqual(padIds(), ['air', 'yay']);
  assert.equal(core.filterCountEl.textContent, '2 of 2');
  assert.equal(document.activeElement, core.searchInput);
});

test('search with a tag filter and no result offers Clear filter and Clear search', () => {
  seed(sample());
  filterUi.setFilter('tag:party');
  core.searchInput.value = 'air';
  core.searchInput.dispatch('input');
  assert.equal(core.emptyEl.hidden, false);
  assert.equal(core.emptyEl.querySelector('h2').textContent, 'No matches');
  assert.match(core.emptyEl.querySelector('p').textContent, /with this filter/);
  const buttons = core.emptyEl.querySelectorAll('button');
  assert.deepEqual(buttons.map((button) => button.textContent), ['Clear filter', 'Clear search']);
  buttons[0].click();
  assert.deepEqual(core.state.filters, []);
  assert.equal(core.state.query, 'air');
  assert.deepEqual(padIds(), ['air']);
});

test('drag and reorder stay off with a tag filter and return when it clears', () => {
  const sounds = sample();
  seed(sounds, { sortBy: 'manual' });
  assert.equal(core.gridEl.querySelectorAll('.pad')[0].getAttribute('draggable'), 'true');
  filterUi.setFilter('tag:taunt');
  for (const pad of core.gridEl.querySelectorAll('.pad')) {
    assert.equal(pad.getAttribute('draggable'), null);
    assert.doesNotMatch(pad.getAttribute('title'), /drag/);
  }
  library.moveByOffset('air', 1);
  const order = sounds.map((entry) => entry.order).join(',');
  assert.equal(order, '0,1,2,3', 'reordering does nothing with a tag filter');
  filterUi.clearFilter();
  assert.equal(core.gridEl.querySelectorAll('.pad')[0].getAttribute('draggable'), 'true');
});

test('the Tags button opens the editor for visible selected sounds and adds tags with cleanup and limits', () => {
  const sounds = sample();
  seed(sounds);
  core.state.selecting = true;
  core.state.selected = new Set();
  selection.renderSelectionBar();
  assert.equal(selectionBarHidden(), false);
  assert.equal(core.tagSelectedBtn.disabled, true);

  filterUi.setFilter('favorites'); // visible: air, yay
  core.state.selected = new Set(['air', 'yay', 'bruh']);
  library.renderGrid();
  selection.renderSelectionBar();
  core.state.selected.add('bruh'); // a hidden sound that must not reach the editor
  assert.equal(core.tagSelectedBtn.disabled, false);
  core.tagSelectedBtn.click();

  const dialog = tagDialog();
  assert.ok(dialog);
  assert.equal(dialog.open, true);
  const labelledBy = dialog.getAttribute('aria-labelledby');
  assert.ok(labelledBy, 'the dialog points at its heading');
  assert.equal(dialog.querySelector(`#${labelledBy}`).textContent, 'Edit tags');
  const describedBy = dialog.getAttribute('aria-describedby');
  assert.ok(describedBy, 'the dialog points at its target hint');
  assert.equal(dialog.querySelector(`#${describedBy}`).textContent, 'For 2 selected sounds');
  assert.equal(dialog.querySelectorAll('.tagDialogHint')[0].textContent, 'For 2 selected sounds');
  assert.equal(tagInput().getAttribute('aria-label'), 'Add a tag');
  assert.equal(tagInput().getAttribute('maxlength'), '24');
  assert.equal(tagStatus().getAttribute('role'), 'status');
  assert.equal(tagStatus().getAttribute('aria-live'), 'polite');
  assert.equal(document.activeElement, tagInput());
  assert.deepEqual(tagLabels(), ['Loud', 'Party', 'Taunt']);

  const loudRow = tagRow('loud');
  assert.equal(loudRow.querySelector('.tagToggle').getAttribute('role'), 'checkbox');
  assert.equal(loudRow.querySelector('.tagToggle').getAttribute('aria-checked'), 'mixed');
  assert.equal(loudRow.querySelector('.tagToggle').getAttribute('aria-label'), 'Tag “Loud” is on 1 of 2 selected sounds');
  assert.equal(loudRow.querySelector('.tagRowCount').textContent, '1 of 2');

  addTagThroughDialog('  New Tag  ', 'enter');
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt'], 'hidden selected sounds are not touched');
  assert.deepEqual(inLibrary(sounds, 'drum').tags, []);
  assert.equal(tagStatus().textContent, 'Added tag “New Tag” to 2 sounds.');
  assert.equal(tagError(), false);
  assert.equal(tagInput().value, '');
  assert.equal(document.activeElement, tagInput());
  assert.deepEqual(tagLabels(), ['Loud', 'New Tag', 'Party', 'Taunt']);
  assert.equal(tagRow('new tag').querySelector('.tagToggle').getAttribute('aria-checked'), 'true');

  addTagThroughDialog('new tag');
  assert.equal(tagStatus().textContent, 'Those sounds already have “New Tag”.');
  assert.equal(tagError(), true);
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag'], 'no duplicate tag');
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);

  addTagThroughDialog('   ');
  assert.equal(tagStatus().textContent, 'Type a tag name first.');
  assert.equal(tagError(), true);

  // Mixed toggle adds to all, then a second click removes it from all.
  tagRow('loud').querySelector('.tagToggle').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag', 'Loud']);
  assert.equal(tagStatus().textContent, 'Added “Loud” to 1 sound.');
  assert.equal(tagRow('loud').querySelector('.tagToggle').getAttribute('aria-checked'), 'true');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('loud'), 'focus stays on the tag toggle');

  tagRow('loud').querySelector('.tagToggle').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from 2 selected sounds.');
  assert.equal(tagRow('loud'), undefined);
  assert.equal(document.activeElement, tagInput());

  // Remove only takes the tag off the targeted sounds; the tag stays on other sounds.
  tagRow('taunt').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt'], 'other sounds keep their tag');
  assert.equal(tagStatus().textContent, 'Removed “Taunt” from 2 selected sounds.');
  assert.equal(tagRow('taunt'), undefined);
  assert.equal(tagLabels().includes('Taunt'), false);
  assert.equal(
    document.activeElement.closest('.tagRow'),
    tagRow('party'),
    'focus moves to the next row after a removal',
  );

  // Rename changes the spelling everywhere in the library.
  tagRow('new tag').querySelector('button.tagRowBtn').click();
  const renameInput = tagDialog().querySelector('.tagRenameInput');
  assert.ok(renameInput, 'Rename opens an inline input');
  assert.equal(renameInput.value, 'New Tag');
  assert.equal(renameInput.getAttribute('aria-label'), 'New name for tag “New Tag”');
  assert.equal(document.activeElement, renameInput);
  renameInput.value = '  Fresh  ';
  renameInput.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Fresh']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Fresh']);
  assert.equal(tagStatus().textContent, 'Renamed tag to “Fresh”.');
  assert.equal(tagError(), false);
  assert.deepEqual(tagLabels(), ['Fresh', 'Party']);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('fresh'));

  // Renaming to an existing tag is refused instead of merging tags by accident.
  tagRow('fresh').querySelector('button.tagRowBtn').click();
  const clashInput = tagDialog().querySelector('.tagRenameInput');
  clashInput.value = 'party';
  clashInput.dispatch('keydown', { key: 'Enter' });
  assert.equal(tagStatus().textContent, 'A tag named “Party” already exists.');
  assert.equal(tagError(), true);
  assert.ok(tagDialog().querySelector('.tagRenameInput'), 'the rename input stays open after a refusal');
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Fresh']);

  // First Escape cancels the rename only, the second closes the dialog; neither stops sounds.
  dom.window.dispatch('keydown', { key: 'Escape', target: clashInput });
  assert.ok(tagDialog(), 'the dialog stays open when Escape cancels a rename');
  assert.equal(tagDialog().querySelector('.tagRenameInput'), null);
  assert.equal(tagStatus().textContent, '');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('fresh'));
  assert.equal(stopAllCalls, 0);
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(tagDialog(), null, 'Escape closes the tag dialog');
  assert.equal(stopAllCalls, 0, 'closing the tag dialog does not stop the sounds');

  // Done closes the dialog too, returns focus to its trigger and the pad chips show the saved tags.
  core.tagSelectedBtn.focus({ preventScroll: true });
  core.tagSelectedBtn.click();
  assert.ok(tagDialog());
  assert.deepEqual(tagLabels(), ['Fresh', 'Party']);
  tagDialog().querySelector('.confirmActions button').click();
  assert.equal(tagDialog(), null);
  assert.equal(document.activeElement, core.tagSelectedBtn, 'focus returns to the Tags button');
  assert.equal(
    core.gridEl.querySelector('.pad[data-id="yay"]').querySelectorAll('.padTag').length,
    2,
  );
});

test('a single sound can be tagged from its pad menu', () => {
  const sounds = sample();
  seed(sounds);
  const air = inLibrary(sounds, 'air');
  library.openPadMenu(10, 10, air);
  const menu = dom.body.querySelector('.padMenu');
  assert.ok(menu);
  const item = [...menu.querySelectorAll('.padMenuItem')].find((entry) =>
    entry.textContent.includes('Edit tags…'),
  );
  assert.ok(item, 'the pad menu offers Edit tags…');
  item.click();
  assert.equal(dom.body.querySelector('.padMenu'), null, 'the pad menu closes');
  assert.ok(tagDialog());
  assert.equal(tagDialog().querySelectorAll('.tagDialogHint')[0].textContent, 'For “Air horn”');
  assert.deepEqual(tagLabels(), ['Loud', 'Taunt']);
  assert.equal(tagRow('loud').querySelector('.tagRowCount'), null, 'a single sound needs no count');

  addTagThroughDialog('  Solo  ');
  assert.deepEqual(air.tags, ['Taunt', 'Loud', 'Solo']);
  assert.equal(tagStatus().textContent, 'Added tag “Solo”.');
  assert.deepEqual(tagLabels(), ['Loud', 'Solo', 'Taunt']);

  addTagThroughDialog('  taunt ');
  assert.equal(tagStatus().textContent, 'This sound already has “Taunt”.');
  assert.equal(tagError(), true);

  tagRow('loud').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(air.tags, ['Taunt', 'Solo']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from this sound.');
  assert.equal(tagDialog().querySelector('.tagRowName').textContent, 'Solo');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('solo'), 'focus moves to the next row');
  assert.equal(tagRow('solo').querySelector('.tagToggle').getAttribute('aria-checked'), 'true');

  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(tagDialog(), null);
  assert.equal(stopAllCalls, 0);
  assert.equal(
    document.activeElement,
    core.gridEl.querySelector('.pad[data-id="air"] .hit'),
    'focus returns to the pad even after the grid was redrawn',
  );
  const chips = [...core.gridEl.querySelector('.pad[data-id="air"]').querySelectorAll('.padTag')].map(
    (tag) => tag.textContent,
  );
  assert.deepEqual(chips, ['Taunt', 'Solo']);
});

test('tag limits: names are cut at 24 characters and a sound keeps at most 8 tags', () => {
  const sounds = sample();
  seed(sounds);
  tagsUi.openTagEditor(['air']);
  addTagThroughDialog(`  ${'x'.repeat(30)}  `);
  const air = inLibrary(sounds, 'air');
  assert.equal(air.tags.at(-1).length, 24);
  assert.equal(air.tags.at(-1), 'x'.repeat(24));

  for (let index = 1; index <= 5; index += 1) addTagThroughDialog(`Extra ${index}`);
  assert.equal(air.tags.length, 8);
  addTagThroughDialog('One too many');
  assert.equal(air.tags.length, 8);
  assert.equal(air.tags.includes('One too many'), false);
  assert.equal(tagStatus().textContent, 'Each sound can have up to 8 tags.');
  assert.equal(tagError(), true);
  assert.equal(tagRow('one-too-many') ?? tagRow('one too many'), undefined);

  tagsUi.openTagEditor(['air']);
  tagRow('extra 1').querySelector('.tagToggle').click();
  assert.equal(air.tags.length, 7);
  addTagThroughDialog('Now room');
  assert.equal(air.tags.length, 8);
  assert.equal(tagStatus().textContent, 'Added tag “Now room”.');
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('a bulk toggle reports sounds that reached the tag limit', () => {
  const full = sound({ id: 'full', name: 'Full', tags: ['A', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] });
  const sounds = [
    full,
    sound({ id: 'empty', name: 'Empty', tags: ['A'] }),
    sound({ id: 'has', name: 'Has', tags: ['A', 'B'] }),
  ];
  seed(sounds);
  tagsUi.openTagEditor(['full', 'empty', 'has']);
  const row = tagRow('b');
  assert.equal(row.querySelector('.tagToggle').getAttribute('aria-checked'), 'mixed');
  row.querySelector('.tagToggle').click();
  assert.deepEqual(inLibrary(sounds, 'empty').tags, ['A', 'B']);
  assert.deepEqual(inLibrary(sounds, 'full').tags, ['A', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);
  assert.deepEqual(inLibrary(sounds, 'has').tags, ['A', 'B']);
  assert.equal(tagStatus().textContent, 'Added “B” to 1 sound. 1 reached the limit of 8 tags.');
  assert.equal(tagError(), true);
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('renaming the active tag updates the filter key, label and list', () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('tag:party');
  assert.deepEqual(padIds(), ['yay']);
  tagsUi.openTagEditor(['yay']);
  tagRow('party').querySelector('button.tagRowBtn').click();
  const input = tagDialog().querySelector('.tagRenameInput');
  input.value = 'Show';
  input.dispatch('keydown', { key: 'Enter' });

  assert.deepEqual(core.state.filters, ['tag:show']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Show']);
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds: tag “Show”');
  assert.equal(core.filterBtn.classList.contains('active'), true);
  assert.equal(core.filterCountEl.textContent, '1 of 4');
  assert.deepEqual(padIds(), ['yay'], 'the filtered list stays in place after the rename');
  assert.equal(tagStatus().textContent, 'Renamed tag to “Show”.');
  assert.deepEqual(tagLabels(), ['Show']);

  tagDialog().querySelector('.confirmActions button').click();
  core.filterBtn.click();
  const menu = filterMenu();
  assert.deepEqual(filterLabels(), ['Funny', 'Loud', 'Show', 'Taunt']);
  const show = menu
    .querySelectorAll('.filterMenuSection .padMenuItem')
    .find((item) => item.getAttribute('data-filter') === 'tag:show');
  assert.equal(show.getAttribute('aria-checked'), 'true');
  assert.equal(
    menu.querySelectorAll('.filterMenu .padMenuItem').find((item) => item.getAttribute('data-filter') === 'tag:party'),
    undefined,
  );
  filterUi.closeFilterMenu(false);

  core.searchInput.value = 'show';
  core.searchInput.dispatch('input');
  assert.deepEqual(padIds(), ['yay'], 'search sees the new tag name right away');
});

test('removing the last tag clears its filter and takes the tag out of the filter menu at once', () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('tag:funny');
  assert.deepEqual(padIds(), ['bruh']);
  tagsUi.openTagEditor(['bruh']);
  assert.deepEqual(tagLabels(), ['Funny', 'taunt']);
  tagRow('funny').querySelector('button.tagRowBtn.danger').click();

  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['taunt']);
  assert.deepEqual(core.state.filters, [], 'the vanished tag filter is cleared');
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.equal(core.emptyEl.hidden, true);
  assert.deepEqual(tagLabels(), ['taunt']);
  assert.equal(tagStatus().textContent, 'Removed “Funny” from this sound.');

  tagDialog().querySelector('.confirmActions button').click();
  const bruhChips = [...core.gridEl.querySelector('.pad[data-id="bruh"]').querySelectorAll('.padTag')].map(
    (tag) => tag.textContent,
  );
  assert.deepEqual(bruhChips, ['taunt']);
  core.filterBtn.click();
  assert.deepEqual(filterLabels(), ['Loud', 'Party', 'Taunt']);
  filterUi.closeFilterMenu(false);
});

test('when the last sound loses its only tag, the Tags section leaves the menu', () => {
  const sounds = [sound({ id: 'solo', name: 'Solo', tags: ['Only'] })];
  seed(sounds);
  filterUi.setFilter('tag:only');
  assert.deepEqual(padIds(), ['solo']);
  tagsUi.openTagEditor(['solo']);
  tagRow('only').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(sounds[0].tags, []);
  assert.deepEqual(core.state.filters, []);
  assert.deepEqual(padIds(), ['solo']);
  assert.equal(core.filterCountEl.textContent, '1 of 1');
  assert.ok(tagDialog().querySelector('.tagEmpty'), 'the editor says there are no tags yet');

  tagDialog().querySelector('.confirmActions button').click();
  core.filterBtn.click();
  assert.equal(filterMenu().querySelector('.filterMenuSection'), null, 'the Tags section is gone');
  const items = filterMenu().querySelectorAll('.filterMenu .padMenuItem');
  assert.equal(items.length, 5, 'only the built-in filter options remain');
  assert.equal(items[0].getAttribute('aria-checked'), 'true');
  filterUi.closeFilterMenu(false);
});

test('unknown sound ids open nothing and Done closes the editor', () => {
  const sounds = sample();
  seed(sounds);
  core.state.selecting = true;
  core.state.selected = new Set(['air']);
  library.renderGrid();
  tagsUi.openTagEditor(['missing-id']);
  assert.equal(tagDialog(), null, 'an unknown id opens nothing');
  core.tagSelectedBtn.click();
  assert.ok(tagDialog());
  assert.equal(tagDialog().querySelectorAll('.tagDialogHint')[0].textContent, 'For “Air horn”');
  core.state.lib.sounds = core.state.lib.sounds.filter((entry) => entry.id !== 'air');
  library.renderGrid();
  tagDialog().querySelector('.confirmActions button').click();
  assert.equal(tagDialog(), null);
  tagsUi.openTagEditor(['air']);
  assert.equal(tagDialog(), null, 'a sound that no longer exists opens nothing');
});

function selectionBarHidden() {
  return core.selectionBarEl.hidden;
}

function tagError() {
  return tagStatus().classList.contains('bad');
}
