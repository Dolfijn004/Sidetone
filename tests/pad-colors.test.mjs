// Own pad and collection colours: optional fallback, readable text colours,
// shared menu picker/reset, persistence calls, rename cleanup and theme card
// swatches that include theme.css overrides.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const {
  normalizePadColor,
  normalizeCollectionColors,
  syncCollectionColors,
  padAccentVars,
  padAccentStyle,
  PAD_ACCENT_TINT,
  COLLECTION_ACCENT_TINT,
  PAD_FALLBACK_THEME,
} = require('../dist/src/shared/pad-color.js');
const { contrastRatio, editorPickerHex, CONTRAST_MIN_RATIO } = require('../dist/src/shared/theme-editor.js');
const { themeSwatchesWithCss } = require('../dist/src/shared/theme-swatches.js');
const { THEMES } = require('../dist/src/shared/themes.js');
const { normalizeSound, normalizeLibrary } = require('../dist/electron/library-state.js');
const { listThemeSummaries } = require('../dist/electron/theme-selection.js');

const dark = THEMES.find((theme) => theme.id === 'dark');
const light = THEMES.find((theme) => theme.id === 'light');

test('pad and collection colours normalize to optional #rrggbb values', () => {
  assert.equal(normalizePadColor('#AABBCC'), '#aabbcc');
  assert.equal(normalizePadColor(' rgb(10, 20, 30) '), '#0a141e');
  assert.equal(normalizePadColor(''), '');
  assert.equal(normalizePadColor('red-ish'), '');
  assert.equal(normalizePadColor(null), '');
  assert.equal(normalizePadColor('#aabbccdd'), '', 'an own colour is opaque');

  assert.deepEqual(
    normalizeCollectionColors({ Taunts: '#00AA88', music: '#123456', All: '#ffffff', Favorites: '#ffffff', Ghost: 'nope' }),
    { Taunts: '#00aa88', music: '#123456' },
  );
  assert.deepEqual(
    syncCollectionColors(['Taunts', 'Music'], { taunts: '#00aa88', GONE: '#123456' }),
    { Taunts: '#00aa88' },
    'colours follow the collection spelling and drop missing collections',
  );
  assert.deepEqual(syncCollectionColors([], { Taunts: '#00aa88' }), {});
});

test('an old sound without a colour follows the theme accent, a valid colour is kept', () => {
  assert.equal(normalizeSound({}).color, '');
  assert.equal(normalizeSound({ color: '#00FF88' }).color, '#00ff88');
  assert.equal(normalizeSound({ color: 'not-a-colour' }).color, '');
  const library = normalizeLibrary({ scenes: ['Taunts'], collectionColors: { Taunts: '#00ff88' } });
  assert.deepEqual(library.collectionColors, { Taunts: '#00ff88' });
  assert.deepEqual(normalizeLibrary({}).collectionColors, {});
});

test('a pad without an own colour gets no inline variables, so CSS falls back to the theme accent', () => {
  assert.equal(padAccentVars('', dark), null);
  assert.equal(padAccentVars('nope', dark), null);
  assert.equal(padAccentStyle('', dark), '');
});

function mixHex(a, b, ratio) {
  const channel = (hex, start) => Number.parseInt(hex.slice(start, start + 2), 16);
  const mix = (from, to) => Math.round(from + (to - from) * ratio).toString(16).padStart(2, '0');
  return `#${mix(channel(a, 1), channel(b, 1))}${mix(channel(a, 3), channel(b, 3))}${mix(channel(a, 5), channel(b, 5))}`;
}

