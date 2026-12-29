// Built-in themes: every token is present, Dark stays the Default values,
// unknown ids fall back safely, and text and border contrast meet the plan.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const mainThemes = require('../dist/src/shared/themes.js');
const pageThemes = require('../dist/renderer/shared/themes.js');

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const rootMatch = css.match(/:root\s*\{([^}]*)\}/);
assert.ok(rootMatch, 'src/styles.css has a :root token block');
const rootTokens = new Map(
  [...rootMatch[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
);

test('Dark and Light carry every Default token, and main and page builds agree on every built-in', () => {
  const dark = mainThemes.themeTokens('dark');
  const light = mainThemes.themeTokens('light');
  assert.deepEqual(Object.keys(dark).sort(), [...rootTokens.keys()].sort(), 'Dark has every :root token');
  assert.deepEqual(Object.keys(light).sort(), [...rootTokens.keys()].sort(), 'Light has the same token set');
  assert.equal(mainThemes.CORE_COLOR_TOKENS.length, 16);
  assert.equal(mainThemes.DECK_COLOR_TOKENS.length, 19);
  for (const [name, value] of rootTokens) {
    assert.equal(dark[name], value, `Dark ${name} must stay the Default value`);
  }
  for (const token of mainThemes.CORE_COLOR_TOKENS) {
    assert.ok(typeof light[token] === 'string' && light[token].length > 0, `Light has core token ${token}`);
  }
  for (const token of Object.keys(mainThemes.FONT_TOKENS)) {
    assert.equal(light[token], dark[token], `Light keeps font token ${token}`);
  }
  for (const theme of mainThemes.THEMES) {
    assert.deepEqual(
      pageThemes.themeTokens(theme.id),
      mainThemes.themeTokens(theme.id),
      `main and page builds agree on ${theme.id}`,
    );
  }
});

test('every built-in theme has a unique id, name, English description and the full token set', () => {
  const ids = mainThemes.THEMES.map((theme) => theme.id);
  const names = mainThemes.THEMES.map((theme) => theme.name);
  assert.ok(mainThemes.THEMES.length >= 12, 'Dark, Light and at least ten extra built-in themes');
  assert.equal(new Set(ids).size, ids.length, 'built-in ids are unique');
  assert.equal(new Set(names).size, names.length, 'built-in names are unique');
  assert.deepEqual(ids.slice(0, 2), ['dark', 'light']);
  assert.ok(ids.includes('paper') && ids.includes('sky'), 'at least two extra light themes');
  const englishDescriptions = {
    dark: 'The default dark look.',
    light: 'Light surfaces with dark text.',
    midnight: 'Calm dark blue for late-night work.',
    graphite: 'Neutral dark grey without distracting colours.',
    forest: 'Calm deep green with soft green accents.',
    amber: 'Warm dark brown with amber accents.',
    ember: 'Warm dark red with a subdued glow.',
    lagoon: 'Colourful dark turquoise with bright accents.',
    aurora: 'Colourful purple with green and violet accents.',
    rosewood: 'Warm dark plum with soft rose accents.',
    paper: 'Light warm paper with dark text and brown accents.',
    sky: 'Light cool blue with bright blue accents.',
  };
  const dutchWords = /\b(een|het|de|met|voor|zonder|en|van|op|kleur|kleuren|donker|licht|rustig|accenten|tekst|papier|koel|donkerblauw|donkergrijs|diepgroen|donkerbruin|donkerrood|donkerroze|paars|roze|bruine|blauwe|groene|zachte|heldere)\b/i;
  const expectedKeys = Object.keys(mainThemes.themeTokens('dark')).sort();
  for (const theme of mainThemes.THEMES) {
    assert.ok(theme.name && theme.name.length <= 60, `${theme.id} has a name`);
    assert.ok(theme.description && theme.description.length <= 200, `${theme.id} has a description`);
    assert.match(theme.description, /^[A-Z][A-Za-z0-9 ,.'-]*\.$/, `${theme.id} has a short English description`);
    assert.doesNotMatch(theme.description, dutchWords, `${theme.id} description is English`);
    if (theme.id in englishDescriptions) {
      assert.equal(theme.description, englishDescriptions[theme.id], `${theme.id} has its English description`);
    }
    assert.ok(theme.base === 'dark' || theme.base === 'light');
    assert.deepEqual(Object.keys(theme.tokens).sort(), expectedKeys, `${theme.id} has every Default token`);
    for (const token of Object.keys(mainThemes.FONT_TOKENS)) {
      assert.equal(theme.tokens[token], mainThemes.themeTokens('dark')[token], `${theme.id} keeps font ${token}`);
    }
  }
});

test('built-in ids resolve and unknown ids fall back to Default', () => {
  assert.equal(mainThemes.DEFAULT_THEME_ID, 'dark');
  for (const theme of mainThemes.THEMES) {
    assert.equal(mainThemes.resolveThemeId(theme.id), theme.id);
    assert.equal(mainThemes.getTheme(theme.id).id, theme.id);
    assert.equal(mainThemes.themePayload(theme.id).id, theme.id);
  }
  for (const bad of ['blue', 'user-future', '', null, undefined, 7, {}]) {
    assert.equal(mainThemes.resolveThemeId(bad), null);
  }
  assert.equal(mainThemes.getTheme('missing').id, 'dark');
  assert.equal(mainThemes.themePayload('missing').id, 'dark');
  assert.equal(mainThemes.themeBackground('dark'), '#0b0d12');
  assert.equal(mainThemes.themeBackground('light'), '#f3f5fa');
  const settings = { themeId: 'light' };
  assert.equal(mainThemes.resetThemeSetting(settings), true);
  assert.equal(settings.themeId, 'dark');
  assert.equal(mainThemes.resetThemeSetting(settings), false, 'Default is already reset');
  assert.ok(mainThemes.THEMES.some((theme) => theme.id === 'dark' && theme.name === 'Dark'));
  assert.ok(mainThemes.THEMES.some((theme) => theme.id === 'light' && theme.name === 'Light'));
});

test('the blocking boot script loads after styles.css and before the page body', () => {
  const html = readFileSync(new URL('../dist/renderer/index.html', import.meta.url), 'utf8');
  const cssAt = html.indexOf('./styles.css');
  const bootAt = html.indexOf('./theme-boot.js');
  const bodyAt = html.indexOf('<body>');
  assert.ok(cssAt >= 0, 'styles.css is linked');
  assert.ok(bootAt > cssAt, 'theme-boot.js comes after styles.css');
  assert.ok(bootAt < bodyAt, 'theme-boot.js runs in the head before the body parses');
  const boot = readFileSync(new URL('../dist/renderer/theme-boot.js', import.meta.url), 'utf8');
  assert.match(boot, /initialTheme/);
  assert.match(boot, /sidetone-theme-tokens/);
});

test('generated theme CSS sets all tokens and the right color-scheme', () => {
  for (const theme of mainThemes.THEMES) {
    const generated = mainThemes.themeCss(theme.id);
    assert.match(generated, new RegExp(`color-scheme:\\s*${theme.base};`));
    for (const token of rootTokens.keys()) {
      assert.ok(generated.includes(`${token}:`), `${theme.id} CSS sets ${token}`);
    }
  }
});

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

// Resting text pairs. Dark must stay unchanged; its pre-existing primary-button
// hover (--on-accent on --accent-hover) is outside the plan's checked pairs.
const TEXT_PAIRS = [
  ['--text', '--bg'],
  ['--text', '--sidebar'],
  ['--text', '--surface'],
  ['--text', '--surface-2'],
  ['--text', '--surface-3'],
  ['--text', '--surface-raised'],
  ['--text', '--surface-hover'],
  ['--muted', '--bg'],
  ['--muted', '--sidebar'],
  ['--muted', '--surface'],
  ['--muted', '--surface-2'],
  ['--text-soft', '--bg'],
  ['--text-soft', '--surface'],
  ['--text-soft', '--surface-2'],
  ['--text-soft', '--surface-3'],
  ['--text-dim', '--bg'],
  ['--text-dim', '--sidebar'],
  ['--text-dim', '--surface'],
  ['--text-faint', '--bg'],
  ['--text-quiet', '--bg'],
  ['--text-quiet', '--surface'],
  ['--text-bright', '--surface-keycap'],
  ['--text-icon', '--surface'],
  ['--text-icon', '--surface-3'],
  ['--accent-text', '--bg'],
  ['--accent-text', '--sidebar'],
  ['--accent-text', '--surface'],
  ['--accent-text', '--surface-2'],
  ['--accent-text', '--surface-3'],
  ['--accent-text', '--accent-soft'],
  ['--accent-text-bright', '--surface'],
  ['--accent-text-bright', '--surface-2'],
  ['--accent-text-bright', '--surface-3'],
  ['--on-accent', '--accent'],
  ['--danger', '--surface'],
  ['--ok', '--surface'],
  ['--warn', '--surface'],
  ['--danger-text', '--surface'],
  ['--danger-text', '--surface-2'],
  ['--danger-text-muted', '--surface'],
  ['--danger-text-soft', '--bg'],
  ['--danger-text-light', '--surface'],
  ['--warn-text', '--surface'],
  ['--warn-text', '--bg'],
  ['--warn-text-soft', '--bg'],
  ['--favorite', '--surface'],
  ['--favorite', '--surface-2'],
  // The on-screen deck page has readable tokens in both themes.
  ['--deck-ink', '--deck-board'],
  ['--deck-ink', '--deck-key'],
  ['--deck-ink', '--deck-panel'],
  ['--deck-ink-soft', '--deck-board'],
  ['--deck-on-folder', '--deck-folder'],
  ['--deck-hint', '--deck-panel'],
  ['--deck-focus', '--deck-panel'],
];

test('text contrast is at least 4.5:1 for every built-in theme', () => {
  for (const theme of mainThemes.THEMES) {
    for (const [fgToken, bgToken] of TEXT_PAIRS) {
      const ratio = contrast(theme.tokens[fgToken], theme.tokens[bgToken]);
      assert.ok(
        ratio >= 4.5,
        `${theme.id}: ${fgToken} on ${bgToken} is ${ratio.toFixed(2)}:1, expected at least 4.5:1`,
      );
    }
  }
});

const BORDER_PAIRS = [
  ['--focus-ring', '--bg'],
  ['--focus-ring', '--sidebar'],
  ['--focus-ring', '--surface'],
  ['--focus-ring', '--surface-2'],
  ['--focus-ring', '--surface-3'],
  ['--deck-focus', '--deck-panel'],
];

test('text on accent surfaces is at least 4.5:1 for Light and every extra built-in', () => {
  // Dark keeps its existing hover token from before Step 8; all new themes must pass.
  for (const theme of mainThemes.THEMES.filter((entry) => entry.id !== 'dark')) {
    for (const bgToken of ['--accent', '--accent-hover', '--deck-nav']) {
      const ratio = contrast(theme.tokens['--on-accent'], theme.tokens[bgToken]);
      assert.ok(
        ratio >= 4.5,
        `${theme.id}: --on-accent on ${bgToken} is ${ratio.toFixed(2)}:1, expected at least 4.5:1`,
      );
    }
  }
});

test('border and focus contrast is at least 3:1 for every built-in theme', () => {
  for (const theme of mainThemes.THEMES) {
    for (const [borderToken, bgToken] of BORDER_PAIRS) {
      const ratio = contrast(theme.tokens[borderToken], theme.tokens[bgToken]);
      assert.ok(
        ratio >= 3,
        `${theme.id}: ${borderToken} on ${bgToken} is ${ratio.toFixed(2)}:1, expected at least 3:1`,
      );
    }
  }
});

test('every light card border also reaches 3:1 on the main surfaces', () => {
  for (const theme of mainThemes.THEMES.filter((entry) => entry.base === 'light')) {
    for (const bgToken of ['--bg', '--sidebar', '--surface', '--surface-2', '--surface-3']) {
      const ratio = contrast(theme.tokens['--line'], theme.tokens[bgToken]);
      assert.ok(ratio >= 3, `${theme.id}: --line on ${bgToken} is ${ratio.toFixed(2)}:1, expected at least 3:1`);
    }
  }
});
