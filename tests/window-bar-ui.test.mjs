import assert from 'node:assert/strict';
import test from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const calls = [];
let maximized = false;
let maximizedListener = null;

const dom = installAppDom({
  api: {
    windowMinimize: async () => {
      calls.push('minimize');
    },
    windowToggleMaximize: async () => {
      calls.push('maximize');
      maximized = !maximized;
      return maximized;
    },
    windowClose: async () => {
      calls.push('close');
    },
    isWindowMaximized: async () => maximized,
    onWindowMaximized: (cb) => {
      maximizedListener = cb;
    },
  },
});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
renderer.bindEvents();

async function until(check, message) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${message}`);
}

test('window buttons call the window API and show the maximized state', async () => {
  const minBtn = dom.get('btnWinMin');
  const maxBtn = dom.get('btnWinMax');
  const closeBtn = dom.get('btnWinClose');
  maxBtn.setAttribute('aria-label', 'Maximize');
  maxBtn.title = 'Maximize';

  minBtn.click();
  closeBtn.click();
  assert.deepEqual(calls, ['minimize', 'close']);

  calls.length = 0;
  maxBtn.click();
  await until(() => maxBtn.classList.contains('maximized'), 'maximize click state');
  assert.equal(maxBtn.getAttribute('aria-label'), 'Restore');
  assert.equal(maxBtn.title, 'Restore');
  assert.deepEqual(calls, ['maximize']);

  maxBtn.click();
  await until(() => !maxBtn.classList.contains('maximized'), 'restore click state');
  assert.equal(maxBtn.getAttribute('aria-label'), 'Maximize');
  assert.equal(maxBtn.title, 'Maximize');

  maximizedListener?.(true);
  assert.equal(maxBtn.classList.contains('maximized'), true);
  assert.equal(maxBtn.title, 'Restore');
});

test('double-click on an empty part of the window bar toggles maximize, but controls never do', () => {
  const bar = dom.get('windowBar');
  const maxBtn = dom.get('btnWinMax');
  const search = dom.get('search');
  calls.length = 0;

  search.dispatch('dblclick', { target: search });
  assert.equal(calls.includes('maximize'), false, 'a double-click in a control does not toggle maximize');

  maxBtn.setAttribute('aria-label', 'Maximize');
  bar.dispatch('dblclick', { target: bar });
  return until(() => calls.includes('maximize'), 'window bar double-click maximize');
});

test('setView moves the active page header into the top bar slot', () => {
  const head = dom.document.createElement('header');
  head.className = 'pageHead';
  const title = dom.document.createElement('h2');
  title.textContent = 'Sounds';
  head.append(title);
  core.soundsViewEl.append(head);

  core.setView('sounds');
  assert.equal(core.topBarPageEl.children.length, 1);
  assert.equal(core.topBarPageEl.children[0], head);
  assert.equal(head.parentNode, core.topBarPageEl);
  assert.equal(head.textContent, 'Sounds');

  core.setView('routing');
  assert.equal(core.topBarPageEl.children.length, 0, 'a view without a header clears the top bar slot');
});

test('a new extension panel header enters the top bar when the panel view opens', () => {
  const previousHook = core.viewHooks.extensionPanel;
  let createdHead = null;
  core.viewHooks.extensionPanel = (panelId) => {
    if (panelId !== 'demo') return;
    const root = dom.document.createElement('section');
    root.className = 'view extensionPanelView';
    root.setAttribute('data-extension-panel-view', 'demo');
    createdHead = dom.document.createElement('header');
    createdHead.className = 'pageHead';
    root.append(createdHead);
    dom.body.append(root);
  };
  try {
    const view = `extension:demo`;
    core.setView(view);
    assert.ok(createdHead, 'the panel view hook created the header');
    assert.equal(core.topBarPageEl.children[0], createdHead, 'the new panel header is moved into the top bar');
    assert.equal(createdHead.parentNode, core.topBarPageEl);
  } finally {
    core.viewHooks.extensionPanel = previousHook;
  }
});

test('the Themes header leaves the top bar while the theme editor is open', () => {
  const head = dom.document.createElement('header');
  head.className = 'pageHead themePageHead';
  core.themesViewEl.append(head);
  const main = dom.get('themePageMain');
  main.hidden = false;
  core.setView('themes');
  assert.equal(core.topBarPageEl.children[0], head);

  main.hidden = true;
  core.refreshWindowBarHeader();
  assert.equal(core.topBarPageEl.children.length, 0, 'the Themes header is hidden in the editor');

  main.hidden = false;
  core.refreshWindowBarHeader();
  assert.equal(core.topBarPageEl.children[0], head, 'the Themes header returns after the editor closes');
});
