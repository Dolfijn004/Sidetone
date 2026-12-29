// Colour-only custom CSS snippets: validation, loose .css files, metadata names,
// limits, load rejection and cleanup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const {
  MAX_THEME_CSS_BYTES,
  ThemeCssError,
  isSnippetFileName,
  normalizeThemeCssText,
  parseThemeCssFile,
  serializeThemeCssFile,
  themeCssFileStem,
  validateSnippetName,
  validateThemeCss,
} = require('../dist/src/shared/theme-css.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const { createThemeService } = require('../dist/electron/theme-service.js');
const { THEMES } = require('../dist/src/shared/themes.js');

const roots = [];
after(async () => {
  for (const root of roots) await fsp.rm(root, { recursive: true, force: true });
});

async function tempStore(options = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-css-'));
  roots.push(root);
  const logs = [];
  const store = createThemeCssStore({ userData: root, log: (line) => logs.push(line), ...options });
  const dir = path.join(root, 'themes');
  return { root, dir, store, logs };
}

const CORE = Object.fromEntries(
  ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3', '--text', '--muted', '--line', '--accent', '--accent-soft', '--accent-text', '--danger', '--danger-soft', '--ok', '--ok-soft', '--warn'].map(
    (token) => [token, THEMES[0].tokens[token]],
  ),
);

test('validation accepts :root colour variables with comments and colour functions', () => {
  const samples = [
    ':root { --accent: #ff0000; }',
    '/* Heading */\n:root {\n  --bg: rgb(10, 20, 30);\n  --text: color-mix(in srgb, var(--accent) 40%, #ffffff);\n  --ok: rebeccapurple;\n}\n:root { --danger: #f008; }',
    '/* only a comment */',
    ':root {\n  --accent: hsl(250 70% 60% / 0.8);\n  --muted: transparent;\n  --sidebar: currentColor;\n}',
    '',
  ];
  for (const css of samples) {
    assert.equal(validateThemeCss(css), css);
  }
});

