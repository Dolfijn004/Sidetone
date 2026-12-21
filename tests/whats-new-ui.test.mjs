// What's new window: the Settings button, per-version reading, the automatic
// window after an update and the small release-notes Markdown reader.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test, { beforeEach } from 'node:test';
import { installAppDom } from './fixtures/app-dom.mjs';

const notes120 = `Sidetone 1.2.0

This release adds **extensions**.

## Extensions

### What is an extension?

- **Install** — pick an extension in the sidebar.
  It downloads, checks the hash and unpacks safely.

1. Open the page.
2. Click Install.

Source: https://github.com/Dolfijn004/Sidetone/tree/v1.2.0
`;

const notes110 = `Sidetone 1.1.0

## Tags and filters

- **Sound filter** — shows favorites and tags in the search bar.
`;

const clone = (value) => JSON.parse(JSON.stringify(value));
const backend = {
  calls: 0,
  throws: false,
  info: {
    currentVersion: '1.2.0',
    releases: [
      { version: '1.2.0', notes: notes120 },
      { version: '1.1.0', notes: notes110 },
    ],
    showAfterUpdate: false,
  },
};

const dom = installAppDom({
  api: {
    getWhatsNew: async () => {
      backend.calls += 1;
      if (backend.throws) throw new Error('release notes missing');
      return clone(backend.info);
    },
  },
});

const renderer = await import('../dist/renderer/renderer.js');
const core = await import('../dist/renderer/renderer-core.js');
const whatsNew = await import('../dist/renderer/renderer-whats-new.js');
const { parseReleaseInline, parseReleaseNotes } = await import('../dist/renderer/release-notes.js');

let stopAllCalls = 0;
core.engine.stopAll = async () => {
  stopAllCalls += 1;
};
renderer.bindEvents();

function dialog() {
  return dom.get('whatsNewDialog');
}

function resetUi() {
  whatsNew.whatsNewState.loaded = false;
  whatsNew.whatsNewState.info = null;
  whatsNew.whatsNewState.loading = null;
  whatsNew.whatsNewState.openedForUpdate = false;
  dialog().open = false;
  for (const id of ['whatsNewVersion', 'whatsNewBody']) {
    dom.get(id).replaceChildren();
  }
  dom.get('whatsNewVersion').value = '';
  dom.get('whatsNewVersion').disabled = false;
  for (const id of ['whatsNewKicker', 'whatsNewSubtitle', 'whatsNewHint']) {
    dom.get(id).textContent = '';
  }
  dom.get('toasts').replaceChildren();
}

beforeEach(() => {
  stopAllCalls = 0;
  backend.calls = 0;
  backend.throws = false;
  backend.info = {
    currentVersion: '1.2.0',
    releases: [
      { version: '1.2.0', notes: notes120 },
      { version: '1.1.0', notes: notes110 },
    ],
    showAfterUpdate: false,
  };
  resetUi();
});

