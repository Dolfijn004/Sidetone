// Appearance theme editor dialog: live preview, invalid hex handling, base
// reset, English contrast warning, built-in copy vs custom edit, save errors,
// cancel rollback and focus returning to the theme card list.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const {
  THEMES,
  CORE_COLOR_TOKENS,
  getTheme,
  themeCssFor,
  themeSummaryFor,
} = require('../dist/src/shared/themes.js');
const { editorColorHex } = require('../dist/src/shared/theme-editor.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const DARK = THEMES.find((theme) => theme.id === 'dark');
const MIDNIGHT = THEMES.find((theme) => theme.id === 'midnight');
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
const calls = { list: 0, getActive: 0, getEditor: [], save: [] };

function coreOf(tokens) {
  return Object.fromEntries(CORE_COLOR_TOKENS.map((token) => [token, tokens[token]]));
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
      values: coreOf(builtIn.tokens),
      baseValues: coreOf(baseTheme.tokens),
      overrides: {},
    };
  }
  if (id === customData.id) {
    const baseTheme = getTheme(customData.base);
    const values = Object.fromEntries(
      CORE_COLOR_TOKENS.map((token) => [
        token,
        editorColorHex(customData.tokens[token] ?? baseTheme.tokens[token], baseTheme.tokens[token]),
      ]),
    );
    return {
      themeId: customData.id,
      source: 'user',
      name: customData.name,
      description: customData.description,
      base: customData.base,
      baseName: baseTheme.name,
      copyName: customData.name,
      values,
      baseValues: coreOf(baseTheme.tokens),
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
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function reset() {
  listResult = [...BUILTINS, CUSTOM];
  activeId = 'dark';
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
  core.toastsEl.replaceChildren();
  dom.document.documentElement.dataset.theme = '';
  dom.get('sidetone-theme-tokens').textContent = '';
  dom.get('themeEditorGroups').replaceChildren();
  dom.get('themeEditorStatus').textContent = '';
  dom.get('themeEditorWarning').textContent = '';
  dom.get('themeEditorWarning').hidden = true;
  dom.get('themeEditorName').value = '';
  dom.get('themeEditorDescription').value = '';
  dom.get('btnThemeEditorSave').disabled = false;
  dom.get('btnThemeEditorCancel').disabled = false;
  dom.get('btnThemeEditorClose').disabled = false;
  const dialog = dom.get('themeEditorDialog');
  dialog.open = false;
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

async function openEditor() {
  dom.get('btnThemeEdit').click();
  await waitFor(() => dom.get('themeEditorDialog').open, 'editor dialog open');
}

test('Edit theme opens a grouped dialog with 16 core colours and read-only built-in metadata', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('btnThemeEdit').disabled, false);
  assert.match(dom.get('btnThemeEdit').title, /Edit "Dark" \(saves a custom copy\)/);

  await openEditor();
  assert.equal(calls.getEditor.at(-1), 'dark');
  assert.match(dom.get('themeEditorNote').textContent, /creates a custom copy named "Dark custom"/);
  assert.match(dom.get('themeEditorNote').textContent, /keep the Dark values/);
  assert.equal(dom.get('themeEditorName').disabled, true);
  assert.equal(dom.get('themeEditorDescription').disabled, true);
  assert.equal(dom.get('themeEditorName').value, 'Dark');

  const groups = [...dom.get('themeEditorGroups').querySelectorAll('.themeEditorGroup')];
  assert.deepEqual(
    groups.map((group) => group.querySelector('h3').textContent),
    ['Background', 'Panels', 'Text', 'Accent', 'Borders'],
  );
  const rows = dom.get('themeEditorGroups').querySelectorAll('.themeEditorRow');
  assert.equal(rows.length, 16);
  const bg = tokenInputs('--bg');
  assert.equal(bg.color.value, '#0b0d12');
  assert.equal(bg.hex.value, '#0b0d12');
  assert.equal(bg.reset.disabled, true, 'Dark already uses the base value');
  assert.match(bg.reset.title, /Reset Background to the Dark value/);
  assert.equal(dom.document.activeElement, bg.hex, 'first colour field gets initial focus');

  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('dark'),
    'cancel finish and focus return',
  );
  assert.equal(dom.document.activeElement, card('dark'), 'focus returns to the theme card list');
});

