// Themes panel in the sidebar: theme cards, accent block and management, the
// compact Appearance row, panel open/close with keyboard and focus return,
// Escape, and one theme state for the whole panel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, CORE_COLOR_TOKENS, themeSummaryFor } = require('../dist/src/shared/themes.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const DARK = THEMES.find((theme) => theme.id === 'dark');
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
let nextImport = null;
let nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
const calls = { list: 0, set: [], import: 0, export: [], delete: [], editor: [], saveEditor: [] };

function payloadFor(id) {
  const theme = listResult.find((entry) => entry.id === id) ?? listResult[0];
  return {
    id: theme.id,
    css: `:root {\n  --bg: ${theme.swatches['--bg']};\n  --surface: ${theme.swatches['--surface']};\n  --accent: ${theme.swatches['--accent']};\n  color-scheme: ${theme.base};\n}`,
  };
}

function summaryForImport(name) {
  return {
    id: `user-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    description: 'Imported theme.',
    base: 'dark',
    source: 'user',
    swatches: {
      '--bg': '#202020',
      '--surface': '#303030',
      '--accent': '#00a86b',
      '--ok': '#00ff88',
      '--text': '#f0f0f0',
    },
  };
}

function editorInfo(id = 'dark') {
  const summary = listResult.find((entry) => entry.id === id);
  const builtIn = summary?.source !== 'user';
  const def = THEMES.find((entry) => entry.id === id) ?? DARK;
  return {
    themeId: id,
    source: builtIn ? 'built-in' : 'user',
    name: summary?.name ?? 'Dark',
    description: summary?.description ?? 'The default dark look.',
    base: summary?.base ?? 'dark',
    baseName: 'Dark',
    copyName: builtIn ? `${summary?.name ?? 'Dark'} custom` : summary?.name ?? 'Dark',
    values: Object.fromEntries(CORE_COLOR_TOKENS.map((token) => [token, def.tokens[token]])),
    baseValues: Object.fromEntries(CORE_COLOR_TOKENS.map((token) => [token, DARK.tokens[token]])),
    overrides: {},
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
      activeId = listResult.some((theme) => theme.id === id) ? id : 'dark';
      return payloadFor(activeId);
    },
    importTheme: async () => {
      calls.import += 1;
      if (!nextImport) return null;
      const summary = summaryForImport(nextImport);
      listResult = [...listResult, summary];
      return { id: summary.id, name: summary.name, description: summary.description, base: summary.base };
    },
    exportTheme: async (id) => {
      calls.export.push(id);
      return nextExport;
    },
    deleteTheme: async (id) => {
      calls.delete.push(id);
      const theme = listResult.find((entry) => entry.id === id);
      if (!theme) throw new Error('This theme no longer exists.');
      listResult = listResult.filter((entry) => entry.id !== id);
      const fellBack = activeId === id;
      if (fellBack) activeId = 'dark';
      return {
        deletedId: id,
        deletedName: theme.name,
        fellBack,
        activeId,
        active: payloadFor(activeId),
      };
    },
    getThemeEditor: async (id) => {
      calls.editor.push(id);
      return editorInfo(id);
    },
    saveThemeEditor: async (request) => {
      calls.saveEditor.push(request);
      const summary = {
        id: 'user-dark-custom',
        name: 'Dark custom',
        description: 'Custom theme based on Dark.',
        base: 'dark',
        source: 'user',
        swatches: {
          '--bg': request.tokens['--bg'],
          '--surface': request.tokens['--surface'],
          '--accent': request.tokens['--accent'],
          '--ok': request.tokens['--ok'],
          '--text': request.tokens['--text'],
        },
      };
      listResult = [...listResult.filter((theme) => theme.id !== summary.id), summary];
      activeId = summary.id;
      return {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        created: true,
        active: payloadFor(summary.id),
      };
    },
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');
const manage = await import('../dist/renderer/renderer-theme-manage.js');
const renderer = await import('../dist/renderer/renderer.js');
let stopAllCalls = 0;
core.engine.stopAll = async () => {
  stopAllCalls += 1;
};
renderer.bindEvents();

function reset() {
  listResult = [...BUILTINS, ...CUSTOMS];
  activeId = 'dark';
  nextImport = null;
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  calls.list = 0;
  calls.set.length = 0;
  calls.import = 0;
  calls.export.length = 0;
  calls.delete.length = 0;
  calls.editor.length = 0;
  calls.saveEditor.length = 0;
  stopAllCalls = 0;
  dom.get('btnOpenThemesPanel').hidden = false;
  dom.get('navThemes').hidden = false;
  core.setView('sounds');
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: 'dark' },
  };
  dom.get('themePanelChoices').replaceChildren();
  core.toastsEl.replaceChildren();
  dom.get('themeManageStatus').textContent = '';
  dom.get('themeDeleteWarning').hidden = true;
  dom.get('themeDeleteDialog').open = false;
  dom.get('themeEditorDialog').open = false;
  dom.get('themeEditorWarning').hidden = true;
  dom.get('themeEditorGroups').replaceChildren();
  dom.get('btnThemeDeleteConfirm').disabled = false;
  dom.get('btnThemeEditorSave').disabled = false;
  dom.get('btnThemeEditorCancel').disabled = false;
  dom.get('btnThemeEditorClose').disabled = false;
}

async function waitFor(check, message = 'condition') {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function host(id) {
  return dom.get(id);
}

function cardIn(hostId, themeId) {
  return host(hostId).querySelector(`.themeChoice[data-theme-id="${themeId}"]`);
}

function scene() {
  const choices = [...host('themePanelChoices').querySelectorAll('.themeChoice')];
  return choices.map((item) => `${item.getAttribute('data-theme-id')}:${item.getAttribute('aria-checked')}`);
}

test('sidebar and panel markup keep theme controls out of Appearance and use the panel', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const deck = html.indexOf('id="navDeck"');
  const navThemes = html.indexOf('id="navThemes"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(deck > 0 && navThemes > deck && routing > navThemes, 'Themes sits in the sidebar between Deck and Audio routing');
  assert.match(html, /<button class="navItem" id="navThemes" data-view="themes" type="button">/);
  assert.match(html, /id="navThemes"[\s\S]*?<span>Themes<\/span>/);

  const settingsHtml = html.slice(html.indexOf('id="settingsView"'), html.indexOf('id="themesView"'));
  assert.match(settingsHtml, /id="appearanceThemeName"/);
  assert.match(settingsHtml, /id="btnOpenThemesPanel"[^>]*>Open Themes panel<\/button>/);
  assert.match(settingsHtml, /<h3>Window &amp; startup<\/h3>/);
  assert.match(settingsHtml, /<h3>Shortcuts<\/h3>/);
  assert.match(settingsHtml, /<h3>About<\/h3>/);
  for (const id of [
    'themeChoices',
    'btnManageThemes',
    'themeAccent',
    'btnThemeAccentReset',
    'themeAccentHint',
    'themeAccentWarning',
    'themePanelChoices',
    'themePanelAccent',
    'themeManageTarget',
    'btnThemeEdit',
    'btnThemeImport',
    'btnThemeExport',
    'btnThemeDelete',
    'themeManageStatus',
  ]) {
    assert.equal(settingsHtml.includes(`id="${id}"`), false, `${id} is not in Appearance`);
  }

  const panelStart = html.indexOf('id="themesView"');
  const panelHtml = html.slice(html.lastIndexOf('<section', panelStart), html.indexOf('<div class="bottomStack">'));
  assert.match(panelHtml, /<section class="view themePanelView" id="themesView" hidden aria-labelledby="themesPanelTitle">/);
  assert.match(panelHtml, /<header class="pageHead">/);
  assert.match(panelHtml, /<h2 id="themesPanelTitle">Themes<\/h2>/);
  assert.match(panelHtml, /id="btnThemesPanelClose" class="iconBtn themePanelClose" type="button" title="Close themes" aria-label="Close themes"/);
  assert.match(panelHtml, /id="themePanelChoices" class="themePanelChoices" role="radiogroup" aria-label="Themes"/);
  assert.match(panelHtml, /<section id="themePanelAccent" class="card themePanelAccent" aria-labelledby="themeAccentTitle">/);
  assert.match(panelHtml, /<h3 id="themeAccentTitle">Accent colour<\/h3>/);
  assert.match(panelHtml, /id="themeAccent" class="accentInput" type="color"/);
  assert.match(panelHtml, /id="btnThemeAccentReset"[^>]*>Use original accent<\/button>/);
  assert.match(panelHtml, /id="themeAccentHint"/);
  assert.match(panelHtml, /id="themeAccentWarning"[^>]*hidden/);
  for (const id of [
    'themePanelChoices',
    'themePanelAccent',
    'themeAccent',
    'btnThemeAccentReset',
    'themeAccentHint',
    'themeAccentWarning',
    'themeManageTarget',
    'btnThemeEdit',
    'btnThemeImport',
    'btnThemeExport',
    'btnThemeDelete',
    'themeManageStatus',
  ]) {
    assert.ok(panelHtml.includes(`id="${id}"`), `${id} lives in the Themes panel`);
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id} exists once`);
  }
});

