import { $, formatClock, h, linkDoneButton, linkFormatEl, linkPanelEl, linkPreviewEl, linkPreviewMetaEl, linkPreviewTitleEl, linkStatusEl, linkSuccessEl, linkSuccessMetaEl, linkSuccessTitleEl, linkUrlEl, save, spotifyBlockEl, spotifyCountEl, spotifyCoverEl, spotifyListEl, spotifyMetaEl, spotifyNameEl, state, toast } from './renderer-core.js';
import { closePanelsExcept } from './renderer-editor.js';
import { adoptSound, renderAll } from './renderer-library.js';
import { linkRequestCurrent, nextLinkRequest } from './link-session.js';
import { fillDuration } from './renderer.js';
import type { LinkFormat, Sound, SpotifyMatch, SpotifyPreview, SpotifyTrack } from './types.js';

// ------------------------------------------------------------- link importer

export type SpotifyRow = {
  track: SpotifyTrack;
  on: boolean;
  matches: SpotifyMatch[];
  pick: number;
  status: string;
  bad: boolean;
};

export const linkState: {
  busy: boolean;
  spotify: {
    url: string;
    preview: SpotifyPreview;
    rows: SpotifyRow[];
    phase: 'preview' | 'matches';
  } | null;
  request: number;
} = { busy: false, spotify: null, request: 0 };

function resetLinkControls(): void {
  const info = $<HTMLButtonElement>('btnLinkInfo');
  const go = $<HTMLButtonElement>('btnLinkGo');
  const cancel = $<HTMLButtonElement>('btnLinkCancel');
  const update = $<HTMLButtonElement>('btnLinkUpdate');
  info.disabled = false;
  go.disabled = false;
  go.textContent = 'Download and add';
  cancel.hidden = true;
  update.disabled = false;
}

function resetLinkRequest(): void {
  nextLinkRequest(linkState);
  linkState.busy = false;
}

export function openLink(): void {
  closePanelsExcept('link');
  resetLinkRequest();
  resetLinkControls();
  linkFormatEl.value = state.lib.settings.linkFormat;
  clearLinkPreview();
  linkPanelEl.hidden = false;
  linkUrlEl.focus();
}

export function closeLink(): void {
  linkPanelEl.hidden = true;
  resetLinkRequest();
  resetLinkControls();
  clearLinkPreview();
}

export function clearLinkSuccess(): void {
  linkSuccessEl.hidden = true;
  linkSuccessTitleEl.textContent = '';
  linkSuccessMetaEl.textContent = '';
  linkDoneButton.hidden = true;
}

export function showLinkSuccess(sound: Sound): void {
  linkSuccessTitleEl.textContent = `Added “${sound.name}”`;
  linkSuccessMetaEl.textContent = `${linkFormatEl.value.toUpperCase()} · now in Sounds`;
  linkSuccessEl.hidden = false;
  linkDoneButton.hidden = false;
}

export function clearLinkPreview(): void {
  linkPreviewEl.hidden = true;
  linkPreviewTitleEl.textContent = '';
  linkPreviewMetaEl.textContent = '';
  linkPreviewMetaEl.classList.remove('bad');
  linkStatusEl.textContent = '';
  resetSpotifyPanel();
  clearLinkSuccess();
}

export function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
}

