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

function tagsOnSounds(sounds) {
  const seen = new Set();
  const tags = [];
  for (const entry of sounds) {
    for (const raw of entry.tags ?? []) {
      const tag = raw.trim();
      const key = tag.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
    }
  }
  return tags;
}

function seed(sounds, settings = {}, globalTags = null) {
  tagsUi.closeTagDialog();
  core.libraryState.dismissPadMenu?.();
  core.libraryState.dismissPadMenu = null;
  filterUi.closeFilterMenu(false);
  // Like a real library: every tag on a sound is in the global list too.
  const allTags = tagsOnSounds([...sounds, ...(globalTags ?? []).map((tag) => ({ tags: [tag] }))]);
  core.state.lib = {
    version: 1,
    sounds,
    scenes: ['Taunts'],
    tags: allTags,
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
const tagToggle = (key) => tagRow(key)?.querySelector('.tagToggle');
const tagRowMain = (key) => tagRow(key)?.querySelector('.tagRowMain');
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
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt'], 'every library tag is listed, sorted like the filter menu');

  const loudRow = tagRow('loud');
  const loudToggle = loudRow.querySelector('.tagToggle');
  assert.equal(loudToggle.tagName, 'INPUT');
  assert.equal(loudToggle.getAttribute('type'), 'checkbox');
  assert.equal(loudToggle.checked, false);
  assert.equal(loudToggle.indeterminate, true, 'a mixed tag is indeterminate');
  assert.equal(loudToggle.getAttribute('aria-label'), 'Tag “Loud” is on 1 of 2 selected sounds');
  assert.equal(loudRow.querySelector('.tagRowCount').textContent, '1 of 2');
  const funnyToggle = tagToggle('funny');
  assert.equal(funnyToggle.checked, false, 'a tag on other sounds only is unchecked');
  assert.equal(funnyToggle.indeterminate, false);
  assert.equal(funnyToggle.getAttribute('aria-label'), 'Tag “Funny” is not on any of the 2 selected sounds');
  assert.equal(tagRow('funny').querySelector('.tagRowCount').textContent, '0 of 2');
  assert.equal(tagToggle('party').indeterminate, true, 'Party is only on Yay');
  assert.equal(tagToggle('taunt').indeterminate, true, 'Taunt is only on Air horn');

  addTagThroughDialog('  New Tag  ', 'enter');
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.equal(core.state.lib.tags.includes('New Tag'), true, 'a created tag joins the global tag list');
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt'], 'hidden selected sounds are not touched');
  assert.deepEqual(inLibrary(sounds, 'drum').tags, []);
  assert.equal(tagStatus().textContent, 'Added tag “New Tag” to 2 sounds.');
  assert.equal(tagError(), false);
  assert.equal(tagInput().value, '');
  assert.equal(document.activeElement, tagInput());
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'New Tag', 'Party', 'Taunt']);
  assert.equal(tagToggle('new tag').checked, true, 'the new tag appears checked right away');
  assert.equal(tagToggle('new tag').indeterminate, false);
  assert.equal(tagToggle('new tag').getAttribute('aria-label'), 'Tag “New Tag” is on all 2 selected sounds');
  assert.equal(tagRow('new tag').querySelector('.tagRowCount').textContent, 'all');

  addTagThroughDialog('new tag');
  assert.equal(tagStatus().textContent, 'Those sounds already have “New Tag”.');
  assert.equal(tagError(), true);
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag'], 'no duplicate tag');
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);

  addTagThroughDialog('   ');
  assert.equal(tagStatus().textContent, 'Type a tag name first.');
  assert.equal(tagError(), true);

  // Mixed toggle adds to all, then a second click removes it from all.
  tagToggle('loud').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag', 'Loud']);
  assert.equal(tagStatus().textContent, 'Added “Loud” to 1 sound.');
  assert.equal(tagToggle('loud').checked, true);
  assert.equal(tagToggle('loud').indeterminate, false);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('loud'), 'focus stays on the tag toggle');

  tagToggle('loud').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from 2 selected sounds.');
  assert.ok(tagRow('loud'), 'a tag that no sound uses stays in the library list');
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(tagToggle('loud').indeterminate, false);
  assert.equal(tagRow('loud').querySelector('.tagRowCount').textContent, '0 of 2');
  assert.equal(core.state.lib.tags.includes('Loud'), true, 'the global list keeps the unused tag');
  assert.equal(
    document.activeElement.closest('.tagRow'),
    tagRow('loud'),
    'focus stays on the row because the tag remains listed',
  );

  // Remove deletes the tag from the library list and from every sound, including
  // sounds outside the selection.
  tagRow('taunt').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['New Tag']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'New Tag']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny'], 'Remove also takes the tag off sounds that were not selected');
  assert.equal(core.state.lib.tags.includes('Taunt'), false, 'Remove deletes the tag from the global list');
  assert.equal(tagStatus().textContent, 'Removed tag “Taunt” from the library and 2 sounds.');
  assert.equal(tagRow('taunt'), undefined, 'the removed tag leaves the list');
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'New Tag', 'Party']);
  assert.equal(
    document.activeElement.closest('.tagRow'),
    tagRow('party'),
    'focus moves to the next row after Remove',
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
  assert.deepEqual(core.state.lib.tags, ['Loud', 'Funny', 'Party', 'Fresh']);
  assert.equal(tagStatus().textContent, 'Renamed tag to “Fresh”.');
  assert.equal(tagError(), false);
  assert.deepEqual(tagLabels(), ['Fresh', 'Funny', 'Loud', 'Party']);
  assert.equal(tagToggle('fresh').checked, true);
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
  assert.deepEqual(tagLabels(), ['Fresh', 'Funny', 'Loud', 'Party']);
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
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt'], 'all library tags show for one sound too');
  assert.equal(tagRow('loud').querySelector('.tagRowCount'), null, 'a single sound needs no count');
  assert.equal(tagToggle('loud').checked, true);
  assert.equal(tagToggle('loud').getAttribute('aria-label'), 'Tag “Loud” is on this sound');
  assert.equal(tagToggle('funny').checked, false);
  assert.equal(tagToggle('funny').getAttribute('aria-label'), 'Tag “Funny” is not on this sound');

  addTagThroughDialog('  Solo  ');
  assert.deepEqual(air.tags, ['Taunt', 'Loud', 'Solo']);
  assert.equal(tagStatus().textContent, 'Added tag “Solo”.');
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Solo', 'Taunt']);
  assert.equal(tagToggle('solo').checked, true);
  assert.equal(core.state.lib.tags.includes('Solo'), true);

  addTagThroughDialog('  taunt ');
  assert.equal(tagStatus().textContent, 'This sound already has “Taunt”.');
  assert.equal(tagError(), true);

  tagRow('loud').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(air.tags, ['Taunt', 'Solo']);
  assert.equal(tagStatus().textContent, 'Removed tag “Loud” from the library and 1 sound.');
  assert.equal(core.state.lib.tags.includes('Loud'), false, 'Remove deletes the tag from the global list');
  assert.equal(tagRow('loud'), undefined, 'Loud was removed from the library, so it leaves the list');
  assert.deepEqual(tagLabels(), ['Funny', 'Party', 'Solo', 'Taunt']);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('party'), 'focus moves to the next row');
  assert.equal(tagToggle('solo').checked, true);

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
  assert.equal(core.state.lib.tags.includes('One too many'), false, 'a refused new tag is not added to the library list');

  tagsUi.openTagEditor(['air']);
  assert.equal(tagToggle('extra 1').checked, true);
  tagToggle('extra 1').click();
  assert.equal(air.tags.length, 7);
  assert.ok(tagRow('extra 1'), 'unchecking keeps the tag in the list');
  assert.equal(tagToggle('extra 1').checked, false);
  assert.equal(core.state.lib.tags.includes('Extra 1'), true);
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
  assert.equal(tagToggle('b').checked, false);
  assert.equal(tagToggle('b').indeterminate, true);
  assert.equal(tagToggle('b').getAttribute('aria-label'), 'Tag “B” is on 1 of 3 selected sounds');
  tagToggle('b').click();
  assert.deepEqual(inLibrary(sounds, 'empty').tags, ['A', 'B']);
  assert.deepEqual(inLibrary(sounds, 'full').tags, ['A', 'C', 'D', 'E', 'F', 'G', 'H', 'I']);
  assert.deepEqual(inLibrary(sounds, 'has').tags, ['A', 'B']);
  assert.equal(tagStatus().textContent, 'Added “B” to 1 sound. 1 reached the limit of 8 tags.');
  assert.equal(tagError(), true);
  assert.equal(tagToggle('b').checked, false, 'the full sound still lacks B, so the box stays mixed');
  assert.equal(tagToggle('b').indeterminate, true);
  assert.equal(tagRow('b').querySelector('.tagRowCount').textContent, '2 of 3');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('b'));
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
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Show', 'Taunt']);
  assert.equal(tagToggle('show').checked, true);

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
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt']);
  assert.equal(tagToggle('funny').checked, true);
  assert.equal(tagToggle('taunt').checked, true, 'taunt matches Taunt without case');
  tagRow('funny').querySelector('button.tagRowBtn.danger').click();

  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['taunt']);
  assert.deepEqual(core.state.filters, [], 'the vanished tag filter is cleared');
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.equal(core.emptyEl.hidden, true);
  assert.deepEqual(tagLabels(), ['Loud', 'Party', 'Taunt']);
  assert.equal(tagRow('funny'), undefined);
  assert.equal(tagStatus().textContent, 'Removed tag “Funny” from the library and 1 sound.');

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
  assert.deepEqual(core.state.lib.tags, []);
  assert.equal(tagStatus().textContent, 'Removed tag “Only” from the library and 1 sound.');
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

