// Accent copies: colour derivation, readability rules, copy names and the
// optional accentFrom provenance field in version 1 theme files.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const themes = require('../dist/src/shared/themes.js');
const accent = require('../dist/src/shared/theme-accent.js');
const format = require('../dist/src/shared/theme-format.js');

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
  assert.fail('expected an error');
}

function hexToRgb(value) {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
  assert.ok(match, `expected a #rrggbb colour, got ${value}`);
  const number = Number.parseInt(match[1], 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function luminance(value) {
  const channels = hexToRgb(value).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

test('accent input is normalised to opaque #rrggbb and rejected with clear errors', () => {
  assert.equal(accent.normalizeAccentColor('#A1B2C3'), '#a1b2c3');
  assert.equal(accent.normalizeAccentColor('rgb(1, 2, 3)'), '#010203');
  assert.equal(accent.normalizeAccentColor('  #00A86B  '), '#00a86b');
  for (const bad of ['red', '#fff', '#gggggg', 'not a colour', '']) {
    const err = errorOf(() => accent.normalizeAccentColor(bad));
    assert.equal(err.code, 'INVALID_ACCENT', `${JSON.stringify(bad)} is rejected`);
    assert.match(err.message, /accent must be a colour/i);
  }
  for (const transparent of ['rgba(0, 0, 0, 0.5)', 'rgba(0, 0, 0, 0)', '#11223344']) {
    const err = errorOf(() => accent.normalizeAccentColor(transparent));
    assert.equal(err.code, 'INVALID_ACCENT');
    assert.match(err.message, /fully opaque/i);
  }
  for (const bad of [null, 7, {}, undefined]) {
    const err = errorOf(() => accent.normalizeAccentColor(bad));
    assert.equal(err.code, 'INVALID_ACCENT');
    assert.match(err.message, /choose an accent colour/i);
  }
});

test('derived accent tokens keep text, focus and deck contrast readable for any accent', () => {
  const accents = ['#6f4bf0', '#ffee00', '#000000', '#ffffff', '#777777', '#d97757', '#0077cc', '#00a86b'];
  for (const base of ['dark', 'light']) {
    const baseTokens = accent.colorTokensFrom(themes.themeTokens(base));
    for (const chosen of accents) {
      const tokens = accent.deriveAccentTokens(baseTokens, chosen);
      assert.equal(tokens['--accent'], chosen, `${base}: accent stays the chosen colour`);
      assert.equal(baseTokens['--accent'], themes.themeTokens(base)['--accent'], 'input tokens are not changed');
      for (const token of accent.ACCENT_DERIVED_TOKENS) {
        assert.equal(typeof tokens[token], 'string', `${base} ${chosen}: ${token} is derived`);
        assert.ok(tokens[token].length > 0);
      }
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3', '--accent-soft']) {
        const ratio = contrast(tokens['--accent-text'], tokens[bgToken]);
        assert.ok(ratio >= 4.5, `${base} ${chosen}: --accent-text on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      for (const bgToken of ['--surface', '--surface-2', '--surface-3']) {
        const ratio = contrast(tokens['--accent-text-bright'], tokens[bgToken]);
        assert.ok(ratio >= 4.5, `${base} ${chosen}: --accent-text-bright on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--accent']) >= 4.5,
        `${base} ${chosen}: --on-accent on --accent is readable`,
      );
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--accent-hover']) >= 4.5,
        `${base} ${chosen}: --on-accent on --accent-hover is readable`,
      );
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--deck-nav']) >= 4.5,
        `${base} ${chosen}: --on-accent on --deck-nav is readable`,
      );
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3']) {
        const ratio = contrast(tokens['--focus-ring'], tokens[bgToken]);
        assert.ok(ratio >= 3, `${base} ${chosen}: --focus-ring on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      assert.ok(
        contrast(tokens['--deck-focus'], tokens['--deck-panel']) >= 3,
        `${base} ${chosen}: --deck-focus on --deck-panel is readable`,
      );
    }
  }
});

test('accent copies from every built-in theme stay readable', () => {
  const accents = ['#00a86b', '#ffee00', '#000000', '#ffffff', '#777777', '#d97757', '#1d63b8'];
  for (const theme of themes.THEMES) {
    const baseTokens = accent.colorTokensFrom(theme.tokens);
    for (const chosen of [theme.tokens['--accent'], ...accents]) {
      const tokens = accent.deriveAccentTokens(baseTokens, chosen);
      assert.equal(tokens['--accent'], chosen, `${theme.id} keeps the chosen accent`);
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3', '--accent-soft']) {
        const ratio = contrast(tokens['--accent-text'], tokens[bgToken]);
        assert.ok(ratio >= 4.5, `${theme.id} ${chosen}: --accent-text on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      for (const bgToken of ['--surface', '--surface-2', '--surface-3']) {
        const ratio = contrast(tokens['--accent-text-bright'], tokens[bgToken]);
        assert.ok(ratio >= 4.5, `${theme.id} ${chosen}: --accent-text-bright on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--accent']) >= 4.5,
        `${theme.id} ${chosen}: --on-accent on --accent is readable`,
      );
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--accent-hover']) >= 4.5,
        `${theme.id} ${chosen}: --on-accent on --accent-hover is readable`,
      );
      assert.ok(
        contrast(tokens['--on-accent'], tokens['--deck-nav']) >= 4.5,
        `${theme.id} ${chosen}: --on-accent on --deck-nav is readable`,
      );
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3']) {
        const ratio = contrast(tokens['--focus-ring'], tokens[bgToken]);
        assert.ok(ratio >= 3, `${theme.id} ${chosen}: --focus-ring on ${bgToken} is ${ratio.toFixed(2)}:1`);
      }
      assert.ok(
        contrast(tokens['--deck-focus'], tokens['--deck-panel']) >= 3,
        `${theme.id} ${chosen}: --deck-focus on --deck-panel is readable`,
      );
    }
  }
});

test('rounded derived tokens keep contrast readable across a coarse RGB grid', () => {
  const values = [0, 32, 64, 96, 128, 160, 192, 224, 255];
  const accents = ['#bb88aa', '#9988ff', '#ff0000', '#dd00aa'];
  for (const r of values) {
    for (const g of values) {
      for (const b of values) {
        accents.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
      }
    }
  }
  for (const base of ['dark', 'light']) {
    const baseTokens = accent.colorTokensFrom(themes.themeTokens(base));
    for (const chosen of accents) {
      const tokens = accent.deriveAccentTokens(baseTokens, chosen);
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3', '--accent-soft']) {
        const ratio = contrast(tokens['--accent-text'], tokens[bgToken]);
        assert.ok(ratio >= 4.5, `${base} ${chosen}: --accent-text on ${bgToken} is ${ratio.toFixed(3)}:1`);
      }
      for (const bgToken of ['--surface', '--surface-2', '--surface-3']) {
        const bright = contrast(tokens['--accent-text-bright'], tokens[bgToken]);
        assert.ok(bright >= 4.5, `${base} ${chosen}: --accent-text-bright on ${bgToken} is ${bright.toFixed(3)}:1`);
      }
      assert.ok(contrast(tokens['--on-accent'], tokens['--accent']) >= 4.5, `${base} ${chosen}: on accent`);
      assert.ok(contrast(tokens['--on-accent'], tokens['--accent-hover']) >= 4.5, `${base} ${chosen}: on hover`);
      assert.ok(contrast(tokens['--on-accent'], tokens['--deck-nav']) >= 4.5, `${base} ${chosen}: on deck nav`);
      for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3']) {
        const ring = contrast(tokens['--focus-ring'], tokens[bgToken]);
        assert.ok(ring >= 3, `${base} ${chosen}: --focus-ring on ${bgToken} is ${ring.toFixed(3)}:1`);
      }
      const deck = contrast(tokens['--deck-focus'], tokens['--deck-panel']);
      assert.ok(deck >= 3, `${base} ${chosen}: --deck-focus on --deck-panel is ${deck.toFixed(3)}:1`);
    }
  }
});

test('a very light or very dark accent flips --on-accent automatically and changes the derived tokens', () => {
  const dark = accent.colorTokensFrom(themes.themeTokens('dark'));
  const yellow = accent.deriveAccentTokens(dark, '#ffee00');
  assert.equal(yellow['--on-accent'], '#000000', 'light yellow gets dark text on accent');
  assert.notEqual(yellow['--accent-text'], dark['--accent-text'], 'accent text follows the accent');
  assert.notEqual(yellow['--focus-ring'], dark['--focus-ring'], 'focus ring follows the accent');
  const black = accent.deriveAccentTokens(dark, '#000000');
  assert.equal(black['--on-accent'], '#ffffff', 'black gets white text on accent');
  assert.match(black['--deck-menu-hover'], /^rgba\(0, 0, 0, 0\.18\)$/);
  const light = accent.colorTokensFrom(themes.themeTokens('light'));
  const white = accent.deriveAccentTokens(light, '#ffffff');
  assert.equal(white['--on-accent'], '#000000');
  assert.ok(contrast(white['--accent-text'], white['--bg']) >= 4.5);
});

test('conflicting theme surfaces reject an accent instead of writing an unreadable theme', () => {
  const dark = accent.colorTokensFrom(themes.themeTokens('dark'));
  const impossible = {
    ...dark,
    '--bg': '#ffffff',
    '--surface': '#000000',
    '--surface-2': '#ffffff',
    '--surface-3': '#ffffff',
  };
  const err = errorOf(() => accent.deriveAccentTokens(impossible, '#00a86b'));
  assert.equal(err.code, 'UNREADABLE_ACCENT');
  assert.match(err.message, /readable/i);
});

test('colorTokensFrom keeps only the colour tokens and copy names stay clear and unique', () => {
  const colors = accent.colorTokensFrom(themes.themeTokens('dark'));
  assert.deepEqual(Object.keys(colors).sort(), [...themes.COLOR_TOKENS].sort());
  for (const font of Object.keys(themes.FONT_TOKENS)) assert.equal(colors[font], undefined);
  assert.equal(accent.accentCopyName('Dark', ['Dark', 'Light']), 'Dark custom');
  assert.equal(accent.accentCopyName('Dark', ['Dark custom']), 'Dark custom 2');
  assert.equal(accent.accentCopyName('Sunset', ['sunset CUSTOM', 'Sunset custom 2']), 'Sunset custom 3');
  assert.equal(accent.accentCopyName('', []), 'Theme custom');
  const longName = accent.accentCopyName('x'.repeat(60), []);
  assert.ok(longName.length <= accent.ACCENT_COPY_NAME_MAX);
  assert.match(longName, / custom$/);
});

test('accentFrom is an optional validated provenance field that round-trips in theme files', () => {
  const withSource = validDoc({
    accentFrom: { themeId: 'user-sunset', accent: 'rgb(217, 119, 87)' },
  });
  const doc = format.validateThemeDocument(withSource);
  assert.deepEqual(doc.accentFrom, { themeId: 'user-sunset', accent: 'rgb(217, 119, 87)' });
  const text = format.serializeThemeDocument(doc);
  assert.deepEqual(JSON.parse(text).accentFrom, { themeId: 'user-sunset', accent: 'rgb(217, 119, 87)' });
  assert.deepEqual(format.parseThemeText(text), doc);
  assert.equal('accentFrom' in format.validateThemeDocument(validDoc()), false, 'ordinary themes have no provenance');

  const builtin = format.validateThemeDocument(
    validDoc({ accentFrom: { themeId: 'dark', accent: '#A1B2C3' } }),
  );
  assert.deepEqual(builtin.accentFrom, { themeId: 'dark', accent: '#a1b2c3' });
  const extraBuiltin = format.validateThemeDocument(
    validDoc({ accentFrom: { themeId: 'midnight', accent: '#112233' } }),
  );
  assert.deepEqual(extraBuiltin.accentFrom, { themeId: 'midnight', accent: '#112233' });

  const badId = errorOf(() =>
    format.validateThemeDocument(validDoc({ accentFrom: { themeId: 'Sunset', accent: '#112233' } })),
  );
  assert.equal(badId.code, 'INVALID_FIELD');
  assert.match(badId.message, /themeId/i);
  const extra = errorOf(() =>
    format.validateThemeDocument(validDoc({ accentFrom: { themeId: 'dark', accent: '#112233', x: 1 } })),
  );
  assert.equal(extra.code, 'UNKNOWN_FIELD');
  const badColor = errorOf(() =>
    format.validateThemeDocument(validDoc({ accentFrom: { themeId: 'dark', accent: 'red' } })),
  );
  assert.equal(badColor.code, 'INVALID_COLOR');
  assert.equal(errorOf(() => format.validateThemeDocument(validDoc({ accentFrom: 'dark' }))).code, 'INVALID_FIELD');
});

test('accent parsing and derivation keep exact alpha and unsupported-syntax results', () => {
  assert.equal(accent.normalizeAccentColor('#102030ff'), '#102030');
  assert.equal(accent.normalizeAccentColor('rgba(16, 32, 48, 1)'), '#102030');
  assert.equal(accent.opaqueColorToHex('#102030'), '#102030');
  assert.equal(accent.opaqueColorToHex('#102030ff'), '#102030');
  assert.equal(accent.opaqueColorToHex('rgba(16, 32, 48, 1)'), '#102030');
  assert.equal(accent.opaqueColorToHex('rgb(16, 32, 48)'), '#102030');
  assert.equal(accent.opaqueColorToHex(undefined), null);
  for (const invalid of [
    'oklch(0.7 0.1 200)',
    'red',
    'color-mix(in srgb, red 50%, blue)',
    'rgb(from #102030 r g b)',
    'transparent',
    '#abc',
  ]) {
    const err = errorOf(() => accent.normalizeAccentColor(invalid));
    assert.equal(err.code, 'INVALID_ACCENT', invalid);
    assert.match(err.message, /accent must be a colour/i, invalid);
    assert.equal(accent.opaqueColorToHex(invalid), null, invalid);
  }
  for (const translucent of [
    '#10203080',
    '#00000000',
    '#ffffff01',
    'rgba(16, 32, 48, 0.5)',
    'rgba(16, 32, 48, 0.999)',
  ]) {
    const err = errorOf(() => accent.normalizeAccentColor(translucent));
    assert.equal(err.code, 'INVALID_ACCENT', translucent);
    assert.match(err.message, /fully opaque/i, translucent);
    assert.equal(accent.opaqueColorToHex(translucent), null, translucent);
  }

  const dark = accent.colorTokensFrom(themes.themeTokens('dark'));
  const opaque = accent.deriveAccentTokens(
    {
      ...dark,
      '--surface': '#1b222a',
      '--deck-ink': '#ffffff',
      '--deck-board': '#000000',
      '--deck-panel': '#303a47',
    },
    '#6f4bf0',
  );
  const translucent = accent.deriveAccentTokens(
    {
      ...dark,
      '--surface': 'rgba(27, 34, 42, 0.5)',
      '--deck-ink': 'rgba(255, 255, 255, 0.5)',
      '--deck-board': 'rgba(0, 0, 0, 0.5)',
      '--deck-panel': 'rgba(48, 58, 71, 0.5)',
    },
    '#6f4bf0',
  );
  for (const token of accent.ACCENT_DERIVED_TOKENS) {
    assert.equal(translucent[token], opaque[token], `${token} keeps its accent alpha handling`);
  }
  assert.equal(translucent['--surface'], 'rgba(27, 34, 42, 0.5)', 'input translucent surface is kept');
  assert.deepEqual(
    Object.fromEntries(accent.ACCENT_DERIVED_TOKENS.map((token) => [token, translucent[token]])),
    {
      '--accent': '#6f4bf0',
      '--accent-soft': '#2a294e',
      '--accent-text': '#a088f5',
      '--on-accent': '#ffffff',
      '--accent-hover': '#5f41ce',
      '--accent-text-bright': '#b3a0f7',
      '--focus-ring': '#9a81f5',
      '--deck-focus': '#9a81f5',
      '--deck-nav': '#6f4bf0',
      '--deck-menu-hover': 'rgba(111, 75, 240, 0.18)',
    },
  );
});
