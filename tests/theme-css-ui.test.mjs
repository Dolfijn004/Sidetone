// Custom CSS block in the Themes panel: apply/remove with theme switches, save
// validation errors, name preservation, unsaved prompt and delete cleanup.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, themeSummaryFor } = require('../dist/src/shared/themes.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const { serializeThemeCssFile } = require('../dist/src/shared/theme-css.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
const DARK = THEMES.find((theme) => theme.id === 'dark');
const SUNSET = {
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
};

const CSS_A = ':root {\n  --accent: #ff0000;\n}';
const CSS_B = ':root {\n  --accent: #00aa00;\n}';
const CSS_SAVE = ':root { --accent: #123456; }';

let listResult = [...BUILTINS, SUNSET];
let activeId = 'dark';
let store;
let root = '';
const roots = [];

after(async () => {
  for (const temp of roots) await fsp.rm(temp, { recursive: true, force: true });
});

function payloadFor(id) {
  const tokens = THEMES[0].tokens;
  return {
    id,
    css: `:root {\n  --bg: ${tokens['--bg']};\n  --surface: ${tokens['--surface']};\n  --accent: ${tokens['--accent']};\n}`,
  };
}

let apiHooks = {};

const dom = installAppDom({
  api: {
    platform: 'win32',
    listThemes: async () => listResult,
    getActiveTheme: async () => payloadFor(activeId),
    setActiveTheme: async (id) => {
      activeId = listResult.some((theme) => theme.id === id) ? id : 'dark';
      return payloadFor(activeId);
    },
    listThemeCss: (themeId) => (apiHooks.list ? apiHooks.list(themeId) : store.list(themeId)),
    loadThemeCss: (themeId, file) => (apiHooks.load ? apiHooks.load(themeId, file) : store.load(themeId, file)),
    saveThemeCss: (request) => (apiHooks.save ? apiHooks.save(request) : store.save(request)),
    renameThemeCss: (request) => (apiHooks.rename ? apiHooks.rename(request) : store.rename(request)),
    setThemeCssEnabled: (request) =>
      apiHooks.setEnabled ? apiHooks.setEnabled(request) : store.setEnabled(request),
    deleteThemeCss: (request) => (apiHooks.delete ? apiHooks.delete(request) : store.remove(request)),
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');
const manage = await import('../dist/renderer/renderer-theme-manage.js');

function cssEl() {
  return dom.get('sidetone-theme-custom-css');
}

function appliedCss() {
  return cssEl()?.textContent ?? '';
}

async function waitFor(check, message = 'condition') {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(
    `timed out waiting for ${message} (active=${activeId}, picker=${dom.get('themeCssSnippet')?.value}, status=${dom.get('themeCssStatus')?.textContent}, options=${[...(dom.get('themeCssSnippet')?.children ?? [])].map((o) => o.getAttribute('value') ?? o.value).join(',')})`,
  );
}

function themeCard(hostId, id) {
  return dom.get(hostId).querySelector(`.themeChoice[data-theme-id="${id}"]`);
}

function setTextarea(value) {
  const area = dom.get('themeCssText');
  area.value = value;
  area.dispatch('input');
}

async function cleanDraftForReset() {
  const dirty = dom.get('themeCssDirty');
  if (!dirty || dirty.hidden || dom.get('themeChoices').children.length === 0) {
    // Close any stray dialog from a failed assertion state.
    for (const id of ['themeCssUnsavedDialog', 'themeCssNameDialog', 'themeCssDeleteDialog']) {
      const dialog = dom.get(id);
      if (dialog?.open) dialog.close();
    }
    return;
  }
  const target = activeId === 'dark' ? 'light' : 'dark';
  themeCard('themeChoices', target)?.click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before reset');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(
    () => !dom.get('themeCssUnsavedDialog').open && activeId === target,
    'discard before reset',
  );
}

async function reset({ active = 'dark', seed } = {}) {
  await cleanDraftForReset();
  apiHooks = {};
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-css-ui-'));
  roots.push(root);
  store = createThemeCssStore({ userData: root });
  listResult = [...BUILTINS, SUNSET];
  activeId = active;
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: active },
  };
  dom.get('themeChoices').replaceChildren();
  core.toastsEl.replaceChildren();
  dom.get('themeCssStatus').textContent = '';
  dom.get('themeCssStatus').classList.remove('bad');
  dom.get('themeCssDirty').hidden = true;
  if (seed) await seed(store);
  await themeUi.initThemeUi();
}