test('the editor lists every library tag sorted like the filter menu and toggles with one click', () => {
  const sounds = sample();
  seed(sounds);
  core.filterBtn.click();
  const menuTags = [...filterMenu().querySelectorAll('.filterMenuSection .padMenuItem')].map(
    (item) => item.querySelector('.padMenuLabel').textContent,
  );
  filterUi.closeFilterMenu(false);

  tagsUi.openTagEditor(['yay']);
  assert.deepEqual(tagLabels(), menuTags, 'the editor and the filter menu show the same sorted tags');
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt']);
  for (const key of ['funny', 'loud', 'party', 'taunt']) {
    const toggle = tagToggle(key);
    assert.equal(toggle.tagName, 'INPUT');
    assert.equal(toggle.getAttribute('type'), 'checkbox');
    assert.equal(toggle.getAttribute('role'), null, 'a native checkbox needs no role');
    assert.equal(toggle.getAttribute('tabindex'), null, 'the checkbox is in the tab order');
    assert.equal(toggle.closest('label'), tagRowMain(key), 'the row text is the checkbox label');
  }
  assert.equal(tagToggle('party').checked, true);
  assert.equal(tagToggle('party').indeterminate, false);
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(tagToggle('loud').indeterminate, false);

  // Clicking the row (not the box) toggles exactly once and updates the pad at once.
  tagRowMain('loud').click();
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Loud']);
  assert.equal(tagStatus().textContent, 'Added “Loud” to this sound.');
  assert.equal(tagToggle('loud').checked, true);
  assert.equal(document.activeElement, tagToggle('loud'));
  assert.match(core.gridEl.querySelector('.pad[data-id="yay"]').getAttribute('title'), /tags: Party, Loud/);

  // Loud is still on Air horn, so unchecking it here keeps the row in the list.
  tagRowMain('loud').click();
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from this sound.');
  assert.ok(tagRow('loud'));
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(tagToggle('loud').indeterminate, false);
  assert.equal(document.activeElement, tagToggle('loud'));

  // Clicking the checkbox itself also toggles once.
  tagToggle('taunt').click();
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Taunt']);
  assert.equal(tagStatus().textContent, 'Added “Taunt” to this sound.');
  assert.equal(tagToggle('taunt').checked, true);
  assert.match(core.gridEl.querySelector('.pad[data-id="yay"]').getAttribute('title'), /tags: Party, Taunt/);
  tagToggle('taunt').click();
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party']);
  assert.ok(tagRow('taunt'), 'Taunt stays because Air horn and Bruh still use it');
  assert.equal(tagToggle('taunt').checked, false);
  assert.equal(tagStatus().textContent, 'Removed “Taunt” from this sound.');
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('multi-select checkboxes show all, none and mixed and update every selected sound', () => {
  const sounds = sample();
  seed(sounds);
  tagsUi.openTagEditor(['air', 'bruh']);
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt']);

  // Taunt is on both (Air horn has Taunt, Bruh has taunt).
  assert.equal(tagToggle('taunt').checked, true);
  assert.equal(tagToggle('taunt').indeterminate, false);
  assert.equal(tagToggle('taunt').getAttribute('aria-label'), 'Tag “Taunt” is on all 2 selected sounds');
  assert.equal(tagRow('taunt').querySelector('.tagRowCount').textContent, 'all');
  // Loud is only on Air horn, Funny only on Bruh.
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(tagToggle('loud').indeterminate, true);
  assert.equal(tagToggle('loud').getAttribute('aria-label'), 'Tag “Loud” is on 1 of 2 selected sounds');
  assert.equal(tagToggle('funny').indeterminate, true);
  // Party is on neither selected sound.
  assert.equal(tagToggle('party').checked, false);
  assert.equal(tagToggle('party').indeterminate, false);
  assert.equal(tagToggle('party').getAttribute('aria-label'), 'Tag “Party” is not on any of the 2 selected sounds');
  assert.equal(tagRow('party').querySelector('.tagRowCount').textContent, '0 of 2');

  // Row click on an unchecked tag adds it to both selected sounds, once.
  tagRowMain('party').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'Party']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt', 'Party']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party'], 'unselected sounds stay as they were');
  assert.equal(tagStatus().textContent, 'Added “Party” to 2 sounds.');
  assert.equal(tagToggle('party').checked, true);
  assert.equal(tagToggle('party').indeterminate, false);
  assert.equal(tagRow('party').querySelector('.tagRowCount').textContent, 'all');
  assert.equal(document.activeElement, tagToggle('party'));
  assert.match(core.gridEl.querySelector('.pad[data-id="air"]').getAttribute('title'), /tags: Taunt, Loud, Party/);
  assert.match(core.gridEl.querySelector('.pad[data-id="bruh"]').getAttribute('title'), /tags: Funny, taunt, Party/);

  // Remove takes Party off every sound, including Yay outside the selection.
  tagRow('party').querySelector('button.tagRowBtn.danger').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, [], 'unselected sounds lose the tag on Remove too');
  assert.equal(tagStatus().textContent, 'Removed tag “Party” from the library and 3 sounds.');
  assert.equal(tagRow('party'), undefined, 'Party was deleted from the library list');
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Taunt']);
  assert.equal(core.state.lib.tags.includes('Party'), false);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('taunt'), 'focus moves to the next row');

  // A mixed checkbox adds the tag to the missing sound; a second click removes it from both
  // sounds but keeps the tag in the global list.
  tagToggle('loud').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt', 'Loud']);
  assert.equal(tagStatus().textContent, 'Added “Loud” to 1 sound.');
  assert.equal(tagToggle('loud').checked, true);
  assert.equal(tagToggle('loud').indeterminate, false);
  tagToggle('loud').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['Funny', 'taunt']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from 2 selected sounds.');
  assert.ok(tagRow('loud'), 'no sound uses Loud now, but the tag stays in the library list');
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Taunt']);
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(tagToggle('loud').indeterminate, false);
  assert.equal(tagRow('loud').querySelector('.tagRowCount').textContent, '0 of 2');
  assert.equal(core.state.lib.tags.includes('Loud'), true);
  assert.equal(document.activeElement, tagToggle('loud'), 'focus stays on the row that remains');
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('unchecking a tag on its last sound keeps the tag and filter; Remove clears both', () => {
  const sounds = sample();
  seed(sounds);
  filterUi.setFilter('tag:loud');
  assert.deepEqual(padIds(), ['air']);
  tagsUi.openTagEditor(['air']);
  assert.equal(tagToggle('loud').checked, true);
  tagToggle('loud').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt']);
  assert.ok(tagRow('loud'), 'Loud stays in the library list with zero sounds');
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('loud'));
  assert.deepEqual(core.state.filters, ['tag:loud'], 'the tag still exists, so its filter stays');
  assert.equal(core.filterBtn.classList.contains('active'), true);
  assert.equal(core.clearFilterBtn.hidden, false);
  assert.deepEqual(padIds(), [], 'no sound has the tag now');
  assert.equal(core.filterCountEl.textContent, '0 of 4');
  assert.equal(core.emptyEl.hidden, false);
  assert.equal(core.emptyEl.querySelector('h2').textContent, 'No sounds with this filter');
  assert.ok(tagDialog(), 'the editor stays open');
  assert.equal(tagStatus().textContent, 'Removed “Loud” from this sound.');

  // Remove now deletes the unused tag from the library list and clears its filter.
  const removeBtn = tagRow('loud').querySelector('button.tagRowBtn.danger');
  assert.equal(removeBtn.hasAttribute('disabled'), false, 'Remove works on a tag with zero uses');
  assert.equal(removeBtn.title, 'Remove “Loud” from the library (not used by any sound)');
  removeBtn.click();
  assert.equal(tagStatus().textContent, 'Removed tag “Loud” from the library.');
  assert.equal(tagRow('loud'), undefined);
  assert.deepEqual(core.state.lib.tags, ['Taunt', 'Funny', 'Party']);
  assert.deepEqual(core.state.filters, [], 'the removed tag filter is cleared');
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.equal(core.emptyEl.hidden, true);
  assert.ok(tagDialog(), 'the editor stays open');
  dom.window.dispatch('keydown', { key: 'Escape' });
  core.filterBtn.click();
  assert.deepEqual(filterLabels(), ['Funny', 'Party', 'Taunt']);
  filterUi.closeFilterMenu(false);
});

