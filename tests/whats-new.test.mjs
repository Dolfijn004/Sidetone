// What's new core: bundled release notes, the one-time after-update flag and
// the seen-version state file, with Electron's ipcMain mocked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const handlers = new Map();

function stubModule(name, exports) {
  const entry = require.resolve(name);
  require.cache[entry] = {
    id: entry,
    filename: entry,
    loaded: true,
    children: [],
    paths: [],
    exports,
  };
}

stubModule('electron', {
  ipcMain: {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
  },
});

const {
  WHATS_NEW_STATE_FILE,
  compareReleaseVersions,
  createWhatsNew,
  hasExistingAppData,
  normalizeVersion,
  readReleaseNotes,
  shouldShowAfterUpdate,
} = require('../dist/electron/whats-new.js');

const releaseDir = fileURLToPath(new URL('../release-notes', import.meta.url));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-whats-new-'));
}

function writeNote(dir, version, extra = '') {
  const notes = `Sidetone ${version}\n\nRelease notes for ${version}.\n${extra}`;
  fs.writeFileSync(path.join(dir, `v${version}.md`), notes, 'utf8');
  return notes;
}

function stateFile(userData) {
  return path.join(userData, WHATS_NEW_STATE_FILE);
}

test('the bundled release notes load newest first', () => {
  const releases = readReleaseNotes(releaseDir);
  assert.ok(releases.length >= 1, 'there is at least one bundled release note');
  assert.ok(releases.some((release) => release.version === '1.1.0'));
  const versions = releases.map((release) => release.version);
  assert.deepEqual(
    versions,
    [...versions].sort((left, right) => compareReleaseVersions(left, right)),
    'newest version comes first',
  );
  for (const release of releases) {
    assert.ok(release.notes.trim().length > 0, `v${release.version} has notes`);
  }
});

test('release note files are sorted by number and other files are skipped', () => {
  const dir = tempDir();
  try {
    writeNote(dir, '1.9.0');
    writeNote(dir, '1.10.0');
    writeNote(dir, '1.2.0');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a release version');
    fs.writeFileSync(path.join(dir, 'v2.0.0.md'), '   \n');
    fs.mkdirSync(path.join(dir, 'v3.0.0.md'));
    const releases = readReleaseNotes(dir);
    assert.deepEqual(
      releases.map((release) => release.version),
      ['1.10.0', '1.9.0', '1.2.0'],
    );
    assert.match(releases[0].notes, /Release notes for 1\.10\.0/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the after-update decision covers fresh installs, upgrades and restarts', () => {
  assert.equal(normalizeVersion('v1.2.0'), '1.2.0');
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: null, currentVersion: '1.2.0', hadExistingInstall: false }),
    false,
    'a fresh install does not open the notes by itself',
  );
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: null, currentVersion: '1.2.0', hadExistingInstall: true }),
    true,
    'an existing library from before this feature sees the notes once',
  );
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: '1.1.0', currentVersion: '1.2.0', hadExistingInstall: false }),
    true,
    'a stored older version means the app was updated',
  );
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: 'v1.1.0', currentVersion: 'v1.2.0', hadExistingInstall: true }),
    true,
  );
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: '1.2.0', currentVersion: '1.2.0', hadExistingInstall: true }),
    false,
    'a restart on the same version does not show the notes again',
  );
  assert.equal(
    shouldShowAfterUpdate({ lastSeenVersion: '1.3.0', currentVersion: '1.2.0', hadExistingInstall: true }),
    false,
    'a downgrade does not show the newer notes',
  );
});

test('existing app data is recognised without counting an empty folder', () => {
  const dir = tempDir();
  try {
    assert.equal(hasExistingAppData(dir), false);
    fs.writeFileSync(path.join(dir, 'library.json'), '{}');
    assert.equal(hasExistingAppData(dir), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const soundsOnly = tempDir();
  try {
    fs.mkdirSync(path.join(soundsOnly, 'sounds'));
    assert.equal(hasExistingAppData(soundsOnly), true);
  } finally {
    fs.rmSync(soundsOnly, { recursive: true, force: true });
  }
});

test('a fresh install records the version without opening the notes', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.2.0');
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: false,
    });
    const info = whatsNew.getInfo();
    assert.equal(info.currentVersion, '1.2.0');
    assert.equal(info.showAfterUpdate, false);
    assert.equal(info.releases.length, 1);
    assert.equal(
      JSON.parse(fs.readFileSync(stateFile(userData), 'utf8')).lastSeenVersion,
      '1.2.0',
    );
    assert.equal(whatsNew.getInfo().showAfterUpdate, false);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});

