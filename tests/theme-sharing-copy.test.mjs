// English theme copy in the backup list, backup restore confirmation and
// profile preview, including zero, one and many custom themes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const dom = installAppDom();
const core = await import('../dist/renderer/renderer-core.js');
const sharing = await import('../dist/renderer/renderer-sharing.js');

test('backup and profile theme labels cover old, empty, one and many themes', () => {
  assert.equal(sharing.backupThemeCountLabel({ themesIncluded: false, themeCount: 0 }), '');
  assert.equal(sharing.backupThemeCountLabel({ themesIncluded: true, themeCount: 0 }), ' · no custom themes');
  assert.equal(sharing.backupThemeCountLabel({ themesIncluded: true, themeCount: 1 }), ' · 1 custom theme');
  assert.equal(sharing.backupThemeCountLabel({ themesIncluded: true, themeCount: 2 }), ' · 2 custom themes');

  assert.equal(
    sharing.backupThemeRestoreNote({ themesIncluded: false, themeCount: 0 }),
    ' This backup contains no custom themes; your current custom themes stay in place.',
  );
  assert.equal(
    sharing.backupThemeRestoreNote({ themesIncluded: true, themeCount: 0 }),
    ' Restoring removes your current custom themes; this backup contains none.',
  );
  assert.equal(
    sharing.backupThemeRestoreNote({ themesIncluded: true, themeCount: 1 }),
    ' Restoring replaces your current custom themes with the 1 custom theme from this backup.',
  );
  assert.equal(
    sharing.backupThemeRestoreNote({ themesIncluded: true, themeCount: 2 }),
    ' Restoring replaces your current custom themes with the 2 custom themes from this backup.',
  );

  assert.equal(sharing.profileThemeRestoreWarning({ themesIncluded: false, themeCount: 0 }), '');
  assert.equal(
    sharing.profileThemeRestoreWarning({ themesIncluded: true, themeCount: 0 }),
    'Restoring removes your current custom themes; this profile contains none.',
  );
  assert.equal(
    sharing.profileThemeRestoreWarning({ themesIncluded: true, themeCount: 1 }),
    'Restoring replaces your current custom themes with the 1 custom theme from this profile.',
  );
  assert.equal(
    sharing.profileThemeRestoreWarning({ themesIncluded: true, themeCount: 3 }),
    'Restoring replaces your current custom themes with the 3 custom themes from this profile.',
  );
});

test('backup list, restore confirmation and profile preview show correct English theme copy', () => {
  const now = new Date('2026-12-24T12:00:00.000Z').toISOString();
  const baseBackup = {
    path: 'x',
    name: 'auto-test.sbprofile',
    kind: 'auto',
    createdAt: now,
    soundCount: 2,
    audioCount: 2,
    collections: ['Test'],
    bytes: 2048,
    missingAudio: [],
  };

  core.state.backups = [{ ...baseBackup, themesIncluded: true, themeCount: 2 }];
  sharing.renderBackupList();
  assert.match(dom.get('backupList').textContent, /2 sounds.*2 custom themes/);

  core.state.backups = [{ ...baseBackup, themesIncluded: true, themeCount: 0 }];
  sharing.renderBackupList();
  assert.match(dom.get('backupList').textContent, /no custom themes/);
  assert.doesNotMatch(dom.get('backupList').textContent, /0 custom themes/);

  core.state.backups = [{ ...baseBackup, themesIncluded: false, themeCount: 0 }];
  sharing.renderBackupList();
  assert.doesNotMatch(dom.get('backupList').textContent, /custom theme/);

  sharing.confirmBackupRestore({ ...baseBackup, themesIncluded: true, themeCount: 2 });
  let dialog = dom.body.querySelector('dialog.confirmDialog');
  assert.ok(dialog);
  assert.match(
    dialog.textContent,
    /Restoring replaces your current custom themes with the 2 custom themes from this backup\./,
  );
  dialog.remove();

  sharing.confirmBackupRestore({ ...baseBackup, themesIncluded: true, themeCount: 0 });
  dialog = dom.body.querySelector('dialog.confirmDialog');
  assert.ok(dialog);
  assert.match(
    dialog.textContent,
    /Restoring removes your current custom themes; this backup contains none\./,
  );
  assert.doesNotMatch(dialog.textContent, /0 custom themes/);
  dialog.remove();

  const profile = {
    name: 'theme-profile.sbprofile',
    exportedAt: now,
    bytes: 2048,
    soundCount: 2,
    audioCount: 2,
    collections: ['Test'],
    favoriteCount: 0,
    hotkeyCount: 0,
    missingAudio: [],
    hotkeyConflicts: [],
    themesIncluded: true,
    themeCount: 0,
    skippedThemes: [],
    settings: core.state.lib.settings,
    currentSounds: 0,
    currentCollections: 0,
  };
  core.state.profile = profile;
  sharing.renderProfilePanel();
  assert.match(
    dom.get('profileWarnings').textContent,
    /Restoring removes your current custom themes; this profile contains none\./,
  );
  assert.doesNotMatch(dom.get('profileWarnings').textContent, /0 custom themes/);

  core.state.profile = { ...profile, skippedThemes: ['Broken'] };
  sharing.renderProfilePanel();
  assert.match(
    dom.get('profileWarnings').textContent,
    /1 custom theme could not be read and will be skipped\./,
  );

  core.state.profile = { ...profile, skippedThemes: ['Broken', 'Old theme'] };
  sharing.renderProfilePanel();
  assert.match(
    dom.get('profileWarnings').textContent,
    /2 custom themes could not be read and will be skipped\./,
  );
});

test('backup and profile snippet copy covers old, empty, one and many snippets', () => {
  assert.equal(sharing.backupSnippetCountLabel({ snippetsIncluded: false, snippetCount: 0 }), '');
  assert.equal(sharing.backupSnippetCountLabel({ snippetsIncluded: true, snippetCount: 0 }), ' · no custom CSS snippets');
  assert.equal(sharing.backupSnippetCountLabel({ snippetsIncluded: true, snippetCount: 1 }), ' · 1 custom CSS snippet');
  assert.equal(sharing.backupSnippetCountLabel({ snippetsIncluded: true, snippetCount: 2 }), ' · 2 custom CSS snippets');
  assert.equal(
    sharing.backupSnippetRestoreNote({ snippetsIncluded: false, snippetCount: 0 }),
    ' This backup contains no custom CSS snippets; your current custom CSS snippets stay in place.',
  );
  assert.equal(
    sharing.backupSnippetRestoreNote({ snippetsIncluded: true, snippetCount: 0 }),
    ' Restoring removes your current custom CSS snippets; this backup contains none.',
  );
  assert.equal(
    sharing.backupSnippetRestoreNote({ snippetsIncluded: true, snippetCount: 1 }),
    ' Restoring replaces your current custom CSS snippets with the 1 custom CSS snippet from this backup, keeping each on/off state.',
  );
  assert.equal(sharing.profileSnippetRestoreWarning({ snippetsIncluded: false, snippetCount: 0 }), '');
  assert.equal(
    sharing.profileSnippetRestoreWarning({ snippetsIncluded: true, snippetCount: 0 }),
    'Restoring removes your current custom CSS snippets; this profile contains none.',
  );
  assert.equal(
    sharing.profileSnippetRestoreWarning({ snippetsIncluded: true, snippetCount: 3 }),
    'Restoring replaces your current custom CSS snippets with the 3 custom CSS snippets from this profile, keeping each on/off state.',
  );
});
