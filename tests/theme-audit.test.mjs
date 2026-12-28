// Regression tests for findings from the theme audit: full built-in copies,
// safe-mode profile export, combined theme/CSS storage budget, backup-only
// folder load, legacy import copy names, colour function words, profile limit
// warnings with snippets, rollback messages, size labels, interrupted staging
// cleanup and stale-folder upgrades.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { createThemeService } = require('../dist/electron/theme-service.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const {
  createThemeManager,
  profileThemeLimitWarning,
} = require('../dist/electron/theme-management.js');
const { bundleCurrentProfile } = require('../dist/electron/profile-bundle.js');
const format = require('../dist/src/shared/theme-format.js');
const themes = require('../dist/src/shared/themes.js');
const { validateThemeCss, ThemeCssError } = require('../dist/src/shared/theme-css.js');
const { editorValueHex } = require('../dist/src/shared/theme-editor.js');

const { THEMES, COLOR_TOKENS } = themes;

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-audit-'));
  roots.push(root);
  return root;
}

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
const CSS_PINK = '/* Pink accent */\n:root {\n  --accent: #ff0055;\n}\n';
const CSS_BG = '/* Deep background */\n:root {\n  --bg: #000000;\n}\n';

function themeDoc(version = 1, overrides = {}) {
  const { tokens, ...rest } = overrides;
  return {
    format: 'sidetone-theme',
    version,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    ...rest,
    tokens: { ...CORE, ...(tokens ?? {}) },
  };
}

test('duplicating a built-in keeps all 71 colour tokens, not only the core 16', async () => {
  const root = tempRoot();
  const service = createThemeService({ userData: path.join(root, 'userData') });
  await service.start();
  const library = { version: 1, sounds: [], scenes: [], tags: [], settings: { themeId: 'dark' } };
  const manager = createThemeManager({
    service,
    getLibrary: () => library,
    persist: async () => [],
    setWindowTheme: () => undefined,
    log: () => undefined,
  });
  const midnight = THEMES.find((theme) => theme.id === 'midnight');
  const copy = await manager.duplicateTheme('midnight');
  const stored = service.getTheme(copy.id);
  assert.equal(Object.keys(stored.overrides).length, COLOR_TOKENS.length);
  const baseTokens = themes.getTheme(midnight.base).tokens;
  for (const token of COLOR_TOKENS) {
    const fallback = editorValueHex(baseTokens[token] ?? '', '#000000');
    const expected = editorValueHex(midnight.tokens[token] ?? fallback, fallback);
    assert.equal(stored.tokens[token], expected, `${token} matches Midnight`);
  }
  assert.equal(stored.tokens['--bg'], midnight.tokens['--bg']);
  assert.ok(
    Object.prototype.hasOwnProperty.call(stored.overrides, '--deck-rim'),
    'a non-core translucent token is copied too',
  );
  await service.stop();
});

test('safe-mode profile export omits themes and snippets instead of writing empty lists', async () => {
  const root = tempRoot();
  const library = { sounds: [], scenes: [], collectionColors: {}, tags: [], settings: { themeId: 'dark' } };
  const ctx = {
    getLibrary: () => library,
    getDeck: () => null,
    soundsDir: () => root,
    getThemeService: () => null,
    getThemeCssStore: () => null,
  };
  const empty = await bundleCurrentProfile(ctx);
  assert.equal('themes' in empty.manifest, false);
  assert.equal('snippets' in empty.manifest, false);

  const userData = path.join(root, 'userData');
  const service = createThemeService({ userData });
  await service.start();
  const store = createThemeCssStore({ userData });
  const live = await bundleCurrentProfile({
    ...ctx,
    getThemeService: () => service,
    getThemeCssStore: () => store,
  });
  assert.deepEqual(live.manifest.themes, []);
  assert.deepEqual(live.manifest.snippets, []);
  await service.stop();
});

test('custom CSS saves respect the combined theme and snippet budget', async () => {
  const root = tempRoot();
  const dir = path.join(root, 'themes');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'user-big.sbtheme'), 'x'.repeat(800), 'utf8');
  const store = createThemeCssStore({ userData: root, maxTotalBytes: 820 });
  await assert.rejects(
    store.save({ themeId: 'dark', name: 'Neon', css: ':root { --accent: #ff0000; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /storage is full/i.test(err.message),
  );
  assert.deepEqual(
    (await fsp.readdir(dir)).filter((name) => name.endsWith('.css')),
    [],
    'no snippet file is written when the budget is full',
  );
});

test('theme saves count loose CSS snippets in the combined budget', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const dir = path.join(userData, 'themes');
  await fsp.mkdir(dir, { recursive: true });
  const padding = ' '.repeat(1800);
  await fsp.writeFile(path.join(dir, 'dark-amber.css'), `:root { --accent: #ff0000; }${padding}`, 'utf8');
  const service = createThemeService({ userData, maxTotalBytes: 2000 });
  await service.start();
  await assert.rejects(
    service.saveTheme('user-test', themeDoc(1, { name: 'Test' })),
    (err) => err.code === 'TOTAL_TOO_LARGE' && /CSS snippets/i.test(err.message),
  );
  assert.equal(service.getTheme('user-test'), null);
  await service.stop();
});

