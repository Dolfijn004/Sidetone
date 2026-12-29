/**
 * Pure helpers shared by the main process and the page.
 *
 * Both sides read key values, the repeat tempo and the settings the same way,
 * so a value saved by one process means the same in the other.
 */
export type DeckNavJob = 'prev' | 'back' | 'next';

export const NAV_PREFIX = 'nav:';
export const FOLDER_PREFIX = 'folder:';

const NAV_JOBS: DeckNavJob[] = ['prev', 'back', 'next'];

export function navRef(job: DeckNavJob): string {
  return NAV_JOBS.includes(job) ? `${NAV_PREFIX}${job}` : '';
}

export function navJobOf(value: unknown): DeckNavJob | null {
  if (typeof value !== 'string' || !value.startsWith(NAV_PREFIX)) return null;
  const job = value.slice(NAV_PREFIX.length);
  return job === 'prev' || job === 'back' || job === 'next' ? job : null;
}

export function folderRef(id: string): string {
  return id ? `${FOLDER_PREFIX}${id}` : '';
}

export function folderIdOf(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith(FOLDER_PREFIX)) return '';
  const id = value.slice(FOLDER_PREFIX.length);
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}

/** Longest text-to-speech message the panel accepts and the main process speaks. */
export const TTS_MAX_TEXT = 600;

export const DEFAULT_REPEAT_MS = 150;
export const MIN_REPEAT_MS = 80;
export const MAX_REPEAT_MS = 1000;

export function clampRepeatMs(value: unknown): number {
  const ms = Math.trunc(Number(value));
  if (!Number.isFinite(ms)) return DEFAULT_REPEAT_MS;
  return Math.min(MAX_REPEAT_MS, Math.max(MIN_REPEAT_MS, ms));
}

export function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function text(value: unknown, fallback: string, max = 200): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

export type Sound = {
  id: string;
  name: string;
  file: string;
  emoji: string;
  color: string;
  volume: number;
  output: 'both' | 'board' | 'monitor';
  playback: 'overlap' | 'restart' | 'exclusive';
  toggle: boolean;
  scene: string;
  hotkey: string;
  trimStart: number;
  trimEnd: number;
  loop: boolean;
  favorite: boolean;
  /** Custom tags, independent of collections; empty when a sound has none. */
  tags: string[];
  createdAt: number;
  /** Position used by the manual sort mode; lower comes first. */
  order: number;
  duration: number;
  plays: number;
  speed: number;
  normalize: boolean;
  fadeIn: number;
  fadeOut: number;
  lufs?: number;
  peak?: number;
  /** Singer or band, filled in for tracks that came from Spotify. */
  artist?: string;
  /** Album name, filled in for tracks that came from a Spotify album. */
  album?: string;
  /** Cover art file in the covers folder. */
  cover?: string;
  /** The link a track came from; artwork can be fetched again from it. */
  sourceUrl?: string;
};

export type Library = {
  version: number;
  sounds: Sound[];
  scenes: string[];
  /** Optional own colour per collection, keyed by the collection name. */
  collectionColors: Record<string, string>;
  /** Every tag the library knows, including tags that no sound uses right now. */
  tags: string[];
  settings: Settings;
};

export type Settings = {
  boardDeviceId: string;
  boardDeviceLabel: string;
  monitorDeviceId: string;
  monitorDeviceLabel: string;
  micDeviceId: string;
  micDeviceLabel: string;
  micPassthrough: boolean;
  micVolume: number;
  duckSounds: boolean;
  /** Mic level (dBFS) that starts ducking. Release happens 6 dB below this. */
  duckThreshold: number;
  /** How far sounds drop while talking: 0.65 = 65% quieter. */
  duckAmount: number;
  sortBy: 'default' | 'name' | 'newest' | 'plays' | 'manual';
  linkFormat: 'mp3' | 'm4a' | 'wav';
  localMonitor: boolean;
  /** Every pad before the final mix. */
  soundsVolume: number;
  /** The final mixed output, after mic and sound levels. */
  masterVolume: number;
  ttsVoice: string;
  ttsRate: number;
  /** Global accelerator that stops every sound from any app. */
  panicHotkey: string;
  /** Global accelerator that brings the window back; empty means none. */
  showHotkey: string;
  /** Global accelerator that starts and stops a recording. */
  recordHotkey: string;
  /** Audio input device id, or `__system` for the computer's own output. */
  recordSourceId: string;
  recordSourceLabel: string;
  /** Which side of a stereo source to record. */
  recordChannel: 'both' | 'left' | 'right';
  /** Keep the app in the tray when the window is closed. */
  closeToTray: boolean;
  /** Start with Windows. Off unless the user opts in. */
  openAtLogin: boolean;
  /** The chosen app theme; built-in ids are dark (Default) and light. */
  themeId: string;
};

export function defaultSettings(): Settings {
  return {
    boardDeviceId: '',
    boardDeviceLabel: '',
    monitorDeviceId: '',
    monitorDeviceLabel: '',
    micDeviceId: '',
    micDeviceLabel: '',
    micPassthrough: false,
    micVolume: 1,
    duckSounds: true,
    duckThreshold: -38,
    duckAmount: 0.65,
    sortBy: 'default',
    linkFormat: 'mp3',
    localMonitor: true,
    soundsVolume: 1,
    masterVolume: 1,
    ttsVoice: '',
    ttsRate: 0,
    panicHotkey: 'Control+Alt+Escape',
    showHotkey: '',
    recordHotkey: '',
    recordSourceId: '',
    recordSourceLabel: '',
    recordChannel: 'both',
    closeToTray: true,
    openAtLogin: false,
    themeId: 'dark',
  };
}
