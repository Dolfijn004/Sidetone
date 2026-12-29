// Complete .sbtheme files: one export carries colours, theme.css and all CSS
// snippets with their Use my CSS on/off state. Import asks Replace existing
// theme or Add as a copy on a name/id clash, stays atomic on failure and keeps
// old files working.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { createThemeService } = require('../dist/electron/theme-service.js');
const { createThemeManager, ThemeManagementError } = require('../dist/electron/theme-management.js');
const format = require('../dist/src/shared/theme-format.js');
const cssShared = require('../dist/src/shared/theme-css.js');
const { THEMES } = require('../dist/src/shared/themes.js');

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const CORE = Object.fromEntries(
  ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3', '--text', '--muted', '--line', '--accent', '--accent-soft', '--accent-text', '--danger', '--danger-soft', '--ok', '--ok-soft', '--warn'].map(
    (token) => [token, THEMES[0].tokens[token]],
  ),
);

const CSS_THEME = ':root {\n  --accent: #123456;\n}\n';
const CSS_THEME_NEXT = ':root {\n  --accent: #654321;\n}\n';
const CSS_ON = ':root {\n  --ok: #00aa88;\n}\n';
const CSS_OFF = ':root {\n  --warn: #ffaa00;\n}\n';
const CSS_OLD = ':root {\n  --accent: #111111;\n}\n';

function themeDoc(version = 2, overrides = {}) {
  const { tokens, ...rest } = overrides;
  return {
    format: 'sidetone-theme',
    version,
    name: 'Harbor',
    description: 'Harbour dusk colours.',
    base: 'dark',
    ...rest,
    tokens: { ...CORE, ...(tokens ?? {}) },
  };
}

function snippet(name, css, enabled = true) {
  return { name, css, enabled };
}

async function writeFolderTheme(themesDir, id, doc, css) {
  const folder = path.join(themesDir, id);
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, 'theme.json'), format.serializeThemeDocument(doc), 'utf8');
  if (css !== undefined) await fsp.writeFile(path.join(folder, 'theme.css'), css, 'utf8');
}

async function writeSnippetFile(themesDir, file, name, themeId, css, enabled = true) {
  await fsp.mkdir(themesDir, { recursive: true });
  await fsp.writeFile(
    path.join(themesDir, file),
    cssShared.serializeThemeCssFile(name, themeId, css, enabled),
    'utf8',
  );
}

async function writePortable(file, doc, css, snippets, id) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const text = format.serializeThemeFile(doc, css ?? null, {
    ...(id ? { id } : {}),
    ...(snippets ? { snippets } : {}),
  });
  await fsp.writeFile(file, text, 'utf8');
  return file;
}

