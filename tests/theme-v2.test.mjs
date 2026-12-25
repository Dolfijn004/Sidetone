// Theme format version 2: folder themes (theme.json + theme.css), portable
// v2 .sbtheme files, CSS validation/fallback, backups, limits, cleanup and
// profile restore for folders and loose v1 files together.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const format = require('../dist/src/shared/theme-format.js');
const themes = require('../dist/src/shared/themes.js');
const { MAX_THEME_CSS_BYTES } = require('../dist/src/shared/theme-css.js');
const { createThemeService } = require('../dist/electron/theme-service.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const {
  createThemeManager,
  parseProfileThemes,
  profileThemeLimitWarning,
  restoreProfileThemes,
  ThemeManagementError,
} = require('../dist/electron/theme-management.js');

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

function tempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-theme-v2-'));
  roots.push(root);
  return root;
}

async function withService(root, options = {}) {
  const logs = [];
  const userData = path.join(root, 'userData');
  const service = createThemeService({
    userData,
    log: (line) => logs.push(line),
    ...options,
  });
  await service.start();
  return { service, logs, userData, themesDir: path.join(userData, 'themes') };
}

async function writeFolderTheme(themesDir, id, doc, css) {
  const folder = path.join(themesDir, id);
  await fsp.mkdir(folder, { recursive: true });
  await fsp.writeFile(path.join(folder, 'theme.json'), format.serializeThemeDocument(doc), 'utf8');
  if (css !== undefined) await fsp.writeFile(path.join(folder, 'theme.css'), css, 'utf8');
  return folder;
}

function createManager(service, library = { version: 1, sounds: [], scenes: [], tags: [], settings: { themeId: 'dark' } }) {
  return createThemeManager({
    service,
    getLibrary: () => library,
    persist: async () => [],
    setWindowTheme: () => undefined,
    log: () => undefined,
  });
}

function isManagementError(code, pattern) {
  return (err) => {
    assert.ok(err instanceof ThemeManagementError, `expected ThemeManagementError, got ${err}`);
    assert.equal(err.code, code);
    if (pattern) assert.match(err.message, pattern);
    return true;
  };
}

test('version 2 parses, validates folder documents, and portable files carry optional validated CSS', () => {
  const v2 = themeDoc(2, { name: 'Folder' });
  assert.equal(format.validateThemeDocument(v2).version, 2);
  assert.equal(format.validateFolderThemeDocument(v2).name, 'Folder');
  assert.equal(format.parseThemeText(format.serializeThemeDocument(v2)).version, 2);
  assert.throws(
    () => format.validateFolderThemeDocument(themeDoc(1)),
    (err) => err.code === 'INVALID_FIELD' && /version 2/i.test(err.message),
  );
  assert.throws(
    () => format.validateFolderThemeDocument({ ...v2, css: CSS_PINK }),
    (err) => err.code === 'UNKNOWN_FIELD' && /css/i.test(err.message),
    'theme.json must not carry CSS inline; theme.css is the separate file',
  );

  const portable = format.serializeThemeFile(v2, ':root {\r\n  --accent: #FF0055;\r\n}\r\n');
  const portableObject = JSON.parse(portable);
  assert.equal(portableObject.version, 2);
  assert.equal(portableObject.css, ':root {\n  --accent: #FF0055;\n}\n');
  const roundTrip = format.parseThemePortableText(portable);
  assert.deepEqual(roundTrip.document, format.validateThemeDocument(v2));
  assert.equal(roundTrip.css, portableObject.css);

  const noCss = format.parseThemePortableText(format.serializeThemeFile(v2, null));
  assert.equal('css' in noCss, false);
  const v1 = format.parseThemePortableText(format.serializeThemeFile(themeDoc(1)));
  assert.equal(v1.document.version, 1);
  assert.equal('css' in v1, false);

  assert.throws(
    () => format.parseThemePortableText(JSON.stringify({ ...v2, css: 'body { color: red; }' })),
    (err) => err.code === 'INVALID_CSS' && /CSS|root/i.test(err.message),
  );
  assert.throws(
    () => format.parseThemePortableText(JSON.stringify({ ...themeDoc(1), css: CSS_PINK })),
    (err) => err.code === 'INVALID_FIELD' && /version 2/i.test(err.message),
    'version 1 files cannot contain css',
  );
  assert.throws(
    () => format.serializeThemeFile(v2, `:root { --accent: #ff0055; }${' '.repeat(MAX_THEME_CSS_BYTES)}`),
    (err) => err.code === 'INVALID_CSS' && /64 KB/i.test(err.message),
  );
});