test('typing an existing library tag checks it for the selected sounds and a new tag appears at once', () => {
  const sounds = sample();
  seed(sounds);
  tagsUi.openTagEditor(['air', 'yay']);
  assert.equal(tagToggle('funny').checked, false);
  addTagThroughDialog('  funny  ', 'enter');
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'Funny'], 'the library spelling is kept');
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Funny']);
  assert.equal(tagStatus().textContent, 'Added tag “Funny” to 2 sounds.');
  assert.equal(tagToggle('funny').checked, true);
  assert.equal(tagToggle('funny').indeterminate, false);
  assert.equal(tagLabels().filter((label) => label.toLowerCase() === 'funny').length, 1, 'no duplicate row');

  addTagThroughDialog('  Brand New  ');
  assert.deepEqual(tagLabels(), ['Brand New', 'Funny', 'Loud', 'Party', 'Taunt']);
  assert.equal(core.state.lib.tags.includes('Brand New'), true);
  assert.equal(tagToggle('brand new').checked, true);
  assert.equal(tagToggle('brand new').indeterminate, false);
  assert.equal(tagStatus().textContent, 'Added tag “Brand New” to 2 sounds.');
  assert.match(
    core.gridEl.querySelector('.pad[data-id="air"]').getAttribute('title'),
    /tags: Taunt, Loud, Funny, Brand New/,
  );
  dom.window.dispatch('keydown', { key: 'Escape' });
  core.filterBtn.click();
  assert.deepEqual(filterLabels(), ['Brand New', 'Funny', 'Loud', 'Party', 'Taunt']);
  filterUi.closeFilterMenu(false);
});

