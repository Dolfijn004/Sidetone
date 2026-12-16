// Link request tokens: closing or reopening the panel invalidates old async replies.
import assert from 'node:assert/strict';
import test from 'node:test';
import { linkRequestCurrent, nextLinkRequest } from '../dist/renderer/link-session.js';

test('only the newest link request is current', () => {
  const state = { request: 0 };
  const first = nextLinkRequest(state);
  assert.equal(first, 1);
  assert.equal(linkRequestCurrent(state, first), true);

  const second = nextLinkRequest(state);
  assert.equal(second, 2);
  assert.equal(linkRequestCurrent(state, first), false, 'a late reply from the first request is stale');
  assert.equal(linkRequestCurrent(state, second), true);

  // Closing the panel advances the token so an in-flight answer cannot touch the UI.
  nextLinkRequest(state);
  assert.equal(linkRequestCurrent(state, second), false);
});