test('themePayloadFor appends theme.css after the theme colours', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  await writeFolderTheme(path.join(userData, 'themes'), 'user-folder', themeDoc(2, { name: 'Folder' }), CSS_PINK);
  const service = createThemeService({ userData });
  await service.start();
  const info = service.getTheme('user-folder');
  assert.equal(info.formatVersion, 2);
  assert.equal(info.themeCss, CSS_PINK);
  const payload = themes.themePayloadFor(info);
  const tokenCss = themes.themeCssFor(info.base, info.tokens);
  assert.equal(payload.css, `${tokenCss}\n${CSS_PINK}`);
  assert.ok(payload.css.indexOf('--bg:') < payload.css.indexOf('--accent: #ff0055;'));
  const manager = createManager(service);
  assert.equal(manager.getThemeEditor('user-folder').themeCss, CSS_PINK, 'editor preview receives theme.css');
  await service.stop();
});

test('folder themes load with theme.css, reject invalid CSS on load with fallback, and preserve it on saves', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  await writeFolderTheme(themesDir, 'user-folder', themeDoc(2, { name: 'Folder' }), CSS_PINK);
  await writeFolderTheme(themesDir, 'user-badcss', themeDoc(2, { name: 'Bad CSS' }), 'body { color: red; }');
  const { logs } = await withService(root);

  // Re-open with a fresh service to inspect the loaded folder themes.
  const first = createThemeService({ userData, log: (line) => logs.push(line) });
  await first.start();
  const folder = first.getTheme('user-folder');
  assert.equal(folder.formatVersion, 2);
  assert.equal(folder.themeCss, CSS_PINK);
  assert.match(themes.themePayloadFor(folder).css, /--accent: #ff0055;/);
  const badCss = first.getTheme('user-badcss');
  assert.equal(badCss.formatVersion, 2);
  assert.equal(badCss.themeCss, undefined, 'invalid theme.css falls back to theme.json colours');
  assert.equal(badCss.tokens['--accent'], '#d97757');
  assert.equal(themes.themePayloadFor(badCss).css.includes('body'), false);
  assert.ok(
    logs.some((line) => line.includes('ignored theme.css for "user-badcss"') && /root|CSS/i.test(line)),
    'invalid CSS is rejected on load with an English explanation',
  );
  assert.ok(logs.some((line) => line.includes('service ready')));

  // Saving theme.json on an existing folder theme keeps theme.css and stays version 2.
  const updated = await first.saveTheme(
    'user-folder',
    themeDoc(2, { name: 'Folder renamed', tokens: { '--accent': '#00aa88' } }),
  );
  assert.equal(updated.formatVersion, 2);
  assert.equal(updated.themeCss, CSS_PINK);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.css'), 'utf8'), CSS_PINK);
  assert.equal(JSON.parse(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.json'), 'utf8')).name, 'Folder renamed');
  assert.equal(JSON.parse(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.json.bak'), 'utf8')).name, 'Folder');

  // A v1-shaped editor save into an existing folder keeps the folder format and CSS.
  const editorSaved = await first.saveTheme('user-folder', themeDoc(1, { name: 'Editor save' }));
  assert.equal(editorSaved.formatVersion, 2);
  assert.equal(editorSaved.themeCss, CSS_PINK);
  assert.equal(JSON.parse(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.json'), 'utf8')).version, 2);

  // Replacing theme.css keeps the previous CSS as theme.css.bak.
  const changedCss = await first.saveTheme(
    'user-folder',
    themeDoc(2, { name: 'Editor save' }),
    { css: CSS_BG },
  );
  assert.equal(changedCss.themeCss, CSS_BG);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.css'), 'utf8'), CSS_BG);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.css.bak'), 'utf8'), CSS_PINK);

  // Invalid CSS on save is refused and leaves both files untouched.
  await assert.rejects(
    first.saveTheme('user-folder', themeDoc(2, { name: 'Should not save' }), { css: 'body { color: red; }' }),
    (err) => err.code === 'INVALID_CSS' && /root|CSS/i.test(err.message),
  );
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.css'), 'utf8'), CSS_BG);
  assert.equal(JSON.parse(await fsp.readFile(path.join(themesDir, 'user-folder', 'theme.json'), 'utf8')).name, 'Editor save');
  assert.equal(first.getTheme('user-folder').name, 'Editor save');

  // Saving without a css option preserves the current CSS; saving css: null removes it.
  const withoutOption = await first.saveTheme('user-folder', themeDoc(2, { name: 'Still CSS' }));
  assert.equal(withoutOption.themeCss, CSS_BG);
  const removed = await first.saveTheme('user-folder', themeDoc(2, { name: 'No CSS' }), { css: null });
  assert.equal(removed.themeCss, undefined);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder', 'theme.css')), false);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder', 'theme.css.bak')), false);

  // New version 2 themes become folders; version 1 themes stay loose files.
  const folder2 = await first.saveTheme('user-folder2', { ...themeDoc(2, { name: 'Folder Two' }), css: CSS_BG });
  assert.equal(folder2.formatVersion, 2);
  assert.equal(folder2.themeCss, CSS_BG);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder2', 'theme.json')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder2', 'theme.css')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder2.sbtheme')), false);

  const loose = await first.saveTheme('user-loose', themeDoc(1, { name: 'Loose' }));
  assert.equal(loose.formatVersion, 1);
  assert.equal(loose.themeCss, undefined);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose.sbtheme')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose')), false);
  await assert.rejects(
    first.saveTheme('user-loose', themeDoc(1, { name: 'Loose CSS' }), { css: CSS_PINK }),
    (err) => err.code === 'INVALID_CSS' && /version 2/i.test(err.message),
  );
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose.sbtheme')), true);
  await first.stop();

  // Restart: both the folder theme and loose v1 file load; removed CSS stays gone.
  const second = createThemeService({ userData });
  await second.start();
  assert.equal(second.getTheme('user-folder').themeCss, undefined);
  assert.equal(second.getTheme('user-folder2').themeCss, CSS_BG);
  assert.equal(second.getTheme('user-loose').formatVersion, 1);
  assert.equal(JSON.parse(await fsp.readFile(path.join(themesDir, 'user-loose.sbtheme'), 'utf8')).version, 1);
  await second.stop();

  // A loose v2 .sbtheme file is not silently turned into a folder theme on load.
  await fsp.writeFile(
    path.join(themesDir, 'user-weird.sbtheme'),
    JSON.stringify(themeDoc(2, { name: 'Loose v2' })),
    'utf8',
  );
  const thirdLogs = [];
  const third = createThemeService({ userData, log: (line) => thirdLogs.push(line) });
  await third.start();
  assert.equal(third.getTheme('user-weird'), null);
  assert.ok(thirdLogs.some((line) => line.includes('could not load user-weird.sbtheme')));
  await third.stop();
});

