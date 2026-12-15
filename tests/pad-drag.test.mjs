// A pad that is dragged must carry the class the stylesheet dims, and lose it
// when the drag ends. The page module needs a small fake DOM to load in node.
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeElement } from './fixtures/deck-dom.mjs';

const plain = () => {
  const element = makeElement('div');
  element.querySelectorAll = () => [];
  element.querySelector = () => null;
  return element;
};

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
    // out of this test, which only drives one pad.
    getLibrary: () => new Promise(() => {}),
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

// Load the app entry first, as the window does, so the modules settle in the
// same order and boot() waits on the pending library call.
await import('../dist/renderer/renderer.js');
const { bindPadDrag } = await import('../dist/renderer/renderer-library.js');

test('a dragged pad gets the dragging class and loses it when the drag ends', () => {
  const pad = makeElement('div');
  bindPadDrag(pad, { id: 's1' });

  pad.dispatch('dragstart', {
    dataTransfer: {
      effectAllowed: '',
      setData() {},
    },
  });
  assert.equal(pad.classList.contains('dragging'), true, 'the pad is marked while it is dragged');
  assert.equal(pad.classList.contains('libraryState.dragging'), false, 'no stray class name is added');

  pad.dispatch('dragend');
  assert.equal(pad.classList.contains('dragging'), false, 'the mark is removed when the drag ends');
});
