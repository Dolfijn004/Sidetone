// A sound with cover art shows the cover on its deck key; a sound without art
// keeps the emoji and colour drawing, so effects still look like effects.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AJAZZ, SOUNDS, openDeck } from './fixtures/deck-dom.mjs';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('a sound with cover art draws the cover on its deck key and keeps its name', async () => {
  const art = { width: 64, height: 64 };
  let asked = [];
  const sounds = [{ ...SOUNDS[0], cover: 'cover-0123456789ab.jpg' }, SOUNDS[1], SOUNDS[2]];
  const { dom, calls, panel } = await openDeck({
    board: AJAZZ,
    sounds,
    context: {
      coverArt: async (file) => {
        asked.push(file);
        return art;
      },
    },
  });
  await settle();
  // The first paint ran before the cover finished loading; paint again with the art in hand.
  dom.drawCalls.length = 0;
  panel.render();

  assert.deepEqual(asked, ['cover-0123456789ab.jpg'], 'the cover is read once for its key');
  assert.ok(dom.drawCalls.includes('DRAWIMAGE'), 'the cover image is painted on the key');
  assert.ok(dom.drawCalls.includes('Air horn'), 'the name stays readable on the cover key');
  assert.equal(dom.drawCalls.includes('📣'), false, 'the emoji is replaced by the cover');
  assert.equal(dom.drawCalls.includes('😐'), true, 'the sound without art still draws its icon');
  assert.ok(calls.setDeckImages.length >= 1, 'the key pictures go out to the deck');
  assert.equal(calls.setDeckImages.at(-1)[0][0].slot, 0);
  assert.match(calls.setDeckImages.at(-1)[0][0].data, /^data:image\//, 'the deck gets a picture, not a path');
});

test('a cover that cannot be read falls back to the emoji icon', async () => {
  const sounds = [{ ...SOUNDS[0], cover: 'cover-missing001.jpg' }];
  const { dom } = await openDeck({
    board: AJAZZ,
    sounds,
    context: { coverArt: async () => null },
  });
  await settle();

  assert.equal(dom.drawCalls.includes('DRAWIMAGE'), false, 'no image is painted');
  assert.ok(dom.drawCalls.includes('📣'), 'the sound keeps its own icon');
  assert.ok(dom.drawCalls.includes('Air horn'));
});

test('clearing the cover cache reads a cover again after a restore', async () => {
  let art = null;
  let asked = 0;
  const sounds = [{ ...SOUNDS[0], cover: 'cover-0123456789ab.jpg' }];
  const { dom, panel } = await openDeck({
    board: AJAZZ,
    sounds,
    context: {
      coverArt: async () => {
        asked += 1;
        return art;
      },
    },
  });
  await settle();
  assert.equal(asked, 1);
  assert.equal(dom.drawCalls.includes('DRAWIMAGE'), false, 'a failed cover keeps the icon');

  art = { width: 64, height: 64 };
  panel.invalidateCovers();
  panel.render();
  await settle();
  assert.equal(asked, 2, 'the cleared cache asks for the cover again');
  dom.drawCalls.length = 0;
  panel.render();
  assert.ok(dom.drawCalls.includes('DRAWIMAGE'), 'the restored cover shows on the key');
  assert.equal(dom.drawCalls.includes('📣'), false, 'the emoji is replaced by the restored cover');
});
