import { app, ipcMain } from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { isWindows, ytDlpTarget } from './linux.js';
import {
  mergeSpotifyMeta,
  parseSpotifyEmbedPage,
  parseSpotifyLink,
  parseSpotifyOembed,
  parseYtDlpSearch,
  sanitizeSpotifyTrack,
  spotifyFailure,
  spotifySearchQuery,
  type SpotifyLink,
  type SpotifyMatch,
  type SpotifyTrack,
} from './spotify.js';
import type { Sound } from '../src/shared/helpers.js';
import { coverFileName, httpUrl, needsArtwork, pickThumbnail } from './artwork.js';
import {
  AUDIO_EXT,
  coversDir,
  fileExists,
  getLibrary,
  getLibraryRevision,
  getWin,
  log,
  slug,
  soundHashes,
  soundsDir,
  storeBuffer,
} from './ipc-library-store.js';

let trackChild!: <T extends ChildProcess>(child: T) => T;
let killTree!: (child: ChildProcess) => void;
let persist!: (register?: boolean) => Promise<string[]>;

export type LinkIpcDeps = {
  trackChild: <T extends ChildProcess>(child: T) => T;
  killTree: (child: ChildProcess) => void;
  persist: (register?: boolean) => Promise<string[]>;
};

// ------------------------------------------------------------ link importer

type LinkFormat = 'mp3' | 'm4a' | 'wav';
type LinkInfo = {
  title: string;
  uploader: string;
  duration: number;
  filesize: number | null;
  ext: string;
  live: boolean;
};

const FFMPEG_URL = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-win32-x64.gz';

const YTDLP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const YTDLP_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LINK_TIMEOUT_MS = 15 * 60 * 1000;
let lastYtDlpCheck = 0;
const LINK_MAX_BYTES = 60 * 1024 * 1024;
const LINK_TOO_BIG = 'That source is larger than 60 MB. Use a shorter video or a lower-bitrate audio source.';
const LINK_PROGRESS_TEMPLATE =
  'download:PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s';

let linkBusy = false;
let linkChild: ChildProcess | null = null;
let linkCancelled = false;
let linkWorkerPid: number | null = null;

/**
 * yt-dlp.exe is a PyInstaller one-file launcher: the real download runs in a child
 * process, so killing the launcher on its own leaves the transfer running. Find the
 * worker while the download starts, so the size cap can terminate it immediately.
 */
function lookupYtDlpWorker(launcherPid: number, onPid: (pid: number | null) => void): ChildProcess | null {
  if (process.platform !== 'win32' || !launcherPid) return null;
  const script = [
    `$parent = ${launcherPid}`,
    '$deadline = (Get-Date).AddSeconds(120)',
    'while ((Get-Date) -lt $deadline) {',
    '  $c = Get-CimInstance Win32_Process -Filter "ParentProcessId=$parent" -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq \'yt-dlp.exe\' } | Select-Object -First 1',
    '  if ($c) { [Console]::Out.WriteLine($c.ProcessId); exit 0 }',
    '  Start-Sleep -Milliseconds 150',
    '}',
  ].join('; ');
  const helper = execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
    { windowsHide: true, timeout: 130000 },
    (_error, stdout) => {
      const pid = Number(String(stdout ?? '').trim());
      onPid(Number.isInteger(pid) && pid > 0 ? pid : null);
    },
  );
  trackChild(helper);
  return helper;
}

function killLinkWorker(): void {
  if (!linkWorkerPid) return;
  try {
    process.kill(linkWorkerPid, 'SIGKILL');
  } catch {
    /* already gone */
  }
  linkWorkerPid = null;
}

const binDir = (): string => path.join(app.getPath('userData'), 'bin');

function notifyLink(message: string): void {
  getWin()?.webContents.send('link:status', message);
}


async function fetchBytes(url: string, label: string): Promise<Buffer> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      notifyLink(`Downloading ${label}…`);
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok) throw new Error(`Could not download ${label} (HTTP ${response.status}).`);
      return Buffer.from(await response.arrayBuffer());
    } catch (err) {
      lastError = err as Error;
      if (attempt === 1) {
        notifyLink(`${label} download failed — retrying once…`);
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }
  }
  throw lastError ?? new Error(`Could not download ${label}.`);
}

async function installYtDlp(exe: string): Promise<void> {
  const bytes = await fetchBytes(ytDlpTarget().url, 'the YouTube downloader (yt-dlp)');
  await fsp.mkdir(binDir(), { recursive: true });
  await fsp.writeFile(exe, bytes);
  // Linux will not run a download without the execute bit.
  if (!isWindows) await fsp.chmod(exe, 0o755);
}