async function cssFiles() {
  try {
    return (await fsp.readdir(path.join(root, 'themes'))).filter((name) => name.endsWith('.css')).sort();
  } catch {
    return [];
  }
}

test('Custom CSS applies on top of the theme tokens and follows theme switches', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'light', name: 'Daylight', css: CSS_B });
    },
  });
  assert.equal(dom.get('themeCssFor').textContent, 'For Dark');
  assert.equal(dom.get('themeCssText').value, CSS_A);
  assert.equal(dom.get('themeCssSnippet').value, 'neon.css');
  assert.deepEqual(
    [...dom.get('themeCssSnippet').children].map((option) => option.textContent),
    ['Neon'],
  );
  assert.equal(dom.get('btnThemeCssRename').disabled, false);
  assert.equal(dom.get('btnThemeCssDelete').disabled, false);
  assert.equal(dom.get('themeCssDirty').hidden, true);
  assert.equal(appliedCss(), CSS_A, 'custom CSS style layer is applied');
  // The fake DOM keeps unregistered ids as standalone stubs, so check the
  // style layer itself and, when the token layer is attached, its order.
  const custom = cssEl();
  const tokenEl = dom.get('sidetone-theme-tokens');
  if (tokenEl?.parentNode && tokenEl.parentNode === custom?.parentNode) {
    const idOrder = custom.parentNode.children.map((child) => child.id);
    assert.ok(
      idOrder.indexOf('sidetone-theme-tokens') < idOrder.indexOf('sidetone-theme-custom-css'),
      'custom CSS layer comes after the token layer',
    );
  }

  themeCard('themeChoices', 'light').click();
  await waitFor(() => activeId === 'light' && appliedCss() === CSS_B, 'Light snippet applies');
  assert.equal(dom.get('themeCssFor').textContent, 'For Light');
  assert.equal(dom.get('themeCssText').value, CSS_B);
  assert.equal(dom.get('themeCssSnippet').value, 'daylight.css');

  themeCard('themeChoices', 'user-sunset').click();
  await waitFor(() => activeId === 'user-sunset' && appliedCss() === '', 'custom layer disappears without a snippet');
  assert.equal(dom.get('themeCssText').value, '');
  assert.equal(dom.get('themeCssSnippet').children.length, 0);
  assert.equal(dom.get('themeCssSnippet').disabled, true);
  assert.equal(dom.get('btnThemeCssRename').disabled, true);
  assert.equal(dom.get('btnThemeCssDelete').disabled, true);
  assert.equal(dom.get('themeCssFor').textContent, 'For Sunset');

  themeCard('themeChoices', 'dark').click();
  await waitFor(() => activeId === 'dark' && appliedCss() === CSS_A, 'Dark snippet returns');
  assert.equal(dom.get('themeCssText').value, CSS_A);
  assert.equal(dom.get('themeCssSnippet').value, 'neon.css');
});

