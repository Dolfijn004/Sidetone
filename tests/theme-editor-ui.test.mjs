// Full-page theme colour editor: 71 tokens in seven collapsible groups, search
// by name and hex, accent swatches, per-colour reset, reset all confirmation,
// live preview, contrast warning, built-in copy vs custom edit, save errors,
// cancel/Escape rollback and focus returning to the theme card list.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const {
  THEMES,
  COLOR_TOKENS,
  CORE_COLOR_TOKENS,
  getTheme,
  themeCssFor,
  themeSummaryFor,
} = require('../dist/src/shared/themes.js');
const { editorValueHex, editorPickerHex } = require('../dist/src/shared/theme-editor.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const DARK = THEMES.find((theme) => theme.id === 'dark');
const GROUP_LABELS = ['Core colours', 'Surfaces & lines', 'Text & icons', 'Feedback', 'Deck', 'Pads & collection', 'Effects & shadows'];
const GROUP_COUNTS = [16, 8, 9, 10, 19, 4, 5];
const CUSTOM_CORE = {
  '--bg': '#101418',
  '--sidebar': '#151a20',
  '--surface': '#1b222a',
  '--surface-2': '#242c36',
  '--surface-3': '#303a47',
  '--text': '#eef2f7',
  '--muted': '#9aa7b8',
  '--line': '#3a4655',
  '--accent': '#d97757',
  '--accent-soft': '#35201a',
  '--accent-text': '#ffb199',
  '--danger': '#ff6b81',
  '--danger-soft': '#331820',
  '--ok': '#4fd1a5',
  '--ok-soft': '#122b24',
  '--warn': '#ffc453',
};
const CUSTOM = {
  id: 'user-sunset',
  name: 'Sunset',
  description: 'Warm dark colours.',
  base: 'dark',
  source: 'user',
  swatches: {
    '--bg': CUSTOM_CORE['--bg'],
    '--surface': CUSTOM_CORE['--surface'],
    '--accent': CUSTOM_CORE['--accent'],
    '--ok': CUSTOM_CORE['--ok'],
    '--text': CUSTOM_CORE['--text'],
  },
};

let listResult = [...BUILTINS, CUSTOM];
let activeId = 'dark';
let customData = {
  id: CUSTOM.id,
  name: CUSTOM.name,
  description: CUSTOM.description,
  base: 'dark',
  tokens: { ...CUSTOM_CORE, '--surface-raised': '#222222' },
  themeCss: '',
};
let nextSaveError = null;
let saveGate = null;
let cssSnippet = null;
const calls = { list: 0, getActive: 0, getEditor: [], save: [] };

function allValuesFor(tokens, baseTokens) {
  return Object.fromEntries(
    COLOR_TOKENS.map((token) => {
      const baseFallback = editorValueHex(baseTokens[token] ?? '', '#000000');
      return [token, editorValueHex(tokens[token] ?? baseFallback, baseFallback)];
    }),
  );
}

function payloadFor(id) {
  if (id === customData.id) {
    const base = getTheme(customData.base);
    const tokenCss = themeCssFor(customData.base, { ...base.tokens, ...customData.tokens });
    return {
      id: customData.id,
      css: customData.themeCss ? `${tokenCss}\n${customData.themeCss}` : tokenCss,
    };
  }
  const theme = THEMES.find((entry) => entry.id === id) ?? DARK;
  return { id: theme.id, css: themeCssFor(theme.base, theme.tokens) };
}

function editorInfoFor(id) {
  const builtIn = THEMES.find((theme) => theme.id === id);
  if (builtIn) {
    const baseTheme = getTheme(builtIn.base);
    return {
      themeId: builtIn.id,
      source: 'built-in',
      name: builtIn.name,
      description: builtIn.description,
      base: builtIn.base,
      baseName: baseTheme.name,
      copyName: `${builtIn.name} custom`,
      values: allValuesFor(builtIn.tokens, baseTheme.tokens),
      baseValues: allValuesFor(baseTheme.tokens, baseTheme.tokens),
      overrides: {},
    };
  }
  if (id === customData.id) {
    const baseTheme = getTheme(customData.base);
    return {
      themeId: customData.id,
      source: 'user',
      name: customData.name,
      description: customData.description,
      base: customData.base,
      baseName: baseTheme.name,
      copyName: customData.name,
      values: allValuesFor(customData.tokens, baseTheme.tokens),
      baseValues: allValuesFor(baseTheme.tokens, baseTheme.tokens),
      overrides: { ...customData.tokens },
      ...(customData.themeCss ? { themeCss: customData.themeCss } : {}),
    };
  }
  throw new Error('This theme no longer exists.');
}

const dom = installAppDom({
  api: {
    platform: 'win32',
    listThemes: async () => {
      calls.list += 1;
      return listResult;
    },
    getActiveTheme: async () => {
      calls.getActive += 1;
      return payloadFor(activeId);
    },
    setActiveTheme: async (id) => {
      activeId = id;
      return payloadFor(activeId);
    },
    getThemeEditor: async (id) => {
      calls.getEditor.push(id);
      return editorInfoFor(id);
    },
    saveThemeEditor: async (request) => {
      calls.save.push(request);
      if (saveGate) await saveGate;
      if (nextSaveError) throw nextSaveError;
      const builtIn = THEMES.find((theme) => theme.id === request.themeId);
      if (builtIn) {
        const id = `user-${builtIn.id}-custom`;
        const name = `${builtIn.name} custom`;
        const description = `Custom theme based on ${builtIn.name}.`;
        const summary = {
          id,
          name,
          description,
          base: builtIn.base,
          source: 'user',
          swatches: {
            '--bg': request.tokens['--bg'],
            '--surface': request.tokens['--surface'],
            '--accent': request.tokens['--accent'],
            '--ok': request.tokens['--ok'],
            '--text': request.tokens['--text'],
          },
        };
        listResult = [...listResult.filter((theme) => theme.id !== id), summary];
        customData = {
          id,
          name,
          description,
          base: builtIn.base,
          tokens: { ...request.tokens },
        };
        activeId = id;
        return {
          id,
          name,
          description,
          created: true,
          active: {
            id,
            css: themeCssFor(builtIn.base, {
              ...getTheme(builtIn.base).tokens,
              ...request.tokens,
            }),
          },
        };
      }
      const index = listResult.findIndex((theme) => theme.id === request.themeId);
      if (index < 0) throw new Error('This theme no longer exists.');
      const name = request.name ?? listResult[index].name;
      const description = request.description ?? listResult[index].description;
      const changed = Array.isArray(request.changedTokens) ? request.changedTokens : CORE_COLOR_TOKENS;
      const nextTokens = { ...customData.tokens };
      for (const token of changed) nextTokens[token] = request.tokens[token];
      customData = {
        ...customData,
        name,
        description,
        tokens: nextTokens,
      };
      listResult = listResult.map((theme, at) =>
        at === index ? { ...theme, name, description, swatches: { ...theme.swatches, '--bg': nextTokens['--bg'] } } : theme,
      );
      activeId = request.themeId;
      return {
        id: request.themeId,
        name,
        description,
        created: false,
        active: {
          id: request.themeId,
          css: themeCssFor(customData.base, {
            ...getTheme(customData.base).tokens,
            ...customData.tokens,
          }),
        },
      };
    },
    listThemeCss: async (themeId) => {
      const active = cssSnippet && cssSnippet.themeId === themeId ? cssSnippet : null;
      return {
        themeId,
        snippets: active ? [{ file: active.file, name: active.name, themeId, enabled: active.enabled }] : [],
        activeFile: active ? active.file : null,
      };
    },
    loadThemeCss: async (themeId, file) => {
      if (!cssSnippet || cssSnippet.file !== file) throw new Error('Snippet not found.');
      return { ...cssSnippet, themeId };
    },
    saveThemeCss: async () => {
      throw new Error('Not available in this test.');
    },
    renameThemeCss: async () => {
      throw new Error('Not available in this test.');
    },
    setThemeCssEnabled: async () => {
      throw new Error('Not available in this test.');
    },
    deleteThemeCss: async () => {
      throw new Error('Not available in this test.');
    },
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function reset() {
  listResult = [...BUILTINS, CUSTOM];
  activeId = 'dark';
  cssSnippet = null;
  customData = {
    id: CUSTOM.id,
    name: CUSTOM.name,
    description: CUSTOM.description,
    base: 'dark',
    tokens: { ...CUSTOM_CORE, '--surface-raised': '#222222' },
    themeCss: '',
  };
  nextSaveError = null;
  saveGate = null;
  calls.list = 0;
  calls.getActive = 0;
  calls.getEditor.length = 0;
  calls.save.length = 0;
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: 'dark' },
  };
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
  dom.document.documentElement.dataset.theme = '';
  dom.get('sidetone-theme-tokens').textContent = '';
  dom.get('themeEditorGroups').replaceChildren();
  dom.get('themeEditorSwatches').replaceChildren();
  dom.get('themeEditorStatus').textContent = '';
  dom.get('themeEditorWarning').textContent = '';
  dom.get('themeEditorWarning').hidden = true;
  dom.get('themeEditorCssNotice').textContent = '';
  dom.get('themeEditorCssNotice').hidden = true;
  dom.get('themeEditorDirty').hidden = true;
  dom.get('themeEditorNote').textContent = '';
  dom.get('themeEditorTitle').textContent = '';
  dom.get('themeEditorName').value = '';
  dom.get('themeEditorDescription').value = '';
  dom.get('themeColourSearch').value = '';
  dom.get('themeColourEmpty').hidden = true;
  const fields = dom.get('themeEditorFields');
  fields.hidden = false;
  const main = dom.get('themePageMain');
  main.hidden = false;
  const page = dom.get('themeEditorPage');
  page.hidden = true;
  dom.get('btnThemeEditorSave').disabled = false;
  dom.get('btnThemeEditorCancel').disabled = false;
  dom.get('btnThemeEditorBack').disabled = false;
  dom.get('btnThemeEditorResetAll').disabled = false;
  const dialog = dom.get('themeEditorResetDialog');
  dialog.open = false;
  const unsavedDialog = dom.get('themeEditorUnsavedDialog');
  unsavedDialog.open = false;
  dom.get('themeEditorUnsavedText').textContent = '';
  dom.get('themeCssUnsavedDialog').open = false;
  core.setView('sounds');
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

function row(token) {
  return dom.get('themeEditorGroups').querySelector(`.themeEditorRow[data-token="${token}"]`);
}

function tokenInputs(token) {
  const element = row(token);
  assert.ok(element, `row exists for ${token}`);
  return {
    color: element.querySelector('.themeEditorColor'),
    hex: element.querySelector('.themeEditorHex'),
    reset: element.querySelector('.themeEditorReset'),
    error: element.querySelector('.themeEditorTokenError'),
  };
}

function groupElement(index) {
  return dom.get('themeEditorGroups').querySelectorAll('.themeEditorGroup')[index];
}

function setSearch(value) {
  const search = dom.get('themeColourSearch');
  search.value = value;
  search.dispatch('input');
}

function pressEscape() {
  return dom.window.dispatch('keydown', { key: 'Escape' });
}

async function openEditor() {
  dom.get('btnThemeEdit').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor page open');
}

/** Simulate a click on a sidebar panel item while the editor is open. */
function clickSidebarNav(id, view) {
  const nav = dom.get(id);
  nav.setAttribute('data-view', view);
  nav.setAttribute('class', 'navItem');
  const event = dom.window.dispatch('click', {
    target: { closest: (selector) => (selector === '.sideNav .navItem' ? nav : null) },
  });
  return { event, nav };
}

test('Edit theme opens the full-page editor with 71 colours in seven collapsible groups', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('btnThemeEdit').disabled, false);
  assert.match(dom.get('btnThemeEdit').title, /Edit "Dark" \(saves a custom copy\)/);

  await openEditor();
  assert.equal(calls.getEditor.at(-1), 'dark');
  assert.equal(dom.get('themePageMain').hidden, true);
  assert.equal(dom.get('themeEditorPage').hidden, false);
  assert.equal(dom.get('themeEditorTitle').textContent, 'Edit Dark');
  assert.match(dom.get('themeEditorNote').textContent, /creates a custom copy named "Dark custom"/);
  assert.match(dom.get('themeEditorNote').textContent, /keep their saved values/);
  assert.equal(dom.get('themeEditorName').disabled, true);
  assert.equal(dom.get('themeEditorDescription').disabled, true);
  assert.equal(dom.get('themeEditorName').value, 'Dark');
  assert.equal(dom.get('themeEditorFields').hidden, true);

  const groups = [...dom.get('themeEditorGroups').querySelectorAll('.themeEditorGroup')];
  assert.deepEqual(
    groups.map((group) => group.querySelector('.themeEditorGroupLabel').textContent),
    GROUP_LABELS,
  );
  assert.deepEqual(
    groups.map((group) => group.querySelector('.themeEditorGroupCount').textContent),
    GROUP_COUNTS.map(String),
  );
  const rows = dom.get('themeEditorGroups').querySelectorAll('.themeEditorRow');
  assert.equal(rows.length, 71);

  const toggles = groups.map((group) => group.querySelector('.themeEditorGroupToggle'));
  assert.equal(toggles[0].getAttribute('aria-expanded'), 'true', 'Core colours starts open');
  assert.equal(toggles[1].getAttribute('aria-expanded'), 'true', 'Surfaces & lines starts open');
  assert.equal(groupElement(0).querySelector('.themeEditorGroupBody').hidden, false);
  assert.equal(groupElement(2).querySelector('.themeEditorGroupBody').hidden, true);

  const bg = tokenInputs('--bg');
  assert.equal(bg.color.value, '#0b0d12');
  assert.equal(bg.hex.value, '#0b0d12');
  assert.equal(bg.reset.disabled, true, 'Dark already uses the base value');
  assert.match(bg.reset.title, /Reset Background to the Dark value/);
  assert.equal(dom.document.activeElement, bg.hex, 'first colour field gets initial focus');
  assert.equal(dom.get('themeColoursSummary').textContent, 'All 71 colours, grouped by part of the app');

  // A collapsed group opens and closes from its heading button.
  toggles[4].click();
  assert.equal(toggles[4].getAttribute('aria-expanded'), 'true');
  assert.equal(groupElement(4).querySelector('.themeEditorGroupBody').hidden, false);
  toggles[4].click();
  assert.equal(toggles[4].getAttribute('aria-expanded'), 'false');
  assert.equal(groupElement(4).querySelector('.themeEditorGroupBody').hidden, true);

  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () =>
      dom.get('themeEditorPage').hidden &&
      dom.get('themePageMain').hidden === false &&
      dom.document.activeElement === card('dark'),
    'cancel finish and focus return',
  );
  assert.equal(dom.document.activeElement, card('dark'), 'focus returns to the theme card list');
});

