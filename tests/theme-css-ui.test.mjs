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
const {
  MAX_THEME_CSS_BYTES,
  THEME_ELEMENTS,
  serializeThemeCssFile,
} = require('../dist/src/shared/theme-css.js');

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

/** Simulate typing over the current selection, as the browser does. */
function typeOverSelection(text) {
  const area = dom.get('themeCssText');
  const start = area.selectionStart;
  const end = area.selectionEnd;
  area.value = `${area.value.slice(0, start)}${text}${area.value.slice(end)}`;
  const caret = start + text.length;
  area.selectionStart = caret;
  area.selectionEnd = caret;
  area.dispatch('input');
}

/** Simulate a Backspace key, including the browser default when the editor does not consume it. */
function pressBackspace(area = dom.get('themeCssText')) {
  const event = area.dispatch('keydown', { key: 'Backspace' });
  if (!event.defaultPrevented) {
    const start = area.selectionStart;
    const end = area.selectionEnd;
    if (end > start) {
      area.value = area.value.slice(0, start) + area.value.slice(end);
      area.selectionStart = start;
      area.selectionEnd = start;
      area.dispatch('input');
    } else if (start > 0) {
      area.value = area.value.slice(0, start - 1) + area.value.slice(start);
      area.selectionStart = start - 1;
      area.selectionEnd = start - 1;
      area.dispatch('input');
    }
  }
  return event;
}

async function cleanDraftForReset() {
  const dirty = dom.get('themeCssDirty');
  if (!dirty || dirty.hidden || dom.get('themePanelChoices').children.length === 0) {
    // Close any stray dialog from a failed assertion state.
    for (const id of ['themeCssUnsavedDialog', 'themeCssNameDialog', 'themeCssDeleteDialog']) {
      const dialog = dom.get(id);
      if (dialog?.open) dialog.close();
    }
    return;
  }
  const target = activeId === 'dark' ? 'light' : 'dark';
  themeCard('themePanelChoices', target)?.click();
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
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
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
  assert.equal(dom.get('themeCssFor').textContent, 'Snippets for Dark');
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

  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => activeId === 'light' && appliedCss() === CSS_B, 'Light snippet applies');
  assert.equal(dom.get('themeCssFor').textContent, 'Snippets for Light');
  assert.equal(dom.get('themeCssText').value, CSS_B);
  assert.equal(dom.get('themeCssSnippet').value, 'daylight.css');

  themeCard('themePanelChoices', 'user-sunset').click();
  await waitFor(() => activeId === 'user-sunset' && appliedCss() === '', 'custom layer disappears without a snippet');
  assert.equal(dom.get('themeCssText').value, '');
  assert.equal(dom.get('themeCssSnippet').children.length, 0);
  assert.equal(dom.get('themeCssSnippet').disabled, true);
  assert.equal(dom.get('btnThemeCssRename').disabled, true);
  assert.equal(dom.get('btnThemeCssDelete').disabled, true);
  assert.equal(dom.get('themeCssFor').textContent, 'Snippets for Sunset');

  themeCard('themePanelChoices', 'dark').click();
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
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on. Saved custom CSS "Neon".');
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
  dom.get('themeCssSnippetName').value = 'Mint';
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(
    () => appliedCss() === cssAs && (dom.get('themeCssSnippet').value === 'mint.css'),
    'Save snippet creates and applies Mint',
  );
  assert.equal((await store.load('dark', 'mint.css')).name, 'Mint');
  assert.equal(dom.get('themeCssSnippetName').value, 'Mint copy');
  assert.equal(dom.get('themeCssDirty').hidden, true);
  assert.deepEqual(
    [...dom.get('themeCssSnippet').children].map((option) => option.textContent),
    ['Mint', 'Neon'],
  );
  assert.equal(dom.get('btnThemeCssSaveAs').disabled, false);

  setTextarea(':root { --warn: #123456; }');
  dom.get('themeCssSnippetName').value = 'neon';
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(() => /already exists/i.test(dom.get('themeCssStatus').textContent), 'duplicate error');
  assert.match(dom.get('themeCssStatus').textContent, /Could not save custom CSS/);
  assert.equal((await store.list('dark')).snippets.length, 2);
  assert.equal((await store.load('dark', 'neon.css')).css, cssNew);
  assert.equal((await store.load('dark', 'mint.css')).css, cssAs);
  // A valid draft resumes its live preview after the duplicate save error.
  await waitFor(
    () => appliedCss() === ':root { --warn: #123456; }',
    'duplicate save error resumes the live preview',
  );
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
  assert.equal(dom.get('themeCssSnippetName').value, 'Mint Glow copy');
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(appliedCss(), cssAs);

  dom.get('btnThemeCssSave').click();
  await waitFor(() => appliedCss() === draft && dom.get('themeCssDirty').hidden, 'saving draft after rename');
  assert.equal((await store.load('dark', 'mint-glow.css')).name, 'Mint Glow');
  assert.equal((await store.load('dark', 'mint-glow.css')).css, draft);

  // Rename the file outside Sidetone, reload the theme and save again: the
  // display name must still come from the snippet metadata.
  await fsp.rename(path.join(root, 'themes', 'mint-glow.css'), path.join(root, 'themes', 'hand-edited.css'));
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => activeId === 'light' && appliedCss() === '', 'switch to Light');
  themeCard('themePanelChoices', 'dark').click();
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
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'theme switch prompt');
  assert.equal(activeId, 'dark');
  assert.match(dom.get('themeCssUnsavedText').textContent, /Neon/);
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'Cancel closes prompt');
  assert.equal(activeId, 'dark');
  assert.equal(dom.get('themeCssText').value, draft);
  await waitFor(() => appliedCss() === draft, 'Cancel keeps the live preview');
  assert.equal(dom.get('themeCssDirty').hidden, false);

  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'theme switch prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => activeId === 'light' && appliedCss() === ':root { --accent: #0088ff; }', 'Discard switches theme');
  assert.equal(dom.get('themeCssDirty').hidden, true);
  themeCard('themePanelChoices', 'dark').click();
  await waitFor(() => activeId === 'dark' && dom.get('themeCssText').value === CSS_A, 'discarded draft was not saved');

  setTextarea(CSS_SAVE);
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'save-before-switch prompt');
  dom.get('btnThemeCssUnsavedSave').click();
  await waitFor(() => activeId === 'light' && dom.get('themeCssUnsavedDialog').open === false, 'Save then switch');
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_SAVE);
  themeCard('themePanelChoices', 'dark').click();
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
  await waitFor(() => appliedCss() === pickerDraft, 'picker Cancel keeps the live preview');

  select.value = 'second.css';
  select.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'picker prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => select.value === 'second.css' && dom.get('themeCssText').value === CSS_B, 'picker Discard loads Second');
  assert.equal(appliedCss(), CSS_SAVE, 'Neon stays the only active snippet');
  assert.equal(dom.get('themeCssStatus').textContent, 'This snippet is off. "Neon" is on.');
  assert.equal(dom.get('themeCssDirty').hidden, true);
});

