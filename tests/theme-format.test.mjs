// Theme file format version 1: required fields, colour-only tokens, size limit
// and clear validation errors.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const format = require('../dist/src/shared/theme-format.js');
const themes = require('../dist/src/shared/themes.js');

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

function validDoc(overrides = {}) {
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    tokens: { ...CORE },
    ...overrides,
  };
}

function errorOf(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  assert.fail('expected a ThemeFormatError');
}

function errorCode(fn) {
  return errorOf(fn).code;
}

test('the format constants and colour token set match the plan', () => {
  assert.equal(format.THEME_FORMAT, 'sidetone-theme');
  assert.equal(format.THEME_VERSION, 1);
  assert.equal(format.THEME_EXTENSION, 'sbtheme');
  assert.equal(format.MAX_THEME_FILE_BYTES, 64 * 1024);
  assert.equal(format.MAX_THEMES, 200);
  assert.equal(format.MAX_TOTAL_THEME_BYTES, 5 * 1024 * 1024);
  assert.equal(themes.COLOR_TOKENS.length, 71, '16 core + 19 deck + 36 semantic colour tokens');
  assert.equal(themes.CORE_COLOR_TOKENS.length, 16);
  assert.equal(themes.DECK_COLOR_TOKENS.length, 19);
  assert.deepEqual(
    themes.COLOR_TOKENS.filter((token) => token in themes.FONT_TOKENS),
    [],
    'font tokens are never theme colour overrides',
  );
});

test('a valid version 1 theme parses and serializes in canonical form', () => {
  const doc = format.parseThemeText(JSON.stringify(validDoc()));
  assert.equal(doc.format, 'sidetone-theme');
  assert.equal(doc.version, 1);
  assert.equal(doc.name, 'Sunset');
  assert.equal(doc.description, 'Warm dark colours.');
  assert.equal(doc.base, 'dark');
  assert.deepEqual(Object.keys(doc.tokens), themes.CORE_COLOR_TOKENS);
  assert.deepEqual(doc.tokens, CORE);
  assert.equal(doc.id, undefined, 'the file has no id; the service owns user ids');

  const text = format.serializeThemeDocument(validDoc());
  assert.deepEqual(JSON.parse(text), doc);
  assert.match(text, /\n$/);
  assert.deepEqual(format.parseThemeText(`\uFEFF${text}`), doc, 'a UTF-8 BOM is accepted');
});

test('optional deck and semantic tokens can be overridden and missing ones inherit the base', () => {
  const doc = format.validateThemeDocument(
    validDoc({
      base: 'light',
      name: '  Light custom  ',
      description: '   ',
      tokens: {
        ...CORE,
        '--accent-text': '#AABBCC',
        '--deck-panel': 'rgba(10, 20, 30, .5)',
        '--ambient-glow': 'rgb(1, 2, 3)',
      },
    }),
  );
  assert.equal(doc.name, 'Light custom');
  assert.equal('description' in doc, false, 'an empty description is left out');
  assert.deepEqual(doc.tokens, {
    ...CORE,
    '--accent-text': '#aabbcc',
    '--deck-panel': 'rgba(10, 20, 30, 0.5)',
    '--ambient-glow': 'rgb(1, 2, 3)',
  });
  const resolved = format.resolveThemeTokens(doc);
  assert.equal(Object.keys(resolved).length, 74, 'resolved tokens include all colour and font tokens');
  assert.equal(resolved['--deck-board'], '#ffffff', 'an omitted deck token inherits from Light');
  assert.equal(resolved['--text-soft'], '#2e3648', 'an omitted semantic token inherits from Light');
  assert.equal(resolved['--font-ui'], themes.FONT_TOKENS['--font-ui'], 'fonts come from the base');
  assert.equal(resolved['--accent-text'], '#aabbcc', 'an explicit token wins over the base');

  const allColours = Object.fromEntries(
    themes.COLOR_TOKENS.map((token) => [token, themes.themeTokens('dark')[token]]),
  );
  const complete = format.validateThemeDocument(validDoc({ tokens: allColours }));
  assert.equal(Object.keys(complete.tokens).length, 71, 'every one of the 71 colour tokens is accepted');
  assert.deepEqual(format.resolveThemeTokens(complete), themes.themeTokens('dark'));
});

