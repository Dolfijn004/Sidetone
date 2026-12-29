import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  createProfile,
  dedupeGlobalHotkeys,
  globalHotkeyKeys,
  PROFILE_FORMAT,
  PROFILE_VERSION,
  parseProfile,
  readProfileManifestFromFile,
} = require('../dist/electron/profile-pack.js');
const { createPack, createZip, PACK_FORMAT, PACK_VERSION } = require('../dist/electron/library-pack.js');

function profileSound(overrides = {}) {
  return {
    id: 'sound-1',
    file: 'airhorn.wav',
    name: 'Airhorn',
    emoji: '📣',
    color: '#7c5cff',
    volume: 0.8,
    output: 'monitor',
    playback: 'restart',
    toggle: true,
    collection: 'Funny',
    hotkey: 'Control+Alt+1',
    trimStart: 0.1,
    trimEnd: 0.9,
    loop: true,
    favorite: true,
    tags: ['Funny', 'Live'],
    createdAt: 1700000000000,
    order: 4,
    duration: 2.5,
    plays: 12,
    speed: 1.25,
    normalize: true,
    fadeIn: 100,
    fadeOut: 200,
    lufs: -16.2,
    peak: 0.91,
    ...overrides,
  };
}

function profileManifest(overrides = {}) {
  return {
    format: PROFILE_FORMAT,
    version: PROFILE_VERSION,
    app: 'Soundboard',
    exportedAt: '2026-12-06T12:00:00.000Z',
    settings: {
      panicHotkey: 'Control+Alt+Escape',
      showHotkey: 'Control+Alt+S',
      recordHotkey: 'Control+Alt+R',
      recordSourceId: 'test-input',
      recordSourceLabel: 'Test microphone',
      recordChannel: 'left',
      micPassthrough: true,
      masterVolume: 0.72,
      closeToTray: false,
    },
    collections: ['Funny'],
    sounds: [profileSound()],
    ...overrides,
  };
}

test('a profile round-trips settings, hotkeys, collections, favorites and sound state', () => {
  const audio = new Map([['airhorn.wav', Buffer.from('full profile audio')]]);
  const parsed = parseProfile(createProfile(profileManifest(), audio));

  assert.equal(parsed.manifest.format, PROFILE_FORMAT);
  assert.equal(parsed.manifest.settings.micPassthrough, true);
  assert.equal(parsed.manifest.settings.masterVolume, 0.72);
  assert.equal(parsed.manifest.settings.recordSourceId, 'test-input');
  assert.equal(parsed.manifest.settings.recordSourceLabel, 'Test microphone');
  assert.equal(parsed.manifest.settings.recordChannel, 'left');
  assert.deepEqual(parsed.manifest.collections, ['Funny']);
  const [sound] = parsed.manifest.sounds;
  assert.equal(sound.id, 'sound-1');
  assert.equal(sound.hotkey, 'Control+Alt+1');
  assert.equal(sound.output, 'monitor');
  assert.equal(sound.playback, 'restart');
  assert.equal(sound.toggle, true);
  assert.equal(sound.favorite, true);
  assert.deepEqual(sound.tags, ['Funny', 'Live']);
  assert.equal(sound.order, 4);
  assert.equal(sound.plays, 12);
  assert.equal(sound.collection, 'Funny');
  assert.deepEqual(parsed.audio.get('airhorn.wav'), Buffer.from('full profile audio'));
  assert.deepEqual(parsed.missingAudio, []);
  assert.deepEqual(parsed.hotkeyConflicts, []);
});