test('a folder with only theme.json.bak still loads and recovers from its backup', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const folder = path.join(userData, 'themes', 'user-bak');
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(
    path.join(folder, 'theme.json.bak'),
    format.serializeThemeDocument(themeDoc(2, { name: 'Backup only' })),
    'utf8',
  );
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line) });
  await service.start();
  const theme = service.getTheme('user-bak');
  assert.ok(theme, 'backup-only folder theme loads');
  assert.equal(theme.name, 'Backup only');
  assert.equal(theme.formatVersion, 2);
  assert.ok(logs.some((line) => line.includes('recovered theme "user-bak" from its backup')));
  await service.stop();
});

test('a legacy duplicate import gets a free copy name, not only a new id', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const dir = path.join(userData, 'themes');
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'user-sunset.sbtheme'), JSON.stringify(themeDoc(1)), 'utf8');
  const service = createThemeService({ userData });
  await service.start();
  const importPath = path.join(root, 'import.sbtheme');
  await fsp.writeFile(importPath, format.serializeThemeFile(themeDoc(1, { name: 'Sunset' })), 'utf8');
  const imported = await service.importTheme(importPath);
  assert.equal(imported.name, 'Sunset (2)');
  assert.notEqual(imported.id, 'user-sunset');
  await service.stop();
});

test('colour functions reject unknown bare words, including rgb(foo)', () => {
  assert.throws(
    () => validateThemeCss(':root { --bg: rgb(foo); }'),
    (err) => err instanceof ThemeCssError && /unknown word "foo"/i.test(err.message),
  );
  assert.throws(
    () => validateThemeCss(':root { --bg: hsl(200, 50%, nope); }'),
    (err) => err instanceof ThemeCssError && /unknown word "nope"/i.test(err.message),
  );
  assert.equal(
    validateThemeCss(':root { --bg: rgb(from var(--accent) r g b / 50%); }'),
    ':root { --bg: rgb(from var(--accent) r g b / 50%); }',
  );
  assert.equal(
    validateThemeCss(':root { --bg: color-mix(in oklch longer hue, var(--accent), #ffffff); }'),
    ':root { --bg: color-mix(in oklch longer hue, var(--accent), #ffffff); }',
  );
});

test('profile preview warning counts CSS snippets in the combined limit', () => {
  const snippets = Array.from({ length: 100 }, (_, index) => ({
    file: `snippet-${index}.css`,
    name: `Snippet ${index}`,
    themeId: 'dark',
    enabled: index === 0,
    css: `:root { --accent: #ff0000; }\n${' '.repeat(64000)}`,
  }));
  assert.match(
    profileThemeLimitWarning([], snippets) ?? '',
    /too large together.*including backups and CSS snippets.*refused.*unchanged/i,
  );
});

test('a failed duplicate rollback reports that the new copy could not be removed', async () => {
  const root = tempRoot();
  const service = createThemeService({ userData: path.join(root, 'userData') });
  await service.start();
  const library = { version: 1, sounds: [], scenes: [], tags: [], settings: { themeId: 'dark' } };
  const blockingService = {
    ...service,
    deleteTheme: async () => {
      throw new Error('file is in use');
    },
  };
  const manager = createThemeManager({
    service: blockingService,
    getLibrary: () => library,
    persist: async () => {
      throw new Error('disk full');
    },
    setWindowTheme: () => undefined,
    log: () => undefined,
  });
  await assert.rejects(
    manager.duplicateTheme('dark'),
    (err) => err.code === 'PERSIST_FAILED' && /could not be removed.*Check the theme list/i.test(err.message),
  );
  assert.equal(service.listThemes().some((theme) => theme.id === 'user-dark-copy'), true);
  await service.stop();
});

test('custom CSS size errors use the configured maximum, not a hard-coded 64 KB', async () => {
  const root = tempRoot();
  const store = createThemeCssStore({ userData: root, maxBytes: 1024 });
  const css = `:root { --accent: #ff0000; }\n${' '.repeat(4000)}`;
  await assert.rejects(
    store.save({ themeId: 'dark', name: 'Big', css }),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /maximum is 1 KB/.test(err.message),
  );
});

