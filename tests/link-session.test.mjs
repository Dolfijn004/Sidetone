// Link request tokens: closing or reopening the panel invalidates old async replies.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  beginLinkJob,
  cancelLinkJob,
  finishLinkJob,
  invalidateLinkView,
  linkJobCurrent,
  linkRequestCurrent,
  nextLinkRequest,
} from '../dist/renderer/link-session.js';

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

test('closing the panel keeps a running job busy', () => {
  const state = { request: 0, busy: false, activity: null };
  const request = beginLinkJob(state, 'download');
  assert.equal(state.busy, true);
  assert.equal(state.activity, 'download');
  assert.equal(linkRequestCurrent(state, request), true);

  // A close or reopen bumps the panel token, but must not make the job look idle.
  nextLinkRequest(state);
  assert.equal(linkRequestCurrent(state, request), false, 'the old panel updates are stale');
  assert.equal(state.busy, true, 'the main process is still downloading');
  assert.equal(state.activity, 'download');

  finishLinkJob(state);
  assert.equal(state.busy, false);
  assert.equal(state.activity, null);
});

test('cancelling a running job stops a batch until a new job begins', () => {
  const state = { request: 0, busy: false, activity: null, cancelled: false };
  const request = beginLinkJob(state, 'spotify-search');
  assert.equal(linkJobCurrent(state, request), true);

  assert.equal(cancelLinkJob(state), true);
  assert.equal(state.cancelled, true);
  assert.equal(linkJobCurrent(state, request), false, 'the batch loop sees the cancel');
  assert.equal(linkRequestCurrent(state, request), true, 'the panel token itself is still valid');
  assert.equal(cancelLinkJob(state), true, 'a second click is harmless');

  finishLinkJob(state);
  assert.equal(state.cancelled, false);
  assert.equal(cancelLinkJob(state), false, 'an idle job cannot be cancelled');
  const next = beginLinkJob(state, 'spotify-import');
  assert.equal(linkJobCurrent(state, next), true, 'a new job starts uncancelled');
});

test('editing the URL invalidates the panel view but keeps a running job busy', () => {
  const state = { request: 0, busy: false, activity: null };
  const request = beginLinkJob(state, 'download');
  invalidateLinkView(state);
  assert.equal(linkRequestCurrent(state, request), false, 'the old panel preview is stale');
  assert.equal(state.busy, true);
  assert.equal(state.activity, 'download');
});
