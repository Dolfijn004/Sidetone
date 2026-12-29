// Themes panel theme cards: custom themes, swatches, selection, keyboard and fallback.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, themeSummaryFor } = require('../dist/src/shared/themes.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const BUILTIN_IDS = THEMES.map((theme) => theme.id);
const CUSTOMS = [
  {
    id: 'user-sunset',
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    source: 'user',
    swatches: {
      '--bg': '#101418',
      '--surface': '#1b222a',
      '--accent': '#d97757',
      '--ok': '#4fd1a5',
      '--text': '#eef2f7',
    },
  },
  {
    id: 'user-ocean',
    name: 'Ocean Breeze',
    description: 'Cool light colours.',
    base: 'light',
    source: 'user',
    swatches: {
      '--bg': '#e8f4ff',
      '--surface': '#ffffff',
      '--accent': '#0077cc',
      '--ok': '#0f7045',
      '--text': '#142033',
    },
  },
];

let listResult = [...BUILTINS, ...CUSTOMS];
let activeId = 'dark';
let failNextSet = false;
const calls = { list: 0, set: [] };

function payloadFor(id) {
  const theme = listResult.find((entry) => entry.id === id) ?? listResult[0];
  return {
    id: theme.id,
    css: `:root {\n  --bg: ${theme.swatches['--bg']};\n  --surface: ${theme.swatches['--surface']};\n  --accent: ${theme.swatches['--accent']};\n  color-scheme: ${theme.base};\n}`,
  };
}