async function setupEnv({ folders = [], files = [], snippets = [], serviceOptions = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-complete-'));
  roots.push(root);
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  await fsp.mkdir(themesDir, { recursive: true });
  for (const [id, doc, css] of folders) await writeFolderTheme(themesDir, id, doc, css);
  for (const [id, doc] of files) {
    await fsp.writeFile(path.join(themesDir, `${id}.sbtheme`), format.serializeThemeDocument(doc), 'utf8');
  }
  for (const [file, name, themeId, css, enabled] of snippets) {
    await writeSnippetFile(themesDir, file, name, themeId, css, enabled);
  }
  const logs = [];
  const service = createThemeService({ userData, log: (line) => logs.push(line), ...serviceOptions });
  await service.start();
  const library = { version: 1, sounds: [], scenes: [], tags: [], settings: { themeId: 'dark' } };
  const windowThemes = [];
  const manager = createThemeManager({
    service,
    getLibrary: () => library,
    persist: async () => [],
    setWindowTheme: (id) => windowThemes.push(id),
    log: (line) => logs.push(line),
  });
  return { root, userData, themesDir, logs, service, library, manager, windowThemes };
}

function isManagementError(code, pattern) {
  return (err) => {
    assert.ok(err instanceof ThemeManagementError, `expected ThemeManagementError, got ${err}`);
    assert.equal(err.code, code);
    if (pattern) assert.match(err.message, pattern);
    return true;
  };
}

async function snapshotTree(dir) {
  const entries = [];
  async function walk(current, rel) {
    let list;
    try {
      list = await fsp.readdir(current, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of list.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        entries.push({ path: nextRel, kind: 'dir' });
        await walk(full, nextRel);
      } else if (entry.isFile()) {
        entries.push({ path: nextRel, kind: 'file', data: (await fsp.readFile(full)).toString('base64') });
      }
    }
  }
  await walk(dir, '');
  return entries;
}

async function snippetsFor(env, themeId) {
  const list = await fsp.readdir(env.themesDir, { withFileTypes: true });
  const result = [];
  for (const entry of list) {
    if (!entry.isFile() || !entry.name.endsWith('.css')) continue;
    const text = await fsp.readFile(path.join(env.themesDir, entry.name), 'utf8');
    const parsed = cssShared.parseThemeCssFile(text);
    if (parsed?.themeId !== themeId) continue;
    result.push({ file: entry.name, ...parsed });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

test('one export carries colours, theme.css and all snippets with on/off state, and imports the same theme', async () => {
  const env = await setupEnv({
    folders: [['user-harbor', themeDoc(2, { tokens: { '--accent': '#d97757' } }), CSS_THEME]],
    snippets: [
      ['neon-glow.css', 'Neon Glow', 'user-harbor', CSS_ON, true],
      ['quiet-glow.css', 'Quiet Glow', 'user-harbor', CSS_OFF, false],
      ['dark-amber.css', 'Dark Amber', 'dark', CSS_OLD, false],
    ],
  });
  const out = path.join(env.root, 'exports');
  const exported = await env.manager.exportTheme('user-harbor', path.join(out, 'Harbor.sbtheme'));
  const parsed = JSON.parse(await fsp.readFile(exported.path, 'utf8'));
  assert.equal(parsed.format, 'sidetone-theme');
  assert.equal(parsed.version, 2, 'complete exports stay on existing format version 2');
  assert.equal(parsed.id, 'user-harbor');
  assert.equal(parsed.name, 'Harbor');
  assert.equal(parsed.description, 'Harbour dusk colours.');
  assert.equal(parsed.base, 'dark');
  assert.equal(parsed.tokens['--accent'], '#d97757');
  assert.equal(parsed.tokens['--font-ui'], undefined, 'fonts are never exported');
  assert.equal(parsed.css, CSS_THEME);
  assert.deepEqual(parsed.snippets, [
    snippet('Neon Glow', CSS_ON, true),
    snippet('Quiet Glow', CSS_OFF, false),
  ]);
  assert.equal(parsed.snippets.length, 2, 'snippets of other themes are not exported');

  // The receiver has its own built-in Dark snippet off. Import must not touch it
  // or switch its Use my CSS state on.
  const fresh = await setupEnv({
    snippets: [['receiver-dark.css', 'Receiver Dark', 'dark', CSS_OLD, false]],
  });
  const receiverBefore = await fsp.readFile(path.join(fresh.themesDir, 'receiver-dark.css'), 'utf8');
  const imported = await fresh.manager.importTheme(exported.path);
  assert.equal(imported.id, 'user-harbor');
  assert.equal(imported.name, 'Harbor');
  assert.equal(imported.snippetCount, 2);
  assert.equal(imported.resolution, 'added');
  assert.equal(fresh.library.settings.themeId, 'dark', 'import does not change the active theme');
  assert.deepEqual(fresh.windowThemes, [], 'import does not swap the receiver theme');
  assert.equal(
    await fsp.readFile(path.join(fresh.themesDir, 'receiver-dark.css'), 'utf8'),
    receiverBefore,
    'the receiver built-in Dark snippet is unchanged',
  );
  assert.deepEqual(
    (await snippetsFor(fresh, 'dark')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [{ name: 'Receiver Dark', enabled: false }],
  );

  const theme = fresh.service.getTheme('user-harbor');
  assert.equal(theme.formatVersion, 2);
  assert.equal(theme.description, 'Harbour dusk colours.');
  assert.equal(theme.tokens['--accent'], '#d97757');
  assert.equal(theme.themeCss, CSS_THEME);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, 'user-harbor', 'theme.json')), true);
  assert.equal(await fsp.readFile(path.join(fresh.themesDir, 'user-harbor', 'theme.css'), 'utf8'), CSS_THEME);
  const snippets = await snippetsFor(fresh, 'user-harbor');
  assert.deepEqual(
    snippets.map((entry) => ({ name: entry.name, css: entry.css, enabled: entry.enabled })),
    [
      { name: 'Neon Glow', css: CSS_ON, enabled: true },
      { name: 'Quiet Glow', css: CSS_OFF, enabled: false },
    ],
  );
  assert.ok(snippets.every((entry) => entry.file !== 'receiver-dark.css'));
});

test('Use my CSS state from a built-in theme travels to the imported copy without touching the receiver built-in', async () => {
  const env = await setupEnv({
    snippets: [['maker-amber.css', 'Maker Amber', 'dark', CSS_ON, false]],
  });
  const out = path.join(env.root, 'exports');
  const exported = await env.manager.exportTheme('dark', path.join(out, 'Dark.sbtheme'));
  const parsed = JSON.parse(await fsp.readFile(exported.path, 'utf8'));
  assert.equal(parsed.id, 'dark');
  assert.deepEqual(parsed.snippets, [snippet('Maker Amber', CSS_ON, false)]);

  const fresh = await setupEnv({
    snippets: [['receiver-on.css', 'Receiver On', 'dark', CSS_OFF, true]],
  });
  const receiverBefore = await fsp.readFile(path.join(fresh.themesDir, 'receiver-on.css'), 'utf8');
  const imported = await fresh.manager.importTheme(exported.path);
  assert.equal(imported.id, 'user-dark');
  assert.equal(imported.snippetCount, 1);
  assert.equal(await fsp.readFile(path.join(fresh.themesDir, 'receiver-on.css'), 'utf8'), receiverBefore);
  assert.deepEqual(
    (await snippetsFor(fresh, 'dark')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [{ name: 'Receiver On', enabled: true }],
    'the receiver built-in keeps its own on state',
  );
  assert.deepEqual(
    (await snippetsFor(fresh, 'user-dark')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [{ name: 'Maker Amber', enabled: false }],
    'the imported copy keeps the exported off state on its own theme id',
  );
});

test('an older export without snippets or id still imports directly without a choice', async () => {
  const env = await setupEnv();
  const oldV1 = path.join(env.root, 'old-v1.sbtheme');
  await fsp.writeFile(oldV1, JSON.stringify(themeDoc(1, { tokens: { '--accent': '#334455' } })), 'utf8');
  const inspection = await env.manager.inspectThemeImport(oldV1);
  assert.equal(inspection.conflict, null);
  assert.equal(inspection.snippetCount, 0);
  const imported = await env.manager.importTheme(oldV1);
  assert.equal(imported.id, 'user-harbor');
  assert.equal(imported.snippetCount, 0);
  assert.equal(imported.resolution, 'added');
  assert.equal(env.service.getTheme('user-harbor').formatVersion, 1);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-harbor.sbtheme')), true);

  const oldV2 = path.join(env.root, 'old-v2.sbtheme');
  await fsp.writeFile(
    oldV2,
    JSON.stringify({ ...themeDoc(2, { name: 'Old v2' }), css: CSS_THEME }),
    'utf8',
  );
  const oldResult = await env.manager.importTheme(oldV2);
  assert.equal(oldResult.id, 'user-old-v2');
  assert.equal(oldResult.snippetCount, 0);
  assert.equal(env.service.getTheme('user-old-v2').themeCss, CSS_THEME);
});

test('Replace existing theme updates colours, theme.css and snippets and removes snippets missing from the file', async () => {
  const env = await setupEnv({
    folders: [
      ['user-harbor', themeDoc(2, { description: 'Old Harbor.', tokens: { '--accent': '#111111' } }), CSS_OLD],
      ['user-keep', themeDoc(2, { name: 'Keep', tokens: { '--accent': '#224466' } }), CSS_THEME],
    ],
    snippets: [
      ['old-one.css', 'Old One', 'user-harbor', CSS_OLD, true],
      ['old-two.css', 'Old Two', 'user-harbor', CSS_OFF, false],
      ['keep.css', 'Keep Snippet', 'user-keep', CSS_ON, true],
    ],
  });
  const keepThemeBefore = await fsp.readFile(path.join(env.themesDir, 'user-keep', 'theme.json'), 'utf8');
  const keepSnippetBefore = await fsp.readFile(path.join(env.themesDir, 'keep.css'), 'utf8');

  const file = await writePortable(
    path.join(env.root, 'Harbor-new.sbtheme'),
    themeDoc(2, { description: 'New Harbor.', tokens: { '--accent': '#d97757' } }),
    CSS_THEME,
    [snippet('New Two', CSS_OFF, false), snippet('New One', CSS_ON, true)],
    'user-harbor',
  );
  const inspection = await env.manager.inspectThemeImport(file);
  assert.deepEqual(inspection.conflict, {
    importedName: 'Harbor',
    importedId: 'user-harbor',
    existingId: 'user-harbor',
    existingName: 'Harbor',
    idConflict: true,
    nameConflict: true,
    suggestedName: 'Harbor (2)',
    snippetCount: 2,
  });

  const replaced = await env.manager.importTheme(file, { resolution: 'replace' });
  assert.equal(replaced.id, 'user-harbor');
  assert.equal(replaced.name, 'Harbor');
  assert.equal(replaced.snippetCount, 2);
  assert.equal(replaced.resolution, 'replaced');
  const theme = env.service.getTheme('user-harbor');
  assert.equal(theme.description, 'New Harbor.');
  assert.equal(theme.tokens['--accent'], '#d97757');
  assert.equal(theme.themeCss, CSS_THEME);
  const snippets = await snippetsFor(env, 'user-harbor');
  assert.deepEqual(
    snippets.map((entry) => ({ name: entry.name, css: entry.css, enabled: entry.enabled })),
    [
      { name: 'New One', css: CSS_ON, enabled: true },
      { name: 'New Two', css: CSS_OFF, enabled: false },
    ],
  );
  assert.equal(fs.existsSync(path.join(env.themesDir, 'old-one.css')), false, 'removed snippet Old One is gone');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'old-two.css')), false, 'removed snippet Old Two is gone');
  assert.equal(await fsp.readFile(path.join(env.themesDir, 'user-keep', 'theme.json'), 'utf8'), keepThemeBefore);
  assert.equal(await fsp.readFile(path.join(env.themesDir, 'keep.css'), 'utf8'), keepSnippetBefore);

  // A same-id clash with a different name replaces by id and updates the name.
  // The file has no snippets, so the existing Keep snippet must be removed too.
  const renamedFile = await writePortable(
    path.join(env.root, 'Keep-renamed.sbtheme'),
    themeDoc(2, { name: 'Keep Renamed', tokens: { '--accent': '#336699' } }),
    null,
    undefined,
    'user-keep',
  );
  const idInspection = await env.manager.inspectThemeImport(renamedFile);
  assert.equal(idInspection.conflict.existingId, 'user-keep');
  assert.equal(idInspection.conflict.idConflict, true);
  assert.equal(idInspection.conflict.nameConflict, false);
  assert.equal(idInspection.conflict.suggestedName, 'Keep Renamed');
  const idReplaced = await env.manager.importTheme(renamedFile, 'replace');
  assert.equal(idReplaced.id, 'user-keep');
  assert.equal(idReplaced.name, 'Keep Renamed');
  assert.equal(idReplaced.snippetCount, 0);
  assert.equal(env.service.getTheme('user-keep').name, 'Keep Renamed');
  assert.equal(env.service.getTheme('user-keep').themeCss, undefined, 'theme.css missing from the file is removed');
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-keep', 'theme.css')), false);
  assert.deepEqual(await snippetsFor(env, 'user-keep'), []);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'keep.css')), false);
  assert.equal(env.service.getTheme('user-harbor').tokens['--accent'], '#d97757', 'Harbor stays untouched');
});