export function formatBytes(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function inspectLink(): Promise<void> {
  if (linkState.busy) return;
  const url = linkUrlEl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    toast('Paste a full http(s) link.', true);
    linkUrlEl.focus();
    return;
  }
  if (isSpotifyLink(url)) {
    await loadSpotifyPreview(url);
    return;
  }
  clearLinkSuccess();
  const infoButton = $<HTMLButtonElement>('btnLinkInfo');
  const downloadButton = $<HTMLButtonElement>('btnLinkGo');
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  infoButton.disabled = true;
  downloadButton.disabled = true;
  linkStatusEl.textContent = 'Reading link…';
  try {
    const info = await window.api.inspectLink({ url });
    if (!linkRequestCurrent(linkState, request)) return;
    linkPreviewTitleEl.textContent = info.title;
    const hiddenSize = info.filesize === null;
    const parts = [
      info.uploader,
      info.live ? 'live' : info.duration ? formatClock(info.duration) : '',
      info.ext ? info.ext.toUpperCase() : '',
      info.filesize !== null ? `~${formatBytes(info.filesize)}` : 'size hidden',
    ].filter(Boolean);
    linkPreviewMetaEl.textContent = parts.join('  ·  ');
    const tooBig = info.filesize !== null && info.filesize > 60 * 1024 * 1024;
    if (tooBig) linkPreviewMetaEl.textContent += '  ·  larger than 60 MB';
    else if (hiddenSize && !info.live) linkPreviewMetaEl.textContent += '  ·  stops at 60 MB';
    if (info.live) linkPreviewMetaEl.textContent += '  ·  live link';
    linkPreviewMetaEl.classList.toggle('bad', tooBig || info.live);
    linkPreviewMetaEl.classList.toggle('warn', hiddenSize && !tooBig && !info.live);
    linkPreviewEl.hidden = false;
    linkStatusEl.textContent = tooBig
      ? 'That source is over the 60 MB import limit.'
      : info.live
        ? 'Live streams need to finish first; yt-dlp cannot import an active stream.'
        : hiddenSize
          ? 'This site hides the file size, so the download stops automatically at 60 MB.'
          : 'Preview loaded.';
  } catch (err) {
    if (!linkRequestCurrent(linkState, request)) return;
    clearLinkPreview();
    linkStatusEl.textContent = '';
    toast(`Could not read link: ${cleanIpcError(err)}`, true);
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      infoButton.disabled = false;
      downloadButton.disabled = false;
    }
  }
}

export async function downloadLink(): Promise<void> {
  if (linkState.busy) return;
  const url = linkUrlEl.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    toast('Paste a full http(s) link.', true);
    linkUrlEl.focus();
    return;
  }
  if (isSpotifyLink(url)) {
    await spotifyAction(url);
    return;
  }
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  const label = button.textContent ?? 'Download and add';
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  button.disabled = true;
  button.textContent = 'Working…';
  cancelButton.hidden = false;
  linkStatusEl.textContent = 'Starting…';
  try {
    const sound = await window.api.downloadLink({ url, format: linkFormatEl.value as LinkFormat });
    if (!linkRequestCurrent(linkState, request)) return;
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    save();
    toast(`Added “${sound.name}”`);
    linkUrlEl.value = '';
    clearLinkPreview();
    showLinkSuccess(sound);
    linkUrlEl.focus();
  } catch (err) {
    if (!linkRequestCurrent(linkState, request)) return;
    toast(`Download failed: ${cleanIpcError(err)}`, true);
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      button.disabled = false;
      button.textContent = label;
      cancelButton.hidden = true;
      linkStatusEl.textContent = '';
    }
  }
}

// ------------------------------------------------------------ spotify importer

export const SPOTIFY_LINK_RE =
  /^https?:\/\/open\.spotify\.com\/(?:embed\/)?(?:intl-[a-z]{2,3}(?:-[a-z]{2,4})?\/)?(?:track|album|playlist)\//i;

export function isSpotifyLink(value: string): boolean {
  return SPOTIFY_LINK_RE.test(value.trim());
}

export function resetSpotifyPanel(): void {
  linkState.spotify = null;
  spotifyBlockEl.hidden = true;
  spotifyListEl.replaceChildren();
  spotifyNameEl.textContent = '';
  spotifyMetaEl.textContent = '';
  spotifyCountEl.textContent = '';
  spotifyCoverEl.hidden = true;
  spotifyCoverEl.removeAttribute('src');
  $<HTMLButtonElement>('btnLinkGo').textContent = 'Download and add';
}

export function updateSpotifyCount(): void {
  if (!linkState.spotify) {
    spotifyCountEl.textContent = '';
    return;
  }
  const chosen = linkState.spotify.rows.filter((row) => row.on).length;
  spotifyCountEl.textContent = `${chosen} of ${linkState.spotify.rows.length} selected`;
}

export function setSpotifySelection(on: boolean): void {
  if (!linkState.spotify) return;
  for (const row of linkState.spotify.rows) row.on = on;
  renderSpotifyRows();
  updateSpotifyCount();
}