test('the editor previews changes live, warns on an edited built-in copy, resets per colour and rejects bad hex', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  const accent = tokenInputs('--accent');

  assert.equal(dom.get('themeEditorDirty').hidden, true);
  bg.color.value = '#123456';
  bg.color.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #123456;/);
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(bg.hex.value, '#123456');
  assert.equal(bg.reset.disabled, false);
  assert.equal(dom.get('themeEditorDirty').hidden, false);
  assert.equal(dom.get('themeEditorDirty').textContent, 'Unsaved changes.');
  assert.equal(
    dom.get('themeEditorWarning').hidden,
    true,
    'an untouched built-in never shows the contrast warning',
  );
  assert.equal(core.state.lib.settings.themeId, 'dark', 'preview does not change the saved selection');
  assert.equal(calls.save.length, 0, 'preview writes nothing');

  // Invalid hex is not applied; the preview keeps the last valid colour.
  bg.hex.value = '#zzzzzz';
  bg.hex.dispatch('input');
  assert.equal(bg.error.hidden, false);
  assert.equal(bg.error.textContent, 'Use a colour like #6f4bf0 or #6f4bf080.');
  assert.equal(bg.hex.getAttribute('aria-invalid'), 'true');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #123456;/);
  dom.get('btnThemeEditorSave').click();
  assert.match(dom.get('themeEditorStatus').textContent, /Fix Background \(--bg\) before saving\./);
  assert.equal(calls.save.length, 0, 'an invalid field blocks save');
  bg.hex.dispatch('change');
  assert.equal(bg.hex.value, '#123456', 'blur restores the last valid value');
  assert.equal(bg.error.hidden, true);
  assert.equal(bg.hex.getAttribute('aria-invalid'), null);

  // Hex input is applied while typing when valid.
  accent.hex.value = '#bbbbbb';
  accent.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #bbbbbb;/);
  assert.equal(accent.color.value, '#bbbbbb');
  assert.equal(
    dom.get('themeEditorWarning').hidden,
    false,
    'editing a built-in into a copy shows the contrast warning',
  );
  assert.match(dom.get('themeEditorWarning').textContent, /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\./);
  assert.match(dom.get('themeEditorWarning').textContent, /Aim for at least 2:1\. You can still save\.$/);
  assert.equal(dom.get('btnThemeEditorSave').disabled, false, 'the contrast warning does not block saving');

  // Reset restores the base theme value for any colour.
  bg.reset.click();
  assert.equal(bg.hex.value, '#0b0d12');
  assert.equal(bg.color.value, '#0b0d12');
  assert.equal(bg.reset.disabled, true);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);

  accent.reset.click();
  assert.equal(accent.hex.value, DARK.tokens['--accent']);
  assert.equal(dom.get('themeEditorWarning').hidden, true);

  const deckNav = tokenInputs('--deck-nav');
  const baseDeckNav = dom.get('themeEditorPage') && editorInfoFor('dark').baseValues['--deck-nav'];
  deckNav.hex.value = '#223344';
  deckNav.hex.dispatch('input');
  assert.equal(deckNav.reset.disabled, false);
  assert.equal(dom.get('themeEditorDirty').hidden, false);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-nav: #223344;/);
  deckNav.reset.click();
  assert.equal(deckNav.hex.value, baseDeckNav);
  assert.equal(deckNav.reset.disabled, true);
  assert.equal(dom.get('themeEditorDirty').hidden, true, 'all colours are back to the base values');

  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
});