test('tag checkboxes are native keyboard controls and Escape closes the editor without stopping sounds', () => {
  const sounds = sample();
  seed(sounds);
  tagsUi.openTagEditor(['air']);
  const toggle = tagToggle('loud');
  toggle.focus();
  assert.equal(document.activeElement, toggle);
  // A native checkbox turns Space into a click; the click handler toggles the tag once.
  toggle.click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt']);
  assert.equal(tagStatus().textContent, 'Removed “Loud” from this sound.');
  assert.ok(tagRow('loud'), 'Loud was only on Air horn, but the tag stays in the library list');
  assert.equal(tagToggle('loud').checked, false);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('loud'), 'focus stays on the row');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(tagDialog(), null);
  assert.equal(stopAllCalls, 0, 'Escape closes the editor without stopping sounds');
});

test('Remove works for tags with no uses on the selection, counts mixed uses and deletes the tag everywhere', () => {
  const sounds = sample();
  seed(sounds, {}, ['Unused']);
  tagsUi.openTagEditor(['air', 'yay']);
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt', 'Unused']);

  // Unused is on no sound at all, so it can still be removed from the library.
  const unusedToggle = tagToggle('unused');
  assert.equal(unusedToggle.checked, false);
  assert.equal(unusedToggle.indeterminate, false);
  assert.equal(unusedToggle.getAttribute('aria-label'), 'Tag “Unused” is not on any of the 2 selected sounds');
  assert.equal(tagRow('unused').querySelector('.tagRowCount').textContent, '0 of 2');
  const unusedRemove = tagRow('unused').querySelector('button.tagRowBtn.danger');
  assert.equal(unusedRemove.hasAttribute('disabled'), false, 'Remove is never disabled for a listed tag');
  assert.equal(unusedRemove.title, 'Remove “Unused” from the library (not used by any sound)');
  assert.equal(unusedRemove.getAttribute('aria-label'), 'Remove tag “Unused” from the library (not used by any sound)');
  unusedRemove.click();
  assert.equal(tagStatus().textContent, 'Removed tag “Unused” from the library.');
  assert.equal(tagError(), false);
  assert.equal(tagRow('unused'), undefined);
  assert.deepEqual(core.state.lib.tags, ['Taunt', 'Loud', 'Funny', 'Party']);
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud'], 'removing an unused tag leaves sounds alone');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('taunt'), 'focus moves to the next row');

  // Funny is on neither selected sound (only on Bruh), so Remove takes it off Bruh.
  const funnyRemove = tagRow('funny').querySelector('button.tagRowBtn.danger');
  assert.equal(funnyRemove.hasAttribute('disabled'), false);
  assert.equal(funnyRemove.title, 'Remove “Funny” from the library (used by 1 sound)');
  assert.equal(funnyRemove.getAttribute('aria-label'), 'Remove tag “Funny” from the library (used by 1 sound)');
  funnyRemove.click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, ['taunt'], 'Remove also clears unselected sounds');
  assert.equal(tagStatus().textContent, 'Removed tag “Funny” from the library and 1 sound.');
  assert.equal(tagRow('funny'), undefined);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('loud'), 'focus moves to the next row');

  // Taunt is mixed on the selection (Air horn only) and also sits on Bruh: the
  // count in the status line is the library-wide total of 2 sounds.
  assert.equal(tagToggle('taunt').checked, false);
  assert.equal(tagToggle('taunt').indeterminate, true);
  assert.equal(tagToggle('taunt').getAttribute('aria-label'), 'Tag “Taunt” is on 1 of 2 selected sounds');
  const tauntRemove = tagRow('taunt').querySelector('button.tagRowBtn.danger');
  assert.equal(tauntRemove.title, 'Remove “Taunt” from the library (used by 2 sounds)');
  assert.equal(tauntRemove.getAttribute('aria-label'), 'Remove tag “Taunt” from the library (used by 2 sounds)');
  tauntRemove.click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Loud']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party']);
  assert.deepEqual(inLibrary(sounds, 'bruh').tags, [], 'the lowercase copy on Bruh goes too');
  assert.equal(tagStatus().textContent, 'Removed tag “Taunt” from the library and 2 sounds.');
  assert.equal(tagError(), false);
  assert.equal(tagRow('taunt'), undefined);
  assert.equal(core.state.lib.tags.includes('Taunt'), false);
  assert.deepEqual(tagLabels(), ['Loud', 'Party']);
  dom.window.dispatch('keydown', { key: 'Escape' });

  // Single sound: Remove also works for a tag this sound does not have.
  const singleSounds = sample();
  seed(singleSounds);
  tagsUi.openTagEditor(['air']);
  const singleRemove = tagRow('funny').querySelector('button.tagRowBtn.danger');
  assert.equal(singleRemove.hasAttribute('disabled'), false);
  assert.equal(singleRemove.title, 'Remove “Funny” from the library (used by 1 sound)');
  assert.equal(singleRemove.getAttribute('aria-label'), 'Remove tag “Funny” from the library (used by 1 sound)');
  singleRemove.click();
  assert.deepEqual(inLibrary(singleSounds, 'air').tags, ['Taunt', 'Loud']);
  assert.deepEqual(inLibrary(singleSounds, 'bruh').tags, ['taunt']);
  assert.equal(tagStatus().textContent, 'Removed tag “Funny” from the library and 1 sound.');
  assert.equal(tagRow('funny'), undefined);
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('a created tag joins the global list and stays after unchecking it on every sound', () => {
  const sounds = sample();
  seed(sounds, {}, []);
  tagsUi.openTagEditor(['air']);
  addTagThroughDialog('Fresh');
  assert.deepEqual(
    core.state.lib.tags,
    ['Taunt', 'Loud', 'Funny', 'Party', 'Fresh'],
    'creating a tag adds it to the global list',
  );
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'Fresh']);
  assert.equal(tagToggle('fresh').checked, true);

  tagToggle('fresh').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud']);
  assert.deepEqual(
    core.state.lib.tags,
    ['Taunt', 'Loud', 'Funny', 'Party', 'Fresh'],
    'the tag stays in the global list with zero uses',
  );
  assert.ok(tagRow('fresh'));
  assert.equal(tagToggle('fresh').checked, false);
  assert.equal(tagToggle('fresh').indeterminate, false);
  assert.equal(tagToggle('fresh').getAttribute('aria-label'), 'Tag “Fresh” is not on this sound');
  assert.equal(tagStatus().textContent, 'Removed “Fresh” from this sound.');
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('fresh'));
  dom.window.dispatch('keydown', { key: 'Escape' });

  // Opening the editor for another sound shows the unused tag as unchecked.
  tagsUi.openTagEditor(['yay']);
  assert.ok(tagRow('fresh'), 'the zero-use tag is listed for another sound too');
  assert.equal(tagToggle('fresh').checked, false);
  assert.equal(tagToggle('fresh').getAttribute('aria-label'), 'Tag “Fresh” is not on this sound');
  const removeBtn = tagRow('fresh').querySelector('button.tagRowBtn.danger');
  assert.equal(removeBtn.hasAttribute('disabled'), false);
  assert.equal(removeBtn.title, 'Remove “Fresh” from the library (not used by any sound)');
  dom.window.dispatch('keydown', { key: 'Escape' });

  core.filterBtn.click();
  assert.ok(filterLabels().includes('Fresh'), 'the filter menu lists the unused tag');
  filterUi.closeFilterMenu(false);
});