test('a profile carries collection and sound colours, and old profiles without colours stay readable', () => {
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        collections: ['Funny', 'Empty'],
        collectionColors: { funny: '#123456', Empty: '#abcdef', Gone: '#ffffff' },
        sounds: [profileSound({ color: '#00ff88' })],
      }),
      new Map([['airhorn.wav', Buffer.from('audio')]]),
    ),
  );
  assert.deepEqual(parsed.manifest.collectionColors, { Funny: '#123456', Empty: '#abcdef' });
  assert.equal(parsed.manifest.sounds[0].color, '#00ff88');

  const old = parseProfile(
    createProfile(
      profileManifest({
        sounds: [{ ...profileSound(), color: undefined }],
      }),
      new Map([['airhorn.wav', Buffer.from('audio')]]),
    ),
  );
  assert.deepEqual(old.manifest.collectionColors, {});
  assert.equal(old.manifest.sounds[0].color, '', 'an old profile sound has no own colour');
});

test('a profile carries the library tag list with unused tags and old profiles migrate', () => {
  const withList = parseProfile(
    createProfile(profileManifest({ tags: [' Unused ', 'unused', 'Live', '', 7, 'Funny'] }), new Map()),
  );
  assert.deepEqual(withList.manifest.tags, ['Unused', 'Live', 'Funny'], 'unused tags travel and sound tags join once');

  const old = parseProfile(createProfile(profileManifest(), new Map()));
  assert.deepEqual(old.manifest.tags, ['Funny', 'Live'], 'an old profile without a tag list derives it from its sounds');

  const many = Array.from({ length: 12 }, (_, index) => `Tag ${index + 1}`);
  const cleaned = parseProfile(createProfile(profileManifest({ tags: [` ${'x'.repeat(30)} `, ...many] }), new Map()));
  assert.deepEqual(cleaned.manifest.tags.slice(0, 13), ['x'.repeat(24), ...many], 'the library list is cleaned and not capped');
});

test('a profile cleans tags and old profiles without tags still load', () => {
  const cleaned = parseProfile(
    createProfile(
      profileManifest({
        sounds: [
          profileSound({
            tags: [' Live ', 'live', 'FUNNY', '', ` ${'x'.repeat(30)} `, 'A', 'B', 'C', 'D', 'E', 'F'],
          }),
        ],
      }),
      new Map([['airhorn.wav', Buffer.from('audio')]]),
    ),
  );
  assert.deepEqual(cleaned.manifest.sounds[0].tags, [
    'Live',
    'FUNNY',
    'x'.repeat(24),
    'A',
    'B',
    'C',
    'D',
    'E',
  ]);

  const { tags: _tags, ...oldSound } = profileSound();
  const old = parseProfile(
    createProfile(
      { ...profileManifest(), sounds: [oldSound] },
      new Map([['airhorn.wav', Buffer.from('old audio')]]),
    ),
  );
  assert.deepEqual(old.manifest.sounds[0].tags, []);
  assert.equal(old.manifest.sounds[0].hotkey, 'Control+Alt+1');
  assert.equal(old.manifest.sounds[0].favorite, true);
  assert.deepEqual(old.audio.get('airhorn.wav'), Buffer.from('old audio'));
});

test('a profile round-trips artist, album and cover art', () => {
  const audio = new Map([['airhorn.wav', Buffer.from('full profile audio')]]);
  const covers = new Map([['cover-0123456789ab.png', Buffer.from('cover image')]]);
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        sounds: [profileSound({ artist: 'The Band', album: 'Loud', cover: 'cover-0123456789ab.png' })],
      }),
      audio,
      covers,
    ),
  );
  const [sound] = parsed.manifest.sounds;
  assert.equal(sound.artist, 'The Band');
  assert.equal(sound.album, 'Loud');
  assert.equal(sound.cover, 'cover-0123456789ab.png');
  assert.deepEqual(parsed.covers.get('cover-0123456789ab.png'), Buffer.from('cover image'));
});

test('profile parsing reports sounds whose audio is missing', () => {
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        sounds: [profileSound(), profileSound({ id: 'sound-2', file: 'missing.wav', name: 'Missing' })],
      }),
      new Map([['airhorn.wav', Buffer.from('audio')]]),
    ),
  );
  assert.equal(parsed.manifest.sounds.length, 2);
  assert.deepEqual(parsed.missingAudio, ['Missing']);
});