async function updateYtDlp(): Promise<string> {
  const exe = path.join(binDir(), ytDlpTarget().file);
  if (!fileExists(exe)) {
    await installYtDlp(exe);
    return 'Downloaded the latest yt-dlp.';
  }
  notifyLink('Updating yt-dlp…');
  return new Promise<string>((resolve, reject) => {
    const child = execFile(exe, ['-U'], { windowsHide: true, timeout: 60000 }, (error, stdout, stderr) => {
      const text = `${stdout ?? ''}${stderr ?? ''}`.trim();
      if (error) reject(new Error(text || error.message));
      else resolve(text.split(/\r?\n/).filter(Boolean).pop() ?? 'yt-dlp is up to date.');
    });
    trackChild(child);
  });
}

async function ensureYtDlp(): Promise<string> {
  const exe = path.join(binDir(), ytDlpTarget().file);
  if (!fileExists(exe)) {
    await installYtDlp(exe);
    lastYtDlpCheck = Date.now();
    return exe;
  }
  try {
    const stat = await fsp.stat(exe);
    const old = Date.now() - stat.mtimeMs > YTDLP_MAX_AGE_MS;
    const unchecked = Date.now() - lastYtDlpCheck > YTDLP_CHECK_INTERVAL_MS;
    if (old || unchecked) {
      notifyLink('Checking yt-dlp for updates…');
      await updateYtDlp().catch((err) => log(`[yt-dlp] update check failed: ${(err as Error).message}`));
      lastYtDlpCheck = Date.now();
    }
  } catch {
    /* keep the existing binary */
  }
  return exe;
}

async function ensureFfmpeg(): Promise<string> {
  if (!isWindows) {
    // Distro packages put ffmpeg in PATH; yt-dlp finds it there by itself.
    try {
      await new Promise<void>((resolve, reject) => {
        const child = execFile('ffmpeg', ['-version'], { timeout: 15000 }, (error) =>
          error ? reject(error) : resolve(),
        );
        trackChild(child);
      });
      return '';
    } catch {
      throw new Error(
        'ffmpeg is not installed. Install it: sudo apt install ffmpeg (Debian/Ubuntu) or sudo pacman -S ffmpeg (Arch).',
      );
    }
  }
  const exe = path.join(binDir(), 'ffmpeg.exe');
  if (fileExists(exe)) return exe;
  const gz = await fetchBytes(FFMPEG_URL, 'the audio converter (ffmpeg)');
  const bytes = zlib.gunzipSync(gz);
  await fsp.mkdir(binDir(), { recursive: true });
  await fsp.writeFile(exe, bytes);
  return exe;
}

function looksFixableByUpdate(message: string): boolean {
  return /unable to extract|extractor|http error (?:403|410|429)|sign in to confirm|nsig|player response|no video formats|requested format|javascript|challenge/i.test(
    message,
  );
}

async function inspectLink(url: string): Promise<LinkInfo> {
  const exe = await ensureYtDlp();
  notifyLink('Reading link metadata…');
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = trackChild(
      execFile(
        exe,
        ['-J', '--no-playlist', '--playlist-items', '1', '--no-warnings', url],
        { windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
        (error, output, stderr) => {
          const text = `${output ?? ''}${stderr ?? ''}`.trim();
          if (error) reject(new Error(text || error.message));
          else resolve(output ?? '');
        },
      ),
    );
    linkChild = child;
  });
  linkChild = null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('yt-dlp returned unreadable metadata for that link.');
  }
  const root = (parsed ?? {}) as Record<string, unknown>;
  const first = root._type === 'playlist' && Array.isArray(root.entries) ? root.entries[0] : root;
  const info = (first ?? {}) as Record<string, unknown>;
  const size = typeof info.filesize === 'number' ? info.filesize : info.filesize_approx;
  return {
    title: typeof info.title === 'string' && info.title.trim() ? info.title.trim() : 'Untitled',
    uploader:
      typeof info.uploader === 'string'
        ? info.uploader
        : typeof info.channel === 'string'
          ? info.channel
          : '',
    duration: typeof info.duration === 'number' && Number.isFinite(info.duration) ? info.duration : 0,
    filesize: typeof size === 'number' && Number.isFinite(size) ? size : null,
    ext: typeof info.ext === 'string' ? info.ext : '',
    live: info.is_live === true || info.live_status === 'is_live',
  };
}

