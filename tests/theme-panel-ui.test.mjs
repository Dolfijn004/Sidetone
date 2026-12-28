// Themes panel in the sidebar: theme cards, accent block and management,
// panel open/close with keyboard and focus return, Escape, and one theme state
// for the whole panel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, COLOR_TOKENS, themeSummaryFor } = require('../dist/src/shared/themes.js');
const { editorValueHex } = require('../dist/src/shared/theme-editor.js');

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
const calls = { list: 0, set: [], import: 0, export: [], delete: [], duplicate: [], editor: [], saveEditor: [] };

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
    values: Object.fromEntries(COLOR_TOKENS.map((token) => [token, editorValueHex(def.tokens[token] ?? '', editorValueHex(DARK.tokens[token] ?? '', '#000000'))])),
    baseValues: Object.fromEntries(COLOR_TOKENS.map((token) => [token, editorValueHex(DARK.tokens[token] ?? '', '#000000')])),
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
    duplicateTheme: async (id, name) => {
      calls.duplicate.push({ id, name });
      const source = listResult.find((entry) => entry.id === id);
      if (!source) throw new Error('This theme no longer exists.');
      const baseName = typeof name === 'string' && name ? name : `${source.name} copy`;
      let finalName = baseName;
      let number = 2;
      while (listResult.some((entry) => entry.name.toLowerCase() === finalName.toLowerCase())) {
        finalName = `${baseName} ${number}`;
        number += 1;
      }
      const newId = `user-${finalName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const summary = {
        ...source,
        id: newId,
        name: finalName,
        description: `Copy of ${source.name}.`,
        source: 'user',
        swatches: { ...source.swatches },
      };
      listResult = [...listResult, summary];
      activeId = newId;
      return {
        id: newId,
        name: finalName,
        description: summary.description,
        base: summary.base,
        active: payloadFor(newId),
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
  calls.duplicate.length = 0;
  calls.editor.length = 0;
  calls.saveEditor.length = 0;
  stopAllCalls = 0;
  dom.get('navThemes').hidden = false;
  core.setView('sounds');
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: 'dark' },
  };
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
  dom.get('themeManageStatus').textContent = '';
  dom.get('themeDeleteWarning').hidden = true;
  dom.get('themeDeleteDialog').open = false;
  dom.get('themeEditorResetDialog').open = false;
  dom.get('themeEditorWarning').hidden = true;
  dom.get('themeEditorDirty').hidden = true;
  dom.get('themeEditorGroups').replaceChildren();
  dom.get('themeEditorSwatches').replaceChildren();
  dom.get('themeColourSearch').value = '';
  dom.get('themePageMain').hidden = false;
  dom.get('themeEditorPage').hidden = true;
  dom.get('btnThemeDeleteConfirm').disabled = false;
  dom.get('btnThemeEditorSave').disabled = false;
  dom.get('btnThemeEditorCancel').disabled = false;
  dom.get('btnThemeEditorBack').disabled = false;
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

test('Settings holds no theme controls and the Themes page has the two tabs from the mockup', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const deck = html.indexOf('id="navDeck"');
  const navThemes = html.indexOf('id="navThemes"');
  const routing = html.indexOf('id="navRouting"');
  assert.ok(deck > 0 && navThemes > deck && routing > navThemes, 'Themes sits in the sidebar between Deck and Audio routing');
  assert.match(html, /<button class="navItem" id="navThemes" data-view="themes" type="button">/);
  assert.match(html, /id="navThemes"[\s\S]*?<span>Themes<\/span>/);

  const settingsHtml = html.slice(html.indexOf('id="settingsView"'), html.indexOf('id="themesView"'));
  assert.doesNotMatch(settingsHtml, /Appearance/);
  assert.match(settingsHtml, /<h3>Window &amp; startup<\/h3>/);
  assert.match(settingsHtml, /<h3>Shortcuts<\/h3>/);
  assert.match(settingsHtml, /<h3>About<\/h3>/);
  for (const id of [
    'appearanceThemeName',
    'btnOpenThemesPanel',
    'themeSearch',
    'themeTabThemes',
    'themeTabCss',
    'themePanelChoices',
    'themePanelAccent',
    'themeAccent',
    'btnThemeAccentReset',
    'btnThemeEdit',
    'btnThemeImport',
    'btnThemeNew',
    'btnThemeDuplicate',
    'btnThemeExport',
    'btnThemeDelete',
    'themeCssText',
  ]) {
    assert.equal(settingsHtml.includes(`id="${id}"`), false, `${id} is not in Settings`);
  }

  const panelStart = html.indexOf('id="themesView"');
  const panelHtml = html.slice(html.lastIndexOf('<section', panelStart), html.indexOf('<div class="bottomStack">'));
  assert.match(panelHtml, /<section class="view themePageView" id="themesView" hidden aria-labelledby="themesPanelTitle">/);
  assert.match(panelHtml, /<h2 id="themesPanelTitle">Themes<\/h2>/);
  assert.match(panelHtml, /id="themeSearch"[^>]*class="searchInput"[^>]*placeholder="Search themes"/);
  assert.match(panelHtml, /id="btnThemeImport"[^>]*>Import<\/button>/);
  assert.match(panelHtml, /id="btnThemeNew"[^>]*>＋ New theme<\/button>/);
  assert.match(panelHtml, /id="themeTabs" role="tablist"/);
  assert.match(panelHtml, /id="themeTabThemes" role="tab"[^>]*aria-selected="true"/);
  assert.match(panelHtml, /id="themeTabCss" role="tab"[^>]*aria-selected="false"/);
  assert.match(panelHtml, /id="themeInstalledCount"/);
  assert.match(panelHtml, /id="themePanelChoices" class="themePanelChoices" role="group"/);
  assert.match(panelHtml, /id="themeSelectedText"/);
  assert.match(panelHtml, /id="themePanelAccent"/);
  assert.match(
    panelHtml,
    /id="themeCssFindBar"[\s\S]*?id="themeCssFindInput"[^>]*placeholder="Find in CSS"[\s\S]*?id="btnThemeCssFindPrev"[\s\S]*?id="btnThemeCssFindNext"[\s\S]*?id="btnThemeCssFindClose"/,
  );
  assert.match(panelHtml, /Ctrl\+S to save · Tab indents · Ctrl\+F to find/);
  assert.match(panelHtml, /id="themeEditorCssNotice"/);
  assert.match(panelHtml, /id="btnThemeEdit"[^>]*>Edit theme<\/button>/);
  assert.match(panelHtml, /id="btnThemeExport"[^>]*>Export<\/button>/);
  assert.match(panelHtml, /id="btnThemeDuplicate"[^>]*>Duplicate<\/button>/);
  assert.match(panelHtml, /id="btnThemeDelete"[^>]*>Delete<\/button>/);
  assert.match(panelHtml, /id="themeCssSnippetList"/);
  assert.match(panelHtml, /id="btnThemeCssNew"[^>]*>＋ New snippet<\/button>/);
  assert.match(panelHtml, /id="btnThemeCssTokens"[^>]*>Colour tokens \(71\)<\/button>/);
  assert.match(panelHtml, /id="themeCssEnabled"[^>]*checked/);
  assert.match(panelHtml, /id="themeCssSnippetName"/);
  assert.match(panelHtml, /id="btnThemeCssSave"[^>]*>Save and apply<\/button>/);
  assert.match(panelHtml, /id="btnThemeCssUndo"[^>]*>Undo changes<\/button>/);
  assert.match(panelHtml, /id="btnThemeCssExample"[^>]*>Insert example<\/button>/);
  assert.match(panelHtml, /Ctrl\+S to save · Tab indents/);
  for (const id of [
    'themeSearch',
    'themeTabThemes',
    'themeTabCss',
    'themePanelChoices',
    'themePanelAccent',
    'themeAccent',
    'btnThemeAccentReset',
    'themeAccentHint',
    'themeAccentWarning',
    'btnThemeEdit',
    'btnThemeImport',
    'btnThemeNew',
    'btnThemeDuplicate',
    'btnThemeExport',
    'btnThemeDelete',
    'themeManageStatus',
    'themeCssFor',
    'themeCssSnippetList',
    'btnThemeCssNew',
    'btnThemeCssTokens',
    'themeCssText',
  ]) {
    assert.ok(panelHtml.includes(`id="${id}"`), `${id} lives on the Themes page`);
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `${id} exists once`);
  }
  assert.match(html, /id="themeTokensDialog"[\s\S]*?id="themeTokensList"/);
});

test('the fixed top tabs switch between Themes and Custom CSS and the search filters cards', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('themeInstalledCount').textContent, `${BUILTINS.length + CUSTOMS.length} installed`);
  assert.equal(dom.get('themePanelChoices').hidden, false);
  assert.equal(dom.get('themeCssTab').hidden, true);
  assert.equal(dom.get('themeThemesActions').hidden, false);
  assert.equal(dom.get('themeCssActivePill').hidden, true);

  const search = dom.get('themeSearch');
  search.value = 'sun';
  search.dispatch('input');
  assert.deepEqual(
    [...host('themePanelChoices').querySelectorAll('.themeChoice')].map((item) => item.getAttribute('data-theme-id')),
    ['user-sunset'],
  );
  assert.equal(dom.get('themeInstalledCount').textContent, `1 of ${BUILTINS.length + CUSTOMS.length} installed`);

  search.value = 'zzz';
  search.dispatch('input');
  assert.equal(dom.get('themePanelChoices').hidden, true);
  assert.equal(dom.get('themeEmptyState').hidden, false);
  assert.match(dom.get('themeEmptyState').textContent, /No themes match "zzz"/);

  search.value = '';
  search.dispatch('input');
  assert.equal(dom.get('themePanelChoices').hidden, false);
  assert.equal(dom.get('themePanelChoices').querySelectorAll('.themeChoice').length, BUILTINS.length + CUSTOMS.length);

  dom.get('themeTabCss').click();
  assert.equal(themeUi.activeThemePageTab(), 'css');
  assert.equal(dom.get('themePanelThemes').hidden, true);
  assert.equal(dom.get('themeCssTab').hidden, false);
  assert.equal(dom.get('themeTabCss').getAttribute('aria-selected'), 'true');
  assert.equal(dom.get('themeTabThemes').getAttribute('aria-selected'), 'false');
  assert.equal(dom.get('themeThemesActions').hidden, true);
  assert.equal(dom.get('themeCssActivePill').hidden, false);
  assert.equal(dom.get('themeCssActiveName').textContent, 'Dark');
  assert.match(dom.get('themesSubtitle').textContent, /Your installed themes and your own CSS/);

  dom.get('themeTabThemes').click();
  assert.equal(themeUi.activeThemePageTab(), 'themes');
  assert.equal(dom.get('themePanelThemes').hidden, false);
  assert.equal(dom.get('themeCssTab').hidden, true);
  assert.match(dom.get('themesSubtitle').textContent, /All your installed themes/);

  dom.get('themeTabs').dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.equal(themeUi.activeThemePageTab(), 'css', 'arrow keys move between the top tabs');
  assert.equal(dom.document.activeElement, dom.get('themeTabCss'));
});

test('the Themes tab keeps one card list and syncs the selection footer', async () => {
  reset();
  await themeUi.initThemeUi();
  const panelIds = [...host('themePanelChoices').querySelectorAll('.themeChoice')].map((item) =>
    item.getAttribute('data-theme-id'),
  );
  assert.ok(panelIds.includes('user-sunset'));
  assert.match(dom.get('themeSelectedText').textContent, /^Dark is selected\./);

  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-sunset' && cardIn('themePanelChoices', 'user-sunset')?.getAttribute('aria-checked') === 'true',
    'panel choice selects Sunset',
  );
  assert.match(dom.get('themeSelectedText').textContent, /^Sunset is selected\./);
  assert.equal(dom.get('themeCssActiveName').textContent, 'Sunset');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-sunset'), 'selection focus stays in the card grid');

  cardIn('themePanelChoices', 'light').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'light' && cardIn('themePanelChoices', 'light')?.getAttribute('aria-checked') === 'true',
    'panel choice selects Light',
  );
  assert.equal(cardIn('themePanelChoices', 'user-sunset').getAttribute('aria-checked'), 'false');
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'light'));

  const panelHost = host('themePanelChoices');
  cardIn('themePanelChoices', 'light').focus();
  panelHost.onkeydown({ key: 'ArrowRight', target: cardIn('themePanelChoices', 'light'), preventDefault() {} });
  await waitFor(
    () => core.state.lib.settings.themeId === 'midnight' && cardIn('themePanelChoices', 'midnight')?.getAttribute('aria-checked') === 'true',
    'arrow key selects Midnight',
  );
  assert.match(dom.get('themeSelectedText').textContent, /^Midnight is selected\./);
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'midnight'));
});

test('the sidebar opens the Themes page, reveals the active card, and Escape returns focus', async () => {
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
  assert.equal(dom.document.activeElement, nav, 'sidebar focus stays on the Themes item');
  assert.deepEqual(revealed, [{ block: 'nearest' }], 'the active card is scrolled into view');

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
  nav.focus();
  nav.click();
  assert.equal(core.state.view, 'themes');
  let prevented2 = false;
  dom.window.dispatch('keydown', {
    key: 'Escape',
    preventDefault() {
      prevented2 = true;
    },
  });
  assert.equal(core.state.view, 'settings', 'Escape returns to the view that opened the Themes page');
  assert.equal(dom.document.activeElement, nav);
  assert.equal(prevented2, true);
});

test('import, export and delete work from the selected theme card', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();

  nextImport = 'Ocean Breeze';
  dom.get('btnThemeImport').click();
  await waitFor(() => /Theme "Ocean Breeze" imported with 0 snippets\./.test(dom.get('themeManageStatus').textContent), 'import status');
  assert.ok(cardIn('themePanelChoices', 'user-ocean-breeze'), 'the page shows the imported card');
  assert.deepEqual(scene().includes('user-ocean-breeze:false'), true);

  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');
  assert.match(dom.get('btnThemeExport').title, /Export "Sunset"/);
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  dom.get('btnThemeExport').click();
  await waitFor(() => /Theme "Sunset" exported to C:\\exports\\Sunset\.sbtheme\./.test(core.toastsEl.textContent), 'export toast');
  assert.deepEqual(calls.export, ['user-sunset']);

  dom.get('btnThemeDelete').click();
  assert.equal(dom.get('themeDeleteDialog').open, true);
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset"/);
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset" deleted\. Switched back to Dark\./.test(dom.get('themeManageStatus').textContent), 'delete status');
  assert.equal(cardIn('themePanelChoices', 'user-sunset'), null);
  assert.equal(cardIn('themePanelChoices', 'dark').classList.contains('active'), true);
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'dark'), 'delete focus returns to the active card');
  assert.match(dom.get('themeSelectedText').textContent, /^Dark is selected\./);

  cardIn('themePanelChoices', 'user-ocean').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'user-ocean' && cardIn('themePanelChoices', 'user-ocean')?.classList.contains('active'),
    'panel selection updates the active card',
  );
  assert.match(dom.get('themeSelectedText').textContent, /^Ocean Breeze is selected\./);
  assert.deepEqual(calls.set.at(-1), 'user-ocean');
});

test('Duplicate copies the selected theme and New theme creates one and opens the editor', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();

  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');
  dom.get('btnThemeDuplicate').click();
  await waitFor(() => /Theme "Sunset copy" created\./.test(dom.get('themeManageStatus').textContent), 'duplicate status');
  assert.deepEqual(calls.duplicate, [{ id: 'user-sunset', name: undefined }]);
  assert.equal(core.state.lib.settings.themeId, 'user-sunset-copy');
  assert.ok(cardIn('themePanelChoices', 'user-sunset-copy')?.classList.contains('active'));
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-sunset-copy'));

  dom.get('btnThemeNew').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens for the new theme');
  assert.deepEqual(calls.duplicate.at(-1), { id: 'user-sunset-copy', name: 'New theme' });
  assert.equal(core.state.lib.settings.themeId, 'user-new-theme');
  assert.equal(calls.editor.at(-1), 'user-new-theme');
  assert.equal(dom.get('themeEditorName').value, 'New theme');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closed');
  assert.ok(cardIn('themePanelChoices', 'user-new-theme'), 'the new theme stays in the grid');
});

test('Duplicate and Delete keep keyboard focus usable when the selected theme sits in a folded group', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');

  const groupPart = (id, selector) =>
    dom.get('themePanelChoices').querySelector(`.themeGroup[data-group-id="${id}"] ${selector}`);
  const userToggle = groupPart('user', '.themeGroupToggle');
  const builtinToggle = groupPart('builtin', '.themeGroupToggle');
  userToggle.click();
  assert.equal(groupPart('user', '.themeGroupBody').hidden, true);

  dom.get('btnThemeDuplicate').click();
  await waitFor(() => /Theme "Sunset copy" created\./.test(dom.get('themeManageStatus').textContent), 'duplicate status');
  assert.equal(core.state.lib.settings.themeId, 'user-sunset-copy');
  assert.equal(
    dom.document.activeElement,
    groupPart('user', '.themeGroupToggle'),
    'duplicate focus falls back to the folded group header',
  );

  groupPart('builtin', '.themeGroupToggle').click();
  assert.equal(groupPart('builtin', '.themeGroupBody').hidden, true);
  dom.get('btnThemeDelete').click();
  assert.equal(dom.get('themeDeleteDialog').open, true);
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset copy" deleted\. Switched back to Dark\./.test(dom.get('themeManageStatus').textContent), 'delete status');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(
    dom.document.activeElement,
    groupPart('builtin', '.themeGroupToggle'),
    'delete focus falls back to the folded built-in header',
  );
});

test('Escape in the theme editor goes back to the Themes page and never stops all sounds', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('settings');
  dom.get('navThemes').click();
  assert.equal(core.state.view, 'themes');

  dom.get('btnThemeEdit').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens on the Themes page');
  dom.window.dispatch('keydown', { key: 'Escape' });
  await waitFor(() => dom.get('themeEditorPage').hidden, 'Escape closes the editor page');
  assert.equal(core.state.view, 'themes', 'Escape in the editor does not close the Themes page');
  assert.equal(dom.get('themePageMain').hidden, false, 'the Themes tab returns');
  assert.equal(stopAllCalls, 0, 'Escape in the editor never stops all sounds');
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'editor rollback finishes');

  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');
  dom.get('btnThemeDelete').click();
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete dialog opens on the Themes page');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'themes', 'Escape in the delete dialog does not close the Themes page');
  assert.equal(dom.get('themeDeleteDialog').open, true, 'the delete dialog keeps its own Escape handling');
  assert.equal(stopAllCalls, 0);
  dom.get('btnThemeDeleteCancel').click();
  assert.equal(dom.get('themeDeleteDialog').open, false);
  assert.equal(cardIn('themePanelChoices', 'user-sunset') !== null, true, 'cancel keeps the theme');
});

test('the Themes page returns to the view that opened it', async () => {
  reset();
  await themeUi.initThemeUi();
  core.setView('deck');
  const nav = dom.get('navThemes');
  nav.focus();
  nav.click();
  assert.equal(core.state.view, 'themes');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'deck', 'closing returns to the view that opened the page');
  assert.equal(dom.document.activeElement, nav, 'sidebar focus is restored from another view');
});

test('Edit theme in the Themes page returns focus to the card after cancel and save', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  dom.get('btnThemeEdit').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens from the page');
  assert.equal(calls.editor.at(-1), 'dark');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closed');
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'cancel focus returns to the card');
  assert.equal(core.state.view, 'themes', 'closing the editor keeps the Themes page open');

  dom.get('btnThemeEdit').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor reopens');
  dom.get('btnThemeEditorSave').click();
  await waitFor(() => calls.saveEditor.length === 1 && dom.get('themeEditorPage').hidden, 'save closes the editor');
  assert.equal(core.state.lib.settings.themeId, 'user-dark-custom');
  assert.ok(cardIn('themePanelChoices', 'user-dark-custom'));
  assert.match(dom.get('themeSelectedText').textContent, /^Dark custom is selected\./);
  assert.equal(dom.document.activeElement, cardIn('themePanelChoices', 'user-dark-custom'), 'save focus returns to the new card');
  assert.match(core.toastsEl.textContent, /Theme "Dark custom" created\./);
});

test('Edit theme edits the selected custom theme and Cancel keeps it active', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  cardIn('themePanelChoices', 'user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'Sunset selected');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Sunset"/);
  dom.get('btnThemeEdit').click();
  await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens for the selected theme');
  assert.equal(calls.editor.at(-1), 'user-sunset');
  assert.equal(dom.get('themeEditorName').disabled, false);
  assert.equal(dom.get('themeEditorName').value, 'Sunset');
  assert.match(dom.get('themeEditorNote').textContent, /Editing "Sunset" in place/);
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset', 'preview shows the selected theme');
  dom.get('btnThemeEditorCancel').click();
  await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closed');
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'user-sunset'), 'focus returns to the selected card');
  assert.equal(core.state.lib.settings.themeId, 'user-sunset', 'selected theme stays active');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset', 'theme layer restored');

  cardIn('themePanelChoices', 'dark').click();
  await waitFor(() => core.state.lib.settings.themeId === 'dark', 'Dark selected');
  assert.match(dom.get('btnThemeEdit').title, /Edit "Dark" \(saves a custom copy\)/);
});

test('Escape keeps the Themes page open while a theme dialog is open', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  const tokensDialog = dom.get('themeTokensDialog');
  tokensDialog.open = true;
  assert.equal(manage.closeThemesPanel(), false, 'page cannot close behind the tokens dialog');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'themes', 'Escape keeps the page open for the tokens dialog');
  tokensDialog.open = false;
  const unsavedDialog = dom.get('themeEditorUnsavedDialog');
  unsavedDialog.open = true;
  assert.equal(manage.closeThemesPanel(), false, 'page cannot close behind the editor prompt');
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(core.state.view, 'themes', 'Escape keeps the page open for the editor prompt');
  unsavedDialog.open = false;
  assert.equal(manage.closeThemesPanel(), true, 'page closes after the dialogs close');
  assert.equal(core.state.view, 'sounds');
});

test('Duplicate and New theme ask about unsaved custom CSS before switching the active theme', async () => {
  reset();
  await themeUi.initThemeUi();
  dom.get('navThemes').click();
  const area = dom.get('themeCssText');
  area.value = ':root { --accent: #ff0000; }';
  const unsavedDialog = dom.get('themeCssUnsavedDialog');

  const duplicatesBefore = calls.duplicate.length;
  dom.get('btnThemeDuplicate').click();
  await waitFor(() => unsavedDialog.open, 'Duplicate asks before discarding custom CSS');
  assert.equal(calls.duplicate.length, duplicatesBefore, 'Duplicate does not start while the prompt is open');
  dom.get('btnThemeCssUnsavedCancel').click();
  assert.equal(unsavedDialog.open, false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.duplicate.length, duplicatesBefore, 'Cancel keeps the current theme and starts no copy');

  dom.get('btnThemeNew').click();
  await waitFor(() => unsavedDialog.open, 'New theme asks before discarding custom CSS');
  assert.equal(calls.duplicate.length, duplicatesBefore, 'New theme does not start while the prompt is open');
  dom.get('btnThemeCssUnsavedCancel').click();
  assert.equal(unsavedDialog.open, false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.duplicate.length, duplicatesBefore, 'Cancel keeps New theme closed');
  area.value = '';
});

test('the Themes page stays open while the editor is still opening', async () => {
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
    assert.equal(manage.closeThemesPanel(), false, 'page cannot close while opening');
    dom.window.dispatch('keydown', { key: 'Escape' });
    assert.equal(core.state.view, 'themes', 'Escape keeps the page open while opening');
    assert.equal(dom.get('themeEditorPage').hidden, true);
    release();
    await waitFor(() => !dom.get('themeEditorPage').hidden, 'editor opens after the request finishes');
    dom.get('btnThemeEditorCancel').click();
    await waitFor(() => dom.get('themeEditorPage').hidden, 'editor closed');
  } finally {
    window.api.getThemeEditor = original;
  }
});

test('deleting the active theme returns focus to the new active card', async () => {
  reset();
  activeId = 'user-sunset';
  core.state.lib.settings.themeId = 'user-sunset';
  await themeUi.initThemeUi();
  await waitFor(() => cardIn('themePanelChoices', 'user-sunset')?.classList.contains('active'), 'Sunset active');
  core.setView('settings');
  dom.get('navThemes').click();
  await waitFor(() => cardIn('themePanelChoices', 'user-sunset')?.classList.contains('active'), 'Sunset card shown');
  dom.get('btnThemeDelete').click();
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete confirm opens');
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(
    () => core.state.lib.settings.themeId === 'dark' && cardIn('themePanelChoices', 'dark')?.classList.contains('active'),
    'fallback to Dark',
  );
  await waitFor(() => dom.document.activeElement === cardIn('themePanelChoices', 'dark'), 'focus returns to active card');
  assert.equal(core.state.view, 'themes', 'the page stays open after delete');
  assert.equal(cardIn('themePanelChoices', 'dark').classList.contains('active'), true);
  assert.match(dom.get('themeSelectedText').textContent, /^Dark is selected\./);
  assert.equal(cardIn('themePanelChoices', 'user-sunset'), null);
  assert.match(dom.get('themeManageStatus').textContent, /Switched back to Dark\./);
  assert.match(core.toastsEl.textContent, /Switched back to Dark\./);
});

test('both unsaved prompts keep their titles, labels and button order', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const dialogBlock = (id) => {
    const match = new RegExp(`<dialog id="${id}"[\\s\\S]*?</dialog>`).exec(html);
    assert.ok(match, `${id} exists`);
    return match[0];
  };
  const buttons = (block) =>
    [...block.matchAll(/<button id="([^"]+)" class="([^"]+)" type="button">([^<]+)<\/button>/g)].map((match) => ({
      id: match[1],
      className: match[2],
      label: match[3],
    }));
  const css = dialogBlock('themeCssUnsavedDialog');
  assert.match(css, /aria-labelledby="themeCssUnsavedTitle"/);
  assert.match(css, /<h2 id="themeCssUnsavedTitle">Unsaved custom CSS<\/h2>/);
  assert.match(css, /<p id="themeCssUnsavedText"><\/p>/);
  assert.deepEqual(buttons(css), [
    { id: 'btnThemeCssUnsavedCancel', className: 'btn ghost', label: 'Cancel' },
    { id: 'btnThemeCssUnsavedDiscard', className: 'btn danger', label: 'Discard' },
    { id: 'btnThemeCssUnsavedSave', className: 'btn primary', label: 'Save' },
  ]);
  const editor = dialogBlock('themeEditorUnsavedDialog');
  assert.match(editor, /aria-labelledby="themeEditorUnsavedTitle"/);
  assert.match(editor, /<h2 id="themeEditorUnsavedTitle">Unsaved theme changes<\/h2>/);
  assert.match(editor, /<p id="themeEditorUnsavedText"><\/p>/);
  assert.deepEqual(buttons(editor), [
    { id: 'btnThemeEditorUnsavedCancel', className: 'btn ghost', label: 'Cancel' },
    { id: 'btnThemeEditorUnsavedDiscard', className: 'btn danger', label: 'Discard' },
    { id: 'btnThemeEditorUnsavedSave', className: 'btn primary', label: 'Save' },
  ]);
});