test('profile parsing reports duplicate and global hotkey conflicts', () => {
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        settings: { panicHotkey: 'Control+Alt+1', showHotkey: '', recordHotkey: 'Control+Alt+3' },
        sounds: [
          profileSound({ id: 'sound-1', name: 'First' }),
          profileSound({ id: 'sound-2', name: 'Second' }),
          profileSound({ id: 'sound-3', name: 'Third', hotkey: 'Control+Alt+3' }),
        ],
      }),
      new Map([
        ['airhorn.wav', Buffer.from('audio')],
        ['sound-2.wav', Buffer.from('audio 2')],
        ['sound-3.wav', Buffer.from('audio 3')],
      ]),
    ),
  );

  // First shares the panic key; Second repeats First's pad hotkey; Third shares
  // the record hotkey. All three lose their pad hotkey on restore.
  assert.deepEqual(parsed.hotkeyConflicts, ['First', 'Second', 'Third']);
  assert.deepEqual(
    globalHotkeyKeys({ panicHotkey: 'Control+Alt+1', showHotkey: '', recordHotkey: ' Control+Alt+3 ' }),
    ['control+alt+1', 'control+alt+3'],
  );
  assert.deepEqual(
    dedupeGlobalHotkeys({
      panicHotkey: 'Control+Alt+1',
      showHotkey: 'control+alt+1',
      recordHotkey: ' Control+Alt+3 ',
    }),
    { panicHotkey: 'Control+Alt+1', showHotkey: '', recordHotkey: 'Control+Alt+3', cleared: 1 },
  );
});

test('profile parsing repairs duplicate sound ids and adds referenced collections', () => {
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        collections: [],
        sounds: [
          profileSound({ id: 'same-id', collection: 'Surprise' }),
          profileSound({ id: 'same-id', file: 'second.wav', collection: 'Surprise' }),
        ],
      }),
      new Map([
        ['airhorn.wav', Buffer.from('audio')],
        ['second.wav', Buffer.from('second')],
      ]),
    ),
  );

  assert.equal(parsed.manifest.sounds[0].id, 'same-id');
  assert.notEqual(parsed.manifest.sounds[1].id, 'same-id');
  assert.deepEqual(parsed.manifest.collections, ['Surprise']);
});

