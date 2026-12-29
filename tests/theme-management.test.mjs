// Theme management layer: list, import, export and delete rules independent
// of the Settings UI. English user messages, duplicate rejection, limits,
// built-in protection and fallback to Dark when an active theme is removed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { createThemeService } = require('../dist/electron/theme-service.js');
const {
  createThemeManager,
  profileThemeLimitWarning,
  restoreProfileThemes,
  ThemeManagementError,
} = require('../dist/electron/theme-management.js');
const format = require('../dist/src/shared/theme-format.js');
const { THEMES } = require('../dist/src/shared/themes.js');
const BUILTIN_IDS = THEMES.map((theme) => theme.id);

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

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

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-manage-'));
  roots.push(root);
  return root;
}

async function setup({ files = [['user-sunset', themeDoc()]], settings = {}, serviceOptions = {} } = {}) {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  await fsp.mkdir(themesDir, { recursive: true });
  for (const [id, doc] of files) {
    await fsp.writeFile(path.join(themesDir, `${id}.sbtheme`), JSON.stringify(doc), 'utf8');
  }
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line), ...serviceOptions });
  await service.start();
  const library = {
    version: 1,
    sounds: [],
    scenes: [],
    tags: [],
    settings: { themeId: 'dark', ...settings },
  };
  return { root, userData, themesDir, logs, service, library };
}

function createManager(env, overrides = {}) {
  const persistCalls = [];
  const windowThemes = [];
  const manager = createThemeManager({
    service: env.service,
    getLibrary: () => env.library,
    persist: async (register = false) => {
      persistCalls.push(register);
      if (overrides.persistError) throw overrides.persistError;
      return [];
    },
    setWindowTheme: (id) => windowThemes.push(id),
    log: (line) => env.logs.push(line),
    enqueue: overrides.enqueue,
    ...(overrides.service ? { service: overrides.service } : {}),
  });
  return { manager, persistCalls, windowThemes };
}

function isManagementError(code, pattern) {
  return (err) => {
    assert.ok(err instanceof ThemeManagementError, `expected ThemeManagementError, got ${err}`);
    assert.equal(err.code, code);
    if (pattern) assert.match(err.message, pattern);
    return true;
  };
}