test('an invalid hex keeps the editor dirty and asks before a panel switch discards it', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  assert.equal(dom.get('themeEditorDirty').hidden, true);
  bg.hex.value = '#zzzzzz';
  bg.hex.dispatch('input');
  assert.equal(dom.get('themeEditorDirty').hidden, false, 'an invalid hex counts as unsaved work');
  // Click a sidebar panel item the way the capture-phase guard receives it.
  clickSidebarNav('navDeck', 'deck');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'panel switch asks before discarding invalid text');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'editor stays open behind the prompt');
  dom.get('btnThemeEditorUnsavedCancel').click();
  await waitFor(() => !dom.get('themeEditorUnsavedDialog').open, 'Cancel closes the prompt');
  assert.equal(dom.get('themeEditorPage').hidden, false);
  bg.hex.dispatch('change');
  assert.equal(dom.get('themeEditorDirty').hidden, true, 'restoring the valid value clears the dirty mark');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'a clean editor closes without a prompt');
  assert.equal(dom.get('themeEditorUnsavedDialog').open, false);
});

test('a custom theme warns below 2:1, stays quiet around 2.5:1 and keeps saving possible', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  const accent = tokenInputs('--accent');
  assert.equal(dom.get('themeEditorWarning').hidden, true);

  // About 2.5:1 reads fine and shows no warning.
  accent.hex.value = '#a5a5a5';
  accent.hex.dispatch('input');
  assert.equal(dom.get('themeEditorWarning').hidden, true, 'contrast around 2.5:1 is accepted');

  // Below 2:1 warns in English and never blocks saving.
  accent.hex.value = '#bbbbbb';
  accent.hex.dispatch('input');
  assert.equal(dom.get('themeEditorWarning').hidden, false);
  assert.match(dom.get('themeEditorWarning').textContent, /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\./);
  assert.match(dom.get('themeEditorWarning').textContent, /Aim for at least 2:1\. You can still save\.$/);
  assert.equal(dom.get('themeEditorWarning').textContent.includes('niet'), false);
  assert.equal(dom.get('btnThemeEditorSave').disabled, false, 'the contrast warning does not block saving');

  accent.reset.click();
  assert.equal(dom.get('themeEditorWarning').hidden, true);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
});

test('opening a built-in keeps its own optional deck colours in the preview', async () => {
  reset();
  activeId = 'midnight';
  core.state.lib.settings.themeId = 'midnight';
  await themeUi.initThemeUi();
  await waitFor(() => card('midnight')?.classList.contains('active'));
  await openEditor();
  const midnight = THEMES.find((theme) => theme.id === 'midnight');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-nav: #3d6fe0;/, 'built-in optional colour is kept');
  assert.equal(tokenInputs('--deck-nav').hex.value, midnight.tokens['--deck-nav']);
  assert.equal(tokenInputs('--deck-nav').reset.disabled, true, 'Midnight starts at its own original value');
  tokenInputs('--deck-nav').hex.value = '#112233';
  tokenInputs('--deck-nav').hex.dispatch('change');
  assert.equal(tokenInputs('--deck-nav').reset.disabled, false);
  assert.match(tokenInputs('--deck-nav').reset.title, /Reset Deck navigation to the Midnight value/);
  tokenInputs('--deck-nav').reset.click();
  assert.equal(tokenInputs('--deck-nav').hex.value, midnight.tokens['--deck-nav'], 'Reset goes back to Midnight\'s own value');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-nav: #3d6fe0;/);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-nav: #3d6fe0;/, 'Cancel restores the built-in deck colour');
});

