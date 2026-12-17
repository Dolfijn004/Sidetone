// Only a pad whose cover actually loads gets the cover style and backdrop.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeElement } from './fixtures/deck-dom.mjs';

const plain = () => {
  const element = makeElement('div');
  element.querySelectorAll = () => [];
  element.querySelector = () => null;
  return element;
};

let reads = 0;

globalThis.document = {
  body: plain(),
  getElementById: plain,
  querySelector: plain,
  createElement: makeElement,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.window = {
  api: {
    platform: 'win32',
    // The page calls boot() on load. A pending promise keeps the rest of boot
    // out of this test, which only builds single pads.
    getLibrary: () => new Promise(() => {}),
    readCover: async (file) => {
      reads += 1;
      return file === 'broken.png' ? '' : `data:image/png;base64,${file}`;
    },
  },
  addEventListener() {},
  removeEventListener() {},
  setTimeout: () => 0,
  clearTimeout() {},
  setInterval: () => 0,
  clearInterval() {},
  innerWidth: 1200,
  innerHeight: 800,
};

await import('../dist/renderer/renderer.js');
const { padFor } = await import('../dist/renderer/renderer-library.js');
const core = await import('../dist/renderer/renderer-core.js');

test('only a loaded cover adds the cover style and backdrop, with one read for both layers', async () => {
  core.clearLibraryCaches();
  reads = 0;

  const coverPad = padFor({
    id: 'cover-1',
    name: 'Cover track',
    emoji: '🔊',
    color: '#7c5cff',
    artist: 'Artist',
    cover: 'cover.png',
    duration: 2,
  });
  const plainPad = padFor({ id: 'plain-1', name: 'Plain horn', emoji: '📣', color: '#7c5cff', duration: 1 });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(coverPad.classList.contains('hasCover'), true, 'a loaded cover gets the cover style');
  assert.equal(plainPad.classList.contains('hasCover'), false, 'a sound without a cover keeps the plain style');
  const backdrop = coverPad.children.find((child) => child.classList?.contains('padBackdrop'));
  assert.ok(backdrop, 'the cover card has a backdrop layer');
  assert.equal(backdrop.children[0].src, 'data:image/png;base64,cover.png');
  const hit = coverPad.children.find((child) => child.classList?.contains('hit'));
  const art = hit.children.find((child) => child.classList?.contains('padArt'));
  assert.equal(art.src, 'data:image/png;base64,cover.png');
  assert.equal(
    plainPad.children.some((child) => child.classList?.contains('padBackdrop')),
    false,
    'a sound without a cover has no backdrop layer',
  );
  assert.equal(reads, 1, 'the cover is read once and reused for both layers');
});

test('a cover that cannot be read keeps the plain card style', async () => {
  const brokenPad = padFor({
    id: 'broken-1',
    name: 'Broken cover',
    emoji: '🔊',
    color: '#7c5cff',
    cover: 'broken.png',
    duration: 2,
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(brokenPad.classList.contains('hasCover'), false, 'no cover style without an image');
  assert.equal(
    brokenPad.children.some((child) => child.classList?.contains('padBackdrop')),
    false,
    'no backdrop without an image',
  );
  const hit = brokenPad.children.find((child) => child.classList?.contains('hit'));
  const art = hit.children.find((child) => child.classList?.contains('padArt'));
  assert.equal(art.src, undefined, 'the small cover stays empty');
});