async function downloadFromLink(url: string, format: LinkFormat, meta?: LinkMeta): Promise<Sound> {
  const exe = await ensureYtDlp();
  try {
    return await downloadWithYtDlp(exe, url, format, meta);
  } catch (err) {
    const message = (err as Error).message;
    if (/max-filesize|larger than .*mb/i.test(message)) {
      throw new Error(LINK_TOO_BIG);
    }
    if (/requested format is not available/i.test(message)) {
      const info = await inspectLink(url).catch(() => null);
      if (info && info.filesize !== null && info.filesize > LINK_MAX_BYTES) {
        throw new Error(LINK_TOO_BIG);
      }
    }
    if (linkCancelled || !looksFixableByUpdate(message)) throw err;
    notifyLink('The download failed — updating yt-dlp and retrying once…');
    try {
      await updateYtDlp();
    } catch (updateErr) {
      log(`[yt-dlp] retry update failed: ${(updateErr as Error).message}`);
    }
    lastYtDlpCheck = Date.now();
    return downloadWithYtDlp(path.join(binDir(), ytDlpTarget().file), url, format, meta);
  }
}

async function rejectOversizedDirectSource(url: string): Promise<void> {
  let length = 0;
  let type = '';
  let responseUrl = url;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return;
    length = Number(response.headers.get('content-length') ?? 0);
    type = (response.headers.get('content-type') ?? '').toLowerCase();
    responseUrl = response.url || url;
  } catch {
    // HEAD may be unsupported; yt-dlp still enforces known format sizes.
    return;
  }
  if (!Number.isFinite(length) || length <= LINK_MAX_BYTES) return;
  let ext = '';
  try {
    ext = path.extname(new URL(responseUrl).pathname).toLowerCase();
  } catch {
    /* keep the content-type check */
  }
  if (type.startsWith('audio/') || type.startsWith('video/') || AUDIO_EXT.has(ext)) {
    throw new Error(LINK_TOO_BIG);
  }
}

