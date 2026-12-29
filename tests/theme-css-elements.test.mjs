// Element CSS rules in one CSS box: allowed class selectors, safe properties,
// legacy element conversion, metadata/format round trips, store persistence,
// one active snippet per theme and the 64 KB size limit.
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

const require = createRequire(import.meta.url);
const { COLOR_TOKENS } = require('../dist/src/shared/themes.js');
const {
  MAX_THEME_CSS_BYTES,
  MAX_THEME_CSS_SNIPPET_BYTES,
  THEME_ELEMENTS,
  THEME_ELEMENT_COLOR_PROPERTIES,
  THEME_ELEMENT_PROPERTIES,
  ThemeCssError,
  legacyElementCssToRules,
  normalizeSnippetCssInput,
  parseThemeCssFile,
  serializeThemeCssFile,
  snippetCssForLayer,
  validateSnippetCss,
  validateThemeCss,
} = require('../dist/src/shared/theme-css.js');
const { THEME_CSS_EXAMPLE } = require('../dist/src/shared/theme-css-example.js');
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
const BUTTON_RULES = `.buttons {\n${ELEMENT_CSS}\n}`;
const COLOR_CSS = ':root { --accent: #ff0055; }';
const MIXED_CSS = `${COLOR_CSS}\n\n${BUTTON_RULES}`;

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

