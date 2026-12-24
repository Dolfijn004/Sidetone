// Validation of the library, its sounds and its settings, straight from a file.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { normalizeLibrary, normalizeSettings, normalizeSound } = require('../dist/electron/library-state.js');
const { defaultSettings } = require('../dist/src/shared/helpers.js');

test('missing settings get every default value', () => {
  assert.deepEqual(normalizeSettings({}), defaultSettings());
  assert.deepEqual(normalizeSettings(null), defaultSettings());
});

test('settings are kept in their usable range and wrong types fall back', () => {
  const settings = normalizeSettings({
    micVolume: 9,
    duckSounds: false,
    duckThreshold: -100,
    duckAmount: 5,
    sortBy: 'loudest',
    linkFormat: 'ogg',
    localMonitor: false,
    soundsVolume: -1,
    masterVolume: 9,
    ttsRate: 99,
    showHotkey: '  Alt+Z ',
    recordHotkey: ' Ctrl+R ',
    recordChannel: 'stereo',
    micPassthrough: 'yes',
    closeToTray: false,
    openAtLogin: true,
    panicHotkey: 7,
  });
  assert.equal(settings.micVolume, 1.5);
  assert.equal(settings.duckSounds, false);
  assert.equal(settings.duckThreshold, -60);
  assert.equal(settings.duckAmount, 1);
  assert.equal(settings.sortBy, 'default');
  assert.equal(settings.linkFormat, 'mp3');
  assert.equal(settings.localMonitor, false);
  assert.equal(settings.soundsVolume, 0);
  assert.equal(settings.masterVolume, 1.5);
  assert.equal(settings.ttsRate, 10);
  assert.equal(settings.showHotkey, 'Alt+Z');
  assert.equal(settings.recordHotkey, 'Ctrl+R');
  assert.equal(settings.recordChannel, 'both');
  assert.equal(settings.micPassthrough, false);
  assert.equal(settings.closeToTray, false);
  assert.equal(settings.openAtLogin, true);
  assert.equal(settings.panicHotkey, 'Control+Alt+Escape');
});

test('the theme setting accepts built-in ids and falls back to Default with a report', () => {
  assert.equal(normalizeSettings({ themeId: 'light' }).themeId, 'light');
  assert.equal(normalizeSettings({ themeId: 'dark' }).themeId, 'dark');
  assert.equal(normalizeSettings({}).themeId, 'dark', 'an old library without a theme starts on Default');

  const issues = [];
  assert.equal(normalizeSettings({ themeId: 'light' }).themeId, 'light');
  assert.deepEqual(issues, [], 'a valid theme is not reported');
  for (const broken of ['user-missing', '', null, 7, { id: 'light' }]) {
    issues.length = 0;
    const settings = normalizeSettings({ themeId: broken }, (message) => issues.push(message));
    assert.equal(settings.themeId, 'dark', `broken theme ${JSON.stringify(broken)} falls back to Default`);
    assert.equal(issues.length, 1, 'a broken theme is reported once');
    assert.match(issues[0], /unknown theme id/i);
  }

  const libraryIssues = [];
  const library = normalizeLibrary({ settings: { themeId: 'gone' } }, (message) => libraryIssues.push(message));
  assert.equal(library.settings.themeId, 'dark');
  assert.equal(libraryIssues.length, 1, 'loading a library reports a broken theme for the log');
});

test('a present custom theme id stays selected, and a missing one still falls back', () => {
  const issues = [];
  const available = (id) => id === 'user-sunset';
  const kept = normalizeSettings({ themeId: 'user-sunset' }, (message) => issues.push(message), {
    isThemeAvailable: available,
  });
  assert.equal(kept.themeId, 'user-sunset');
  assert.deepEqual(issues, [], 'a loaded custom theme is not reported');
  const library = normalizeLibrary(
    { settings: { themeId: 'user-sunset' } },
    (message) => issues.push(message),
    { isThemeAvailable: available },
  );
  assert.equal(library.settings.themeId, 'user-sunset');
  const missing = normalizeSettings({ themeId: 'user-gone' }, (message) => issues.push(message), {
    isThemeAvailable: available,
  });
  assert.equal(missing.themeId, 'dark');
  assert.equal(issues.length, 1);
  assert.match(issues[0], /unknown theme id "user-gone"/);
});