async function downloadWithYtDlp(
  ytDlp: string,
  url: string,
  format: LinkFormat,
  meta?: LinkMeta,
): Promise<Sound> {
  if (linkCancelled) throw new Error('Download cancelled.');
  await rejectOversizedDirectSource(url);
  const ffmpegDir = format === 'm4a' ? '' : await ensureFfmpeg();
  if (linkCancelled) throw new Error('Download cancelled.');
  const workDir = path.join(app.getPath('temp'), 'soundboard-link', randomUUID());
  await fsp.mkdir(workDir, { recursive: true });
  try {
    const args = [
      '--no-playlist',
      '--playlist-items',
      '1',
      '--max-filesize',
      '60M',
      '--newline',
      '--progress-template',
      LINK_PROGRESS_TEMPLATE,
      '--no-warnings',
      ...(isWindows ? ['--windows-filenames'] : []),
      '-o',
      path.join(workDir, '%(title).90s.%(ext)s'),
    ];
    if (format === 'm4a') {
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio');
    } else {
      args.push('-x', '--audio-format', format, '--audio-quality', '0');
      if (ffmpegDir) args.push('--ffmpeg-location', ffmpegDir);
    }
    args.push(url);

    if (linkCancelled) throw new Error('Download cancelled.');
    notifyLink('Fetching the link…');
    linkWorkerPid = null;
    await new Promise<void>((resolve, reject) => {
      // Detached on Linux gives the download its own process group, so a cancel
      // also stops the ffmpeg that yt-dlp starts.
      const child = trackChild(spawn(ytDlp, args, { windowsHide: true, detached: !isWindows }));
      linkChild = child;
      let lookupActive = true;
      const workerLookup = lookupYtDlpWorker(child.pid ?? 0, (pid) => {
        // Ignore a lookup that finishes after this download, so a reused PID is never killed later.
        if (lookupActive) linkWorkerPid = pid;
      });
      let error = '';
      let oversize = '';
      let settled = false;
      const timer = setTimeout(() => {
        linkCancelled = true;
        killTree(child);
      }, LINK_TIMEOUT_MS);
      const finish = (action: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        lookupActive = false;
        workerLookup?.kill();
        linkWorkerPid = null;
        linkChild = null;
        action();
      };
      let carry = '';
      const inspect = (chunk: Buffer): void => {
        const text = carry + chunk.toString();
        const lines = text.split(/\r?\n/);
        carry = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.trim()) continue;
          if (line.includes('ERROR:')) error = line.trim();
          if (/File is larger than max-filesize/i.test(line)) {
            oversize = LINK_TOO_BIG;
            notifyLink('Source is larger than 60 MB.');
            continue;
          }
          const progress = line.match(/^PROGRESS\s+(\S+)\s+(\S+)\s+(\S+)/);
          if (progress) {
            const downloaded = Number(progress[1]);
            const total = Number(progress[2]) || Number(progress[3]) || 0;
            // --max-filesize cannot see a size the site hides; the byte counter can.
            if (Number.isFinite(downloaded) && downloaded > LINK_MAX_BYTES) {
              if (!oversize) {
                oversize = LINK_TOO_BIG;
                log(`[link] stopping the download at ${downloaded} bytes (over the ${LINK_MAX_BYTES} byte limit)`);
                notifyLink('Over 60 MB — stopping the download.');
                killLinkWorker();
                killTree(child);
              }
              continue;
            }
            if (Number.isFinite(downloaded)) {
              if (total > 0) notifyLink(`Downloading… ${Math.min(99, Math.floor((downloaded / total) * 100))}%`);
              else notifyLink(`Downloading… ${(downloaded / (1024 * 1024)).toFixed(1)} MB`);
            }
            continue;
          }
          const legacy = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
          if (legacy) notifyLink(`Downloading… ${legacy[1]}%`);
          else if (line.includes('[ExtractAudio]')) notifyLink('Converting to audio…');
        }
      };
      child.stdout.on('data', inspect);
      child.stderr.on('data', inspect);
      child.on('error', (err) => finish(() => reject(err)));
      child.on('close', (code) => {
        if (linkCancelled) finish(() => reject(new Error('Download cancelled.')));
        else if (oversize) finish(() => reject(new Error(oversize)));
        else if (code === 0) finish(resolve);
        else finish(() => reject(new Error(error || `yt-dlp stopped with code ${code}.`)));
      });
    });

    const produced = (await fsp.readdir(workDir)).filter((name) => AUDIO_EXT.has(path.extname(name).toLowerCase()));
    if (!produced.length) throw new Error('The link did not produce an audio file.');
    const fileName = produced[0];
    const fullPath = path.join(workDir, fileName);
    const stat = await fsp.stat(fullPath);
    if (stat.size > LINK_MAX_BYTES) {
      log(`[link] rejected ${fileName}: ${stat.size} bytes (over the ${LINK_MAX_BYTES} byte limit)`);
      throw new Error(LINK_TOO_BIG);
    }
    const stored = await storeBuffer(fileName, await fsp.readFile(fullPath));
    if (stored.duplicate) throw new Error(`That audio is already in the library as “${stored.duplicate.name}”.`);
    if (!stored.sound) throw new Error('The downloaded file is not a supported audio format.');
    const sound = stored.sound;
    const sourceUrl = httpUrl(url);
    if (sourceUrl) sound.sourceUrl = sourceUrl;
    if (meta) {
      if (meta.title) sound.name = meta.title.slice(0, 80);
      if (meta.artist) sound.artist = meta.artist.slice(0, 120);
      if (meta.album) sound.album = meta.album.slice(0, 120);
      if (/^cover-[a-f0-9]{12}\.(?:jpg|png|webp)$/.test(meta.cover)) sound.cover = meta.cover;
      // Store the file under the track name, not the title of the video it came from.
      const ext = path.extname(sound.file);
      const clean = `${slug(meta.title)}-${sound.id.slice(0, 8)}${ext}`;
      if (clean !== sound.file) {
        try {
          await fsp.rename(path.join(soundsDir(), sound.file), path.join(soundsDir(), clean));
          soundHashes.delete(sound.file);
          sound.file = clean;
        } catch (err) {
          log(`[spotify] kept the download name: ${(err as Error).message}`);
        }
      }
    }
    // A linked track without Spotify art gets the cover the site already has.
    if (!sound.cover && sourceUrl) {
      const cover = await fetchArtworkCover(ytDlp, sourceUrl);
      if (cover) sound.cover = cover;
    }
    getLibrary().sounds.push(sound);
    await persist(false);
    notifyLink('Added to the library.');
    return sound;
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ------------------------------------------------------------ spotify importer

/** Extra details a Spotify track adds on top of the downloaded audio. */
type LinkMeta = { title: string; artist: string; album: string; cover: string };

