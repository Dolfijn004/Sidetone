import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  AUTO_BACKUP_INTERVAL_MS,
  AUTO_BACKUP_KEEP,
  autoBackupName,
  autoBackupTime,
  planAutoBackup,
  stateFingerprint,
} = require('../dist/electron/auto-backup.js');
const { normalizeLibrary } = require('../dist/electron/library-state.js');

function library(overrides = {}) {
  return normalizeLibrary({
    sounds: [{ id: 'one', name: 'Horn', file: 'horn.wav' }],
    ...overrides,
  });
}

test('an automatic backup name round-trips its time and ignores other files', () => {
  const when = new Date('2026-12-18T10:15:30.123Z');
  const name = autoBackupName(when);
  assert.equal(name, 'auto-2026-12-18T10-15-30-123Z.sbprofile');
  assert.equal(autoBackupTime(name), when.getTime());
  assert.equal(autoBackupTime('auto-state.json'), null);
  assert.equal(autoBackupTime('restore-2026-12-18T10-15-30-123Z'), null);
  assert.equal(autoBackupTime('auto-manual.sbprofile'), null);
});

test('the fingerprint follows sounds, collections, settings and the deck', () => {
  const base = library();
  const clone = () => JSON.parse(JSON.stringify(base));
  assert.equal(stateFingerprint(base), stateFingerprint(clone()));
  const renamed = clone();
  renamed.sounds[0].name = 'Bell';
  assert.notEqual(stateFingerprint(base), stateFingerprint(renamed));
  const tagged = clone();
  tagged.scenes = ['Taunts'];
  assert.notEqual(stateFingerprint(base), stateFingerprint(tagged));
  const withTags = clone();
  withTags.sounds[0].tags = ['Live'];
  assert.notEqual(stateFingerprint(base), stateFingerprint(withTags), 'a tag change triggers a new backup');
  const renamedTag = clone();
  renamedTag.sounds[0].tags = ['Other'];
  assert.notEqual(stateFingerprint(withTags), stateFingerprint(renamedTag));
  const withLibraryTags = clone();
  withLibraryTags.tags = ['Standby'];
  assert.notEqual(
    stateFingerprint(base),
    stateFingerprint(withLibraryTags),
    'a change in the library tag list triggers a new backup, even with no sound using the tag',
  );
  const louder = clone();
  louder.settings.masterVolume = 0.5;
  assert.notEqual(stateFingerprint(base), stateFingerprint(louder));
  assert.notEqual(stateFingerprint(base, { pages: [{ name: 'MAIN' }] }), stateFingerprint(base, null));
});

test('an automatic backup skips an empty or unchanged library', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  assert.deepEqual(planAutoBackup({ now, soundCount: 0, fingerprint: 'a', names: [], state: null }), {
    create: false,
    reason: 'empty',
  });
  assert.deepEqual(
    planAutoBackup({
      now,
      soundCount: 1,
      fingerprint: 'a',
      names: [autoBackupName(new Date('2026-12-01T12:00:00.000Z'))],
      state: { fingerprint: 'a', file: '', at: '' },
    }),
    { create: false, reason: 'unchanged' },
  );
});

test('the first backup is made at once and later ones wait a day', () => {
  const start = new Date('2026-12-18T12:00:00.000Z');
  const first = planAutoBackup({ now: start, soundCount: 1, fingerprint: 'a', names: [], state: null });
  assert.equal(first.create, true);
  assert.equal(first.name, 'auto-2026-12-18T12-00-00-000Z.sbprofile');
  assert.deepEqual(first.remove, []);

  const names = [first.name];
  const state = { fingerprint: 'a', file: first.name, at: start.toISOString() };
  const hourLater = new Date(start.getTime() + 60 * 60 * 1000);
  assert.deepEqual(
    planAutoBackup({ now: hourLater, soundCount: 1, fingerprint: 'b', names, state }),
    { create: false, reason: 'recent' },
  );
  const dayLater = new Date(start.getTime() + AUTO_BACKUP_INTERVAL_MS);
  const second = planAutoBackup({ now: dayLater, soundCount: 1, fingerprint: 'b', names, state });
  assert.equal(second.create, true);
  assert.deepEqual(second.remove, []);
});

test('old automatic backups rotate out and unrelated files are never removed', () => {
  const names = [];
  for (let day = 1; day <= AUTO_BACKUP_KEEP + 1; day += 1) {
    names.push(autoBackupName(new Date(Date.UTC(2026, 11, day, 9, 0, 0))));
  }
  const plan = planAutoBackup({
    now: new Date(Date.UTC(2026, 11, 10, 9, 0, 0)),
    soundCount: 1,
    fingerprint: 'new',
    names: [...names, 'notes.txt', 'auto-state.json'],
    state: { fingerprint: 'old', file: names[names.length - 1], at: '' },
  });
  assert.equal(plan.create, true);
  assert.deepEqual(plan.remove, names.slice(0, 2), 'the oldest backups go once the newest is added');
  assert.equal(plan.remove.includes('notes.txt'), false);
  assert.equal(plan.remove.includes('auto-state.json'), false);
});

test('the fingerprint follows custom themes as well as the library', () => {
  const base = library();
  const theme = {
    id: 'user-sunset',
    document: {
      format: 'sidetone-theme',
      version: 1,
      name: 'Sunset',
      base: 'dark',
      tokens: { '--accent': '#d97757' },
    },
  };
  assert.equal(stateFingerprint(base, null, []), stateFingerprint(base, null, null));
  assert.equal(stateFingerprint(base, null, [theme]), stateFingerprint(base, null, [JSON.parse(JSON.stringify(theme))]));
  assert.notEqual(stateFingerprint(base, null, []), stateFingerprint(base, null, [theme]));
  const changed = JSON.parse(JSON.stringify(theme));
  changed.document.tokens['--accent'] = '#00a86b';
  assert.notEqual(stateFingerprint(base, null, [theme]), stateFingerprint(base, null, [changed]), 'an accent edit triggers a new backup');
});

test('the fingerprint follows custom CSS snippets and their on/off state', () => {
  const base = library();
  const snippet = {
    file: 'dark-amber.css',
    name: 'Dark Amber',
    themeId: 'dark',
    enabled: false,
    css: ':root { --accent: #e0a84f; }',
  };
  assert.equal(stateFingerprint(base, null, null, []), stateFingerprint(base, null, null, null));
  assert.notEqual(stateFingerprint(base, null, null, []), stateFingerprint(base, null, null, [snippet]));
  const on = JSON.parse(JSON.stringify(snippet));
  on.enabled = true;
  assert.notEqual(
    stateFingerprint(base, null, null, [snippet]),
    stateFingerprint(base, null, null, [on]),
    'turning a snippet on or off triggers a new backup',
  );
});