test('folder backups recover theme.json and theme.css, and invalid CSS falls back to theme.json colours', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  const first = createThemeService({ userData });
  await first.start();
  await first.saveTheme('user-backup', themeDoc(2, { name: 'Old folder' }), { css: '/* Old CSS */\n:root { --accent: #111111; }\n' });
  await first.saveTheme('user-backup', themeDoc(2, { name: 'New folder' }), { css: '/* New CSS */\n:root { --accent: #222222; }\n' });
  await first.stop();

  const primary = path.join(themesDir, 'user-backup', 'theme.json');
  const cssPrimary = path.join(themesDir, 'user-backup', 'theme.css');
  assert.equal(fs.existsSync(`${primary}.bak`), true);
  assert.equal(fs.existsSync(`${cssPrimary}.bak`), true);
  await fsp.writeFile(primary, '{ broken', 'utf8');
  await fsp.writeFile(cssPrimary, 'body { color: red; }', 'utf8');

  const logs = [];
  const second = createThemeService({ userData, log: (line) => logs.push(line) });
  await second.start();
  const recovered = second.getTheme('user-backup');
  assert.equal(recovered.name, 'Old folder');
  assert.match(recovered.themeCss, /Old CSS/);
  assert.ok(logs.some((line) => line.includes('recovered theme "user-backup" from its backup')));
  assert.ok(logs.some((line) => line.includes('recovered theme CSS for "user-backup" from its backup')));
  await second.stop();

  // Restore a valid theme.json, remove backups and make only theme.css invalid:
  // the theme still loads and falls back to the theme.json colours.
  await fsp.writeFile(primary, format.serializeThemeDocument(themeDoc(2, { name: 'Valid folder' })), 'utf8');
  await fsp.rm(`${cssPrimary}.bak`, { force: true });
  await fsp.rm(`${primary}.bak`, { force: true });
  const thirdLogs = [];
  const third = createThemeService({ userData, log: (line) => thirdLogs.push(line) });
  await third.start();
  const fallback = third.getTheme('user-backup');
  assert.equal(fallback.formatVersion, 2);
  assert.equal(fallback.themeCss, undefined);
  assert.equal(fallback.tokens['--accent'], '#d97757');
  assert.ok(thirdLogs.some((line) => line.includes('ignored theme.css for "user-backup"')));
  await third.stop();

  // Oversized theme.css is refused on load and falls back too.
  await fsp.rm(primary, { force: true });
  await fsp.rm(cssPrimary, { force: true });
  await writeFolderTheme(themesDir, 'user-bigcss', themeDoc(2, { name: 'Big CSS' }), 'x'.repeat(MAX_THEME_CSS_BYTES + 1));
  const fourthLogs = [];
  const fourth = createThemeService({ userData, log: (line) => fourthLogs.push(line) });
  await fourth.start();
  assert.equal(fourth.getTheme('user-bigcss').themeCss, undefined);
  assert.ok(fourthLogs.some((line) => line.includes('ignored theme.css for "user-bigcss"') && /64 KB/.test(line)));
  await fourth.stop();
});