test('tags with zero uses appear for single and multiple sounds and can be checked back on', () => {
  const sounds = sample();
  seed(sounds, {}, ['Unused', 'Zed']);
  tagsUi.openTagEditor(['air', 'yay']);
  assert.deepEqual(tagLabels(), ['Funny', 'Loud', 'Party', 'Taunt', 'Unused', 'Zed']);
  assert.equal(tagToggle('unused').checked, false);
  assert.equal(tagToggle('unused').indeterminate, false);
  assert.equal(tagToggle('unused').getAttribute('aria-label'), 'Tag “Unused” is not on any of the 2 selected sounds');
  assert.equal(tagRow('unused').querySelector('.tagRowCount').textContent, '0 of 2');
  assert.equal(tagToggle('zed').getAttribute('aria-label'), 'Tag “Zed” is not on any of the 2 selected sounds');

  tagRowMain('zed').click();
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud', 'Zed']);
  assert.deepEqual(inLibrary(sounds, 'yay').tags, ['Party', 'Zed']);
  assert.equal(tagStatus().textContent, 'Added “Zed” to 2 sounds.');
  assert.equal(tagToggle('zed').checked, true);
  assert.equal(tagToggle('zed').indeterminate, false);
  assert.equal(tagRow('zed').querySelector('.tagRowCount').textContent, 'all');

  tagsUi.openTagEditor(['air']);
  assert.equal(tagToggle('unused').checked, false);
  assert.equal(tagToggle('unused').getAttribute('aria-label'), 'Tag “Unused” is not on this sound');
  assert.equal(tagRow('unused').querySelector('.tagRowCount'), null, 'a single sound needs no count');
  assert.equal(tagToggle('zed').checked, true);
  assert.equal(tagToggle('zed').getAttribute('aria-label'), 'Tag “Zed” is on this sound');
  dom.window.dispatch('keydown', { key: 'Escape' });
});