test('colour values are strict: hex and rgb/rgba only, with usable ranges', () => {
  assert.equal(format.normalizeThemeColor('#A1b2C3'), '#a1b2c3');
  assert.equal(format.normalizeThemeColor('#A1b2C3D4'), '#a1b2c3d4');
  assert.equal(format.normalizeThemeColor('rgb( 1 , 2 , 255 )'), 'rgb(1, 2, 255)');
  assert.equal(format.normalizeThemeColor('rgba(0, 0, 0, 1.0)'), 'rgba(0, 0, 0, 1)');
  assert.equal(format.normalizeThemeColor('rgba(12, 34, 56, 0.090)'), 'rgba(12, 34, 56, 0.09)');
  for (const bad of [
    'red',
    '#fff',
    '#12345',
    '#gggggg',
    'rgb(256, 0, 0)',
    'rgb(-1, 0, 0)',
    'rgba(0, 0, 0, 2)',
    'rgba(0, 0, 0, -0.1)',
    'hsl(0, 50%, 50%)',
    'var(--bg)',
    'url(https://example.com/x)',
    '#fff; color: red',
    'rgb(1,2,3) /* comment */',
    'expression(alert(1))',
  ]) {
    assert.equal(format.normalizeThemeColor(bad), null, `${bad} is rejected`);
  }
});

test('required fields and unknown fields have clear errors', () => {
  const jsonError = errorOf(() => format.parseThemeText('not json'));
  assert.equal(jsonError.code, 'INVALID_JSON');
  assert.match(jsonError.message, /not valid JSON/i);
  assert.equal(errorCode(() => format.validateThemeDocument(null)), 'INVALID_THEME');
  assert.equal(errorCode(() => format.validateThemeDocument([])), 'INVALID_THEME');
  for (const field of ['format', 'version', 'name', 'base', 'tokens']) {
    const broken = validDoc();
    delete broken[field];
    const err = errorOf(() => format.validateThemeDocument(broken));
    assert.equal(err.code, 'INVALID_FIELD', `${field} is required`);
    assert.match(err.message, /missing/i);
    assert.match(err.message, new RegExp(field, 'i'));
  }
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ format: 'other' }))), 'INVALID_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ version: '1' }))), 'INVALID_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ version: 1.5 }))), 'INVALID_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ base: 'blue' }))), 'INVALID_FIELD');
  const v3 = validDoc({ version: 3 });
  const v3Error = errorOf(() => format.validateThemeDocument(v3));
  assert.equal(v3Error.code, 'UNSUPPORTED_VERSION');
  assert.match(v3Error.message, /version 3 is not supported/i);
  assert.match(v3Error.message, /versions 1 and 2/i);
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ version: 2, extra: 'future field' }))), 'UNKNOWN_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ extra: true }))), 'UNKNOWN_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ tokens: [] }))), 'INVALID_FIELD');
  assert.equal(errorCode(() => format.validateThemeDocument(validDoc({ tokens: null }))), 'INVALID_FIELD');
});

test('names and descriptions are plain text with length limits and no URLs or markup', () => {
  for (const name of [
    '',
    '   ',
    'x'.repeat(61),
    'line\nbreak',
    '<b>bad</b>',
    'https://example.com',
    'www.example.com',
    '//example.com',
    'example.com',
    'url(x)',
    'script:{x}',
  ]) {
    assert.equal(
      errorCode(() => format.validateThemeDocument(validDoc({ name }))),
      'INVALID_FIELD',
      `name ${JSON.stringify(name)} is rejected`,
    );
  }
  assert.equal(format.validateThemeDocument(validDoc({ name: 'x'.repeat(60) })).name.length, 60);
  for (const description of [
    7,
    'x'.repeat(201),
    'a\nb',
    'https://example.com/a',
    'www.example.com/theme',
    'example.org',
    'javascript:alert(1)',
    '<i>no</i>',
  ]) {
    assert.equal(
      errorCode(() => format.validateThemeDocument(validDoc({ description }))),
      'INVALID_FIELD',
      `description ${JSON.stringify(description)} is rejected`,
    );
  }
  const withoutDescription = validDoc();
  delete withoutDescription.description;
  assert.equal('description' in format.validateThemeDocument(withoutDescription), false);
  assert.equal(format.validateThemeDocument(validDoc({ description: 'x'.repeat(200) })).description.length, 200);
});