test('import stores a valid file and rejects a clashing name without offering a silent overwrite', async () => {
  const env = await setup({ files: [] });
  const { manager } = createManager(env);
  assert.deepEqual(
    manager.listThemes().map((theme) => theme.id),
    BUILTIN_IDS,
  );

  const sources = path.join(env.root, 'sources');
  await fsp.mkdir(sources, { recursive: true });
  const source = path.join(sources, 'sunset.sbtheme');
  await fsp.writeFile(source, JSON.stringify(themeDoc()), 'utf8');

  const imported = await manager.importTheme(source);
  assert.equal(imported.id, 'user-sunset');
  assert.equal(imported.name, 'Sunset');
  assert.equal(imported.description, 'Warm dark colours.');
  assert.equal(imported.base, 'dark');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-sunset.sbtheme')), true);
  assert.deepEqual(
    manager.listThemes().map((theme) => theme.id),
    [...BUILTIN_IDS, 'user-sunset'],
  );
  const originalText = await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8');

  await assert.rejects(
    manager.importTheme(source),
    isManagementError('DUPLICATE_THEME', /clashes with a theme named "Sunset".*Nothing was imported.*was not overwritten/),
  );
  assert.equal(await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8'), originalText);
  assert.equal(
    fs.readdirSync(env.themesDir).filter((name) => name.endsWith('.sbtheme')).length,
    1,
    'a duplicate import writes no second theme',
  );

  const renamed = path.join(sources, 'renamed.sbtheme');
  await fsp.writeFile(renamed, JSON.stringify(themeDoc({ name: 'Other name' })), 'utf8');
  const renamedImport = await manager.importTheme(renamed);
  assert.equal(renamedImport.id, 'user-other-name', 'a new name without a clash imports directly');
  assert.equal(renamedImport.resolution, 'added');

  const sameName = path.join(sources, 'same-name.sbtheme');
  await fsp.writeFile(
    sameName,
    JSON.stringify(themeDoc({ name: ' sunset ', tokens: { '--accent': '#00a86b' } })),
    'utf8',
  );
  await assert.rejects(manager.importTheme(sameName), isManagementError('DUPLICATE_THEME', /"Sunset"/));

  const fresh = path.join(sources, 'fresh.sbtheme');
  await fsp.writeFile(fresh, JSON.stringify(themeDoc({ name: 'Ocean', base: 'light' })), 'utf8');
  assert.equal((await manager.importTheme(fresh)).id, 'user-ocean');
});

test('import rejects invalid files, bad versions, oversize files and limits in English', async () => {
  const env = await setup({ files: [] });
  const { manager } = createManager(env);
  const sources = path.join(env.root, 'sources');
  await fsp.mkdir(sources, { recursive: true });

  const broken = path.join(sources, 'broken.sbtheme');
  await fsp.writeFile(broken, '{ nope', 'utf8');
  await assert.rejects(manager.importTheme(broken), isManagementError('INVALID_THEME_FILE', /not valid JSON/));

  const wrongExt = path.join(sources, 'theme.json');
  await fsp.writeFile(wrongExt, JSON.stringify(themeDoc()), 'utf8');
  await assert.rejects(manager.importTheme(wrongExt), isManagementError('INVALID_THEME_FILE', /not a valid \.sbtheme file/));

  const badColor = path.join(sources, 'bad-color.sbtheme');
  await fsp.writeFile(badColor, JSON.stringify(themeDoc({ tokens: { '--bg': 'red' } })), 'utf8');
  await assert.rejects(manager.importTheme(badColor), isManagementError('INVALID_THEME_FILE', /invalid colour/));

  const missingToken = path.join(sources, 'missing.sbtheme');
  const partial = themeDoc();
  delete partial.tokens['--bg'];
  await fsp.writeFile(missingToken, JSON.stringify(partial), 'utf8');
  await assert.rejects(manager.importTheme(missingToken), isManagementError('INVALID_THEME_FILE', /required colour tokens/));

  const version3 = path.join(sources, 'v3.sbtheme');
  await fsp.writeFile(version3, JSON.stringify(themeDoc({ version: 3 })), 'utf8');
  await assert.rejects(manager.importTheme(version3), isManagementError('UNSUPPORTED_VERSION', /version 1/));

  const tooBig = path.join(sources, 'big.sbtheme');
  const base = JSON.stringify(themeDoc());
  await fsp.writeFile(tooBig, base + ' '.repeat(65537 - Buffer.byteLength(base)), 'utf8');
  await assert.rejects(manager.importTheme(tooBig), isManagementError('FILE_TOO_LARGE', /64 KB/));

  const absent = path.join(sources, 'absent.sbtheme');
  await assert.rejects(manager.importTheme(absent), isManagementError('THEME_IO', /could not be read/));
  await assert.rejects(manager.importTheme(''), isManagementError('INVALID_THEME_FILE', /Choose a \.sbtheme file/));

  assert.deepEqual(
    fs.readdirSync(env.themesDir).filter((name) => name.endsWith('.sbtheme')),
    [],
    'rejected imports write nothing',
  );

  const countEnv = await setup({ files: [], serviceOptions: { maxThemes: 1 } });
  const countManager = createManager(countEnv).manager;
  const first = path.join(sources, 'one.sbtheme');
  const second = path.join(sources, 'two.sbtheme');
  await fsp.writeFile(first, JSON.stringify(themeDoc({ name: 'One' })), 'utf8');
  await fsp.writeFile(second, JSON.stringify(themeDoc({ name: 'Two', tokens: { '--accent': '#00a86b' } })), 'utf8');
  await countManager.importTheme(first);
  await assert.rejects(countManager.importTheme(second), isManagementError('THEME_IO', /Theme limit reached.*200/));

  const sizeEnv = await setup({ files: [], serviceOptions: { maxTotalBytes: 50 } });
  const sizeManager = createManager(sizeEnv).manager;
  await assert.rejects(
    sizeManager.importTheme(first),
    isManagementError('THEME_IO', /Theme storage is full.*5 MB/),
  );

  const stopped = await setup({ files: [] });
  await stopped.service.stop();
  await assert.rejects(
    createManager(stopped).manager.importTheme(first),
    isManagementError('SERVICE_UNAVAILABLE', /not available/),
  );
});

test('two concurrent imports of the same theme reject the second as duplicate', async () => {
  const env = await setup({ files: [] });
  const { manager } = createManager(env);
  const source = path.join(env.root, 'race.sbtheme');
  await fsp.writeFile(source, JSON.stringify(themeDoc({ name: 'Race' })), 'utf8');
  const results = await Promise.allSettled([manager.importTheme(source), manager.importTheme(source)]);
  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'DUPLICATE_THEME');
  assert.equal(manager.listThemes().filter((theme) => theme.source === 'user').length, 1);
});