test('unsaved CSS prompt locks wording, Cancel focus and Cancel and close answers', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const draft = ':root { --accent: #ffffff; }';
  const dialog = dom.get('themeCssUnsavedDialog');
  setTextarea(draft);
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dialog.open, 'theme switch prompt');
  assert.equal(
    dom.get('themeCssUnsavedText').textContent,
    'Save your unsaved changes to "Neon" for Dark before loading another snippet or theme?',
  );
  assert.equal(dom.document.activeElement, dom.get('btnThemeCssUnsavedCancel'), 'Cancel starts focused');
  const cancelEvent = dialog.dispatch('cancel');
  assert.equal(cancelEvent.defaultPrevented, true, 'cancel is handled');
  assert.equal(cancelEvent.stopped, true, 'cancel does not bubble');
  await waitFor(() => !dialog.open, 'cancel event closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(activeId, 'dark', 'cancel keeps the theme');
  assert.equal(dom.get('themeCssText').value, draft, 'cancel keeps the draft');
  await waitFor(() => appliedCss() === draft, 'cancel keeps the live preview');

  // A direct close, for example from the browser, also counts as Cancel.
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dialog.open, 'prompt reopens');
  dialog.open = false;
  dialog.dispatch('close');
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(activeId, 'dark', 'close counts as Cancel');
  assert.equal(dom.get('themeCssText').value, draft, 'close keeps the draft');

  // A new draft has no snippet name in the prompt.
  await reset();
  setTextarea(draft);
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dialog.open, 'new draft prompt');
  assert.equal(
    dom.get('themeCssUnsavedText').textContent,
    'Save your unsaved changes to the new snippet for Dark before loading another snippet or theme?',
  );
  assert.equal(dom.document.activeElement, dom.get('btnThemeCssUnsavedCancel'), 'Cancel starts focused for a new draft');
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dialog.open, 'Cancel closes the new draft prompt');
  assert.equal(activeId, 'dark');

  // Discard rolls back the new draft and then switches themes.
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dialog.open, 'new draft prompt reopens');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(() => activeId === 'light' && !dialog.open, 'Discard switches theme');
  assert.equal(dom.get('themeCssDirty').hidden, true, 'Discard clears the dirty state');
  assert.equal(dom.get('themeCssText').value, '', 'Discard resets the draft');
});

test('Save on a new unsaved snippet uses the snippet name field before switching themes', async () => {
  await reset();
  const freshCss = ':root { --accent: #445566; }';
  setTextarea(freshCss);
  assert.equal(dom.get('themeCssDirty').hidden, false);
  themeCard('themePanelChoices', 'light').click();
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'new draft prompt');
  dom.get('themeCssSnippetName').value = 'Fresh';
  dom.get('btnThemeCssUnsavedSave').click();
  await waitFor(
    () => activeId === 'light' && (dom.get('themeCssSnippet').value === '') && dom.get('themeCssText').value === '',
    'theme switches after saving new snippet',
  );
  const saved = await store.load('dark', 'fresh.css');
  assert.equal(saved.name, 'Fresh');
  assert.equal(saved.css, freshCss);
  themeCard('themePanelChoices', 'dark').click();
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
  themeCard('themePanelChoices', 'light').click();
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
  await waitFor(() => dom.get('themeCssSnippet').value === 'beta.css' && dom.get('themeCssText').value === CSS_B, 'next snippet loads');
  assert.equal(appliedCss(), '', 'Beta was off, so deleting the active Alpha clears the layer');
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is switched off. Deleted custom CSS "Alpha". Loaded "Beta" (off).');
  assert.deepEqual(await cssFiles(), ['beta.css']);

  const betaToggle = [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')]
    .find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Beta')
    .querySelector('.themeCssToggleInput');
  betaToggle.checked = true;
  betaToggle.dispatch('change');
  await waitFor(
    () => appliedCss() === CSS_B && dom.get('themeCssStatus').textContent === 'Your CSS is on.',
    'turning Beta on applies its CSS',
  );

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
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on. Saved custom CSS "Neon".');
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
  themeCard('themePanelChoices', 'light').click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(activeId, 'dark', 'theme switch waits for the CSS save');
  assert.equal(appliedCss(), CSS_A, 'old snippet stays while saving');
  release();
  await waitFor(() => appliedCss() === nextCss && dom.get('themeCssDirty').hidden, 'save completes');
  assert.equal(activeId, 'dark');
  themeCard('themePanelChoices', 'light').click();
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
  await waitFor(() => appliedCss() === draft, 'cancelled delete keeps the live preview');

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
  await waitFor(() => appliedCss() === draft, 'live preview stays after cancel');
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

test('the on/off toggle clears the CSS layer, keeps the text, and survives save, rename and Save snippet', async () => {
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
    () => appliedCss() === '' && dom.get('themeCssStatus').textContent === 'Your CSS is switched off.',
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
      dom.get('themeCssStatus').textContent === 'Your CSS is switched off. Saved custom CSS "Neon" (off).',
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

  dom.get('themeCssSnippetName').value = 'Glow Copy Two';
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'glow-copy-two.css',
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
      dom.get('themeCssStatus').textContent === 'Your CSS is switched off.',
    'off snippet loads',
  );
  assert.equal(appliedCss(), '', 'loading an off snippet clears the layer');
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is switched off.');
  assert.equal(dom.get('themeCssSnippetName').value, 'Glow copy');
  const boxNow = dom.get('themeCssEnabled');
  boxNow.checked = true;
  boxNow.dispatch('change');
  await waitFor(
    () => appliedCss() === CSS_SAVE && dom.get('themeCssStatus').textContent === 'Your CSS is on.',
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

test('live preview applies valid CSS after a short pause and keeps the last working CSS on errors', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  let saves = 0;
  apiHooks.save = async (request) => {
    saves += 1;
    return store.save(request);
  };
  const draft = ':root {\n  --accent: #aabbcc;\n}';
  setTextarea(draft);
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(dom.get('themeCssDirty').textContent, 'Unsaved changes.');
  assert.equal(appliedCss(), CSS_A, 'preview waits briefly before applying');
  await waitFor(() => appliedCss() === draft, 'valid draft previews');
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');
  assert.equal(saves, 0, 'preview does not write to disk');
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_A, 'saved snippet is unchanged');

  const invalid = 'body { display: none; }';
  setTextarea(invalid);
  await waitFor(
    () => /Could not apply custom CSS/.test(dom.get('themeCssStatus').textContent),
    'preview error shown',
  );
  assert.match(dom.get('themeCssStatus').textContent, /:root/);
  assert.equal(dom.get('themeCssStatus').classList.contains('bad'), true);
  assert.equal(appliedCss(), draft, 'last working preview stays on screen');
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(saves, 0);

  const fixed = ':root {\n  --accent: #123456;\n}';
  setTextarea(fixed);
  await waitFor(
    () => appliedCss() === fixed && !dom.get('themeCssStatus').classList.contains('bad'),
    'fixed draft previews again',
  );
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal(saves, 0);
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_A);

  dom.get('btnThemeCssSave').click();
  await waitFor(
    () =>
      dom.get('themeCssDirty').hidden &&
      dom.get('themeCssStatus').textContent === 'Your CSS is on. Saved custom CSS "Neon".',
    'Save and apply writes the preview',
  );
  assert.equal(saves, 1);
  assert.equal((await store.load('dark', 'neon.css')).css, fixed);

  const shortcutCss = ':root { --accent: #654321; }';
  setTextarea(shortcutCss);
  const shortcut = dom.get('themeCssText').dispatch('keydown', { key: 's', ctrlKey: true });
  assert.equal(shortcut.defaultPrevented, true, 'Ctrl+S is handled by the editor');
  await waitFor(
    () =>
      dom.get('themeCssDirty').hidden &&
      dom.get('themeCssStatus').textContent === 'Your CSS is on. Saved custom CSS "Neon".',
    'Ctrl+S saves and applies',
  );
  assert.equal(saves, 2);
  assert.equal((await store.load('dark', 'neon.css')).css, shortcutCss);

  const nameShortcutCss = ':root { --accent: #112233; }';
  setTextarea(nameShortcutCss);
  const fromNameField = dom.get('themeCssSnippetName').dispatch('keydown', { key: 's', ctrlKey: true });
  assert.equal(fromNameField.defaultPrevented, true, 'Ctrl+S works from the snippet name field');
  await waitFor(
    () => dom.get('themeCssDirty').hidden && dom.get('themeCssStatus').textContent === 'Your CSS is on. Saved custom CSS "Neon".',
    'Ctrl+S from the name field saves and applies',
  );
  assert.equal(saves, 3);
  assert.equal((await store.load('dark', 'neon.css')).css, nameShortcutCss);

  const cardShortcutCss = ':root { --accent: #223344; }';
  setTextarea(cardShortcutCss);
  const fromCard = dom.get('themePanelCss').dispatch('keydown', { key: 's', ctrlKey: true });
  assert.equal(fromCard.defaultPrevented, true, 'Ctrl+S works anywhere in the card');
  await waitFor(
    () => dom.get('themeCssDirty').hidden && dom.get('themeCssStatus').textContent === 'Your CSS is on. Saved custom CSS "Neon".',
    'Ctrl+S from the card saves and applies',
  );
  assert.equal(saves, 4);
  assert.equal((await store.load('dark', 'neon.css')).css, cardShortcutCss);
});

test('a failed save keeps the error visible and resumes a valid live preview', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  let fail = true;
  apiHooks.save = async (request) => {
    if (fail) {
      fail = false;
      throw new Error('disk full');
    }
    return store.save(request);
  };
  const draft = ':root { --accent: #aabbcc; }';
  setTextarea(draft);
  dom.get('btnThemeCssSave').click();
  await waitFor(
    () => /Could not save custom CSS: disk full/.test(dom.get('themeCssStatus').textContent),
    'save error shown',
  );
  assert.equal(dom.get('themeCssStatus').classList.contains('bad'), true);
  await waitFor(() => appliedCss() === draft, 'preview resumes after failed save');
  assert.match(
    dom.get('themeCssStatus').textContent,
    /Could not save custom CSS: disk full/,
    'resumed preview keeps the save error visible',
  );
  assert.equal(dom.get('themeCssDirty').hidden, false);
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_A);
});

