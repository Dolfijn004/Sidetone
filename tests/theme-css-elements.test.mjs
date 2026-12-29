// Element CSS snippets: fixed safe properties, header/format round trips,
// store persistence and the one-active-snippet rule across colour and element
// snippets.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { COLOR_TOKENS } = require('../dist/src/shared/themes.js');
const {
  THEME_ELEMENTS,
  THEME_ELEMENT_COLOR_PROPERTIES,
  THEME_ELEMENT_PROPERTIES,
  ThemeCssError,
  parseThemeCssFile,
  serializeThemeCssFile,
  snippetCssForLayer,
  validateElementCss,
  validateSnippetCss,
  validateThemeCss,
} = require('../dist/src/shared/theme-css.js');
const format = require('../dist/src/shared/theme-format.js');
const { createThemeCssStore } = require('../dist/electron/theme-css.js');
const { createThemeService } = require('../dist/electron/theme-service.js');
const { parseProfileSnippets } = require('../dist/electron/theme-management.js');

const roots = [];
after(async () => {
  for (const root of roots) await fsp.rm(root, { recursive: true, force: true });
});

async function tempStore() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-css-elements-'));
  roots.push(root);
  const dir = path.join(root, 'themes');
  const store = createThemeCssStore({ userData: root });
  return { root, dir, store };
}

const ELEMENT_CSS = 'background-color: #151a20;\ncolor: var(--text);\nborder-radius: 12px;';
const COLOR_CSS = ':root { --accent: #ff0055; }';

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

function themeDoc(version = 2) {
  return {
    format: 'sidetone-theme',
    version,
    name: 'Harbor',
    description: 'Warm dark colours.',
    base: 'dark',
    tokens: CORE,
  };
}

