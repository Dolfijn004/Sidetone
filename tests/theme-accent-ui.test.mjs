// Themes panel accent card: choosing an accent saves and applies a copy of the
// active theme, reset returns to the original accent, and errors are clear.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, THEME_SWATCH_TOKENS, themeCssFor } = require('../dist/src/shared/themes.js');
const {
  ACCENT_DERIVED_TOKENS,
  colorTokensFrom,
  deriveAccentTokens,
} = require('../dist/src/shared/theme-accent.js');

const BUILTINS = Object.fromEntries(THEMES.map((theme) => [theme.id, theme]));

function makeRecord(id, name, description, source, accent, original = null, sourceId = null, base = null) {
  const template = BUILTINS[base ?? (id === 'light' ? 'light' : 'dark')];
  const templateColors = colorTokensFrom(template.tokens);
  const builtinAccent = id === 'dark' ? '#6f4bf0' : id === 'light' ? '#5b3bd6' : null;
  const tokens =
    builtinAccent === accent ? { ...templateColors } : deriveAccentTokens(templateColors, accent);
  return {
    id,
    name,
    description,
    base: template.base,
    source,
    tokens,
    originalAccent: original,
    sourceId,
  };
}

function freshThemes() {
  const map = new Map();
  map.set('dark', makeRecord('dark', 'Dark', 'The default dark look.', 'built-in', '#6f4bf0'));
  map.set('light', makeRecord('light', 'Light', 'Light surfaces with dark text.', 'built-in', '#5b3bd6', null, null, 'light'));
  map.set('user-sunset', makeRecord('user-sunset', 'Sunset', 'Warm dark colours.', 'user', '#d97757'));
  return map;
}

let themeData = freshThemes();
let order = ['dark', 'light', 'user-sunset'];
let activeId = 'dark';
let failNextSet = false;
let failNextReset = false;
let calls = { list: 0, setActive: [], setAccent: [], resetAccent: 0, getAccent: 0 };

function payloadFor(id) {
  const theme = themeData.get(id) ?? themeData.get('dark');
  return { id: theme.id, css: themeCssFor(theme.base, theme.tokens) };
}

function summaryFor(theme) {
  const swatches = {};
  for (const token of THEME_SWATCH_TOKENS) swatches[token] = theme.tokens[token] ?? '';
  return {
    id: theme.id,
    name: theme.name,
    description: theme.description,
    base: theme.base,
    source: theme.source,
    swatches,
  };
}

function infoFor() {
  const theme = themeData.get(activeId) ?? themeData.get('dark');
  const accent = theme.tokens['--accent'];
  const original = theme.originalAccent;
  const source = theme.sourceId ? themeData.get(theme.sourceId) : null;
  const hex = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null);
  return {
    themeId: theme.id,
    themeName: theme.name,
    accent,
    accentHex: hex(accent),
    originalAccent: original,
    originalAccentHex: original ? hex(original) : null,
    sourceName: source ? source.name : theme.sourceId,
    canReset: Boolean(original) && accent.toLowerCase() !== original.toLowerCase(),
    accentLocked: theme.accentLocked === true,
    ...(theme.accentLockSource ? { accentLockSource: theme.accentLockSource } : {}),
  };
}

function uniqueName(base) {
  const names = new Set([...themeData.values()].map((theme) => theme.name.toLowerCase()));
  let name = `${base} custom`;
  let number = 2;
  while (names.has(name.toLowerCase())) {
    name = `${base} custom ${number}`;
    number += 1;
  }
  return name;
}