test('the editor previews changes live, warns below 4.5:1, resets to the base and rejects bad hex', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  const accent = tokenInputs('--accent');

  bg.color.value = '#123456';
  bg.color.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #123456;/);
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(bg.hex.value, '#123456');
  assert.equal(bg.reset.disabled, false);
  assert.equal(core.state.lib.settings.themeId, 'dark', 'preview does not change the saved selection');
  assert.equal(calls.save.length, 0, 'preview writes nothing');

  // Invalid hex is not applied; the preview keeps the last valid colour.
  bg.hex.value = '#zzzzzz';
  bg.hex.dispatch('input');
  assert.equal(bg.error.hidden, false);
  assert.equal(bg.error.textContent, 'Use a colour like #6f4bf0.');
  assert.equal(bg.hex.getAttribute('aria-invalid'), 'true');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #123456;/);
  dom.get('btnThemeEditorSave').click();
  assert.match(dom.get('themeEditorStatus').textContent, /Fix the highlighted colours before saving\./);
  assert.equal(calls.save.length, 0, 'an invalid field blocks save');
  bg.hex.dispatch('change');
  assert.equal(bg.hex.value, '#123456', 'blur restores the last valid value');
  assert.equal(bg.error.hidden, true);
  assert.equal(bg.hex.getAttribute('aria-invalid'), null);

  // Hex input is applied while typing when valid.
  accent.hex.value = '#777777';
  accent.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #777777;/);
  assert.equal(accent.color.value, '#777777');
  assert.equal(dom.get('themeEditorWarning').hidden, false);
  assert.match(dom.get('themeEditorWarning').textContent, /^Contrast warning: text on the accent colour has 4\.4[78]:1 contrast\./);
  assert.match(dom.get('themeEditorWarning').textContent, /You can still save\.$/);
  assert.equal(dom.get('btnThemeEditorSave').disabled, false, 'the contrast warning does not block saving');
  assert.equal(dom.get('themeEditorWarning').textContent.includes('niet'), false);

  // Reset restores the base theme value (Dark for both Dark and midnight copies).
  bg.reset.click();
  assert.equal(bg.hex.value, '#0b0d12');
  assert.equal(bg.color.value, '#0b0d12');
  assert.equal(bg.reset.disabled, true);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);

  accent.reset.click();
  assert.equal(accent.hex.value, DARK.tokens['--accent']);
  assert.equal(dom.get('themeEditorWarning').hidden, true);

  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => !dom.get('themeEditorDialog').open);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
});