test('save validates CSS, keeps the existing snippet on errors, and saves copies and renames', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const cssNew = ':root {\n  --accent: #aabbcc;\n}';
  setTextarea(cssNew);
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(dom.get('themeCssDirty').textContent, 'Unsaved changes.');
  dom.get('btnThemeCssSave').click();
  await waitFor(() => appliedCss() === cssNew && dom.get('themeCssDirty').hidden, 'save applies new CSS');
  assert.equal((await store.load('dark', 'neon.css')).css, cssNew);
  assert.equal(dom.get('themeCssStatus').textContent, 'Saved custom CSS "Neon".');
  const raw = await fsp.readFile(path.join(root, 'themes', 'neon.css'), 'utf8');
  assert.match(raw, /"name":"Neon"/);

  setTextarea('body { display: none; }');
  dom.get('btnThemeCssSave').click();
  await waitFor(() => /Could not save custom CSS/.test(dom.get('themeCssStatus').textContent), 'invalid save error');
  assert.match(dom.get('themeCssStatus').textContent, /:root/);
  assert.equal((await store.load('dark', 'neon.css')).css, cssNew, 'existing snippet stays');
  assert.equal(appliedCss(), cssNew, 'active CSS layer stays');
  assert.equal(dom.get('themeCssText').value, 'body { display: none; }');
  assert.equal(dom.get('themeCssDirty').hidden, false);

  const cssAs = ':root { --ok: #00ff00; }';
  setTextarea(cssAs);
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'Save as dialog opens');
  assert.equal(dom.get('themeCssNameTitle').textContent, 'Save snippet as');
  assert.equal(dom.get('themeCssNameInput').value, 'Neon copy');
  dom.get('themeCssNameInput').value = 'Mint';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(
    () => !dom.get('themeCssNameDialog').open && appliedCss() === cssAs && (dom.get('themeCssSnippet').value === 'mint.css'),
    'Save as creates and applies Mint',
  );
  assert.equal((await store.load('dark', 'mint.css')).name, 'Mint');
  assert.equal(dom.get('themeCssDirty').hidden, true);
  assert.deepEqual(
    [...dom.get('themeCssSnippet').children].map((option) => option.textContent),
    ['Mint', 'Neon'],
  );
  assert.equal(dom.get('btnThemeCssSaveAs').disabled, false);

  setTextarea(':root { --warn: #123456; }');
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'duplicate Save as dialog opens');
  dom.get('themeCssNameInput').value = 'neon';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(() => !dom.get('themeCssNameDialog').open, 'duplicate dialog closes');
  await waitFor(() => /already exists/i.test(dom.get('themeCssStatus').textContent), 'duplicate error');
  assert.match(dom.get('themeCssStatus').textContent, /Could not save custom CSS/);
  assert.equal((await store.list('dark')).snippets.length, 2);
  assert.equal((await store.load('dark', 'neon.css')).css, cssNew);
  assert.equal((await store.load('dark', 'mint.css')).css, cssAs);
  assert.equal(appliedCss(), cssAs);
  assert.equal(dom.get('themeCssText').value, ':root { --warn: #123456; }');

  const draft = ':root { --warn: #abcdef; }';
  setTextarea(draft);
  dom.get('btnThemeCssRename').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'Rename dialog opens');
  assert.equal(dom.get('themeCssNameTitle').textContent, 'Rename snippet');
  assert.equal(dom.get('themeCssNameInput').value, 'Mint');
  dom.get('themeCssNameInput').value = 'Mint Glow';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(
    () => !dom.get('themeCssNameDialog').open && dom.get('themeCssSnippet').value === 'mint-glow.css',
    'Rename updates file and picker',
  );
  assert.deepEqual(await cssFiles(), ['mint-glow.css', 'neon.css']);
  assert.equal((await store.load('dark', 'mint-glow.css')).name, 'Mint Glow');
  assert.equal((await store.load('dark', 'mint-glow.css')).css, cssAs, 'Rename leaves saved CSS');
  assert.equal(dom.get('themeCssText').value, draft, 'Rename keeps unsaved textarea edits');
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(appliedCss(), cssAs);

  dom.get('btnThemeCssSave').click();
  await waitFor(() => appliedCss() === draft && dom.get('themeCssDirty').hidden, 'saving draft after rename');
  assert.equal((await store.load('dark', 'mint-glow.css')).name, 'Mint Glow');
  assert.equal((await store.load('dark', 'mint-glow.css')).css, draft);

  // Rename the file outside Sidetone, reload the theme and save again: the
  // display name must still come from the snippet metadata.
  await fsp.rename(path.join(root, 'themes', 'mint-glow.css'), path.join(root, 'themes', 'hand-edited.css'));
  themeCard('themeChoices', 'light').click();
  await waitFor(() => activeId === 'light' && appliedCss() === '', 'switch to Light');
  themeCard('themeChoices', 'dark').click();
  await waitFor(
    () => activeId === 'dark' && dom.get('themeCssSnippet').value === 'hand-edited.css',
    'reload dark after external rename',
  );
  assert.deepEqual(
    [...dom.get('themeCssSnippet').children].map((option) => option.textContent),
    ['Mint Glow', 'Neon'],
  );
  const externalCss = ':root { --warn: #fedcba; }';
  setTextarea(externalCss);
  dom.get('btnThemeCssSave').click();
  await waitFor(() => appliedCss() === externalCss && dom.get('themeCssDirty').hidden, 'save renamed file');
  const savedExternal = await store.load('dark', 'hand-edited.css');
  assert.equal(savedExternal.name, 'Mint Glow');
  assert.equal(savedExternal.css, externalCss);
  assert.equal(await fsp.readFile(path.join(root, 'themes', 'hand-edited.css'), 'utf8').then((t) => /"name":"Mint Glow"/.test(t)), true);
  assert.deepEqual(await cssFiles(), ['hand-edited.css', 'neon.css']);
});