test('Replace existing loose version 1 theme with a complete file upgrades it atomically', async () => {
  const env = await setupEnv({
    files: [['user-legacy', themeDoc(1, { name: 'Legacy', tokens: { '--accent': '#111111' } })]],
    snippets: [['legacy-old.css', 'Legacy Old', 'user-legacy', CSS_OLD, false]],
  });
  const file = await writePortable(
    path.join(env.root, 'Legacy.sbtheme'),
    themeDoc(2, { name: 'Legacy', tokens: { '--accent': '#d97757' } }),
    CSS_THEME,
    [snippet('Legacy New', CSS_ON, true)],
    'user-legacy',
  );
  const replaced = await env.manager.importTheme(file, { resolution: 'replace' });
  assert.equal(replaced.id, 'user-legacy');
  assert.equal(replaced.snippetCount, 1);
  assert.equal(env.service.getTheme('user-legacy').formatVersion, 2);
  assert.equal(env.service.getTheme('user-legacy').themeCss, CSS_THEME);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-legacy.sbtheme')), false);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-legacy', 'theme.json')), true);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'legacy-old.css')), false);
  assert.deepEqual(
    (await snippetsFor(env, 'user-legacy')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [{ name: 'Legacy New', enabled: true }],
  );
});

test('Add as a copy makes a free user id and name without touching the existing theme', async () => {
  const env = await setupEnv({
    folders: [['user-harbor', themeDoc(2, { tokens: { '--accent': '#111111' } }), CSS_OLD]],
    snippets: [['old.css', 'Old Harbor Snippet', 'user-harbor', CSS_OLD, true]],
  });
  const before = await snapshotTree(env.themesDir);
  const file = await writePortable(
    path.join(env.root, 'Harbor.sbtheme'),
    themeDoc(2, { description: 'Copy Harbor.', tokens: { '--accent': '#d97757' } }),
    CSS_THEME,
    [snippet('Copy One', CSS_ON, true), snippet('Copy Two', CSS_OFF, false)],
    'user-harbor',
  );
  const copy = await env.manager.importTheme(file, { resolution: 'copy' });
  assert.equal(copy.name, 'Harbor (2)');
  assert.equal(copy.id, 'user-harbor-2');
  assert.match(copy.id, /^user-/);
  assert.equal(copy.snippetCount, 2);
  assert.equal(copy.resolution, 'copied');
  assert.deepEqual(await snapshotTree(env.themesDir).then((tree) => tree.filter((entry) => !entry.path.startsWith('user-harbor-2') && !['copy-one.css', 'copy-two.css'].includes(entry.path))), before, 'the existing theme files and snippets stay byte-for-byte the same');
  assert.equal(env.service.getTheme('user-harbor').tokens['--accent'], '#111111');
  assert.equal(env.service.getTheme('user-harbor').themeCss, CSS_OLD);
  assert.deepEqual(
    (await snippetsFor(env, 'user-harbor')).map((entry) => entry.name),
    ['Old Harbor Snippet'],
  );
  assert.equal(env.service.getTheme('user-harbor-2').tokens['--accent'], '#d97757');
  assert.equal(env.service.getTheme('user-harbor-2').themeCss, CSS_THEME);
  assert.deepEqual(
    (await snippetsFor(env, 'user-harbor-2')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [
      { name: 'Copy One', enabled: true },
      { name: 'Copy Two', enabled: false },
    ],
  );

  const second = await env.manager.importTheme(file, 'copy');
  assert.equal(second.name, 'Harbor (3)');
  assert.equal(second.id, 'user-harbor-3');
  assert.equal(second.snippetCount, 2);
  assert.equal(second.resolution, 'copied');
  assert.equal(env.service.getTheme('user-harbor').tokens['--accent'], '#111111');
});

test('a failed import leaves the existing theme, backups and snippets exactly as they were', async () => {
  const env = await setupEnv({
    folders: [['user-harbor', themeDoc(2, { tokens: { '--accent': '#111111' } }), CSS_OLD]],
    snippets: [
      ['old-one.css', 'Old One', 'user-harbor', CSS_OLD, true],
      ['old-two.css', 'Old Two', 'user-harbor', CSS_OFF, false],
    ],
  });
  const before = await snapshotTree(env.themesDir);

  const badCss = path.join(env.root, 'bad-css.sbtheme');
  await fsp.writeFile(
    badCss,
    JSON.stringify({
      ...themeDoc(2),
      id: 'user-harbor',
      css: CSS_THEME,
      snippets: [snippet('Broken', 'body { color: red; }', true)],
    }),
    'utf8',
  );
  await assert.rejects(
    env.manager.importTheme(badCss, 'replace'),
    isManagementError('INVALID_THEME_FILE', /CSS snippet "Broken" is not valid|CSS|root/i),
  );
  assert.deepEqual(await snapshotTree(env.themesDir), before, 'validation failure writes nothing');

  // Snippet write failure: a directory blocks the new snippet target name.
  const blockedSnippet = path.join(env.themesDir, 'blocked.css');
  await fsp.mkdir(blockedSnippet);
  const snippetFailFile = await writePortable(
    path.join(env.root, 'snippet-fail.sbtheme'),
    themeDoc(2, { tokens: { '--accent': '#222222' } }),
    CSS_THEME,
    [snippet('Blocked', CSS_ON, true)],
    'user-harbor',
  );
  await assert.rejects(
    env.manager.importTheme(snippetFailFile, 'replace'),
    isManagementError('THEME_IO', /Could not store CSS snippets|left unchanged/i),
  );
  await fsp.rm(blockedSnippet, { recursive: true, force: true });
  assert.deepEqual(await snapshotTree(env.themesDir), before, 'failed snippet write restores the old files');

  // Theme write failure after snippets were staged: a directory blocks theme.json.bak.
  const blockedBackup = path.join(env.themesDir, 'user-harbor', 'theme.json.bak');
  await fsp.mkdir(blockedBackup);
  const themeFailFile = await writePortable(
    path.join(env.root, 'theme-fail.sbtheme'),
    themeDoc(2, { description: 'Should not stay.', tokens: { '--accent': '#333333' } }),
    CSS_THEME_NEXT,
    [snippet('New After Save', CSS_ON, true)],
    'user-harbor',
  );
  await assert.rejects(
    env.manager.importTheme(themeFailFile, 'replace'),
    isManagementError('THEME_IO', /Could not store theme|left unchanged/i),
  );
  await fsp.rm(blockedBackup, { recursive: true, force: true });
  assert.deepEqual(
    await snapshotTree(env.themesDir),
    before,
    'a failed theme write removes the new snippets and restores the old theme and snippets',
  );
  assert.equal(env.service.getTheme('user-harbor').description, 'Harbour dusk colours.');
  assert.equal(env.service.getTheme('user-harbor').tokens['--accent'], '#111111');
  assert.equal(env.service.getTheme('user-harbor').themeCss, CSS_OLD);
  assert.deepEqual(
    (await snippetsFor(env, 'user-harbor')).map((entry) => ({ name: entry.name, enabled: entry.enabled })),
    [
      { name: 'Old One', enabled: true },
      { name: 'Old Two', enabled: false },
    ],
  );
  const leftovers = fs.readdirSync(env.themesDir).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'no temporary files are left behind');
});