test('own pad colours keep text and muted text at 4.5:1 on their real tinted background', () => {
  assert.equal(PAD_ACCENT_TINT, 0.17);
  assert.equal(COLLECTION_ACCENT_TINT, 0.22);
  for (const theme of [dark, light]) {
    const themeColors = {
      surface: theme.tokens['--surface'],
      surfacePadEnd: theme.tokens['--surface-pad-end'],
      text: theme.tokens['--text'],
      muted: theme.tokens['--muted'],
      accent: theme.tokens['--accent'],
    };
    for (const color of ['#ffee00', '#000000', '#ffffff', '#ff00ff', '#0044ff', '#ff3300', '#00ff88', '#777777']) {
      for (const tint of [PAD_ACCENT_TINT, COLLECTION_ACCENT_TINT]) {
        const vars = padAccentVars(color, themeColors, tint);
        assert.ok(vars, `${theme.id} ${color} tint ${tint} keeps a readable option`);
        assert.equal(vars['--pad-accent'], color);
        const backgrounds = [mixHex(themeColors.surface, color, tint), themeColors.surfacePadEnd];
        for (const key of ['--pad-ink', '--pad-muted']) {
          for (const background of backgrounds) {
            const ratio = contrastRatio(vars[key], background);
            assert.ok(ratio >= CONTRAST_MIN_RATIO, `${theme.id} ${color} ${key} on ${background}: ${ratio}`);
          }
        }
      }
    }
  }
  const vars = padAccentVars('#ffee00', {
    surface: '#ffffff',
    surfacePadEnd: '#ffffff',
    text: '#eeeeee',
    muted: '#dddddd',
  });
  assert.ok(vars['--pad-ink'] !== '#eeeeee', 'a bright pad colour darkens the theme text when needed');
  assert.ok(contrastRatio(vars['--pad-ink'], '#fffed4') >= CONTRAST_MIN_RATIO);
});

test('the site CSS uses readable pad ink for the artist line too', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const block = /\.pad \.padArtist \{[^}]*\}/.exec(css)?.[0] ?? '';
  assert.match(block, /color: var\(--pad-muted\);/);
});

test('theme card swatches include theme.css overrides and keep old themes unchanged', () => {
  const base = dark.tokens;
  const tokens = { ...base, '--accent': '#d97757', '--bg': '#101418' };
  assert.deepEqual(
    themeSwatchesWithCss(tokens, undefined),
    Object.fromEntries(Object.entries(themeSwatchesWithCss(tokens)).map(([key]) => [key, tokens[key]])),
    'without theme.css the swatches are the theme.json tokens',
  );
  const swatches = themeSwatchesWithCss(
    tokens,
    ':root { --accent: #ff0055; --bg: color-mix(in srgb, var(--accent) 20%, #000000); }',
  );
  assert.equal(swatches['--accent'], '#ff0055');
  assert.equal(swatches['--bg'], 'color-mix(in srgb, #ff0055 20%, #000000)');
  assert.equal(swatches['--surface'], tokens['--surface']);

  const summary = listThemeSummaries({
    listThemes: () => [
      {
        id: 'user-ocean',
        name: 'Ocean',
        description: 'Ocean with pink CSS accent.',
        base: 'dark',
        source: 'user',
        tokens,
        themeCss: ':root { --accent: #00aaff; }',
      },
    ],
  });
  assert.equal(summary[0].swatches['--accent'], '#00aaff');
});

let collectionColorCalls = [];
const dom = installAppDom({
  api: {
    patchSound: async () => ({ hotkeyFailures: [] }),
    deleteSound: async () => ({ hotkeyFailures: [] }),
    patchSettings: async () => ({ hotkeyFailures: [] }),
    setScenes: async () => ({ hotkeyFailures: [] }),
    setCollectionColors: async (colors) => {
      collectionColorCalls.push({ ...colors });
      return { hotkeyFailures: [] };
    },
    setTags: async () => ({ hotkeyFailures: [] }),
  },
});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const library = await import('../dist/renderer/renderer-library.js');
const editor = await import('../dist/renderer/renderer-editor.js');
const themeUi = await import('../dist/renderer/renderer-theme.js');

renderer.bindEvents();