test('unsaved CSS asks Save, Discard or Cancel before loading another snippet or theme', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Second', css: CSS_B });
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'light', name: 'Daylight', css: ':root { --accent: #0088ff; }' });
    },
  });
  // Make Neon active (the list starts sorted and loaded Neon).
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');

  const draft = ':root { --accent: #ffffff; }';
  setTextarea(draft);
  themeCard('themeChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'theme switch prompt');
  assert.equal(activeId, 'dark');
  assert.match(dom.get('themeCssUnsavedText').textContent, /Neon/);
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'Cancel closes prompt');
  assert.equal(activeId, 'dark');
  assert.equal(dom.get('themeCssText').value, draft);
  assert.equal(appliedCss(), CSS_A);
  assert.equal(dom.get('themeCssDirty').hidden, false);

  themeCard('themeChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'theme switch prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => activeId === 'light' && appliedCss() === ':root { --accent: #0088ff; }', 'Discard switches theme');
  assert.equal(dom.get('themeCssDirty').hidden, true);
  themeCard('themeChoices', 'dark').click();
  await waitFor(() => activeId === 'dark' && dom.get('themeCssText').value === CSS_A, 'discarded draft was not saved');

  setTextarea(CSS_SAVE);
  themeCard('themeChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'save-before-switch prompt');
  dom.get('btnThemeCssUnsavedSave').click();
  await waitFor(() => activeId === 'light' && dom.get('themeCssUnsavedDialog').open === false, 'Save then switch');
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_SAVE);
  themeCard('themeChoices', 'dark').click();
  await waitFor(() => activeId === 'dark' && appliedCss() === CSS_SAVE, 'saved CSS loads after switch back');

  // Switching the snippet picker while the textarea is dirty.
  const select = dom.get('themeCssSnippet');
  const pickerDraft = ':root { --accent: #0000ff; }';
  setTextarea(pickerDraft);
  select.value = 'second.css';
  select.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'snippet picker prompt');
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'picker Cancel closes');
  assert.equal(select.value, 'neon.css');
  assert.equal(dom.get('themeCssText').value, pickerDraft);
  assert.equal(appliedCss(), CSS_SAVE);

  select.value = 'second.css';
  select.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'picker prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => select.value === 'second.css' && appliedCss() === CSS_B, 'picker Discard loads Second');
  assert.equal(dom.get('themeCssText').value, CSS_B);
  assert.equal(dom.get('themeCssDirty').hidden, true);
});

test('Save on a new unsaved snippet asks for a name before switching themes', async () => {
  await reset();
  const freshCss = ':root { --accent: #445566; }';
  setTextarea(freshCss);
  assert.equal(dom.get('themeCssDirty').hidden, false);
  themeCard('themeChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'new draft prompt');
  dom.get('btnThemeCssUnsavedSave').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'name dialog for new draft');
  dom.get('themeCssNameInput').value = 'Fresh';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(
    () => activeId === 'light' && (dom.get('themeCssSnippet').value === '') && dom.get('themeCssText').value === '',
    'theme switches after saving new snippet',
  );
  const saved = await store.load('dark', 'fresh.css');
  assert.equal(saved.name, 'Fresh');
  assert.equal(saved.css, freshCss);
  themeCard('themeChoices', 'dark').click();
  await waitFor(() => activeId === 'dark' && appliedCss() === freshCss, 'new snippet loads on Dark');
  assert.equal(dom.get('themeCssSnippet').value, 'fresh.css');
});