test('snippet count, per-snippet size, theme count and total storage limits refuse in English', async () => {
  const env = await setupEnv();
  const many = Array.from({ length: 21 }, (_, index) => snippet(`Snippet ${index + 1}`, CSS_ON, index % 2 === 0));
  const manyFile = path.join(env.root, 'too-many-snippets.sbtheme');
  await fsp.writeFile(
    manyFile,
    JSON.stringify({ ...themeDoc(2, { name: 'Many' }), id: 'user-many', snippets: many }),
    'utf8',
  );
  await assert.rejects(
    env.manager.importTheme(manyFile),
    isManagementError('INVALID_THEME_FILE', /too many CSS snippets.*at most 20/i),
  );
  assert.deepEqual(await env.manager.inspectThemeImport(manyFile).catch((err) => err.code), 'INVALID_THEME_FILE');
  assert.deepEqual(fs.readdirSync(env.themesDir).filter((name) => name.endsWith('.sbtheme')), []);

  const twenty = many.slice(0, 20);
  const twentyFile = path.join(env.root, 'twenty-snippets.sbtheme');
  await fsp.writeFile(
    twentyFile,
    JSON.stringify({ ...themeDoc(2, { name: 'Twenty' }), id: 'user-twenty', snippets: twenty }),
    'utf8',
  );
  const twentyResult = await env.manager.importTheme(twentyFile);
  assert.equal(twentyResult.snippetCount, 20, 'exactly 20 snippets are accepted');
  assert.equal((await snippetsFor(env, 'user-twenty')).length, 20);

  const hugeCss = `:root { --accent: #ffffff; }\n${' '.repeat(64 * 1024)}`;
  const hugeFile = path.join(env.root, 'huge-snippet.sbtheme');
  await fsp.writeFile(
    hugeFile,
    JSON.stringify({
      ...themeDoc(2, { name: 'Huge' }),
      id: 'user-huge',
      snippets: [snippet('Huge', hugeCss, true)],
    }),
    'utf8',
  );
  await assert.rejects(
    env.manager.importTheme(hugeFile),
    isManagementError('INVALID_THEME_FILE', /Huge.*too large.*64 KB|64 KB.*snippet/i),
  );
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-huge')), false);
  assert.equal(fs.existsSync(path.join(env.themesDir, 'user-huge.sbtheme')), false);

  const oneEnv = await setupEnv({ serviceOptions: { maxThemes: 1 } });
  const first = await writePortable(
    path.join(oneEnv.root, 'One.sbtheme'),
    themeDoc(2, { name: 'One' }),
    null,
    undefined,
    'user-one',
  );
  const second = await writePortable(
    path.join(oneEnv.root, 'Two.sbtheme'),
    themeDoc(2, { name: 'Two', tokens: { '--accent': '#00a86b' } }),
    null,
    undefined,
    'user-two',
  );
  await oneEnv.manager.importTheme(first);
  await assert.rejects(
    oneEnv.manager.importTheme(second),
    isManagementError('THEME_IO', /Theme limit reached.*at most 200/),
  );
  assert.deepEqual((await oneEnv.manager.listThemes()).filter((theme) => theme.source === 'user').map((theme) => theme.name), ['One']);

  // A small test budget stands in for the 5 MB combined theme + snippet limit.
  const totalEnv = await setupEnv({
    folders: [['user-harbor', themeDoc(2, { tokens: { '--accent': '#111111' } }), CSS_OLD]],
    snippets: [['old.css', 'Old One', 'user-harbor', CSS_OLD, true]],
    serviceOptions: { maxTotalBytes: 4000 },
  });
  const totalBefore = await snapshotTree(totalEnv.themesDir);
  const largeSnippetCss = `:root { --accent: #ffffff; }\n${' '.repeat(1800)}`;
  const largeFile = await writePortable(
    path.join(totalEnv.root, 'too-large.sbtheme'),
    themeDoc(2, { tokens: { '--accent': '#222222' } }),
    CSS_THEME_NEXT,
    [
      snippet('Large One', largeSnippetCss, true),
      snippet('Large Two', largeSnippetCss, false),
    ],
    'user-harbor',
  );
  await assert.rejects(
    totalEnv.manager.importTheme(largeFile, 'replace'),
    isManagementError('THEME_IO', /Theme storage is full.*5 MB.*backups and CSS snippets/),
  );
  assert.deepEqual(await snapshotTree(totalEnv.themesDir), totalBefore, 'total-limit failure writes nothing');
});