test('search filters by token name and by hex value and shows an empty state', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();

  setSearch('deck');
  assert.equal(dom.get('themeColoursSummary').textContent, '19 of 71 colours match');
  const visibleGroups = GROUP_LABELS.filter((_, index) => !groupElement(index).hidden);
  assert.deepEqual(visibleGroups, ['Deck']);
  const visibleRows = dom.get('themeEditorGroups').querySelectorAll('.themeEditorRow').filter((entry) => !entry.hidden);
  assert.equal(visibleRows.length, 19);
  assert.equal(groupElement(4).querySelector('.themeEditorGroupToggle').getAttribute('aria-expanded'), 'true');
  assert.equal(dom.get('themeColourEmpty').hidden, true);

  // Group headings still collapse matching groups while searching.
  groupElement(4).querySelector('.themeEditorGroupToggle').click();
  assert.equal(groupElement(4).querySelector('.themeEditorGroupBody').hidden, true);
  groupElement(4).querySelector('.themeEditorGroupToggle').click();

  setSearch('Favorite');
  assert.equal(dom.get('themeColoursSummary').textContent, '2 of 71 colours match');
  assert.deepEqual(
    GROUP_LABELS.filter((_, index) => !groupElement(index).hidden),
    ['Pads & collection'],
  );

  // Hex search matches the current value, including a preview draft.
  const bg = tokenInputs('--bg');
  bg.hex.value = '#123456';
  bg.hex.dispatch('input');
  setSearch('#123456');
  assert.equal(dom.get('themeColoursSummary').textContent, '1 of 71 colours match');
  assert.equal(row('--bg').hidden, false);
  assert.deepEqual(
    GROUP_LABELS.filter((_, index) => !groupElement(index).hidden),
    ['Core colours'],
  );

  setSearch('nothing-matches-this');
  assert.equal(dom.get('themeColourEmpty').hidden, false);
  assert.match(dom.get('themeColourEmpty').textContent, /Nothing matches|No colours match/);
  assert.equal(dom.get('themeColoursSummary').textContent, '0 of 71 colours match');

  setSearch('');
  assert.equal(dom.get('themeColoursSummary').textContent, 'All 71 colours, grouped by part of the app');
  assert.equal(dom.get('themeColourEmpty').hidden, true);
  assert.equal(GROUP_LABELS.filter((_, index) => !groupElement(index).hidden).length, 7);

  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
});

test('Reset and Reset all restore a built-in theme\'s own values and a custom theme\'s base values', async () => {
  reset();
  await themeUi.initThemeUi();
  card('midnight').click();
  await waitFor(
    () => activeId === 'midnight' && card('midnight').classList.contains('active') && !dom.get('btnThemeEdit').disabled,
    'Midnight chosen',
  );
  await openEditor();
  const midnight = editorInfoFor('midnight');
  const midBg = tokenInputs('--bg');
  const midDeck = tokenInputs('--deck-nav');
  assert.equal(midDeck.hex.value, midnight.values['--deck-nav']);
  assert.notEqual(midnight.values['--deck-nav'], DARK.tokens['--deck-nav']);
  midBg.hex.value = '#123456';
  midBg.hex.dispatch('input');
  midDeck.hex.value = '#223344';
  midDeck.hex.dispatch('input');
  dom.get('btnThemeEditorResetAll').click();
  assert.match(dom.get('themeEditorResetText').textContent, /resets all 71 colours to the Midnight values/);
  dom.get('btnThemeEditorResetConfirm').click();
  assert.equal(midBg.hex.value, midnight.values['--bg']);
  assert.equal(midDeck.hex.value, midnight.values['--deck-nav'], 'Midnight keeps its own Deck colour');
  assert.notEqual(midDeck.hex.value, DARK.tokens['--deck-nav']);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);

  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(
    () => activeId === 'user-sunset' && card('user-sunset').classList.contains('active') && !dom.get('btnThemeEdit').disabled,
    'Sunset chosen',
  );
  await openEditor();
  const base = editorInfoFor('user-sunset').baseValues;
  const custom = editorInfoFor('user-sunset').values;
  const bg = tokenInputs('--bg');
  const accent = tokenInputs('--accent');
  assert.equal(bg.hex.value, custom['--bg']);
  accent.hex.value = '#445566';
  accent.hex.dispatch('input');
  accent.reset.click();
  assert.equal(accent.hex.value, base['--accent'], 'Reset uses the Dark base value, not the custom value');
  bg.hex.value = '#123456';
  bg.hex.dispatch('input');
  dom.get('btnThemeEditorResetAll').click();
  assert.match(dom.get('themeEditorResetText').textContent, /resets all 71 colours to the Dark values/);
  dom.get('btnThemeEditorResetConfirm').click();
  assert.equal(bg.hex.value, base['--bg'], 'Reset all uses the base theme values');
  assert.notEqual(bg.hex.value, custom['--bg']);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
});

test('Edit theme shows a notice when an active Custom CSS snippet overrides its colours', async () => {
  reset();
  cssSnippet = {
    file: 'aurora.css',
    name: 'Aurora Harbor',
    themeId: 'dark',
    enabled: true,
    css: ':root { --accent: #00aaff; }',
  };
  await themeUi.initThemeUi();
  await waitFor(() => dom.get('themeCssText').value === cssSnippet.css, 'snippet loads');
  await openEditor();
  const notice = dom.get('themeEditorCssNotice');
  assert.equal(notice.hidden, false);
  assert.equal(
    notice.textContent,
    'Custom CSS snippet "Aurora Harbor" is on and overrides these colours. Turn it off or edit the snippet to see the colours you edit here.',
  );
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);

  reset();
  cssSnippet = {
    file: 'aurora.css',
    name: 'Aurora Harbor',
    themeId: 'dark',
    enabled: false,
    css: ':root { --accent: #00aaff; }',
  };
  await themeUi.initThemeUi();
  await waitFor(() => dom.get('themeCssText').value === cssSnippet.css, 'off snippet loads');
  await openEditor();
  assert.equal(notice.hidden, true, 'an off snippet does not show the override notice');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
});

test('accent swatches set the accent and Reset all colours asks for confirmation first', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();

  const bg = tokenInputs('--bg');
  const deckNav = tokenInputs('--deck-nav');
  bg.hex.value = '#123456';
  bg.hex.dispatch('input');
  deckNav.hex.value = '#223344';
  deckNav.hex.dispatch('input');

  const swatch = dom.get('themeEditorSwatches').querySelector('.themeEditorSwatch[data-hex="#2bb39a"]');
  assert.ok(swatch, 'teal accent swatch is shown');
  swatch.click();
  assert.equal(tokenInputs('--accent').hex.value, '#2bb39a');
  assert.equal(tokenInputs('--accent').color.value, '#2bb39a');
  assert.equal(swatch.getAttribute('aria-pressed'), 'true');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #2bb39a;/);
  assert.equal(dom.get('themeEditorDirty').hidden, false);

  dom.get('btnThemeEditorResetAll').click();
  const dialog = dom.get('themeEditorResetDialog');
  assert.equal(dialog.open, true, 'reset all opens a confirmation dialog');
  assert.match(dom.get('themeEditorResetText').textContent, /resets all 71 colours to the Dark values/);
  assert.match(dom.get('themeEditorResetText').textContent, /stays unchanged until you click Save/);
  dom.get('btnThemeEditorResetCancel').click();
  assert.equal(dialog.open, false);
  assert.equal(bg.hex.value, '#123456', 'cancelling reset all keeps the draft');

  dom.get('btnThemeEditorResetAll').click();
  assert.equal(dialog.open, true);
  dom.get('btnThemeEditorResetConfirm').click();
  assert.equal(dialog.open, false);
  assert.equal(bg.hex.value, DARK.tokens['--bg']);
  assert.equal(bg.reset.disabled, true);
  assert.equal(deckNav.hex.value, editorInfoFor('dark').baseValues['--deck-nav']);
  assert.equal(deckNav.reset.disabled, true);
  assert.equal(tokenInputs('--accent').hex.value, DARK.tokens['--accent']);
  assert.equal(swatch.getAttribute('aria-pressed'), 'false');
  assert.equal(dom.get('themeEditorDirty').hidden, true);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-nav: /);

  // Escape closes the reset dialog before it closes the editor.
  dom.get('btnThemeEditorResetAll').click();
  assert.equal(dialog.open, true);
  pressEscape();
  assert.equal(dialog.open, false);
  assert.equal(dom.get('themeEditorPage').hidden, false, 'first Escape only closes the confirmation');
  pressEscape();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('dark'),
    'second Escape closes the editor',
  );
});

