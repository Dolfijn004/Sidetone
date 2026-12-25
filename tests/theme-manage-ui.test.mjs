// Themes panel management controls: import, export and delete through the
// thin UI layer, with English success/error text and delete confirmation.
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
let nextImportConflict = null;
let importGate = null;
const importResolutions = [];
const calls = { list: 0, set: [], import: 0, export: [], delete: [], cancelImport: 0, getActive: 0 };

function payloadFor(id) {
  const theme = listResult.find((entry) => entry.id === id) ?? listResult[0];
  return {
    id: theme.id,
    css: `:root {\n  --bg: ${theme.swatches['--bg']};\n  --accent: ${theme.swatches['--accent']};\n  color-scheme: ${theme.base};\n}`,
  };
}

function summaryForImport(name) {
  return {
    id: `user-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`,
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
    getActiveTheme: async () => {
      calls.getActive += 1;
      return payloadFor(activeId);
    },
    setActiveTheme: async (id) => {
      calls.set.push(id);
      activeId = listResult.some((theme) => theme.id === id) ? id : 'dark';
      return payloadFor(activeId);
    },
    importTheme: async (resolution) => {
      calls.import += 1;
      importResolutions.push(resolution);
      if (importGate) await importGate;
      if (nextImportError) throw nextImportError;
      if (nextImportConflict && !resolution) return { conflict: nextImportConflict };
      if (resolution === 'replace' && nextImportConflict) {
        const existing = listResult.find((entry) => entry.id === nextImportConflict.existingId);
        if (existing) {
          listResult = listResult.map((entry) =>
            entry.id === existing.id
              ? {
                  ...entry,
                  name: nextImportConflict.importedName,
                  swatches: { ...entry.swatches, '--accent': '#00a86b' },
                }
              : entry,
          );
        }
        return {
          id: nextImportConflict.existingId,
          name: nextImportConflict.importedName,
          description: existing?.description ?? 'Imported theme.',
          base: existing?.base ?? 'dark',
          snippetCount: nextImportConflict.snippetCount,
          resolution: 'replaced',
        };
      }
      if (resolution === 'copy' && nextImportConflict) {
        const summary = summaryForImport(nextImportConflict.suggestedName);
        listResult = [...listResult, summary];
        return {
          id: summary.id,
          name: summary.name,
          description: summary.description,
          base: summary.base,
          snippetCount: nextImportConflict.snippetCount,
          resolution: 'copied',
        };
      }
      if (!nextImport) return null;
      const summary = summaryForImport(nextImport);
      listResult = [...listResult, summary];
      return {
        id: summary.id,
        name: summary.name,
        description: summary.description,
        base: summary.base,
        snippetCount: 0,
        resolution: 'added',
      };
    },
    cancelThemeImport: async () => {
      calls.cancelImport += 1;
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
  nextImportConflict = null;
  importGate = null;
  importResolutions.length = 0;
  calls.list = 0;
  calls.set.length = 0;
  calls.import = 0;
  calls.export.length = 0;
  calls.delete.length = 0;
  calls.cancelImport = 0;
  calls.getActive = 0;
  core.state.lib = {
    ...core.state.lib,
    settings: { ...core.state.lib.settings, themeId: selected },
  };
  dom.get('themePanelChoices').replaceChildren();
  dom.localStorage.clear();
  core.toastsEl.replaceChildren();
  dom.document.documentElement.dataset.theme = '';
  dom.get('sidetone-theme-tokens').textContent = '';
  dom.get('themeManageStatus').textContent = '';
  dom.get('btnThemeDeleteConfirm').disabled = false;
  const dialog = dom.get('themeDeleteDialog');
  dialog.open = false;
  dialog.close();
  dom.get('themeDeleteWarning').hidden = true;
  const conflictDialog = dom.get('themeImportConflictDialog');
  conflictDialog.open = false;
  conflictDialog.close();
  dom.get('themeImportConflictWarning').hidden = true;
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

test('management buttons follow the selected card and disable delete for built-ins', async () => {
  reset();
  await themeUi.initThemeUi();
  assert.equal(dom.get('btnThemeImport').disabled, false);
  assert.equal(dom.get('btnThemeExport').disabled, false);
  assert.equal(dom.get('btnThemeDelete').disabled, true, 'Dark cannot be deleted');
  assert.match(dom.get('btnThemeDelete').title, /Built-in themes cannot be deleted/);
  assert.match(dom.get('btnThemeExport').title, /Dark/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset' && card('user-sunset').classList.contains('active'));
  assert.equal(dom.get('btnThemeDelete').disabled, false);
  assert.match(dom.get('btnThemeDelete').title, /Delete "Sunset"/);
  assert.match(dom.get('btnThemeExport').title, /Export "Sunset"/);
});

test('importing shows an English success message, skips silently on cancel and shows duplicate errors', async () => {
  reset({ themes: [...BUILTINS] });
  await themeUi.initThemeUi();
  nextImport = 'Ocean Breeze';
  dom.get('btnThemeImport').click();
  await waitFor(() => /Theme "Ocean Breeze" imported with 0 snippets\./.test(dom.get('themeManageStatus').textContent));
  assert.match(core.toastsEl.textContent, /Theme "Ocean Breeze" imported with 0 snippets\./);
  assert.equal(calls.import, 1);
  assert.ok(card('user-ocean-breeze'), 'the refreshed list shows the imported theme');
  assert.equal(calls.list, 2, 'the list reloads after importing');

  core.toastsEl.replaceChildren();
  nextImport = null;
  dom.get('btnThemeImport').click();
  await waitFor(() => calls.import === 2);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(core.toastsEl.textContent, '', 'cancelling the picker shows no toast');
  assert.equal(dom.get('themeManageStatus').textContent, 'Theme "Ocean Breeze" imported with 0 snippets.');

  const before = [...listResult];
  nextImportError = new Error(
    "Error invoking remote method 'themes:import': ThemeManagementError: This theme is a duplicate: a theme named \"Ocean Breeze\". Nothing was imported and the existing theme was not overwritten.",
  );
  dom.get('btnThemeImport').click();
  await waitFor(() => /Could not import theme: This theme is a duplicate: a theme named "Ocean Breeze"\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Could not import theme:.*was not overwritten/);
  assert.deepEqual(listResult.map((theme) => theme.id), before.map((theme) => theme.id));
  assert.equal(calls.list, 2, 'a failed import does not refresh the list');
});

test('exporting works for built-ins and custom cards, and cancel and errors are clear', async () => {
  reset();
  nextExport = { path: 'C:\\exports\\Dark.sbtheme', id: 'dark', name: 'Dark' };
  await themeUi.initThemeUi();
  dom.get('btnThemeExport').click();
  await waitFor(() => /Theme "Dark" exported to C:\\exports\\Dark\.sbtheme\./.test(dom.get('themeManageStatus').textContent));
  assert.deepEqual(calls.export, ['dark']);
  assert.match(core.toastsEl.textContent, /Theme "Dark" exported/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  core.toastsEl.replaceChildren();
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  dom.get('btnThemeExport').click();
  await waitFor(() => /Theme "Sunset" exported to C:\\exports\\Sunset\.sbtheme\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.export, ['dark', 'user-sunset']);

  core.toastsEl.replaceChildren();
  nextExport = null;
  dom.get('btnThemeExport').click();
  await waitFor(() => calls.export.length === 3);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(core.toastsEl.textContent, '', 'cancelling the save dialog shows no toast');

  nextExportError = new Error(
    "Error invoking remote method 'themes:export': Error: The theme file could not be saved. Choose another location.",
  );
  dom.get('btnThemeExport').click();
  await waitFor(() => /Could not export theme: The theme file could not be saved\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Could not export theme:.*another location/);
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
  assert.match(dom.get('themeDeleteText').textContent, /cannot be undone/);
  assert.equal(dom.get('themeDeleteWarning').hidden, false, 'the selected card is the active theme');
  assert.equal(calls.delete.length, 0);

  dom.get('btnThemeDeleteCancel').click();
  assert.equal(dialog.open, false);
  assert.equal(calls.delete.length, 0);
  assert.ok(card('user-sunset'));

  dom.get('btnThemeDelete').click();
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset" deleted\. Switched back to Dark\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.delete, ['user-sunset']);
  assert.equal(dialog.open, false);
  assert.equal(card('user-sunset'), null);
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(dom.get('themeManageStatus').textContent, 'Theme "Sunset" deleted. Switched back to Dark.');
});

test('deleting the active theme warns, confirms and falls back to Dark', async () => {
  reset({ active: 'user-sunset', selected: 'user-sunset' });
  await themeUi.initThemeUi();
  dom.get('btnThemeDelete').click();
  assert.equal(dom.get('themeDeleteDialog').open, true);
  assert.equal(dom.get('themeDeleteWarning').hidden, false);
  assert.match(dom.get('themeDeleteWarning').textContent, /currently active.*switches back to Dark/);

  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset" deleted\. Switched back to Dark\./.test(core.toastsEl.textContent));
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
  assert.equal(card('user-sunset'), null);
  assert.equal(card('dark').classList.contains('active'), true);
  assert.equal(dom.get('themeManageStatus').textContent, 'Theme "Sunset" deleted. Switched back to Dark.');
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
  await waitFor(() => /Theme "Sunset custom" deleted\. Switched back to Dark\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.delete, ['user-sunset-custom']);
  assert.equal(card('user-sunset-custom'), null);
  assert.ok(card('user-sunset'), 'the source theme stays in the list');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
});

test('a failed delete shows an English error and leaves the card in place', async () => {
  reset();
  await themeUi.initThemeUi();
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  nextDeleteError = new Error("Error invoking remote method 'themes:delete': ThemeManagementError: The theme could not be deleted.");
  dom.get('btnThemeDelete').click();
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Could not delete theme: The theme could not be deleted\./.test(core.toastsEl.textContent));
  assert.match(dom.get('themeManageStatus').textContent, /Could not delete theme/);
  assert.ok(card('user-sunset'));
  assert.equal(core.state.lib.settings.themeId, 'user-sunset');
  assert.equal(dom.get('themeDeleteDialog').open, false);
  assert.equal(dom.get('btnThemeDelete').disabled, false, 'the button is usable again after an error');
});

test('export follows the selected theme card', async () => {
  reset({ active: 'user-sunset', selected: 'user-sunset' });
  nextExport = { path: 'C:\\exports\\Sunset.sbtheme', id: 'user-sunset', name: 'Sunset' };
  await themeUi.initThemeUi();
  assert.match(dom.get('btnThemeExport').title, /Export "Sunset"/);
  assert.equal(dom.get('btnThemeExport').disabled, false);
  assert.equal(dom.get('btnThemeDelete').disabled, false, 'Sunset is a custom theme');

  dom.get('btnThemeExport').click();
  await waitFor(() => /Theme "Sunset" exported to C:\\exports\\Sunset\.sbtheme\./.test(core.toastsEl.textContent));
  assert.deepEqual(calls.export, ['user-sunset']);
  assert.equal(core.state.lib.settings.themeId, 'user-sunset', 'exporting keeps the selected theme active');
  assert.equal(dom.document.documentElement.dataset.theme, 'user-sunset');
  assert.equal(card('user-sunset').classList.contains('active'), true);
});

test('selecting a custom source and deleting it falls back to Dark while its copy stays', async () => {
  const copy = {
    id: 'user-sunset-custom',
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    base: 'dark',
    source: 'user',
    swatches: { '--bg': '#101418', '--surface': '#1b222a', '--accent': '#00a86b', '--ok': '#4fd1a5', '--text': '#eef2f7' },
  };
  reset({ themes: [...BUILTINS, CUSTOMS[0], copy], active: 'user-sunset-custom', selected: 'user-sunset-custom' });
  await themeUi.initThemeUi();
  assert.equal(dom.get('btnThemeDelete').disabled, false);
  assert.match(dom.get('btnThemeDelete').title, /Delete "Sunset custom"/);

  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset', 'source selected');
  assert.match(dom.get('btnThemeDelete').title, /Delete "Sunset"/);
  dom.get('btnThemeDelete').click();
  assert.match(dom.get('themeDeleteText').textContent, /"Sunset"/);
  assert.equal(dom.get('themeDeleteWarning').hidden, false, 'the source is now the active theme');
  assert.equal(dom.get('themeDeleteCssWarning').hidden, true, 'no CSS warning without snippets');
  dom.get('btnThemeDeleteConfirm').click();
  await waitFor(() => /Theme "Sunset" deleted\. Switched back to Dark\./.test(dom.get('themeManageStatus').textContent));
  assert.deepEqual(calls.delete, ['user-sunset']);
  assert.equal(card('user-sunset'), null);
  assert.ok(card('user-sunset-custom'), 'the accent copy stays in the list');
  assert.equal(core.state.lib.settings.themeId, 'dark');
  assert.equal(dom.document.documentElement.dataset.theme, 'dark');
});

test('a clashing import asks Replace existing theme or Add as a copy and confirms name and snippet count', async () => {
  reset();
  await themeUi.initThemeUi();
  const conflict = {
    importedName: 'Sunset',
    importedId: 'user-sunset',
    existingId: 'user-sunset',
    existingName: 'Sunset',
    idConflict: true,
    nameConflict: true,
    suggestedName: 'Sunset (2)',
    snippetCount: 2,
  };
  const dialog = dom.get('themeImportConflictDialog');

  nextImportConflict = { ...conflict };
  dom.get('btnThemeImport').click();
  await waitFor(() => dialog.open, 'conflict dialog opens');
  assert.match(dom.get('themeImportConflictText').textContent, /Sunset/);
  assert.match(dom.get('themeImportConflictText').textContent, /2 snippets/);
  assert.match(dom.get('themeImportConflictText').textContent, /Sunset \(2\)/);
  assert.match(dom.get('themeImportConflictWarning').textContent, /Replace existing theme.*Add as a copy/);
  assert.ok(dom.get('btnThemeImportReplace'), 'Replace existing theme button exists');
  assert.ok(dom.get('btnThemeImportCopy'), 'Add as a copy button exists');
  assert.equal(calls.import, 1);
  assert.deepEqual(importResolutions, [undefined]);

  dom.get('btnThemeImportCancel').click();
  assert.equal(dialog.open, false);
  assert.equal(calls.import, 1, 'cancel finishes no import');
  assert.equal(calls.cancelImport, 1, 'cancel clears the pending import in main');
  assert.ok(card('user-sunset'), 'the existing Sunset card stays');
  assert.equal(card('user-sunset-2'), null);

  nextImportConflict = { ...conflict };
  dom.get('btnThemeImport').click();
  await waitFor(() => dialog.open, 'conflict dialog opens again');
  dom.get('btnThemeImportCopy').click();
  await waitFor(
    () => /Theme "Sunset \(2\)" imported with 2 snippets\./.test(dom.get('themeManageStatus').textContent),
    'copy confirmation names the free copy and snippet count',
  );
  assert.equal(dialog.open, false);
  assert.deepEqual(importResolutions, [undefined, undefined, 'copy']);
  assert.match(core.toastsEl.textContent, /Theme "Sunset \(2\)" imported with 2 snippets\./);
  assert.ok(card('user-sunset-2'), 'the copied theme appears in the list');

  nextImportConflict = { ...conflict };
  core.toastsEl.replaceChildren();
  dom.get('btnThemeImport').click();
  await waitFor(() => dialog.open, 'conflict dialog opens for replace');
  dom.get('btnThemeImportReplace').click();
  await waitFor(
    () => /Theme "Sunset" replaced with 2 snippets\./.test(dom.get('themeManageStatus').textContent),
    'replace confirmation names the theme and snippet count',
  );
  assert.equal(dialog.open, false);
  assert.deepEqual(importResolutions, [undefined, undefined, 'copy', undefined, 'replace']);
  assert.match(core.toastsEl.textContent, /Theme "Sunset" replaced with 2 snippets\./);
});

test('replacing the active theme applies its new colours and reloads custom CSS', async () => {
  reset({ active: 'user-sunset' });
  await themeUi.initThemeUi();
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #d97757/);
  const getsBefore = calls.getActive;
  nextImportConflict = {
    importedName: 'Sunset Active',
    importedId: 'user-sunset',
    existingId: 'user-sunset',
    existingName: 'Sunset',
    idConflict: true,
    nameConflict: false,
    suggestedName: 'Sunset Active (2)',
    snippetCount: 2,
  };
  dom.get('btnThemeImport').click();
  const dialog = dom.get('themeImportConflictDialog');
  await waitFor(() => dialog.open, 'conflict dialog opens for the active theme');
  dom.get('btnThemeImportReplace').click();
  await waitFor(
    () => /Theme "Sunset Active" replaced with 2 snippets\./.test(dom.get('themeManageStatus').textContent),
    'active replace finishes',
  );
  assert.equal(calls.getActive, getsBefore + 1, 'the active payload is fetched again after a replace');
  assert.match(dom.get('sidetone-theme-tokens').textContent, /--accent: #00a86b/);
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
  assert.equal(dom.get('btnThemeImport').disabled, true);
  assert.equal(dom.get('btnThemeExport').disabled, true, 'Export waits while importing');
  assert.equal(dom.get('btnThemeDelete').disabled, true, 'Delete waits while importing');
  card('user-sunset').click();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.deepEqual(calls.set, [], 'a card click is ignored while importing');
  assert.equal(core.state.lib.settings.themeId, 'dark');

  release();
  await waitFor(() => /Theme "Ocean Breeze" imported with 0 snippets\./.test(dom.get('themeManageStatus').textContent));
  card('user-sunset').click();
  await waitFor(() => core.state.lib.settings.themeId === 'user-sunset');
  assert.deepEqual(calls.set, ['user-sunset']);
});