type SpotifyPreview = {
  kind: string;
  name: string;
  owner: string;
  /** The cover as a data URL, so the window can show it without a remote image. */
  cover: string;
  /** The stored cover file, reused for every imported track. */
  coverFile: string;
  tracks: SpotifyTrack[];
  ignored: number;
};

const SPOTIFY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Sidetone/1.0';
const SPOTIFY_PAGE_MAX_BYTES = 4 * 1024 * 1024;
const COVER_MAX_BYTES = 4 * 1024 * 1024;

async function spotifyRequest(url: string, accept: string): Promise<{ bytes: Buffer; type: string }> {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'user-agent': SPOTIFY_UA, accept },
  });
  if (!response.ok) throw new Error(`Spotify did not answer that link (HTTP ${response.status}).`);
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > SPOTIFY_PAGE_MAX_BYTES) throw new Error('The Spotify answer is too large to read.');
  return { bytes, type };
}

async function fetchSpotifyJson(url: string): Promise<unknown> {
  const { bytes } = await spotifyRequest(url, 'application/json');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('Spotify sent an unreadable answer for that link.');
  }
}

/**
 * Fetch cover art once: keep a file for the library and a data URL for the panel.
 * The file name comes from the URL, so every track of one album shares a cover.
 */
async function fetchCover(url: string): Promise<{ dataUrl: string; file: string }> {
  if (!/^https?:\/\//i.test(url)) return { dataUrl: '', file: '' };
  try {
    const { bytes, type } = await spotifyRequest(url, 'image/*');
    if (!type.startsWith('image/') || !bytes.length || bytes.length > COVER_MAX_BYTES) {
      return { dataUrl: '', file: '' };
    }
    const file = coverFileName(url, type);
    await fsp.mkdir(coversDir(), { recursive: true });
    await fsp.writeFile(path.join(coversDir(), file), bytes);
    return { dataUrl: `data:${type.split(';')[0]};base64,${bytes.toString('base64')}`, file };
  } catch (err) {
    log(`[cover] could not load the cover: ${(err as Error).message}`);
    return { dataUrl: '', file: '' };
  }
}

/**
 * Ask yt-dlp for the track's thumbnail and store it as a cover file. A failure
 * only leaves the sound without art, so the download itself is never undone.
 */
async function fetchArtworkCover(exe: string, url: string): Promise<string> {
  if (!httpUrl(url)) return '';
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = trackChild(
        execFile(
          exe,
          ['-J', '--no-playlist', '--playlist-items', '1', '--skip-download', '--no-warnings', url],
          { windowsHide: true, timeout: 60000, maxBuffer: 16 * 1024 * 1024 },
          (error, output, stderr) => {
            const text = `${output ?? ''}${stderr ?? ''}`.trim();
            if (error) reject(new Error(text || error.message));
            else resolve(output ?? '');
          },
        ),
      );
      // Cancel and shutdown still track this child through trackChild.
      void child;
    });
    const thumbnail = pickThumbnail(JSON.parse(stdout));
    if (!thumbnail) return '';
    const cover = await fetchCover(thumbnail);
    return cover.file;
  } catch (err) {
    log(`[artwork] could not load a cover for ${url}: ${(err as Error).message}`);
    return '';
  }
}

/** Read the details only: Spotify sends no downloadable audio for a track. */
async function inspectSpotify(link: SpotifyLink): Promise<SpotifyPreview> {
  notifyLink('Reading the Spotify link…');
  const oembed = parseSpotifyOembed(
    await fetchSpotifyJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(link.url)}`),
  );
  const page = await spotifyRequest(`https://open.spotify.com/embed/${link.kind}/${link.id}`, 'text/html');
  const collection = mergeSpotifyMeta(parseSpotifyEmbedPage(page.bytes.toString('utf8')), oembed);
  const cover = await fetchCover(collection.coverUrl || oembed.coverUrl);
  return {
    kind: collection.kind,
    name: collection.name || oembed.title,
    owner: collection.owner,
    cover: cover.dataUrl,
    coverFile: cover.file,
    tracks: collection.tracks,
    ignored: collection.ignored,
  };
}

