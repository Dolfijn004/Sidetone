// Safe mode in the renderer: Dark layer, disabled theme/CSS controls, saved
// theme id untouched, the English notice and the Restart normally button.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, themeSummaryFor } = require('../dist/src/shared/themes.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const HARBOR = {
  id: 'user-harbor',
  name: 'Harbor',
  description: 'Harbor test theme.',
  base: 'dark',
  source: 'user',
  swatches: {
    '--bg': '#101418',
    '--surface': '#1b222a',
    '--accent': '#d97757',
    '--ok': '#4fd1a5',
    '--text': '#eef2f7',
  },
};
const HARBOR_PAYLOAD = {
  id: 'user-harbor',
  css: ':root {\n  --bg: #101418;\n  --accent: #d97757;\n  color-scheme: dark;\n}\n/* HARBOR_THEME_CSS */\n:root {\n  --bg: #101820;\n}\n',
};
const SNIPPET_CSS = ':root {\n  --accent: #ff0055;\n}\n';

const calls = {
  listThemes: 0,
  getActive: 0,
  set: [],
  cssList: 0,
  cssLoad: 0,
  cssSave: 0,
  cssRename: 0,
  cssToggle: 0,
  cssDelete: 0,
  importTheme: 0,
  exportTheme: 0,
  deleteTheme: 0,
  duplicateTheme: 0,
  getEditor: 0,
  saveEditor: 0,
};
let listResult = [HARBOR, ...BUILTINS];
let activeId = 'dark';
let restartCalls = 0;

function payloadFor(id) {
  if (id === 'user-harbor') return HARBOR_PAYLOAD;
  const theme = THEMES.find((entry) => entry.id === id) ?? THEMES[0];
  return {
    id: theme.id,
    css: `:root {\n  --bg: ${theme.tokens['--bg']};\n  --accent: ${theme.tokens['--accent']};\n  color-scheme: ${theme.base};\n}`,
  };
}