test('invalid CSS on disk is rejected on load without replacing working CSS and can be deleted', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Second', css: CSS_B });
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'light', name: 'Daylight', css: ':root { --accent: #0088ff; }' });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const secondPath = path.join(root, 'themes', 'second.css');
  const invalid = serializeThemeCssFile('Second', 'dark', 'body { display: none; }');
  await fsp.writeFile(secondPath, invalid);
  const select = dom.get('themeCssSnippet');
  select.value = 'second.css';
  select.dispatch('change');
  await waitFor(() => /Could not load custom CSS/.test(dom.get('themeCssStatus').textContent), 'load error shown');
  assert.match(dom.get('themeCssStatus').textContent, /:root/);
  assert.equal(select.value, 'neon.css', 'selection stays on working snippet');
  assert.equal(dom.get('themeCssText').value, CSS_A);
  assert.equal(appliedCss(), CSS_A, 'working CSS layer stays');
  assert.equal(await fsp.readFile(secondPath, 'utf8'), invalid, 'invalid file stays untouched');

  // Corrupt the only Light snippet, then switch to Light: old Dark CSS must
  // disappear and the error must be visible with the invalid snippet selected.
  const lightPath = path.join(root, 'themes', 'daylight.css');
  const invalidLight = serializeThemeCssFile('Daylight', 'light', '@import "evil.css";');
  await fsp.writeFile(lightPath, invalidLight);
  themeCard('themeChoices', 'light').click();
  await waitFor(
    () => activeId === 'light' && /Could not load custom CSS/.test(dom.get('themeCssStatus').textContent) && /Daylight/.test(dom.get('themeCssStatus').textContent),
    'light load rejected',
  );
  assert.match(dom.get('themeCssStatus').textContent, /At-rules|@import/i);
  assert.equal(appliedCss(), '', 'old theme CSS disappears when the theme changes');
  assert.equal(dom.get('themeCssText').disabled, true);
  assert.equal(dom.get('themeCssSnippet').value, 'daylight.css');
  assert.equal(dom.get('btnThemeCssDelete').disabled, false);
  assert.equal(await fsp.readFile(lightPath, 'utf8'), invalidLight);

  dom.get('btnThemeCssDelete').click();
  await waitFor(() => dom.get('themeCssDeleteDialog').open, 'delete snippet confirm');
  assert.match(dom.get('themeCssDeleteText').textContent, /Daylight/);
  dom.get('btnThemeCssDeleteConfirm').click();
  await waitFor(() => dom.get('themeCssSnippet').children.length === 0, 'invalid snippet deleted');
  assert.equal(await fsp.readFile(lightPath, 'utf8').catch(() => 'missing'), 'missing');
  assert.equal(dom.get('themeCssText').disabled, false);
  assert.equal(dom.get('themeCssText').value, '');
});

test('deleting the active snippet clears its CSS or loads the next snippet', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Beta', css: CSS_B });
      await s.save({ themeId: 'dark', name: 'Alpha', css: CSS_A });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Alpha loaded');
  dom.get('btnThemeCssDelete').click();
  await waitFor(() => dom.get('themeCssDeleteDialog').open, 'delete confirm');
  dom.get('btnThemeCssDeleteCancel').click();
  await waitFor(() => !dom.get('themeCssDeleteDialog').open, 'delete cancel');
  assert.equal(appliedCss(), CSS_A);
  assert.deepEqual(await cssFiles(), ['alpha.css', 'beta.css']);

  dom.get('btnThemeCssDelete').click();
  await waitFor(() => dom.get('themeCssDeleteDialog').open, 'delete confirm again');
  dom.get('btnThemeCssDeleteConfirm').click();
  await waitFor(() => appliedCss() === CSS_B && dom.get('themeCssSnippet').value === 'beta.css', 'next snippet loads');
  assert.equal(dom.get('themeCssText').value, CSS_B);
  assert.deepEqual(await cssFiles(), ['beta.css']);
  assert.match(dom.get('themeCssStatus').textContent, /Deleted custom CSS "Alpha"/);

  dom.get('btnThemeCssDelete').click();
  await waitFor(() => dom.get('themeCssDeleteDialog').open, 'delete last snippet confirm');
  dom.get('btnThemeCssDeleteConfirm').click();
  await waitFor(() => appliedCss() === '' && dom.get('themeCssText').value === '', 'last delete clears CSS layer');
  assert.equal(dom.get('themeCssSnippet').children.length, 0);
  assert.equal(dom.get('btnThemeCssRename').disabled, true);
  assert.equal(dom.get('btnThemeCssDelete').disabled, true);
  assert.deepEqual(await cssFiles(), []);
});