test('Card F find bar highlights matches, steps with next and previous, and closes with Escape', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const area = dom.get('themeCssText');
  const css = 'a { color: red; }\n.b { background: red; }\n/* red */';
  setTextarea(css);
  area.selectionStart = 0;
  area.selectionEnd = 0;
  const open = area.dispatch('keydown', { key: 'f', ctrlKey: true });
  assert.equal(open.defaultPrevented, true);
  assert.equal(dom.get('themeCssFindBar').hidden, false, 'Ctrl+F opens the find bar');
  const input = dom.get('themeCssFindInput');
  assert.equal(dom.get('themeCssFindCount').textContent, '');

  input.value = 'red';
  input.dispatch('input');
  assert.equal(dom.get('themeCssFindCount').textContent, '1 of 3');
  const highlight = () => css.slice(area.selectionStart, area.selectionEnd);
  assert.equal(highlight(), 'red', 'the match is highlighted in the editor');
  assert.equal(area.selectionStart, css.indexOf('red'));
  const overlay = dom.get('themeCssFindHighlight');
  const hit = () => overlay.querySelector('.themeCssFindHit');
  assert.equal(overlay.hidden, false, 'the visible find highlight is shown while searching');
  assert.equal(hit().textContent, 'red', 'the overlay highlights the selected match');
  assert.equal(overlay.children[0].textContent, css.slice(0, area.selectionStart));
  assert.equal(overlay.children[2].textContent, css.slice(area.selectionEnd));
  area.scrollTop = 42;
  dom.window.dispatch('resize', {});
  assert.equal(overlay.scrollTop, 42, 'the overlay follows the textarea scroll after a window resize');

  dom.get('btnThemeCssFindNext').click();
  assert.equal(dom.get('themeCssFindCount').textContent, '2 of 3');
  assert.equal(area.selectionStart, css.indexOf('red', css.indexOf('red') + 1));
  assert.equal(hit().textContent, 'red', 'the overlay follows the next match');
  assert.equal(overlay.children[0].textContent, css.slice(0, area.selectionStart));
  dom.get('btnThemeCssFindNext').click();
  assert.equal(dom.get('themeCssFindCount').textContent, '3 of 3');
  assert.equal(area.selectionStart, css.lastIndexOf('red'));
  dom.get('btnThemeCssFindNext').click();
  assert.equal(dom.get('themeCssFindCount').textContent, '1 of 3', 'next wraps to the first match');
  dom.get('btnThemeCssFindPrev').click();
  assert.equal(dom.get('themeCssFindCount').textContent, '3 of 3', 'previous wraps to the last match');

  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(dom.get('themeCssFindCount').textContent, '1 of 3');
  input.dispatch('keydown', { key: 'Enter', shiftKey: true });
  assert.equal(dom.get('themeCssFindCount').textContent, '3 of 3');

  input.value = 'zzz';
  input.dispatch('input');
  assert.equal(dom.get('themeCssFindCount').textContent, 'No matches');
  assert.equal(dom.get('btnThemeCssFindNext').disabled, true);
  assert.equal(dom.get('btnThemeCssFindPrev').disabled, true);
  assert.equal(overlay.hidden, true, 'no highlight is shown without a match');

  input.dispatch('keydown', { key: 'Escape' });
  assert.equal(dom.get('themeCssFindBar').hidden, true, 'Escape closes the find bar');
  assert.equal(overlay.hidden, true, 'closing the find bar hides the overlay highlight');
  assert.equal(dom.document.activeElement, area, 'Escape returns focus to the CSS editor');

  // Escape in the editor still leaves the field and closes the find bar; Close does too.
  area.dispatch('keydown', { key: 'f', ctrlKey: true });
  assert.equal(dom.get('themeCssFindBar').hidden, false);
  area.focus();
  area.dispatch('keydown', { key: 'Escape' });
  assert.equal(dom.get('themeCssFindBar').hidden, true);
  assert.notEqual(dom.document.activeElement, area, 'Escape with the find bar open leaves the field');
  area.dispatch('keydown', { key: 'f', ctrlKey: true });
  dom.get('btnThemeCssFindClose').click();
  assert.equal(dom.get('themeCssFindBar').hidden, true);

  // Undo changes with the find bar open refreshes the count and highlight.
  area.dispatch('keydown', { key: 'f', ctrlKey: true });
  assert.equal(dom.get('themeCssFindBar').hidden, false);
  input.value = 'accent';
  input.dispatch('input');
  assert.equal(dom.get('themeCssFindCount').textContent, 'No matches');
  dom.get('btnThemeCssUndo').click();
  assert.equal(appliedCss(), CSS_A);
  assert.equal(dom.get('themeCssFindCount').textContent, '1 of 1', 'Undo refreshes the find count');
  assert.equal(area.value.slice(area.selectionStart, area.selectionEnd), 'accent');
  assert.equal(overlay.hidden, false, 'Undo refreshes the overlay highlight');
  assert.equal(hit().textContent, 'accent');
});

