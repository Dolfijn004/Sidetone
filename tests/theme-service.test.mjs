// Theme service: lifecycle, loading from userData/themes, queued actions,
// atomic storage, backup fallback, limits and user ids.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const serviceModule = require('../dist/electron/theme-service.js');
const format = require('../dist/src/shared/theme-format.js');
const themes = require('../dist/src/shared/themes.js');
const { createThemeService, createActionQueue, ThemeServiceError } = serviceModule;

const CORE = {
  '--bg': '#101418',
  '--sidebar': '#151a20',
  '--surface': '#1b222a',
  '--surface-2': '#242c36',
  '--surface-3': '#303a47',
  '--text': '#eef2f7',
  '--muted': '#9aa7b8',
  '--line': '#3a4655',
  '--accent': '#d97757',
  '--accent-soft': '#35201a',
  '--accent-text': '#ffb199',
  '--danger': '#ff6b81',
  '--danger-soft': '#331820',
  '--ok': '#4fd1a5',
  '--ok-soft': '#122b24',
  '--warn': '#ffc453',
};

function themeDoc(overrides = {}) {
  const { tokens, ...rest } = overrides;
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    ...rest,
    tokens: { ...CORE, ...(tokens ?? {}) },
  };
}

function paddedThemeText(doc, bytes) {
  const base = JSON.stringify(doc);
  return base + ' '.repeat(Math.max(0, bytes - Buffer.byteLength(base, 'utf8')));
}

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-test-'));
}

async function writeThemeSource(file, doc, bytes) {
  await fsp.writeFile(file, bytes === undefined ? JSON.stringify(doc) : paddedThemeText(doc, bytes), 'utf8');
}

async function withService(root, options = {}) {
  const logs = [];
  const service = createThemeService({
    userData: path.join(root, 'userData'),
    log: (line) => logs.push(line),
    ...options,
  });
  await service.start();
  return { service, logs };
}