test('a CRLF snippet loads clean and a file renamed outside Sidetone saves under the same name', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A + '\n' });
      const file = path.join(root, 'themes', 'neon.css');
      const text = await fsp.readFile(file, 'utf8');
      await fsp.writeFile(file, text.replace(/\n/g, '\r\n'), 'utf8');
    },
  });
  assert.equal(dom.get('themeCssText').value, CSS_A + '\n');
  assert.equal(dom.get('themeCssDirty').hidden, true, 'CRLF file is not dirty after loading');
  assert.equal(appliedCss(), CSS_A + '\n');

  await fsp.rename(path.join(root, 'themes', 'neon.css'), path.join(root, 'themes', 'hand-moved.css'));
  const nextCss = ':root { --accent: #00ccff; }';
  setTextarea(nextCss);
  dom.get('btnThemeCssSave').click();
  await waitFor(
    () => appliedCss() === nextCss && dom.get('themeCssSnippet').value === 'hand-moved.css' && dom.get('themeCssDirty').hidden,
    'save after external rename',
  );
  assert.equal(dom.get('themeCssStatus').textContent, 'Saved custom CSS "Neon".');
  const saved = await store.load('dark', 'hand-moved.css');
  assert.equal(saved.name, 'Neon');
  assert.equal(saved.css, nextCss);
  assert.deepEqual(await cssFiles(), ['hand-moved.css']);
});

test('theme cards and accent controls wait while a custom CSS save is in flight', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  let release;
  let startedResolve;
  const started = new Promise((resolve) => {
    startedResolve = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  apiHooks.save = async (request) => {
    startedResolve();
    await gate;
    return store.save(request);
  };
  const nextCss = ':root { --accent: #445566; }';
  setTextarea(nextCss);
  dom.get('btnThemeCssSave').click();
  await started;
  themeCard('themeChoices', 'light').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(activeId, 'dark', 'theme switch waits for the CSS save');
  assert.equal(appliedCss(), CSS_A, 'old snippet stays while saving');
  release();
  await waitFor(() => appliedCss() === nextCss && dom.get('themeCssDirty').hidden, 'save completes');
  assert.equal(activeId, 'dark');
  themeCard('themeChoices', 'light').click();
  await waitFor(() => activeId === 'light' && dom.get('themeCssText').value === '', 'theme switch works after save');
});

test('deleting the active theme with unsaved CSS asks first and warns about snippets', async () => {
  await reset({
    active: 'user-sunset',
    seed: async (s) => {
      await s.save({ themeId: 'user-sunset', name: 'Neon', css: CSS_A });
    },
  });
  const draft = ':root { --accent: #ffffff; }';
  setTextarea(draft);
  manage.requestDeleteTheme(SUNSET);
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before theme delete');
  assert.equal(dom.get('themeDeleteDialog').open, false, 'delete confirmation waits for the CSS choice');
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'delete prompt cancelled');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(dom.get('themeDeleteDialog').open, false, 'cancelled delete stays closed');
  assert.equal(activeId, 'user-sunset');
  assert.equal(dom.get('themeCssText').value, draft);
  assert.equal(appliedCss(), CSS_A);

  manage.requestDeleteTheme(SUNSET);
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete confirmation opens after Discard');
  assert.match(dom.get('themeDeleteCssWarning').textContent, /Custom CSS snippets for this theme are deleted too/);
  assert.equal(dom.get('themeDeleteCssWarning').hidden, false);
  dom.get('btnThemeDeleteCancel').click();
  await waitFor(() => !dom.get('themeDeleteDialog').open, 'delete cancelled');
  assert.equal(activeId, 'user-sunset');
  assert.equal(dom.get('themeCssText').value, CSS_A);
});

