// Theme editor helpers: the 16 core colours in five groups, the English
// accent contrast warning, and #rrggbb normalization for the editor inputs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CORE_COLOR_TOKENS, THEMES } = require('../dist/src/shared/themes.js');
const {
  THEME_EDITOR_GROUPS,
  THEME_EDITOR_TOKEN_LABELS,
  CONTRAST_MIN_RATIO,
  contrastRatio,
  themeContrastWarning,
  normalizeEditorHex,
  editorColorHex,
} = require('../dist/src/shared/theme-editor.js');

test('the editor groups cover all 16 core colours in five clear blocks', () => {
  assert.deepEqual(
    THEME_EDITOR_GROUPS.map((group) => group.label),
    ['Background', 'Panels', 'Text', 'Accent', 'Borders'],
  );
  const listed = THEME_EDITOR_GROUPS.flatMap((group) => group.tokens.map((entry) => entry.token));
  assert.equal(listed.length, 16);
  assert.equal(new Set(listed).size, 16);
  assert.deepEqual([...listed].sort(), [...CORE_COLOR_TOKENS].sort());
  for (const token of CORE_COLOR_TOKENS) {
    assert.equal(typeof THEME_EDITOR_TOKEN_LABELS[token], 'string');
    assert.ok(THEME_EDITOR_TOKEN_LABELS[token].length > 0);
  }
});

test('contrast ratio and warning flag text on the accent colour below 4.5:1 in English', () => {
  assert.equal(CONTRAST_MIN_RATIO, 4.5);
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01);
  assert.ok(Math.abs(contrastRatio('#777777', '#ffffff') - 4.48) < 0.02);
  assert.equal(contrastRatio('nonsense', '#ffffff'), null);

  const dark = THEMES.find((theme) => theme.id === 'dark');
  assert.equal(themeContrastWarning(dark.tokens), null, 'Dark meets the accent contrast rule');

  const low = themeContrastWarning({
    '--accent': '#777777',
    '--on-accent': '#ffffff',
  });
  assert.ok(low, 'a white-on-grey accent needs a warning');
  assert.match(low, /^Contrast warning: text on the accent colour has 4\.4[78]:1 contrast\./);
  assert.match(low, /Aim for at least 4\.5:1\. You can still save\.$/);
  assert.doesNotMatch(low, /niet|kan|opslaan|contrastwaarschuwing/i);

  // Opaque rgb and 8-digit hex are understood too.
  assert.ok(contrastRatio('rgba(255, 255, 255, 1)', '#777777') < 4.5);
  assert.ok(themeContrastWarning({ '--accent': '#777777', '--on-accent': '#ffffffff' }));
  assert.equal(
    themeContrastWarning({ '--accent': '#000000', '--on-accent': '#ffffff' }),
    null,
  );
  assert.equal(themeContrastWarning({ '--accent': 'bad', '--on-accent': '#ffffff' }), null);
});

test('editor hex helpers accept opaque colours and reject invalid values', () => {
  assert.equal(normalizeEditorHex(' #AABBCC '), '#aabbcc');
  assert.equal(normalizeEditorHex('#aabbccdd'), null);
  assert.equal(normalizeEditorHex('#abc'), null);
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