/** Ask yt-dlp for the same music, so the user can pick the right result. */
async function searchSpotifyTrack(track: SpotifyTrack): Promise<SpotifyMatch[]> {
  const exe = await ensureYtDlp();
  if (linkCancelled) throw new Error('Search cancelled.');
  const query = spotifySearchQuery(track);
  notifyLink(`Searching for “${track.title}”…`);
  const stdout = await new Promise<string>((resolve, reject) => {
    const child = trackChild(
      execFile(
        exe,
        ['-J', '--flat-playlist', '--no-warnings', '--playlist-end', '5', `ytsearch5:${query}`],
        { windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024 },
        (error, output, stderr) => {
          const text = `${output ?? ''}${stderr ?? ''}`.trim();
          if (error) reject(new Error(text || error.message));
          else resolve(output ?? '');
        },
      ),
    );
    linkChild = child;
  });
  linkChild = null;
  return parseYtDlpSearch(stdout);
}

export function registerLinkIpc(deps: LinkIpcDeps): void {
  trackChild = deps.trackChild;
  killTree = deps.killTree;
  persist = deps.persist;

  ipcMain.handle('link:inspect', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Paste a full http(s) link.');
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await inspectLink(url);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('link:download', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown; format?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Paste a full http(s) link.');
    const format: LinkFormat = value.format === 'm4a' || value.format === 'wav' ? value.format : 'mp3';
    if (linkBusy) throw new Error('Another link is still downloading.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await downloadFromLink(url, format);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  let artworkBusy = false;
  ipcMain.handle('sounds:artwork', async () => {
    if (artworkBusy) return [];
    const library = getLibrary();
    const pending = library.sounds
      .filter((sound) => needsArtwork(sound))
      .map((sound) => ({ id: sound.id, sourceUrl: sound.sourceUrl }));
    if (!pending.length) return [];
    // Only fetch with a downloader that is already on this PC; a library scan
    // must never start a yt-dlp download by itself.
    const exe = path.join(binDir(), ytDlpTarget().file);
    if (!fileExists(exe)) return [];
    artworkBusy = true;
    const revision = getLibraryRevision();
    const updated: Sound[] = [];
    const seen = new Map<string, string>();
    try {
      for (const item of pending) {
        const url = httpUrl(item.sourceUrl);
        if (!url) continue;
        let file = '';
        if (seen.has(url)) {
          file = seen.get(url) ?? '';
        } else {
          file = await fetchArtworkCover(exe, url);
          seen.set(url, file);
        }
        // A restore swaps the whole library. Artwork from this scan belongs to
        // the old one, so drop it even when a sound id happens to match.
        if (getLibraryRevision() !== revision) return [];
        if (!file) continue;
        // Read the sound again: an edit or delete may have replaced it during
        // the fetch above.
        const sound = getLibrary().sounds.find((entry) => entry.id === item.id);
        if (!sound || sound.cover) continue;
        sound.cover = file;
        updated.push(sound);
      }
      if (updated.length) {
        await persist(false);
        if (getLibraryRevision() !== revision) return [];
      }
    } finally {
      artworkBusy = false;
    }
    return updated;
  });

  ipcMain.handle('link:cancel', () => {
    linkCancelled = true;
    killLinkWorker();
    if (linkChild) killTree(linkChild);
  });

  ipcMain.handle('link:update', async () => {
    if (linkBusy) throw new Error('Wait for the current download to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await updateYtDlp();
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('spotify:inspect', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { url?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    const link = parseSpotifyLink(url);
    if (!link) throw new Error('That is not a Spotify track, album or playlist link.');
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await inspectSpotify(link);
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('spotify:search', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { track?: unknown };
    const track = sanitizeSpotifyTrack(value.track);
    if (linkBusy) throw new Error('Wait for the current link to finish.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await searchSpotifyTrack(track);
    } catch (err) {
      throw new Error(spotifyFailure(track, (err as Error).message));
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });

  ipcMain.handle('spotify:download', async (_event, payload: unknown) => {
    const value = (payload ?? {}) as { track?: unknown; url?: unknown; coverFile?: unknown; format?: unknown };
    const url = typeof value.url === 'string' ? value.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) throw new Error('Pick a search result to download.');
    const track = sanitizeSpotifyTrack(value.track);
    const cover = typeof value.coverFile === 'string' ? value.coverFile : '';
    const format: LinkFormat = value.format === 'm4a' || value.format === 'wav' ? value.format : 'mp3';
    if (linkBusy) throw new Error('Another link is still downloading.');
    linkBusy = true;
    linkCancelled = false;
    try {
      return await downloadFromLink(url, format, {
        title: track.title,
        artist: track.artist,
        album: track.album,
        cover,
      });
    } catch (err) {
      throw new Error(spotifyFailure(track, (err as Error).message));
    } finally {
      linkBusy = false;
      linkChild = null;
    }
  });
}