test('export writes canonical .sbtheme files for built-ins and custom themes that import again', async () => {
  const accentDoc = themeDoc({
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    tokens: { '--accent': '#00a86b' },
    accentFrom: { themeId: 'user-sunset', accent: '#d97757' },
  });
  const env = await setup({ files: [['user-sunset', themeDoc()], ['user-sunset-custom', accentDoc]] });
  const { manager, logs } = { ...createManager(env), logs: env.logs };
  const out = path.join(env.root, 'exports');

  const darkTarget = path.join(out, 'dark-export');
  const darkResult = await manager.exportTheme('dark', darkTarget);
  assert.equal(darkResult.path, `${darkTarget}.sbtheme`, 'the .sbtheme extension is added');
  assert.equal(darkResult.id, 'dark');
  assert.equal(darkResult.name, 'Dark');
  const darkText = await fsp.readFile(darkResult.path, 'utf8');
  const darkFile = format.parseThemePortableText(darkText, Buffer.byteLength(darkText));
  const darkParsed = darkFile.document;
  assert.equal(darkFile.id, 'dark');
  assert.equal(darkParsed.version, 2);
  assert.equal(darkParsed.name, 'Dark');
  assert.equal(darkParsed.base, 'dark');
  assert.equal(darkParsed.tokens['--bg'], '#0b0d12');
  assert.equal(darkParsed.tokens['--deck-board'], '#0b0d12');
  assert.equal(darkParsed.tokens['--font-ui'], undefined, 'font tokens are never exported');
  assert.equal(darkParsed.accentFrom, undefined);
  assert.ok(logs.some((line) => line.includes('exported "Dark" (dark)')));

  const freshRoot = path.join(env.root, 'fresh');
  const freshUserData = path.join(freshRoot, 'userData');
  const freshService = createThemeService({ userData: freshUserData });
  await freshService.start();
  const freshManager = createThemeManager({
    service: freshService,
    getLibrary: () => ({ version: 1, sounds: [], scenes: [], tags: [], settings: { themeId: 'dark' } }),
    persist: async () => [],
    setWindowTheme: () => undefined,
    log: () => undefined,
  });
  const reimportedDark = await freshManager.importTheme(darkResult.path);
  assert.equal(reimportedDark.id, 'user-dark');
  assert.equal(reimportedDark.base, 'dark');
  assert.equal(freshService.getTheme('user-dark').tokens['--accent'], '#6f4bf0');

  const lightResult = await manager.exportTheme('light', path.join(out, 'light.sbtheme'));
  const lightParsed = format.parseThemePortableText(await fsp.readFile(lightResult.path, 'utf8')).document;
  assert.equal(lightParsed.name, 'Light');
  assert.equal(lightParsed.base, 'light');
  assert.equal(lightParsed.tokens['--bg'], '#f3f5fa');
  const reimportedLight = await freshManager.importTheme(lightResult.path);
  assert.equal(reimportedLight.id, 'user-light');
  assert.equal(freshService.getTheme('user-light').tokens['--bg'], '#f3f5fa');

  const extraBuiltins = THEMES.filter((theme) => theme.id !== 'dark' && theme.id !== 'light');
  assert.ok(extraBuiltins.length >= 10, 'at least ten extra built-in themes are exported');
  for (const theme of extraBuiltins) {
    const result = await manager.exportTheme(theme.id, path.join(out, `builtin-${theme.id}.sbtheme`));
    assert.equal(result.id, theme.id);
    assert.equal(result.name, theme.name);
    const parsed = format.parseThemePortableText(await fsp.readFile(result.path, 'utf8')).document;
    assert.equal(parsed.name, theme.name);
    assert.equal(parsed.description, theme.description);
    assert.equal(parsed.base, theme.base);
    assert.equal(parsed.tokens['--bg'], theme.tokens['--bg']);
    assert.equal(parsed.tokens['--accent'], theme.tokens['--accent']);
    assert.equal(parsed.tokens['--deck-board'], theme.tokens['--deck-board']);
  }
  const reimportedMidnight = await freshManager.importTheme(path.join(out, 'builtin-midnight.sbtheme'));
  assert.equal(reimportedMidnight.id, 'user-midnight');
  assert.equal(freshService.getTheme('user-midnight').tokens['--bg'], '#0b1020');

  const customResult = await manager.exportTheme('user-sunset-custom', path.join(out, 'custom.sbtheme'));
  const customFile = format.parseThemePortableText(await fsp.readFile(customResult.path, 'utf8'));
  const customParsed = customFile.document;
  assert.equal(customFile.id, 'user-sunset-custom');
  assert.equal(customParsed.name, 'Sunset custom');
  assert.deepEqual(customParsed.accentFrom, { themeId: 'user-sunset', accent: '#d97757' });
  assert.equal(customParsed.tokens['--accent'], '#00a86b');
  const reimportedCustom = await freshManager.importTheme(customResult.path);
  assert.equal(reimportedCustom.id, 'user-sunset-custom');
  assert.deepEqual(freshService.getTheme('user-sunset-custom').accentFrom, {
    themeId: 'user-sunset',
    accent: '#d97757',
  });

  await assert.rejects(manager.exportTheme('user-missing', path.join(out, 'x.sbtheme')), isManagementError('THEME_NOT_FOUND', /no longer exists/));
  await assert.rejects(manager.exportTheme('..\\evil', path.join(out, 'x.sbtheme')), isManagementError('INVALID_THEME_ID', /not a valid theme/));
  await assert.rejects(manager.exportTheme('dark', ''), isManagementError('THEME_IO', /where to save the theme file/));

  const blocked = path.join(out, 'blocked.sbtheme');
  await fsp.mkdir(blocked, { recursive: true });
  await assert.rejects(manager.exportTheme('dark', blocked), isManagementError('THEME_IO', /could not be saved/));
  await freshService.stop();
});

