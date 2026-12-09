/**
 * Spotify links carry track details, not audio. This module reads those details
 * from the public oEmbed endpoint and the embed page, and turns them into search
 * queries for the existing yt-dlp importer. It has no Electron or network code,
 * so the parsers can be tested against fixed pages.
 */

export type SpotifyKind = 'track' | 'album' | 'playlist';

export type SpotifyLink = { kind: SpotifyKind; id: string; url: string };

export type SpotifyTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  /** Length in seconds; 0 when Spotify did not send one. */
  duration: number;
  /** Spotify marked the track as not playable here; it is still worth a search. */
  playable: boolean;
};

export type SpotifyCollection = {
  kind: SpotifyKind;
  id: string;
  name: string;
  owner: string;
  coverUrl: string;
  tracks: SpotifyTrack[];
  /** Entries Spotify listed without a usable title, reported instead of guessed. */
  ignored: number;
};

export type SpotifyOembed = { title: string; coverUrl: string };

export type SpotifyMatch = { url: string; title: string; channel: string; duration: number };

export const TRACKS_MISSING =
  'Spotify did not list the tracks for this link. Paste the separate track links instead.';

const SPOTIFY_HOST = /^open\.spotify\.com$/i;
const SPOTIFY_PATH =
  /^\/(?:embed\/)?(?:intl-[a-z]{2,3}(?:-[a-z]{2,4})?\/)?(track|album|playlist)\/([A-Za-z0-9]{22})(?:\/|$)/i;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Spotify sends non-breaking spaces and line breaks in titles; flatten both. */
function text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\u00a0\u200b]/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/** Spotify sends track lengths in milliseconds. */
function fromMilliseconds(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value / 1000) : 0;
}

/** yt-dlp sends lengths in whole seconds. */
function fromSeconds(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** Cover art arrives as a string, a {url} object, a {sources:[…]} object or a list. */
function imageUrl(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate;
    if (Array.isArray(candidate)) {
      for (const entry of [...candidate].reverse()) {
        const found = imageUrl(entry);
        if (found) return found;
      }
      continue;
    }
    const record = asRecord(candidate);
    if (record.url || record.sources || record.image) {
      const found = imageUrl(record.url, record.sources, record.image);
      if (found) return found;
    }
  }
  return '';
}

function artistNames(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .map((entry) => text(asRecord(entry).name))
    .filter(Boolean)
    .join(', ');
}

/** Read `open.spotify.com/track|album|playlist/<id>` and nothing else. */
export function parseSpotifyLink(value: string): SpotifyLink | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!SPOTIFY_HOST.test(url.hostname)) return null;
  const match = SPOTIFY_PATH.exec(url.pathname);
  if (!match) return null;
  const kind = match[1].toLowerCase() as SpotifyKind;
  const id = match[2];
  return { kind, id, url: `https://open.spotify.com/${kind}/${id}` };
}

export function parseSpotifyOembed(raw: unknown): SpotifyOembed {
  const value = asRecord(raw);
  const title = text(value.title);
  if (!title) throw new Error('Spotify did not describe that link.');
  const coverUrl = text(value.thumbnail_url);
  return { title, coverUrl: /^https?:\/\//i.test(coverUrl) ? coverUrl : '' };
}

function readNextData(html: string): Record<string, unknown> | null {
  const match = /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return asRecord(parsed);
  } catch {
    return null;
  }
}

/**
 * Read the track list from an `open.spotify.com/embed/...` page. A track page
 * describes one track; album and playlist pages list every entry. When Spotify
 * sends no list, this throws, so the caller can ask for the track links instead
 * of importing a guess.
 */