test('a main-process appearance reset asks before leaving dirty CSS and restores the theme on Cancel', async () => {
  await reset({
    active: 'user-sunset',
    seed: async (s) => {
      await s.save({ themeId: 'user-sunset', name: 'Neon', css: CSS_A });
    },
  });
  await waitFor(() => appliedCss() === CSS_A, 'Sunset snippet loaded');
  const draft = ':root { --accent: #ffffff; }';
  setTextarea(draft);

  // Main has already saved themeId = dark when it sends settings:changed.
  activeId = 'dark';
  const cancelled = themeUi.applyExternalSettings({ ...core.state.lib.settings, themeId: 'dark' });
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before external reset');
  dom.get('btnThemeCssUnsavedCancel').click();
  assert.equal(await cancelled, false, 'Cancel keeps the previous theme');
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'selection restored');
  assert.equal(activeId, 'user-sunset', 'main selection restored');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(dom.get('themeCssText').value, draft, 'draft is kept');
  assert.equal(appliedCss(), CSS_A, 'old snippet layer stays');
  assert.equal(dom.get('themeCssDirty').hidden, false);

  activeId = 'dark';
  const accepted = themeUi.applyExternalSettings({ ...core.state.lib.settings, themeId: 'dark' });
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'second unsaved prompt');
  dom.get('btnThemeCssUnsavedDiscard').click();
  assert.equal(await accepted, true, 'Discard allows the external reset');
  await waitFor(() => core.state.lib.settings.themeId === 'dark' && appliedCss() === '', 'dark applied without old CSS');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(dom.get('themeCssDirty').hidden, true);
});

test('the delete warning is hidden for an inactive theme without snippets', async () => {
  await reset({ active: 'dark' });
  manage.requestDeleteTheme(SUNSET);
  await waitFor(() => dom.get('themeDeleteDialog').open, 'delete dialog opens');
  assert.equal(dom.get('themeDeleteCssWarning').hidden, true);
  assert.equal(dom.get('themeDeleteCssWarning').textContent, '');
  dom.get('btnThemeDeleteCancel').click();
  await waitFor(() => !dom.get('themeDeleteDialog').open, 'delete cancelled');
});

test('Escape keeps the Themes panel open while a Custom CSS dialog is open', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  dom.get('navThemes').click();
  assert.equal(core.state.view, 'themes');
  setTextarea(':root { --accent: #ffffff; }');
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt in panel');
  assert.equal(manage.closeThemesPanel(), false, 'panel stays open while prompt is open');
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'prompt closes');
  assert.equal(core.state.view, 'themes');
  assert.equal(manage.closeThemesPanel(), true);
  assert.notEqual(core.state.view, 'themes');
});

