// Theme editor rules in theme-management.ts: built-in themes become custom
// copies, custom themes update in place, save uses the service limits with
// English errors, and failed selection writes roll back.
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
  ThemeManagementError,
} = require('../dist/electron/theme-management.js');
const { THEMES, COLOR_TOKENS, CORE_COLOR_TOKENS } = require('../dist/src/shared/themes.js');
const { editorValueHex } = require('../dist/src/shared/theme-editor.js');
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-editor-'));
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
    ...(overrides.service !== undefined ? { service: overrides.service } : {}),
  });
  return { manager, persistCalls, windowThemes };
}

function isError(code, pattern) {
  return (err) => {
    assert.ok(err instanceof ThemeManagementError, `expected ThemeManagementError, got ${err}`);
    assert.equal(err.code, code);
    if (pattern) assert.match(err.message, pattern);
    return true;
  };
}

test('getThemeEditor returns all colour values, base values and copy name for built-ins and customs', async () => {
  const env = await setup({
    files: [
      [
        'user-ocean',
        themeDoc({
          name: 'Ocean Breeze',
          description: 'Cool light colours.',
          base: 'light',
          tokens: { '--bg': 'rgb(232, 244, 255)', '--accent': '#0077cc' },
        }),
      ],
      ['user-midnight-custom', themeDoc({ name: 'Midnight custom' })],
    ],
  });
  const { manager } = createManager(env);

  const midnight = manager.getThemeEditor('midnight');
  const dark = THEMES.find((theme) => theme.id === 'dark');
  const midnightTheme = THEMES.find((theme) => theme.id === 'midnight');
  assert.equal(midnight.themeId, 'midnight');
  assert.equal(midnight.source, 'built-in');
  assert.equal(midnight.base, 'dark');
  assert.equal(midnight.baseName, 'Dark');
  assert.equal(midnight.copyName, 'Midnight custom 2', 'copy name stays unique');
  assert.deepEqual(Object.keys(midnight.values).sort(), [...COLOR_TOKENS].sort());
  assert.deepEqual(Object.keys(midnight.baseValues).sort(), [...COLOR_TOKENS].sort());
  assert.equal(midnight.values['--bg'], midnightTheme.tokens['--bg']);
  assert.equal(midnight.values['--surface-raised'], midnightTheme.tokens['--surface-raised']);
  assert.equal(midnight.baseValues['--bg'], dark.tokens['--bg']);
  assert.equal(midnight.baseValues['--surface-raised'], dark.tokens['--surface-raised']);
  assert.equal(midnight.values['--deck-rim'], editorValueHex(midnightTheme.tokens['--deck-rim']));
  assert.match(midnight.values['--deck-rim'], /^#[0-9a-f]{8}$/);
  assert.notEqual(midnight.values['--deck-rim'], '#000000');
  assert.equal(midnight.baseValues['--deck-rim'], editorValueHex(dark.tokens['--deck-rim']));
  assert.deepEqual(midnight.overrides, {});

  const ocean = manager.getThemeEditor('user-ocean');
  assert.equal(ocean.source, 'user');
  assert.equal(ocean.base, 'light');
  assert.equal(ocean.baseName, 'Light');
  assert.equal(ocean.name, 'Ocean Breeze');
  assert.equal(ocean.copyName, 'Ocean Breeze');
  assert.equal(ocean.values['--bg'], '#e8f4ff', 'rgb core values become editable hex');
  assert.equal(ocean.values['--accent'], '#0077cc');
  assert.equal(ocean.baseValues['--bg'], '#f3f5fa', 'reset uses the Light base value');
  assert.equal(ocean.overrides['--bg'], 'rgb(232, 244, 255)');

  assert.throws(() => manager.getThemeEditor('user-gone'), isError('THEME_NOT_FOUND', /no longer exists/));
  assert.throws(() => manager.getThemeEditor('nope'), isError('INVALID_THEME_ID', /not a valid theme/));
  assert.throws(() => manager.getThemeEditor(7), isError('INVALID_THEME_ID', /not a valid theme/));

  const unavailable = createManager(env, { service: null });
  assert.throws(
    () => unavailable.manager.getThemeEditor('dark'),
    isError('SERVICE_UNAVAILABLE', /not available right now/),
  );
});

test('saving a built-in theme creates a custom copy and leaves the original unchanged', async () => {
  const env = await setup({ files: [] });
  const { manager, persistCalls, windowThemes } = createManager(env);
  const editor = manager.getThemeEditor('dark');
  const dark = THEMES.find((theme) => theme.id === 'dark');
  const tokens = {
    ...editor.values,
    '--bg': '#123456',
    '--accent': '#777777',
  };

  const result = await manager.saveThemeEditor({
    themeId: 'dark',
    name: 'Should be ignored',
    description: 'Also ignored for built-ins.',
    tokens,
  });
  assert.equal(result.created, true);
  assert.equal(result.id, 'user-dark-custom');
  assert.equal(result.name, 'Dark custom');
  assert.equal(result.description, 'Custom theme based on Dark.');
  assert.equal(result.active.id, 'user-dark-custom');
  assert.match(result.active.css, /--bg: #123456;/);
  assert.match(result.active.css, /--accent: #777777;/);
  assert.match(result.active.css, /--on-accent: #ffffff;/, 'optional built-in tokens are copied');
  assert.match(result.active.css, /--accent-hover: #8060ff;/, 'optional built-in tokens keep their values');

  assert.equal(env.library.settings.themeId, 'user-dark-custom');
  assert.deepEqual(persistCalls, [false]);
  assert.deepEqual(windowThemes, ['user-dark-custom']);
  assert.match(env.logs.at(-1), /\[theme\] created custom theme "Dark custom" \(user-dark-custom\) based on Dark/);

  const stored = env.service.getTheme('user-dark-custom');
  assert.equal(stored.source, 'user');
  assert.deepEqual(
    Object.keys(stored.overrides).sort(),
    [...COLOR_TOKENS].sort(),
    'the built-in copy stores all 71 colour tokens',
  );
  assert.equal(stored.tokens['--surface-raised'], dark.tokens['--surface-raised']);
  assert.equal(stored.tokens['--deck-rim'], dark.tokens['--deck-rim'], 'raw translucent values stay raw');
  assert.equal('accentFrom' in stored, false);
  assert.equal(env.service.getTheme('dark').tokens['--bg'], dark.tokens['--bg']);

  const fileText = await fsp.readFile(path.join(env.themesDir, 'user-dark-custom.sbtheme'), 'utf8');
  const fileDoc = JSON.parse(fileText);
  assert.equal(fileDoc.format, 'sidetone-theme');
  assert.equal(fileDoc.version, 1);
  assert.equal(fileDoc.name, 'Dark custom');
  assert.equal(fileDoc.base, 'dark');
  assert.deepEqual(Object.keys(fileDoc.tokens).sort(), [...COLOR_TOKENS].sort());
  assert.equal(fileDoc.tokens['--bg'], '#123456');
  assert.equal(fileDoc.tokens['--deck-rim'], dark.tokens['--deck-rim'], 'the copy keeps the raw translucent value');
  assert.deepEqual((await manager.listThemes()).map((theme) => theme.id), [...BUILTIN_IDS, 'user-dark-custom']);

  // A second copy gets the numbered name and id.
  const second = await manager.saveThemeEditor({ themeId: 'dark', tokens: editor.values });
  assert.equal(second.id, 'user-dark-custom-2');
  assert.equal(second.name, 'Dark custom 2');
  assert.equal(second.created, true);
});

test('saving a custom theme updates it in place and keeps optional tokens and accentFrom', async () => {
  const sourceDoc = themeDoc({
    name: 'Sunset',
    description: 'Warm dark colours.',
    accentFrom: { themeId: 'dark', accent: '#d97757' },
    tokens: { '--surface-raised': '#222222', '--accent': '#d97757' },
  });
  const env = await setup({ files: [['user-sunset', sourceDoc]], settings: { themeId: 'user-sunset' } });
  const { manager, persistCalls, windowThemes } = createManager(env);
  const editor = manager.getThemeEditor('user-sunset');
  const result = await manager.saveThemeEditor({
    themeId: 'user-sunset',
    name: '  Sunset Glow  ',
    description: '  Warm evening colours.  ',
    tokens: { ...editor.values, '--bg': '#101112', '--surface': '#1c1d1e' },
  });
  assert.equal(result.created, false);
  assert.equal(result.id, 'user-sunset');
  assert.equal(result.name, 'Sunset Glow');
  assert.equal(result.description, 'Warm evening colours.');
  assert.match(result.active.css, /--bg: #101112;/);
  assert.match(result.active.css, /--surface: #1c1d1e;/);
  assert.match(result.active.css, /--surface-raised: #222222;/, 'existing optional overrides stay stored');
  assert.deepEqual(persistCalls, [], 'the edited theme was already active');
  assert.deepEqual(windowThemes, ['user-sunset']);
  assert.match(env.logs.at(-1), /\[theme\] updated custom theme "Sunset Glow" \(user-sunset\)/);

  const stored = env.service.getTheme('user-sunset');
  assert.equal(stored.name, 'Sunset Glow');
  assert.equal(stored.description, 'Warm evening colours.');
  assert.deepEqual(stored.overrides, { ...editor.overrides, '--bg': '#101112', '--surface': '#1c1d1e' });
  assert.deepEqual(stored.accentFrom, { themeId: 'dark', accent: '#d97757' });
  assert.equal(stored.tokens['--surface-raised'], '#222222');
  assert.deepEqual(
    fs.readdirSync(env.themesDir).filter((name) => name.endsWith('.sbtheme')),
    ['user-sunset.sbtheme'],
    'editing in place adds no second theme',
  );
  const fileDoc = JSON.parse(await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8'));
  assert.equal(fileDoc.format, 'sidetone-theme');
  assert.equal(fileDoc.version, 1);
  assert.equal(fileDoc.name, 'Sunset Glow');
  assert.equal(fileDoc.tokens['--surface-raised'], '#222222');
  assert.deepEqual(fileDoc.accentFrom, { themeId: 'dark', accent: '#d97757' });
});

test('editor validation errors are clear English messages and change nothing', async () => {
  const env = await setup({ settings: { themeId: 'user-sunset' } });
  const { manager } = createManager(env);
  const originalText = await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8');
  const tokens = manager.getThemeEditor('user-sunset').values;

  await assert.rejects(manager.saveThemeEditor(null), isError('INVALID_THEME', /edits are not valid/));
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'user-sunset', name: '   ', tokens }),
    isError('INVALID_THEME', /Theme "name" must not be empty/),
  );
  await assert.rejects(
    manager.saveThemeEditor({
      themeId: 'user-sunset',
      name: 'Bad <b>name</b>',
      tokens: manager.getThemeEditor('user-sunset').values,
    }),
    isError('INVALID_THEME', /plain text without markup/),
  );
  await assert.rejects(
    manager.saveThemeEditor({
      themeId: 'user-sunset',
      description: 'x'.repeat(201),
      tokens: manager.getThemeEditor('user-sunset').values,
    }),
    isError('INVALID_THEME', /maximum is 200/),
  );
  await assert.rejects(
    manager.saveThemeEditor({
      themeId: 'user-sunset',
      tokens: { ...manager.getThemeEditor('user-sunset').values, '--bg': 'not-a-colour' },
    }),
    isError('INVALID_THEME', /invalid colour value/),
  );
  await assert.rejects(
    manager.saveThemeEditor({
      themeId: 'user-sunset',
      tokens: { ...manager.getThemeEditor('user-sunset').values, '--bogus': '#111111' },
    }),
    isError('INVALID_THEME', /only Sidetone colour tokens.*cannot be edited here/),
  );
  const incomplete = { ...manager.getThemeEditor('user-sunset').values };
  delete incomplete['--bg'];
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'user-sunset', tokens: incomplete }),
    isError('INVALID_THEME', /needs all 16 core colours; missing: --bg/),
  );
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'user-sunset', tokens, changedTokens: '--bg' }),
    isError('INVALID_THEME', /list of changed colours is not valid/),
  );
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'user-sunset', tokens, changedTokens: ['--bogus'] }),
    isError('INVALID_THEME', /only Sidetone colour tokens.*cannot be edited here/),
  );
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'not-a-theme', tokens: manager.getThemeEditor('user-sunset').values }),
    isError('INVALID_THEME_ID', /not a valid theme/),
  );
  await assert.rejects(
    manager.saveThemeEditor({ themeId: 'user-gone', tokens: manager.getThemeEditor('user-sunset').values }),
    isError('THEME_NOT_FOUND', /no longer exists/),
  );

  assert.equal(await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8'), originalText);
  assert.deepEqual((await manager.listThemes()).map((theme) => theme.id), [...BUILTIN_IDS, 'user-sunset']);
});

