import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  mergeSpotifyMeta,
  parseSpotifyEmbedPage,
  parseSpotifyLink,
  parseSpotifyOembed,
  parseYtDlpSearch,
  sanitizeSpotifyTrack,
  spotifyFailure,
  spotifySearchQuery,
  TRACKS_MISSING,
} = require('../dist/electron/spotify.js');

const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'spotify');
const fixture = (name, encoding = 'utf8') => readFileSync(join(fixtures, name), encoding);
const json = (name) => JSON.parse(fixture(name));

test('Spotify track, album and playlist links are recognised', () => {
  assert.deepEqual(parseSpotifyLink('https://open.spotify.com/track/7xGfFoTpQ2E7fRF5lN10tr'), {
    kind: 'track',
    id: '7xGfFoTpQ2E7fRF5lN10tr',
    url: 'https://open.spotify.com/track/7xGfFoTpQ2E7fRF5lN10tr',
  });
  assert.equal(parseSpotifyLink('https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3?si=abc').kind, 'album');
  assert.equal(
    parseSpotifyLink('https://open.spotify.com/intl-nl/playlist/37i9dQZF1DXcBWIGoYBM5M').kind,
    'playlist',
  );
  assert.equal(
    parseSpotifyLink('https://open.spotify.com/embed/album/1DFixLWuPkv3KT3TnV35m3').kind,
    'album',
  );
});

test('a link that is not Spotify is refused', () => {
  assert.equal(parseSpotifyLink('https://www.youtube.com/watch?v=abc123DEF45'), null);
  assert.equal(parseSpotifyLink('https://open.spotify.com/artist/6sFIWsNpZYqfjUpaCgueju'), null);
  assert.equal(parseSpotifyLink('https://open.spotify.com/'), null);
  assert.equal(parseSpotifyLink('not a link'), null);
});

test('an album page lists every track with its artist and album', () => {
  const album = parseSpotifyEmbedPage(fixture('album.html'));

  assert.equal(album.kind, 'album');
  assert.equal(album.name, 'Emotion (Deluxe)');
  assert.equal(album.owner, 'Carly Rae Jepsen');
  assert.equal(album.coverUrl, 'https://i.scdn.co/image/large');
  assert.equal(album.tracks.length, 2);
  assert.equal(album.ignored, 1);
  assert.deepEqual(album.tracks[0], {
    id: '7xGfFoTpQ2E7fRF5lN10tr',
    title: 'Run Away With Me',
    artist: 'Carly Rae Jepsen',
    album: 'Emotion (Deluxe)',
    duration: 251,
    playable: true,
  });
  assert.equal(album.tracks[1].title, 'Emotion');
});

test('a playlist page lists its tracks and keeps an unplayable one', () => {
  const playlist = parseSpotifyEmbedPage(fixture('playlist.html'));

  assert.equal(playlist.kind, 'playlist');
  assert.equal(playlist.name, 'Today’s Top Hits');
  assert.equal(playlist.owner, 'Spotify');
  assert.equal(playlist.coverUrl, 'https://i.scdn.co/image/playlist');
  assert.equal(playlist.tracks.length, 2);
  assert.equal(playlist.ignored, 0);
  assert.equal(playlist.tracks[0].title, 'DtMF');
  assert.equal(playlist.tracks[0].artist, 'Bad Bunny');
  assert.equal(playlist.tracks[1].artist, 'Justice, Tame Impala');
  assert.equal(playlist.tracks[1].playable, false);
  assert.equal(playlist.tracks[1].duration, 225);
});

test('a single track page gives title, artist and cover', () => {
  const track = parseSpotifyEmbedPage(fixture('track.html'));

  assert.equal(track.kind, 'track');
  assert.equal(track.tracks.length, 1);
  assert.equal(track.tracks[0].title, 'Run Away With Me');
  assert.equal(track.tracks[0].artist, 'Carly Rae Jepsen');
  assert.equal(track.tracks[0].album, '');
  assert.equal(track.coverUrl, 'https://i.scdn.co/image/track-art');
});

test('a page without a track list asks for the track links instead of guessing', () => {
  assert.throws(() => parseSpotifyEmbedPage(fixture('album-without-tracks.html')), new RegExp(TRACKS_MISSING));
  assert.throws(() => parseSpotifyEmbedPage(fixture('broken.html')), new RegExp(TRACKS_MISSING));
});

test('oEmbed fills a missing title or cover', () => {
  const oembed = parseSpotifyOembed(json('oembed.json'));
  assert.equal(oembed.title, 'Emotion (Deluxe)');
  assert.equal(oembed.coverUrl, 'https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e025618ee6467c0becf0dd23d68');

  const playlist = parseSpotifyEmbedPage(fixture('playlist.html'));
  const merged = mergeSpotifyMeta({ ...playlist, coverUrl: '', name: '' }, oembed);
  assert.equal(merged.name, 'Emotion (Deluxe)');
  assert.equal(merged.coverUrl, oembed.coverUrl);
  assert.equal(mergeSpotifyMeta(playlist, oembed).name, 'Today’s Top Hits');
});

test('the search query is artist, title and the word audio', () => {
  const [track] = parseSpotifyEmbedPage(fixture('album.html')).tracks;
  assert.equal(spotifySearchQuery(track), 'Carly Rae Jepsen Run Away With Me audio');
});

test('the search result keeps the choices and drops duplicates and empty entries', () => {
  const matches = parseYtDlpSearch(fixture('search.json'));

  assert.equal(matches.length, 2);
  assert.deepEqual(matches[0], {
    url: 'https://www.youtube.com/watch?v=abc123DEF45',
    title: 'Carly Rae Jepsen - Run Away With Me (Audio)',
    channel: 'Carly Rae Jepsen',
    duration: 251,
  });
  assert.equal(matches[1].channel, 'Concert Clips');
  assert.throws(() => parseYtDlpSearch('<html>'), /unreadable search result/i);
});

test('a failed track keeps its name and the reason', () => {
  const [track] = parseSpotifyEmbedPage(fixture('album.html')).tracks;
  const message = spotifyFailure(track, 'yt-dlp stopped with code 1.');
  assert.equal(message, 'Run Away With Me — Carly Rae Jepsen: yt-dlp stopped with code 1.');
  assert.match(spotifyFailure(track, ''), /Unknown error$/);
});

test('track data from the window is cleaned before a search', () => {
  const clean = sanitizeSpotifyTrack({ title: '  Run Away\u00a0With Me ', artist: ' Carly  Rae Jepsen ', duration: -4 });
  assert.equal(clean.title, 'Run Away With Me');
  assert.equal(clean.artist, 'Carly Rae Jepsen');
  assert.equal(clean.duration, 0);
  assert.equal(clean.playable, true);
  assert.throws(() => sanitizeSpotifyTrack({ artist: 'Nobody' }), /no title/i);
});