test('turning another snippet on asks to save or discard unsaved CSS before switching', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'dark', name: 'Moss Warm', css: CSS_B, enabled: false });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const draft = ':root { --accent: #abcdef; }';
  setTextarea(draft);
  await waitFor(() => appliedCss() === draft, 'draft previews');
  const mossToggle = () =>
    [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')]
      .find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Moss Warm')
      .querySelector('.themeCssToggleInput');
  let toggle = mossToggle();
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before switching snippets');
  assert.match(dom.get('themeCssUnsavedText').textContent, /Neon/);
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'Cancel closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 25));
  const listedAfterCancel = await store.list('dark');
  assert.equal(listedAfterCancel.snippets.find((snippet) => snippet.name === 'Neon')?.enabled, true);
  assert.equal(listedAfterCancel.snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, false);
  assert.equal(dom.get('themeCssText').value, draft, 'the draft stays');
  assert.equal(appliedCss(), draft, 'the preview stays');

  toggle = mossToggle();
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(
    () =>
      appliedCss() === CSS_B &&
      dom.get('themeCssSnippet').value === 'moss-warm.css' &&
      dom.get('themeCssText').value === CSS_B &&
      dom.get('themeCssEnabled').checked,
    'Discard turns Neon off and Moss Warm on',
  );
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');
  const listed = await store.list('dark');
  assert.equal(listed.snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, true);
  assert.equal(listed.snippets.find((snippet) => snippet.name === 'Neon')?.enabled, false);
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_A, 'Neon keeps its CSS text');
});

test('turning another off snippet on asks before replacing a draft in an off snippet', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'dark', name: 'Moss Warm', css: CSS_B, enabled: false });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const draft = ':root { --accent: #abcdef; }';
  setTextarea(draft);
  const box = dom.get('themeCssEnabled');
  box.checked = false;
  box.dispatch('change');
  await waitFor(() => appliedCss() === '' && !box.checked, 'Neon turns off and keeps the draft');
  assert.equal(dom.get('themeCssText').value, draft);
  const mossToggle = () =>
    [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')]
      .find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Moss Warm')
      .querySelector('.themeCssToggleInput');
  let toggle = mossToggle();
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before replacing the draft');
  assert.match(dom.get('themeCssUnsavedText').textContent, /Neon/);
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'Cancel closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(dom.get('themeCssText').value, draft, 'the draft stays in the off snippet');
  assert.equal(appliedCss(), '');
  assert.equal((await store.list('dark')).snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, false);
  toggle = mossToggle();
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt again');
  dom.get('btnThemeCssUnsavedDiscard').click();
  await waitFor(
    () => appliedCss() === CSS_B && dom.get('themeCssSnippet').value === 'moss-warm.css',
    'Discard loads Moss Warm',
  );
  assert.equal(dom.get('themeCssText').value, CSS_B);
});

test('turning an off snippet on asks before replacing a new unsaved draft', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Moss Warm', css: CSS_B, enabled: false });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_B, 'off snippet loaded');
  dom.get('btnThemeCssNew').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === '' && dom.get('themeCssText').value === '',
    'New snippet starts a clean draft',
  );
  const draft = ':root { --accent: #abcdef; }';
  setTextarea(draft);
  await waitFor(() => appliedCss() === draft, 'new draft previews');
  const toggle = [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')]
    .find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Moss Warm')
    .querySelector('.themeCssToggleInput');
  toggle.checked = true;
  toggle.dispatch('change');
  await waitFor(() => dom.get('themeCssUnsavedDialog').open, 'unsaved prompt before switching to Moss Warm');
  assert.match(dom.get('themeCssUnsavedText').textContent, /new snippet/);
  dom.get('btnThemeCssUnsavedCancel').click();
  await waitFor(() => !dom.get('themeCssUnsavedDialog').open, 'Cancel closes the prompt');
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(dom.get('themeCssText').value, draft, 'the new draft stays');
  assert.equal(dom.get('themeCssSnippet').value, '');
  await waitFor(() => appliedCss() === draft, 'the new draft keeps previewing');
  assert.equal((await store.list('dark')).snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, false);
});

test('Tab, Shift+Tab, Enter and Escape work in the CSS editor', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const area = dom.get('themeCssText');
  area.value = 'ab';
  area.selectionStart = 1;
  area.selectionEnd = 1;
  let event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'a b', 'Tab aligns to the next two-space stop');
  assert.equal(area.selectionStart, 2);
  assert.equal(dom.get('themeCssDirty').hidden, false);

  area.value = 'abcdef';
  area.selectionStart = 1;
  area.selectionEnd = 4;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'a  ef', 'Tab replaces the selection with two spaces');
  assert.equal(area.selectionStart, 3);

  area.value = '    --accent: #ffffff;';
  area.selectionStart = 4;
  area.selectionEnd = 4;
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  --accent: #ffffff;', 'Shift+Tab removes two leading spaces');
  assert.equal(area.selectionStart, 2);

  // Multi-line selection indents and outdents as a block.
  const block = 'a {\n  b: 1;\n}';
  area.value = block;
  area.selectionStart = 0;
  area.selectionEnd = block.length;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a {\n    b: 1;\n  }');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, area.value.length);
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, block, 'Shift+Tab outdents the block back');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, block.length);

  // Ctrl+Tab keeps its normal meaning (leave the field) and is not consumed.
  const ctrlTab = area.dispatch('keydown', { key: 'Tab', ctrlKey: true });
  assert.equal(ctrlTab.defaultPrevented, false);

  const beforeEnter = '  --accent: #ffffff;';
  area.value = beforeEnter;
  area.selectionStart = beforeEnter.length;
  area.selectionEnd = beforeEnter.length;
  event = area.dispatch('keydown', { key: 'Enter' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, `${beforeEnter}\n  `, 'Enter keeps the indentation of the line above');
  assert.equal(area.selectionStart, area.value.length);

  area.focus();
  assert.equal(dom.document.activeElement, area);
  event = area.dispatch('keydown', { key: 'Escape' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.stopped, true);
  assert.notEqual(dom.document.activeElement, area, 'Escape leaves the editor field');
  dom.get('btnThemeCssUndo').click();
  assert.equal(area.value, CSS_A);
  assert.equal(appliedCss(), CSS_A);
});