test('twenty snippets of exactly 64 KB with escaped newlines round-trip export and import', async () => {
  const env = await setupEnv();
  const prefix = ':root { --accent: #123456; }\n/*';
  const suffix = '*/';
  const newlineCount = 64 * 1024 - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
  const maxCss = `${prefix}${'\n'.repeat(newlineCount)}${suffix}`;
  assert.equal(Buffer.byteLength(maxCss), 64 * 1024, 'each snippet CSS is exactly 64 KB');
  const snippets = Array.from({ length: 20 }, (_, index) =>
    snippet(`Max Snippet ${String(index + 1).padStart(2, '0')}`, maxCss, index % 2 === 0),
  );
  const source = await writePortable(
    path.join(env.root, 'Full.sbtheme'),
    themeDoc(2, { name: 'Full' }),
    CSS_THEME,
    snippets,
    'user-full',
  );
  const imported = await env.manager.importTheme(source);
  assert.equal(imported.snippetCount, 20);
  const exported = await env.manager.exportTheme(imported.id, path.join(env.root, 'Full-export.sbtheme'));
  const exportedSize = fs.statSync(exported.path).size;
  assert.ok(exportedSize > 20 * 64 * 1024, 'escaped newlines make the portable file larger than the raw snippets');
  assert.ok(exportedSize <= format.MAX_THEME_PORTABLE_BYTES, 'the full valid theme fits the portable limit');

  const dest = await setupEnv();
  const reimported = await dest.manager.importTheme(exported.path);
  assert.equal(reimported.snippetCount, 20);
  assert.equal(reimported.name, 'Full');
  const files = await snippetsFor(dest, reimported.id);
  assert.equal(files.length, 20);
  for (const [index, file] of files.entries()) {
    assert.equal(file.name, `Max Snippet ${String(index + 1).padStart(2, '0')}`);
    // Import and export normalise multiple enabled snippets to one active.
    assert.equal(file.enabled, index === 0);
    assert.equal(Buffer.byteLength(file.css), 64 * 1024);
    assert.equal(file.css, maxCss);
  }
});