test('element list and safe property list are fixed and wrapped in one selector', () => {
  const ids = THEME_ELEMENTS.map((element) => element.id);
  assert.equal(new Set(ids).size, ids.length, 'element ids are unique');
  assert.ok(ids.includes('pads'));
  assert.ok(ids.includes('buttons'));
  assert.ok(THEME_ELEMENT_PROPERTIES.includes('background-color'));
  assert.ok(THEME_ELEMENT_PROPERTIES.includes('border-radius'));
  assert.deepEqual(
    THEME_ELEMENT_COLOR_PROPERTIES,
    [
      'background',
      'background-color',
      'border',
      'border-color',
      'box-shadow',
      'color',
      'outline',
      'outline-color',
      'text-decoration',
      'text-shadow',
    ],
    'the token reference lists exactly the safe colour properties',
  );
  for (const property of THEME_ELEMENT_COLOR_PROPERTIES) {
    assert.ok(THEME_ELEMENT_PROPERTIES.includes(property), `${property} is a safe property`);
    assert.equal(validateElementCss(`${property}: var(--accent);`), `${property}: var(--accent);`);
  }
  for (const token of COLOR_TOKENS) {
    assert.equal(validateElementCss(`color: var(${token});`), `color: var(${token});`, token);
  }
  assert.throws(() => validateElementCss('color: var(--font-ui);'), /colour token/i);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('display'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('position'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('content'), false);
  assert.equal(
    snippetCssForLayer('color: #ffffff;', 'buttons'),
    '.btn {\ncolor: #ffffff;\n}\n',
  );
  assert.equal(snippetCssForLayer(COLOR_CSS, undefined), COLOR_CSS);
  assert.equal(snippetCssForLayer('  ', 'buttons'), '');
});

test('element CSS accepts only safe properties and safe values', () => {
  const good = [
    '',
    '/* only a comment */',
    ELEMENT_CSS,
    'background: linear-gradient(135deg, #151a20, var(--surface));',
    'color: color-mix(in srgb, var(--accent) 50%, #ffffff);',
    'opacity: 0.85;',
    'padding: 8px 12px;',
    'box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);',
    'border: 1px solid var(--line);',
    'text-transform: uppercase;',
    'font-size: calc(12px + 1px);',
    'margin: 0 auto;',
  ];
  for (const css of good) {
    assert.equal(validateElementCss(css), css, css);
    assert.equal(validateSnippetCss(css, 'buttons'), css, css);
  }

  const bad = [
    ['display: none;', /not allowed/i],
    ['position: fixed;', /not allowed/i],
    ['content: "x";', /content/i],
    ['background: url(https://example.com/x.png);', /url\(\)/i],
    ['background-image: linear-gradient(#fff, #000);', /not allowed/i],
    ['color: red !important;', /!important/i],
    ['color: expression(alert(1));', /expression/i],
    ['.btn { color: red; }', /without a selector|braces/i],
    ['color: #fff', /semicolon/i],
    ['color red;', /property: value/i],
    ['color: ;', /property: value|needs a value/i],
    ['color: var(--font-ui);', /colour token/i],
    ['color: attr(data-x);', /not allowed/i],
    ['color: "red";', /Quotes/i],
    ['color: #12;', /hex/i],
    ['@import url(x);', /At-rules/i],
    ['color: <b>red</b>;', /declarations only|allowed/i],
    ['color: red; display: block;', /not allowed/i],
  ];
  for (const [css, pattern] of bad) {
    assert.throws(
      () => validateElementCss(css),
      (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && pattern.test(err.message),
      css,
    );
  }
  assert.throws(
    () => validateElementCss(`color: ${'#fff '.repeat(14000)};`),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE',
  );
  assert.throws(
    () => validateSnippetCss('color: #fff;', 'not-an-element'),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_ELEMENT',
  );
  // Colour snippets keep the existing :root-only validator.
  assert.equal(validateSnippetCss(COLOR_CSS), COLOR_CSS);
  assert.throws(
    () => validateSnippetCss('color: #fff;'),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && /:root/i.test(err.message),
  );
  assert.equal(validateSnippetCss('color: red;', 'buttons'), 'color: red;');
  // Keep the original validator callable on its own.
  assert.equal(validateThemeCss(COLOR_CSS), COLOR_CSS);
});

test('snippet metadata round trip keeps the element and old files stay colour snippets', () => {
  const text = serializeThemeCssFile('Button glow', 'dark', ELEMENT_CSS, true, 'buttons');
  assert.match(text, /"element":"buttons"/);
  const parsed = parseThemeCssFile(text);
  assert.equal(parsed.name, 'Button glow');
  assert.equal(parsed.themeId, 'dark');
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.element, 'buttons');
  assert.equal(parsed.css, ELEMENT_CSS);

  const off = serializeThemeCssFile('Pads box', 'user-harbor', ELEMENT_CSS, false, 'pads');
  assert.match(off, /"element":"pads","enabled":false/);
  assert.equal(parseThemeCssFile(off).enabled, false);
  assert.equal(parseThemeCssFile(off).element, 'pads');

  const colour = serializeThemeCssFile('Neon', 'dark', COLOR_CSS);
  assert.equal(colour.includes('element'), false);
  const oldParsed = parseThemeCssFile(colour);
  assert.equal('element' in oldParsed, false);
  assert.equal(oldParsed.css, COLOR_CSS);

  assert.equal(
    parseThemeCssFile('/* sidetone-snippet {"name":"Bad","theme":"dark","element":"nope"} */\ncolor: red;'),
    null,
  );
  assert.throws(
    () => serializeThemeCssFile('Bad', 'dark', 'color: red;', true, 'nope'),
    /UI element|Unknown/i,
  );
});

test('theme format round trip carries colour and element snippets and rejects bad targets', () => {
  const doc = themeDoc(2);
  const text = format.serializeThemeFile(doc, null, {
    id: 'user-harbor',
    snippets: [
      { name: 'Neon', css: COLOR_CSS, enabled: true },
      { name: 'Button glow', element: 'buttons', css: ELEMENT_CSS, enabled: false },
    ],
  });
  const portable = JSON.parse(text);
  assert.equal(portable.version, 2);
  assert.equal(portable.snippets[0].name, 'Neon');
  assert.equal('element' in portable.snippets[0], false);
  assert.equal(portable.snippets[1].element, 'buttons');
  assert.equal(portable.snippets[1].css, ELEMENT_CSS);
  assert.equal(text.includes('2.0.0'), false);

  const parsed = format.parseThemePortableText(text);
  assert.equal(parsed.snippets.length, 2);
  assert.equal('element' in parsed.snippets[0], false);
  assert.equal(parsed.snippets[1].element, 'buttons');
  assert.equal(parsed.snippets[1].css, ELEMENT_CSS);
  assert.equal(parsed.snippets[1].enabled, false);

  // Older complete files without an element field still load unchanged.
  const oldText = format.serializeThemeFile(doc, null, {
    snippets: [{ name: 'Old', css: COLOR_CSS, enabled: true }],
  });
  const oldParsed = format.parseThemePortableText(oldText);
  assert.equal('element' in oldParsed.snippets[0], false);

  assert.throws(
    () =>
      format.parseThemePortableText(
        JSON.stringify({
          ...doc,
          snippets: [{ name: 'Bad', element: 'script', css: 'color: red;', enabled: true }],
        }),
      ),
    (err) => err.code === 'INVALID_SNIPPET' && /unknown element/i.test(err.message),
  );
  assert.throws(
    () =>
      format.parseThemePortableText(
        JSON.stringify({
          ...doc,
          snippets: [{ name: 'Bad', element: 'buttons', css: ':root { --accent: #fff; }', enabled: true }],
        }),
      ),
    (err) => err.code === 'INVALID_SNIPPET' && /without a selector|braces/i.test(err.message),
  );
  assert.throws(
    () =>
      format.parseThemePortableText(
        JSON.stringify({
          ...doc,
          snippets: [{ name: 'Bad', element: 'buttons', css: 'display: none;', enabled: true }],
        }),
      ),
    (err) => err.code === 'INVALID_SNIPPET' && /not allowed/i.test(err.message),
  );
});

test('store saves, loads, renames and toggles element snippets with one active snippet', async () => {
  const { dir, store } = await tempStore();
  const saved = await store.save({
    themeId: 'dark',
    name: 'Button glow',
    element: 'buttons',
    css: ELEMENT_CSS,
  });
  assert.equal(saved.file, 'button-glow.css');
  assert.equal(saved.element, 'buttons');
  assert.equal(saved.enabled, true);
  const raw = await fsp.readFile(path.join(dir, 'button-glow.css'), 'utf8');
  assert.match(raw, /"element":"buttons"/);
  assert.ok(raw.endsWith(ELEMENT_CSS));

  const listed = await store.list('dark');
  assert.deepEqual(listed.snippets, [
    { file: 'button-glow.css', name: 'Button glow', themeId: 'dark', enabled: true, element: 'buttons' },
  ]);
  const loaded = await store.load('dark', 'button-glow.css');
  assert.equal(loaded.element, 'buttons');
  assert.equal(loaded.css, ELEMENT_CSS);
  assert.equal(await store.activeCss('dark'), ELEMENT_CSS);

  // A colour snippet can be saved with unsafe element properties only as :root CSS.
  await assert.rejects(
    () => store.save({ themeId: 'dark', name: 'Bad', css: 'display: none;' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS',
  );

  // Turning on an element snippet turns the active colour snippet off.
  const colour = await store.save({ themeId: 'dark', name: 'Neon', css: COLOR_CSS });
  assert.equal(colour.enabled, true);
  const afterColour = await store.list('dark');
  assert.equal(afterColour.snippets.find((item) => item.file === 'button-glow.css').enabled, false);
  assert.equal(afterColour.snippets.find((item) => item.file === 'neon.css').enabled, true);
  assert.ok(afterColour.snippets.find((item) => item.file === 'button-glow.css').element === 'buttons');

  const enabled = await store.setEnabled({ themeId: 'dark', file: 'button-glow.css', enabled: true });
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.element, 'buttons');
  const oneOn = await store.list('dark');
  assert.equal(oneOn.snippets.filter((item) => item.enabled).length, 1);
  assert.equal(oneOn.activeFile, 'button-glow.css');
  assert.equal(oneOn.snippets.find((item) => item.file === 'neon.css').enabled, false);
  assert.equal(await store.activeCss('dark'), ELEMENT_CSS);

  const renamed = await store.rename({ themeId: 'dark', file: 'button-glow.css', name: 'Card edge' });
  assert.equal(renamed.name, 'Card edge');
  assert.equal(renamed.element, 'buttons');
  assert.equal(renamed.enabled, true);
  const snapshots = await store.snapshotAll();
  const elementRecord = snapshots.find((item) => item.name === 'Card edge');
  assert.equal(elementRecord.element, 'buttons');
  assert.equal(snapshots.filter((item) => item.enabled).length, 1);

  // Editing element CSS validates against the target and rejects unsafe CSS.
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'card-edge.css', css: 'display: none;' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS',
  );
  const changed = await store.save({
    themeId: 'dark',
    file: 'card-edge.css',
    element: 'cards',
    css: 'border-radius: 16px;',
  });
  assert.equal(changed.element, 'cards');
  assert.equal(changed.enabled, true);

  // A fresh store reloads the element target from the header.
  const fresh = createThemeCssStore({ userData: path.dirname(dir) });
  const reloaded = await fresh.load('dark', 'card-edge.css');
  assert.equal(reloaded.element, 'cards');
  assert.equal(reloaded.enabled, true);
  assert.equal(reloaded.css, 'border-radius: 16px;');
  const freshList = await fresh.list('dark');
  assert.equal(freshList.snippets.find((item) => item.file === 'neon.css').enabled, false);
});

test('profiles and restores keep element snippets and skip unknown targets', async () => {
  const parsed = parseProfileSnippets([
    {
      file: 'button.css',
      name: 'Button glow',
      themeId: 'dark',
      enabled: true,
      element: 'buttons',
      css: ELEMENT_CSS,
    },
    {
      file: 'bad-target.css',
      name: 'Bad target',
      themeId: 'dark',
      enabled: false,
      element: 'script',
      css: 'color: #ffffff;',
    },
    {
      file: 'bad-css.css',
      name: 'Bad CSS',
      themeId: 'dark',
      enabled: false,
      element: 'buttons',
      css: 'display: none;',
    },
  ]);
  assert.equal(parsed.present, true);
  assert.equal(parsed.snippets.length, 1);
  assert.equal(parsed.snippets[0].element, 'buttons');
  assert.equal(parsed.snippets[0].css, ELEMENT_CSS);
  assert.equal(parsed.skipped.length, 2);

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-element-profile-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const restored = await service.replaceThemes([], parsed.snippets);
  assert.equal(restored.count, 0);
  await restored.swap.commit();
  await service.stop();

  const reloadedStore = createThemeCssStore({ userData: root });
  const loaded = await reloadedStore.load('dark', 'button.css');
  assert.equal(loaded.element, 'buttons');
  assert.equal(loaded.enabled, true);
  assert.equal(loaded.css, ELEMENT_CSS);
  const listed = await reloadedStore.list('dark');
  assert.equal(listed.snippets.length, 1);
  assert.equal(listed.snippets[0].element, 'buttons');
});
