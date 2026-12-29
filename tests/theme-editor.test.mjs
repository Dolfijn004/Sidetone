// Theme editor helpers: all 71 colours in seven groups, accent swatches, the
// English accent contrast warning, and #rrggbb normalization for the inputs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { COLOR_TOKENS, CORE_COLOR_TOKENS, THEMES } = require('../dist/src/shared/themes.js');
const {
  THEME_EDITOR_GROUPS,
  THEME_EDITOR_TOKEN_LABELS,
  THEME_EDITOR_ACCENT_SWATCHES,
  CONTRAST_MIN_RATIO,
  CONTRAST_WARNING_RATIO,
  contrastRatio,
  themeContrastWarning,
  normalizeEditorHex,
  editorColorHex,
  editorValueHex,
  editorPickerHex,
} = require('../dist/src/shared/theme-editor.js');

test('the editor groups cover all 71 colours in seven clear blocks', () => {
  assert.equal(COLOR_TOKENS.length, 71);
  assert.deepEqual(
    THEME_EDITOR_GROUPS.map((group) => group.label),
    ['Core colours', 'Surfaces & lines', 'Text & icons', 'Feedback', 'Deck', 'Pads & collection', 'Effects & shadows'],
  );
  assert.deepEqual(
    THEME_EDITOR_GROUPS.map((group) => group.tokens.length),
    [16, 8, 9, 10, 19, 4, 5],
  );
  const listed = THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => entry.token));
  assert.equal(listed.length, 71);
  assert.equal(new Set(listed).size, 71);
  assert.deepEqual([...listed].sort(), [...COLOR_TOKENS].sort());
  for (const token of COLOR_TOKENS) {
    assert.equal(typeof THEME_EDITOR_TOKEN_LABELS[token], 'string');
    assert.ok(THEME_EDITOR_TOKEN_LABELS[token].length > 0);
  }
  for (const token of CORE_COLOR_TOKENS) {
    assert.ok(THEME_EDITOR_TOKEN_LABELS[token], `core token ${token} is listed`);
  }
});

test('accent swatches offer six named colours with lowercase hex values', () => {
  assert.equal(THEME_EDITOR_ACCENT_SWATCHES.length, 6);
  for (const swatch of THEME_EDITOR_ACCENT_SWATCHES) {
    assert.match(swatch.hex, /^#[0-9a-f]{6}$/);
    assert.ok(swatch.label.length > 0);
  }
  assert.equal(new Set(THEME_EDITOR_ACCENT_SWATCHES.map((swatch) => swatch.hex)).size, 6);
});

test('contrast ratio and warning flag text on the accent colour below 2:1 in English', () => {
  assert.equal(CONTRAST_WARNING_RATIO, 2);
  assert.equal(CONTRAST_MIN_RATIO, 4.5, 'pad ink selection keeps its own readability target');
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01);
  assert.ok(Math.abs(contrastRatio('#777777', '#ffffff') - 4.48) < 0.02);
  assert.equal(contrastRatio('nonsense', '#ffffff'), null);

  // About 2.5:1 still reads fine, so no warning fires above the 2:1 threshold.
  const mid = { '--accent': '#a5a5a5', '--on-accent': '#ffffff' };
  const midRatio = contrastRatio(mid['--on-accent'], mid['--accent']);
  assert.ok(midRatio > 2.4 && midRatio < 2.6, `expected about 2.5:1, got ${midRatio}`);
  assert.equal(themeContrastWarning(mid), null, 'contrast around 2.5:1 is fine');

  const low = themeContrastWarning({
    '--accent': '#bbbbbb',
    '--on-accent': '#ffffff',
  });
  assert.ok(low, 'a white-on-light-grey accent needs a warning');
  assert.match(low, /^Contrast warning: text on the accent colour has 1\.9[0-9]:1 contrast\./);
  assert.match(low, /Aim for at least 2:1\. You can still save\.$/);
  assert.doesNotMatch(low, /niet|kan|opslaan|contrastwaarschuwing/i);

  // The 12 built-in themes are designed by us and never show the warning.
  for (const theme of THEMES) {
    assert.equal(themeContrastWarning(theme.tokens, { builtIn: true }), null, `${theme.id} never warns`);
  }
  assert.equal(
    themeContrastWarning({ '--accent': '#bbbbbb', '--on-accent': '#ffffff' }, { builtIn: true }),
    null,
    'an untouched built-in never warns even with poor accent contrast',
  );
  assert.ok(
    themeContrastWarning({ '--accent': '#bbbbbb', '--on-accent': '#ffffff' }, { builtIn: true, edited: true }),
    'an edited built-in copy warns like a custom theme',
  );
  assert.ok(
    themeContrastWarning({ '--accent': '#bbbbbb', '--on-accent': '#ffffff' }),
    'a custom theme warns below 2:1',
  );

  // Opaque rgb and 8-digit hex are understood too.
  assert.ok(contrastRatio('rgba(255, 255, 255, 1)', '#bbbbbb') < 2);
  assert.ok(themeContrastWarning({ '--accent': '#bbbbbb', '--on-accent': '#ffffffff' }));
  assert.equal(
    themeContrastWarning({ '--accent': '#000000', '--on-accent': '#ffffff' }),
    null,
  );
  assert.equal(themeContrastWarning({ '--accent': 'bad', '--on-accent': '#ffffff' }), null);
});