test('Themes panel keeps one card list and syncs the Appearance theme name', async () => {
  reset();
  await themeUi.initThemeUi();
  const panelIds = [...host('themePanelChoices').querySelectorAll('.themeChoice')].map((item) =>
    item.getAttribute('data-theme-id'),
  );
  assert.ok(panelIds.includes('user-sunset'));
  assert.equal(dom.get('appearanceThemeName').textContent, 'Dark');

  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-sunset' && cardIn('themePanelChoices', 'user-sunset')?.getAttribute('aria-checked') === 'true',
    'panel choice selects Sunset',
  );
  assert.equal(dom.get('appearanceThemeName').textContent, 'Sunset');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-sunset'), 'selection focus stays in the panel list');

  core.setView('settings');
  const openBtn = dom.get('btnOpenThemesPanel');
  openBtn.focus();
  openBtn.click();
  assert.equal(core.state.view, 'themes');
  assert.equal(dom.get('themesView').hidden, false);
  assert.equal(dom.get('settingsView').hidden, true);
  assert.equal(dom.get('navThemes').classList.contains('active'), true);
  assert.equal(dom.get('navThemes').getAttribute('aria-current'), 'page');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-sunset'), 'Open Themes panel moves focus to the active card');

  cardIn('themePanelChoices', 'light').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'light' && cardIn('themePanelChoices', 'light')?.getAttribute('aria-checked') === 'true',
    'panel choice selects Light',
  );
  assert.equal(dom.get('appearanceThemeName').textContent, 'Light');
  assert.equal(cardIn('themePanelChoices', 'user-sunset').getAttribute('aria-checked'), 'false');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'light'));

  const panelHost = host('themePanelChoices');
  cardIn('themePanelChoices', 'light').focus();
  panelHost.onkeydown({ key: 'ArrowRight', preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'midnight' && cardIn('themePanelChoices', 'midnight')?.getAttribute('aria-checked') === 'true',
    'arrow key selects Midnight',
  );
  assert.equal(dom.get('appearanceThemeName').textContent, 'Midnight');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'midnight'));

  dom.get('btnThemesPanelClose').click();
  assert.equal(core.state.view, 'settings');
  assert.equal(dom.get('themesView').hidden, true);
  assert.equal(dom.get('settingsView').hidden, false);
  assert.equal(dom.get('navThemes').getAttribute('aria-current'), null);
  assert.equal(dom.document.activeElement, openBtn, 'closing returns focus to Open Themes panel');
});