test('saving a built-in creates a custom copy, applies it, refreshes cards and returns focus', async () => {
  reset();
  await themeUi.initThemeUi();
  await openEditor();
  const bg = tokenInputs('--bg');
  bg.hex.value = '#112233';
  bg.hex.dispatch('input');

  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && !dom.get('themeEditorDialog').open);
  const request = calls.save[0];
  assert.equal(request.themeId, 'dark');
  assert.equal('name' in request, false, 'built-in name stays fixed');
  assert.equal('description' in request, false);
  assert.deepEqual(Object.keys(request.tokens).sort(), [...CORE_COLOR_TOKENS].sort());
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
  assert.equal(dom.get('themeEditorName').disabled, false);
  assert.equal(dom.get('themeEditorDescription').disabled, false);
  assert.equal(dom.get('themeEditorName').value, 'Sunset');
  assert.equal(dom.get('themeEditorDescription').value, 'Warm dark colours.');
  assert.match(dom.get('themeEditorNote').textContent, /Editing "Sunset" in place/);
  assert.match(dom.get('themeEditorNote').textContent, /keep the Dark values/);
  assert.equal(dom.document.activeElement, dom.get('themeEditorName'));

  dom.get('themeEditorName').value = 'Sunset Glow';
  dom.get('themeEditorDescription').value = 'Warm evening colours.';
  const surface = tokenInputs('--surface');
  surface.color.value = '#202020';
  surface.color.dispatch('input');
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && !dom.get('themeEditorDialog').open);
  assert.equal(calls.save[0].themeId, 'user-sunset');
  assert.equal(calls.save[0].name, 'Sunset Glow');
  assert.equal(calls.save[0].description, 'Warm evening colours.');
  assert.equal(calls.save[0].tokens['--surface'], '#202020');
  assert.deepEqual(calls.save[0].changedTokens, ['--surface']);
  assert.equal(core.toastsEl.textContent, 'Theme "Sunset Glow" saved.');
  assert.ok(card('user-sunset').querySelector('.themeChoiceName').textContent === 'Sunset Glow');
  assert.equal(dom.document.activeElement, card('user-sunset'));
});

test('cancel rolls back preview changes and escape returns focus to the theme list', async () => {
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

  const dialog = dom.get('themeEditorDialog');
  const getActiveBeforeCancel = calls.getActive;
  let prevented = false;
  dialog.dispatch('cancel', {
    preventDefault() {
      prevented = true;
    },
  });
  await waitFor(
    () => !dialog.open && dom.document.activeElement === card('user-sunset'),
    'cancel restore finished',
  );
  assert.equal(prevented, true, 'Escape is handled by the dialog cancel flow');
  assert.equal(calls.getActive, getActiveBeforeCancel, 'Cancel restores the snapshot without a main round trip');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #101418;/, 'the saved theme is back');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(core.state.lib.settings.themeId, 'user-sunset');
  assert.equal(calls.save.length, 0);
  assert.equal(dom.document.activeElement, card('user-sunset'));

  // Reopening starts from the saved values, not the cancelled draft.
  await openEditor();
  assert.equal(tokenInputs('--bg').hex.value, '#101418');
  dom.get('btnThemeEditorClose').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('user-sunset'),
    'close button cancel finished',
  );
});

test('save errors keep the dialog open with English text and allow retry or cancel', async () => {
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
  assert.equal(dom.get('themeEditorDialog').open, true);
  assert.match(core.toastsEl.textContent, /Could not save theme: Theme limit reached/);
  assert.equal(dom.get('btnThemeEditorSave').disabled, false, 'save is usable again');
  assert.equal(dom.document.activeElement, dom.get('btnThemeEditorSave'), 'focus returns to Save after a failed save');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #334455;/, 'draft preview stays visible');

  nextSaveError = null;
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('dark'),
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
  assert.equal(dom.get('themeEditorDialog').open, true);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('user-sunset'),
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
  assert.equal(bg.hex.value, DARK.tokens['--bg'], 'picker shows the base colour for a translucent value');
  const surface = tokenInputs('--surface');
  surface.hex.value = '#202020';
  surface.hex.dispatch('input');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #10141880;/, 'preview keeps the saved translucent background');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--surface: #202020;/, 'preview applies the changed colour');

  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1 && !dom.get('themeEditorDialog').open);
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
  const dialog = dom.get('themeEditorDialog');
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.save.length === 1);
  assert.equal(dom.get('btnThemeEditorSave').disabled, true);
  assert.equal(dom.get('btnThemeEditorCancel').disabled, true);
  assert.equal(dom.get('btnThemeEditorClose').disabled, true);
  assert.equal(bg.hex.disabled, true);
  dom.get('btnThemeEditorSave').click();
  let prevented = false;
  dialog.dispatch('cancel', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(dialog.open, true, 'Escape cannot close the dialog during a save');
  assert.equal(calls.save.length, 1, 'a second save click does nothing');

  release();
  saveGate = null;
  await waitFor(() => !dialog.open && dom.document.activeElement === card('user-dark-custom'));
  assert.equal(calls.save.length, 1);
});