const dom = installAppDom({
  api: {
    platform: 'win32',
    listThemes: async () => {
      calls.list += 1;
      return listResult;
    },
    getActiveTheme: async () => payloadFor(activeId),
    setActiveTheme: async (id) => {
      calls.set.push(id);
      if (failNextSet) {
        failNextSet = false;
        throw new Error("Error invoking remote method 'themes:setActive': Error: disk full");
      }
      const found = listResult.find((theme) => theme.id === id);
      activeId = found ? id : 'dark';
      return payloadFor(activeId);
    },
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function reset({ themes = [...BUILTINS, ...CUSTOMS], active = 'dark', selected = 'dark' } = {}) {
  listResult = themes;
  activeId = active;
  failNextSet = false;
  calls.list = 0;
  calls.set.length = 0;
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: selected },
  };
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
}

async function waitFor(check, message = 'condition') {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function buttons() {
  return [...dom.get('themePanelChoices').querySelectorAll('.themeChoice')];
}

function card(id) {
  return dom.get('themePanelChoices').querySelector(`.themeChoice[data-theme-id="${id}"]`);
}

function group(id) {
  return dom.get('themePanelChoices').querySelector(`.themeGroup[data-group-id="${id}"]`);
}

function groupToggle(id) {
  return group(id).querySelector('.themeGroupToggle');
}

function groupBody(id) {
  return group(id).querySelector('.themeGroupBody');
}

function groupIds() {
  return [...dom.get('themePanelChoices').querySelectorAll('.themeGroup')].map((section) =>
    section.getAttribute('data-group-id'),
  );
}

test('Themes panel shows custom theme cards with name, description, swatches and the same check', async () => {
  reset();
  await themeUi.initThemeUi();
  const all = buttons();
  assert.deepEqual(
    all.map((button) => button.getAttribute('data-theme-id')),
    ['user-sunset', 'user-ocean', ...BUILTIN_IDS],
    'Your themes comes first, then the built-ins',
  );
  assert.deepEqual(groupIds(), ['user', 'builtin']);
  assert.equal(group('user').querySelector('.themeGroupLabel').textContent, 'Your themes');
  assert.equal(group('builtin').querySelector('.themeGroupLabel').textContent, 'Built-in');
  assert.equal(group('user').querySelector('.themeGroupCount').textContent, '2');
  assert.equal(group('builtin').querySelector('.themeGroupCount').textContent, String(BUILTINS.length));
  const sunset = card('user-sunset');
  assert.equal(sunset.querySelector('.themeChoiceName').textContent, 'Sunset');
  assert.equal(sunset.querySelector('.themeChoiceHint').textContent, 'Custom');
  assert.equal(
    sunset.querySelector('.themeChoicePreview').getAttribute('style'),
    'background-color: #101418',
  );
  assert.equal(
    sunset.querySelector('.themePreviewBar').getAttribute('style'),
    'background-color: #d97757',
  );
  assert.equal(sunset.getAttribute('aria-checked'), 'false');
  assert.equal(sunset.getAttribute('tabindex'), '0', 'each open group keeps one visible card as its tab stop');
  const dark = card('dark');
  assert.equal(dark.getAttribute('aria-checked'), 'true');
  assert.equal(dark.getAttribute('tabindex'), '0');
  assert.ok(dark.querySelector('.themeChoiceCheck'));
  const ocean = card('user-ocean');
  assert.equal(ocean.querySelector('.themeChoiceName').textContent, 'Ocean Breeze');
  assert.equal(ocean.querySelector('.themeChoiceHint').textContent, 'Custom');
  assert.equal(ocean.getAttribute('role'), 'radio');
  assert.equal(ocean.getAttribute('tabindex'), '-1');
  const host = dom.get('themePanelChoices');
  assert.equal(host.children.length, 2, 'one section per group');
  assert.equal(host.children.every((child) => child.classList.contains('themeGroup')), true);
});

test('with no custom themes Your themes shows an empty guideline and the built-ins still fill their group', async () => {
  reset({ themes: BUILTINS });
  await themeUi.initThemeUi();
  const all = buttons();
  assert.deepEqual(
    all.map((button) => button.getAttribute('data-theme-id')),
    BUILTIN_IDS,
  );
  assert.ok(BUILTINS.length >= 12, 'Dark, Light and at least ten extra built-in themes');
  assert.deepEqual(groupIds(), ['user', 'builtin']);
  assert.equal(group('user').querySelector('.themeGroupCount').textContent, '0');
  assert.equal(group('builtin').querySelector('.themeGroupCount').textContent, String(BUILTINS.length));
  const empty = group('user').querySelector('.themeGroupEmpty');
  assert.ok(empty, 'empty Your themes group has a short line');
  assert.equal(empty.hidden, false);
  assert.match(empty.textContent, /No custom themes yet\./);
  assert.match(empty.textContent, /Import/);
  assert.match(empty.textContent, /New theme/);
  assert.equal(groupBody('user').hidden, false, 'the empty group body stays open by default');
  const host = dom.get('themePanelChoices');
  assert.equal(host.querySelectorAll('.themeChoicePreview').length, BUILTINS.length);
  for (const id of BUILTIN_IDS) {
    const themeCard = card(id);
    assert.ok(themeCard.querySelector('.themeChoiceName').textContent);
    assert.ok(themeCard.querySelector('.themeChoiceHint').textContent);
  }
});

test('the Themes page reveals the active card and the footer names the selection', async () => {
  reset();
  await themeUi.initThemeUi();
  card('sky').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'sky' && card('sky')?.getAttribute('aria-checked') === 'true',
    'Sky selected at the end of the list',
  );
  assert.equal(
    dom.get('themeSelectedText').textContent,
    'Sky is selected. Open it to edit its colours or export it.',
  );
  assert.equal(dom.get('themeCssActiveName').textContent, 'Sky', 'the CSS tab pill follows the active theme');
  const active = card('sky');
  const seen = [];
  active.scrollIntoView = (options) => seen.push(options);
  assert.equal(typeof core.viewHooks.themes, 'function', 'Themes page has a reveal hook');
  core.viewHooks.themes();
  assert.deepEqual(seen, [{ block: 'nearest' }], 'the active card is scrolled into view');
});

test('a built-in extra theme gets a summary card and applies through the built-in layer', async () => {
  reset();
  await themeUi.initThemeUi();
  const midnight = card('midnight');
  assert.equal(midnight.querySelector('.themeChoiceName').textContent, 'Midnight');
  assert.equal(midnight.querySelector('.themeChoiceHint').textContent, 'Built-in');
  midnight.click();
  await waitFor(() => core.state.lib.settings.themeId === 'midnight', 'Midnight selected');
  assert.equal(dom.document.documentElement.dataset.theme, 'midnight');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b1020;/);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /color-scheme: dark/);
  await waitFor(() => card('midnight').getAttribute('aria-checked') === 'true', 'Midnight checked');
  assert.equal(dom.get('themePanelChoices').querySelectorAll('.themeChoiceCheck').length, 1);
  assert.match(dom.get('themeSelectedText').textContent, /^Midnight is selected\./);
});

test('clicking a custom theme applies it at once, saves the selection and shows the check', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'selected custom theme');
  assert.deepEqual(calls.set, ['user-sunset']);
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  const style = dom.get('sidetone-theme-tokens');
  assert.match(style.textContent, /--bg: #101418;/);
  assert.match(style.textContent, /--accent: #d97757;/);
  assert.match(style.textContent, /color-scheme: dark/);
  await waitFor(() => card('user-sunset').getAttribute('aria-checked') === 'true', 'custom card checked');
  assert.equal(card('dark').getAttribute('aria-checked'), 'false');
  assert.equal(dom.get('themePanelChoices').querySelectorAll('.themeChoiceCheck').length, 1);
  assert.ok(card('user-sunset').querySelector('.themeChoiceCheck'));
  assert.match(dom.get('themeSelectedText').textContent, /^Sunset is selected\./);
  assert.match(core.toastsEl.textContent, /Theme set to Sunset\./);
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'user-sunset');
});