test('translucent tokens show their alpha hex, reset to the base value and save the reset', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const rim = tokenInputs('--deck-rim');
  const baseRim = editorValueHex(DARK.tokens['--deck-rim']);
  assert.equal(rim.hex.value, baseRim);
  assert.match(rim.hex.value, /^#[0-9a-f]{8}$/);
  assert.notEqual(rim.hex.value, '#000000');
  assert.equal(rim.color.value, editorPickerHex(baseRim, DARK.tokens['--surface']));
  assert.equal(rim.reset.disabled, true, 'Dark already uses the base translucent value');

  rim.hex.value = '#abcdef12';
  rim.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-rim: #abcdef12;/);
  assert.equal(rim.reset.disabled, false);
  assert.equal(dom.get('themeEditorDirty').hidden, false);
  rim.reset.click();
  assert.equal(rim.hex.value, baseRim);
  assert.equal(rim.reset.disabled, true);
  assert.equal(dom.get('themeEditorDirty').hidden, true);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--deck-rim: rgba\(255, 255, 255, 0\.09\);/);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);

  // Reset after changing a translucent custom core colour saves the reset explicitly.
  reset();
  customData = { ...customData, tokens: { ...CUSTOM_CORE, '--bg': '#10141880' } };
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  const bg = tokenInputs('--bg');
  assert.equal(bg.hex.value, '#10141880');
  bg.hex.value = '#abcdef';
  bg.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #abcdef;/);
  bg.reset.click();
  assert.equal(bg.hex.value, DARK.tokens['--bg']);
  assert.equal(dom.get('themeEditorDirty').hidden, false, 'the reset differs from the saved translucent value');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && dom.get('themeEditorPage').hidden);
  assert.deepEqual(calls.save[0].changedTokens, ['--bg']);
  assert.equal(calls.save[0].tokens['--bg'], '#0b0d12');
  assert.equal(customData.tokens['--bg'], '#0b0d12', 'Reset replaces the translucent override with the base value');
});

test('an invalid colour in a collapsed or filtered group is revealed before Save', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const groups = dom.get('themeEditorGroups').querySelectorAll('.themeEditorGroup');
  const coreToggle = groups[0].querySelector('.themeEditorGroupToggle');
  coreToggle.click();
  assert.equal(coreToggle.getAttribute('aria-expanded'), 'false');
  setSearch('deck');
  assert.equal(groups[0].hidden, true, 'search hides the Core colours group');

  const bg = tokenInputs('--bg');
  bg.hex.value = '#zzzzzz';
  bg.hex.dispatch('input');
  dom.get('btnThemeEditorSave').click();
  assert.equal(calls.save.length, 0);
  assert.match(dom.get('themeEditorStatus').textContent, /Fix Background \(--bg\) before saving\./);
  assert.equal(dom.get('themeColourSearch').value, '', 'search clears so the row is visible');
  assert.equal(dom.get('themeColoursSummary').textContent, 'All 71 colours, grouped by part of the app');
  assert.equal(coreToggle.getAttribute('aria-expanded'), 'true', 'the group expands again');
  assert.equal(groups[0].hidden, false);
  assert.equal(groups[0].querySelector('.themeEditorGroupBody').hidden, false);
  assert.equal(bg.error.hidden, false);
  assert.equal(dom.document.activeElement, bg.hex, 'focus moves to the revealed hex field');

  bg.hex.value = '#112233';
  bg.hex.dispatch('input');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden);
});

test('saving a built-in creates a custom copy, applies it, refreshes cards and returns focus', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#112233';
  bg.hex.dispatch('input');

  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && dom.get('themeEditorPage').hidden);
  const request = calls.save[0];
  assert.equal(request.themeId, 'dark');
  assert.equal('name' in request, false, 'built-in name stays fixed');
  assert.equal('description' in request, false);
  assert.deepEqual(Object.keys(request.tokens).sort(), [...COLOR_TOKENS].sort());
  assert.deepEqual(request.changedTokens, ['--bg'], 'only the changed colour is marked for saving');
  assert.equal(request.tokens['--bg'], '#112233');

  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-dark-custom');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #112233;/);
  assert.ok(card('user-dark-custom'), 'the refreshed list shows the custom copy');
  assert.equal(core.toastsEl.textContent, 'Theme "Dark custom" created.');
  assert.equal(dom.document.activeElement, card('user-dark-custom'), 'focus returns to the new active card');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Dark custom"/);
  assert.equal(dom.get('btnThemeEdit').disabled, false, 'the editor button is usable again after save');
});

test('editing a custom theme changes its name, description and colours in place', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  assert.match(dom.get('btnThemeEdit').title, /Edit "Sunset"/);
  await openEditor();
  assert.equal(calls.getEditor.at(-1), 'user-sunset');
  assert.equal(dom.get('themePageMain').hidden, true);
  assert.equal(dom.get('themeEditorFields').hidden, false);
  assert.equal(dom.get('themeEditorName').disabled, false);
  assert.equal(dom.get('themeEditorDescription').disabled, false);
  assert.equal(dom.get('themeEditorName').value, 'Sunset');
  assert.equal(dom.get('themeEditorDescription').value, 'Warm dark colours.');
  assert.match(dom.get('themeEditorNote').textContent, /Editing "Sunset" in place/);
  assert.match(dom.get('themeEditorNote').textContent, /keep their saved values/);
  assert.match(dom.get('themeEditorPreviewMeta').textContent, /Custom theme · based on Dark/);
  assert.equal(dom.document.activeElement, dom.get('themeEditorName'));

  dom.get('themeEditorName').value = 'Sunset Glow';
  dom.get('themeEditorName').dispatch('input');
  dom.get('themeEditorDescription').value = 'Warm evening colours.';
  dom.get('themeEditorDescription').dispatch('input');
  assert.equal(dom.get('themeEditorPreviewName').textContent, 'Sunset Glow');
  assert.equal(dom.get('themeEditorDirty').hidden, false);
  const surface = tokenInputs('--surface');
  surface.color.value = '#202020';
  surface.color.dispatch('input');
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && dom.get('themeEditorPage').hidden);
  assert.equal(calls.save[0].themeId, 'user-sunset');
  assert.equal(calls.save[0].name, 'Sunset Glow');
  assert.equal(calls.save[0].description, 'Warm evening colours.');
  assert.equal(calls.save[0].tokens['--surface'], '#202020');
  assert.deepEqual(calls.save[0].changedTokens.sort(), ['--surface']);
  assert.equal(core.toastsEl.textContent, 'Theme "Sunset Glow" saved.');
  assert.ok(card('user-sunset').querySelector('.themeChoiceName').textContent === 'Sunset Glow');
  assert.equal(dom.document.activeElement, card('user-sunset'));
});