test('the sidebar opens the panel, reveals the active card, and Escape returns focus', async () => {
  reset();
  activeId = 'sky';
  core.state.lib.settings.themeId = 'sky';
  await themeUi.initThemeUi();
  await waitFor(() => cardIn('themePanelChoices', 'sky')?.classList.contains('active'), 'Sky active');

  const panelActive = cardIn('themePanelChoices', 'sky');
  const revealed = [];
  panelActive.scrollIntoView = (options) => revealed.push(options);
  const nav = dom.get('navThemes');
  nav.focus();
  nav.click();
  assert.equal(core.state.view, 'themes');
  assert.equal(dom.get('themesView').hidden, false);
  assert.equal(nav.classList.contains('active'), true);
  assert.equal(nav.getAttribute('aria-current'), 'page');
  assert.equal(dom.document.activeElement, nav, 'sidebar focus stays on the panel item');
  assert.deepEqual(revealed, [{ block: 'nearest' }], 'the active card is scrolled into view in the panel');

  let prevented = false;
  let stopped = false;
  dom.window.dispatch('keydown', {
    key: 'Escape',
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(core.state.view, 'sounds');
  assert.equal(dom.get('themesView').hidden, true);
  assert.equal(nav.classList.contains('active'), false);
  assert.equal(dom.document.activeElement, nav, 'Escape returns focus to the sidebar item');
  assert.equal(prevented, true);
  assert.equal(stopped, true);

  core.setView('settings');
  const openBtn = dom.get('btnOpenThemesPanel');
  openBtn.focus();
  openBtn.click();
  assert.equal(core.state.view, 'themes');
  let prevented2 = false;
  dom.window.dispatch('keydown', {
    key: 'Escape',
    preventDefault() {
      prevented2 = true;
    },
  });
  assert.equal(core.state.view, 'settings', 'Escape returns to the view that opened the panel');
  assert.equal(dom.document.activeElement, openBtn, 'focus returns to Open Themes panel after Escape');
  assert.equal(prevented2, true);
});

test('import, export and delete work from the panel and keep the Appearance theme name in sync', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  assert.equal(core.state.view, 'themes');

  nextImport = 'Ocean Breeze';
  dom.get('btnThemeImport').click();
  await waitFor(() => /Theme "Ocean Breeze" imported\./.test(dom.get('themeManageStatus').textContent), 'import status');
  assert.ok(cardIn('themePanelChoices', 'user-ocean-breeze'), 'the panel shows the imported card');
  assert.deepEqual(scene().includes('user-ocean-breeze:false'), true);

  const select = dom.get('themeManageTarget');
  select.value = 'user-sunset';
  select.dispatch('change');
  assert.match(dom.get('btnThemeExport').title, /Export "Sunset"/);
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  dom.get('btnThemeExport').click();
  await waitFor(() => /Theme "Sunset" exported to C:\\exports\\Sunset\.sbtheme\./.test(core.toastsEl.textContent), 'export toast');
  assert.deepEqual(calls.export, ['user-sunset']);

  dom.get('btnThemeDelete').click();
  assert.equal(dom.get('themeDeleteDialog').open, true);
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset"/);
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset" deleted\./.test(dom.get('themeManageStatus').textContent), 'delete status');
  assert.equal(cardIn('themePanelChoices', 'user-sunset'), null);
  assert.equal(dom.get('themeManageTarget').value, 'dark', 'the target falls back to the active theme');
  assert.equal(cardIn('themePanelChoices', 'dark').classList.contains('active'), true);
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'dark'), 'delete focus returns to the active panel card');

  cardIn('themePanelChoices', 'user-ocean').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-ocean' && cardIn('themePanelChoices', 'user-ocean')?.classList.contains('active'),
    'panel selection updates the active card',
  );
  assert.equal(dom.get('appearanceThemeName').textContent, 'Ocean Breeze');
  assert.deepEqual(calls.set.at(-1), 'user-ocean');
});