test('folder themes respect file/theme/total limits in English', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const { service } = await withService(root);
  const v2 = themeDoc(2, { name: 'Small folder' });
  const jsonBytes = Buffer.byteLength(format.serializeThemeDocument(v2), 'utf8');
  const cssBytes = Buffer.byteLength(CSS_PINK, 'utf8');
  await service.saveTheme('user-small', v2, { css: CSS_PINK });
  await assert.rejects(
    service.saveTheme('user-small', v2, { css: `:root { --accent: #ff0055; }${' '.repeat(MAX_THEME_CSS_BYTES)}` }),
    (err) => err.code === 'INVALID_CSS' && /64 KB/.test(err.message),
  );
  // theme.css is still the old file after the rejected save.
  assert.equal(await fsp.readFile(path.join(userData, 'themes', 'user-small', 'theme.css'), 'utf8'), CSS_PINK);
  // Saving again creates a backup, so the total now includes theme.json.bak too.
  await service.stop();

  const tight = createThemeService({ userData, maxTotalBytes: jsonBytes + cssBytes + 10 });
  await tight.start();
  assert.equal(tight.getTheme('user-small').themeCss, CSS_PINK);
  await assert.rejects(
    tight.saveTheme('user-small', themeDoc(2, { name: 'Needs backup' })),
    (err) => err.code === 'TOTAL_TOO_LARGE' && /storage limit reached/i.test(err.message),
  );
  await assert.rejects(
    tight.saveTheme('user-two', v2, { css: CSS_PINK }),
    (err) => err.code === 'TOTAL_TOO_LARGE' && /storage limit reached/i.test(err.message),
  );
  await tight.stop();

  const tiny = await withService(tempRoot(), { maxFileBytes: 120 });
  await assert.rejects(
    tiny.service.saveTheme('user-small', v2, { css: CSS_PINK }),
    (err) => err.code === 'FILE_TOO_LARGE' && /120 bytes|64 KB/i.test(err.message),
  );
});