test('an old library keeps its pad loudness and gets a unity master', () => {
  const old = normalizeSettings({ masterVolume: 0.4 });
  assert.equal(old.soundsVolume, 0.4, 'the old master becomes the pad bus');
  assert.equal(old.masterVolume, 1, 'the new master starts at unity');
  const capped = normalizeSettings({ masterVolume: 9 });
  assert.equal(capped.soundsVolume, 1.5, 'the moved level is capped');
  assert.equal(capped.masterVolume, 1);
  const both = normalizeSettings({ masterVolume: 0.4, soundsVolume: 0.9 });
  assert.equal(both.soundsVolume, 0.9, 'a library with both keeps both');
  assert.equal(both.masterVolume, 0.4);
});

test('a sound without fields gets a usable id, name, icon and colour', () => {
  const sound = normalizeSound({});
  assert.ok(typeof sound.id === 'string' && sound.id.length > 0, 'a missing id is made');
  assert.equal(sound.name, 'Untitled');
  assert.equal(sound.file, '');
  assert.equal(sound.emoji, '🔊');
  assert.equal(sound.color, '', 'an old sound without a colour follows the theme accent');
  assert.equal(sound.volume, 1);
  assert.equal(sound.output, 'both');
  assert.equal(sound.playback, 'overlap');
  assert.equal(sound.toggle, false);
  assert.equal(sound.trimStart, 0);
  assert.equal(sound.trimEnd, 1);
  assert.equal(sound.loop, false);
  assert.equal(sound.favorite, false);
  assert.deepEqual(sound.tags, [], 'an old sound without tags gets an empty tag list');
  assert.equal(sound.order, 0);
  assert.equal(sound.duration, 0);
  assert.equal(sound.plays, 0);
  assert.equal(sound.speed, 1);
  assert.equal(sound.normalize, false);
  assert.equal(sound.fadeIn, 0);
  assert.equal(sound.fadeOut, 0);
  assert.ok(Number.isFinite(sound.createdAt));
  for (const optional of ['lufs', 'peak', 'artist', 'album', 'cover']) {
    assert.equal(optional in sound, false, `${optional} is absent when not given`);
  }
});

test('a sound keeps its own values inside their range', () => {
  const sound = normalizeSound({
    id: 'airhorn',
    name: '  Air horn  ',
    file: 'airhorn.mp3',
    emoji: '📣',
    color: '#ff0000',
    volume: 9,
    output: 'monitor',
    playback: 'exclusive',
    toggle: true,
    scene: 'Taunts',
    hotkey: 'Ctrl+1',
    trimStart: 2,
    trimEnd: 0,
    loop: true,
    favorite: true,
    createdAt: 1700000000000,
    order: 2.9,
    duration: 1.5,
    plays: 7.8,
    speed: 10,
    normalize: true,
    fadeIn: 99999,
    fadeOut: -5,
    lufs: -16,
    peak: -2,
    artist: '  Someone  ',
    album: ` ${'a'.repeat(200)} `,
    cover: 'art-1.png',
  });
  assert.equal(sound.id, 'airhorn');
  assert.equal(sound.name, 'Air horn');
  assert.equal(sound.file, 'airhorn.mp3');
  assert.equal(sound.emoji, '📣');
  assert.equal(sound.color, '#ff0000');
  assert.equal(sound.volume, 2);
  assert.equal(sound.output, 'monitor');
  assert.equal(sound.playback, 'exclusive');
  assert.equal(sound.toggle, true);
  assert.equal(sound.scene, 'Taunts');
  assert.equal(sound.hotkey, 'Ctrl+1');
  assert.equal(sound.trimStart, 1);
  assert.equal(sound.trimEnd, 0);
  assert.equal(sound.loop, true);
  assert.equal(sound.favorite, true);
  assert.equal(sound.createdAt, 1700000000000);
  assert.equal(sound.order, 2);
  assert.equal(sound.duration, 1.5);
  assert.equal(sound.plays, 7);
  assert.equal(sound.speed, 4);
  assert.equal(sound.normalize, true);
  assert.equal(sound.fadeIn, 5000);
  assert.equal(sound.fadeOut, 0);
  assert.equal(sound.lufs, -16);
  assert.equal(sound.peak, 0, 'a negative peak is not kept');
  assert.equal(sound.artist, 'Someone');
  assert.equal(sound.album.length, 120);
  assert.equal(sound.cover, 'art-1.png');
});