const dom = installAppDom({
  api: {
    platform: 'win32',
    safeMode: true,
    themeCssDisabled: true,
    restartNormally: async () => {
      restartCalls += 1;
      return true;
    },
    listThemes: async () => {
      calls.listThemes += 1;
      return listResult;
    },
    getActiveTheme: async () => {
      calls.getActive += 1;
      return payloadFor(activeId);
    },
    setActiveTheme: async (id) => {
      calls.set.push(id);
      activeId = id;
      return payloadFor(id);
    },
    getThemeAccent: async () => ({
      themeId: activeId === 'user-harbor' ? 'user-harbor' : activeId,
      themeName: activeId === 'user-harbor' ? 'Harbor' : activeId,
      accent: '#d97757',
      accentHex: '#d97757',
      originalAccent: null,
      originalAccentHex: null,
      sourceName: null,
      canReset: false,
      accentLocked: false,
    }),
    listThemeCss: async (themeId) => {
      calls.cssList += 1;
      return {
        themeId,
        snippets: [{ file: 'harbor-glow.css', name: 'Harbor Glow', themeId, enabled: true }],
        activeFile: 'harbor-glow.css',
      };
    },
    loadThemeCss: async (themeId, file) => {
      calls.cssLoad += 1;
      return { file, name: 'Harbor Glow', themeId, enabled: true, css: SNIPPET_CSS };
    },
    saveThemeCss: async (request) => {
      calls.cssSave += 1;
      return { file: 'new.css', name: request.name, themeId: request.themeId, enabled: true, css: request.css };
    },
    renameThemeCss: async (request) => {
      calls.cssRename += 1;
      return { file: request.file, name: request.name, themeId: request.themeId, enabled: true, css: SNIPPET_CSS };
    },
    setThemeCssEnabled: async (request) => {
      calls.cssToggle += 1;
      return { file: request.file, name: 'Harbor Glow', themeId: request.themeId, enabled: request.enabled, css: SNIPPET_CSS };
    },
    deleteThemeCss: async (request) => {
      calls.cssDelete += 1;
      return { deletedFile: request.file, activeFile: null };
    },
    importTheme: async () => {
      calls.importTheme += 1;
      return null;
    },
    exportTheme: async () => {
      calls.exportTheme += 1;
      return null;
    },
    deleteTheme: async () => {
      calls.deleteTheme += 1;
      return { deletedId: 'user-harbor', deletedName: 'Harbor', fellBack: false, activeId: 'dark', active: payloadFor('dark') };
    },
    duplicateTheme: async () => {
      calls.duplicateTheme += 1;
      return { id: 'user-copy', name: 'Harbor copy', description: '', base: 'dark', active: payloadFor('dark') };
    },
    getThemeEditor: async () => {
      calls.getEditor += 1;
      return null;
    },
    saveThemeEditor: async () => {
      calls.saveEditor += 1;
      return { id: 'dark', name: 'Dark', description: '', created: false, active: payloadFor('dark') };
    },
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function zeroCalls() {
  calls.listThemes = 0;
  calls.getActive = 0;
  calls.set.length = 0;
  calls.cssList = 0;
  calls.cssLoad = 0;
  calls.cssSave = 0;
  calls.cssRename = 0;
  calls.cssToggle = 0;
  calls.cssDelete = 0;
  calls.importTheme = 0;
  calls.exportTheme = 0;
  calls.deleteTheme = 0;
  calls.duplicateTheme = 0;
  calls.getEditor = 0;
  calls.saveEditor = 0;
}

function reset({ safeMode = true, cssDisabled = true, savedTheme = 'user-harbor', active = 'dark' } = {}) {
  dom.api.safeMode = safeMode;
  dom.api.themeCssDisabled = cssDisabled;
  activeId = active;
  restartCalls = 0;
  zeroCalls();
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: savedTheme },
  };
  dom.get('themePanelChoices').replaceChildren();
  dom.get('btnSafeModeRestart').disabled = false;
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
}

function cards() {
  return [...dom.get('themePanelChoices').querySelectorAll('.themeChoice')];
}

function card(id) {
  return dom.get('themePanelChoices').querySelector(`.themeChoice[data-theme-id="${id}"]`);
}

test('safe mode shows the English notice and Restart normally, applies only Dark and disables theme controls', async () => {
  reset();
  await themeUi.initThemeUi();

  const banner = dom.get('safeModeBanner');
  assert.equal(banner.hidden, false, 'safe-mode banner is visible');
  assert.equal(
    dom.get('safeModeNotice').textContent,
    'Safe mode is on. Your theme and custom CSS are skipped this session.',
  );
  const restart = dom.get('btnSafeModeRestart');
  assert.equal(restart.textContent, 'Restart normally');
  assert.equal(restart.hidden, false);

  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--bg: #0b0d12;/);
  assert.doesNotMatch(dom.get('sidetone-theme-tokens').textContent, /101418|101820|HARBOR/);
  assert.equal(core.state.lib.settings.themeId, 'user-harbor', 'the saved theme id stays untouched for a normal restart');
  assert.equal(calls.set.length, 0);
  assert.equal(calls.listThemes, 0, 'safe mode uses built-in cards without loading custom themes');
  assert.equal(calls.getActive, 0, 'safe mode does not ask main for the custom active theme');
  assert.equal(calls.cssList, 0, 'snippets are not listed in safe mode');
  assert.equal(calls.cssLoad, 0, 'snippets are not loaded in safe mode');

  const all = cards();
  assert.deepEqual(all.map((entry) => entry.getAttribute('data-theme-id')), BUILTINS.map((entry) => entry.id));
  assert.equal(all.every((entry) => entry.disabled === true), true, 'theme cards are disabled in safe mode');
  assert.equal(card('dark').getAttribute('aria-checked'), 'true');
  assert.equal(card('dark').querySelector('.themeChoiceCheck') !== null, true);
  assert.equal(dom.get('themeSelectedText').textContent.startsWith('Dark is selected.'), true);
  assert.equal(dom.get('themeInstalledCount').textContent, `${BUILTINS.length} installed`);

  assert.equal(dom.get('btnThemeEdit').disabled, true);
  assert.equal(dom.get('btnThemeEdit').title, 'Theme editing is off in safe mode.');
  assert.equal(dom.get('btnThemeImport').disabled, true);
  assert.equal(dom.get('btnThemeNew').disabled, true);
  assert.equal(dom.get('btnThemeDuplicate').disabled, true);
  assert.equal(dom.get('btnThemeExport').disabled, true);
  assert.equal(dom.get('btnThemeDelete').disabled, true);
  assert.equal(dom.get('btnThemeAccentReset').disabled, true);
  assert.equal(dom.get('themeAccent').disabled, true);
  assert.equal(dom.get('themeAccentHint').textContent, 'Accent changes are off in safe mode.');
  assert.equal(dom.get('btnThemeCssSave').disabled, true);
  assert.equal(dom.get('btnThemeCssNew').disabled, true);
  assert.equal(dom.get('themeCssEnabled').disabled, true);
  assert.equal(dom.get('themeCssText').disabled, true);
  assert.match(dom.get('themeCssStatus').textContent, /^Custom CSS is skipped in safe mode\./);
  assert.equal(dom.get('sidetone-theme-custom-css').textContent, '', 'no custom CSS is applied');

  // Disabled cards and CSS controls cannot call main or apply anything.
  card('dark').click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls.set, []);
  assert.equal(calls.cssSave, 0);

  restart.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(restartCalls, 1, 'Restart normally calls the restart channel');
  assert.equal(restart.disabled, true, 'the restart button disables while the app restarts');
});