test('Cancel, Back and Escape roll back preview changes and return focus to the theme list', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#abcdef';
  bg.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #abcdef;/);
  assert.equal(calls.save.length, 0);

  const getActiveBeforeCancel = calls.getActive;
  const event = pressEscape();
  assert.equal(event.defaultPrevented, true, 'Escape is handled by the editor');
  await waitFor(
    () =>
      dom.get('themeEditorPage').hidden &&
      dom.document.activeElement === card('user-sunset') &&
      /--bg: #101418;/.test(dom.get('sidetone-theme-tokens').textContent),
    'Escape restore finished',
  );
  assert.equal(calls.getActive, getActiveBeforeCancel, 'Cancel restores the snapshot without a main round trip');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(core.state.lib.settings.themeId, 'user-sunset');
  assert.equal(calls.save.length, 0);
  assert.equal(dom.document.activeElement, card('user-sunset'));
  assert.equal(dom.get('themePageMain').hidden, false);

  // Reopening starts from the saved values, not the cancelled draft.
  await openEditor();
  assert.equal(tokenInputs('--bg').hex.value, '#101418');
  dom.get('btnThemeEditorBack').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('user-sunset'),
    'Back button cancel finished',
  );
});

test('save errors keep the editor page open with English text and allow retry or cancel', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#334455';
  bg.hex.dispatch('input');
  nextSaveError = new Error(
    "Error invoking remote method 'themes:saveEditor': ThemeManagementError: Theme limit reached: you can keep at most 200 custom themes. Nothing was changed.",
  );
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => /Could not save theme: Theme limit reached/.test(dom.get('themeEditorStatus').textContent));
  assert.equal(dom.get('themeEditorPage').hidden, false);
  assert.match(core.toastsEl.textContent, /Could not save theme: Theme limit reached/);
  assert.equal(dom.get('btnThemeEditorSave').disabled, false, 'save is usable again');
  assert.equal(dom.document.activeElement, dom.get('btnThemeEditorSave'), 'focus returns to Save after a failed save');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #334455;/, 'draft preview stays visible');

  nextSaveError = null;
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('dark'),
    'cancel after save error finished',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  assert.equal(dom.document.activeElement, card('dark'));

  // A custom theme with an empty name is caught before saving.
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  dom.get('themeEditorName').value = '   ';
  dom.get('btnThemeEditorSave').click();
  assert.match(dom.get('themeEditorStatus').textContent, /Enter a theme name\./);
  assert.equal(calls.save.length, 0);
  assert.equal(dom.get('themeEditorPage').hidden, false);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('user-sunset'),
    'cancel after empty name finished',
  );
});

test('editing an opaque colour keeps untouched translucent core colours', async () => {
  reset();
  customData = { ...customData, tokens: { ...CUSTOM_CORE, '--bg': '#10141880' } };
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  const bg = tokenInputs('--bg');
  assert.equal(bg.hex.value, '#10141880', 'the translucent value keeps its alpha in the hex field');
  assert.equal(bg.color.value, editorPickerHex('#10141880', '#1b222a'), 'the colour picker composites it over the surface');
  const surface = tokenInputs('--surface');
  surface.hex.value = '#202020';
  surface.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #10141880;/, 'preview keeps the saved translucent background');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--surface: #202020;/, 'preview applies the changed colour');

  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && dom.get('themeEditorPage').hidden);
  assert.deepEqual(calls.save[0].changedTokens, ['--surface']);
  assert.equal(customData.tokens['--bg'], '#10141880', 'untouched translucent colour survives saving');
  assert.equal(customData.tokens['--surface'], '#202020');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #10141880;/);
});

test('while saving, controls lock and a second save or Escape cannot start another write', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#112233';
  bg.hex.dispatch('input');
  let release;
  saveGate = new Promise((resolve) => {
    release = resolve;
  });
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1);
  assert.equal(dom.get('btnThemeEditorSave').disabled, true);
  assert.equal(dom.get('btnThemeEditorCancel').disabled, true);
  assert.equal(dom.get('btnThemeEditorBack').disabled, true);
  assert.equal(dom.get('btnThemeEditorResetAll').disabled, true);
  assert.equal(dom.get('themeColourSearch').disabled, true);
  assert.equal(bg.hex.disabled, true);
  dom.get('btnThemeEditorSave').click();
  const event = pressEscape();
  assert.equal(event.defaultPrevented, false, 'Escape is ignored while saving');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'Escape cannot close the page during a save');
  assert.equal(calls.save.length, 1, 'a second save click does nothing');

  release();
  saveGate = null;
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('user-dark-custom'),
    'save finish',
  );
  assert.equal(calls.save.length, 1);
});

test('the editor cannot open while an accent save is in flight', async () => {
  reset();
  const originalGet = window.api.getThemeAccent;
  const originalSet = window.api.setThemeAccent;
  try {
    await themeUi.initThemeUi();
    let release;
    window.api.setThemeAccent = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const accentInput = dom.get('themeAccent');
    accentInput.value = '#123456';
    accentInput.dispatch('change');
    assert.equal(dom.get('btnThemeEdit').disabled, true, 'Edit is disabled while the accent save runs');
    dom.get('btnThemeEdit').click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(dom.get('themeEditorPage').hidden, true);
    assert.equal(calls.getEditor.length, 0, 'the editor does not open during an accent save');
    release(payloadFor('dark'));
    await waitFor(() => dom.get('btnThemeEdit').disabled === false, 'Edit is usable after the accent save');
  } finally {
    window.api.getThemeAccent = originalGet;
    window.api.setThemeAccent = originalSet;
    await themeUi.initThemeUi();
  }
});