test('tags are cleaned, deduplicated and capped when a library loads', () => {
  const sound = normalizeSound({
    tags: [' Live ', 'live', 'FUNNY', '', 7, '  Game night  ', ` ${'x'.repeat(30)} `, 'a', 'A', 'b', 'c', 'd', 'e', 'f'],
  });
  assert.deepEqual(sound.tags, ['Live', 'FUNNY', 'Game night', 'x'.repeat(24), 'a', 'b', 'c', 'd']);
  assert.equal(normalizeSound({ tags: 'not a list' }).tags.length, 0);

  const library = normalizeLibrary({
    sounds: [
      { id: 'one', name: 'One', tags: ['Live', 'LIVE', 'Funny'] },
      { id: 'two', name: 'Two' },
    ],
  });
  assert.deepEqual(library.sounds[0].tags, ['Live', 'Funny']);
  assert.deepEqual(library.sounds[1].tags, [], 'an old library sound works without tags');
  assert.deepEqual(library.tags, ['Live', 'Funny'], 'an old library gets every tag its sounds use');
});

test('the library tag list keeps unused tags, cleans duplicates and is not capped at eight', () => {
  const many = Array.from({ length: 12 }, (_, index) => `Tag ${index + 1}`);
  const library = normalizeLibrary({
    sounds: [
      { id: 'one', name: 'One', tags: ['Live'] },
      { id: 'two', name: 'Two', tags: ['live', 'Newest'] },
    ],
    tags: ['  Unused  ', 'unused', 'LIVE', '', 7, ...many],
  });
  assert.deepEqual(library.tags, ['Unused', 'LIVE', ...many, 'Newest']);
  assert.equal(library.tags.includes('live'), false, 'LIVE already covers live');
  assert.equal(library.tags.includes('Live'), false, 'the saved spelling wins from the global list');
  assert.deepEqual(library.sounds[1].tags, ['live', 'Newest'], 'sound tags keep their own spelling');

  const empty = normalizeLibrary({ sounds: [{ id: 'one', tags: ['Only'] }], tags: [] });
  assert.deepEqual(empty.tags, ['Only'], 'tags on a sound always join the library list');
  assert.deepEqual(normalizeLibrary({ tags: 'not a list' }).tags, []);
});

test('a cover with a path or a wrong extension is dropped', () => {
  assert.equal('cover' in normalizeSound({ cover: '../secret.png' }), false);
  assert.equal('cover' in normalizeSound({ cover: 'notes.txt' }), false);
  assert.equal('cover' in normalizeSound({ cover: 'folder/art.jpg' }), false);
  assert.equal('cover' in normalizeSound({ cover: 'Cover.JPEG' }), true);
});

test('a library file with wrong parts becomes a usable library', () => {
  const library = normalizeLibrary(null);
  assert.deepEqual(library, { version: 1, sounds: [], scenes: [], collectionColors: {}, tags: [], settings: defaultSettings() });

  const raw = normalizeLibrary({
    version: 99,
    sounds: [{ id: 'a', name: 'One' }, { id: 'b', name: 'Two' }],
    scenes: ['Taunts', 7, null, 'Music'],
    settings: { soundsVolume: 0.5 },
    extra: 'dropped',
  });
  assert.equal(raw.version, 1);
  assert.deepEqual(raw.sounds.map((sound) => sound.id), ['a', 'b']);
  assert.deepEqual(raw.scenes, ['Taunts', 'Music']);
  assert.deepEqual(raw.tags, []);
  assert.deepEqual(raw.collectionColors, {});
  assert.equal(raw.settings.soundsVolume, 0.5);
  assert.equal('extra' in raw, false);

  const bad = normalizeLibrary({ sounds: 'not a list', scenes: 'not a list', settings: 'nope' });
  assert.deepEqual(bad.sounds, []);
  assert.deepEqual(bad.scenes, []);
  assert.deepEqual(bad.tags, []);
  assert.deepEqual(bad.settings, defaultSettings());
});