test('delete protects built-ins, removes custom themes and falls back to Dark when active', async () => {
  const env = await setup({
    files: [
      ['user-sunset', themeDoc()],
      ['user-ocean', themeDoc({ name: 'Ocean', base: 'light' })],
    ],
    settings: { themeId: 'user-ocean' },
  });
  const { manager, persistCalls, windowThemes } = createManager(env);

  for (const id of BUILTIN_IDS) {
    await assert.rejects(manager.deleteTheme(id), isManagementError('BUILT_IN_PROTECTED', /Built-in themes cannot be deleted/));
  }
  await assert.rejects(manager.deleteTheme('../ocean'), isManagementError('INVALID_THEME_ID', /not a custom theme/));
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-ocean.sbtheme')), true);

  const inactive = await manager.deleteTheme('user-sunset');
  assert.deepEqual(
    { deletedId: inactive.deletedId, deletedName: inactive.deletedName, fellBack: inactive.fellBack, activeId: inactive.activeId },
    { deletedId: 'user-sunset', deletedName: 'Sunset', fellBack: false, activeId: 'user-ocean' },
  );
  assert.equal(inactive.active.id, 'user-ocean');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-sunset.sbtheme')), false);
  assert.deepEqual(persistCalls, []);
  assert.deepEqual(windowThemes, []);

  await assert.rejects(manager.deleteTheme('user-sunset'), isManagementError('THEME_NOT_FOUND', /no longer exists/));

  const active = await manager.deleteTheme('user-ocean');
  assert.equal(active.fellBack, true);
  assert.equal(active.activeId, 'dark');
  assert.equal(active.active.id, 'dark');
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(persistCalls, [false]);
  assert.deepEqual(windowThemes, ['dark']);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-ocean.sbtheme')), false);
  assert.ok(env.logs.some((line) => line.includes('removed custom theme "Ocean"')));
  assert.deepEqual(
    manager.listThemes().map((theme) => theme.id),
    BUILTIN_IDS,
  );
});