test('editor hex helpers accept opaque and translucent hex and reject invalid values', () => {
  assert.equal(normalizeEditorHex(' #AABBCC '), '#aabbcc');
  assert.equal(normalizeEditorHex('#AABBCCDD'), '#aabbccdd');
  assert.equal(normalizeEditorHex('#abc'), null);
  assert.equal(normalizeEditorHex('#aabbccd'), null);
  assert.equal(normalizeEditorHex('aabbcc'), null);
  assert.equal(normalizeEditorHex('red'), null);
  assert.equal(normalizeEditorHex(123), null);

  assert.equal(editorColorHex('rgb(16, 20, 24)', '#000000'), '#101418');
  assert.equal(editorColorHex('rgba(16, 20, 24, 1)', '#000000'), '#101418');
  assert.equal(editorColorHex('#AABBCCFF', '#000000'), '#aabbcc');
  assert.equal(editorColorHex('#AABBCCDD', '#000000'), '#000000', 'alpha falls back for the colour input');
  assert.equal(editorColorHex('#abc', '#123456'), '#123456');
  assert.equal(editorColorHex('rgba(16, 20, 24, 0.5)', '#123456'), '#123456');
});

test('editor values keep alpha and the picker composites it over a surface', () => {
  assert.equal(editorValueHex('rgba(255, 255, 255, 0.09)'), '#ffffff17');
  assert.equal(editorValueHex('rgba(16, 20, 24, 0.5)'), '#10141880');
  assert.equal(editorValueHex('#10141880'), '#10141880');
  assert.equal(editorValueHex('rgb(16, 20, 24)'), '#101418');
  assert.equal(editorValueHex('bad', '#123456'), '#123456');

  assert.equal(editorPickerHex('#ff000080', '#ffffff'), '#ff7f7f');
  assert.equal(editorPickerHex('#00000080', '#ffffff'), '#7f7f7f');
  assert.equal(editorPickerHex('#abcdef', '#000000'), '#abcdef');
  assert.equal(editorPickerHex('bad', '#171b25'), '#171b25');
});

test('colour helpers keep exact alpha, unsupported-syntax and compositing results', () => {
  for (const [input, value, color, picker] of [
    ['#102030', '#102030', '#102030', '#102030'],
    ['#102030ff', '#102030', '#102030', '#102030'],
    ['#10203080', '#10203080', 'FALLBACK', '#878f97'],
    ['#00000000', '#00000000', 'FALLBACK', '#ffffff'],
    ['#ffffff01', '#ffffff01', 'FALLBACK', '#ffffff'],
    ['rgb(16, 32, 48)', '#102030', '#102030', '#102030'],
    ['rgba(16, 32, 48, 1)', '#102030', '#102030', '#102030'],
    ['rgba(16, 32, 48, 0.5)', '#10203080', 'FALLBACK', '#889098'],
    ['rgba(16, 32, 48, 0.09)', '#10203017', 'FALLBACK', '#e9ebec'],
    ['rgba(255, 255, 255, 0.5)', '#ffffff80', 'FALLBACK', '#ffffff'],
  ]) {
    assert.equal(editorValueHex(input, 'FALLBACK'), value, `${input} editor value`);
    assert.equal(editorColorHex(input, 'FALLBACK'), color, `${input} colour input`);
    assert.equal(editorPickerHex(input, '#ffffff'), picker, `${input} picker`);
  }
  for (const invalid of [
    'oklch(0.7 0.1 200)',
    'red',
    'color-mix(in srgb, red 50%, blue)',
    'rgb(from #102030 r g b)',
    '#abc',
    'transparent',
  ]) {
    assert.equal(editorValueHex(invalid, 'FALLBACK'), 'FALLBACK', `${invalid} editor value`);
    assert.equal(editorColorHex(invalid, 'FALLBACK'), 'FALLBACK', `${invalid} colour input`);
    assert.equal(editorPickerHex(invalid, '#171b25'), '#171b25', `${invalid} picker`);
    assert.equal(contrastRatio(invalid, '#ffffff'), null, `${invalid} contrast`);
    assert.equal(
      themeContrastWarning({ '--accent': invalid, '--on-accent': '#ffffff' }),
      null,
      `${invalid} warning`,
    );
  }
  assert.equal(editorPickerHex('#00000000', '#ffffff'), '#ffffff');
  assert.equal(editorPickerHex('#ff000080', 'rgba(0, 0, 0, 0.5)'), '#c04040');
  assert.equal(editorPickerHex('#ff0000cc', 'rgba(0, 0, 0, 0.5)'), '#e61919');
  assert.equal(editorPickerHex('#ff000080', 'rgba(0, 0, 0, 0)'), '#ff7f7f');
  assert.equal(editorPickerHex('oklch(0.7 0.1 200)', '#171b25'), '#171b25');

  const near = (actual, expected, label) =>
    assert.ok(Math.abs(actual - expected) < 1e-12, `${label}: ${actual} != ${expected}`);
  near(contrastRatio('rgba(255, 255, 255, 0.5)', '#000000'), 5.280822809644651, 'half text on black');
  near(contrastRatio('#ffffff', 'rgba(0, 0, 0, 0.5)'), 3.976653024912438, 'white on half-black over white');
  near(contrastRatio('rgba(255, 255, 255, 0.5)', 'rgba(0, 0, 0, 0.5)'), 2.168304351824739, 'both half transparent');
  near(contrastRatio('#ffffff', '#00000080'), 4.0041069566148515, '8-digit background alpha');
  assert.equal(contrastRatio('#000000', 'rgba(0, 0, 0, 0)'), 21, 'zero-alpha background is composited over white');
  assert.equal(contrastRatio('rgba(0, 0, 0, 0)', '#ffffff'), 1);
  assert.equal(contrastRatio('rgba(255, 255, 255, 0)', '#000000'), 1);
});