test('multi-line Tab and Shift+Tab edit every selected line and keep the block selected', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const area = dom.get('themeCssText');

  // Whole lines: Tab adds two spaces to every line, including the first.
  const block = 'a {\n  b: 1;\n}';
  area.value = block;
  area.selectionStart = 0;
  area.selectionEnd = block.length;
  let event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a {\n    b: 1;\n  }');
  assert.equal(area.selectionStart, 0, 'the first line stays in the block selection');
  assert.equal(area.selectionEnd, area.value.length);
  const once = area.value;

  // Pressing Tab again indents the selected block further.
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '    a {\n      b: 1;\n    }');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, area.value.length);

  // Shift+Tab outdents every selected line, one level at a time.
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, once);
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, once.length);
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, block);
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, block.length);

  // Partial selection across lines: every touched line is indented and the
  // selection still spans the same first and last lines.
  area.value = block;
  area.selectionStart = 2;
  area.selectionEnd = 11;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a {\n    b: 1;\n}');
  assert.equal(area.selectionStart, 4, 'the partial selection keeps its text');
  assert.equal(area.selectionEnd, 15);
  assert.ok(area.value.slice(area.selectionStart, area.selectionEnd).includes('\n'));
  const partiallyIndented = area.value;

  // The partial block can be indented again and then outdented twice.
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '    a {\n      b: 1;\n}');
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, partiallyIndented);
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, block);
  assert.equal(area.selectionStart, 2);
  assert.equal(area.selectionEnd, 11);

  // Shift+Tab removes leading spaces or a leading tab, and leaves lines
  // without indentation alone.
  const mixed = ' one\n   two\n\tthree\nnone';
  area.value = mixed;
  area.selectionStart = 0;
  area.selectionEnd = mixed.length;
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'one\n two\nthree\nnone');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, area.value.length);

  // A leading newline must not skip the first line.
  const leadingBlank = '\n:root {\n  --accent: #fff;\n}';
  area.value = leadingBlank;
  area.selectionStart = 0;
  area.selectionEnd = leadingBlank.length;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  \n  :root {\n    --accent: #fff;\n  }');
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, leadingBlank);
  area.selectionStart = 0;
  area.selectionEnd = 0;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, `  ${leadingBlank}`, 'a cursor at the start of leading-blank CSS gets two spaces');

  // Shift+Tab first on an indented block, then Tab, works in the other order.
  const indented = '  a {\n    b: 1;\n  }';
  area.value = indented;
  area.selectionStart = 0;
  area.selectionEnd = indented.length;
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, block);
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, block.length);
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, indented);

  // A selection that ends at the start of the next line does not indent that
  // next line, and the trailing newline stays selected.
  area.value = 'a\nb\nc';
  area.selectionStart = 0;
  area.selectionEnd = 2;
  event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a\nb\nc');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, 4);
  assert.equal(area.value.slice(area.selectionStart, area.selectionEnd), '  a\n');

  // Typing replaces the selected block after Tab and after Shift+Tab.
  area.value = block;
  area.selectionStart = 0;
  area.selectionEnd = block.length;
  area.dispatch('keydown', { key: 'Tab' });
  typeOverSelection('Z');
  assert.equal(area.value, 'Z');
  assert.equal(area.selectionStart, 1);
  area.value = indented;
  area.selectionStart = 0;
  area.selectionEnd = indented.length;
  area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  typeOverSelection('Y');
  assert.equal(area.value, 'Y');
  assert.equal(area.selectionStart, 1);
});

test('Backspace treats one indent as one unit and undoes a caret Tab in one press', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const area = dom.get('themeCssText');
  const place = (value, start, end = start) => {
    area.value = value;
    area.selectionStart = start;
    area.selectionEnd = end;
  };

  // Tab with no selection, then one Backspace removes the whole inserted indent.
  place('body {\n  color: red;\n}', 0);
  let event = area.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  body {\n  color: red;\n}');
  assert.equal(area.selectionStart, 2);
  event = pressBackspace(area);
  assert.equal(event.defaultPrevented, true, 'the editor consumes indent Backspace');
  assert.equal(area.value, 'body {\n  color: red;\n}');
  assert.equal(area.selectionStart, 0, 'Backspace returns the caret to its place before Tab');
  assert.equal(area.selectionEnd, 0);

  // The same holds in the middle of a line and at an odd column.
  place('abcd', 2);
  area.dispatch('keydown', { key: 'Tab' });
  assert.equal(area.value, 'ab  cd');
  assert.equal(area.selectionStart, 4);
  pressBackspace(area);
  assert.equal(area.value, 'abcd');
  assert.equal(area.selectionStart, 2);

  place('ab', 1);
  area.dispatch('keydown', { key: 'Tab' });
  assert.equal(area.value, 'a b');
  assert.equal(area.selectionStart, 2);
  pressBackspace(area);
  assert.equal(area.value, 'ab');
  assert.equal(area.selectionStart, 1);

  // Two Tabs put in two units; one Backspace removes only the last unit.
  place('x', 0);
  area.dispatch('keydown', { key: 'Tab' });
  area.dispatch('keydown', { key: 'Tab' });
  assert.equal(area.value, '    x');
  assert.equal(area.selectionStart, 4);
  pressBackspace(area);
  assert.equal(area.value, '  x');
  assert.equal(area.selectionStart, 2);

  // At leading indentation, Backspace removes spaces back to the previous
  // two-space stop or removes one tab character, never more.
  place('    a', 4);
  pressBackspace(area);
  assert.equal(area.value, '  a');
  assert.equal(area.selectionStart, 2);
  pressBackspace(area);
  assert.equal(area.value, 'a');
  assert.equal(area.selectionStart, 0);

  place('   a', 3);
  pressBackspace(area);
  assert.equal(area.value, '  a');
  assert.equal(area.selectionStart, 2);

  place('\t\ta', 2);
  pressBackspace(area);
  assert.equal(area.value, '\ta');
  assert.equal(area.selectionStart, 1);
  pressBackspace(area);
  assert.equal(area.value, 'a');
  assert.equal(area.selectionStart, 0);

  place('\t  a', 3);
  pressBackspace(area);
  assert.equal(area.value, '\ta');
  assert.equal(area.selectionStart, 1);

  // Indentation after a newline follows the same rule.
  place('a\n  b', 4);
  pressBackspace(area);
  assert.equal(area.value, 'a\nb');
  assert.equal(area.selectionStart, 2);

  // Shift+Tab outdent leaves the caret after the remaining indent; one
  // Backspace removes that remaining unit in one press.
  place('    a', 4);
  event = area.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a');
  assert.equal(area.selectionStart, 2);
  event = pressBackspace(area);
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'a');
  assert.equal(area.selectionStart, 0);

  // In normal text, Backspace still deletes one character.
  place('abcdef', 3);
  event = pressBackspace(area);
  assert.equal(event.defaultPrevented, false, 'normal Backspace keeps the browser default');
  assert.equal(area.value, 'abdef');
  assert.equal(area.selectionStart, 2);

  // A typed non-indent character is removed by one Backspace, not the indent.
  place('x', 0);
  area.dispatch('keydown', { key: 'Tab' });
  typeOverSelection('y');
  assert.equal(area.value, '  yx');
  assert.equal(area.selectionStart, 3);
  event = pressBackspace(area);
  assert.equal(event.defaultPrevented, false);
  assert.equal(area.value, '  x');
  assert.equal(area.selectionStart, 2);

  // A space typed after an indent is still part of the indentation run.
  place('', 0);
  area.dispatch('keydown', { key: 'Tab' });
  typeOverSelection(' ');
  assert.equal(area.value, '   ');
  assert.equal(area.selectionStart, 3);
  pressBackspace(area);
  assert.equal(area.value, '  ');
  assert.equal(area.selectionStart, 2);

  // Block Tab keeps the block selected, so Backspace deletes that selection
  // through the browser default in one press instead of removing one indent.
  const block = 'a {\n  b: 1;\n}';
  place(block, 0, block.length);
  area.dispatch('keydown', { key: 'Tab' });
  assert.equal(area.value, '  a {\n    b: 1;\n  }');
  event = pressBackspace(area);
  assert.equal(event.defaultPrevented, false);
  assert.equal(area.value, '');
  assert.equal(area.selectionStart, 0);
});