test('deleting the source of an active accent copy keeps the active copy and its file', async () => {
  const source = themeDoc({ name: 'Sunset' });
  const copyDoc = themeDoc({
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    tokens: { '--accent': '#00a86b' },
    accentFrom: { themeId: 'user-sunset', accent: '#d97757' },
  });
  const env = await setup({
    files: [
      ['user-sunset', source],
      ['user-sunset-custom', copyDoc],
    ],
    settings: { themeId: 'user-sunset-custom' },
  });
  const { manager, persistCalls, windowThemes } = createManager(env);
  const result = await manager.deleteTheme('user-sunset');
  assert.equal(result.fellBack, false);
  assert.equal(result.activeId, 'user-sunset-custom');
  assert.equal(result.active.id, 'user-sunset-custom');
  assert.match(result.active.css, /--accent: #00a86b;/);
  assert.equal(env.library.settings.themeId, 'user-sunset-custom');
  assert.deepEqual(persistCalls, []);
  assert.deepEqual(windowThemes, []);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-sunset.sbtheme')), false);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-sunset-custom.sbtheme')), true);
  assert.deepEqual(env.service.getTheme('user-sunset-custom').accentFrom, {
    themeId: 'user-sunset',
    accent: '#d97757',
  });
});

test('a failed selection save keeps an active theme and a failed service delete rolls the choice back', async () => {
  const env = await setup({ files: [['user-sunset', themeDoc()]], settings: { themeId: 'user-sunset' } });
  const persistFailure = createManager(env, { persistError: new Error('disk full') });
  await assert.rejects(persistFailure.manager.deleteTheme('user-sunset'), isManagementError('PERSIST_FAILED', /theme selection could not be saved/));
  assert.equal(env.library.settings.themeId, 'user-sunset');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-sunset.sbtheme')), true);
  assert.deepEqual(persistFailure.persistCalls, [false]);
  assert.deepEqual(persistFailure.windowThemes, []);

  const env2 = await setup({ files: [['user-sunset', themeDoc()]], settings: { themeId: 'user-sunset' } });
  const failingService = {
    ...env2.service,
    deleteTheme: async () => {
      throw new Error('boom');
    },
  };
  const failedDelete = createManager(env2, { service: failingService });
  await assert.rejects(failedDelete.manager.deleteTheme('user-sunset'), isManagementError('THEME_IO', /could not be deleted/));
  assert.equal(env2.library.settings.themeId, 'user-sunset', 'selection is restored after rollback');
  assert.equal(fs.existsSync(path.join(env2.themesDir, 'user-sunset.sbtheme')), true);
  assert.deepEqual(failedDelete.persistCalls, [false, false]);
  assert.deepEqual(failedDelete.windowThemes, []);
});