test('preview keeps a folder theme theme.css over the draft colours and Cancel restores it', async () => {
  reset();
  const folderCss = '/* Folder CSS */\n:root {\n  --bg: #222222;\n}\n';
  customData = { ...customData, themeCss: folderCss };
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #222222;/, 'preview starts with theme.css applied');
  assert.equal(dom.get('themeEditorPreviewMock').style.backgroundColor, '#222222', 'preview card follows theme.css');
  const surface = tokenInputs('--surface');
  surface.hex.value = '#202020';
  surface.hex.dispatch('input');
  const preview = dom.get('sidetone-theme-tokens').textContent;
  assert.match(preview, /--surface: #202020;/, 'draft colour is previewed');
  assert.match(preview, /\/\* Folder CSS \*\//, 'theme.css stays after the draft colours');
  assert.ok(preview.indexOf('--surface: #202020;') < preview.indexOf('/* Folder CSS */'));
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('user-sunset'),
    'cancel finish',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /\/\* Folder CSS \*\//, 'cancel restores theme.css');
});

test('editing the active theme keeps its loose CSS layer visible until Cancel restores it', async () => {
  reset();
  await themeUi.initThemeUi();
  const layerCss = ':root {\n  --bg: #151018;\n}\n';
  let layer = dom.document.getElementById('sidetone-theme-custom-css');
  layer.textContent = layerCss;
  try {
    dom.get('btnThemeEdit').click();
    await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens for the active theme');
    assert.equal(dom.document.documentElement.dataset.theme, 'dark');
    assert.equal(dom.document.getElementById('sidetone-theme-custom-css')?.textContent, layerCss, 'the active loose CSS layer stays visible');
    const surface = tokenInputs('--surface');
    surface.hex.value = '#202020';
    surface.hex.dispatch('input');
    assert.match(dom.get('sidetone-theme-tokens').textContent, /--surface: #202020;/, 'draft colour is previewed');
    assert.equal(dom.document.getElementById('sidetone-theme-custom-css')?.textContent, layerCss);
    dom.get('btnThemeEditorCancel').click();
    await waitFor(
      () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('dark'),
      'editor cancelled',
    );
    assert.equal(dom.document.documentElement.dataset.theme, 'dark');
    layer = dom.document.getElementById('sidetone-theme-custom-css');
    assert.equal(layer?.textContent, layerCss, 'Cancel puts the active loose CSS layer back');
  } finally {
    const leftover = dom.document.getElementById('sidetone-theme-custom-css');
    if (leftover) leftover.textContent = '';
  }
});

test('the contrast warning follows theme.css overrides instead of the stored tokens', async () => {
  reset();
  customData = {
    ...customData,
    tokens: { ...CUSTOM_CORE, '--accent': '#6f4bf0' },
    themeCss: '/* Folder CSS */\n:root {\n  --accent: #bbbbbb;\n}\n',
  };
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  assert.equal(dom.get('themeEditorWarning').hidden, false, 'theme.css accent triggers the warning');
  assert.match(dom.get('themeEditorWarning').textContent, /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\./);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #bbbbbb;/);
  assert.equal(
    dom.get('themeEditorSwatches').querySelector('.themeEditorSwatch[aria-pressed="true"]'),
    null,
    'no preset swatch is marked for a theme.css accent',
  );
  const accent = tokenInputs('--accent');
  accent.hex.value = '#000000';
  accent.hex.dispatch('input');
  assert.equal(dom.get('themeEditorWarning').hidden, false, 'theme.css still wins over the edited accent');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #000000;[\s\S]*--accent: #bbbbbb;/);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('user-sunset'),
    'cancel finish',
  );
});

test('the editor button is disabled with an English title when editing is unavailable', async () => {
  reset();
  const getEditor = window.api.getThemeEditor;
  const saveEditor = window.api.saveThemeEditor;
  window.api.getThemeEditor = undefined;
  window.api.saveThemeEditor = undefined;
  try {
    await themeUi.initThemeUi();
    assert.equal(dom.get('btnThemeEdit').disabled, true);
    assert.equal(dom.get('btnThemeEdit').title, 'Theme editing is not available right now.');
  } finally {
    window.api.getThemeEditor = getEditor;
    window.api.saveThemeEditor = saveEditor;
    await themeUi.initThemeUi();
  }
  assert.equal(dom.get('btnThemeEdit').disabled, false);
});

test('switching to another panel from Edit theme asks about unsaved changes and stays on Cancel', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#123456';
  bg.hex.dispatch('input');
  assert.equal(dom.get('themeEditorDirty').hidden, false);

  const { event } = clickSidebarNav('navSettings', 'settings');
  assert.equal(event.defaultPrevented, true, 'the sidebar click is handled by the editor guard');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'unsaved theme prompt');
  assert.equal(core.state.view, 'themes', 'the panel does not switch before the answer');
  assert.equal(dom.get('themeEditorPage').hidden, false);
  assert.equal(
    dom.get('themeEditorUnsavedText').textContent,
    'Save your unsaved changes to "Dark" before switching panels?',
  );
  assert.equal(dom.document.activeElement, dom.get('btnThemeEditorUnsavedCancel'), 'Cancel starts focused');

  dom.get('btnThemeEditorUnsavedCancel').click();
  await waitFor(() => !dom.get('themeEditorUnsavedDialog').open, 'Cancel closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(core.state.view, 'themes', 'Cancel stays on Edit theme');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'the editor page stays open');
  assert.equal(tokenInputs('--bg').hex.value, '#123456', 'the draft colour stays intact');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #123456;/);
  assert.equal(calls.save.length, 0, 'Cancel saves nothing');

  // Escape in the prompt also keeps editing instead of closing the editor.
  clickSidebarNav('navSettings', 'settings');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'prompt reopens');
  pressEscape();
  await waitFor(() => !dom.get('themeEditorUnsavedDialog').open, 'Escape closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(core.state.view, 'themes');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'Escape in the prompt keeps editing');
  assert.equal(tokenInputs('--bg').hex.value, '#123456');

  clickSidebarNav('navSettings', 'settings');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'prompt reopens for discard');
  dom.get('btnThemeEditorUnsavedDiscard').click();
  await waitFor(
    () =>
      core.state.view === 'settings' &&
      dom.get('themeEditorPage').hidden &&
      dom.get('themePageMain').hidden === false,
    'Discard closes the editor and switches panel',
  );
  assert.equal(calls.save.length, 0, 'Discard saves nothing');
  assert.equal(core.state.lib.settings.themeId, 'dark', 'the active theme stays');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/, 'the preview rolls back');
  assert.equal(dom.get('sidetone-theme-tokens').textContent.includes('#123456'), false);
  assert.equal(dom.document.activeElement, dom.get('navSettings'), 'focus lands on the chosen panel item');

  // Coming back to Themes shows the normal Themes page, not the old editor session.
  dom.get('navThemes').click();
  assert.equal(core.state.view, 'themes');
  assert.equal(dom.get('themeEditorPage').hidden, true, 'the editor stays closed on return');
  assert.equal(dom.get('themePageMain').hidden, false);
  assert.equal(dom.get('themeEditorUnsavedDialog').open, false);
  assert.ok(card('dark'), 'the theme cards are drawn again');
});

test('closing the unsaved theme prompt answers Cancel and keeps editing', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#123456';
  bg.hex.dispatch('input');
  clickSidebarNav('navSettings', 'settings');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'unsaved theme prompt');
  const dialog = dom.get('themeEditorUnsavedDialog');
  dialog.open = false;
  dialog.dispatch('close');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(core.state.view, 'themes', 'close counts as Cancel');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'the editor stays open');
  assert.equal(tokenInputs('--bg').hex.value, '#123456', 'the draft stays intact');
  assert.equal(calls.save.length, 0);

  clickSidebarNav('navSettings', 'settings');
  await waitFor(() => dialog.open, 'prompt reopens after a close answer');
  dom.get('btnThemeEditorUnsavedCancel').click();
  await waitFor(() => !dialog.open, 'Cancel closes the reopened prompt');
});