test('a native dialog close event rolls back the preview and returns focus', async () => {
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

  const dialog = dom.get('themeEditorDialog');
  dialog.open = false;
  dialog.dispatch('close');
  await waitFor(
    () => dom.document.activeElement === card('user-sunset') && /--bg: #101418;/.test(dom.get('sidetone-theme-tokens').textContent),
    'close event rollback finished',
  );
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(dom.document.activeElement, card('user-sunset'));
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
    assert.equal(dom.get('themeEditorDialog').open, false);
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
  const surface = tokenInputs('--surface');
  surface.hex.value = '#202020';
  surface.hex.dispatch('input');
  const preview = dom.get('sidetone-theme-tokens').textContent;
  assert.match(preview, /--surface: #202020;/, 'draft colour is previewed');
  assert.match(preview, /\/\* Folder CSS \*\//, 'theme.css stays after the draft colours');
  assert.ok(preview.indexOf('--surface: #202020;') < preview.indexOf('/* Folder CSS */'));
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('user-sunset'),
    'cancel finish',
  );
  assert.match(dom.get('sidetone-theme-tokens').textContent, /\/\* Folder CSS \*\//, 'cancel restores theme.css');
});

test('previewing an inactive theme hides the active loose CSS layer until Cancel restores it', async () => {
  reset();
  await themeUi.initThemeUi();
  const layerCss = ':root {\n  --bg: #151018;\n}\n';
  let layer = dom.document.getElementById('sidetone-theme-custom-css');
  layer.textContent = layerCss;
  try {
    const select = dom.get('themeManageTarget');
    select.value = 'user-sunset';
    select.dispatch('change');
    dom.get('btnThemeEdit').click();
    await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens for inactive target');
    assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
    assert.equal(dom.document.getElementById('sidetone-theme-custom-css')?.textContent ?? '', '', 'old theme snippet hidden during preview');
    dom.get('btnThemeEditorCancel').click();
    await waitFor(
      () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('dark'),
      'editor cancelled',
    );
    assert.equal(dom.document.documentElement.dataset.theme, 'dark');
    layer = dom.document.getElementById('sidetone-theme-custom-css');
    assert.equal(layer?.textContent, layerCss, 'Cancel puts the active loose CSS layer back');

    // Editing the active theme keeps its own loose CSS layer visible.
    select.value = 'dark';
    select.dispatch('change');
    dom.get('btnThemeEdit').click();
    await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens for active theme');
    assert.equal(dom.document.getElementById('sidetone-theme-custom-css')?.textContent, layerCss);
    dom.get('btnThemeEditorCancel').click();
    await waitFor(() => !dom.get('themeEditorDialog').open, 'active editor cancelled');
    assert.equal(dom.document.getElementById('sidetone-theme-custom-css')?.textContent, layerCss);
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
    themeCss: '/* Folder CSS */\n:root {\n  --accent: #777777;\n}\n',
  };
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => card('user-sunset')?.classList.contains('active'));
  await openEditor();
  assert.equal(dom.get('themeEditorWarning').hidden, false, 'theme.css accent triggers the warning');
  assert.match(dom.get('themeEditorWarning').textContent, /^Contrast warning: text on the accent colour has 4\.4[78]:1 contrast\./);
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #777777;/);
  const accent = tokenInputs('--accent');
  accent.hex.value = '#000000';
  accent.hex.dispatch('input');
  assert.equal(dom.get('themeEditorWarning').hidden, false, 'theme.css still wins over the edited accent');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #000000;[\s\S]*--accent: #777777;/);
  dom.get('btnThemeEditorCancel').click();
  await waitFor(
    () => !dom.get('themeEditorDialog').open && dom.document.activeElement === card('user-sunset'),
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