test('folded group headers stay out of view, and arrow, Home and End keys move through visible cards', async () => {
  reset();
  await themeUi.initThemeUi();
  const host = dom.get('themePanelChoices');
  card('light').focus();
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'light');
  let prevented = false;
  host.onkeydown({ key: 'ArrowRight', target: card('light'), preventDefault: () => (prevented = true) });
  assert.equal(prevented, true);
  await waitFor(
    () => core.state.lib.settings.themeId === 'midnight' && dom.document.documentElement.dataset.theme === 'midnight',
    'ArrowRight to the first extra built-in theme',
  );
  await waitFor(() => card('midnight')?.getAttribute('aria-checked') === 'true', 'Midnight card checked');
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'midnight');

  host.onkeydown({ key: 'End', target: card('midnight'), preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'sky' && dom.document.documentElement.dataset.theme === 'sky',
    'End to the last built-in theme',
  );
  await waitFor(() => card('sky')?.getAttribute('aria-checked') === 'true', 'last built-in card checked');

  host.onkeydown({ key: 'Home', target: card('sky'), preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-sunset' && dom.document.documentElement.dataset.theme === 'user-sunset',
    'Home to the first custom theme',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #101418;/);

  groupToggle('builtin').click();
  assert.equal(groupBody('builtin').hidden, true);
  host.onkeydown({ key: 'End', target: card('user-sunset'), preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-ocean' && dom.document.documentElement.dataset.theme === 'user-ocean',
    'End skips folded built-in cards and lands on the last visible custom theme',
  );
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'user-ocean');
});

test('folded groups keep one visible tab stop and header arrow keys never pick a theme', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');

  const tabStops = (id) =>
    [...groupBody(id).querySelectorAll('.themeChoice')].filter(
      (button) => button.getAttribute('tabindex') === '0',
    );
  assert.deepEqual(
    tabStops('user').map((button) => button.getAttribute('data-theme-id')),
    ['user-sunset'],
    'the active custom card is the tab stop of its open group',
  );
  assert.deepEqual(
    tabStops('builtin').map((button) => button.getAttribute('data-theme-id')),
    ['dark'],
    'an open group without the active card keeps its first card as a tab stop',
  );

  const toggle = groupToggle('builtin');
  toggle.focus();
  let prevented = false;
  dom.get('themePanelChoices').onkeydown({
    key: 'End',
    target: toggle,
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, false, 'header keys are left alone by the card list');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(core.state.lib.settings.themeId, 'user-sunset', 'a header key never selects another theme');
  assert.equal(dom.document.activeElement, toggle);

  toggle.click();
  assert.equal(tabStops('builtin').length, 0, 'a folded group has no tab stop');
  assert.deepEqual(
    tabStops('user').map((button) => button.getAttribute('data-theme-id')),
    ['user-sunset'],
  );

  groupToggle('user').click();
  assert.equal(tabStops('user').length, 0, 'folding the active group removes its hidden tab stop');
  groupToggle('builtin').click();
  assert.deepEqual(
    tabStops('builtin').map((button) => button.getAttribute('data-theme-id')),
    ['dark'],
    'the open built-in group regains a visible tab stop',
  );
});

test('group headers fold on click and Enter or Space and remember the state across a boot', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'true');
  assert.equal(groupToggle('builtin').getAttribute('aria-expanded'), 'true');
  assert.equal(groupToggle('user').getAttribute('aria-controls'), groupBody('user').getAttribute('id'));
  assert.equal(groupBody('user').hidden, false);
  assert.equal(groupBody('builtin').hidden, false);

  groupToggle('builtin').click();
  assert.equal(groupToggle('builtin').getAttribute('aria-expanded'), 'false');
  assert.equal(groupBody('builtin').hidden, true);
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'true');
  assert.equal(
    dom.localStorage.getItem('sidetone.themeGroups.v1'),
    JSON.stringify({ user: true, builtin: false }),
    'the fold state is saved app-wide',
  );

  let prevented = false;
  groupToggle('user').dispatch('keydown', {
    key: ' ',
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'false');
  assert.equal(groupBody('user').hidden, true);
  groupToggle('user').dispatch('keydown', { key: 'Enter', preventDefault() {} });
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'true');
  assert.equal(groupBody('user').hidden, false);

  // A fresh boot reads the saved fold state from storage, not from memory.
  dom.localStorage.setItem('sidetone.themeGroups.v1', JSON.stringify({ user: false, builtin: true }));
  dom.get('themePanelChoices').replaceChildren();
  await themeUi.initThemeUi();
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'false');
  assert.equal(groupBody('user').hidden, true);
  assert.equal(groupToggle('builtin').getAttribute('aria-expanded'), 'true');
  assert.equal(groupBody('builtin').hidden, false);
});