test('validation rejects layout, at-rules, urls, content, expression, !important and unknown tokens', () => {
  const bad = [
    ['body { background: red; }', /:root/],
    [':root { background: #fff; }', /custom properties|Layout/i],
    [':root { --bg: url(https://example.com/x.png); }', /url\(\)/i],
    [':root { --bg: red !important; }', /!important/i],
    [':root { --bg: expression(alert(1)); }', /expression/i],
    [':root { --bg: content; }', /content/i],
    [':root { --bg: "red"; }', /Quotes/i],
    ['@import url("https://example.com/x.css");', /At-rules/i],
    [':root { --font-ui: "Segoe UI"; }', /Unknown colour token|Quotes/i],
    [':root { --not-a-token: #fff; }', /Unknown colour token/i],
    [':root { --bg: 10px; }', /colour value/i],
    [':root { --bg: #12; }', /valid hex|colour/i],
    [':root { --bg: #fff }', /semicolon/i],
    [':root { --bg: #fff;', /not closed/i],
    ['/* unclosed', /not closed/i],
    [':root { --bg: var(--not-like this); }', /var\(\)|colour/i],
    [':root { --bg: var(--font-ui); }', /colour token/i],
    [':root { --bg: var(--accent, none); }', /not a colour/i],
    [':root { --bg: rgb(1 2 3 // comment); }', /comments/i],
    [':root { --bg: calc(1px + 2px); }', /function .*calc|allowed/i],
    [':root { --bg: #fff; }\n:root { color: red; }', /custom properties|Only :root/i],
    ['/* comment */ .x { --bg: #fff; }', /:root/],
  ];
  for (const [css, pattern] of bad) {
    assert.throws(
      () => validateThemeCss(css),
      (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && pattern.test(err.message),
      css,
    );
  }
  assert.throws(
    () => validateThemeCss(`:root { --bg: ${'#fff '.repeat(14000)}; }`),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
  );
});

test('snippet names, file names and the metadata header keep the display name', () => {
  assert.equal(themeCssFileStem('Neon Glow'), 'neon-glow');
  assert.equal(themeCssFileStem('Café déjà vu'), 'cafe-deja-vu');
  assert.equal(themeCssFileStem('...'), 'snippet');
  assert.equal(themeCssFileStem('CON'), 'con-css');
  assert.equal(validateSnippetName('  Neon Glow  '), 'Neon Glow');
  assert.throws(() => validateSnippetName(''), /Enter a snippet name/);
  assert.throws(() => validateSnippetName('x'.repeat(61)), /at most 60/);
  assert.throws(() => validateSnippetName('bad */ name'), /plain text/i);
  assert.equal(isSnippetFileName('neon.css'), true);
  assert.equal(isSnippetFileName('../neon.css'), false);
  assert.equal(isSnippetFileName('folder/neon.css'), false);
  assert.equal(isSnippetFileName('neon.sbtheme'), false);
  const text = serializeThemeCssFile('Neon Glow', 'dark', ':root { --accent: #ff0000; }');
  const parsed = parseThemeCssFile(text);
  assert.deepEqual(parsed, {
    name: 'Neon Glow',
    themeId: 'dark',
    enabled: true,
    css: ':root { --accent: #ff0000; }',
    legacy: false,
  });
  assert.equal(parseThemeCssFile(':root { --accent: #ff0000; }'), null);
  assert.equal(normalizeThemeCssText(':root {\r\n  --accent: #ff0000;\r\n}\r'), ':root {\n  --accent: #ff0000;\n}\n');
});

test('snippets are loose .css files linked to one theme and built-in themes can have them', async () => {
  const { dir, store } = await tempStore();
  const css = ':root {\n  --accent: #ff0000;\n  /* warm */\n}';
  const saved = await store.save({ themeId: 'dark', name: 'Neon Glow', css });
  assert.equal(saved.file, 'neon-glow.css');
  assert.equal(saved.name, 'Neon Glow');
  assert.equal(saved.themeId, 'dark');
  assert.equal(saved.css, css);
  const file = path.join(dir, 'neon-glow.css');
  const raw = await fsp.readFile(file, 'utf8');
  assert.match(raw, /^\/\* sidetone-snippet \{"name":"Neon Glow","theme":"dark"\} \*\/\n/);
  assert.ok(raw.endsWith(css));
  assert.deepEqual(
    (await fsp.readdir(dir)).filter((name) => name.endsWith('.css')),
    ['neon-glow.css'],
    'no extra index or sidecar files',
  );
  assert.equal((await store.list('dark')).snippets.length, 1);
  assert.equal((await store.list('dark')).activeFile, 'neon-glow.css');
  assert.equal((await store.list('light')).snippets.length, 0, 'built-in Light keeps its own list');
  assert.equal((await store.load('dark', 'neon-glow.css')).name, 'Neon Glow');
  await assert.rejects(
    () => store.load('light', 'neon-glow.css'),
    (err) => err instanceof ThemeCssError && /another theme|no Sidetone/i.test(err.message),
  );
});

test('editing CSS keeps the snippet name, also after the file name changed outside Sidetone', async () => {
  const { dir, store } = await tempStore();
  await store.save({ themeId: 'dark', name: 'Neon Glow', css: ':root { --accent: #ff0000; }' });
  // Rename the file on disk, as a user might do in Explorer.
  await fsp.rename(path.join(dir, 'neon-glow.css'), path.join(dir, 'renamed-by-hand.css'));
  const listed = await store.list('dark');
  assert.deepEqual(listed.snippets, [
    { file: 'renamed-by-hand.css', name: 'Neon Glow', themeId: 'dark', enabled: true },
  ]);
  const loaded = await store.load('dark', 'renamed-by-hand.css');
  assert.equal(loaded.name, 'Neon Glow');
  const nextCss = ':root { --accent: #00ff00; }';
  const saved = await store.save({
    themeId: 'dark',
    file: 'renamed-by-hand.css',
    name: 'Ignored new name',
    css: nextCss,
  });
  assert.equal(saved.file, 'renamed-by-hand.css');
  assert.equal(saved.name, 'Neon Glow');
  assert.equal(saved.css, nextCss);
  const raw = await fsp.readFile(path.join(dir, 'renamed-by-hand.css'), 'utf8');
  assert.match(raw, /"name":"Neon Glow"/);
  assert.ok(raw.endsWith(nextCss));
  assert.equal(fs.existsSync(path.join(dir, 'neon-glow.css')), false);
});

test('saving an externally renamed file without reload finds it and keeps the name', async () => {
  const { dir, store } = await tempStore();
  await store.save({ themeId: 'dark', name: 'Neon Glow', css: ':root { --accent: #ff0000; }' });
  await store.load('dark', 'neon-glow.css');
  await fsp.rename(path.join(dir, 'neon-glow.css'), path.join(dir, 'moved-by-hand.css'));
  const nextCss = ':root { --accent: #00ccff; }';
  const saved = await store.save({ themeId: 'dark', file: 'neon-glow.css', css: nextCss });
  assert.equal(saved.file, 'moved-by-hand.css');
  assert.equal(saved.name, 'Neon Glow');
  assert.equal(saved.css, nextCss);
  assert.match(await fsp.readFile(path.join(dir, 'moved-by-hand.css'), 'utf8'), /"name":"Neon Glow"/);
  assert.equal(fs.existsSync(path.join(dir, 'neon-glow.css')), false);
});

test('CRLF line endings are normalized on load and save so a snippet is not dirty', async () => {
  const { dir, store } = await tempStore();
  await store.save({ themeId: 'dark', name: 'Neon', css: ':root {\n  --accent: #ff0000;\n}\n' });
  const file = path.join(dir, 'neon.css');
  const lf = await fsp.readFile(file, 'utf8');
  await fsp.writeFile(file, lf.replace(/\n/g, '\r\n'), 'utf8');
  const loaded = await store.load('dark', 'neon.css');
  assert.equal(loaded.css, ':root {\n  --accent: #ff0000;\n}\n');
  assert.equal(loaded.css.includes('\r'), false);
  const saved = await store.save({ themeId: 'dark', file: 'neon.css', css: ':root {\r\n  --accent: #00ff00;\r\n}' });
  assert.equal(saved.css, ':root {\n  --accent: #00ff00;\n}');
  assert.equal((await fsp.readFile(file, 'utf8')).includes('\r'), false);
});

test('invalid CSS and validation errors leave the existing snippet untouched', async () => {
  const { dir, store } = await tempStore();
  const original = ':root { --accent: #ff0000; }';
  await store.save({ themeId: 'dark', name: 'Neon', css: original });
  const file = path.join(dir, 'neon.css');
  const before = await fsp.readFile(file, 'utf8');
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'neon.css', css: 'body { display: none; }' }),
    (err) => err instanceof ThemeCssError && /:root/.test(err.message),
  );
  assert.equal(await fsp.readFile(file, 'utf8'), before);
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'neon.css', css: `:root { --accent: ${'#fff '.repeat(14000)}; }` }),
    (err) => err instanceof ThemeCssError && /64 KB/.test(err.message),
  );
  assert.equal(await fsp.readFile(file, 'utf8'), before);
  // A bad file edited outside Sidetone is rejected on load with an English message
  // and is not overwritten or removed.
  await fsp.writeFile(file, serializeThemeCssFile('Neon', 'dark', 'body { display: none; }'));
  const badRaw = await fsp.readFile(file, 'utf8');
  await assert.rejects(
    () => store.load('dark', 'neon.css'),
    (err) => err instanceof ThemeCssError && /cannot be loaded/i.test(err.message) && /:root/.test(err.message),
  );
  assert.equal(await fsp.readFile(file, 'utf8'), badRaw);
  // A valid new save can repair that snippet while keeping its display name.
  const repaired = await store.save({ themeId: 'dark', file: 'neon.css', css: ':root { --accent: #0000ff; }' });
  assert.equal(repaired.name, 'Neon');
});