test('normal start hides the banner and restores the saved theme and custom CSS', async () => {
  reset({ safeMode: false, cssDisabled: false, savedTheme: 'user-harbor', active: 'user-harbor' });
  listResult = [HARBOR, ...BUILTINS];
  await themeUi.initThemeUi();

  assert.equal(dom.get('safeModeBanner').hidden, true);
  assert.equal(dom.document.documentElement.dataset.theme, 'user-harbor');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /HARBOR_THEME_CSS/);
  assert.equal(calls.listThemes, 1);
  assert.equal(calls.getActive, 1);
  assert.equal(calls.cssList, 1);
  assert.equal(calls.cssLoad, 1);
  assert.equal(dom.get('sidetone-theme-custom-css').textContent, SNIPPET_CSS);
  assert.equal(core.state.lib.settings.themeId, 'user-harbor');
  assert.equal(card('user-harbor').disabled, false);
  assert.equal(dom.get('btnThemeImport').disabled, false);
});

test('--disable-theme-css skips custom CSS in the renderer without safe mode', async () => {
  reset({ safeMode: false, cssDisabled: true, savedTheme: 'user-harbor', active: 'user-harbor' });
  listResult = [HARBOR, ...BUILTINS];
  await themeUi.initThemeUi();

  assert.equal(dom.get('safeModeBanner').hidden, true, 'the safe-mode notice stays off');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-harbor');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /HARBOR_THEME_CSS/);
  assert.equal(calls.cssList, 0);
  assert.equal(calls.cssLoad, 0);
  assert.equal(dom.get('sidetone-theme-custom-css').textContent, '');
  assert.equal(dom.get('btnThemeCssSave').disabled, true);
  assert.match(dom.get('themeCssStatus').textContent, /Custom CSS is disabled for this session\./);
});

test('Restart normally reports a failed relaunch and lets the user try again', async () => {
  const original = dom.api.restartNormally;
  reset();
  dom.api.restartNormally = async () => {
    restartCalls += 1;
    return false;
  };
  try {
    await themeUi.initThemeUi();
    const restart = dom.get('btnSafeModeRestart');
    restart.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(restartCalls, 1);
    assert.equal(restart.disabled, false, 'the button is usable again after a failed relaunch');
    assert.match(core.toastsEl.textContent, /Could not restart normally\. Please try again\./);
  } finally {
    dom.api.restartNormally = original;
  }
});