test('a failed selection write rolls back a new copy and an edited custom theme', async () => {
  const env = await setup({ files: [] });
  const failing = createManager(env, { persistError: new Error('disk full') });
  await assert.rejects(
    failing.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: failing.manager.getThemeEditor('dark').values,
    }),
    isError('PERSIST_FAILED', /theme selection could not be saved.*Nothing was changed/),
  );
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(env.service.listThemes().map((theme) => theme.id), BUILTIN_IDS);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-dark-custom.sbtheme')), false);
  assert.deepEqual(failing.windowThemes, []);

  const originalDoc = themeDoc({ name: 'Sunset', tokens: { '--bg': '#101418' } });
  const customEnv = await setup({
    files: [['user-sunset', originalDoc]],
    settings: { themeId: 'dark' },
  });
  const failingCustom = createManager(customEnv, { persistError: new Error('disk full') });
  const editor = failingCustom.manager.getThemeEditor('user-sunset');
  await assert.rejects(
    failingCustom.manager.saveThemeEditor({
      themeId: 'user-sunset',
      name: 'Changed',
      tokens: { ...editor.values, '--bg': '#202020' },
    }),
    isError('PERSIST_FAILED', /theme selection could not be saved/),
  );
  assert.equal(customEnv.library.settings.themeId, 'dark');
  const restored = customEnv.service.getTheme('user-sunset');
  assert.equal(restored.name, 'Sunset');
  assert.equal(restored.tokens['--bg'], '#101418');
  assert.deepEqual(failingCustom.windowThemes, []);
  assert.equal(
    JSON.parse(await fsp.readFile(path.join(customEnv.themesDir, 'user-sunset.sbtheme'), 'utf8')).name,
    'Sunset',
  );
});