test('readProfileManifestFromFile reads only the manifest and rejects other archives', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-profile-'));
  try {
    const file = path.join(dir, 'backup.sbprofile');
    fs.writeFileSync(file, createProfile(profileManifest(), new Map([['airhorn.wav', Buffer.from('audio')]])));
    const manifest = await readProfileManifestFromFile(file);
    assert.equal(manifest.sounds.length, 1);
    assert.equal(manifest.sounds[0].hotkey, 'Control+Alt+1');
    assert.equal(manifest.collections[0], 'Funny');

    const packFile = path.join(dir, 'pack.sbpack');
    fs.writeFileSync(
      packFile,
      createPack(
        {
          format: PACK_FORMAT,
          version: PACK_VERSION,
          app: 'Soundboard',
          exportedAt: '2026-12-06T12:00:00.000Z',
          collections: [],
          sounds: [],
        },
        new Map(),
      ),
    );
    await assert.rejects(readProfileManifestFromFile(packFile), /shared \.sbpack, not a private Sidetone profile/i);
    const other = path.join(dir, 'other.zip');
    fs.writeFileSync(other, createZip([{ name: 'hello.txt', data: Buffer.from('hi') }]));
    await assert.rejects(readProfileManifestFromFile(other), /no profile\.json/i);
    const broken = path.join(dir, 'broken.sbprofile');
    fs.writeFileSync(broken, 'not a zip');
    await assert.rejects(readProfileManifestFromFile(broken), /not a Sidetone profile/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a shared .sbpack cannot be opened as a private profile', () => {
  const pack = createPack(
    {
      format: PACK_FORMAT,
      version: PACK_VERSION,
      app: 'Soundboard',
      exportedAt: '2026-12-06T12:00:00.000Z',
      collections: [],
      sounds: [],
    },
    new Map(),
  );
  assert.throws(() => parseProfile(pack), /shared \.sbpack, not a private Sidetone profile/i);
});

test('a profile from a newer app version is rejected', () => {
  assert.throws(
    () => parseProfile(createProfile(profileManifest({ version: PROFILE_VERSION + 1 }), new Map())),
    /newer version/i,
  );
});

test('the pages and folders of the deck travel with the profile', () => {
  const deck = {
    page: 1,
    pages: [
      { name: 'MAIN', keys: ['clap', 'folder:folder-1', ''] },
      { name: 'ENCOUNTER', keys: ['dice'] },
    ],
    folders: [{ id: 'folder-1', name: 'Taunts', sounds: ['laugh', 'folder:folder-2', ''] }],
    openFolder: 'folder-1',
  };
  const parsed = parseProfile(createProfile(profileManifest({ deck }), new Map([['airhorn.wav', Buffer.from('x')]])));
  assert.equal(parsed.manifest.deck.page, 1);
  assert.deepEqual(parsed.manifest.deck.pages.map((page) => page.name), ['MAIN', 'ENCOUNTER']);
  assert.equal(parsed.manifest.deck.pages[0].keys[1], 'folder:folder-1');
  assert.equal(parsed.manifest.deck.folders[0].name, 'Taunts');
  assert.equal(parsed.manifest.deck.folders[0].sounds[0], 'laugh');
  assert.equal(parsed.manifest.deck.folders[0].sounds[1], '', 'a folder never holds another folder');
  assert.equal(parsed.manifest.deck.folders[0].sounds.length, 36, 'room for the largest deck');
  assert.equal(parsed.manifest.deck.openFolder, 'folder-1');
});

test('a profile without a board, or with a broken one, still loads', () => {
  const none = parseProfile(createProfile(profileManifest(), new Map()));
  assert.equal(none.manifest.deck, null);
  const broken = parseProfile(
    createProfile(profileManifest({ deck: { pages: 'nope', folders: [] } }), new Map()),
  );
  assert.equal(broken.manifest.deck, null, 'a board that cannot be read is left out, not fatal');
});

const THEME_CORE = {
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

function profileThemeDoc(overrides = {}) {
  return {
    format: 'sidetone-theme',
    version: 1,
    name: 'Sunset',
    description: 'Warm dark colours.',
    base: 'dark',
    ...overrides,
    tokens: { ...THEME_CORE, ...(overrides.tokens ?? {}) },
  };
}

test('profiles carry custom themes with their ids and old profiles keep working', () => {
  const sunset = profileThemeDoc();
  const copy = profileThemeDoc({
    name: 'Sunset custom',
    description: 'Custom accent copy of Sunset.',
    tokens: { '--accent': '#00a86b' },
    accentFrom: { themeId: 'user-sunset', accent: '#d97757' },
  });
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        themes: [
          { id: 'user-sunset', document: sunset },
          { id: 'user-sunset-custom', document: copy },
        ],
      }),
      new Map(),
    ),
  );
  assert.equal(parsed.themesPresent, true);
  assert.deepEqual(parsed.themes.map((theme) => theme.id), ['user-sunset', 'user-sunset-custom']);
  assert.equal(parsed.themes[0].document.name, 'Sunset');
  assert.deepEqual(parsed.themes[1].document.accentFrom, {
    themeId: 'user-sunset',
    accent: '#d97757',
  });
  assert.equal(parsed.themes[1].document.tokens['--accent'], '#00a86b');
  assert.deepEqual(parsed.skippedThemes, []);

  const old = parseProfile(createProfile(profileManifest(), new Map()));
  assert.equal(old.themesPresent, false, 'an old profile has no themes field');
  assert.deepEqual(old.themes, []);
  assert.deepEqual(old.skippedThemes, []);
});

