// Appearance theme management controls: import, export and delete through the
// thin UI layer, with Dutch success/error text and delete confirmation.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const require = createRequire(import.meta.url);
const { THEMES, themeSummaryFor } = require('../dist/src/shared/themes.js');

const BUILTINS = THEMES.map((theme) => themeSummaryFor({ ...theme, source: 'built-in' }));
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
let nextExport = null;
let nextDeleteError = null;
let nextImportError = null;
let nextExportError = null;
let importGate = null;
const calls = { list: 0, set: [], import: 0, export: [], delete: [] };

function payloadFor(id) {
  const theme = listResult.find((entry) => entry.id === id) ?? listResult[0];
  return {
    id: theme.id,
    css: `:root {\n  --bg: ${theme.swatches['--bg']};\n  --accent: ${theme.swatches['--accent']};\n  color-scheme: ${theme.base};\n}`,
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
      if (importGate) await importGate;
      if (nextImportError) throw nextImportError;
      if (!nextImport) return null;
      const summary = summaryForImport(nextImport);
      listResult = [...listResult, summary];
      return { id: summary.id, name: summary.name, description: summary.description, base: summary.base };
    },
    exportTheme: async (id) => {
      calls.export.push(id);
      if (nextExportError) throw nextExportError;
      return nextExport;
    },
    deleteTheme: async (id) => {
      calls.delete.push(id);
      if (nextDeleteError) throw nextDeleteError;
      const theme = listResult.find((entry) => entry.id === id);
      if (!theme) throw new Error('Dit thema bestaat niet meer.');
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
  },
});

const themeUi = await import('../dist/renderer/renderer-theme.js');
const core = await import('../dist/renderer/renderer-core.js');

function reset({ themes = [...BUILTINS, ...CUSTOMS], active = 'dark', selected = active } = {}) {
  listResult = themes;
  activeId = active;
  nextImport = null;
  nextExport = null;
  nextDeleteError = null;
  nextImportError = null;
  nextExportError = null;
  importGate = null;
  calls.list = 0;
  calls.set.length = 0;
  calls.import = 0;
  calls.export.length = 0;
  calls.delete.length = 0;
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: selected },
  };
  dom.get('themeChoices').replaceChildren();
  core.toastsEl.replaceChildren();
  dom.document.documentElement.dataset.theme = '';
  dom.get('sidetone-theme-tokens').textContent = '';
  dom.get('themeManageStatus').textContent = '';
  dom.get('btnThemeDeleteConfirm').disabled = false;
  const dialog = dom.get('themeDeleteDialog');
  dialog.open = false;
  dialog.close();
  dom.get('themeDeleteWarning').hidden = true;
}