test('an existing install shows the new notes once and writes the state file', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.1.0');
    writeNote(notes, '1.2.0');
    fs.writeFileSync(path.join(userData, 'library.json'), '{"sounds":[]}');
    const logs = [];
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: true,
      log: (message) => logs.push(message),
    });
    const first = whatsNew.getInfo();
    assert.equal(first.showAfterUpdate, true, 'the first request opens the notes');
    assert.deepEqual(
      first.releases.map((release) => release.version),
      ['1.2.0', '1.1.0'],
    );
    assert.equal(
      JSON.parse(fs.readFileSync(stateFile(userData), 'utf8')).lastSeenVersion,
      '1.2.0',
    );
    assert.equal(whatsNew.getInfo().showAfterUpdate, false, 'the flag is consumed once');

    const restarted = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: true,
    });
    assert.equal(restarted.getInfo().showAfterUpdate, false, 'a restart does not show it again');
    assert.deepEqual(logs, []);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});

test('a stored older version shows the notes once after an update', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.1.0');
    writeNote(notes, '1.2.0');
    fs.writeFileSync(stateFile(userData), '{"lastSeenVersion":"1.1.0"}\n');
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: false,
    });
    assert.equal(whatsNew.getInfo().showAfterUpdate, true);
    assert.equal(whatsNew.getInfo().showAfterUpdate, false);
    assert.equal(
      JSON.parse(fs.readFileSync(stateFile(userData), 'utf8')).lastSeenVersion,
      '1.2.0',
    );
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});

test('a corrupt state file falls back to the existing-install check', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.2.0');
    fs.writeFileSync(stateFile(userData), '{not json');
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: true,
    });
    assert.equal(whatsNew.getInfo().showAfterUpdate, true);
    assert.equal(
      JSON.parse(fs.readFileSync(stateFile(userData), 'utf8')).lastSeenVersion,
      '1.2.0',
    );
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});

test('no notes for the current version means no automatic window', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.1.0');
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.3.0',
      hadExistingInstall: true,
    });
    const info = whatsNew.getInfo();
    assert.equal(info.showAfterUpdate, false);
    assert.equal(info.releases.length, 1);
    assert.equal(
      JSON.parse(fs.readFileSync(stateFile(userData), 'utf8')).lastSeenVersion,
      '1.3.0',
    );
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});

test('missing release-notes folder and unwritable state still give an empty answer', () => {
  const userData = tempDir();
  const logs = [];
  const whatsNew = createWhatsNew({
    userData,
    releasesDir: path.join(userData, 'missing-notes'),
    currentVersion: '1.2.0',
    hadExistingInstall: true,
    log: (message) => logs.push(message),
  });
  const info = whatsNew.getInfo();
  assert.equal(info.showAfterUpdate, false);
  assert.deepEqual(info.releases, []);
  assert.match(logs.join('\n'), /could not read release notes/);
  // Make the state target a directory so the write fails; the app must go on.
  fs.rmSync(stateFile(userData), { force: true });
  fs.mkdirSync(stateFile(userData), { recursive: true });
  const blocked = createWhatsNew({
    userData,
    releasesDir: releaseDir,
    currentVersion: '1.2.0',
    hadExistingInstall: true,
    log: (message) => logs.push(message),
  });
  assert.ok(blocked.getInfo().releases.length >= 1);
  assert.match(logs.join('\n'), /could not save seen version/);
  fs.rmSync(userData, { recursive: true, force: true });
});

test('the IPC handler returns the info and consumes the update flag', () => {
  const userData = tempDir();
  const notes = tempDir();
  try {
    writeNote(notes, '1.2.0');
    fs.writeFileSync(stateFile(userData), '{"lastSeenVersion":"1.1.0"}\n');
    const whatsNew = createWhatsNew({
      userData,
      releasesDir: notes,
      currentVersion: '1.2.0',
      hadExistingInstall: false,
    });
    whatsNew.registerIpc();
    const handler = handlers.get('whats-new:get');
    assert.equal(typeof handler, 'function');
    assert.equal(handler().showAfterUpdate, true);
    assert.equal(handler().showAfterUpdate, false);
  } finally {
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(notes, { recursive: true, force: true });
  }
});