test('typing and Tab keep focus in the CSS editor after choosing a snippet', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const area = dom.get('themeCssText');
  const pick = dom.get('themeCssSnippetList').querySelector('.themeCssSnippetPick');
  assert.ok(pick, 'the saved snippet row is shown');
  // Clicking the selected row requests list focus; the user then clicks in the editor.
  pick.click();
  area.focus();
  assert.equal(dom.document.activeElement, area);

  // Typing redraws the snippet card; it must not pull focus to the snippet row.
  area.value = 'a {';
  area.selectionStart = 2;
  area.selectionEnd = 2;
  area.dispatch('input');
  assert.equal(dom.document.activeElement, area, 'typing keeps focus in the CSS editor');

  // A Tab key on the focused control must indent instead of moving focus.
  let event = dom.document.activeElement.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'a   {', 'Tab indents at the cursor');
  assert.equal(area.selectionStart, 4);
  assert.equal(area.selectionEnd, 4);
  assert.equal(dom.document.activeElement, area, 'Tab stays in the CSS editor');

  // Typing straight after Tab keeps the caret and focus.
  area.value = `${area.value.slice(0, 4)}x${area.value.slice(4)}`;
  area.selectionStart = 5;
  area.selectionEnd = 5;
  area.dispatch('input');
  assert.equal(dom.document.activeElement, area, 'typing after Tab stays in the CSS editor');

  // A multi-line selection still indents and outdents without leaving the field.
  area.value = 'a {\n  b: 1;\n}';
  area.selectionStart = 0;
  area.selectionEnd = area.value.length;
  event = dom.document.activeElement.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, '  a {\n    b: 1;\n  }');
  assert.equal(dom.document.activeElement, area, 'block indent stays in the CSS editor');
  assert.equal(area.selectionStart, 0);
  assert.equal(area.selectionEnd, area.value.length);
  event = dom.document.activeElement.dispatch('keydown', { key: 'Tab', shiftKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, 'a {\n  b: 1;\n}');
  assert.equal(dom.document.activeElement, area, 'block outdent stays in the CSS editor');
});

test('a late snippet load keeps focus in the CSS editor after the user returns to it', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'dark', name: 'Moss Warm', css: CSS_B, enabled: false });
    },
  });
  await waitFor(() => dom.get('themeCssText').value === CSS_A, 'Neon loaded');
  const area = dom.get('themeCssText');
  const mossPick = () =>
    [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetPick')].find(
      (pick) => pick.textContent === 'Moss Warm',
    );
  let releaseLoad = null;
  let markStarted = () => {};
  const loadStarted = new Promise((resolve) => {
    markStarted = resolve;
  });
  const storeLoad = store.load.bind(store);
  apiHooks.load = (themeId, file) => {
    markStarted();
    return new Promise((resolve, reject) => {
      releaseLoad = () => storeLoad(themeId, file).then(resolve, reject);
    });
  };
  const pick = mossPick();
  pick.focus();
  pick.click();
  await loadStarted;
  area.focus();
  assert.equal(dom.document.activeElement, area);
  releaseLoad();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'moss-warm.css' && area.value === CSS_B,
    'Moss Warm loaded',
  );
  assert.equal(dom.document.activeElement, area, 'late snippet load keeps focus in the CSS editor');
  area.selectionStart = CSS_B.length;
  area.selectionEnd = CSS_B.length;
  const event = dom.document.activeElement.dispatch('keydown', { key: 'Tab' });
  assert.equal(event.defaultPrevented, true);
  assert.equal(area.value, `${CSS_B} `, 'Tab still indents after the late load');
  assert.equal(dom.document.activeElement, area);
});

