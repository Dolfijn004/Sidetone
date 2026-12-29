import path from 'node:path';
import { finite, text } from '../src/shared/helpers.js';
import { normalizeTags } from '../src/shared/tags.js';
import { normalizePadColor } from '../src/shared/pad-color.js';

/**
 * The fields a sound carries in a shared pack and in a private profile.
 * One parser keeps both formats, and the library, on the same defaults.
 */

export const DEFAULT_SOUND_COLOR = '#7c5cff';
export const COVER_FILE_RE = /^[a-z0-9][a-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/i;
const AUDIO_FILE_RE = /\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$/i;

export type PackedSound = {
  file: string;
  name: string;
  emoji: string;
  color: string;
  volume: number;
  output: 'both' | 'board' | 'monitor';
  playback: 'overlap' | 'restart' | 'exclusive';
  toggle: boolean;
  trimStart: number;
  trimEnd: number;
  loop: boolean;
  favorite: boolean;
  tags: string[];
  createdAt: number;
  duration: number;
  speed: number;
  normalize: boolean;
  fadeIn: number;
  fadeOut: number;
  lufs?: number;
  peak?: number;
  artist?: string;
  album?: string;
  cover?: string;
  sourceUrl?: string;
};

/** Validate one sound from a pack or profile; unsafe files are skipped and numbers are clamped. */
export function parsePackedSound(raw: unknown): PackedSound | null {
  if (!raw || typeof raw !== 'object') return null;
  const sound = raw as Record<string, unknown>;
  const file = text(sound.file, '');
  if (!file || path.basename(file) !== file) return null;
  if (!AUDIO_FILE_RE.test(file)) return null;

  const lufs = finite(sound.lufs, Number.NaN);
  const peak = finite(sound.peak, Number.NaN);
  const trimStart = Math.max(0, Math.min(0.98, finite(sound.trimStart, 0)));
  const trimEnd = Math.max(trimStart + 0.01, Math.min(1, finite(sound.trimEnd, 1)));
  const color = normalizePadColor(sound.color);
  const artist = text(sound.artist, '', 120);
  const album = text(sound.album, '', 120);
  const cover = text(sound.cover, '', 200);
  const sourceUrl = /^https?:\/\//i.test(text(sound.sourceUrl, '', 500))
    ? text(sound.sourceUrl, '', 500)
    : '';

  return {
    file,
    name: text(sound.name, path.basename(file, path.extname(file)), 80),
    emoji: text(sound.emoji, '🔊', 16),
    color,
    volume: Math.max(0, Math.min(2, finite(sound.volume, 1))),
    output: sound.output === 'board' || sound.output === 'monitor' ? sound.output : 'both',
    playback: sound.playback === 'restart' || sound.playback === 'exclusive' ? sound.playback : 'overlap',
    toggle: sound.toggle === true,
    trimStart,
    trimEnd,
    loop: sound.loop === true,
    favorite: sound.favorite === true,
    tags: normalizeTags(sound.tags),
    createdAt: Math.max(0, finite(sound.createdAt, Date.now())),
    duration: Math.max(0, finite(sound.duration, 0)),
    speed: Math.max(0.25, Math.min(4, finite(sound.speed, 1))),
    normalize: sound.normalize === true,
    fadeIn: Math.max(0, Math.min(5000, finite(sound.fadeIn, 0))),
    fadeOut: Math.max(0, Math.min(5000, finite(sound.fadeOut, 0))),
    ...(Number.isFinite(lufs) ? { lufs: Math.max(-70, Math.min(10, lufs)) } : {}),
    ...(Number.isFinite(peak) ? { peak: Math.max(0, Math.min(4, peak)) } : {}),
    ...(artist ? { artist } : {}),
    ...(album ? { album } : {}),
    ...(COVER_FILE_RE.test(cover) ? { cover } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}