test('only known colour tokens are accepted and core colours are all required', () => {
  const unknown = validDoc({ tokens: { ...CORE, '--not-a-token': '#112233' } });
  const unknownError = errorOf(() => format.validateThemeDocument(unknown));
  assert.equal(unknownError.code, 'UNKNOWN_TOKEN');
  assert.match(unknownError.message, /Unknown token/i);
  assert.match(unknownError.message, /--not-a-token/);
  for (const token of Object.keys(themes.FONT_TOKENS)) {
    const font = validDoc({ tokens: { ...CORE, [token]: 'sans-serif' } });
    const fontError = errorOf(() => format.validateThemeDocument(font));
    assert.equal(fontError.code, 'UNKNOWN_TOKEN');
    assert.match(fontError.message, /colours only/i);
    assert.match(fontError.message, /font/i);
  }
  for (const token of themes.CORE_COLOR_TOKENS) {
    const missing = validDoc();
    delete missing.tokens[token];
    const missingError = errorOf(() => format.validateThemeDocument(missing));
    assert.equal(missingError.code, 'MISSING_TOKEN', `${token} is required`);
    assert.match(missingError.message, /missing/i);
    assert.match(missingError.message, new RegExp(token));
  }
  const twoMissing = validDoc();
  delete twoMissing.tokens['--bg'];
  delete twoMissing.tokens['--text'];
  const twoError = errorOf(() => format.validateThemeDocument(twoMissing));
  assert.match(twoError.message, /core colour tokens/i);
  assert.match(twoError.message, /--bg, --text/);
});

test('CSS, scripts, URLs and other non-colour token values are rejected', () => {
  const badValues = [
    'red',
    'var(--bg)',
    'url(https://example.com/a.png)',
    'linear-gradient(red, blue)',
    '#112233; background: url(x)',
    'expression(alert(1))',
    'javascript:alert(1)',
    'rgb(300, 0, 0)',
    'rgba(0, 0, 0, 1.5)',
    '#1234',
    'calc(1px)',
    'var(--deck-panel)',
  ];
  for (const value of badValues) {
    const broken = validDoc({ tokens: { ...CORE, '--bg': value } });
    const err = errorOf(() => format.validateThemeDocument(broken));
    assert.equal(err.code, 'INVALID_COLOR', `${value} is rejected`);
    assert.match(err.message, /invalid colour/i);
    assert.match(err.message, /--bg/);
  }
  const nonString = validDoc({ tokens: { ...CORE, '--bg': 123 } });
  assert.equal(errorCode(() => format.validateThemeDocument(nonString)), 'INVALID_COLOR');
});

test('the 64 KB file limit is measured in bytes and is inclusive at exactly 64 KB', () => {
  const json = JSON.stringify(validDoc());
  const exact = json + ' '.repeat(formatterSize(json, 64 * 1024));
  assert.equal(Buffer.byteLength(exact, 'utf8'), 64 * 1024);
  assert.equal(format.parseThemeText(exact).name, 'Sunset');
  assert.equal(errorCode(() => format.parseThemeText(`${exact} `, 64 * 1024 + 1)), 'FILE_TOO_LARGE');
  const tooLarge = errorOf(() => format.parseThemeText(`${exact} `));
  assert.match(tooLarge.message, /too large/i);
  assert.match(tooLarge.message, /64 KB/);
  assert.equal(
    errorCode(() => format.parseThemeText(json, 64 * 1024 + 1)),
    'FILE_TOO_LARGE',
    'the byte count decides, not the string length',
  );
});

function formatterSize(text, target) {
  return target - Buffer.byteLength(text, 'utf8');
}