async function waitFor(check, label = 'condition') {
  for (let index = 0; index < 200; index += 1) {
    if (await check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

test('Settings has a What\'s new button and the release-notes dialog', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="btnWhatsNew"[^>]*title="Read what changed in each version"/);
  assert.match(html, /📖 What's new<\/button>/);
  assert.match(html, /id="whatsNewDialog"/);
  assert.match(html, /id="whatsNewTitle"[^>]*>What's new<\/h2>/);
  assert.match(html, /id="whatsNewVersion"/);
  assert.match(html, /id="whatsNewBody"/);
  assert.match(html, /id="btnWhatsNewClose"/);
  assert.match(html, /id="btnWhatsNewDone"/);
  assert.match(html, /class="whatsNewDialog"/);
});

test('the release-notes reader keeps headings, bullets, bold and inline code', () => {
  const blocks = parseReleaseNotes(notes120);
  assert.deepEqual(blocks[0], { kind: 'paragraph', text: 'This release adds **extensions**.' });
  assert.deepEqual(blocks[1], { kind: 'heading', level: 2, text: 'Extensions' });
  assert.deepEqual(blocks[2], { kind: 'heading', level: 3, text: 'What is an extension?' });
  assert.deepEqual(blocks[3], {
    kind: 'list',
    ordered: false,
    items: ['**Install** — pick an extension in the sidebar. It downloads, checks the hash and unpacks safely.'],
  });
  assert.deepEqual(blocks[4], {
    kind: 'list',
    ordered: true,
    items: ['Open the page.', 'Click Install.'],
  });
  assert.deepEqual(parseReleaseInline('Use **bold** and `code` here.'), [
    { kind: 'text', text: 'Use ' },
    { kind: 'bold', text: 'bold' },
    { kind: 'text', text: ' and ' },
    { kind: 'code', text: 'code' },
    { kind: 'text', text: ' here.' },
  ]);
  assert.equal(
    blocks.some((block) => block.kind === 'heading' && block.text.startsWith('Sidetone')),
    false,
    'the file title is hidden because the version picker already names it',
  );
});

test('all bundled release notes parse without raw titles or split numbered continuations', () => {
  const dir = new URL('../release-notes', import.meta.url);
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort();
  assert.ok(files.length > 0);
  const blocksFor = (file) =>
    parseReleaseNotes(readFileSync(new URL(`../release-notes/${file}`, import.meta.url), 'utf8'));
  const textOf = (block) => (block.kind === 'list' ? block.items.join(' ') : block.text);

  for (const file of files) {
    const blocks = blocksFor(file);
    assert.ok(blocks.length > 0, `${file} has content`);
    assert.ok(blocks.some((block) => block.kind === 'heading'), `${file} has a section heading`);
    for (const block of blocks) {
      if (block.kind === 'paragraph') {
        assert.equal(block.text.startsWith('# '), false, `${file} shows its title raw: ${block.text}`);
      }
      if (block.kind === 'list') {
        for (const item of block.items) {
          assert.equal(/^\d+\.\s/.test(item), false, `${file} splits a numbered continuation: ${item}`);
        }
      }
      assert.equal(textOf(block).startsWith('# Soundboard'), false, `${file} leaks the old title`);
    }
  }

  const old = blocksFor('v1.0.1.md');
  assert.equal(old[0].kind, 'paragraph');
  assert.match(old[0].text, /^The first release/);
  for (const file of ['v1.0.1.md', 'v1.0.2.md', 'v1.0.3.md']) {
    assert.equal(
      blocksFor(file).some((block) => textOf(block).includes('# Soundboard')),
      false,
      `${file} hides its H1 title`,
    );
  }

  const deckItem = blocksFor('v1.0.14.md')
    .filter((block) => block.kind === 'list')
    .flatMap((block) => block.items)
    .find((item) => item.includes('Every key offers the whole library'));
  assert.ok(deckItem, 'the wrapped deck bullet exists');
  assert.match(deckItem, /keys 7 to 15\. A free key now lists every sound/);

  const versionItem = blocksFor('v1.1.0.md')
    .filter((block) => block.kind === 'list')
    .flatMap((block) => block.items)
    .find((item) => item.includes('keep version'));
  assert.ok(versionItem, 'the version bullet exists');
  assert.match(versionItem, /keep version 1\. Older packs and profiles still open/);
});

test('the button opens the notes for the current version and every older version', async () => {
  dom.get('btnWhatsNew').click();
  await waitFor(() => dialog().open, 'the What\'s new dialog');
  assert.equal(backend.calls, 1);
  assert.equal(dom.get('whatsNewTitle').textContent, "What's new");
  assert.equal(dom.get('whatsNewKicker').textContent, 'Release notes');
  assert.equal(dom.get('whatsNewSubtitle').textContent, 'Read what changed in each Sidetone version.');

  const select = dom.get('whatsNewVersion');
  const options = select.querySelectorAll('option');
  assert.deepEqual(
    options.map((option) => option.value),
    ['1.2.0', '1.1.0'],
  );
  assert.deepEqual(
    options.map((option) => option.textContent),
    ['v1.2.0 (current)', 'v1.1.0'],
  );
  assert.equal(select.value, '1.2.0');

  const body = dom.get('whatsNewBody');
  assert.equal(body.querySelector('h2').textContent, 'Extensions');
  assert.equal(body.querySelector('h3').textContent, 'What is an extension?');
  assert.ok(body.querySelector('ul li'));
  assert.ok(body.querySelector('ol li'));
  assert.ok(body.querySelector('strong'), 'bold text is rendered as strong');
  assert.equal(body.querySelector('strong').textContent, 'extensions');
  assert.equal(body.textContent.includes('**'), false, 'raw Markdown bold is stripped');

  select.value = '1.1.0';
  select.dispatch('change');
  assert.equal(body.querySelector('h2').textContent, 'Tags and filters');
  assert.match(body.textContent, /Sound filter/);

  dom.get('btnWhatsNewDone').click();
  assert.equal(dialog().open, false);

  dom.get('btnWhatsNew').click();
  await waitFor(() => dialog().open, 'the dialog reopened');
  assert.equal(backend.calls, 1, 'the notes stay cached while the app is open');
  assert.equal(dom.get('whatsNewVersion').value, '1.2.0', 'reopening selects the current version');
  dom.get('btnWhatsNewClose').click();
  assert.equal(dialog().open, false);
});

test('an update opens the short notes window once, with the update heading', async () => {
  backend.info.showAfterUpdate = true;
  await whatsNew.startWhatsNew();
  assert.equal(dialog().open, true);
  assert.equal(backend.calls, 1);
  assert.equal(dom.get('whatsNewKicker').textContent, 'Updated to v1.2.0');
  assert.equal(dom.get('whatsNewSubtitle').textContent, 'Here is what changed in this update.');
  assert.equal(dom.get('whatsNewVersion').value, '1.2.0');
  assert.equal(dom.get('whatsNewBody').querySelector('h2').textContent, 'Extensions');

  dialog().dispatch('click');
  assert.equal(dialog().open, false, 'clicking the backdrop closes the window');

  await whatsNew.startWhatsNew();
  assert.equal(dialog().open, false, 'the automatic window does not open a second time');
  assert.equal(backend.calls, 1);
});

test('Escape closes the What\'s new window without stopping sounds', async () => {
  for (const id of ['ttsPanel', 'linkPanel', 'packPanel', 'profilePanel', 'backupPanel', 'recordPanel']) {
    dom.get(id).hidden = true;
  }
  backend.info.showAfterUpdate = true;
  await whatsNew.startWhatsNew();
  assert.equal(dialog().open, true);
  dom.window.dispatch('keydown', { key: 'Escape' });
  assert.equal(dialog().open, false, 'Escape closes the dialog');
  assert.equal(stopAllCalls, 0, 'Escape in the dialog does not stop sounds');
});

test('without showAfterUpdate the automatic window stays closed', async () => {
  await whatsNew.startWhatsNew();
  assert.equal(dialog().open, false);
  assert.equal(backend.calls, 1);

  dom.get('btnWhatsNew').click();
  await waitFor(() => dialog().open, 'the manual dialog');
  assert.equal(dom.get('whatsNewKicker').textContent, 'Release notes');
});

test('a build without release notes shows a clear empty state', async () => {
  backend.info = { currentVersion: '1.2.0', releases: [], showAfterUpdate: false };
  dom.get('btnWhatsNew').click();
  await waitFor(() => dialog().open, 'the empty dialog');
  const select = dom.get('whatsNewVersion');
  assert.equal(select.disabled, true);
  assert.equal(select.querySelectorAll('option').length, 0);
  assert.match(dom.get('whatsNewBody').textContent, /Release notes are not available in this build/);
  assert.equal(dom.get('whatsNewHint').textContent, '');
});

test('a load error shows a toast and leaves the dialog closed', async () => {
  backend.throws = true;
  dom.get('btnWhatsNew').click();
  await waitFor(() => dom.get('toasts').children.length > 0, 'the error toast');
  assert.equal(dialog().open, false);
  assert.match(dom.get('toasts').textContent, /Could not load release notes: release notes missing/);
});