test('renaming and removing a zero-use tag updates the global list and the active filter', () => {
  const sounds = sample();
  seed(sounds, {}, ['Zed']);
  filterUi.setFilter('tag:zed');
  assert.deepEqual(padIds(), []);
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds: tag “Zed”');
  tagsUi.openTagEditor(['air']);
  assert.ok(tagRow('zed'));

  tagRow('zed').querySelector('button.tagRowBtn').click();
  const input = tagDialog().querySelector('.tagRenameInput');
  assert.equal(input.value, 'Zed');
  input.value = '  Alpha  ';
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(tagStatus().textContent, 'Renamed tag to “Alpha”.');
  assert.equal(tagError(), false);
  assert.deepEqual(core.state.lib.tags, ['Taunt', 'Loud', 'Funny', 'Party', 'Alpha']);
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt', 'Loud'], 'no sound had the tag, so sounds stay the same');
  assert.deepEqual(core.state.filters, ['tag:alpha'], 'the active filter follows the rename');
  assert.equal(core.filterBtn.getAttribute('aria-label'), 'Filter sounds: tag “Alpha”');
  assert.equal(core.filterBtn.classList.contains('active'), true);
  assert.deepEqual(padIds(), []);
  assert.deepEqual(tagLabels(), ['Alpha', 'Funny', 'Loud', 'Party', 'Taunt']);
  assert.equal(tagToggle('alpha').checked, false);
  assert.equal(document.activeElement.closest('.tagRow'), tagRow('alpha'));

  // Renaming onto an existing tag is refused even when no sound uses that tag.
  tagRow('alpha').querySelector('button.tagRowBtn').click();
  const clash = tagDialog().querySelector('.tagRenameInput');
  clash.value = 'party';
  clash.dispatch('keydown', { key: 'Enter' });
  assert.equal(tagStatus().textContent, 'A tag named “Party” already exists.');
  assert.equal(tagError(), true);
  assert.deepEqual(core.state.lib.tags, ['Taunt', 'Loud', 'Funny', 'Party', 'Alpha']);
  clash.dispatch('keydown', { key: 'Escape' });
  assert.ok(tagRow('alpha'), 'Escape cancels the rename and keeps the dialog open');

  // Removing the zero-use tag deletes it from the list and clears the filter.
  tagRow('alpha').querySelector('button.tagRowBtn.danger').click();
  assert.equal(tagStatus().textContent, 'Removed tag “Alpha” from the library.');
  assert.deepEqual(core.state.lib.tags, ['Taunt', 'Loud', 'Funny', 'Party']);
  assert.equal(core.state.lib.tags.includes('Alpha'), false);
  assert.deepEqual(core.state.filters, [], 'the removed tag filter disappears');
  assert.equal(core.filterBtn.classList.contains('active'), false);
  assert.equal(core.clearFilterBtn.hidden, true);
  assert.deepEqual(padIds(), ['air', 'bruh', 'yay', 'drum']);
  assert.equal(core.filterCountEl.textContent, '4 of 4');
  assert.equal(tagRow('alpha'), undefined);
  assert.ok(tagDialog(), 'the editor stays open');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(tagDialog(), null);
});

test('Remove on another row keeps focus in an open inline rename', () => {
  const sounds = sample();
  seed(sounds);
  tagsUi.openTagEditor(['air']);
  tagRow('party').querySelector('button.tagRowBtn').click();
  const input = tagDialog().querySelector('.tagRenameInput');
  assert.equal(document.activeElement, input, 'the rename input takes focus');
  tagRow('loud').querySelector('button.tagRowBtn.danger').click();
  assert.equal(tagStatus().textContent, 'Removed tag “Loud” from the library and 1 sound.');
  const stillOpen = tagDialog().querySelector('.tagRenameInput');
  assert.ok(stillOpen, 'the rename stays open');
  assert.equal(document.activeElement, stillOpen, 'focus stays in the open rename input');
  assert.deepEqual(inLibrary(sounds, 'air').tags, ['Taunt']);
  assert.equal(tagRow('loud'), undefined);
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.ok(tagDialog(), 'the first Escape cancels the rename');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(tagDialog(), null);
});

function selectionBarHidden() {
  return core.selectionBarEl.hidden;
}

function tagError() {
  return tagStatus().classList.contains('bad');
}
