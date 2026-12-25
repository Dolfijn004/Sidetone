import { randomUUID } from 'node:crypto';
import { defaultSettings, type Library, type Settings, type Sound } from '../src/shared/helpers.js';
import { libraryTagList, normalizeTags } from '../src/shared/tags.js';
import { normalizePadColor, syncCollectionColors } from '../src/shared/pad-color.js';
import { COVER_FILE_RE } from './sound-fields.js';
import { DEFAULT_THEME_ID, resolveThemeId } from '../src/shared/themes.js';
import { isUserThemeId } from '../src/shared/theme-format.js';

const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export type SettingsReporter = (message: string) => void;

export type NormalizeSettingsOptions = {
  /** Main passes the theme service, so a present custom theme keeps its user id. */
  isThemeAvailable?: (themeId: string) => boolean;
  /** Safe mode keeps the saved theme id exactly as read, so it never rewrites the file. */
  preserveThemeId?: boolean;
};

function normalizeThemeId(
  value: unknown,
  report: SettingsReporter | undefined,
  options: NormalizeSettingsOptions,
): string {
  if (value === undefined) return DEFAULT_THEME_ID;
  if (options.preserveThemeId && typeof value === 'string') return value;
  const builtin = resolveThemeId(value);
  if (builtin) return builtin;
  if (typeof value === 'string' && isUserThemeId(value) && options.isThemeAvailable?.(value) === true) {
    return value;
  }
  report?.(`[theme] unknown theme id ${JSON.stringify(value)} in settings; using Default (dark)`);
  return DEFAULT_THEME_ID;
}

export function normalizeSettings(
  raw: Partial<Settings>,
  report?: SettingsReporter,
  options: NormalizeSettingsOptions = {},
): Settings {
  const base = defaultSettings();
  const value = raw ?? {};
  const themeId = normalizeThemeId((value as { themeId?: unknown }).themeId, report, options);
  // Older libraries used masterVolume as the pad bus. Keep the loudness those
  // users already had, and introduce the new final master at unity.
  const legacyMaster =
    value.soundsVolume === undefined && typeof value.masterVolume === 'number' && Number.isFinite(value.masterVolume)
      ? Math.max(0, Math.min(1.5, value.masterVolume))
      : null;
  return {
    ...base,
    boardDeviceId: typeof value.boardDeviceId === 'string' ? value.boardDeviceId : '',
    boardDeviceLabel: typeof value.boardDeviceLabel === 'string' ? value.boardDeviceLabel : '',
    monitorDeviceId: typeof value.monitorDeviceId === 'string' ? value.monitorDeviceId : '',
    monitorDeviceLabel: typeof value.monitorDeviceLabel === 'string' ? value.monitorDeviceLabel : '',
    micDeviceId: typeof value.micDeviceId === 'string' ? value.micDeviceId : '',
    micDeviceLabel: typeof value.micDeviceLabel === 'string' ? value.micDeviceLabel : '',
    micPassthrough: value.micPassthrough === true,
    micVolume: Math.max(0, Math.min(1.5, num(value.micVolume, base.micVolume))),
    duckSounds: typeof value.duckSounds === 'boolean' ? value.duckSounds : base.duckSounds,
    duckThreshold: Math.max(-60, Math.min(-20, num(value.duckThreshold, base.duckThreshold))),
    duckAmount: Math.max(0, Math.min(1, num(value.duckAmount, base.duckAmount))),
    sortBy:
      value.sortBy === 'name' || value.sortBy === 'newest' || value.sortBy === 'plays' || value.sortBy === 'manual'
        ? value.sortBy
        : 'default',
    linkFormat: value.linkFormat === 'm4a' || value.linkFormat === 'wav' ? value.linkFormat : 'mp3',
    localMonitor: typeof value.localMonitor === 'boolean' ? value.localMonitor : base.localMonitor,
    soundsVolume: Math.max(0, Math.min(1.5, num(value.soundsVolume, legacyMaster ?? base.soundsVolume))),
    masterVolume:
      legacyMaster !== null
        ? base.masterVolume
        : Math.max(0, Math.min(1.5, num(value.masterVolume, base.masterVolume))),
    ttsVoice: typeof value.ttsVoice === 'string' ? value.ttsVoice : '',
    ttsRate: Math.max(-10, Math.min(10, Math.round(num(value.ttsRate, 0)))),
    panicHotkey: typeof value.panicHotkey === 'string' ? value.panicHotkey : base.panicHotkey,
    showHotkey: typeof value.showHotkey === 'string' ? value.showHotkey.trim() : '',
    recordHotkey: typeof value.recordHotkey === 'string' ? value.recordHotkey.trim() : '',
    recordSourceId: typeof value.recordSourceId === 'string' ? value.recordSourceId : '',
    recordSourceLabel: typeof value.recordSourceLabel === 'string' ? value.recordSourceLabel : '',
    recordChannel:
      value.recordChannel === 'left' || value.recordChannel === 'right' ? value.recordChannel : 'both',
    closeToTray: typeof value.closeToTray === 'boolean' ? value.closeToTray : base.closeToTray,
    openAtLogin: value.openAtLogin === true,
    themeId,
  };
}