async function waitFor(check, message = 'condition') {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

function card(id) {
  return dom.get('themeChoices').querySelector(`.themeChoice[data-theme-id="${id}"]`);
}

test('management buttons follow the selected card and disable delete for built-ins', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('btnThemeImport').disabled, false);
  assert.equal(dom.get('btnThemeExport').disabled, false);
  assert.equal(dom.get('btnThemeDelete').disabled, true, 'Dark cannot be deleted');
  assert.match(dom.get('btnThemeDelete').title, /Ingebouwde thema's kunnen niet worden verwijderd/);
  assert.match(dom.get('btnThemeExport').title, /Dark/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset' && card('user-sunset').classList.contains('active'));
  assert.equal(dom.get('btnThemeDelete').disabled, false);
  assert.match(dom.get('btnThemeDelete').title, /Verwijder "Sunset"/);
  assert.match(dom.get('btnThemeExport').title, /Exporteer "Sunset"/);
});

test('importing shows a Dutch success message, skips silently on cancel and shows duplicate errors', async () => {
  reset({ themes: [...BUILTINS] });
  await themeUi.initThemeUi();
  nextImport = 'Ocean Breeze';
  dom.get('btnThemeImport').click();
  await waitFor(() => /Thema "Ocean Breeze" geïmporteerd\./.test(dom.get('themeManageStatus').textContent));
  assert.match(core.toastsEl.textContent, /Thema "Ocean Breeze" geïmporteerd\./);
  assert.equal(calls.import, 1);
  assert.ok(card('user-ocean-breeze'), 'the refreshed list shows the imported theme');
  assert.equal(calls.list, 2, 'the list reloads after importing');

  core.toastsEl.replaceChildren();
  nextImport = null;
  dom.get('btnThemeImport').click();
  await waitFor(() => calls.import === 2);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(core.toastsEl.textContent, '', 'cancelling the picker shows no toast');
  assert.equal(dom.get('themeManageStatus').textContent, 'Thema "Ocean Breeze" geïmporteerd.');

  const before = [...listResult];
  nextImportError = new Error(
    "Error invoking remote method 'themes:import': ThemeManagementError: Dit thema is een duplicaat: er bestaat al een thema met de naam \"Ocean Breeze\". Er is niets geïmporteerd en het bestaande thema is niet overschreven.",
  );
  dom.get('btnThemeImport').click();
  await waitFor(() => /Kon thema niet importeren: Dit thema is een duplicaat: er bestaat al een thema met de naam "Ocean Breeze"\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Kon thema niet importeren:.*niet overschreven/);
  assert.deepEqual(listResult.map((theme) => theme.id), before.map((theme) => theme.id));
  assert.equal(calls.list, 2, 'a failed import does not refresh the list');
});

test('exporting works for built-ins and custom cards, and cancel and errors are clear', async () => {
  reset();
  nextExport = { path: 'C:\\exports\\Dark.sbtheme', id: 'dark', name: 'Dark' };
  await themeUi.initThemeUi();
  dom.get('btnThemeExport').click();
  await waitFor(() => /Thema "Dark" geëxporteerd naar C:\\exports\\Dark\.sbtheme\./.test(dom.get('themeManageStatus').textContent));
  assert.deepEqual(calls.export, ['dark']);
  assert.match(core.toastsEl.textContent, /Thema "Dark" geëxporteerd/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  core.toastsEl.replaceChildren();
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  dom.get('btnThemeExport').click();
  await waitFor(() => /Thema "Sunset" geëxporteerd naar C:\\exports\\Sunset\.sbtheme\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.export, ['dark', 'user-sunset']);

  core.toastsEl.replaceChildren();
  nextExport = null;
  dom.get('btnThemeExport').click();
  await waitFor(() => calls.export.length === 3);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(core.toastsEl.textContent, '', 'cancelling the save dialog shows no toast');

  nextExportError = new Error(
    "Error invoking remote method 'themes:export': Error: Het themabestand kon niet worden opgeslagen. Kies een andere locatie.",
  );
  dom.get('btnThemeExport').click();
  await waitFor(() => /Kon thema niet exporteren: Het themabestand kon niet worden opgeslagen\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Kon thema niet exporteren:.*andere locatie/);
});

test('deleting a custom theme asks for confirmation, cancel keeps it and confirm removes it', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');

  dom.get('btnThemeDelete').click();
  const dialog = dom.get('themeDeleteDialog');
  assert.equal(dialog.open, true);
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset"/);
  assert.match(dom.get('themeDeleteText').textContent, /niet ongedaan/);
  assert.equal(dom.get('themeDeleteWarning').hidden, false, 'the selected card is the active theme');
  assert.equal(calls.delete.length, 0);

  dom.get('btnThemeDeleteCancel').click();
  assert.equal(dialog.open, false);
  assert.equal(calls.delete.length, 0);
  assert.ok(card('user-sunset'));

  dom.get('btnThemeDelete').click();
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Thema "Sunset" verwijderd\. Terug naar Dark\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.delete, ['user-sunset']);
  assert.equal(dialog.open, false);
  assert.equal(card('user-sunset'), null);
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(dom.get('themeManageStatus').textContent, 'Thema "Sunset" verwijderd. Terug naar Dark.');
});

test('deleting the active theme warns, confirms and falls back to Dark', async () => {
  reset({ active: 'user-sunset', selected: 'user-sunset' });
  await themeUi.initThemeUi();
  dom.get('btnThemeDelete').click();
  assert.equal(dom.get('themeDeleteDialog').open, true);
  assert.equal(dom.get('themeDeleteWarning').hidden, false);
  assert.match(dom.get('themeDeleteWarning').textContent, /nu actief.*terug naar Dark/);

  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Thema "Sunset" verwijderd\. Terug naar Dark\./.test(core.toastsEl.textContent));
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(card('user-sunset'), null);
  assert.equal(card('dark').classList.contains('active'), true);
  assert.equal(dom.get('themeManageStatus').textContent, 'Thema "Sunset" verwijderd. Terug naar Dark.');
  assert.equal(dom.get('btnThemeDelete').disabled, true, 'Dark is selected again');
});