function slugFor(name) {
  return `user-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
}

function addCopy(accent) {
  const source = themeData.get(activeId) ?? themeData.get('dark');
  const name = uniqueName(source.name);
  const id = slugFor(name);
  const copy = makeRecord(
    id,
    name,
    `Custom accent copy of ${source.name}.`,
    'user',
    accent,
    source.tokens['--accent'],
    source.id,
    source.base,
  );
  themeData.set(id, copy);
  order.push(id);
  activeId = id;
  return copy;
}

const dom = installAppDom({
  api: {
    platform: 'win32',
    listThemes: async () => {
      calls.list += 1;
      return order.map((id) => summaryFor(themeData.get(id)));
    },
    getActiveTheme: async () => payloadFor(activeId),
    setActiveTheme: async (id) => {
      calls.setActive.push(id);
      activeId = themeData.has(id) ? id : 'dark';
      return payloadFor(activeId);
    },
    getThemeAccent: async () => {
      calls.getAccent += 1;
      return infoFor();
    },
    setThemeAccent: async (accent) => {
      calls.setAccent.push(accent);
      if (failNextSet) {
        failNextSet = false;
        throw new Error(`Error invoking remote method 'themes:setAccent': Error: disk full`);
      }
      const active = themeData.get(activeId);
      if (active && active.originalAccent) {
        active.tokens = deriveAccentTokens(colorTokensFrom(active.tokens), accent);
      } else {
        addCopy(accent);
      }
      return payloadFor(activeId);
    },
    resetThemeAccent: async () => {
      calls.resetAccent += 1;
      if (failNextReset) {
        failNextReset = false;
        throw new Error(`Error invoking remote method 'themes:resetAccent': Error: disk full`);
      }
      const active = themeData.get(activeId);
      if (!active || !active.originalAccent) throw new Error('The active theme is not a custom accent copy.');
      const source = active.sourceId ? themeData.get(active.sourceId) : null;
      if (source) {
        const tokens = colorTokensFrom(active.tokens);
        for (const token of ACCENT_DERIVED_TOKENS) {
          if (typeof source.tokens[token] === 'string') tokens[token] = source.tokens[token];
        }
        active.tokens = tokens;
        active.originalAccent = source.tokens['--accent'];
      } else {
        active.tokens = deriveAccentTokens(colorTokensFrom(active.tokens), active.originalAccent);
      }
      return payloadFor(activeId);
    },
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function reset({ selected = 'dark' } = {}) {
  themeData = freshThemes();
  order = ['dark', 'light', 'user-sunset'];
  activeId = selected;
  failNextSet = false;
  failNextReset = false;
  calls = { list: 0, setActive: [], setAccent: [], resetAccent: 0, getAccent: 0 };
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: selected },
  };
  dom.document.documentElement.dataset.theme = '';
  dom.get('sidetone-theme-tokens').textContent = '';
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
  dom.get('themeAccent').value = '';
  dom.get('themeAccent').disabled = false;
  dom.get('themeAccentValue').textContent = '';
  dom.get('themeAccentHint').textContent = '';
  dom.get('themeAccentWarning').textContent = '';
  dom.get('themeAccentWarning').hidden = true;
  dom.get('btnThemeAccentReset').disabled = true;
}

async function waitFor(check, message = 'condition') {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function card(id) {
  return dom.get('themePanelChoices').querySelector(`.themeChoice[data-theme-id="${id}"]`);
}

function pick(value) {
  const input = dom.get('themeAccent');
  input.value = value;
  input.dispatch('change');
}

test('boot shows the original accent, a copy hint and a disabled reset button', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('themeAccent').value, '#6f4bf0');
  assert.equal(dom.get('themeAccentValue').textContent, '#6F4BF0');
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Changing the accent saves a copy of Dark; Dark itself stays unchanged.',
  );
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
});

test('choosing an accent applies it at once, creates and selects a copy, and keeps Dark untouched', async () => {
  reset();
  await themeUi.initThemeUi();
  const input = dom.get('themeAccent');
  input.focus();
  pick('#00a86b');
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-dark-custom' && dom.document.documentElement.dataset.theme === 'user-dark-custom',
    'Dark custom copy selected',
  );
  assert.deepEqual(calls.setAccent, ['#00a86b']);
  const style = dom.get('sidetone-theme-tokens').textContent;
  assert.match(style, /--accent: #00a86b;/);
  assert.match(style, /--on-accent: #000000;/);
  assert.match(style, /--focus-ring: #/);
  assert.match(style, /--accent-soft: #/);
  assert.equal(card('dark').querySelector('.themePreviewBar').getAttribute('style'), 'background-color: #6f4bf0');
  const copy = card('user-dark-custom');
  assert.ok(copy, 'the copy card appears in the list');
  assert.equal(copy.querySelector('.themeChoiceName').textContent, 'Dark custom');
  assert.equal(copy.getAttribute('aria-checked'), 'true');
  assert.equal(card('dark').getAttribute('aria-checked'), 'false');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#00A86B', 'accent value shown');
  assert.equal(dom.get('themeAccent').value, '#00a86b');
  assert.equal(dom.get('btnThemeAccentReset').disabled, false);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Saved in Dark custom. Based on Dark; Dark itself stays unchanged.',
  );
  assert.match(core.toastsEl.textContent, /Accent saved in Dark custom\./);
  assert.equal(dom.document.activeElement, input, 'focus stays on the accent input');
});

test('changing the accent again updates the same copy and reset restores the original accent', async () => {
  reset();
  await themeUi.initThemeUi();
  pick('#00a86b');
  await waitFor(() => core.state.lib.settings.themeId === 'user-dark-custom', 'first copy');
  await waitFor(() => !dom.get('btnThemeAccentReset').disabled, 'reset enabled');

  pick('#ff8800');
  await waitFor(() => dom.get('sidetone-theme-tokens').textContent.includes('--accent: #ff8800;'), 'second accent applied');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#FF8800', 'second accent value shown');
  assert.deepEqual(calls.setAccent, ['#00a86b', '#ff8800']);
  const customCards = [...dom.get('themePanelChoices').querySelectorAll('.themeChoice')].filter((button) =>
    String(button.getAttribute('data-theme-id')).startsWith('user-dark-custom'),
  );
  assert.equal(customCards.length, 1, 'no duplicate copy card');
  assert.equal(card('user-dark-custom').querySelector('.themeChoiceName').textContent, 'Dark custom');

  dom.get('btnThemeAccentReset').click();
  await waitFor(() => dom.get('sidetone-theme-tokens').textContent.includes('--accent: #6f4bf0;'), 'original accent applied');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#6F4BF0', 'original accent value shown');
  assert.equal(calls.resetAccent, 1);
  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom', 'the copy stays selected');
  assert.equal(card('user-dark-custom').getAttribute('aria-checked'), 'true');
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(dom.get('themeAccentHint').textContent, 'Dark custom uses the original accent of Dark.');
  assert.match(core.toastsEl.textContent, /Original accent restored from Dark\./);
  const style = dom.get('sidetone-theme-tokens').textContent;
  assert.match(style, /--focus-ring: #a78bfa;/, 'derived tokens return to the original Dark values');
});

test('selecting Light or a custom theme card updates the picker; Light also makes its own accent copy', async () => {
  reset();
  await themeUi.initThemeUi();
  card('light').click();
  await waitFor(() => core.state.lib.settings.themeId === 'light' && dom.document.documentElement.dataset.theme === 'light', 'Light chosen');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#5B3BD6', 'Light accent shown in picker');
  assert.equal(dom.get('themeAccent').value, '#5b3bd6');
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Changing the accent saves a copy of Light; Light itself stays unchanged.',
  );

  pick('#3366ff');
  await waitFor(() => core.state.lib.settings.themeId === 'user-light-custom', 'Light custom copy');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#3366FF', 'Light copy accent shown');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /color-scheme: light;/);
  assert.equal(card('user-light-custom').querySelector('.themeChoiceName').textContent, 'Light custom');
  assert.equal(dom.get('btnThemeAccentReset').disabled, false);
  assert.match(dom.get('themeAccentHint').textContent, /Saved in Light custom\. Based on Light/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset' && dom.document.documentElement.dataset.theme === 'user-sunset', 'Sunset chosen');
  await waitFor(() => dom.get('themeAccentValue').textContent === '#D97757', 'Sunset accent shown in picker');
  assert.equal(dom.get('themeAccent').value, '#d97757');
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Changing the accent saves a copy of Sunset; Sunset itself stays unchanged.',
  );
});

test('the native picker previews the accent live and commits on change', async () => {
  reset();
  await themeUi.initThemeUi();
  const input = dom.get('themeAccent');
  const layer = () => dom.get('sidetone-theme-tokens').textContent;
  const initialLayer = layer();
  const initialValue = dom.get('themeAccentValue').textContent;

  input.value = '#ff8800';
  input.dispatch('input');
  assert.deepEqual(calls.setAccent, [], 'input while the picker is open writes nothing');
  assert.equal(core.state.lib.settings.themeId, 'dark', 'selection does not change while previewing');
  assert.match(layer(), /--accent: #ff8800;/, 'accent updates on screen while the picker is open');
  assert.equal(dom.get('themeAccentValue').textContent, '#FF8800');

  // Closing the native picker with Cancel restores the saved accent and label.
  input.dispatch('cancel');
  assert.equal(layer(), initialLayer, 'Cancel restores the saved theme layer');
  assert.equal(dom.get('themeAccentValue').textContent, initialValue);
  assert.deepEqual(calls.setAccent, []);

  input.value = '#ff8800';
  input.dispatch('input');
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.deepEqual(calls.setAccent, [], 'input while dragging does not write mid-picker');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  input.dispatch('change');
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-dark-custom' && dom.document.documentElement.dataset.theme === 'user-dark-custom',
    'change commits the accent',
  );
  assert.deepEqual(calls.setAccent, ['#ff8800']);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #ff8800;/);
  assert.match(core.toastsEl.textContent, /Accent saved in Dark custom\./);
});

test('an invalid colour does not call the backend and shows a clear message', async () => {
  reset();
  await themeUi.initThemeUi();
  pick('not-a-colour');
  await waitFor(() => /Could not save accent: accent must be a #rrggbb colour\./.test(core.toastsEl.textContent), 'invalid colour toast');
  assert.deepEqual(calls.setAccent, []);
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.get('themeAccent').value, '#6f4bf0', 'the input returns to the current accent');
});

test('a failed accent save keeps the current theme and shows the clean error message', async () => {
  reset();
  await themeUi.initThemeUi();
  failNextSet = true;
  pick('#00a86b');
  await waitFor(() => /Could not save accent: disk full/.test(core.toastsEl.textContent), 'save error toast');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(card('dark').getAttribute('aria-checked'), 'true');
  assert.equal(card('user-dark-custom'), null);
  assert.equal(dom.get('themeAccent').value, '#6f4bf0');
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
});

test('a failed reset keeps the accent copy and shows the clean error message', async () => {
  reset();
  await themeUi.initThemeUi();
  pick('#00a86b');
  await waitFor(() => core.state.lib.settings.themeId === 'user-dark-custom', 'copy created');
  await waitFor(() => !dom.get('btnThemeAccentReset').disabled, 'reset enabled');
  failNextReset = true;
  dom.get('btnThemeAccentReset').click();
  await waitFor(() => /Could not restore original accent: disk full/.test(core.toastsEl.textContent), 'reset error toast');
  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-dark-custom');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #00a86b;/);
  assert.equal(dom.get('themeAccentValue').textContent, '#00A86B');
  assert.equal(dom.get('btnThemeAccentReset').disabled, false);
});

test('accent controls are disabled with an English hint when theme.css locks the accent', async () => {
  reset();
  themeData.get('dark').accentLocked = true;
  await themeUi.initThemeUi();
  assert.equal(dom.get('themeAccent').disabled, true);
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Dark sets its accent in theme.css, so it cannot be changed here.',
  );
  pick('#123456');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(calls.setAccent, [], 'a locked accent never calls setAccent');
  assert.equal(core.state.lib.settings.themeId, 'dark');
});

test('card clicks are ignored while an accent save is in flight', async () => {
  reset();
  const originalSetAccent = window.api.setThemeAccent;
  try {
    await themeUi.initThemeUi();
    let release;
    window.api.setThemeAccent = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    pick('#123456');
    await waitFor(() => typeof release === 'function', 'accent request started');
    assert.equal(dom.get('themeAccent').disabled, true);
    card('light').click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(calls.setActive, [], 'card click waits for the accent save');
    assert.equal(core.state.lib.settings.themeId, 'dark');
    release(payloadFor('dark'));
    await waitFor(() => dom.get('themeAccent').disabled === false, 'accent controls enabled again');
    assert.match(core.toastsEl.textContent, /Accent saved/);
  } finally {
    window.api.setThemeAccent = originalSetAccent;
  }
});

test('accent controls show a custom CSS snippet hint when a snippet locks the accent', async () => {
  reset();
  themeData.get('dark').accentLocked = true;
  themeData.get('dark').accentLockSource = 'snippet';
  await themeUi.initThemeUi();
  assert.equal(dom.get('themeAccent').disabled, true);
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(
    dom.get('themeAccentHint').textContent,
    'Dark sets its accent in a custom CSS snippet, so it cannot be changed here.',
  );
  pick('#123456');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(calls.setAccent, [], 'a snippet-locked accent never calls setAccent');
});

test('accent controls show the effective contrast warning and hide it when contrast is fine', async () => {
  reset();
  const original = window.api.getThemeAccent;
  const warning = 'Contrast warning: text on the accent colour has 1.92:1 contrast. Aim for at least 2:1. You can still save.';
  window.api.getThemeAccent = async () => ({
    ...infoFor(),
    accentLocked: true,
    accentLockSource: 'snippet',
    contrastWarning: warning,
  });
  try {
    await themeUi.initThemeUi();
    assert.equal(dom.get('themeAccentWarning').hidden, false);
    assert.equal(dom.get('themeAccentWarning').textContent, warning);
    window.api.getThemeAccent = original;
    reset();
    await themeUi.initThemeUi();
    assert.equal(dom.get('themeAccentWarning').hidden, true);
    assert.equal(dom.get('themeAccentWarning').textContent, '');
  } finally {
    window.api.getThemeAccent = original;
  }
});