test('restoring profile themes enforces the theme limits with English messages and keeps the current themes', async () => {
  const cases = [
    {
      options: { maxThemes: 1 },
      files: [['user-keep', themeDoc({ name: 'Keep' })]],
      entries: [
        { id: 'user-one', document: themeDoc({ name: 'One' }) },
        { id: 'user-two', document: themeDoc({ name: 'Two' }) },
      ],
      pattern: /too many custom themes.*at most 200.*Nothing was changed/,
    },
    {
      options: { maxTotalBytes: 900 },
      files: [['user-keep', themeDoc({ name: 'Keep' })]],
      entries: [
        { id: 'user-one', document: themeDoc({ name: 'One' }) },
        { id: 'user-two', document: themeDoc({ name: 'Two' }) },
      ],
      pattern: /too large together.*at most 5 MB.*Nothing was changed/,
    },
    {
      options: { maxFileBytes: 300 },
      files: [],
      entries: [{ id: 'user-big', document: themeDoc({ name: 'Big' }) }],
      pattern: /theme "Big".*too large.*At most 64 KB.*Nothing was changed/,
    },
  ];
  for (const testCase of cases) {
    const env = await setup({ files: testCase.files, serviceOptions: testCase.options });
    try {
      const before = await env.service.snapshotThemes();
      await assert.rejects(
        restoreProfileThemes(env.service, testCase.entries),
        (err) => {
          assert.ok(err instanceof ThemeManagementError);
          assert.equal(err.code, 'THEME_LIMIT');
          assert.match(err.message, testCase.pattern);
          return true;
        },
      );
      assert.deepEqual(await env.service.snapshotThemes(), before, 'current themes are unchanged');
      for (const [id] of testCase.files) {
        assert.equal(fs.existsSync(path.join(env.themesDir, `${id}.sbtheme`)), true);
      }
      assert.equal(
        fs.readdirSync(env.userData).some((name) => name.startsWith('.themes-')),
        false,
        'no staging folder is left behind',
      );
    } finally {
      await env.service.stop();
      fs.rmSync(env.root, { recursive: true, force: true });
    }
  }
});

test('profile preview warns when a profile theme set exceeds a theme limit', () => {
  assert.equal(profileThemeLimitWarning([]), null);
  assert.equal(profileThemeLimitWarning([{ id: 'user-one', document: themeDoc({ name: 'One' }) }]), null);

  const many = Array.from({ length: 201 }, (_, index) => ({
    id: `user-many-${index}`,
    document: themeDoc({ name: `Many ${index}` }),
  }));
  assert.match(
    profileThemeLimitWarning(many) ?? '',
    /too many custom themes.*at most 200.*refused.*unchanged/,
  );

});


test('duplicate copies a built-in or custom theme into a new active custom theme', async () => {
  const env = await setup({ files: [['user-sunset', themeDoc()]] });
  const { manager, persistCalls, windowThemes } = createManager(env);
  const copy = await manager.duplicateTheme('dark');
  assert.equal(copy.name, 'Dark copy');
  assert.equal(copy.id, 'user-dark-copy');
  assert.equal(copy.base, 'dark');
  assert.equal(copy.active.id, 'user-dark-copy');
  assert.equal(env.library.settings.themeId, 'user-dark-copy');
  assert.deepEqual(windowThemes, ['user-dark-copy']);
  assert.equal(
    manager.listThemes().some((theme) => theme.id === 'user-dark-copy' && theme.source === 'user'),
    true,
  );

  const second = await manager.duplicateTheme('user-sunset');
  assert.equal(second.name, 'Sunset copy');
  assert.equal(second.id, 'user-sunset-copy');
  assert.equal(second.active.id, 'user-sunset-copy');
  assert.equal(env.library.settings.themeId, 'user-sunset-copy');
  const stored = env.service.getTheme('user-sunset-copy');
  assert.equal(stored.source, 'user');
  assert.equal(stored.tokens['--accent'], '#d97757');

  const named = await manager.duplicateTheme('dark', 'New theme');
  assert.equal(named.name, 'New theme');
  assert.equal(named.id, 'user-new-theme');
  const namedAgain = await manager.duplicateTheme('dark', 'New theme');
  assert.equal(namedAgain.name, 'New theme 2');
  assert.equal(namedAgain.id, 'user-new-theme-2');
  assert.ok(persistCalls.length >= 4, 'each copy saves the new active selection');

  await assert.rejects(
    manager.duplicateTheme('user-missing'),
    isManagementError('THEME_NOT_FOUND', /no longer exists/),
  );
  await assert.rejects(
    manager.duplicateTheme(''),
    isManagementError('INVALID_THEME_ID', /not a valid theme/),
  );
});

test('duplicate rolls back the new copy when the theme selection cannot be saved', async () => {
  const env = await setup({ files: [] });
  const { manager } = createManager(env, { persistError: new Error('disk full') });
  await assert.rejects(
    manager.duplicateTheme('dark'),
    isManagementError('PERSIST_FAILED', /Nothing was changed/),
  );
  assert.equal(env.library.settings.themeId, 'dark');
  assert.equal(manager.listThemes().some((theme) => theme.source === 'user'), false);
});