test('startup recovers an interrupted restore and upgrades, and removes staged copies', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const before = path.join(userData, '.themes-before-old.tmp');
  await fsp.mkdir(before, { recursive: true });
  await fsp.writeFile(path.join(before, 'user-kept.sbtheme'), JSON.stringify(themeDoc(1, { name: 'Kept' })), 'utf8');
  await fsp.mkdir(path.join(userData, '.themes-restore-old.tmp'), { recursive: true });
  const upgradeName = '.theme-upgrade-user-x-123e4567-e89b-12d3-a456-426614174000.tmp';
  await fsp.writeFile(path.join(userData, upgradeName), JSON.stringify(themeDoc(1, { name: 'Loose X' })), 'utf8');
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line) });
  await service.start();
  assert.equal(fs.existsSync(before), false, 'the previous themes folder is moved back into place');
  assert.equal(fs.existsSync(path.join(userData, '.themes-restore-old.tmp')), false, 'staged restore is removed');
  assert.equal(fs.existsSync(path.join(userData, 'themes', 'user-kept.sbtheme')), true);
  assert.equal(service.getTheme('user-kept').name, 'Kept');
  assert.equal(fs.existsSync(path.join(userData, 'themes', 'user-x.sbtheme')), true, 'moved loose theme comes back');
  assert.equal(service.getTheme('user-x').name, 'Loose X');
  assert.equal(fs.existsSync(path.join(userData, upgradeName)), false);
  assert.ok(logs.some((line) => line.includes('restored the themes folder from an interrupted profile restore')));
  assert.ok(logs.some((line) => line.includes('restored loose theme "user-x" from an interrupted upgrade')));
  await service.stop();
});

test('toggling a snippet refuses before touching disk when the combined budget is full', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const dir = path.join(userData, 'themes');
  const first = createThemeCssStore({ userData });
  const saved = await first.save({ themeId: 'dark', name: 'Neon', css: ':root { --accent: #ff0000; }' });
  const total = (await fsp.readdir(dir)).reduce((sum, name) => {
    return sum + fs.statSync(path.join(dir, name)).size;
  }, 0);
  const store = createThemeCssStore({ userData, maxTotalBytes: total });
  await assert.rejects(
    store.setEnabled({ themeId: 'dark', file: saved.file, enabled: false }),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /storage is full/i.test(err.message),
  );
  const raw = await fsp.readFile(path.join(dir, saved.file), 'utf8');
  assert.doesNotMatch(raw, /"enabled":false/, 'the snippet keeps its on state when the budget is full');
  assert.equal((await store.load('dark', saved.file)).enabled, true);
});

test('renaming a snippet to a new file name counts the replaced file once', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const dir = path.join(userData, 'themes');
  const first = createThemeCssStore({ userData });
  const saved = await first.save({ themeId: 'dark', name: 'Alpha', css: ':root { --accent: #ff0000; }' });
  const total = fs.statSync(path.join(dir, saved.file)).size;
  const store = createThemeCssStore({ userData, maxTotalBytes: total });
  const renamed = await store.rename({ themeId: 'dark', file: saved.file, name: 'Bravo' });
  assert.equal(renamed.name, 'Bravo');
  assert.notEqual(renamed.file, saved.file);
  assert.equal(fs.existsSync(path.join(dir, saved.file)), false);
});

test('an old profile without snippets still counts kept local snippets in the budget', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const dir = path.join(userData, 'themes');
  await fsp.mkdir(dir, { recursive: true });
  const { serializeThemeCssFile } = require('../dist/src/shared/theme-css.js');
  await fsp.writeFile(
    path.join(dir, 'dark-big.css'),
    serializeThemeCssFile('Dark big', 'dark', `:root { --accent: #ff0000; }${' '.repeat(1800)}`, true),
    'utf8',
  );
  const service = createThemeService({ userData, maxTotalBytes: 2000 });
  await service.start();
  await assert.rejects(
    service.replaceThemes([{ id: 'user-new', document: themeDoc(1, { name: 'New' }) }]),
    (err) => err.code === 'TOTAL_TOO_LARGE' && /CSS snippets/i.test(err.message),
  );
  assert.equal(service.getTheme('user-new'), null);
  assert.equal(fs.existsSync(path.join(dir, 'dark-big.css')), true);
  await service.stop();
});

test('upgrading a loose theme over an ignored same-id folder clears stale theme CSS', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  await fsp.mkdir(path.join(themesDir, 'user-x'), { recursive: true });
  await fsp.writeFile(path.join(themesDir, 'user-x.sbtheme'), JSON.stringify(themeDoc(1)), 'utf8');
  await fsp.writeFile(
    path.join(themesDir, 'user-x', 'theme.json'),
    format.serializeThemeDocument(themeDoc(2, { name: 'Stale folder' })),
    'utf8',
  );
  await fsp.writeFile(path.join(themesDir, 'user-x', 'theme.css'), CSS_PINK, 'utf8');
  await fsp.writeFile(path.join(themesDir, 'user-x', 'theme.css.bak'), CSS_PINK, 'utf8');
  const service = createThemeService({ userData });
  await service.start();
  const importPath = path.join(root, 'replace.sbtheme');
  await fsp.writeFile(
    importPath,
    format.serializeThemeFile(themeDoc(2, { name: 'Upgraded' }), CSS_BG, { id: 'user-x' }),
    'utf8',
  );
  const imported = await service.importTheme(importPath, { resolution: 'replace' });
  assert.equal(imported.id, 'user-x');
  assert.equal(imported.name, 'Upgraded');
  assert.equal(imported.themeCss, CSS_BG);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-x', 'theme.css'), 'utf8'), CSS_BG);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-x', 'theme.css.bak')), false);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-x.sbtheme')), false);
  await service.stop();
});