test('Escape keeps the panel open while a theme dialog is open and never stops all sounds', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('settings');
  dom.get('btnOpenThemesPanel').click();
  assert.equal(core.state.view, 'themes');

  dom.get('btnThemeEdit').click();
  await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens in panel');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'themes', 'Escape in the editor does not close the panel');
  assert.equal(dom.get('themeEditorDialog').open, true, 'the dialog keeps its own Escape handling');
  assert.equal(stopAllCalls, 0, 'Escape in the editor never stops all sounds');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => !dom.get('themeEditorDialog').open, 'editor closes');

  const select = dom.get('themeManageTarget');
  select.value = 'user-sunset';
  select.dispatch('change');
  dom.get('btnThemeDelete').click();
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete dialog opens in panel');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'themes', 'Escape in the delete dialog does not close the panel');
  assert.equal(dom.get('themeDeleteDialog').open, true, 'the delete dialog keeps its own Escape handling');
  assert.equal(stopAllCalls, 0, 'Escape in the delete dialog never stops all sounds');
  dom.get('btnThemeDeleteCancel').click();
  await waitFor(() => !dom.get('themeDeleteDialog').open, 'delete dialog closes');

  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'settings', 'a bare Escape then closes the panel');
  assert.equal(stopAllCalls, 0, 'closing the panel never stops all sounds');
});

test('the panel returns to another view and falls back to the sidebar when the opener is hidden', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('deck');
  const nav = dom.get('navThemes');
  nav.focus();
  nav.click();
  assert.equal(core.state.view, 'themes');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'deck', 'closing returns to the view that opened the panel');
  assert.equal(dom.document.activeElement, nav, 'sidebar focus is restored from another view');

  core.setView('settings');
  const openBtn = dom.get('btnOpenThemesPanel');
  openBtn.focus();
  openBtn.click();
  assert.equal(core.state.view, 'themes');
  openBtn.hidden = true;
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'settings');
  assert.equal(dom.document.activeElement, nav, 'a hidden opener falls back to the Themes sidebar item');
  openBtn.hidden = false;
});