test('Save in the unsaved prompt saves the theme and finishes in the chosen panel', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#112233';
  bg.hex.dispatch('input');

  clickSidebarNav('navDeck', 'deck');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'unsaved prompt before switching to Deck');
  dom.get('btnThemeEditorUnsavedSave').click();
  await waitFor(
    () =>
      core.state.view === 'deck' &&
      dom.get('themeEditorPage').hidden &&
      calls.save.length === 1,
    'Save writes the theme and switches to Deck',
  );
  assert.equal(dom.get('themeEditorUnsavedDialog').open, false);
  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #112233;/, 'saved theme stays applied');
  assert.equal(dom.get('themePageMain').hidden, false);
  assert.match(core.toastsEl.textContent, /Theme "Dark custom" created\./);
  assert.equal(dom.document.activeElement, dom.get('navDeck'), 'focus lands on the chosen panel item');

  dom.get('navThemes').click();
  assert.equal(core.state.view, 'themes');
  assert.equal(dom.get('themeEditorPage').hidden, true, 'the editor does not reopen on return');
  assert.ok(card('user-dark-custom'), 'the refreshed card list shows the saved copy');
  assert.match(dom.get('themeSelectedText').textContent, /^Dark custom is selected\./);
});

test('switching from Edit theme without edits closes the editor and switches directly', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();

  const { event } = clickSidebarNav('navSounds', 'sounds');
  assert.equal(event.defaultPrevented, true);
  await waitFor(
    () => core.state.view === 'sounds' && dom.get('themeEditorPage').hidden,
    'direct switch without a prompt',
  );
  assert.equal(dom.get('themeEditorUnsavedDialog').open, false, 'no unsaved prompt for a clean editor');
  assert.equal(calls.save.length, 0);
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.get('themePageMain').hidden, false);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  assert.equal(dom.document.activeElement, dom.get('navSounds'));
});

test('a failed save from the unsaved prompt stays on Edit theme with the draft intact', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#334455';
  bg.hex.dispatch('input');
  nextSaveError = new Error(
    "Error invoking remote method 'themes:saveEditor': ThemeManagementError: disk full",
  );

  clickSidebarNav('navRouting', 'routing');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'prompt before switching to routing');
  dom.get('btnThemeEditorUnsavedSave').click();
  await waitFor(
    () => /Could not save theme: disk full/.test(dom.get('themeEditorStatus').textContent),
    'save error shown',
  );
  assert.equal(dom.get('themeEditorUnsavedDialog').open, false);
  assert.equal(core.state.view, 'themes', 'a failed save keeps the editor open');
  assert.equal(dom.get('themeEditorPage').hidden, false);
  assert.equal(tokenInputs('--bg').hex.value, '#334455', 'the draft stays intact');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #334455;/);
  assert.equal(calls.save.length, 1);

  nextSaveError = null;
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => dom.get('themeEditorPage').hidden && dom.document.activeElement === card('dark'),
    'cancel after failed save finishes',
  );
});

test('switching from Edit theme to an extension panel uses the same unsaved check', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#224466';
  bg.hex.dispatch('input');

  const { event, nav } = clickSidebarNav('extPanelCamera', 'extension:sidetone-camera-fx');
  assert.equal(event.defaultPrevented, true, 'the extension sidebar click is handled by the guard');
  await waitFor(() => dom.get('themeEditorUnsavedDialog').open, 'unsaved prompt for an extension panel');
  dom.get('btnThemeEditorUnsavedDiscard').click();
  await waitFor(
    () =>
      core.state.view === 'extension:sidetone-camera-fx' &&
      dom.get('themeEditorPage').hidden &&
      dom.get('themePageMain').hidden === false,
    'Discard switches to the extension panel',
  );
  assert.equal(calls.save.length, 0);
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  assert.equal(dom.document.activeElement, nav, 'focus lands on the extension panel item');
});

test('external settings keep the open editor, and a theme reset closes it without restoring', async () => {
  reset();
  activeId = 'dark';
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#445566';
  bg.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/);

  // Another setting changes: the editor and its live preview stay in place.
  const kept = await themeUi.applyExternalSettings({
    ...core.state.lib.settings,
    themeId: 'dark',
    masterVolume: 0.5,
  });
  assert.equal(kept, true);
  assert.equal(dom.get('themeEditorPage').hidden, false, 'the editor stays open');
  assert.equal(tokenInputs('--bg').hex.value, '#445566', 'the draft stays');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/, 'the live preview stays');
  assert.equal(core.state.lib.settings.masterVolume, 0.5);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closes after Cancel');

  // Main resets a custom theme to Dark: the open editor closes without writing it back.
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const customBg = tokenInputs('--bg');
  customBg.hex.value = '#445566';
  customBg.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/);
  activeId = 'dark';
  const accepted = await themeUi.applyExternalSettings({
    ...core.state.lib.settings,
    themeId: 'dark',
  });
  assert.equal(accepted, true);
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closes on an external theme reset');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(activeId, 'dark', 'the old theme is not selected again');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.doesNotMatch(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/);
});

test('cancelling the CSS prompt on an external reset keeps the open theme editor', async () => {
  reset();
  activeId = 'user-sunset';
  cssSnippet = {
    file: 'sunset.css',
    name: 'Sunset CSS',
    themeId: 'user-sunset',
    enabled: true,
    css: ':root { --accent: #ff0000; }',
  };
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => dom.get('themeCssText').value.includes('#ff0000'), 'custom CSS loaded');
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#445566';
  bg.hex.dispatch('input');
  const area = dom.get('themeCssText');
  area.value = ':root { --accent: #123456; }';
  area.dispatch('input');
  activeId = 'dark';
  const cancelled = themeUi.applyExternalSettings({
    ...core.state.lib.settings,
    themeId: 'dark',
  });
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'CSS prompt opens before the external reset');
  dom.get('btnThemeCssUnsavedCancel').click();
  assert.equal(await cancelled, false, 'Cancel keeps the previous theme');
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'selection restored');
  assert.equal(dom.get('themeEditorPage').hidden, false, 'the editor stays open after Cancel');
  assert.equal(tokenInputs('--bg').hex.value, '#445566', 'the editor draft stays');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closes after cleanup');
  area.value = cssSnippet.css;
  area.dispatch('input');
  await waitFor(() => dom.get('themeCssDirty').hidden, 'CSS draft cleared after cleanup');
});

test('a tray appearance reset during a theme save stops the old save from applying', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#445566';
  bg.hex.dispatch('input');
  let releaseSave;
  saveGate = new Promise((resolve) => {
    releaseSave = resolve;
  });
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1, 'theme save started');
  activeId = 'dark';
  const accepted = await themeUi.applyExternalSettings({
    ...core.state.lib.settings,
    themeId: 'dark',
  });
  assert.equal(accepted, true);
  assert.equal(dom.get('themeEditorPage').hidden, true, 'the editor closes on the reset');
  releaseSave();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark', 'the finished save does not apply over the reset');
  assert.doesNotMatch(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/);
  assert.equal(dom.get('themeEditorPage').hidden, true);
});

test('Escape in an open Custom CSS prompt keeps the Edit theme draft open', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('themes');
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#445566';
  bg.hex.dispatch('input');
  const cssDialog = dom.get('themeCssUnsavedDialog');
  cssDialog.open = true;
  pressEscape();
  assert.equal(dom.get('themeEditorPage').hidden, false, 'the editor stays open behind the CSS prompt');
  assert.equal(tokenInputs('--bg').hex.value, '#445566', 'the draft stays intact');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #445566;/);
  cssDialog.open = false;
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closes after the prompt closes');
});