test('a failed theme.json write does not remove the folder theme CSS', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const { service } = await withService(root);
  await service.saveTheme('user-atomic', themeDoc(2, { name: 'Atomic' }), { css: CSS_PINK });
  const folder = path.join(userData, 'themes', 'user-atomic');
  const themeJson = path.join(folder, 'theme.json');
  // Put a directory where theme.json should be renamed to, so the rename fails.
  await fsp.rm(themeJson);
  await fsp.mkdir(themeJson);
  await assert.rejects(
    service.saveTheme('user-atomic', themeDoc(2, { name: 'Atomic next' }), { css: null }),
    /Could not store theme/,
  );
  assert.equal(await fsp.readFile(path.join(folder, 'theme.css'), 'utf8'), CSS_PINK, 'CSS is removed only after theme.json succeeds');
  assert.equal(service.getTheme('user-atomic').themeCss, CSS_PINK);
  assert.equal(service.getTheme('user-atomic').name, 'Atomic');
  assert.equal(fs.readdirSync(folder).some((name) => name.endsWith('.tmp')), false);
});

test('import and export accept both forms and folder themes round-trip as v2 .sbtheme files with css', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  await writeFolderTheme(themesDir, 'user-folder', themeDoc(2, { name: 'Folder' }), CSS_PINK);
  await writeFolderTheme(themesDir, 'user-plain', themeDoc(2, { name: 'Plain folder' }));
  const source = await withService(root);
  const manager = createManager(source.service);

  const out = path.join(root, 'exports');
  const folderExport = await manager.exportTheme('user-folder', path.join(out, 'folder.sbtheme'));
  const exportedText = await fsp.readFile(folderExport.path, 'utf8');
  const exportedJson = JSON.parse(exportedText);
  assert.equal(exportedJson.format, 'sidetone-theme');
  assert.equal(exportedJson.version, 2);
  assert.equal(exportedJson.css, CSS_PINK);
  assert.equal(exportedJson.name, 'Folder');
  assert.equal(exportedJson.id, 'user-folder');

  const plainExport = await manager.exportTheme('user-plain', path.join(out, 'plain.sbtheme'));
  assert.equal(JSON.parse(await fsp.readFile(plainExport.path, 'utf8')).version, 2);
  assert.equal('css' in JSON.parse(await fsp.readFile(plainExport.path, 'utf8')), false);

  const looseSource = path.join(root, 'loose.sbtheme');
  await fsp.writeFile(
    looseSource,
    JSON.stringify(themeDoc(1, { name: 'Loose', tokens: { '--accent': '#123456' } })),
    'utf8',
  );
  const importedLoose = await manager.importTheme(looseSource);
  assert.equal(importedLoose.id, 'user-loose');
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose.sbtheme')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose')), false);
  const looseExport = await manager.exportTheme('user-loose', path.join(out, 'loose.sbtheme'));
  const looseExportJson = JSON.parse(await fsp.readFile(looseExport.path, 'utf8'));
  assert.equal(looseExportJson.version, 2);
  assert.equal(looseExportJson.id, 'user-loose');

  // Importing a directory creates a folder theme and keeps its CSS.
  const folderSource = path.join(root, 'folder-source');
  await writeFolderTheme(path.dirname(folderSource), path.basename(folderSource), themeDoc(2, { name: 'From Dir' }), CSS_BG);
  const importedFolder = await manager.importTheme(folderSource);
  assert.equal(importedFolder.id, 'user-from-dir');
  assert.equal(fs.existsSync(path.join(themesDir, 'user-from-dir', 'theme.json')), true);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-from-dir', 'theme.css'), 'utf8'), CSS_BG);
  assert.equal(source.service.getTheme('user-from-dir').themeCss, CSS_BG);

  // A fresh service imports exported v2 files back into folder themes.
  const fresh = await withService(tempRoot());
  const freshManager = createManager(fresh.service);
  const reimported = await freshManager.importTheme(folderExport.path);
  assert.equal(reimported.id, 'user-folder');
  assert.equal(fs.existsSync(path.join(fresh.themesDir, 'user-folder', 'theme.json')), true);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, 'user-folder', 'theme.css')), true);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, 'user-folder.sbtheme')), false);
  assert.equal(fresh.service.getTheme('user-folder').themeCss, CSS_PINK);
  assert.equal(fresh.service.getTheme('user-folder').formatVersion, 2);

  const reimportedPlain = await freshManager.importTheme(plainExport.path);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, reimportedPlain.id, 'theme.json')), true);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, reimportedPlain.id, 'theme.css')), false);
  assert.equal(fresh.service.getTheme(reimportedPlain.id).formatVersion, 2);

  const reimportedLoose = await freshManager.importTheme(looseExport.path);
  assert.equal(fs.existsSync(path.join(fresh.themesDir, reimportedLoose.id, 'theme.json')), true, 'a complete v2 export imports as a folder');
  assert.equal(fresh.service.getTheme(reimportedLoose.id).formatVersion, 2);
  await fresh.service.stop();
  await source.service.stop();

  // Invalid CSS in an imported folder or portable v2 file is rejected in English and writes nothing.
  const badRoot = tempRoot();
  const bad = await withService(badRoot);
  const badManager = createManager(bad.service);
  const badFolder = await writeFolderTheme(path.join(badRoot, 'sources'), 'user-bad', themeDoc(2, { name: 'Bad CSS' }), 'body { color: red; }');
  await assert.rejects(
    badManager.importTheme(badFolder),
    isManagementError('INVALID_THEME_FILE', /CSS|root/i),
  );
  const badFile = path.join(badRoot, 'sources', 'bad-v2.sbtheme');
  await fsp.writeFile(badFile, JSON.stringify({ ...themeDoc(2, { name: 'Bad file' }), css: 'body {}' }), 'utf8');
  await assert.rejects(
    badManager.importTheme(badFile),
    isManagementError('INVALID_THEME_FILE', /CSS|root/i),
  );
  assert.deepEqual(fs.readdirSync(bad.themesDir).filter((name) => name.startsWith('user-')), []);
  await bad.service.stop();
});

