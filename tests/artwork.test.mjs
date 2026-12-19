import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { coverFileName, coverExtension, httpUrl, needsArtwork, pickThumbnail, STORED_COVER_RE } = require(
  '../dist/electron/artwork.js',
);
const { normalizeSound } = require('../dist/electron/library-state.js');
const { parsePackedSound } = require('../dist/electron/sound-fields.js');

test('the cover file name is a stable short hash with the image extension', () => {
  const url = 'https://i.ytimg.com/vi/abc123/hqdefault.jpg';
  const first = coverFileName(url, 'image/jpeg');
  const again = coverFileName(url, 'image/jpeg; charset=binary');
  assert.equal(first, again, 'the same image URL gives the same name');
  assert.match(first, STORED_COVER_RE);
  assert.match(first, /^cover-[a-f0-9]{12}\.jpg$/);
  assert.notEqual(coverFileName('https://i.ytimg.com/vi/other/hqdefault.jpg', 'image/jpeg'), first);
  assert.equal(coverExtension('image/png'), '.png');
  assert.equal(coverExtension('image/webp'), '.webp');
  assert.equal(coverExtension('image/jpeg'), '.jpg');
  assert.equal(coverExtension(''), '.jpg');
});

test('the thumbnail picker prefers yt-dlp thumbnail and falls back to the widest entry', () => {
  assert.equal(
    pickThumbnail({ thumbnail: 'https://img.example/track.jpg', thumbnails: [{ url: 'https://img.example/s.jpg', width: 120 }] }),
    'https://img.example/track.jpg',
  );
  assert.equal(
    pickThumbnail({
      thumbnails: [
        { url: 'https://img.example/s.jpg', width: 120 },
        { url: 'https://img.example/l.jpg', width: 1280 },
        { url: 'https://img.example/m.jpg', width: 480 },
      ],
    }),
    'https://img.example/l.jpg',
  );
  assert.equal(pickThumbnail({ thumbnail: 'javascript:alert(1)', thumbnails: [{ url: 'file:///secret.jpg' }] }), '');
  assert.equal(pickThumbnail({}), '');
  assert.equal(pickThumbnail(null), '');
});

test('only a linked track without a cover still needs artwork', () => {
  assert.equal(needsArtwork({ sourceUrl: 'https://www.youtube.com/watch?v=abc' }), true);
  assert.equal(needsArtwork({ sourceUrl: 'https://www.youtube.com/watch?v=abc', cover: 'cover-0123456789ab.jpg' }), false);
  assert.equal(needsArtwork({ cover: 'not-a-cover.txt' }), false, 'no link means nothing to fetch');
  assert.equal(needsArtwork({ sourceUrl: 'not a link' }), false);
  assert.equal(needsArtwork({ sourceUrl: 'javascript:alert(1)' }), false);
  assert.equal(httpUrl('  https://example.com/x  '), 'https://example.com/x');
  assert.equal(httpUrl('file:///etc/passwd'), '');
});

test('a sound keeps its source link, and a bad link is dropped', () => {
  const sound = normalizeSound({ id: 'a', name: 'Track', sourceUrl: ' https://www.youtube.com/watch?v=abc ' });
  assert.equal(sound.sourceUrl, 'https://www.youtube.com/watch?v=abc');
  assert.equal('sourceUrl' in normalizeSound({ id: 'b', name: 'No link' }), false);
  assert.equal('sourceUrl' in normalizeSound({ id: 'c', name: 'Bad', sourceUrl: 'file:///secret' }), false);

  const packed = parsePackedSound({ file: 'track.mp3', sourceUrl: 'https://youtu.be/abc' });
  assert.equal(packed.sourceUrl, 'https://youtu.be/abc');
  assert.equal('sourceUrl' in parsePackedSound({ file: 'plain.mp3' }), false);
});