test('snippet limits, duplicate names and bad paths are refused in English', async () => {
  const { store } = await tempStore({ maxSnippets: 2 });
  await store.save({ themeId: 'dark', name: 'One', css: ':root { --accent: #ff0000; }' });
  await assert.rejects(
    () => store.save({ themeId: 'dark', name: 'one', css: ':root { --accent: #00ff00; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'DUPLICATE_NAME' && /already exists/i.test(err.message),
  );
  await store.save({ themeId: 'dark', name: 'Two', css: ':root { --accent: #00ff00; }' });
  await assert.rejects(
    () => store.save({ themeId: 'dark', name: 'Three', css: ':root { --accent: #0000ff; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'SNIPPET_LIMIT' && /at most 2/i.test(err.message),
  );
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: '../escape.css', css: ':root { --accent: #fff; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_FILE',
  );
  await assert.rejects(
    () => store.load('dark', '..\\escape.css'),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_FILE',
  );
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'missing.css', css: ':root { --accent: #fff; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'SNIPPET_NOT_FOUND',
  );
  await assert.rejects(
    () => store.rename({ themeId: 'dark', file: 'one.css', name: 'TWO' }),
    (err) => err instanceof ThemeCssError && err.code === 'DUPLICATE_NAME',
  );
});

test('rename updates name and file, delete removes the file and picks the next active snippet', async () => {
  const { dir, store } = await tempStore();
  await store.save({ themeId: 'user-sunset', name: 'First', css: ':root { --accent: #ff0000; }' });
  await store.save({ themeId: 'user-sunset', name: 'Second', css: ':root { --accent: #00ff00; }' });
  const renamed = await store.rename({ themeId: 'user-sunset', file: 'first.css', name: 'Warm Glow' });
  assert.equal(renamed.name, 'Warm Glow');
  assert.equal(renamed.file, 'warm-glow.css');
  assert.equal(renamed.css, ':root { --accent: #ff0000; }');
  assert.equal(fs.existsSync(path.join(dir, 'first.css')), false);
  assert.match(await fsp.readFile(path.join(dir, 'warm-glow.css'), 'utf8'), /"name":"Warm Glow"/);
  const afterRename = await store.load('user-sunset', 'warm-glow.css');
  assert.equal(afterRename.name, 'Warm Glow');
  const deleted = await store.remove({ themeId: 'user-sunset', file: 'warm-glow.css' });
  assert.equal(deleted.deletedFile, 'warm-glow.css');
  assert.equal(deleted.activeFile, 'second.css');
  assert.equal(fs.existsSync(path.join(dir, 'warm-glow.css')), false);
  assert.deepEqual(
    (await store.list('user-sunset')).snippets.map((snippet) => snippet.name),
    ['Second'],
  );
  await store.remove({ themeId: 'user-sunset', file: 'second.css' });
  assert.equal((await store.list('user-sunset')).snippets.length, 0);
  await assert.rejects(
    () => store.remove({ themeId: 'user-sunset', file: 'second.css' }),
    (err) => err instanceof ThemeCssError && err.code === 'SNIPPET_NOT_FOUND',
  );
});

test('deleteForTheme removes every loose snippet for that theme and keeps other themes', async () => {
  const { dir, store } = await tempStore();
  await store.save({ themeId: 'user-sunset', name: 'One', css: ':root { --accent: #ff0000; }' });
  await store.save({ themeId: 'user-sunset', name: 'Two', css: ':root { --accent: #00ff00; }' });
  await store.save({ themeId: 'dark', name: 'Default Glow', css: ':root { --accent: #0000ff; }' });
  const removed = await store.deleteForTheme('user-sunset');
  assert.equal(removed, 2);
  assert.deepEqual((await fsp.readdir(dir)).filter((name) => name.endsWith('.css')), ['default-glow.css']);
  assert.equal((await store.list('dark')).snippets.length, 1);
});

test('replaceThemes keeps loose .css snippets when .sbtheme files are restored from a profile', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-swap-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const cssStore = createThemeCssStore({ userData: root });
  await cssStore.save({ themeId: 'user-sunset', name: 'Neon', css: ':root { --accent: #ff0000; }' });
  const doc = {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    base: 'dark',
    tokens: { ...CORE },
  };
  const result = await service.replaceThemes([{ id: 'user-sunset', document: doc }]);
  await result.swap.commit();
  await service.stop();
  const listed = await cssStore.list('user-sunset');
  assert.deepEqual(listed.snippets, [
    { file: 'neon.css', name: 'Neon', themeId: 'user-sunset', enabled: true },
  ]);
  assert.match(await fsp.readFile(path.join(root, 'themes', 'neon.css'), 'utf8'), /Neon/);
  const themes = fs
    .readdirSync(path.join(root, 'themes'))
    .filter((name) => name.endsWith('.sbtheme') || name.endsWith('.css'))
    .sort();
  assert.deepEqual(themes, ['neon.css', 'user-sunset.sbtheme']);
});

test('deleting a custom theme removes its snippets directly in the theme service', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-delete-css-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const cssStore = createThemeCssStore({ userData: root });
  const doc = { format: 'sidetone-theme', version: 1, name: 'Sunset', base: 'dark', tokens: { ...CORE } };
  await service.saveTheme('user-sunset', doc);
  await cssStore.save({ themeId: 'user-sunset', name: 'One', css: ':root { --accent: #ff0000; }' });
  await cssStore.save({ themeId: 'user-sunset', name: 'Two', css: ':root { --accent: #00ff00; }' });
  await cssStore.save({ themeId: 'dark', name: 'Default Glow', css: ':root { --accent: #0000ff; }' });
  assert.equal(await service.deleteTheme('user-sunset'), true);
  assert.deepEqual(
    (await fsp.readdir(path.join(root, 'themes'))).filter((name) => name.endsWith('.css')),
    ['default-glow.css'],
  );
  await service.stop();
});