test('Use my CSS, Undo changes, Insert example and Save snippet work with the status line', async () => {
  const html = await fsp.readFile(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(html, /for="themeCssEnabled"[\s\S]*?<span>Use my CSS<\/span>/);
  assert.match(html, /id="btnThemeCssSave"[^>]*>Save and apply</);
  assert.match(html, /id="btnThemeCssUndo"[^>]*>Undo changes</);
  assert.match(html, /id="btnThemeCssExample"[^>]*>Insert example</);
  assert.match(html, /id="themeCssSnippetName"/);
  assert.match(html, /id="btnThemeCssSaveAs"[^>]*>Save snippet</);
  assert.match(html, /id="themeCssStatus"/);
  assert.doesNotMatch(html, /Snippet on/);

  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  assert.equal(dom.get('themeCssEnabled').checked, true);
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');
  const draft = ':root { --accent: #aabbcc; }';
  setTextarea(draft);
  await waitFor(() => appliedCss() === draft, 'valid draft previews');
  dom.get('btnThemeCssUndo').click();
  assert.equal(dom.get('themeCssText').value, CSS_A);
  assert.equal(appliedCss(), CSS_A);
  assert.equal(dom.get('themeCssDirty').hidden, true);
  assert.equal(dom.get('btnThemeCssUndo').disabled, true);
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');

  themeCard('themePanelChoices', 'user-sunset').click();
  await waitFor(() => activeId === 'user-sunset' && dom.get('themeCssText').value === '', 'Sunset draft');
  await new Promise((resolve) => setTimeout(resolve, 30));
  const box = dom.get('themeCssEnabled');
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');
  box.checked = false;
  box.dispatch('change');
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is switched off.');
  assert.equal(appliedCss(), '');
  box.checked = true;
  box.dispatch('change');
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');

  const area = dom.get('themeCssText');
  area.selectionStart = 0;
  area.selectionEnd = 0;
  dom.get('btnThemeCssExample').click();
  assert.match(area.value, /:root \{[\s\S]*--accent: #d08a3e;/);
  assert.equal(dom.get('themeCssDirty').hidden, false);
  await waitFor(
    () =>
      appliedCss().includes('--accent: #d08a3e') &&
      appliedCss().includes('.btn {') &&
      appliedCss().includes('.sideNav .navItem {') &&
      !appliedCss().includes('.buttons {'),
    'example previews mapped selectors',
  );
  assert.match(dom.get('themeCssText').value, /--accent: #d08a3e/, 'example text stays before saving');
  for (const element of THEME_ELEMENTS) {
    assert.ok(
      area.value.includes(`.${element.id} {`),
      `example text shows the allowed .${element.id} selector`,
    );
  }
  assert.match(area.value, /^\/\* Sample snippet:/, 'example text starts with the sample comment');
  dom.get('themeCssSnippetName').value = 'Warm';
  dom.get('btnThemeCssSaveAs').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'warm.css' && dom.get('themeCssDirty').hidden,
    'Save snippet creates Warm from the name field',
  );
  const saved = await store.load('user-sunset', 'warm.css');
  assert.equal(saved.name, 'Warm');
  assert.match(saved.css, /--accent: #d08a3e/);
  assert.equal(dom.get('themeCssSnippetName').value, 'Warm copy');
});

test('live preview updates the accent picker and lock until Undo changes restores the saved CSS', async () => {
  const hadAccent = Object.prototype.hasOwnProperty.call(window.api, 'getThemeAccent');
  const originalAccent = window.api.getThemeAccent;
  window.api.getThemeAccent = async (previewCss) => {
    let css = '';
    if (typeof previewCss === 'string') {
      css = previewCss;
    } else {
      const listed = await store.list(activeId);
      if (listed.activeFile) {
        const snippet = await store.load(activeId, listed.activeFile);
        if (snippet.enabled) css = snippet.css;
      }
    }
    const match = /--accent:\s*(#[0-9a-f]{6})/i.exec(css);
    const accent = match ? match[1] : DARK.tokens['--accent'];
    const locked = Boolean(match);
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
      'saved snippet accent loads',
    );
    const draft = ':root { --accent: #aabbcc; }';
    setTextarea(draft);
    await waitFor(
      () =>
        appliedCss() === draft &&
        dom.get('themeAccent').value === '#aabbcc' &&
        dom.get('themeAccent').disabled === true,
      'preview accent reaches the picker',
    );
    assert.equal(
      dom.get('themeAccentHint').textContent,
      'Dark sets its accent in a custom CSS snippet, so it cannot be changed here.',
    );

    const noAccent = ':root { --bg: #101820; }';
    setTextarea(noAccent);
    await waitFor(
      () =>
        appliedCss() === noAccent &&
        dom.get('themeAccent').value === DARK.tokens['--accent'] &&
        dom.get('themeAccent').disabled === true,
      'preview without an accent blocks accent changes until saved or undone',
    );
    assert.equal(
      dom.get('themeAccentHint').textContent,
      'Save or undo your custom CSS preview before changing the accent.',
    );
    dom.get('btnThemeCssUndo').click();
    await waitFor(
      () =>
        appliedCss() === CSS_A &&
        dom.get('themeAccent').value === '#ff0000' &&
        dom.get('themeAccent').disabled === true,
      'Undo restores the saved accent lock',
    );
    assert.equal(
      dom.get('themeAccentHint').textContent,
      'Dark sets its accent in a custom CSS snippet, so it cannot be changed here.',
    );
  } finally {
    if (hadAccent) window.api.getThemeAccent = originalAccent;
    else delete window.api.getThemeAccent;
  }
});

test('cancelling Rename or Delete keeps a pending live preview', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const draft = ':root { --accent: #aabbcc; }';
  setTextarea(draft);
  dom.get('btnThemeCssRename').click();
  await waitFor(() => dom.get('themeCssNameDialog').open, 'rename dialog opens');
  dom.get('btnThemeCssNameCancel').click();
  await waitFor(() => !dom.get('themeCssNameDialog').open, 'rename dialog closes');
  await waitFor(() => appliedCss() === draft, 'preview still applies after cancelling rename');

  const secondDraft = ':root { --accent: #112233; }';
  setTextarea(secondDraft);
  dom.get('btnThemeCssDelete').click();
  await waitFor(() => dom.get('themeCssDeleteDialog').open, 'delete dialog opens');
  dom.get('btnThemeCssDeleteCancel').click();
  await waitFor(() => !dom.get('themeCssDeleteDialog').open, 'delete dialog closes');
  await waitFor(() => appliedCss() === secondDraft, 'preview still applies after cancelling delete');
  dom.get('btnThemeCssUndo').click();
  assert.equal(appliedCss(), CSS_A);
});


test('the snippet list has on/off toggles, picks snippets and New snippet starts a draft', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
      await s.save({ themeId: 'dark', name: 'Moss Warm', css: CSS_B, enabled: false });
    },
  });
  const list = dom.get('themeCssSnippetList');
  const items = [...list.querySelectorAll('.themeCssSnippetItem')];
  assert.deepEqual(
    items.map((item) => item.querySelector('.themeCssSnippetPick').textContent),
    ['Moss Warm', 'Neon'],
  );
  const neonRow = items.find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Neon');
  const mossRow = items.find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Moss Warm');
  assert.equal(neonRow.classList.contains('active'), true, 'the one enabled snippet is selected');
  assert.equal(mossRow.classList.contains('active'), false);
  assert.equal(mossRow.querySelector('.themeCssToggleInput').checked, false);
  assert.equal(neonRow.querySelector('.themeCssToggleInput').checked, true);
  assert.equal(appliedCss(), CSS_A);

  neonRow.querySelector('.themeCssSnippetPick').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'neon.css' && dom.get('themeCssText').value === CSS_A,
    'picking Neon from the list loads its CSS',
  );
  assert.equal(dom.get('themeCssEnabled').checked, true);
  assert.equal(appliedCss(), CSS_A);

  // Picking an off snippet keeps Neon's CSS active and says so.
  mossRow.querySelector('.themeCssSnippetPick').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'moss-warm.css' && dom.get('themeCssText').value === CSS_B,
    'picking Moss Warm loads its CSS text',
  );
  assert.equal(dom.get('themeCssEnabled').checked, false);
  assert.equal(appliedCss(), CSS_A, 'off snippet does not replace the active CSS');
  assert.equal(dom.get('themeCssStatus').textContent, 'This snippet is off. "Neon" is on.');

  // Turning another snippet on switches Neon off and selects the new active one.
  const mossToggle = [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')]
    .find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Moss Warm')
    .querySelector('.themeCssToggleInput');
  mossToggle.checked = true;
  mossToggle.dispatch('change');
  await waitFor(
    () => appliedCss() === CSS_B && dom.get('themeCssSnippet').value === 'moss-warm.css' && dom.get('themeCssEnabled').checked,
    'turning Moss Warm on makes it the only active snippet',
  );
  assert.equal(dom.get('themeCssStatus').textContent, 'Your CSS is on.');
  const listed = await store.list('dark');
  assert.equal(listed.snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, true);
  assert.equal(listed.snippets.find((snippet) => snippet.name === 'Neon')?.enabled, false, 'Neon was turned off');
  assert.equal((await store.load('dark', 'neon.css')).css, CSS_A, 'Neon keeps its CSS text');
  const updatedItems = [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetItem')];
  assert.equal(
    updatedItems.find((item) => item.querySelector('.themeCssSnippetPick').textContent === 'Neon').querySelector('.themeCssToggleInput').checked,
    false,
  );

  dom.get('btnThemeCssNew').click();
  await waitFor(() => dom.get('themeCssText').value === '' && dom.get('themeCssSnippet').value === '', 'New snippet clears the editor');
  assert.equal(dom.get('themeCssSnippetName').value, '');
  assert.equal(dom.get('themeCssEnabled').checked, false, 'a new draft starts off while Moss Warm is on');
  assert.equal(dom.get('themeCssStatus').textContent, 'This snippet is off. "Moss Warm" is on.');
  assert.equal(appliedCss(), CSS_B, 'the active snippet stays visible while the new draft is empty');
  assert.equal(dom.get('btnThemeCssRename').disabled, true);
  assert.equal(dom.get('btnThemeCssDelete').disabled, true);

  dom.get('themeCssSnippetName').value = 'Fresh';
  setTextarea(CSS_SAVE);
  const freshEnable = dom.get('themeCssEnabled');
  freshEnable.checked = true;
  freshEnable.dispatch('change');
  await waitFor(() => appliedCss() === CSS_SAVE, 'Use my CSS previews the new draft');
  dom.get('btnThemeCssSave').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'fresh.css' && dom.get('themeCssDirty').hidden,
    'Save and apply creates the new snippet',
  );
  assert.equal(appliedCss(), CSS_SAVE);
  assert.deepEqual(
    [...dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetPick')].map((item) => item.textContent).sort(),
    ['Fresh', 'Moss Warm', 'Neon'],
  );
  const afterFresh = await store.list('dark');
  assert.equal(afterFresh.snippets.filter((snippet) => snippet.enabled).length, 1, 'only Fresh is on');
  assert.equal(afterFresh.snippets.find((snippet) => snippet.name === 'Fresh')?.enabled, true);
  assert.equal(afterFresh.snippets.find((snippet) => snippet.name === 'Moss Warm')?.enabled, false);
});

test('Colour tokens (71) opens a dialog with every allowed colour token', async () => {
  await reset();
  dom.get('btnThemeCssTokens').click();
  assert.equal(dom.get('themeTokensDialog').open, true);
  const items = [...dom.get('themeTokensList').querySelectorAll('.themeTokenItem')];
  assert.equal(items.length, 71);
  assert.equal(items[0].textContent, '--bg');
  assert.match(dom.get('themeTokensHint').textContent, /:root/);
  assert.match(dom.get('themeTokensHint').textContent, /var\(--text\)/);
  assert.ok(items.some((item) => item.textContent === '--accent'));
  assert.equal(items.some((item) => item.textContent === '--ink' || item.textContent === '--pad-accent'), false);
  dom.get('btnThemeTokensClose').click();
  assert.equal(dom.get('themeTokensDialog').open, false);
});