export function normalizeSound(raw: Partial<Sound>): Sound {
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled',
    file: typeof raw.file === 'string' ? raw.file : '',
    emoji: typeof raw.emoji === 'string' && raw.emoji ? raw.emoji : '🔊',
    // Missing or invalid colours mean no own pad colour: the pad falls back to the theme accent.
    color: normalizePadColor(raw.color),
    volume: Math.max(0, Math.min(2, num(raw.volume, 1))),
    output: raw.output === 'board' || raw.output === 'monitor' ? raw.output : 'both',
    playback: raw.playback === 'restart' || raw.playback === 'exclusive' ? raw.playback : 'overlap',
    toggle: raw.toggle === true,
    scene: typeof raw.scene === 'string' ? raw.scene : '',
    hotkey: typeof raw.hotkey === 'string' ? raw.hotkey : '',
    trimStart: Math.max(0, Math.min(1, num(raw.trimStart, 0))),
    trimEnd: Math.max(0, Math.min(1, num(raw.trimEnd, 1))),
    loop: raw.loop === true,
    favorite: raw.favorite === true,
    tags: normalizeTags(raw.tags),
    createdAt: num(raw.createdAt, Date.now()),
    order: Math.max(0, Math.floor(num(raw.order, 0))),
    duration: Math.max(0, num(raw.duration, 0)),
    plays: Math.max(0, Math.floor(num(raw.plays, 0))),
    speed: Math.max(0.25, Math.min(4, num(raw.speed, 1))),
    normalize: raw.normalize === true,
    fadeIn: Math.max(0, Math.min(5000, num(raw.fadeIn, 0))),
    fadeOut: Math.max(0, Math.min(5000, num(raw.fadeOut, 0))),
    ...(typeof raw.lufs === 'number' && Number.isFinite(raw.lufs) ? { lufs: raw.lufs } : {}),
    ...(typeof raw.peak === 'number' && Number.isFinite(raw.peak) ? { peak: Math.max(0, raw.peak) } : {}),
    ...(typeof raw.artist === 'string' && raw.artist.trim() ? { artist: raw.artist.trim().slice(0, 120) } : {}),
    ...(typeof raw.album === 'string' && raw.album.trim() ? { album: raw.album.trim().slice(0, 120) } : {}),
    ...(typeof raw.cover === 'string' && COVER_FILE_RE.test(raw.cover) ? { cover: raw.cover } : {}),
    ...(typeof raw.sourceUrl === 'string' && /^https?:\/\//i.test(raw.sourceUrl.trim())
      ? { sourceUrl: raw.sourceUrl.trim().slice(0, 500) }
      : {}),
  };
}

export function normalizeLibrary(
  raw: unknown,
  report?: SettingsReporter,
  options: NormalizeSettingsOptions = {},
): Library {
  const value = (raw ?? {}) as Partial<Library>;
  const sounds = Array.isArray(value.sounds) ? value.sounds.map((sound) => normalizeSound(sound)) : [];
  const scenes = Array.isArray(value.scenes) ? value.scenes.filter((scene): scene is string => typeof scene === 'string') : [];
  return {
    version: 1,
    sounds,
    scenes,
    collectionColors: syncCollectionColors(scenes, value.collectionColors),
    // An old library without a saved tag list gets every tag its sounds use.
    tags: libraryTagList(value.tags, sounds),
    settings: normalizeSettings((value.settings ?? {}) as Partial<Settings>, report, options),
  };
}