export function renderSpotifyRows(): void {
  if (!linkState.spotify) return;
  const picking = linkState.spotify.phase === 'matches';
  spotifyListEl.replaceChildren();
  for (const row of linkState.spotify.rows) {
    const check = h('input', {
      type: 'checkbox',
      class: 'spotifyCheck',
      'aria-label': `Include ${row.track.title}`,
    }) as HTMLInputElement;
    check.checked = row.on;
    check.addEventListener('change', () => {
      row.on = check.checked;
      updateSpotifyCount();
    });
    const copy = h(
      'div',
      { class: 'spotifyRowCopy' },
      h('span', { class: 'spotifyRowTitle', text: row.track.title }),
      h('span', {
        class: 'spotifyRowMeta',
        text: [row.track.artist, row.track.album, row.track.duration ? formatClock(row.track.duration) : '']
          .filter(Boolean)
          .join('  ·  '),
      }),
    );
    const line = h(
      'div',
      { class: 'spotifyRow' },
      check,
      copy,
      h('span', { class: row.bad ? 'spotifyRowState bad' : 'spotifyRowState', text: row.status }),
    );
    if (picking && row.matches.length) {
      const pick = h('select', { class: 'edSelect spotifyPick', 'aria-label': `Result for ${row.track.title}` });
      row.matches.forEach((match, index) => {
        pick.append(
          h('option', {
            value: String(index),
            text: [match.title, match.channel, match.duration ? formatClock(match.duration) : ''].filter(Boolean).join(' · '),
          }),
        );
      });
      pick.value = String(Math.min(row.pick, row.matches.length - 1));
      pick.addEventListener('change', () => {
        row.pick = Math.max(0, Number(pick.value) || 0);
      });
      line.append(pick);
    }
    spotifyListEl.append(line);
  }
  updateSpotifyCount();
}

export function renderSpotifyPanel(): void {
  if (!linkState.spotify) {
    spotifyBlockEl.hidden = true;
    return;
  }
  const { preview, rows } = linkState.spotify;
  spotifyBlockEl.hidden = false;
  if (preview.cover) {
    spotifyCoverEl.src = preview.cover;
    spotifyCoverEl.hidden = false;
  } else {
    spotifyCoverEl.hidden = true;
  }
  spotifyNameEl.textContent = preview.name;
  const kind = preview.kind === 'playlist' ? 'Playlist' : preview.kind === 'album' ? 'Album' : 'Track';
  const parts = [kind, preview.owner, `${rows.length} track${rows.length === 1 ? '' : 's'}`].filter(Boolean);
  if (preview.ignored) parts.push(`${preview.ignored} entry skipped`);
  spotifyMetaEl.textContent = parts.join('  ·  ');
  renderSpotifyRows();
}

export async function loadSpotifyPreview(url: string): Promise<void> {
  if (linkState.busy) return;
  const button = $<HTMLButtonElement>('btnLinkGo');
  const infoButton = $<HTMLButtonElement>('btnLinkInfo');
  clearLinkSuccess();
  linkPreviewEl.hidden = true;
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  infoButton.disabled = true;
  button.disabled = true;
  button.textContent = 'Reading…';
  linkStatusEl.textContent = 'Reading the Spotify link…';
  try {
    const preview = await window.api.inspectSpotify({ url });
    if (!linkRequestCurrent(linkState, request)) return;
    linkState.spotify = {
      url,
      preview,
      rows: preview.tracks.map((track) => ({ track, on: true, matches: [], pick: 0, status: '', bad: false })),
      phase: 'preview',
    };
    renderSpotifyPanel();
    button.textContent = 'Find matches';
    linkStatusEl.textContent = preview.tracks.length
      ? 'Spotify sends the track details, not the audio. Sidetone searches each track on YouTube, and you pick the right result.'
      : 'Spotify listed no tracks for this link. Paste the separate track links instead.';
    if (!preview.tracks.length) spotifyBlockEl.hidden = true;
  } catch (err) {
    if (!linkRequestCurrent(linkState, request)) return;
    resetSpotifyPanel();
    linkStatusEl.textContent = '';
    toast(`Could not read the Spotify link: ${cleanIpcError(err)}`, true);
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      infoButton.disabled = false;
      button.disabled = false;
    }
  }
}