test('the service starts, lists built-in themes with fixed ids and stops cleanly', async () => {
  const root = tempRoot();
  try {
    const logs = [];
    const service = createThemeService({ userData: path.join(root, 'userData'), log: (line) => logs.push(line) });
    const before = service.listThemes();
    const builtinIds = themes.THEMES.map((theme) => theme.id);
    assert.deepEqual(before.map((theme) => theme.id), builtinIds);
    assert.deepEqual(before.map((theme) => theme.source), builtinIds.map(() => 'built-in'));
    assert.equal(service.getTheme('dark').tokens['--bg'], '#0b0d12');
    assert.equal(service.getTheme('light').tokens['--bg'], '#f3f5fa');
    assert.equal(service.getTheme('missing'), null);
    assert.equal(fs.existsSync(path.join(root, 'userData', 'themes')), false);

    await service.start();
    assert.equal(fs.existsSync(path.join(root, 'userData', 'themes')), true, 'start creates the themes folder');
    assert.equal(logs.filter((line) => line.includes('service ready')).length, 1);
    await service.start();
    assert.equal(logs.filter((line) => line.includes('service ready')).length, 1, 'start is idempotent');

    await service.stop();
    await assert.rejects(
      service.saveTheme('user-test', themeDoc()),
      (err) => err instanceof ThemeServiceError && err.code === 'SERVICE_STOPPED',
    );
    await assert.rejects(
      service.importTheme(path.join(root, 'missing.sbtheme')),
      (err) => err instanceof ThemeServiceError && err.code === 'SERVICE_STOPPED',
    );
    await assert.rejects(
      service.deleteTheme('user-test'),
      (err) => err instanceof ThemeServiceError && err.code === 'SERVICE_STOPPED',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a stopped theme service starts again and saves themes after a failed update restart', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const service = createThemeService({ userData });
    await service.start();
    await service.saveTheme('user-keep', themeDoc({ name: 'Keep' }));
    await service.stop();
    await assert.rejects(
      service.saveTheme('user-keep', themeDoc({ name: 'Later' })),
      (err) => err instanceof ThemeServiceError && err.code === 'SERVICE_STOPPED',
    );
    await service.start();
    const saved = await service.saveTheme('user-keep', themeDoc({ name: 'Later' }));
    assert.equal(saved.name, 'Later');
    assert.equal(service.getTheme('user-keep').name, 'Later');
    await service.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('import validates, stores canonical JSON and gives each custom theme a user-... id', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const { service } = await withService(root);
    const sourceDir = path.join(root, 'sources');
    await fsp.mkdir(sourceDir, { recursive: true });
    const firstSource = path.join(sourceDir, 'sunset.sbtheme');
    await writeThemeSource(
      firstSource,
      themeDoc({
        name: 'Sunset Glow',
        base: 'light',
        tokens: {
          '--accent-text': '#AABBCC',
          '--deck-panel': 'rgba(10, 20, 30, .5)',
        },
      }),
    );
    const first = await service.importTheme(firstSource);
    assert.equal(first.id, 'user-sunset-glow');
    assert.equal(first.source, 'user');
    assert.equal(first.formatVersion, 1);
    assert.equal(first.name, 'Sunset Glow');
    assert.equal(first.base, 'light');
    assert.equal(first.tokens['--deck-board'], '#ffffff', 'resolved tokens inherit Light deck defaults');
    assert.equal(first.tokens['--font-ui'], themes.FONT_TOKENS['--font-ui']);
    assert.equal(first.tokens['--accent-text'], '#aabbcc');
    assert.equal(first.overrides['--deck-panel'], 'rgba(10, 20, 30, 0.5)');

    const storedFile = path.join(themesDir, 'user-sunset-glow.sbtheme');
    const stored = JSON.parse(await fsp.readFile(storedFile, 'utf8'));
    assert.equal(stored.format, 'sidetone-theme');
    assert.equal(stored.version, 1);
    assert.equal(stored.name, 'Sunset Glow');
    assert.equal(stored.base, 'light');
    assert.equal(stored.id, undefined, 'the id lives in the filename, not in the portable document');
    assert.deepEqual(stored.tokens, {
      ...CORE,
      '--accent-text': '#aabbcc',
      '--deck-panel': 'rgba(10, 20, 30, 0.5)',
    });
    assert.equal(fs.readdirSync(themesDir).some((name) => name.endsWith('.tmp')), false);
    assert.equal(service.getTheme('user-sunset-glow').name, 'Sunset Glow');
    assert.equal(service.listThemes().filter((theme) => theme.source === 'user').length, 1);

    const duplicate = await service.importTheme(firstSource);
    assert.equal(duplicate.id, 'user-sunset-glow-2', 'a duplicate name gets a unique id');
    const unicodeSource = path.join(sourceDir, 'other.sbtheme');
    await writeThemeSource(unicodeSource, themeDoc({ name: 'Café Noir!!' }));
    const unicode = await service.importTheme(unicodeSource);
    assert.equal(unicode.id, 'user-cafe-noir');

    const saved = await service.saveTheme('user-manual', themeDoc({ name: 'Manual', description: 'Made in the app.' }));
    assert.equal(saved.id, 'user-manual');
    assert.equal(fs.existsSync(path.join(themesDir, 'user-manual.sbtheme')), true);
    assert.equal(await service.deleteTheme('user-manual'), true);
    assert.equal(await service.deleteTheme('user-manual'), false, 'deleting again reports nothing removed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('invalid imports leave clear errors and write nothing', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const { service } = await withService(root);
    const sources = path.join(root, 'sources');
    await fsp.mkdir(sources, { recursive: true });

    const invalid = path.join(sources, 'bad.sbtheme');
    await fsp.writeFile(invalid, JSON.stringify(themeDoc({ tokens: { ...CORE, '--bg': 'red' } })), 'utf8');
    await assert.rejects(service.importTheme(invalid), /invalid colour/i);
    assert.deepEqual(fs.readdirSync(themesDir), [], 'a rejected import writes no file');

    const jsonBroken = path.join(sources, 'broken.sbtheme');
    await fsp.writeFile(jsonBroken, '{ nope', 'utf8');
    await assert.rejects(service.importTheme(jsonBroken), /not valid JSON/i);

    const wrongExtension = path.join(sources, 'theme.json');
    await writeThemeSource(wrongExtension, themeDoc());
    await assert.rejects(service.importTheme(wrongExtension), /\.sbtheme extension/i);

    const folder = path.join(sources, 'folder');
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, 'theme.json'), JSON.stringify(themeDoc({ version: 3 })), 'utf8');
    await assert.rejects(service.importTheme(folder), /version 3 is not supported/i);
    const emptyFolder = path.join(sources, 'empty-folder');
    await fsp.mkdir(emptyFolder, { recursive: true });
    await assert.rejects(service.importTheme(emptyFolder), /theme folder with theme\.json/i);

    const tooBig = path.join(sources, 'big.sbtheme');
    await fsp.writeFile(tooBig, paddedThemeText(themeDoc(), 64 * 1024 + 1), 'utf8');
    await assert.rejects(service.importTheme(tooBig), /too large.*64 KB/i);
    assert.deepEqual(fs.readdirSync(themesDir), [], 'over-limit imports write no file');

    const exactLimit = path.join(sources, 'exact.sbtheme');
    await writeThemeSource(exactLimit, themeDoc({ name: 'Exact limit' }), 64 * 1024);
    const exact = await service.importTheme(exactLimit);
    assert.equal(exact.name, 'Exact limit', 'exactly 64 KB is accepted');
    assert.ok(
      fs.statSync(path.join(themesDir, 'user-exact-limit.sbtheme')).size < 64 * 1024,
      'the stored copy is canonical JSON without the input padding',
    );

    await assert.rejects(service.importTheme(path.join(sources, 'missing.sbtheme')), /could not read/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('saving replaces atomically, keeps a backup, rejects invalid updates and protects built-in ids', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const { service } = await withService(root);
    const first = await service.saveTheme('user-safe', themeDoc({ name: 'Safe one', description: 'Original.' }));
    const primary = path.join(themesDir, 'user-safe.sbtheme');
    const backup = `${primary}.bak`;
    assert.equal(first.name, 'Safe one');
    assert.equal(fs.existsSync(backup), false, 'a new theme has no backup yet');

    const originalFile = await fsp.readFile(primary, 'utf8');
    await assert.rejects(
      service.saveTheme('user-safe', themeDoc({ name: 'Bad', tokens: { '--bg': 'url(https://example.com)' } })),
      /invalid colour/i,
    );
    assert.equal(await fsp.readFile(primary, 'utf8'), originalFile, 'a rejected update leaves the theme untouched');
    assert.equal(fs.existsSync(backup), false);
    assert.equal(fs.readdirSync(themesDir).some((name) => name.endsWith('.tmp')), false);

    const updated = await service.saveTheme(
      'user-safe',
      themeDoc({
        name: 'Safe two',
        description: 'Updated.',
        base: 'light',
        tokens: { '--deck-panel': '#101820' },
      }),
    );
    assert.equal(updated.name, 'Safe two');
    assert.equal(updated.base, 'light');
    assert.equal(JSON.parse(await fsp.readFile(primary, 'utf8')).name, 'Safe two');
    assert.equal(JSON.parse(await fsp.readFile(backup, 'utf8')).name, 'Safe one', 'the backup keeps the last valid version');
    assert.equal(JSON.parse(await fsp.readFile(backup, 'utf8')).description, 'Original.');
    assert.equal(fs.readdirSync(themesDir).some((name) => name.endsWith('.tmp')), false);

    for (const badId of themes.THEMES.map((theme) => theme.id)) {
      await assert.rejects(
        service.saveTheme(badId, themeDoc()),
        (err) => err instanceof ThemeServiceError && err.code === 'INVALID_THEME_ID',
      );
      await assert.rejects(service.deleteTheme(badId), /reserved/i);
    }
    for (const badId of ['custom', 'user-Bad', 'user-a--b', '', null, 'user-' + 'x'.repeat(60)]) {
      await assert.rejects(
        service.saveTheme(badId, themeDoc()),
        (err) => err instanceof ThemeServiceError && err.code === 'INVALID_THEME_ID',
        `bad id ${JSON.stringify(badId)} is rejected`,
      );
    }

    assert.equal(await service.deleteTheme('user-safe'), true);
    assert.equal(fs.existsSync(primary), false);
    assert.equal(fs.existsSync(backup), false);
    assert.equal(fs.existsSync(path.join(themesDir, 'user-safe')), false);
    assert.equal(service.getTheme('user-safe'), null);
    assert.equal(await service.deleteTheme('user-safe'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a backup counts toward the total limit and a failed backup leaves the saved theme intact', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const doc = themeDoc({ name: 'Small', description: '' });
    const docBytes = Buffer.byteLength(format.serializeThemeDocument(doc), 'utf8');
    const logs = [];
    const service = createThemeService({
      userData,
      log: (line) => logs.push(line),
      maxTotalBytes: docBytes * 2 + 100,
    });
    await service.start();
    await service.saveTheme('user-one', doc);
    await service.saveTheme('user-one', doc);
    const primary = path.join(themesDir, 'user-one.sbtheme');
    const backup = `${primary}.bak`;
    assert.equal(fs.existsSync(backup), true);
    assert.equal(fs.statSync(primary).size, docBytes);
    assert.equal(fs.statSync(backup).size, docBytes);
    await assert.rejects(
      service.saveTheme('user-two', doc),
      (err) => err instanceof ThemeServiceError && err.code === 'TOTAL_TOO_LARGE',
      'the backup of user-one fills the remaining budget',
    );

    // A directory in place of the backup makes the backup write fail. The primary stays intact.
    await fsp.rm(backup);
    await fsp.mkdir(backup);
    const before = await fsp.readFile(primary, 'utf8');
    await assert.rejects(service.saveTheme('user-one', themeDoc({ name: 'Changed' })), /Could not store theme/);
    assert.equal(await fsp.readFile(primary, 'utf8'), before, 'the old primary is untouched');
    assert.equal(fs.readdirSync(themesDir).some((name) => name.endsWith('.tmp')), false);
    assert.equal(service.getTheme('user-one')?.name, 'Small', 'the loaded theme is unchanged');
    await fsp.rm(backup, { recursive: true });
    assert.equal(await service.deleteTheme('user-one'), true);
    await service.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loading recovers a broken theme from its backup and skips files with bad names', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const { service: first } = await withService(root);
    const saved = await first.saveTheme('user-safe', themeDoc({ name: 'Good old name' }));
    assert.equal(saved.name, 'Good old name');
    await first.saveTheme('user-safe', themeDoc({ name: 'Good new name' }));
    await first.stop();
    const primary = path.join(themesDir, 'user-safe.sbtheme');
    assert.equal(fs.existsSync(primary), true);
    await fsp.writeFile(primary, '{ broken json', 'utf8');
    assert.equal(fs.existsSync(`${primary}.bak`), true);
    await fsp.writeFile(path.join(themesDir, 'mine.sbtheme'), JSON.stringify(themeDoc({ name: 'Mine' })), 'utf8');
    await fsp.writeFile(path.join(themesDir, 'dark.sbtheme'), JSON.stringify(themeDoc({ name: 'Fake dark' })), 'utf8');
    await fsp.mkdir(path.join(themesDir, 'user-future'), { recursive: true });
    await fsp.writeFile(path.join(themesDir, 'user-future', 'theme.json'), JSON.stringify(themeDoc({ version: 2 })), 'utf8');
    await fsp.writeFile(path.join(themesDir, 'user-bad.sbtheme'), JSON.stringify(themeDoc({ tokens: { '--bg': 'nope' } })), 'utf8');

    const logs = [];
    const second = createThemeService({ userData, log: (line) => logs.push(line) });
    await second.start();
    const recovered = second.getTheme('user-safe');
    assert.equal(recovered.name, 'Good old name', 'the valid backup is loaded after a broken primary');
    assert.ok(logs.some((line) => line.includes('could not load user-safe.sbtheme')));
    assert.ok(logs.some((line) => line.includes('recovered theme "user-safe" from its backup')));
    assert.ok(logs.some((line) => line.includes('ignored "mine.sbtheme"')));
    assert.ok(logs.some((line) => line.includes('ignored "dark.sbtheme"')), 'built-in ids are reserved');
    assert.equal(second.getTheme('user-future')?.formatVersion, 2, 'a version 2 folder theme loads');
    assert.ok(logs.some((line) => line.includes('skipped theme "user-bad"')));
    assert.deepEqual(
      second.listThemes().filter((theme) => theme.source === 'user').map((theme) => theme.id),
      ['user-safe', 'user-future'],
    );
    assert.deepEqual(second.listThemes().slice(0, 2).map((theme) => theme.id), ['dark', 'light']);
    assert.equal(second.getTheme('dark').name, 'Dark', 'a file named dark.sbtheme cannot replace the built-in');

    assert.equal(await second.deleteTheme('user-safe'), true);
    await second.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the 200 theme limit applies on load and on new saves', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    await fsp.mkdir(themesDir, { recursive: true });
    const writes = [];
    for (let index = 0; index <= 200; index += 1) {
      const id = `user-bulk-${String(index).padStart(3, '0')}`;
      writes.push(
        fsp.writeFile(
          path.join(themesDir, `${id}.sbtheme`),
          format.serializeThemeDocument(themeDoc({ name: `Bulk ${index}` })),
        ),
      );
    }
    await Promise.all(writes);
    const { service, logs } = await withService(root);
    const custom = service.listThemes().filter((theme) => theme.source === 'user');
    assert.equal(custom.length, 200);
    assert.equal(service.getTheme('user-bulk-000')?.name, 'Bulk 0');
    assert.equal(service.getTheme('user-bulk-199')?.name, 'Bulk 199');
    assert.equal(service.getTheme('user-bulk-200'), null, 'the 201st file is ignored on load');
    assert.ok(logs.some((line) => line.includes('theme limit reached (200)')));
    await assert.rejects(
      service.saveTheme('user-one-more', themeDoc({ name: 'One more' })),
      (err) => err instanceof ThemeServiceError && err.code === 'TOO_MANY_THEMES' && /at most 200/.test(err.message),
    );
    assert.equal(service.listThemes().filter((theme) => theme.source === 'user').length, 200);
    await service.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the 5 MB total limit applies on load and on saves, and each file may reach 64 KB', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    await fsp.mkdir(themesDir, { recursive: true });
    const writes = [];
    for (let index = 0; index < 81; index += 1) {
      const id = `user-size-${String(index).padStart(3, '0')}`;
      writes.push(
        fsp.writeFile(
          path.join(themesDir, `${id}.sbtheme`),
          paddedThemeText(themeDoc({ name: `Size ${index}` }), 64 * 1024),
          'utf8',
        ),
      );
    }
    await Promise.all(writes);
    const { service, logs } = await withService(root);
    const custom = service.listThemes().filter((theme) => theme.source === 'user');
    assert.equal(custom.length, 80, '80 files of 64 KB fill the 5 MB budget exactly');
    assert.equal(service.getTheme('user-size-079')?.tokens['--bg'], '#101418');
    assert.equal(service.getTheme('user-size-080'), null, 'the file over 5 MB is ignored on load');
    assert.ok(logs.some((line) => line.includes('total theme size limit reached (5 MB)')));
    await assert.rejects(
      service.saveTheme('user-over-budget', themeDoc({ name: 'Over budget' })),
      (err) => err instanceof ThemeServiceError && err.code === 'TOTAL_TOO_LARGE' && /5 MB/.test(err.message),
    );
    await service.stop();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the action queue runs saves, imports and deletes in order, also after a failure', async () => {
  const queue = createActionQueue();
  const events = [];
  let release;
  const first = queue(async () => {
    events.push('first-start');
    await new Promise((resolve) => {
      release = resolve;
    });
    events.push('first-end');
    return 1;
  });
  const second = queue(() => {
    events.push('second');
    return 2;
  });
  const third = queue(() => {
    events.push('third');
    throw new Error('boom');
  });
  const fourth = queue(() => {
    events.push('fourth');
    return 4;
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(events, ['first-start'], 'later actions wait for the first');
  release();
  assert.equal(await first, 1);
  await assert.rejects(third, /boom/);
  assert.equal(await second, 2);
  assert.equal(await fourth, 4);
  assert.deepEqual(events, ['first-start', 'first-end', 'second', 'third', 'fourth']);

  const root = tempRoot();
  try {
    const { service } = await withService(root);
    const sourceDir = path.join(root, 'sources');
    await fsp.mkdir(sourceDir, { recursive: true });
    const one = path.join(sourceDir, 'one.sbtheme');
    const two = path.join(sourceDir, 'two.sbtheme');
    await writeThemeSource(one, themeDoc({ name: 'Twin' }));
    await writeThemeSource(two, themeDoc({ name: 'Twin' }));
    const [firstTwin, secondTwin] = await Promise.all([service.importTheme(one), service.importTheme(two)]);
    assert.deepEqual([firstTwin.id, secondTwin.id], ['user-twin', 'user-twin-2']);
    await Promise.all([
      service.saveTheme('user-twin', themeDoc({ name: 'Twin changed' })),
      service.deleteTheme('user-twin-2'),
    ]);
    assert.equal(service.getTheme('user-twin')?.name, 'Twin changed');
    assert.equal(service.getTheme('user-twin-2'), null);

    // stop() waits for work that was already queued before it.
    const savePromise = service.saveTheme('user-waited', themeDoc({ name: 'Waited' }));
    const stopPromise = service.stop();
    await stopPromise;
    assert.equal(fs.existsSync(path.join(root, 'userData', 'themes', 'user-waited.sbtheme')), true);
    assert.equal((await savePromise).name, 'Waited');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('snapshotThemes and replaceThemes swap all themes with rollback and enforce limits', async () => {
  const root = tempRoot();
  try {
    const userData = path.join(root, 'userData');
    const themesDir = path.join(userData, 'themes');
    const { service } = await withService(root);
    await service.saveTheme('user-sunset', themeDoc({ name: 'Sunset' }));
    await service.saveTheme('user-sunset', themeDoc({ name: 'Sunset updated' }));
    assert.equal(fs.existsSync(path.join(themesDir, 'user-sunset.sbtheme.bak')), true);

    const snapshot = await service.snapshotThemes();
    assert.deepEqual(snapshot.map((entry) => entry.id), ['user-sunset']);
    assert.equal(snapshot[0].document.name, 'Sunset updated');

    const next = [
      {
        id: 'user-ocean',
        document: themeDoc({ name: 'Ocean', base: 'light', tokens: { '--accent': '#0077cc' } }),
      },
      {
        id: 'user-ocean-custom',
        document: themeDoc({
          name: 'Ocean custom',
          base: 'light',
          tokens: { '--accent': '#00a86b' },
          accentFrom: { themeId: 'user-ocean', accent: '#0077cc' },
        }),
      },
    ];
    const replaced = await service.replaceThemes(next);
    assert.equal(replaced.count, 2);
    assert.equal(service.getTheme('user-sunset'), null);
    assert.equal(service.getTheme('user-ocean').name, 'Ocean');
    assert.equal(service.getTheme('user-ocean-custom').accentFrom.themeId, 'user-ocean');
    assert.equal(fs.existsSync(path.join(themesDir, 'user-ocean.sbtheme')), true);
    assert.equal(fs.existsSync(path.join(themesDir, 'user-sunset.sbtheme')), false);
    await replaced.swap.rollback();
    assert.equal(service.getTheme('user-ocean'), null, 'rollback restores the loaded list');
    assert.equal(service.getTheme('user-sunset').name, 'Sunset updated');
    assert.equal(fs.existsSync(path.join(themesDir, 'user-sunset.sbtheme')), true);
    assert.equal(fs.existsSync(path.join(themesDir, 'user-sunset.sbtheme.bak')), true);
    assert.equal(fs.existsSync(path.join(themesDir, 'user-ocean.sbtheme')), false);

    const again = await service.replaceThemes(next);
    await again.swap.commit();
    assert.equal(fs.readdirSync(userData).some((name) => name.startsWith('.themes-')), false, 'commit cleans old folders');
    assert.equal(service.getTheme('user-ocean').name, 'Ocean');
    assert.deepEqual((await service.snapshotThemes()).map((entry) => entry.id), [
      'user-ocean',
      'user-ocean-custom',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  for (const [options, entries, code] of [
    [{ maxThemes: 1 }, [themeDoc({ name: 'One' }), themeDoc({ name: 'Two' })], 'TOO_MANY_THEMES'],
    [{ maxTotalBytes: 900 }, [themeDoc({ name: 'One' }), themeDoc({ name: 'Two' })], 'TOTAL_TOO_LARGE'],
  ]) {
    const limitRoot = tempRoot();
    try {
      const { service } = await withService(limitRoot, options);
      await service.saveTheme('user-keep', themeDoc({ name: 'Keep' }));
      const before = fs.readFileSync(path.join(limitRoot, 'userData', 'themes', 'user-keep.sbtheme'), 'utf8');
      const result = await service
        .replaceThemes(entries.map((document, index) => ({ id: `user-new-${index}`, document })))
        .then(
          () => null,
          (err) => err,
        );
      assert.equal(result.code, code);
      assert.equal(service.getTheme('user-keep').name, 'Keep');
      assert.equal(fs.readFileSync(path.join(limitRoot, 'userData', 'themes', 'user-keep.sbtheme'), 'utf8'), before);
    } finally {
      fs.rmSync(limitRoot, { recursive: true, force: true });
    }
  }
});

test('replaceThemes rejects an oversized theme without touching the loaded themes', async () => {
  const root = tempRoot();
  try {
    const { service } = await withService(root, { maxFileBytes: 100 });
    const result = await service
      .replaceThemes([{ id: 'user-big', document: themeDoc({ name: 'Big' }) }])
      .then(
        () => null,
        (err) => err,
      );
    assert.equal(result.code, 'THEME_TOO_LARGE');
    assert.equal(result.details.themeName, 'Big');
    assert.deepEqual(service.listThemes().map((theme) => theme.id), themes.THEMES.map((theme) => theme.id));
    assert.equal(fs.existsSync(path.join(root, 'userData', 'themes', 'user-big.sbtheme')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