export function parseSpotifyEmbedPage(html: string): SpotifyCollection {
  const pageProps = asRecord(asRecord(readNextData(html)?.props).pageProps);
  const entity = asRecord(asRecord(asRecord(pageProps.state).data).entity);
  if (!Object.keys(entity).length) throw new Error(TRACKS_MISSING);

  const rawType = text(entity.type).toLowerCase();
  const kind: SpotifyKind = rawType === 'album' || rawType === 'playlist' ? rawType : 'track';
  const uri = text(entity.uri);
  const id = uri.split(':')[2] ?? text(entity.id);
  const name = text(entity.title) || text(entity.name);
  const owner = text(entity.subtitle);
  const coverUrl = imageUrl(entity.coverArt, asRecord(entity.visualIdentity).image);

  const tracks: SpotifyTrack[] = [];
  let ignored = 0;

  if (kind === 'track') {
    const title = text(entity.title) || name;
    const artist = artistNames(entity.artists) || owner;
    if (title) {
      tracks.push({
        id,
        title,
        artist,
        album: '',
        duration: fromMilliseconds(entity.duration),
        playable: entity.isPlayable !== false,
      });
    } else {
      ignored += 1;
    }
  } else {
    const list = Array.isArray(entity.trackList) ? entity.trackList : [];
    for (const raw of list) {
      const entry = asRecord(raw);
      const title = text(entry.title);
      if (!title) {
        ignored += 1;
        continue;
      }
      const trackUri = text(entry.uri);
      tracks.push({
        id: trackUri.split(':')[2] ?? '',
        title,
        artist: text(entry.subtitle),
        album: kind === 'album' ? name : '',
        duration: fromMilliseconds(entry.duration),
        playable: entry.isPlayable !== false,
      });
    }
    if (!tracks.length && !ignored) throw new Error(TRACKS_MISSING);
  }

  return { kind, id, name, owner, coverUrl, tracks, ignored };
}

/** Fill gaps in the embed page with the oEmbed title and thumbnail. */
export function mergeSpotifyMeta(collection: SpotifyCollection, oembed: SpotifyOembed): SpotifyCollection {
  return {
    ...collection,
    name: collection.name || oembed.title,
    coverUrl: collection.coverUrl || oembed.coverUrl,
  };
}

/** The query the existing yt-dlp route searches for. */
export function spotifySearchQuery(track: SpotifyTrack): string {
  return `${text(track.artist)} ${text(track.title)} audio`.trim().replace(/\s+/g, ' ');
}

/** Validate track data that came over IPC. */
export function sanitizeSpotifyTrack(raw: unknown): SpotifyTrack {
  const value = asRecord(raw);
  const title = text(value.title);
  if (!title) throw new Error('That Spotify track has no title, so it cannot be searched.');
  return {
    id: text(value.id).slice(0, 64),
    title: title.slice(0, 120),
    artist: text(value.artist).slice(0, 120),
    album: text(value.album).slice(0, 120),
    duration: typeof value.duration === 'number' && Number.isFinite(value.duration) ? Math.max(0, value.duration) : 0,
    playable: value.playable !== false,
  };
}

/** One failed track is reported with its name, never dropped silently. */
export function spotifyFailure(track: SpotifyTrack, message: string): string {
  const reason = text(message) || 'Unknown error';
  return `${track.title}${track.artist ? ` — ${track.artist}` : ''}: ${reason}`;
}

/** Parse `yt-dlp -J ytsearchN:…` output into the choices the user picks from. */
export function parseYtDlpSearch(stdout: string): SpotifyMatch[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('yt-dlp returned an unreadable search result.');
  }
  const root = asRecord(parsed);
  const entries = Array.isArray(root.entries) ? root.entries : [root];
  const matches: SpotifyMatch[] = [];
  for (const raw of entries) {
    const entry = asRecord(raw);
    const title = text(entry.title);
    const page = text(entry.webpage_url);
    const id = text(entry.id);
    const url = /^https?:\/\//i.test(page) ? page : id ? `https://www.youtube.com/watch?v=${id}` : '';
    if (!title || !/^https?:\/\//i.test(url)) continue;
    if (matches.some((match) => match.url === url)) continue;
    matches.push({
      url,
      title,
      channel: text(entry.channel) || text(entry.uploader),
      duration: fromSeconds(entry.duration),
    });
  }
  return matches;
}