test('broken or duplicate profile theme entries are skipped instead of failing the profile', () => {
  const valid = profileThemeDoc({ name: 'Valid theme' });
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        themes: [
          { id: 'dark', document: profileThemeDoc({ name: 'Built-in id' }) },
          { id: 'user-bad-doc', document: { format: 'sidetone-theme', version: 1 } },
          { id: 'user-valid', document: valid },
          { id: 'user-valid', document: profileThemeDoc({ name: 'Duplicate id' }) },
          { id: 7, document: valid },
          'not an object',
        ],
        sounds: [profileSound()],
      }),
      new Map([['airhorn.wav', Buffer.from('audio')]]),
    ),
  );
  assert.equal(parsed.manifest.sounds.length, 1, 'the rest of the profile still loads');
  assert.equal(parsed.themesPresent, true);
  assert.deepEqual(parsed.themes.map((theme) => theme.id), ['user-valid']);
  assert.equal(parsed.themes[0].document.name, 'Valid theme');
  assert.equal(parsed.skippedThemes.length, 5);
  const malformed = parseProfile(createProfile(profileManifest({ themes: null }), new Map()));
  assert.equal(malformed.themesPresent, true);
  assert.deepEqual(malformed.themes, []);
  assert.equal(malformed.skippedThemes.length, 1, 'a malformed themes list is skipped, not fatal');
});

test('profiles carry custom CSS snippets and their on/off state, skipping invalid entries', () => {
  const parsed = parseProfile(
    createProfile(
      profileManifest({
        snippets: [
          {
            file: 'dark-amber.css',
            name: 'Dark Amber',
            themeId: 'dark',
            enabled: false,
            css: ':root { --accent: #e0a84f; }',
          },
          {
            file: 'sunset-off.css',
            name: 'Sunset Off',
            themeId: 'user-sunset',
            enabled: false,
            css: ':root { --accent: #00a86b; }',
          },
        ],
      }),
      new Map(),
    ),
  );
  assert.equal(parsed.snippetsPresent, true);
  assert.deepEqual(
    parsed.snippets.map((snippet) => [snippet.file, snippet.enabled]),
    [
      ['dark-amber.css', false],
      ['sunset-off.css', false],
    ],
  );
  assert.deepEqual(parsed.skippedSnippets, []);

  const old = parseProfile(createProfile(profileManifest(), new Map()));
  assert.equal(old.snippetsPresent, false, 'an old profile has no snippets field');
  assert.deepEqual(old.snippets, []);
  assert.deepEqual(old.skippedSnippets, []);

  const broken = parseProfile(
    createProfile(
      profileManifest({
        snippets: [
          { file: '../bad.css', name: 'Bad', themeId: 'dark', enabled: true, css: ':root { --accent: #fff; }' },
          { file: 'state.css', name: 'State', themeId: 'dark', enabled: 'no', css: ':root { --accent: #fff; }' },
          { file: 'bad-css.css', name: 'Bad CSS', themeId: 'dark', enabled: true, css: 'body { display: none; }' },
          { file: 'ok.css', name: 'Good', themeId: 'dark', enabled: true, css: ':root { --accent: #123456; }' },
        ],
      }),
      new Map(),
    ),
  );
  assert.equal(broken.snippets.length, 1);
  assert.equal(broken.snippets[0].enabled, true);
  assert.equal(broken.skippedSnippets.length, 3);
  const malformed = parseProfile(createProfile(profileManifest({ snippets: null }), new Map()));
  assert.equal(malformed.snippetsPresent, true);
  assert.equal(malformed.skippedSnippets.length, 1);
});
