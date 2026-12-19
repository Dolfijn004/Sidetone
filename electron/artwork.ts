/**
 * Artwork helpers shared by the link importer and the artwork scan.
 * They have no Electron or network code, so the rules can be tested on fixed data.
 */
import { createHash } from 'node:crypto';
import type { Sound } from '../src/shared/helpers.js';
import { COVER_FILE_RE } from './sound-fields.js';

const HTTP_URL = /^https?:\/\//i;

/** A stored cover name, the same shape the pack and profile parsers accept. */
export const STORED_COVER_RE = /^cover-[a-f0-9]{12}\.(?:jpg|png|webp)$/;

/** Trim an http(s) link and cap it, or return an empty string. */
export function httpUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return HTTP_URL.test(trimmed) ? trimmed.slice(0, 500) : '';
}

/** The extension for the image type the server sent. */
export function coverExtension(contentType: string): string {
  const type = String(contentType ?? '').toLowerCase();
  if (type.includes('png')) return '.png';
  if (type.includes('webp')) return '.webp';
  return '.jpg';
}

/** The file name comes from the image URL, so every track of one album shares a cover. */
export function coverFileName(url: string, contentType: string): string {
  const hash = createHash('sha1').update(url).digest('hex').slice(0, 12);
  return `cover-${hash}${coverExtension(contentType)}`;
}

/**
 * Pick the best thumbnail from yt-dlp's JSON: its `thumbnail` first, then the
 * widest entry of `thumbnails`. Only http(s) links are accepted.
 */
export function pickThumbnail(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const info = raw as Record<string, unknown>;
  const direct = httpUrl(info.thumbnail);
  if (direct) return direct;
  const list = Array.isArray(info.thumbnails) ? info.thumbnails : [];
  let best = '';
  let bestWidth = -1;
  for (const rawEntry of list) {
    if (!rawEntry || typeof rawEntry !== 'object') continue;
    const entry = rawEntry as Record<string, unknown>;
    const url = httpUrl(entry.url);
    if (!url) continue;
    const width = typeof entry.width === 'number' && Number.isFinite(entry.width) ? entry.width : 0;
    if (width > bestWidth) {
      best = url;
      bestWidth = width;
    }
  }
  return best;
}

/** A track that hangs on a link but has no cover on disk yet. */
export function needsArtwork(sound: Pick<Sound, 'cover' | 'sourceUrl'>): boolean {
  if (sound.cover && COVER_FILE_RE.test(sound.cover)) return false;
  return Boolean(httpUrl(sound.sourceUrl));
}