test('Insert example is a valid full sample with :root tokens, all 13 selectors and every property kind', () => {
  assert.equal(validateSnippetCss(THEME_CSS_EXAMPLE), THEME_CSS_EXAMPLE);
  const bytes = new TextEncoder().encode(THEME_CSS_EXAMPLE).byteLength;
  assert.ok(bytes < 8 * 1024, `example is ${bytes} bytes, well under 64 KB`);
  assert.match(THEME_CSS_EXAMPLE, /^\/\* Sample snippet:[\s\S]*\*\//, 'the sample starts with a clear sample comment');

  const blocks = [...THEME_CSS_EXAMPLE.matchAll(/([:.][a-z-]+)\s*\{([^}]*)\}/g)].map((match) => ({
    selector: match[1],
    body: match[2],
  }));
  assert.equal(blocks[0].selector, ':root');
  for (const element of THEME_ELEMENTS) {
    const id = `.${element.id}`;
    const matches = blocks.filter((block) => block.selector === id);
    assert.equal(matches.length, 1, `the example has one ${id} rule`);
    const properties = [...matches[0].body.matchAll(/^\s*([a-z-]+)\s*:/gm)].map((m) => m[1]);
    assert.ok(properties.length >= 4, `${id} uses several safe properties`);
    for (const property of properties) {
      assert.ok(THEME_ELEMENT_PROPERTIES.includes(property), `${property} in ${id} is a safe property`);
    }
    assert.match(matches[0].body, /var\(--[a-z-]+\)/, `${id} uses a colour token via var()`);
  }
  const used = new Set(
    blocks
      .filter((block) => block.selector !== ':root')
      .flatMap((block) => [...block.body.matchAll(/^\s*([a-z-]+)\s*:/gm)].map((m) => m[1])),
  );
  const propertyKinds = {
    background: ['background', 'background-color'],
    border: ['border', 'border-color', 'border-style', 'border-width'],
    radius: ['border-radius'],
    shadow: ['box-shadow', 'text-shadow'],
    color: ['color'],
    font: [
      'font-size',
      'font-style',
      'font-weight',
      'letter-spacing',
      'line-height',
      'text-align',
      'text-decoration',
      'text-transform',
    ],
    spacing: ['margin', 'padding'],
    opacity: ['opacity'],
    outline: ['outline', 'outline-color', 'outline-style', 'outline-width', 'outline-offset'],
  };
  for (const [kind, properties] of Object.entries(propertyKinds)) {
    assert.ok(
      properties.some((property) => used.has(property)),
      `the example shows the ${kind} property kind`,
    );
  }
  const tokenNames = new Set(COLOR_TOKENS);
  const rootTokens = [...blocks[0].body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
  for (const token of rootTokens) {
    assert.ok(tokenNames.has(token), `:root sets the known colour token ${token}`);
  }
  for (const token of THEME_CSS_EXAMPLE.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
    assert.ok(tokenNames.has(token[1]), `var(${token[1]}) references a colour token`);
  }

  // The mapped layer uses the real app selectors, never the sample class names.
  const layer = snippetCssForLayer(THEME_CSS_EXAMPLE);
  assert.match(layer, /\.sidebar \{/, 'the sidebar selector is already a real app selector');
  for (const element of THEME_ELEMENTS) {
    if (element.selector === `.${element.id}`) continue;
    assert.equal(layer.includes(`.${element.id} {`), false, `${element.id} is mapped to its real selector`);
  }
  assert.match(layer, /\.sideNav \.navItem \{/);
  assert.match(layer, /\.btn \{/);
  assert.match(layer, /\.edInput, \.edSelect \{/);
  assert.ok(layer.includes('.top-bar {'), 'top bar maps to the real window bar wrapper');
  assert.ok(layer.includes('.searchWrap {'), 'search bars map to the visible search wrapper');
  assert.ok(
    layer.includes('dialog, .drawer, .addWindow, .themeDeleteDialog, .whatsNewDialog {'),
    'dialogs map to the real dialog surfaces',
  );

  // Main text, muted text and accent text pairs stay well above the 2:1 rule.
  const tokens = Object.fromEntries(
    [...blocks[0].body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((match) => [
      match[1],
      match[2].trim(),
    ]),
  );
  const luminance = (hex) => {
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const linear = channels.map((value) =>
      value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const contrast = (a, b) => {
    const first = luminance(a);
    const second = luminance(b);
    return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
  };
  const pairs = [
    ['--text', '--bg'],
    ['--text', '--sidebar'],
    ['--text', '--surface'],
    ['--text', '--surface-2'],
    ['--text', '--surface-3'],
    ['--muted', '--surface'],
    ['--muted', '--surface-2'],
    ['--accent-text', '--accent-soft'],
    ['--on-accent', '--accent'],
    ['--on-accent', '--accent-hover'],
    ['--text-soft', '--surface-2'],
  ];
  for (const [foreground, background] of pairs) {
    assert.match(tokens[foreground], /^#[0-9a-f]{6}$/i, `${foreground} is a hex colour`);
    assert.match(tokens[background], /^#[0-9a-f]{6}$/i, `${background} is a hex colour`);
    const ratio = contrast(tokens[foreground], tokens[background]);
    assert.ok(ratio >= 4.5, `${foreground} on ${background} has ${ratio.toFixed(2)}:1 contrast`);
  }
});

test('element CSS maps to selectors that exist in the real app markup and styles', async () => {
  const html = await fsp.readFile(new URL('../src/index.html', import.meta.url), 'utf8');
  const styles = await fsp.readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const dynamicFiles = [
    'renderer.ts',
    'renderer-core.ts',
    'renderer-library.ts',
    'renderer-extensions.ts',
    'renderer-recording.ts',
    'deck.ts',
  ];
  const dynamic = (
    await Promise.all(
      dynamicFiles.map((file) =>
        fsp.readFile(new URL(`../src/${file}`, import.meta.url), 'utf8').catch(() => ''),
      ),
    )
  ).join('\n');
  const byId = Object.fromEntries(THEME_ELEMENTS.map((element) => [element.id, element.selector]));
  assert.equal(byId['top-bar'], '.top-bar', 'top bar styles the real window bar wrapper');
  assert.match(html, /class="top-bar" id="windowBar"/, 'the top bar wrapper exists in index.html');
  assert.equal(byId['search-bars'], '.searchWrap', 'search bars style the visible pill wrapper');
  assert.equal(
    byId['dialogs'],
    'dialog, .drawer, .addWindow, .themeDeleteDialog, .whatsNewDialog',
    'dialogs style the real dialog panels and the drawer',
  );
  for (const element of THEME_ELEMENTS) {
    for (const part of element.selector.split(',').map((value) => value.trim())) {
      for (const token of part.split(/\s+/)) {
        const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        assert.match(
          styles,
          new RegExp(`${escaped}(?![A-Za-z0-9_-])`),
          `${element.id} target ${token} exists in styles.css`,
        );
        if (token.startsWith('.')) {
          const name = token.slice(1);
          assert.match(
            `${html}\n${dynamic}`,
            new RegExp(`\\b${name}\\b`),
            `${element.id} target ${token} is used in app markup`,
          );
        } else {
          assert.match(html, new RegExp(`<${token}\\b`, 'i'), `${element.id} target ${token} is real markup`);
        }
      }
    }
  }
});

test('allowed element selectors and safe properties are fixed and map to real selectors', () => {
  const ids = THEME_ELEMENTS.map((element) => element.id);
  assert.equal(ids.length, 13);
  assert.equal(new Set(ids).size, ids.length, 'element ids are unique');
  assert.deepEqual(
    ids,
    [
      'sidebar',
      'nav-buttons',
      'buttons',
      'cards',
      'page-headers',
      'top-bar',
      'pads',
      'pad-names',
      'pad-details',
      'collection-tabs',
      'inputs',
      'search-bars',
      'dialogs',
    ],
    'the allowed class selector list is stable',
  );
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
  for (const element of THEME_ELEMENTS) {
    const selector = `.${element.id}`;
    const css = `${selector} {\n  color: var(--accent);\n}`;
    assert.equal(validateSnippetCss(css), css);
    assert.equal(snippetCssForLayer(css), `${element.selector} {\n  color: var(--accent);\n}`);
  }
  for (const property of THEME_ELEMENT_COLOR_PROPERTIES) {
    assert.ok(THEME_ELEMENT_PROPERTIES.includes(property), `${property} is a safe property`);
    const css = `.pads {\n  ${property}: var(--accent);\n}`;
    assert.equal(validateSnippetCss(css), css);
  }
  const nonColorProperties = THEME_ELEMENT_PROPERTIES.filter(
    (property) => !THEME_ELEMENT_COLOR_PROPERTIES.includes(property),
  );
  assert.ok(nonColorProperties.length > 0);
  for (const property of nonColorProperties) {
    const css = `.buttons {\n  ${property}: var(--accent);\n}`;
    assert.throws(
      () => validateSnippetCss(css),
      (err) =>
        err instanceof ThemeCssError && err.code === 'INVALID_CSS' && /colour propert/i.test(err.message),
      `${property} rejects colour tokens`,
    );
  }
  assert.throws(
    () => validateSnippetCss('.buttons { padding: calc(var(--accent) + 4px); }'),
    (err) => err instanceof ThemeCssError && /colour propert/i.test(err.message),
    'var() inside calc() is rejected in a non-colour property',
  );
  for (const token of COLOR_TOKENS) {
    const css = `.buttons {\n  color: var(${token});\n}`;
    assert.equal(validateSnippetCss(css), css, token);
  }
  assert.throws(() => validateSnippetCss('.buttons { color: var(--font-ui); }'), /colour token/i);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('display'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('position'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('content'), false);
  assert.equal(
    snippetCssForLayer(MIXED_CSS),
    `${COLOR_CSS}\n\n.btn {\n${ELEMENT_CSS}\n}`,
    'mixed boxes keep colour rules and map element selectors',
  );
  assert.equal(snippetCssForLayer(COLOR_CSS), COLOR_CSS);
  assert.equal(snippetCssForLayer('  '), '  ');
});

test('snippet CSS accepts mixed :root and allowed element rules and rejects everything else', () => {
  const good = [
    '',
    '/* only a comment */',
    COLOR_CSS,
    MIXED_CSS,
    '.buttons {\n  background: linear-gradient(135deg, #151a20, var(--surface));\n}',
    '.cards { color: color-mix(in srgb, var(--accent) 50%, #ffffff); opacity: 0.85; }',
    '.pads { padding: 8px 12px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4); }',
    '.inputs { border: 1px solid var(--line); font-size: calc(12px + 1px); }',
    '.search-bars { text-transform: uppercase; margin: 0 auto; }',
    '.dialogs { background-color: #151a20; border-radius: 12px; }',
    '/* note */\n:root {\n  --accent: #6f4bf0;\n}\n\n/* buttons */\n.buttons {\n  color: #ffffff;\n}\n',
  ];
  for (const css of good) {
    assert.equal(validateSnippetCss(css), css, css);
  }

  const bad = [
    ['body { color: red; }', /Unknown selector/i],
    ['.button { color: red; }', /Unknown selector/i],
    ['.sidebar .btn { color: red; }', /Unknown selector/i],
    ['.sidebar > .btn { color: red; }', /Unknown selector/i],
    ['.sidebar, .buttons { color: red; }', /Unknown selector/i],
    [':root, .buttons { color: red; }', /Unknown selector/i],
    ['.buttons { .pads { color: red; } }', /nested|Only declarations/i],
    ['.buttons { display: none; }', /not allowed/i],
    ['.pads { position: fixed; }', /not allowed/i],
    ['.buttons { content: "x"; }', /content/i],
    ['.buttons { background: url(https://example.com/x.png); }', /url\(\)/i],
    ['.buttons { background-image: linear-gradient(#fff, #000); }', /not allowed/i],
    ['.buttons { color: red !important; }', /!important/i],
    ['.buttons { color: expression(alert(1)); }', /expression/i],
    ['.buttons { color: #fff }', /semicolon/i],
    ['.buttons { color red; }', /property: value/i],
    ['.buttons { color: ; }', /property: value|needs a value/i],
    ['.buttons { color: var(--font-ui); }', /colour token/i],
    ['.buttons { color: attr(data-x); }', /not allowed/i],
    ['.buttons { color: "red"; }', /Quotes/i],
    ['.buttons { color: #12; }', /hex/i],
    ['@import url(x);', /At-rules/i],
    ['.buttons { color: <b>red</b>; }', /declarations|allowed/i],
    ['.buttons { color: red; display: block; }', /not allowed/i],
    ['.buttons { color: red; } .unknown { color: blue; }', /Unknown selector/i],
    ['.buttons { color: red; } }', /unmatched closing/i],
    ['.buttons { color: red;', /not closed/i],
    [':root { --accent: #fff;', /not closed/i],
    ['color: #fff;', /Unknown selector/i],
  ];
  for (const [css, pattern] of bad) {
    assert.throws(
      () => validateSnippetCss(css),
      (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && pattern.test(err.message),
      css,
    );
  }
  // Unknown selectors name :root and every allowed class selector.
  assert.throws(
    () => validateSnippetCss('body { color: red; }'),
    (err) =>
      /:root/.test(err.message) &&
      THEME_ELEMENTS.every((element) => err.message.includes(`.${element.id}`)),
    'selector error lists the allowed selectors',
  );
  assert.throws(
    () => validateSnippetCss(`.buttons { color: ${'#fff '.repeat(14000)}; }`),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
  );
  // theme.css keeps the colour-only validator.
  assert.equal(validateThemeCss(COLOR_CSS), COLOR_CSS);
  assert.throws(
    () => validateThemeCss(`${COLOR_CSS}\n.buttons { color: red; }`),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && /:root/i.test(err.message),
  );
  assert.equal(legacyElementCssToRules(ELEMENT_CSS, 'buttons'), BUTTON_RULES);
  assert.throws(() => legacyElementCssToRules('color: red;', 'not-an-element'), /Unknown/i);
});

test('64 KB per snippet holds all 13 selectors in one box and rejects over-limit CSS', async () => {
  const typicalValue = '0 '.repeat(16);
  const typicalCss = THEME_ELEMENTS.map(
    (element) =>
      `.${element.id} {\n${THEME_ELEMENT_PROPERTIES.map((property) => `  ${property}: ${typicalValue.trim()};`).join('\n')}\n}`,
  ).join('\n\n');
  const typicalBytes = new TextEncoder().encode(typicalCss).byteLength;
  assert.equal(validateSnippetCss(typicalCss), typicalCss);
  assert.equal(typicalBytes, 16360, 'typical all-13 box is 16,360 bytes');
  assert.ok(typicalBytes < 20 * 1024, `typical all-13 box is ${typicalBytes} bytes`);

  // The validator caps one value at 160 characters; all 13 selectors with all
  // 26 properties at that cap still fits under 64 KB.
  const maxValue = `${'0 '.repeat(79)}00`;
  assert.equal(maxValue.length, 160);
  const maxCss = THEME_ELEMENTS.map(
    (element) =>
      `.${element.id} {\n${THEME_ELEMENT_PROPERTIES.map((property) => `  ${property}: ${maxValue};`).join('\n')}\n}`,
  ).join('\n\n');
  const maxBytes = new TextEncoder().encode(maxCss).byteLength;
  assert.equal(validateSnippetCss(maxCss), maxCss);
  assert.equal(maxBytes, 59962, 'maximum all-13 box is 59,962 bytes');
  assert.ok(maxBytes < MAX_THEME_CSS_BYTES, `maximum all-13 box is ${maxBytes} bytes`);
  assert.ok(maxBytes < 60 * 1024, `maximum all-13 box has headroom (${maxBytes} bytes)`);

  const tooLarge = `.buttons {\n  color: ${'#fff '.repeat(14000)};\n}`;
  assert.ok(new TextEncoder().encode(tooLarge).byteLength > MAX_THEME_CSS_BYTES);
  assert.throws(
    () => validateSnippetCss(tooLarge),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /\d+ bytes.*64 KB/.test(err.message),
  );

  const { dir, store } = await tempStore();
  const saved = await store.save({ themeId: 'dark', name: 'All elements', css: typicalCss });
  assert.equal(saved.enabled, true);
  assert.equal(saved.css, typicalCss);
  assert.equal(await store.activeCss('dark'), typicalCss);
  const oversized = await store.save({ themeId: 'dark', name: 'Too big', css: tooLarge }).then(
    () => null,
    (err) => err,
  );
  assert.ok(oversized instanceof ThemeCssError);
  assert.equal(oversized.code, 'CSS_TOO_LARGE');
  assert.match(oversized.message, /64 KB/);
  assert.deepEqual(
    (await fsp.readdir(dir)).filter((name) => name.endsWith('.css')),
    ['all-elements.css'],
    'an over-limit snippet writes nothing',
  );
});

test('maximum-size legacy element snippet converts and loads within the snippet limit', async () => {
  const { dir, store } = await tempStore();
  const prefix = 'color: #ffffff;/*';
  const suffix = '*/';
  const raw = `${prefix}${'x'.repeat(MAX_THEME_CSS_BYTES - Buffer.byteLength(prefix) - Buffer.byteLength(suffix))}${suffix}`;
  assert.equal(Buffer.byteLength(raw), MAX_THEME_CSS_BYTES);
  const oldText =
    '/* sidetone-snippet {"name":"Big legacy","theme":"dark","element":"collection-tabs"} */\n' + raw;
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, 'big-legacy.css'), oldText, 'utf8');

  const loaded = await store.load('dark', 'big-legacy.css');
  const expected = `.collection-tabs {\n${raw}\n}`;
  assert.equal(loaded.css, expected);
  assert.equal(Buffer.byteLength(loaded.css), MAX_THEME_CSS_SNIPPET_BYTES);
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'big-legacy.css', css: loaded.css }),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
    'saving the converted CSS as new-format CSS still needs 64 KB or less',
  );

  const fresh = createThemeCssStore({ userData: path.dirname(dir) });
  const reloaded = await fresh.load('dark', 'big-legacy.css');
  assert.equal(reloaded.css, expected);
  assert.equal(
    (await fsp.readFile(path.join(dir, 'big-legacy.css'), 'utf8')).includes('"element"'),
    true,
    'the untouched old file keeps its legacy header on disk',
  );
  assert.throws(
    () => validateSnippetCss(`${expected} `),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
  );
});

test('canonical snippet CSS is capped at exactly 64 KB while legacy wrapper keeps 21 bytes', async () => {
  const paddedCss = (bytes) => {
    const prefix = ':root { --accent: #123456; }\n/*';
    const suffix = '*/';
    const padding = bytes - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
    assert.ok(padding >= 0, `padded CSS needs a non-negative pad (${bytes} bytes)`);
    const css = `${prefix}${'x'.repeat(padding)}${suffix}`;
    assert.equal(Buffer.byteLength(css), bytes);
    return css;
  };
  const maxCss = paddedCss(MAX_THEME_CSS_BYTES);
  const overCss = paddedCss(MAX_THEME_CSS_BYTES + 1);
  assert.equal(normalizeSnippetCssInput(maxCss), maxCss, 'exactly 64 KB canonical CSS is accepted');
  assert.throws(
    () => normalizeSnippetCssInput(overCss),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
    '65,537 bytes canonical CSS is rejected',
  );

  const { dir, store } = await tempStore();
  const saved = await store.save({ themeId: 'dark', name: 'Canonical max', css: maxCss });
  assert.equal(saved.css, maxCss);
  assert.equal((await store.load('dark', saved.file)).css, maxCss);
  const overSave = await store.save({ themeId: 'dark', name: 'Canonical over', css: overCss }).then(
    () => null,
    (err) => err,
  );
  assert.ok(overSave instanceof ThemeCssError);
  assert.equal(overSave.code, 'CSS_TOO_LARGE');
  assert.match(overSave.message, /64 KB/);

  // A new-format file on disk over 64 KB is rejected; an old element file with
  // the same raw CSS size still converts and loads with 21 bytes extra.
  const overFile = serializeThemeCssFile('Canonical over file', 'dark', overCss);
  await fsp.writeFile(path.join(dir, 'canonical-over.css'), overFile, 'utf8');
  const loadOver = await store.load('dark', 'canonical-over.css').then(
    () => null,
    (err) => err,
  );
  assert.ok(loadOver instanceof ThemeCssError);
  assert.equal(loadOver.code, 'CSS_TOO_LARGE');
  assert.match(loadOver.message, /64 KB/);

  const legacyRawPrefix = 'color: #ffffff;/*';
  const legacyRawSuffix = '*/';
  const legacyRaw = `${legacyRawPrefix}${'x'.repeat(
    MAX_THEME_CSS_BYTES - Buffer.byteLength(legacyRawPrefix) - Buffer.byteLength(legacyRawSuffix),
  )}${legacyRawSuffix}`;
  assert.equal(Buffer.byteLength(legacyRaw), MAX_THEME_CSS_BYTES);
  const converted = normalizeSnippetCssInput(legacyRaw, 'collection-tabs');
  assert.equal(Buffer.byteLength(converted), MAX_THEME_CSS_SNIPPET_BYTES);
  assert.throws(
    () => normalizeSnippetCssInput(converted),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
  );
  assert.throws(
    () => validateSnippetCss(`${converted} `),
    (err) => err instanceof ThemeCssError && err.code === 'CSS_TOO_LARGE' && /64 KB/.test(err.message),
  );
});

test('snippet metadata round trip uses new syntax and converts old element headers', () => {
  const text = serializeThemeCssFile('Button glow', 'dark', BUTTON_RULES, true);
  assert.equal(text.includes('"element"'), false);
  const parsed = parseThemeCssFile(text);
  assert.equal(parsed.name, 'Button glow');
  assert.equal(parsed.themeId, 'dark');
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.legacy, false);
  assert.equal('element' in parsed, false);
  assert.equal(parsed.css, BUTTON_RULES);

  const off = serializeThemeCssFile('Pads box', 'user-harbor', '.pads { color: #ffffff; }', false);
  assert.match(off, /"enabled":false/);
  assert.equal(parseThemeCssFile(off).enabled, false);
  assert.equal(parseThemeCssFile(off).css, '.pads { color: #ffffff; }');

  const colour = serializeThemeCssFile('Neon', 'dark', COLOR_CSS);
  assert.equal(colour.includes('element'), false);
  const colourParsed = parseThemeCssFile(colour);
  assert.equal('element' in colourParsed, false);
  assert.equal(colourParsed.css, COLOR_CSS);

  // Old snippets from the first per-element version convert on read.
  const legacy =
    '/* sidetone-snippet {"name":"Button glow","theme":"dark","element":"buttons","enabled":false} */\n' +
    ELEMENT_CSS;
  const legacyParsed = parseThemeCssFile(legacy);
  assert.equal(legacyParsed.name, 'Button glow');
  assert.equal(legacyParsed.enabled, false);
  assert.equal(legacyParsed.legacy, true);
  assert.equal('element' in legacyParsed, false);
  assert.equal(legacyParsed.css, BUTTON_RULES);

  assert.equal(
    parseThemeCssFile('/* sidetone-snippet {"name":"Bad","theme":"dark","element":"nope"} */\ncolor: red;'),
    null,
  );
});

test('theme format round trip uses new syntax and reads old element snippets', () => {
  const doc = themeDoc(2);
  const text = format.serializeThemeFile(doc, null, {
    id: 'user-harbor',
    snippets: [
      { name: 'Neon', css: COLOR_CSS, enabled: true },
      { name: 'Button glow', css: BUTTON_RULES, enabled: false },
    ],
  });
  const portable = JSON.parse(text);
  assert.equal(portable.version, 2);
  assert.equal(portable.snippets[0].name, 'Neon');
  assert.equal('element' in portable.snippets[0], false);
  assert.equal('element' in portable.snippets[1], false);
  assert.equal(portable.snippets[1].css, BUTTON_RULES);
  assert.equal(text.includes('2.0.0'), false);

  const parsed = format.parseThemePortableText(text);
  assert.equal(parsed.snippets.length, 2);
  assert.equal('element' in parsed.snippets[1], false);
  assert.equal(parsed.snippets[1].css, BUTTON_RULES);
  assert.equal(parsed.snippets[1].enabled, false);

  // Old complete files with an element field still load and convert.
  const legacyParsed = format.parseThemePortableText(
    JSON.stringify({
      ...doc,
      snippets: [{ name: 'Button glow', element: 'buttons', css: ELEMENT_CSS, enabled: false }],
    }),
  );
  assert.equal(legacyParsed.snippets.length, 1);
  assert.equal('element' in legacyParsed.snippets[0], false);
  assert.equal(legacyParsed.snippets[0].css, BUTTON_RULES);
  assert.equal(legacyParsed.snippets[0].enabled, false);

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
    (err) => err.code === 'INVALID_SNIPPET' && /nested|Only declarations|braces/i.test(err.message),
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
  assert.throws(
    () =>
      format.parseThemePortableText(
        JSON.stringify({
          ...doc,
          snippets: [{ name: 'Bad', css: '.unknown { color: red; }', enabled: true }],
        }),
      ),
    (err) => err.code === 'INVALID_SNIPPET' && /Unknown selector/i.test(err.message),
  );
});

test('store saves, loads, renames and toggles mixed CSS boxes with one active snippet', async () => {
  const { dir, store } = await tempStore();
  const saved = await store.save({ themeId: 'dark', name: 'Button glow', css: MIXED_CSS });
  assert.equal(saved.file, 'button-glow.css');
  assert.equal('element' in saved, false);
  assert.equal(saved.enabled, true);
  assert.equal(saved.css, MIXED_CSS);
  const raw = await fsp.readFile(path.join(dir, 'button-glow.css'), 'utf8');
  assert.equal(raw.includes('"element"'), false);
  assert.ok(raw.endsWith(MIXED_CSS));

  const listed = await store.list('dark');
  assert.deepEqual(listed.snippets, [
    { file: 'button-glow.css', name: 'Button glow', themeId: 'dark', enabled: true },
  ]);
  const loaded = await store.load('dark', 'button-glow.css');
  assert.equal('element' in loaded, false);
  assert.equal(loaded.css, MIXED_CSS);
  assert.equal(await store.activeCss('dark'), MIXED_CSS);

  // Old element save requests still work and are stored in the new syntax.
  const legacyRequest = await store.save({
    themeId: 'dark',
    name: 'Legacy API',
    element: 'buttons',
    css: 'border-radius: 8px;',
  });
  assert.equal(legacyRequest.css, '.buttons {\nborder-radius: 8px;\n}');
  const legacyRaw = await fsp.readFile(path.join(dir, 'legacy-api.css'), 'utf8');
  assert.equal(legacyRaw.includes('"element"'), false);

  await assert.rejects(
    () => store.save({ themeId: 'dark', name: 'Bad', css: 'display: none;' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS',
  );
  await assert.rejects(
    () => store.save({ themeId: 'dark', name: 'Bad selector', css: '.evil { display: none; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS' && /Unknown selector/i.test(err.message),
  );

  // Turning on a colour snippet turns the active mixed snippet off, and back.
  const colour = await store.save({ themeId: 'dark', name: 'Neon', css: COLOR_CSS });
  assert.equal(colour.enabled, true);
  const afterColour = await store.list('dark');
  assert.equal(afterColour.snippets.find((item) => item.file === 'button-glow.css').enabled, false);
  assert.equal(afterColour.snippets.find((item) => item.file === 'neon.css').enabled, true);
  assert.equal('element' in afterColour.snippets.find((item) => item.file === 'button-glow.css'), false);

  const enabled = await store.setEnabled({ themeId: 'dark', file: 'button-glow.css', enabled: true });
  assert.equal(enabled.enabled, true);
  assert.equal('element' in enabled, false);
  const oneOn = await store.list('dark');
  assert.equal(oneOn.snippets.filter((item) => item.enabled).length, 1);
  assert.equal(oneOn.activeFile, 'button-glow.css');
  assert.equal(oneOn.snippets.find((item) => item.file === 'neon.css').enabled, false);
  assert.equal(await store.activeCss('dark'), MIXED_CSS);

  const renamed = await store.rename({ themeId: 'dark', file: 'button-glow.css', name: 'Card edge' });
  assert.equal(renamed.name, 'Card edge');
  assert.equal('element' in renamed, false);
  assert.equal(renamed.enabled, true);
  assert.equal(renamed.css, MIXED_CSS);
  const snapshots = await store.snapshotAll();
  const record = snapshots.find((item) => item.name === 'Card edge');
  assert.equal(record.css, MIXED_CSS);
  assert.equal('element' in record, false);
  assert.equal(snapshots.filter((item) => item.enabled).length, 1);

  // Editing element CSS validates the whole box and rejects unsafe CSS.
  await assert.rejects(
    () => store.save({ themeId: 'dark', file: 'card-edge.css', css: '.buttons { display: none; }' }),
    (err) => err instanceof ThemeCssError && err.code === 'INVALID_CSS',
  );
  const changed = await store.save({
    themeId: 'dark',
    file: 'card-edge.css',
    css: '.cards {\n  border-radius: 16px;\n}',
  });
  assert.equal(changed.enabled, true);
  assert.equal(changed.css, '.cards {\n  border-radius: 16px;\n}');

  // Old snippet files on disk load converted, and saving migrates them.
  const oldFile = path.join(dir, 'old-button.css');
  await fsp.writeFile(
    oldFile,
    '/* sidetone-snippet {"name":"Old button","theme":"dark","element":"buttons"} */\n' + ELEMENT_CSS,
    'utf8',
  );
  const fresh = createThemeCssStore({ userData: path.dirname(dir) });
  const oldLoaded = await fresh.load('dark', 'old-button.css');
  assert.equal('element' in oldLoaded, false);
  assert.equal(oldLoaded.css, BUTTON_RULES);
  await fresh.save({ themeId: 'dark', file: 'old-button.css', css: oldLoaded.css });
  const migratedRaw = await fsp.readFile(oldFile, 'utf8');
  assert.equal(migratedRaw.includes('"element"'), false);
  assert.match(migratedRaw, /"name":"Old button","theme":"dark"/);
  assert.ok(migratedRaw.endsWith(BUTTON_RULES));

  const freshList = await fresh.list('dark');
  assert.equal(freshList.snippets.find((item) => item.file === 'neon.css').enabled, false);
});

test('profiles and restores keep mixed boxes and convert old element snippets', async () => {
  const bigPrefix = 'color: #ffffff;/*';
  const bigSuffix = '*/';
  const bigLegacy = `${bigPrefix}${'x'.repeat(
    MAX_THEME_CSS_BYTES - Buffer.byteLength(bigPrefix) - Buffer.byteLength(bigSuffix),
  )}${bigSuffix}`;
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
      file: 'pads.css',
      name: 'Pad box',
      themeId: 'dark',
      enabled: false,
      css: '.pads { border-radius: 10px; }',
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
    {
      file: 'big-legacy.css',
      name: 'Big legacy',
      themeId: 'dark',
      enabled: false,
      element: 'collection-tabs',
      css: bigLegacy,
    },
  ]);
  assert.equal(parsed.present, true);
  assert.equal(parsed.snippets.length, 2);
  assert.equal('element' in parsed.snippets[0], false);
  assert.equal(parsed.snippets[0].css, BUTTON_RULES);
  assert.equal(parsed.snippets[1].css, '.pads { border-radius: 10px; }');
  assert.equal(parsed.skipped.length, 3);
  assert.ok(
    parsed.skipped.some((item) => item.name === 'Big legacy' && /too large/i.test(item.reason)),
    'a legacy profile snippet that grows over 64 KB is skipped with a clear reason',
  );

  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'sidetone-theme-element-profile-'));
  roots.push(root);
  const service = createThemeService({ userData: root });
  await service.start();
  const bigConverted = normalizeSnippetCssInput(bigLegacy, 'collection-tabs');
  assert.equal(Buffer.byteLength(bigConverted), MAX_THEME_CSS_SNIPPET_BYTES);
  await assert.rejects(
    () =>
      service.replaceThemes([], [
        {
          file: 'big-legacy.css',
          name: 'Big legacy',
          themeId: 'dark',
          enabled: false,
          css: bigConverted,
        },
      ]),
    (err) => /too large/i.test(String(err?.message ?? err)),
    'profile restore refuses CSS over 64 KB before writing a new-format file',
  );
  const restored = await service.replaceThemes([], parsed.snippets);
  assert.equal(restored.count, 0);
  await restored.swap.commit();
  await service.stop();

  const reloadedStore = createThemeCssStore({ userData: root });
  const loaded = await reloadedStore.load('dark', 'button.css');
  assert.equal('element' in loaded, false);
  assert.equal(loaded.enabled, true);
  assert.equal(loaded.css, BUTTON_RULES);
  const listed = await reloadedStore.list('dark');
  const savedFiles = await fsp.readdir(path.join(root, 'themes'));
  const buttonFile = savedFiles.find((name) => name === 'button.css');
  assert.ok(buttonFile);
  assert.equal((await fsp.readFile(path.join(root, 'themes', buttonFile), 'utf8')).includes('"element"'), false);
  assert.equal(listed.snippets.length, 2);
  const padsLoaded = await reloadedStore.load('dark', 'pads.css');
  assert.equal(padsLoaded.css, '.pads { border-radius: 10px; }');
});