test('replaceThemes prunes snippets for removed custom themes and keeps built-in snippets', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-prune-css-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const cssStore = createThemeCssStore({ userData: root });
  const doc = { format: 'sidetone-theme', version: 1, name: 'Sunset', base: 'dark', tokens: { ...CORE } };
  await cssStore.save({ themeId: 'user-kept', name: 'Kept', css: ':root { --accent: #ff0000; }' });
  await cssStore.save({ themeId: 'user-removed', name: 'Removed', css: ':root { --accent: #00ff00; }' });
  await cssStore.save({ themeId: 'dark', name: 'Built-in Glow', css: ':root { --accent: #0000ff; }' });
  const result = await service.replaceThemes([{ id: 'user-kept', document: doc }]);
  await result.swap.commit();
  await service.stop();
  const files = (await fsp.readdir(path.join(root, 'themes'))).filter((name) => name.endsWith('.css')).sort();
  assert.deepEqual(files, ['built-in-glow.css', 'kept.css']);
  assert.equal((await cssStore.list('user-removed')).snippets.length, 0);
  assert.equal((await cssStore.list('dark')).snippets.length, 1);
});

test('only one snippet is active per theme, and existing multi-enabled files normalise on read', async () => {
  const { dir, store } = await tempStore();
  const cssA = ':root { --accent: #e0a84f; }';
  const cssB = ':root { --accent: #00a86b; }';
  await store.save({ themeId: 'dark', name: 'Amber', css: cssA });
  const glow = await store.save({ themeId: 'dark', name: 'Glow', css: cssB });
  assert.equal(glow.enabled, true);
  const afterSave = await store.list('dark');
  assert.equal(afterSave.snippets.find((snippet) => snippet.name === 'Amber')?.enabled, false, 'saving a new on snippet turns the old one off');
  assert.equal(afterSave.snippets.find((snippet) => snippet.name === 'Glow')?.enabled, true);
  assert.equal((await store.load('dark', 'amber.css')).css, cssA, 'the old snippet keeps its text');
  assert.equal(await store.activeCss('dark'), cssB);

  // An older profile or file pair with two enabled snippets normalises to one.
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'alpha.css'), serializeThemeCssFile('Alpha', 'dark', cssA), 'utf8');
  await fsp.writeFile(path.join(dir, 'beta.css'), serializeThemeCssFile('Beta', 'dark', cssB), 'utf8');
  const fresh = createThemeCssStore({ userData: path.dirname(dir) });
  const listed = await fresh.list('dark');
  assert.equal(listed.snippets.find((snippet) => snippet.file === 'alpha.css')?.enabled, true);
  assert.equal(listed.snippets.find((snippet) => snippet.file === 'beta.css')?.enabled, false, 'extra enabled snippets normalise off');
  assert.equal(await fresh.activeCss('dark'), cssA);
  assert.equal((await fresh.load('dark', 'beta.css')).css, cssB, 'normalising keeps every snippet text');
  assert.match(await fsp.readFile(path.join(dir, 'beta.css'), 'utf8'), /"enabled":false/);
  const again = createThemeCssStore({ userData: path.dirname(dir) });
  assert.equal((await again.list('dark')).snippets.filter((snippet) => snippet.enabled).length, 1);
  const switched = await again.setEnabled({ themeId: 'dark', file: 'beta.css', enabled: true });
  assert.equal(switched.enabled, true);
  assert.equal(await again.activeCss('dark'), cssB);
  const afterSwitch = await again.list('dark');
  assert.equal(afterSwitch.snippets.find((snippet) => snippet.file === 'alpha.css')?.enabled, false, 'setEnabled turns other snippets off');
  assert.equal((await again.load('dark', 'alpha.css')).css, cssA, 'alpha keeps its text');
});