export async function findSpotifyMatches(): Promise<void> {
  if (!linkState.spotify || linkState.busy) return;
  const chosen = linkState.spotify.rows.filter((row) => row.on);
  if (!chosen.length) {
    toast('Select at least one track.', true);
    return;
  }
  const stateNow = linkState.spotify;
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  button.disabled = true;
  button.textContent = 'Searching…';
  cancelButton.hidden = false;
  try {
    for (const [index, row] of chosen.entries()) {
      if (!linkRequestCurrent(linkState, request)) return;
      row.status = 'Searching…';
      row.bad = false;
      renderSpotifyRows();
      linkStatusEl.textContent = `Searching ${index + 1} of ${chosen.length}: ${row.track.title}`;
      try {
        const matches = await window.api.searchSpotify({ track: row.track });
        if (!linkRequestCurrent(linkState, request)) return;
        row.matches = matches;
        row.pick = 0;
        if (matches.length) {
          row.status = `${matches.length} result${matches.length === 1 ? '' : 's'}`;
        } else {
          row.bad = true;
          row.status = 'No match found. Add this one by link instead.';
        }
      } catch (err) {
        if (!linkRequestCurrent(linkState, request)) return;
        row.matches = [];
        row.bad = true;
        row.status = cleanIpcError(err);
      }
      renderSpotifyRows();
    }
    stateNow.phase = 'matches';
    renderSpotifyRows();
    const found = stateNow.rows.filter((row) => row.on && row.matches.length).length;
    linkStatusEl.textContent = `Found a match for ${found} of ${chosen.length} track${chosen.length === 1 ? '' : 's'}. Check the list, then download.`;
    button.textContent = found ? 'Download selected' : 'Find matches';
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      button.disabled = false;
      cancelButton.hidden = true;
    }
  }
}

export async function importSpotifyTracks(): Promise<void> {
  if (!linkState.spotify || linkState.busy) return;
  const stateNow = linkState.spotify;
  const chosen = stateNow.rows.filter((row) => row.on && row.matches.length);
  if (!chosen.length) {
    toast('No track has a match to download.', true);
    return;
  }
  const button = $<HTMLButtonElement>('btnLinkGo');
  const cancelButton = $<HTMLButtonElement>('btnLinkCancel');
  const format = linkFormatEl.value as LinkFormat;
  let added = 0;
  const failed: string[] = [];
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  button.disabled = true;
  button.textContent = 'Downloading…';
  cancelButton.hidden = false;
  try {
    for (const [index, row] of chosen.entries()) {
      if (!linkRequestCurrent(linkState, request)) return;
      const match = row.matches[Math.min(row.pick, row.matches.length - 1)];
      row.status = 'Downloading…';
      row.bad = false;
      renderSpotifyRows();
      linkStatusEl.textContent = `Downloading ${index + 1} of ${chosen.length}: ${row.track.title}`;
      try {
        const sound = await window.api.downloadSpotify({
          track: row.track,
          url: match.url,
          coverFile: stateNow.preview.coverFile,
          format,
        });
        if (!linkRequestCurrent(linkState, request)) return;
        adoptSound(sound);
        void fillDuration(sound);
        added += 1;
        row.status = 'Added';
      } catch (err) {
        if (!linkRequestCurrent(linkState, request)) return;
        // A failed track keeps its row, so nothing disappears without a reason.
        const message = cleanIpcError(err);
        row.status = message;
        row.bad = true;
        failed.push(message);
      }
      renderSpotifyRows();
    }
    renderAll();
    save();
    const summary = `${added} track${added === 1 ? '' : 's'} added${failed.length ? `, ${failed.length} failed` : ''}`;
    linkStatusEl.textContent = failed.length
      ? `${summary}. ${failed.slice(0, 3).join('  ·  ')}${failed.length > 3 ? '  ·  …' : ''}`
      : summary;
    if (added) toast(summary);
    if (failed.length) toast(`${failed.length} track${failed.length === 1 ? '' : 's'} failed. See the list.`, true);
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      button.disabled = false;
      button.textContent = 'Download selected';
      cancelButton.hidden = true;
    }
  }
}

export async function spotifyAction(url: string): Promise<void> {
  if (!linkState.spotify || linkState.spotify.url !== url) {
    await loadSpotifyPreview(url);
    return;
  }
  if (linkState.spotify.phase === 'preview') {
    await findSpotifyMatches();
    return;
  }
  await importSpotifyTracks();
}

export async function updateDownloader(): Promise<void> {
  if (linkState.busy) return;
  const button = $<HTMLButtonElement>('btnLinkUpdate');
  const request = nextLinkRequest(linkState);
  linkState.busy = true;
  button.disabled = true;
  linkStatusEl.textContent = 'Updating yt-dlp…';
  try {
    const message = await window.api.updateYtDlp();
    if (!linkRequestCurrent(linkState, request)) return;
    linkStatusEl.textContent = message;
    toast('yt-dlp is up to date');
  } catch (err) {
    if (!linkRequestCurrent(linkState, request)) return;
    linkStatusEl.textContent = '';
    toast(`Could not update yt-dlp: ${(err as Error).message}`, true);
  } finally {
    if (linkRequestCurrent(linkState, request)) {
      linkState.busy = false;
      button.disabled = false;
    }
  }
}
