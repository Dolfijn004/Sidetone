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
        throw new Error('disk full');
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

test('Themes panel shows custom theme cards with name, description, swatches and the same check', async () => {
  reset();
  await themeUi.initThemeUi();
  const all = buttons();
  assert.deepEqual(
    all.map((button) => button.getAttribute('data-theme-id')),
    [...BUILTIN_IDS, 'user-sunset', 'user-ocean'],
  );
  const sunset = card('user-sunset');
  assert.equal(sunset.querySelector('.themeChoiceName').textContent, 'Sunset');
  assert.equal(sunset.querySelector('.themeChoiceHint').textContent, 'Warm dark colours.');
  assert.equal(sunset.querySelectorAll('.themeSwatch').length, 5);
  assert.equal(
    sunset.querySelectorAll('.themeSwatch')[0].getAttribute('style'),
    'background-color: #101418',
  );
  assert.equal(sunset.querySelectorAll('.themeSwatch')[2].getAttribute('style'), 'background-color: #d97757');
  assert.equal(sunset.getAttribute('aria-checked'), 'false');
  assert.equal(sunset.getAttribute('tabindex'), '-1');
  const dark = card('dark');
  assert.equal(dark.getAttribute('aria-checked'), 'true');
  assert.equal(dark.getAttribute('tabindex'), '0');
  assert.ok(dark.querySelector('.themeChoiceCheck'));
  const ocean = card('user-ocean');
  assert.equal(ocean.querySelector('.themeChoiceName').textContent, 'Ocean Breeze');
  assert.equal(ocean.querySelector('.themeChoiceHint').textContent, 'Cool light colours.');
  assert.equal(ocean.getAttribute('role'), 'radio');
  const host = dom.get('themePanelChoices');
  assert.equal(host.children.length, BUILTINS.length + 2, 'one card grid, with no extra section heading');
  assert.ok(host.children.every((child) => child.classList.contains('themeChoice')));
});

test('with no custom themes all built-in cards are shown, with no empty section', async () => {
  reset({ themes: BUILTINS });
  await themeUi.initThemeUi();
  const all = buttons();
  assert.deepEqual(
    all.map((button) => button.getAttribute('data-theme-id')),
    BUILTIN_IDS,
  );
  assert.ok(BUILTINS.length >= 12, 'Dark, Light and at least ten extra built-in themes');
  const host = dom.get('themePanelChoices');
  assert.equal(host.children.length, BUILTINS.length);
  assert.equal(host.querySelectorAll('.themeSwatch').length, BUILTINS.length * 5);
  assert.doesNotMatch(host.textContent, /custom/i);
  for (const id of BUILTIN_IDS) {
    const themeCard = card(id);
    assert.ok(themeCard.querySelector('.themeChoiceName').textContent);
    assert.ok(themeCard.querySelector('.themeChoiceHint').textContent);
  }
});

test('Appearance shows the active theme name and opening the panel reveals that card', async () => {
  reset();
  await themeUi.initThemeUi();
  card('sky').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'sky' && card('sky')?.getAttribute('aria-checked') === 'true',
    'Sky selected at the end of the list',
  );
  assert.equal(dom.get('appearanceThemeName').textContent, 'Sky', 'Appearance names the active theme');
  const active = card('sky');
  const seen = [];
  active.scrollIntoView = (options) => seen.push(options);
  assert.equal(typeof core.viewHooks.themes, 'function', 'Themes panel has a reveal hook');
  core.viewHooks.themes();
  assert.deepEqual(seen, [{ block: 'nearest' }], 'the active card is scrolled into view');
  core.state.lib.settings.themeId = 'light';
  assert.equal(typeof core.viewHooks.settings, 'function', 'Settings has a label sync hook');
  core.viewHooks.settings();
  assert.equal(dom.get('appearanceThemeName').textContent, 'Light', 'the Appearance label follows the active theme');
});

test('a built-in extra theme gets a summary card and applies through the built-in layer', async () => {
  reset();
  await themeUi.initThemeUi();
  const midnight = card('midnight');
  assert.equal(midnight.querySelector('.themeChoiceName').textContent, 'Midnight');
  assert.equal(midnight.querySelector('.themeChoiceHint').textContent, 'Calm dark blue for late-night work.');
  midnight.click();
  await waitFor(() => core.state.lib.settings.themeId === 'midnight', 'Midnight selected');
  assert.equal(dom.document.documentElement.dataset.theme, 'midnight');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b1020;/);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /color-scheme: dark/);
  await waitFor(() => card('midnight').getAttribute('aria-checked') === 'true', 'Midnight checked');
  assert.equal(dom.get('themePanelChoices').querySelectorAll('.themeChoiceCheck').length, 1);
  assert.equal(dom.get('appearanceThemeName').textContent, 'Midnight');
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
  assert.equal(dom.get('appearanceThemeName').textContent, 'Sunset');
  assert.match(core.toastsEl.textContent, /Theme set to Sunset\./);
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'user-sunset');
});

test('arrow, Home and End keys move through built-in and custom theme cards', async () => {
  reset();
  await themeUi.initThemeUi();
  const host = dom.get('themePanelChoices');
  card('light').focus();
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'light');
  let prevented = false;
  host.onkeydown({ key: 'ArrowRight', preventDefault: () => (prevented = true) });
  assert.equal(prevented, true);
  await waitFor(
    () => core.state.lib.settings.themeId === 'midnight' && dom.document.documentElement.dataset.theme === 'midnight',
    'ArrowRight to the first extra built-in theme',
  );
  await waitFor(() => card('midnight')?.getAttribute('aria-checked') === 'true', 'Midnight card checked');
  assert.equal(dom.document.activeElement?.getAttribute('data-theme-id'), 'midnight');

  host.onkeydown({ key: 'End', preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-ocean' && dom.document.documentElement.dataset.theme === 'user-ocean',
    'End to the last custom theme',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #e8f4ff;/);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /color-scheme: light/);
  await waitFor(() => card('user-ocean')?.getAttribute('aria-checked') === 'true', 'last custom card checked');

  host.onkeydown({ key: 'Home', preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'dark' && dom.document.documentElement.dataset.theme === 'dark',
    'Home to Dark',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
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
  assert.equal(dom.get('appearanceThemeName').textContent, 'Dark');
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