test('Edit theme in the panel returns focus to the panel card after cancel and save', async () => {
  reset();
  await themeUi.initThemeUi();
  const select = dom.get('themeManageTarget');
  select.value = 'dark';
  select.dispatch('change');
  dom.get('navThemes').click();
  dom.get('btnThemeEdit').click();
  await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens from the panel');
  assert.equal(calls.editor.at(-1), 'dark');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => !dom.get('themeEditorDialog').open, 'editor closed');
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'cancel focus returns to the panel card');
  assert.equal(core.state.view, 'themes', 'closing the editor keeps the panel open');

  dom.get('btnThemeEdit').click();
  await waitFor(() => dom.get('themeEditorDialog').open, 'editor reopens');
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.saveEditor.length === 1 && !dom.get('themeEditorDialog').open, 'save closes the editor');
  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom');
  assert.ok(cardIn('themePanelChoices', 'user-dark-custom'));
  assert.equal(dom.get('appearanceThemeName').textContent, 'Dark custom');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-dark-custom'), 'save focus returns to the new panel card');
  assert.match(core.toastsEl.textContent, /Theme "Dark custom" created\./);
});

test('Edit theme edits the inactive theme picked in the target picker and Cancel restores the active theme', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  const select = dom.get('themeManageTarget');
  select.value = 'user-sunset';
  select.dispatch('change');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Sunset"/);
  dom.get('btnThemeEdit').click();
  await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens for the target');
  assert.equal(calls.editor.at(-1), 'user-sunset');
  assert.equal(dom.get('themeEditorName').disabled, false);
  assert.equal(dom.get('themeEditorName').value, 'Sunset');
  assert.match(dom.get('themeEditorNote').textContent, /Editing "Sunset" in place/);
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset', 'preview shows the target');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => !dom.get('themeEditorDialog').open, 'editor closed');
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'focus returns to active card');
  assert.equal(core.state.lib.settings.themeId, 'dark', 'active theme stays selected');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark', 'active theme layer restored');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Sunset"/, 'Edit follows the target picker');
  select.value = 'dark';
  select.dispatch('change');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Dark" \(saves a custom copy\)/);
});

test('the panel stays open while the editor is still opening', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  let release;
  const original = window.api.getThemeEditor;
  window.api.getThemeEditor = async (id) => {
    calls.editor.push(id);
    await new Promise((resolve) => {
      release = resolve;
    });
    return editorInfo(id);
  };
  try {
    dom.get('btnThemeEdit').click();
    await waitFor(() => typeof release === 'function', 'editor request started');
    assert.equal(manage.closeThemesPanel(), false, 'panel cannot close while opening');
    dom.window.dispatch('keydown', { key: 'Escape' });
    assert.equal(core.state.view, 'themes', 'Escape keeps the panel open while opening');
    assert.equal(dom.get('themeEditorDialog').open, false);
    release();
    await waitFor(() => dom.get('themeEditorDialog').open, 'editor opens after the request finishes');
    dom.get('btnThemeEditorCancel').click();
    await waitFor(() => !dom.get('themeEditorDialog').open, 'editor closed');
  } finally {
    window.api.getThemeEditor = original;
  }
});

test('deleting the active theme from the panel returns focus to the new active card', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => cardIn('themePanelChoices', 'user-sunset')?.classList.contains('active'), 'Sunset active');
  core.setView('settings');
  dom.get('btnOpenThemesPanel').click();
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'user-sunset'), 'active card focused');
  dom.get('btnThemeDelete').click();
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete confirm opens');
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'dark' && cardIn('themePanelChoices', 'dark')?.classList.contains('active'),
    'fallback to Dark',
  );
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'focus returns to active panel card');
  assert.equal(core.state.view, 'themes', 'the panel stays open after delete');
  assert.equal(cardIn('themePanelChoices', 'dark').classList.contains('active'), true);
  assert.equal(dom.get('appearanceThemeName').textContent, 'Dark');
  assert.equal(cardIn('themePanelChoices', 'user-sunset'), null);
  assert.match(dom.get('themeManageStatus').textContent, /Switched back to Dark\./);
  assert.match(core.toastsEl.textContent, /Switched back to Dark\./);
});