test('deleting an active accent copy leaves its source theme in place', async () => {
  const copy = {
    id: 'user-sunset-custom',
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    base: 'dark',
    source: 'user',
    swatches: { '--bg': '#101418', '--surface': '#1b222a', '--accent': '#00a86b', '--ok': '#4fd1a5', '--text': '#eef2f7' },
  };
  reset({ themes: [...BUILTINS, CUSTOMS[0], copy], active: 'user-sunset-custom' });
  await themeUi.initThemeUi();
  dom.get('btnThemeDelete').click();
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset custom"/);
  assert.equal(dom.get('themeDeleteWarning').hidden, false);
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Thema "Sunset custom" verwijderd\. Terug naar Dark\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.delete, ['user-sunset-custom']);
  assert.equal(card('user-sunset-custom'), null);
  assert.ok(card('user-sunset'), 'the source theme stays in the list');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
});

test('a failed delete shows a Dutch error and leaves the card in place', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  nextDeleteError = new Error("Error invoking remote method 'themes:delete': ThemeManagementError: Het thema kon niet worden verwijderd.");
  dom.get('btnThemeDelete').click();
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Kon thema niet verwijderen: Het thema kon niet worden verwijderd\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Kon thema niet verwijderen/);
  assert.ok(card('user-sunset'));
  assert.equal(core.state.lib.settings.themeId, 'user-sunset');
  assert.equal(dom.get('themeDeleteDialog').open, false);
  assert.equal(dom.get('btnThemeDelete').disabled, false, 'the button is usable again after an error');
});

function setTarget(id) {
  const select = dom.get('themeManageTarget');
  select.value = id;
  select.dispatch('change');
  return select;
}

test('the target picker exports an inactive theme without changing the active one', async () => {
  reset({ active: 'user-sunset', selected: 'user-sunset' });
  nextExport = { path: 'C:\exports\Dark.sbtheme', id: 'dark', name: 'Dark' };
  await themeUi.initThemeUi();
  const select = setTarget('dark');
  assert.equal(select.value, 'dark');
  assert.match(dom.get('btnThemeExport').title, /Exporteer "Dark"/);
  assert.equal(dom.get('btnThemeExport').disabled, false);
  assert.equal(dom.get('btnThemeDelete').disabled, true, 'Dark cannot be deleted');

  dom.get('btnThemeExport').click();
  await waitFor(() => /Thema "Dark" geëxporteerd naar C:\exports\Dark\.sbtheme\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.export, ['dark']);
  assert.equal(core.state.lib.settings.themeId, 'user-sunset', 'exporting does not switch the active theme');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(card('user-sunset').classList.contains('active'), true);
});

test('deleting an inactive source through the target picker keeps the active accent copy', async () => {
  const copy = {
    id: 'user-sunset-custom',
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    base: 'dark',
    source: 'user',
    swatches: { '--bg': '#101418', '--surface': '#1b222a', '--accent': '#00a86b', '--ok': '#4fd1a5', '--text': '#eef2f7' },
  };
  reset({ themes: [...BUILTINS, CUSTOMS[0], copy], active: 'user-sunset-custom' });
  await themeUi.initThemeUi();
  setTarget('user-sunset');
  assert.equal(dom.get('btnThemeDelete').disabled, false);
  assert.match(dom.get('btnThemeDelete').title, /Verwijder "Sunset"/);
  dom.get('btnThemeDelete').click();
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset"/);
  assert.equal(dom.get('themeDeleteWarning').hidden, true, 'the source theme itself is not active');
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Thema "Sunset" verwijderd\./.test(dom.get('themeManageStatus').textContent));
  assert.doesNotMatch(core.toastsEl.textContent, /Terug naar Dark/);
  assert.deepEqual(calls.delete, ['user-sunset']);
  assert.equal(card('user-sunset'), null);
  assert.equal(card('user-sunset-custom').classList.contains('active'), true);
  assert.equal(core.state.lib.settings.themeId, 'user-sunset-custom');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset-custom');
  assert.equal(dom.get('themeManageTarget').value, 'user-sunset-custom', 'the target returns to the active copy');
});

test('a management action locks theme card selection until it finishes', async () => {
  reset({ themes: [...BUILTINS, ...CUSTOMS], active: 'dark' });
  await themeUi.initThemeUi();
  let release;
  importGate = new Promise((resolve) => {
    release = resolve;
  });
  nextImport = 'Ocean Breeze';
  dom.get('btnThemeImport').click();
  await waitFor(() => calls.import === 1);
  assert.equal(dom.get('themeManageTarget').disabled, true);
  card('user-sunset').click();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.deepEqual(calls.set, [], 'a card click is ignored while importing');
  assert.equal(core.state.lib.settings.themeId, 'dark');

  release();
  await waitFor(() => /Thema "Ocean Breeze" geïmporteerd\./.test(dom.get('themeManageStatus').textContent));
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  assert.deepEqual(calls.set, ['user-sunset']);
});