test('snippets can be turned off without losing text and save or rename keeps that state', async () => {
  const { dir, store } = await tempStore();
  const css = ':root { --accent: #e0a84f; }';
  const saved = await store.save({ themeId: 'dark', name: 'Dark Amber', css });
  assert.equal(saved.enabled, true);
  assert.equal(await store.activeCss('dark'), css);
  const off = await store.setEnabled({ themeId: 'dark', file: 'dark-amber.css', enabled: false });
  assert.equal(off.enabled, false);
  assert.equal(off.css, css, 'text is kept');
  assert.equal(await store.activeCss('dark'), null);
  const raw = await fsp.readFile(path.join(dir, 'dark-amber.css'), 'utf8');
  assert.match(raw, /^\/\* sidetone-snippet \{"name":"Dark Amber","theme":"dark","enabled":false\} \*\/\n/);
  assert.deepEqual(await store.list('dark'), {
    themeId: 'dark',
    snippets: [{ file: 'dark-amber.css', name: 'Dark Amber', themeId: 'dark', enabled: false }],
    activeFile: 'dark-amber.css',
  });
  assert.equal((await store.load('dark', 'dark-amber.css')).enabled, false);
  const edited = await store.save({
    themeId: 'dark',
    file: 'dark-amber.css',
    css: ':root { --accent: #112233; }',
  });
  assert.equal(edited.enabled, false, 'save keeps the off state');
  assert.equal(await store.activeCss('dark'), null);
  const renamed = await store.rename({ themeId: 'dark', file: 'dark-amber.css', name: 'Warm Amber' });
  assert.equal(renamed.enabled, false, 'rename keeps the off state');
  assert.match(await fsp.readFile(path.join(dir, 'warm-amber.css'), 'utf8'), /"enabled":false/);
  assert.equal(await store.activeCss('dark'), null);
  const back = await store.setEnabled({ themeId: 'dark', file: 'warm-amber.css', enabled: true });
  assert.equal(back.enabled, true);
  assert.equal(await store.activeCss('dark'), ':root { --accent: #112233; }');
  assert.doesNotMatch(await fsp.readFile(path.join(dir, 'warm-amber.css'), 'utf8'), /"enabled"/);
  assert.deepEqual(await store.snapshotAll(), [
    {
      file: 'warm-amber.css',
      name: 'Warm Amber',
      themeId: 'dark',
      enabled: true,
      css: ':root { --accent: #112233; }',
    },
  ]);
  await assert.rejects(
    () => store.setEnabled({ themeId: 'dark', file: 'warm-amber.css', enabled: 'no' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_ENABLED',
  );
  await store.setEnabled({ themeId: 'dark', file: 'warm-amber.css', enabled: false });
  assert.equal((await store.snapshotAll())[0].enabled, false);
});

test('replaceThemes normalises several enabled snippets for one theme to one active and keeps all CSS', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-snippets-multi-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const cssA = ':root { --accent: #e0a84f; }';
  const cssB = ':root { --accent: #00a86b; }';
  const result = await service.replaceThemes(
    [],
    [
      { file: 'alpha.css', name: 'Alpha', themeId: 'dark', enabled: true, css: cssA },
      { file: 'beta.css', name: 'Beta', themeId: 'dark', enabled: true, css: cssB },
    ],
  );
  await result.swap.commit();
  await service.stop();
  const store = createThemeCssStore({ userData: root });
  const listed = await store.list('dark');
  assert.equal(listed.snippets.filter((snippet) => snippet.enabled).length, 1, 'only one stays enabled');
  assert.equal(listed.snippets.find((snippet) => snippet.file === 'alpha.css')?.enabled, true);
  assert.equal(listed.snippets.find((snippet) => snippet.file === 'beta.css')?.enabled, false);
  assert.equal((await store.load('dark', 'alpha.css')).css, cssA);
  assert.equal((await store.load('dark', 'beta.css')).css, cssB, 'the extra snippet keeps its CSS text');
  const snapshot = await store.snapshotAll();
  assert.equal(snapshot.filter((snippet) => snippet.themeId === 'dark' && snippet.enabled).length, 1);
  assert.deepEqual(await store.activeCssByTheme(), { dark: cssA });
});

test('replaceThemes writes profile snippets including off state and replaces old loose snippets', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-snippets-profile-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const cssStore = createThemeCssStore({ userData: root });
  await cssStore.save({ themeId: 'dark', name: 'Old', css: ':root { --accent: #ff0000; }' });
  const doc = { format: 'sidetone-theme', version: 1, name: 'Sunset', base: 'dark', tokens: { ...CORE } };
  const result = await service.replaceThemes(
    [{ id: 'user-sunset', document: doc }],
    [
      {
        file: 'dark-amber.css',
        name: 'Dark Amber',
        themeId: 'dark',
        enabled: false,
        css: ':root { --accent: #e0a84f; }',
      },
      {
        file: 'sunset.css',
        name: 'Sunset Glow',
        themeId: 'user-sunset',
        enabled: true,
        css: ':root { --accent: #00a86b; }',
      },
      {
        file: 'empty.css',
        name: 'Empty',
        themeId: 'dark',
        enabled: true,
        css: '',
      },
      {
        file: 'removed.css',
        name: 'Removed',
        themeId: 'user-removed',
        enabled: true,
        css: ':root { --accent: #123456; }',
      },
    ],
  );
  await result.swap.commit();
  await service.stop();
  const dir = path.join(root, 'themes');
  const files = fs.readdirSync(dir).filter((name) => name.endsWith('.css')).sort();
  assert.deepEqual(files, ['dark-amber.css', 'empty.css', 'sunset.css']);
  assert.match(fs.readFileSync(path.join(dir, 'dark-amber.css'), 'utf8'), /"enabled":false/);
  const fresh = createThemeCssStore({ userData: root });
  assert.equal((await fresh.load('dark', 'empty.css')).css, '', 'an empty unused snippet still restores');
  assert.equal((await fresh.load('dark', 'dark-amber.css')).enabled, false);
  assert.equal((await fresh.load('dark', 'dark-amber.css')).css, ':root { --accent: #e0a84f; }');
  assert.equal(await fresh.activeCss('dark'), null);
  assert.equal(await fresh.activeCss('user-sunset'), ':root { --accent: #00a86b; }');
});