test('one CSS box mixes :root and element rules, previews, rejects bad selectors and saves without a target dropdown', async () => {
  await reset({
    seed: async (s) => {
      await s.save({ themeId: 'dark', name: 'Neon', css: CSS_A });
    },
  });
  const html = await fsp.readFile(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="themeCssElement"/, 'there is no Applies to dropdown any more');
  assert.doesNotMatch(html, /Applies to/);
  assert.match(html, /Allowed selectors: \.sidebar, \.nav-buttons, \.buttons/);
  assert.match(html, /Allowed selectors: [^\n]*\.top-bar/);
  assert.match(dom.get('themeCssHint').textContent, /:root/);
  assert.match(dom.get('themeCssHint').textContent, /\.buttons/);
  assert.match(dom.get('themeCssHint').textContent, /\.top-bar/);
  assert.match(dom.get('themeCssHint').textContent, /\.dialogs/);
  assert.match(dom.get('themeCssHint').textContent, /64 KB/);

  dom.get('btnThemeCssElements').click();
  assert.equal(dom.get('themeElementsDialog').open, true);
  const selectors = [...dom.get('themeElementsList').querySelectorAll('.themeElementSelector')].map(
    (item) => item.textContent,
  );
  assert.equal(selectors.length, 13);
  assert.ok(selectors.includes('.buttons'));
  assert.ok(selectors.includes('.nav-buttons'));
  assert.ok(selectors.includes('.top-bar'));
  const labels = [...dom.get('themeElementsList').querySelectorAll('.themeElementLabel')].map(
    (item) => item.textContent,
  );
  assert.ok(labels.some((label) => label.includes('.btn')));
  assert.match(dom.get('themeElementsProperties').textContent, /background-color/);
  assert.match(dom.get('themeElementsProperties').textContent, /border-radius/);
  assert.match(dom.get('themeElementsColorProperties').textContent, /background-color/);
  assert.match(dom.get('themeElementsColorProperties').textContent, /Other safe properties need normal values/);
  dom.get('btnThemeElementsClose').click();
  assert.equal(dom.get('themeElementsDialog').open, false);

  const MIXED_CSS = `:root {\n  --accent: #ff0055;\n}\n\n.buttons {\n  background-color: #151a20;\n  color: #ffffff;\n  border-radius: 12px;\n}`;
  const MAPPED_CSS = `:root {\n  --accent: #ff0055;\n}\n\n.btn {\n  background-color: #151a20;\n  color: #ffffff;\n  border-radius: 12px;\n}`;
  dom.get('btnThemeCssNew').click();
  await waitFor(() => dom.get('themeCssText').value === '', 'New snippet starts empty');
  dom.get('themeCssSnippetName').value = 'Button glow';
  setTextarea(MIXED_CSS);
  const enable = dom.get('themeCssEnabled');
  enable.checked = true;
  enable.dispatch('change');
  await waitFor(() => appliedCss() === MAPPED_CSS, 'mixed draft previews :root and the mapped button selector');

  setTextarea('.buttons { display: none; }');
  await waitFor(
    () => dom.get('themeCssStatus').classList.contains('bad') && /not allowed/i.test(dom.get('themeCssStatus').textContent),
    'unsafe property inside an element rule is rejected in live preview',
  );
  assert.equal(appliedCss(), MAPPED_CSS, 'last working CSS stays on screen');

  setTextarea('.made-up { color: #ffffff; }');
  await waitFor(
    () =>
      dom.get('themeCssStatus').classList.contains('bad') &&
      /Unknown selector/i.test(dom.get('themeCssStatus').textContent) &&
      /\.buttons/.test(dom.get('themeCssStatus').textContent),
    'unknown selector is rejected and lists allowed selectors',
  );
  assert.equal(appliedCss(), MAPPED_CSS, 'last working CSS stays on screen after a selector error');

  const overPrefix = ':root { --accent: #123456; }\n/*';
  const overSuffix = '*/';
  const overCss = `${overPrefix}${'x'.repeat(
    MAX_THEME_CSS_BYTES + 1 - Buffer.byteLength(overPrefix) - Buffer.byteLength(overSuffix),
  )}${overSuffix}`;
  assert.equal(Buffer.byteLength(overCss), MAX_THEME_CSS_BYTES + 1);
  setTextarea(overCss);
  await waitFor(
    () =>
      dom.get('themeCssStatus').classList.contains('bad') &&
      /too large/i.test(dom.get('themeCssStatus').textContent) &&
      /64 KB/.test(dom.get('themeCssStatus').textContent),
    'draft CSS over 64 KB is rejected in live preview before Save',
  );
  assert.equal(appliedCss(), MAPPED_CSS, 'last working CSS stays on screen after an over-limit draft');

  setTextarea(MIXED_CSS);
  await waitFor(() => dom.get('themeCssStatus').classList.contains('bad') === false, 'valid mixed CSS previews again');
  dom.get('btnThemeCssSave').click();
  await waitFor(
    () => dom.get('themeCssSnippet').value === 'button-glow.css' && dom.get('themeCssDirty').hidden,
    'Save and apply creates the mixed snippet',
  );
  const listed = await store.list('dark');
  const saved = listed.snippets.find((snippet) => snippet.name === 'Button glow');
  assert.equal('element' in saved, false);
  assert.equal(saved.enabled, true);
  assert.equal(listed.snippets.find((snippet) => snippet.name === 'Neon').enabled, false, 'only one snippet stays on');
  const stored = await store.load('dark', 'button-glow.css');
  assert.equal(stored.css, MIXED_CSS);
  assert.equal(appliedCss(), MAPPED_CSS);
  assert.equal(
    dom.get('themeCssSnippetList').querySelectorAll('.themeCssSnippetTarget').length,
    0,
    'the snippet list has no single target label',
  );

  // A second element rule in the same box previews its mapped selector and marks the draft dirty.
  const EXTENDED_CSS = `${MIXED_CSS}\n\n.cards {\n  border-radius: 16px;\n}`;
  const EXTENDED_MAPPED = `${MAPPED_CSS}\n\n.card {\n  border-radius: 16px;\n}`;
  setTextarea(EXTENDED_CSS);
  await waitFor(() => appliedCss() === EXTENDED_MAPPED, 'adding a .cards rule previews in the card selector');
  assert.equal(dom.get('themeCssDirty').hidden, false, 'the extra rule is an unsaved change');
  dom.get('btnThemeCssUndo').click();
  await waitFor(
    () => dom.get('themeCssDirty').hidden && appliedCss() === MAPPED_CSS && dom.get('themeCssText').value === MIXED_CSS,
    'Undo restores the saved mixed box and layer',
  );

  // The token reference explains both :root rules and var() in element colour properties.
  dom.get('btnThemeCssTokens').click();
  assert.equal(dom.get('themeTokensDialog').open, true);
  const tokens = [...dom.get('themeTokensList').querySelectorAll('.themeTokenItem')];
  assert.equal(tokens.length, 71);
  assert.equal(tokens[0].textContent, '--bg');
  assert.match(dom.get('themeTokensHint').textContent, /:root/);
  assert.match(dom.get('themeTokensHint').textContent, /var\(--text\)/);
  assert.match(dom.get('themeTokensHint').textContent, /background-color/);
  assert.match(dom.get('themeTokensHint').textContent, /Font tokens and new tokens are not allowed/);
  dom.get('btnThemeTokensClose').click();
  assert.equal(dom.get('themeTokensDialog').open, false);
});
