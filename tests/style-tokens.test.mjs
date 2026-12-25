import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cssUrl = new URL('../src/styles.css', import.meta.url);
const themingUrl = new URL('../THEMING.md', import.meta.url);

const rawCss = readFileSync(cssUrl, 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
const rootMatches = [...css.matchAll(/:root\s*\{([^}]*)\}/g)];
assert.equal(rootMatches.length, 1, 'src/styles.css must have exactly one :root block: the Default token block');
const rootBlock = rootMatches[0][1];
const rootMasked = rootMatches[0][0].replace(/[^\n]/g, ' ');
const outside = css.slice(0, rootMatches[0].index) + rootMasked + css.slice(rootMatches[0].index + rootMatches[0][0].length);

const rootProps = [...rootBlock.matchAll(/([-\w]+)\s*:\s*([^;]+);/g)].map((match) => ({
  name: match[1],
  value: match[2].trim(),
}));
const rootTokens = new Map(rootProps.filter(({ name }) => name.startsWith('--')).map(({ name, value }) => [name, value]));

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const declarationRe = /([;{])\s*([-\w]+)\s*:\s*([^;{}]+?)(?=\s*(?:;|}))/g;
const declarations = [...outside.matchAll(declarationRe)].map((match) => ({
  prop: match[2],
  value: match[3].trim(),
  line: lineAt(outside, match.index + match[0].indexOf(match[3])),
}));

const NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise ' +
    'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
    'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan ' +
    'teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen ' +
    'accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field ' +
    'fieldtext graytext highlight highlighttext linktext mark marktext selecteditem selecteditemtext ' +
    'visitedtext'
  ).split(' '),
);

const HEX_COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-contrast|contrast-color|color|device-cmyk)\s*\(/gi;

test('the Default :root block is the token block and has no loose declarations', () => {
  assert.ok(rootProps.length > 0, 'the :root block is empty');
  const nonTokens = rootProps.filter(({ name }) => !name.startsWith('--'));
  assert.deepEqual(nonTokens, [{ name: 'font-family', value: 'var(--font-ui)' }]);
  const names = rootProps.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length, 'duplicate declaration in :root');
});

test('the app CSS has no loose colour values outside the Default token block', () => {
  const loose = [];
  for (const { prop, value, line } of declarations) {
    for (const match of value.matchAll(HEX_COLOUR)) {
      loose.push(`line ${line}: ${prop}: ${match[0]}`);
    }
    for (const match of value.matchAll(COLOUR_FUNCTION)) {
      loose.push(`line ${line}: ${prop}: ${match[0]}...`);
    }
    const valueWithoutVars = value.replace(/var\([^)]*\)/g, ' ');
    for (const match of valueWithoutVars.matchAll(/[a-zA-Z]+/g)) {
      if (NAMED_COLOURS.has(match[0].toLowerCase())) {
        loose.push(`line ${line}: ${prop}: ${match[0]}`);
      }
    }
  }
  assert.deepEqual(loose, [], `Use tokens or color-mix() derivations outside :root:\n${loose.join('\n')}`);
});

test('font families use the font tokens or inherit', () => {
  for (const token of ['--font-ui', '--font-mono', '--font-emoji']) {
    assert.ok(rootTokens.has(token), `missing font token ${token}`);
  }
  assert.equal(rootTokens.get('--font-ui'), '"Segoe UI", Inter, system-ui, -apple-system, sans-serif');
  assert.equal(rootTokens.get('--font-mono'), 'ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace');
  assert.equal(rootTokens.get('--font-emoji'), '"Segoe UI Emoji", "Apple Color Emoji", sans-serif');

  const fontFamilyRe = /font-family\s*:\s*([^;{}]+)/g;
  const families = [...outside.matchAll(fontFamilyRe)];
  assert.ok(families.length > 0, 'expected font-family declarations outside :root');
  for (const match of families) {
    const value = match[1].trim();
    assert.match(
      value,
      /^(?:var\(--font-(?:ui|mono|emoji)\)|inherit)$/,
      `font-family must use a font token: ${value} at line ${lineAt(outside, match.index)}`,
    );
  }
  for (const { prop, value, line } of declarations) {
    if (prop !== 'font') continue;
    assert.match(
      value,
      /^(?:inherit|.*var\(--font-(?:ui|mono|emoji)\).*)$/,
      `font shorthand must inherit or use a font token: ${value} at line ${line}`,
    );
  }
});

test('every CSS custom property used in src/styles.css is defined', () => {
  const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
  // Set on elements at runtime by src/deck.ts and the theme editor preview mock.
  const runtime = new Set([
    '--c',
    '--cols',
    '--stripCols',
    '--mock-bg',
    '--mock-sidebar',
    '--mock-surface',
    '--mock-surface-2',
    '--mock-line',
    '--mock-text',
    '--mock-accent',
    '--mock-muted',
  ]);
  const used = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]);
  const missing = [...new Set(used.filter((name) => !defined.has(name) && !runtime.has(name)))];
  assert.deepEqual(missing, [], `Undefined CSS variables: ${missing.join(', ')}`);
});

test('every Default token and value matches THEMING.md', () => {
  const doc = readFileSync(themingUrl, 'utf8');
  const documented = new Map(
    [...doc.matchAll(/^\|\s*`(--[\w-]+)`\s*\|\s*`([^`]+)`\s*\|/gm)].map((match) => [match[1], match[2]]),
  );
  const missing = [...rootTokens.keys()].filter((name) => !documented.has(name));
  const extra = [...documented.keys()].filter((name) => !rootTokens.has(name));
  const changed = [...rootTokens.entries()]
    .filter(([name, value]) => documented.has(name) && documented.get(name) !== value)
    .map(([name, value]) => `${name}: :root ${value} != docs ${documented.get(name)}`);
  assert.deepEqual(
    { missing, extra, changed },
    { missing: [], extra: [], changed: [] },
    'THEMING.md must list every Default token with its exact :root value',
  );
});