test('theme search matches the theme name only, not descriptions or source labels', async () => {
  reset();
  await themeUi.initThemeUi();
  const search = dom.get('themeSearch');

  // "for" appears in Midnight's and Forest's descriptions, but only Forest is named for it.
  search.value = 'for';
  search.dispatch('input');
  assert.deepEqual(buttons().map((button) => button.getAttribute('data-theme-id')), ['forest']);

  search.value = 'gr';
  search.dispatch('input');
  assert.deepEqual(buttons().map((button) => button.getAttribute('data-theme-id')), ['graphite']);

  search.value = 'built-in';
  search.dispatch('input');
  assert.equal(buttons().length, 0);
  assert.equal(dom.get('themeEmptyState').hidden, false);

  search.value = 'Sun';
  search.dispatch('input');
  assert.deepEqual(buttons().map((button) => button.getAttribute('data-theme-id')), ['user-sunset']);

  search.value = '';
  search.dispatch('input');
});

test('search opens matching folded groups and brings the saved fold state back after clearing', async () => {
  reset();
  await themeUi.initThemeUi();
  groupToggle('user').click();
  assert.equal(groupBody('user').hidden, true);
  assert.equal(groupToggle('builtin').getAttribute('aria-expanded'), 'true');

  const search = dom.get('themeSearch');
  search.value = 'sun';
  search.dispatch('input');
  assert.equal(group('user').hidden, false);
  assert.equal(groupBody('user').hidden, false, 'a matching folded group opens during search');
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'true');
  assert.equal(group('builtin').hidden, true, 'a group without matches hides during search');
  assert.deepEqual(buttons().map((button) => button.getAttribute('data-theme-id')), ['user-sunset']);

  search.value = 'mid';
  search.dispatch('input');
  assert.equal(group('user').hidden, true);
  assert.equal(group('builtin').hidden, false);
  assert.equal(groupBody('builtin').hidden, false);
  assert.deepEqual(buttons().map((button) => button.getAttribute('data-theme-id')), ['midnight']);

  search.value = '';
  search.dispatch('input');
  assert.equal(group('user').hidden, false);
  assert.equal(groupBody('user').hidden, true, 'clearing search restores the saved folded state');
  assert.equal(groupToggle('user').getAttribute('aria-expanded'), 'false');
  assert.equal(groupBody('builtin').hidden, false);
  assert.equal(groupToggle('builtin').getAttribute('aria-expanded'), 'true');
  assert.equal(buttons().length, BUILTINS.length + 2);
});

test('a selected theme in a folded group stays named in the footer and keeps its active card', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');
  groupToggle('user').click();
  assert.equal(groupBody('user').hidden, true);
  assert.match(dom.get('themeSelectedText').textContent, /^Sunset is selected\./);
  assert.equal(dom.get('themeCssActiveName').textContent, 'Sunset');
  assert.equal(card('user-sunset').classList.contains('active'), true);
  assert.equal(card('user-sunset').getAttribute('aria-checked'), 'true');
});

test('a custom theme already chosen at boot is applied from the active payload; a gone one falls back', async () => {
  reset({ active: 'user-ocean', selected: 'user-ocean' });
  await themeUi.initThemeUi();
  assert.equal(dom.document.documentElement.dataset.theme, 'user-ocean');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #e8f4ff;/);
  assert.equal(core.state.lib.settings.themeId, 'user-ocean');
  assert.equal(card('user-ocean').getAttribute('aria-checked'), 'true');
  assert.ok(card('user-ocean').querySelector('.themeChoiceCheck'));

  reset({ themes: BUILTINS, active: 'dark', selected: 'user-ocean' });
  await themeUi.initThemeUi();
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(buttons().length, BUILTINS.length);
  assert.equal(card('dark').getAttribute('aria-checked'), 'true');
  assert.match(dom.get('themeSelectedText').textContent, /^Dark is selected\./);
});

test('a failed save keeps the current theme and shows an error', async () => {
  reset();
  await themeUi.initThemeUi();
  failNextSet = true;
  card('user-ocean').click();
  await waitFor(() => /Could not set theme: disk full/.test(core.toastsEl.textContent), 'error toast');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(card('dark').getAttribute('aria-checked'), 'true');
});
