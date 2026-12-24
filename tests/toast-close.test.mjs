// Toast close button: accessible, keyboard reachable, slides out like the
// automatic timer, keeps actions, cleans its timer and leaves other toasts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

installAppDom();
const core = await import('../dist/renderer/renderer-core.js');

function cleanToasts() {
  for (const node of [...core.toastsEl.children]) node.remove();
}

function capturesTimers() {
  const scheduled = [];
  let nextId = 100;
  const originalSet = window.setTimeout;
  const originalClear = window.clearTimeout;
  window.setTimeout = (fn, ms) => {
    const id = ++nextId;
    scheduled.push({ id, fn, ms, cleared: false });
    return id;
  };
  window.clearTimeout = (id) => {
    const entry = scheduled.find((item) => item.id === id);
    if (entry) entry.cleared = true;
  };
  return {
    scheduled,
    restore() {
      window.setTimeout = originalSet;
      window.clearTimeout = originalClear;
    },
  };
}

test('every toast has an English close button that is a keyboard-reachable button', () => {
  cleanToasts();
  core.toast('Saved');
  const node = core.toastsEl.children[0];
  const close = node.querySelector('.toastClose');
  assert.ok(close, 'the toast has a close button');
  assert.equal(close.tagName, 'BUTTON');
  assert.equal(close.getAttribute('type'), 'button');
  assert.equal(close.getAttribute('aria-label'), 'Close notification');
  assert.equal(close.getAttribute('title'), 'Close notification');
  assert.equal(close.getAttribute('tabindex'), null, 'the button stays in the tab order');
  assert.equal(close.textContent, '', 'the visible cross comes from CSS, not extra text');
  assert.equal(node.textContent, 'Saved', 'the close button adds no text to the toast message');
  assert.equal(core.toastLiveEl.textContent, 'Saved', 'the live region announces only the message');
  close.focus();
  assert.equal(document.activeElement, close, 'the close button can take keyboard focus');
  cleanToasts();
});

test('the buttons sit outside the polite live region', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const toastLive = /<div id="toastLive"[^>]*>/.exec(html)?.[0] ?? '';
  const toasts = /<div id="toasts"[^>]*>/.exec(html)?.[0] ?? '';
  assert.match(toastLive, /role="status"/);
  assert.match(toastLive, /aria-live="polite"/);
  assert.match(toastLive, /aria-atomic="true"/);
  assert.doesNotMatch(toasts, /role=|aria-live=/);
});

test('a toast with an action keeps the action and puts the close button next to it', () => {
  cleanToasts();
  const timers = capturesTimers();
  try {
    let undone = 0;
    core.toast('Deleted “Horn”', false, { label: 'Undo', run: () => { undone += 1; } });
    const node = core.toastsEl.children[0];
    const action = node.querySelector('.toastAction');
    const close = node.querySelector('.toastClose');
    assert.ok(action, 'the action stays');
    assert.ok(close, 'the close button is next to it');
    assert.deepEqual(node.children.map((child) => child.className), ['toastText', 'toastAction', 'toastClose']);
    close.click();
    assert.equal(undone, 0, 'closing the toast does not run the action');
    assert.equal(node.classList.contains('leaving'), true);
    const fallback = timers.scheduled.at(-1);
    action.click();
    assert.equal(undone, 1);
    assert.equal(node.parentNode, null);
    assert.equal(fallback.cleared, true, 'acting while the toast leaves clears its fallback timer');
  } finally {
    timers.restore();
    cleanToasts();
  }
});

test('the automatic timer and the close button use the same outgoing movement', () => {
  cleanToasts();
  const timers = capturesTimers();
  try {
    core.toast('Auto');
    const auto = core.toastsEl.children[0];
    const autoTimer = timers.scheduled.at(-1);
    assert.equal(autoTimer.ms, 3200);
    autoTimer.fn();
    assert.equal(auto.classList.contains('leaving'), true, 'the automatic removal starts the leave animation');
    auto.dispatch('animationend');
    assert.equal(core.toastsEl.children.length, 0, 'the toast is removed after its animation');

    core.toast('Manual');
    const manual = core.toastsEl.children[0];
    const manualTimer = timers.scheduled.find((entry) => entry.ms === 3200 && entry !== autoTimer);
    manual.querySelector('.toastClose').click();
    assert.equal(manual.classList.contains('leaving'), true);
    assert.equal(manualTimer.cleared, true, 'closing by hand clears the automatic timer');
    const fallback = timers.scheduled.at(-1);
    manual.dispatch('animationend');
    assert.equal(core.toastsEl.children.length, 0);
    assert.equal(fallback.cleared, true, 'the fallback timer is cleared when the animation ends');
  } finally {
    timers.restore();
    cleanToasts();
  }
});

test('reduced motion closes at once and still clears the automatic timer', () => {
  cleanToasts();
  const timers = capturesTimers();
  window.matchMedia = () => ({ matches: true });
  try {
    core.toast('Reduced');
    const node = core.toastsEl.children[0];
    const autoTimer = timers.scheduled.at(-1);
    node.querySelector('.toastClose').click();
    assert.equal(node.parentNode, null, 'no animation wait when motion is reduced');
    assert.equal(autoTimer.cleared, true);
    assert.equal(timers.scheduled.length, 1, 'no fallback timer is made');
  } finally {
    delete window.matchMedia;
    timers.restore();
    cleanToasts();
  }
});

test('closing one toast leaves the others and their timers alone', () => {
  cleanToasts();
  const timers = capturesTimers();
  try {
    core.toast('First');
    core.toast('Second', false, { label: 'Open', run() {} });
    core.toast('Third', true);
    const nodes = [...core.toastsEl.children];
    const autoTimers = timers.scheduled.slice(-3);
    assert.deepEqual(autoTimers.map((entry) => entry.ms), [3200, 9000, 6000]);
    nodes[1].querySelector('.toastClose').click();
    assert.equal(timers.scheduled.find((entry) => entry === autoTimers[1]).cleared, true);
    assert.equal(autoTimers[0].cleared, false, 'the first toast keeps its timer');
    assert.equal(autoTimers[2].cleared, false, 'the third toast keeps its timer');
    assert.equal(nodes[1].classList.contains('leaving'), true);
    nodes[1].dispatch('animationend');
    assert.deepEqual([...core.toastsEl.children].map((node) => node.querySelector('.toastText').textContent), ['First', 'Third']);
    assert.equal(nodes[1].parentNode, null);
    assert.ok(nodes[0].querySelector('.toastClose'), 'the other toasts keep their own close buttons');
    assert.ok(nodes[2].querySelector('.toastClose'));
  } finally {
    timers.restore();
    cleanToasts();
  }
});