function sound(overrides = {}) {
  return {
    id: 'a',
    name: 'Sound',
    emoji: '🔊',
    color: '',
    file: 'a.wav',
    volume: 1,
    output: 'both',
    playback: 'overlap',
    toggle: false,
    scene: 'Taunts',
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

function seed(sounds, colors = {}) {
  document.querySelector('.padMenu')?.remove();
  document.querySelector('.sceneMenu')?.remove();
  core.state.lib = {
    version: 1,
    sounds,
    scenes: ['Taunts', 'Music'],
    collectionColors: colors,
    tags: [],
    settings: { ...core.state.lib.settings, sortBy: 'default' },
  };
  core.state.scene = 'all';
  core.state.query = '';
  core.state.filters = [];
  core.state.selected = new Set();
  core.state.selecting = false;
  core.state.editing = null;
  core.state.missing = new Set();
  core.state.hotkeyFailures = [];
  core.searchInput.value = '';
  dom.body.replaceChildren();
  collectionColorCalls = [];
  library.renderScenes();
  library.renderGrid();
}

test('the pad menu sets and resets an own colour with the theme colour picker', () => {
  seed([sound({ color: '' })]);
  const pad = core.gridEl.querySelector('.pad[data-id="a"]');
  assert.equal(pad.getAttribute('style'), null, 'no own colour leaves the pad on the theme accent');

  library.openPadMenu(10, 10, core.state.lib.sounds[0]);
  const menu = dom.body.querySelector('.padMenu');
  const input = menu.querySelector('.padColorInput');
  const value = menu.querySelector('.padColorValue');
  const reset = menu.querySelector('.padColorReset');
  assert.equal(menu.querySelector('.padColorRow .accentLabel').textContent, 'Pad colour');
  assert.equal(input.getAttribute('type'), 'color');
  assert.equal(value.textContent, 'Theme colour');
  assert.equal(reset.getAttribute('disabled'), 'true');
  assert.equal(reset.textContent, 'Use theme colour');

  input.value = '#ffee00';
  input.dispatch('input');
  assert.equal(core.state.lib.sounds[0].color, '#ffee00');
  assert.equal(value.textContent, '#FFEE00');
  const style = pad.getAttribute('style');
  assert.match(style, /--pad-accent:#ffee00/);
  assert.match(style, /--pad-ink:#[0-9a-f]{6}/);
  assert.match(style, /--pad-muted:#[0-9a-f]{6}/);

  reset.click();
  assert.equal(core.state.lib.sounds[0].color, '');
  assert.equal(dom.body.querySelector('.padMenu'), null);
  const after = core.gridEl.querySelector('.pad[data-id="a"]');
  assert.equal(after.getAttribute('style'), null, 'resetting returns to the theme accent');
});

test('the collection menu sets and resets a collection colour and the tab uses it', () => {
  seed([sound()]);
  library.openSceneMenu({ clientX: 10, clientY: 10 }, 'Taunts');
  const menu = dom.body.querySelector('.sceneMenu');
  const input = menu.querySelector('.padColorInput');
  const value = menu.querySelector('.padColorValue');
  const reset = menu.querySelector('.padColorReset');
  assert.equal(menu.querySelector('.padColorRow .accentLabel').textContent, 'Collection colour');
  assert.equal(value.textContent, 'Theme colour');
  assert.equal(reset.getAttribute('disabled'), 'true');

  input.value = '#00ccff';
  input.dispatch('input');
  assert.deepEqual(core.state.lib.collectionColors, { Taunts: '#00ccff' });
  const tab = core.scenesEl.querySelector('.tab[data-scene="Taunts"]');
  assert.equal(tab.classList.contains('hasPadColor'), true);
  assert.match(tab.getAttribute('style'), /--pad-accent:#00ccff/);

  reset.click();
  assert.deepEqual(core.state.lib.collectionColors, {});
  const after = core.scenesEl.querySelector('.tab[data-scene="Taunts"]');
  assert.equal(after.classList.contains('hasPadColor'), false);
  assert.equal(after.getAttribute('style'), null);
});

test('a collection colour follows a rename and goes away with a delete', () => {
  seed([sound()], { Taunts: '#22aa88' });
  const tab = core.scenesEl.querySelector('.tab[data-scene="Taunts"]');
  tab.dispatch('click', { detail: 2 });
  const input = core.scenesEl.querySelector('.sceneInput');
  assert.ok(input, 'double-click opens the rename input');
  input.value = 'Shouts';
  input.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(core.state.lib.scenes, ['Shouts', 'Music']);
  assert.deepEqual(core.state.lib.collectionColors, { Shouts: '#22aa88' });
  assert.equal(core.state.lib.sounds[0].scene, 'Shouts');
});

test('collection colours are flushed to their own API call', async () => {
  seed([sound()]);
  core.markLibrarySynced();
  core.state.lib.collectionColors = { Taunts: '#22aa88' };
  await core.flushSave();
  assert.deepEqual(collectionColorCalls, [{ Taunts: '#22aa88' }]);
  assert.equal(core.lastSent.collectionColors, '{"Taunts":"#22aa88"}');
});

test('the editor handles a pad without an own colour and offers the theme colour reset', async () => {
  seed([sound({ color: '' })]);
  globalThis.HTMLElement ??= class {};
  editor.openEditor('a');
  const editorEl = core.editorEl;
  const input = editorEl.querySelector('.peColorInput');
  const value = editorEl.querySelector('.peColorValue');
  const reset = editorEl.querySelector('.peColorReset');
  assert.equal(value.textContent, 'Theme colour');
  assert.match(input.value, /^#[0-9a-f]{6}$/);
  assert.equal(reset.getAttribute('disabled'), 'true');

  input.value = '#000000';
  input.dispatch('input');
  assert.equal(core.state.lib.sounds[0].color, '#000000');
  assert.equal(value.textContent, '#000000');
  assert.equal(reset.disabled, false);

  reset.click();
  assert.equal(core.state.lib.sounds[0].color, '');
  assert.equal(value.textContent, 'Theme colour');
  assert.equal(reset.disabled, true);
});

test('switching the theme recomputes pad and tab text colours, and unreadable theme tokens fall back', async () => {
  const themeMap = (theme) => ({
    '--surface': theme.tokens['--surface'],
    '--surface-pad-end': theme.tokens['--surface-pad-end'],
    '--text': theme.tokens['--text'],
    '--muted': theme.tokens['--muted'],
    '--accent': theme.tokens['--accent'],
  });
  const maps = { dark: themeMap(dark), light: themeMap(light) };
  const previous = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    getPropertyValue(name) {
      const current = document.documentElement.dataset?.theme === 'light' ? maps.light : maps.dark;
      return current[name] ?? '';
    },
  });
  try {
    seed([sound({ color: '#ffee00' })], { Taunts: '#ffee00' });
    const inkOf = (style) => /--pad-ink:(#[0-9a-f]{6})/.exec(style ?? '')?.[1];
    const darkInk = inkOf(core.gridEl.querySelector('.pad[data-id="a"]').getAttribute('style'));
    assert.ok(darkInk);

    await themeUi.applyTheme('light');
    const lightPadStyle = core.gridEl.querySelector('.pad[data-id="a"]').getAttribute('style');
    const lightInk = inkOf(lightPadStyle);
    assert.ok(lightInk);
    assert.notEqual(lightInk, darkInk, 'the ink is recalculated for the Light theme');
    const lightTop = mixHex(maps.light['--surface'], '#ffee00', PAD_ACCENT_TINT);
    assert.ok(contrastRatio(lightInk, lightTop) >= CONTRAST_MIN_RATIO);
    const tab = core.scenesEl.querySelector('.tab[data-scene="Taunts"]');
    const tabInk = inkOf(tab.getAttribute('style'));
    assert.ok(tabInk);
    assert.ok(contrastRatio(tabInk, mixHex(maps.light['--surface'], '#ffee00', COLLECTION_ACCENT_TINT)) >= CONTRAST_MIN_RATIO);

    await themeUi.applyTheme('dark');
    assert.equal(inkOf(core.gridEl.querySelector('.pad[data-id="a"]').getAttribute('style')), darkInk);

    globalThis.getComputedStyle = () => ({ getPropertyValue: () => 'color-mix(in srgb, #ffffff 50%, #000000)' });
    library.refreshPadColors();
    assert.equal(core.gridEl.querySelector('.pad[data-id="a"]').getAttribute('style'), null, 'an unmeasurable theme falls back to the theme accent');
    assert.equal(core.scenesEl.querySelector('.tab[data-scene="Taunts"]').classList.contains('hasPadColor'), false);
  } finally {
    globalThis.getComputedStyle = previous;
  }
});

test('waveform colours resolve each theme token on its own, including translucent text', () => {
  const previous = globalThis.getComputedStyle;
  const values = {
    '--surface': '#f4f5f8',
    '--surface-pad-end': '#e8eaf0',
    '--muted': '#5a6270',
    '--accent': '#0077cc',
    '--text': 'rgba(20, 20, 20, 0.8)',
    '--ok': '#0f7045',
  };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => values[name] ?? '' });
  try {
    const colors = editor.waveColors();
    assert.equal(colors.surface, '#f4f5f8', 'a light surface is not replaced by the dark fallback');
    assert.equal(colors.accent, '#0077cc');
    assert.equal(colors.ok, '#0f7045', 'an opaque ok token resolves like the other tokens');
    assert.notEqual(colors.text, '#e9edf6', 'translucent text resolves against the surface, not a light fallback');
    assert.equal(colors.text, editorPickerHex('rgba(20, 20, 20, 0.8)', '#f4f5f8'));

    values['--text'] = 'color-mix(in srgb, #202020 90%, #ffffff)';
    const mixed = editor.waveColors();
    assert.equal(mixed.surface, '#f4f5f8', 'one color-mix token does not force fallbacks for the rest');
    assert.equal(mixed.accent, '#0077cc');
  } finally {
    globalThis.getComputedStyle = previous;
  }
});