test('the on/off toggle clears the CSS layer, keeps the text, and survives save, rename and Save as', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const box = dom.get('themeCssEnabled');
  assert.equal(box.checked, true);
  assert.equal(appliedCss(), CSS_A);

  box.checked = false;
  box.dispatch('change');
  await waitFor(
    () => appliedCss() === '' && dom.get('themeCssStatus').textContent === 'Custom CSS "Neon" is off.',
    'snippet turns off',
  );
  assert.equal(dom.get('themeCssText').value, CSS_A, 'text stays in the editor');
  assert.equal(dom.get('themeCssDirty').hidden, true);
  assert.equal((await store.load('dark', 'neon.css')).enabled, false);

  setTextarea(CSS_SAVE);
  dom.get('btnThemeCssSave').click();
  await waitFor(
    () =>
      dom.get('themeCssDirty').hidden &&
      dom.get('themeCssStatus').textContent === 'Saved custom CSS "Neon" (off).',
    'off snippet saves',
  );
  assert.equal(appliedCss(), '', 'saving an off snippet keeps the layer off');
  assert.equal(dom.get('themeCssEnabled').checked, false);
  const raw = await fsp.readFile(path.join(root, 'themes', 'neon.css'), 'utf8');
  assert.match(raw, /"enabled":false/);
  assert.equal(raw.endsWith(CSS_SAVE), true);

  dom.get('btnThemeCssRename').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'rename dialog opens');
  dom.get('themeCssNameInput').value = 'Glow';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(
    () => !dom.get('themeCssNameDialog').open && dom.get('themeCssSnippet').value === 'glow.css',
    'off snippet renamed',
  );
  assert.equal(appliedCss(), '', 'rename keeps the snippet off');
  assert.equal(dom.get('themeCssEnabled').checked, false);
  assert.match(await fsp.readFile(path.join(root, 'themes', 'glow.css'), 'utf8'), /"enabled":false/);

  dom.get('btnThemeCssSaveAs').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'Save as dialog opens');
  assert.equal(dom.get('themeCssNameInput').value, 'Glow copy');
  dom.get('themeCssNameInput').value = 'Glow Copy Two';
  dom.get('btnThemeCssNameConfirm').click();
  await waitFor(
    () => !dom.get('themeCssNameDialog').open && dom.get('themeCssSnippet').value === 'glow-copy-two.css',
    'off copy saved',
  );
  assert.equal(appliedCss(), '');
  assert.equal((await store.load('dark', 'glow-copy-two.css')).enabled, false);

  const select = dom.get('themeCssSnippet');
  select.value = 'glow.css';
  select.dispatch('change');
  await waitFor(
    () =>
      dom.get('themeCssSnippet').value === 'glow.css' &&
      dom.get('themeCssText').value === CSS_SAVE &&
      dom.get('themeCssStatus').textContent === 'Custom CSS "Glow" is off.',
    'off snippet loads',
  );
  assert.equal(appliedCss(), '', 'loading an off snippet clears the layer');
  assert.equal(dom.get('themeCssStatus').textContent, 'Custom CSS "Glow" is off.');
  const boxNow = dom.get('themeCssEnabled');
  boxNow.checked = true;
  boxNow.dispatch('change');
  await waitFor(
    () => appliedCss() === CSS_SAVE && dom.get('themeCssStatus').textContent === 'Custom CSS "Glow" is on.',
    'snippet turns on',
  );
  assert.equal((await store.load('dark', 'glow.css')).enabled, true);
});

test('toggling a snippet refreshes the accent picker and its snippet lock', async () => {
  const hadAccent = Object.prototype.hasOwnProperty.call(window.api, 'getThemeAccent');
  const originalAccent = window.api.getThemeAccent;
  let accentCalls = 0;
  window.api.getThemeAccent = async () => {
    accentCalls += 1;
    let accent = DARK.tokens['--accent'];
    let locked = false;
    const listed = await store.list(activeId);
    if (listed.activeFile) {
      const snippet = await store.load(activeId, listed.activeFile);
      if (snippet.enabled) {
        const match = /--accent:\s*(#[0-9a-f]{6})/i.exec(snippet.css);
        if (match) {
          accent = match[1];
          locked = true;
        }
      }
    }
    return {
      themeId: activeId,
      themeName: activeId === 'user-sunset' ? 'Sunset' : 'Dark',
      accent,
      accentHex: accent,
      originalAccent: null,
      originalAccentHex: null,
      sourceName: null,
      canReset: false,
      accentLocked: locked,
      ...(locked ? { accentLockSource: 'snippet' } : {}),
    };
  };
  try {
    await reset({
      seed: async (s) => {
        await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      },
    });
    await waitFor(
      () => dom.get('themeAccent').value === '#ff0000' && dom.get('themeAccent').disabled === true,
      'accent picker shows the snippet accent and lock',
    );
    assert.equal(
      dom.get('themeAccentHint').textContent,
      'Dark sets its accent in a custom CSS snippet, so it cannot be changed here.',
    );
    const callsBefore = accentCalls;
    const box = dom.get('themeCssEnabled');
    box.checked = false;
    box.dispatch('change');
    await waitFor(
      () =>
        accentCalls > callsBefore &&
        dom.get('themeAccent').value === DARK.tokens['--accent'] &&
        dom.get('themeAccent').disabled === false,
      'accent picker unlocks after the snippet is off',
    );
    assert.equal(
      dom.get('themeAccentHint').textContent,
      'Changing the accent saves a copy of Dark; Dark itself stays unchanged.',
    );
  } finally {
    if (hadAccent) window.api.getThemeAccent = originalAccent;
    else delete window.api.getThemeAccent;
  }
});