test('deleting a folder theme removes its folder, backups and loose snippets', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  const { service } = await withService(root);
  await service.saveTheme('user-folder', themeDoc(2, { name: 'Folder' }), { css: CSS_PINK });
  await service.saveTheme('user-folder', themeDoc(2, { name: 'Folder 2' }), { css: CSS_BG });
  const cssStore = createThemeCssStore({ userData });
  await cssStore.save({ themeId: 'user-folder', name: 'Pink snippet', css: CSS_PINK });
  await cssStore.save({ themeId: 'dark', name: 'Dark snippet', css: CSS_BG });
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder', 'theme.json.bak')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder', 'theme.css.bak')), true);
  const snippetFiles = fs.readdirSync(themesDir).filter((name) => name.endsWith('.css'));
  assert.equal(snippetFiles.length, 2);

  assert.equal(await service.deleteTheme('user-folder'), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder')), false);
  assert.equal(service.getTheme('user-folder'), null);
  const leftCss = fs.readdirSync(themesDir).filter((name) => name.endsWith('.css'));
  assert.equal(leftCss.length, 1, 'only the built-in theme snippet remains');
  const list = await cssStore.list('user-folder');
  assert.deepEqual(list.snippets, []);
  assert.equal((await cssStore.list('dark')).snippets.length, 1);
});