test('untouched translucent core colours survive custom edits and explicit resets replace them', async () => {
  const sourceDoc = themeDoc({
    tokens: { '--bg': '#10141880', '--surface-raised': '#222222' },
  });
  const env = await setup({ files: [['user-sunset', sourceDoc]], settings: { themeId: 'user-sunset' } });
  const { manager } = createManager(env);
  const editor = manager.getThemeEditor('user-sunset');
  assert.equal(editor.values['--bg'], '#10141880', 'the translucent value keeps its alpha in hex');
  assert.equal(editor.overrides['--bg'], '#10141880');

  const result = await manager.saveThemeEditor({
    themeId: 'user-sunset',
    name: 'Sunset Renamed',
    tokens: { ...editor.values, '--surface': '#202020' },
    changedTokens: ['--surface'],
  });
  assert.equal(result.name, 'Sunset Renamed');
  assert.match(result.active.css, /--bg: #10141880;/, 'the active theme keeps its translucent background');
  const stored = env.service.getTheme('user-sunset');
  assert.equal(stored.overrides['--bg'], '#10141880');
  assert.equal(stored.overrides['--surface'], '#202020');
  assert.equal(stored.tokens['--surface-raised'], '#222222', 'optional overrides stay stored');
  const fileDoc = JSON.parse(await fsp.readFile(path.join(env.themesDir, 'user-sunset.sbtheme'), 'utf8'));
  assert.equal(fileDoc.tokens['--bg'], '#10141880');

  // An explicit change or reset to the base colour becomes an opaque override.
  const reset = await manager.saveThemeEditor({
    themeId: 'user-sunset',
    tokens: { ...editor.values, '--bg': '#0b0d12' },
    changedTokens: ['--bg'],
  });
  assert.equal(env.service.getTheme('user-sunset').overrides['--bg'], '#0b0d12');
  assert.match(reset.active.css, /--bg: #0b0d12;/);
});

test('a failed selection write reports partial rollback failures accurately', async () => {
  const env = await setup({ files: [] });
  const noDelete = new Proxy(env.service, {
    get(target, prop) {
      if (prop === 'deleteTheme') {
        return async () => {
          throw new Error('delete failed');
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const failing = createManager(env, { persistError: new Error('disk full'), service: noDelete });
  await assert.rejects(
    failing.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: failing.manager.getThemeEditor('dark').values,
      changedTokens: [],
    }),
    (err) => {
      assert.ok(err instanceof ThemeManagementError);
      assert.equal(err.code, 'PERSIST_FAILED');
      assert.match(err.message, /new custom theme could not be removed.*Check the theme list/);
      assert.doesNotMatch(err.message, /Nothing was changed/);
      return true;
    },
  );
  assert.equal(env.library.settings.themeId, 'dark');
  assert.deepEqual(failing.windowThemes, []);
  assert.equal(env.service.getTheme('user-dark-custom')?.source, 'user', 'the leftover copy is reported, not hidden');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-dark-custom.sbtheme')), true);

  const originalDoc = themeDoc({ name: 'Sunset', tokens: { '--bg': '#101418' } });
  const customEnv = await setup({
    files: [['user-sunset', originalDoc]],
    settings: { themeId: 'dark' },
  });
  let saves = 0;
  const noRestore = new Proxy(customEnv.service, {
    get(target, prop) {
      if (prop === 'saveTheme') {
        return async (...args) => {
          saves += 1;
          if (saves > 1) throw new Error('restore failed');
          return target.saveTheme(...args);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const failingCustom = createManager(customEnv, { persistError: new Error('disk full'), service: noRestore });
  const editor = failingCustom.manager.getThemeEditor('user-sunset');
  await assert.rejects(
    failingCustom.manager.saveThemeEditor({
      themeId: 'user-sunset',
      name: 'Changed',
      tokens: { ...editor.values, '--bg': '#202020' },
      changedTokens: ['--bg'],
    }),
    (err) => {
      assert.ok(err instanceof ThemeManagementError);
      assert.equal(err.code, 'PERSIST_FAILED');
      assert.match(err.message, /previous version of the theme could not be restored.*Check the theme list/);
      assert.doesNotMatch(err.message, /Nothing was changed/);
      return true;
    },
  );
  assert.equal(customEnv.library.settings.themeId, 'dark');
  assert.equal(customEnv.service.getTheme('user-sunset').name, 'Changed');
  assert.deepEqual(failingCustom.windowThemes, []);
});

test('editor saves enforce the theme count, file size and total size limits in English', async () => {
  const countEnv = await setup({
    files: [['user-one', themeDoc({ name: 'One' })]],
    serviceOptions: { maxThemes: 1 },
  });
  const countManager = createManager(countEnv);
  await assert.rejects(
    countManager.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: countManager.manager.getThemeEditor('dark').values,
    }),
    isError('THEME_LIMIT', /Theme limit reached: you can keep at most 200 custom themes\..*Nothing was changed/),
  );
  assert.deepEqual(countEnv.service.listThemes().map((theme) => theme.id), [...BUILTIN_IDS, 'user-one']);
  assert.equal(fs.existsSync(path.join(countEnv.themesDir, 'user-dark-custom.sbtheme')), false);

  // Replacing an existing theme still works when the count limit is reached.
  const oneEditor = countManager.manager.getThemeEditor('user-one');
  const edited = await countManager.manager.saveThemeEditor({
    themeId: 'user-one',
    name: 'One Edited',
    tokens: { ...oneEditor.values, '--bg': '#222222' },
  });
  assert.equal(edited.created, false);
  assert.equal(edited.name, 'One Edited');

  const sizeEnv = await setup({ files: [], serviceOptions: { maxFileBytes: 300 } });
  const sizeManager = createManager(sizeEnv);
  await assert.rejects(
    sizeManager.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: sizeManager.manager.getThemeEditor('dark').values,
    }),
    isError('FILE_TOO_LARGE', /theme file is too large.*At most 64 KB per file.*Nothing was changed/),
  );
  assert.deepEqual(sizeEnv.service.listThemes().map((theme) => theme.id), BUILTIN_IDS);
  assert.equal(fs.existsSync(path.join(sizeEnv.themesDir, 'user-dark-custom.sbtheme')), false);

  const totalEnv = await setup({
    files: [['user-keep', themeDoc({ name: 'Keep' })]],
    serviceOptions: { maxTotalBytes: 500 },
  });
  const totalManager = createManager(totalEnv);
  await assert.rejects(
    totalManager.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: totalManager.manager.getThemeEditor('dark').values,
    }),
    isError('THEME_LIMIT', /storage is full.*5 MB.*including backups.*Nothing was changed/),
  );
  assert.deepEqual(totalEnv.service.listThemes().map((theme) => theme.id), [...BUILTIN_IDS, 'user-keep']);
  assert.equal(fs.existsSync(path.join(totalEnv.themesDir, 'user-dark-custom.sbtheme')), false);

  const stoppedEnv = await setup({ files: [] });
  const stoppedManager = createManager(stoppedEnv);
  await stoppedEnv.service.stop();
  await assert.rejects(
    stoppedManager.manager.saveThemeEditor({
      themeId: 'dark',
      tokens: stoppedManager.manager.getThemeEditor('dark').values,
    }),
    isError('SERVICE_UNAVAILABLE', /not available right now.*Nothing was changed/),
  );
});

test('saving an edited optional colour keeps all other built-in colours and updates only changed custom tokens', async () => {
  const env = await setup({ files: [] });
  const { manager } = createManager(env);
  const editor = manager.getThemeEditor('dark');
  const dark = THEMES.find((theme) => theme.id === 'dark');
  const result = await manager.saveThemeEditor({
    themeId: 'dark',
    tokens: { ...editor.values, '--deck-nav': '#223344', '--surface-raised': '#445566' },
    changedTokens: ['--deck-nav', '--surface-raised'],
  });
  assert.equal(result.created, true);
  assert.match(result.active.css, /--deck-nav: #223344;/);
  assert.match(result.active.css, /--surface-raised: #445566;/);
  assert.match(result.active.css, /--bg: #0b0d12;/, 'untouched built-in colours stay intact');
  const stored = env.service.getTheme('user-dark-custom');
  assert.equal(stored.tokens['--deck-nav'], '#223344');
  assert.equal(stored.tokens['--surface-raised'], '#445566');
  assert.equal(stored.tokens['--bg'], dark.tokens['--bg']);
  assert.deepEqual(Object.keys(stored.overrides).sort(), [...COLOR_TOKENS].sort());

  // A custom theme stores only the tokens the editor changed.
  const customEnv = await setup({
    files: [['user-sunset', themeDoc({ name: 'Sunset', tokens: { '--deck-nav': '#111111' } })]],
    settings: { themeId: 'user-sunset' },
  });
  const customManager = createManager(customEnv);
  const customEditor = customManager.manager.getThemeEditor('user-sunset');
  await customManager.manager.saveThemeEditor({
    themeId: 'user-sunset',
    tokens: { ...customEditor.values, '--deck-nav': '#223344', '--favorite': '#abcdef' },
    changedTokens: ['--deck-nav', '--favorite'],
  });
  const updated = customEnv.service.getTheme('user-sunset');
  assert.equal(updated.tokens['--deck-nav'], '#223344');
  assert.equal(updated.tokens['--favorite'], '#abcdef');
  assert.equal(updated.overrides['--surface-raised'], undefined, 'untouched optional colours are not stored');
});