test('profile snapshots and restore carry folders and loose files together, with rollback and CSS validation', async () => {
  const root = tempRoot();
  const userData = path.join(root, 'userData');
  const themesDir = path.join(userData, 'themes');
  const first = createThemeService({ userData });
  await first.start();
  await first.saveTheme('user-loose', themeDoc(1, { name: 'Loose' }));
  await first.saveTheme('user-folder', themeDoc(2, { name: 'Folder' }), { css: CSS_PINK });
  const snapshot = await first.snapshotThemes();
  assert.deepEqual(snapshot, [
    { id: 'user-folder', document: themeDoc(2, { name: 'Folder' }), css: CSS_PINK },
    { id: 'user-loose', document: themeDoc(1, { name: 'Loose' }) },
  ]);
  await first.stop();

  const second = createThemeService({ userData });
  await second.start();
  const next = [
    { id: 'user-kept', document: themeDoc(1, { name: 'Kept' }) },
    { id: 'user-folder-next', document: themeDoc(2, { name: 'Folder next' }), css: CSS_BG },
  ];
  const replaced = await restoreProfileThemes(second, next).then((result) => result);
  assert.equal(replaced.count, 2);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-kept.sbtheme')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder-next', 'theme.json')), true);
  assert.equal(await fsp.readFile(path.join(themesDir, 'user-folder-next', 'theme.css'), 'utf8'), CSS_BG);
  assert.equal(second.getTheme('user-folder-next').themeCss, CSS_BG);
  assert.equal(second.getTheme('user-folder'), null);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder')), false);

  await replaced.rollback();
  assert.equal(second.getTheme('user-folder').themeCss, CSS_PINK);
  assert.equal(second.getTheme('user-loose').formatVersion, 1);
  assert.equal(second.getTheme('user-kept'), null);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-folder', 'theme.css')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-loose.sbtheme')), true);
  assert.equal(fs.existsSync(path.join(themesDir, 'user-kept.sbtheme')), false);
  await second.stop();

  // Invalid CSS or CSS on a version 1 theme refuses the whole restore and keeps all files.
  const third = createThemeService({ userData });
  await third.start();
  const before = await third.snapshotThemes();
  await assert.rejects(
    restoreProfileThemes(third, [
      { id: 'user-ok', document: themeDoc(2, { name: 'Okay' }), css: CSS_BG },
      { id: 'user-bad', document: themeDoc(2, { name: 'Bad' }), css: 'body { color: red; }' },
    ]),
    (err) => err instanceof ThemeManagementError && /CSS|root/i.test(err.message),
  );
  assert.deepEqual(await third.snapshotThemes(), before);
  await assert.rejects(
    third.replaceThemes([{ id: 'user-v1css', document: themeDoc(1), css: CSS_PINK }]),
    (err) => err.code === 'INVALID_FIELD' && /version 2/i.test(err.message),
  );
  assert.deepEqual(await third.snapshotThemes(), before);
  await third.stop();

  const parsed = parseProfileThemes([
    { id: 'user-v2', document: themeDoc(2, { name: 'V2' }), css: ':root {\r\n  --accent: #ff0055;\r\n}\r\n' },
    { id: 'user-badcss', document: themeDoc(2, { name: 'Bad CSS' }), css: 'body { color: red; }' },
    { id: 'user-v1css', document: themeDoc(1, { name: 'V1 CSS' }), css: CSS_PINK },
  ]);
  assert.equal(parsed.present, true);
  assert.equal(parsed.themes.length, 1);
  assert.equal(parsed.themes[0].id, 'user-v2');
  assert.equal(parsed.themes[0].css, ':root {\n  --accent: #ff0055;\n}\n');
  assert.equal(parsed.skipped.length, 2);
  assert.ok(parsed.skipped.every((issue) => /CSS|root|version 2/i.test(issue.reason)));

  assert.equal(profileThemeLimitWarning([{ id: 'user-v2', document: themeDoc(2), css: CSS_PINK }]), null);
  assert.match(
    profileThemeLimitWarning([{ id: 'user-bigcss', document: themeDoc(2), css: 'x'.repeat(MAX_THEME_CSS_BYTES + 1) }]) ?? '',
    /CSS.*too large.*64 KB.*refused.*unchanged/i,
  );
  const manyWithCss = Array.from({ length: 82 }, (_, index) => ({
    id: `user-many-${index}`,
    document: themeDoc(2, { name: `Many ${index}` }),
    css: `:root { --bg: #fff; }\n${' '.repeat(64000)}`,
  }));
  assert.match(profileThemeLimitWarning(manyWithCss) ?? '', /too large together.*5 MB.*refused.*unchanged/i);
});
