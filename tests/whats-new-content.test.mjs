// The 1.2.0 release notes start with a plain-language section about extensions
// and mention the extension QoL changes from this release.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseReleaseNotes } from '../dist/renderer/release-notes.js';

const notes = readFileSync(new URL('../release-notes/v1.2.0.md', import.meta.url), 'utf8');
const flat = notes.replace(/\s+/g, ' ');
const blocks = parseReleaseNotes(notes);

test('the 1.2.0 notes open with what extensions are, how to install one and what is new', () => {
  const headings = blocks.filter((block) => block.kind === 'heading');
  assert.equal(headings[0].text, 'Extensions');
  const texts = headings.map((heading) => heading.text);
  assert.ok(texts.includes('What is an extension?'));
  assert.ok(texts.includes('How do I install an extension?'));
  assert.ok(texts.includes('What is new in 1.2.0?'));
  assert.ok(
    blocks.findIndex((block) => block.kind === 'heading' && block.text === 'Extensions') <
      blocks.findIndex((block) => block.kind === 'heading' && block.text === 'Extensions page'),
    'the plain-language section comes before the detailed reference',
  );
  assert.match(notes, /Choose \*\*Extensions\*\* in the sidebar/);
  assert.match(notes, /clicks? \*\*Install\*\*/i);
});

test('the top extension section uses plain words for new users', () => {
  const top = notes.slice(0, notes.indexOf('## Extensions page'));
  assert.match(top, /checks that the file is complete/);
  assert.doesNotMatch(top, /public index|first-party|SHA-256/);
});

test('the 1.2.0 notes describe the on state, Update all, icons and rollback errors', () => {
  assert.match(flat, /extension that was on stays on after an update/i);
  assert.match(flat, /also when several extensions update with \*\*Update all\*\*/i);
  assert.match(flat, /\*\*Update all \(N\)\*\*/);
  assert.match(flat, /two or more installed extensions have an update/);
  assert.match(flat, /icon shows on its card and in Details before you install it, and comes back after \*\*Remove\*\*/i);
  assert.match(flat, /\*\*Rollback incomplete\*\* detail/);
  assert.doesNotMatch(flat, /extension stays off after an update/i);
  const listItems = blocks.filter((block) => block.kind === 'list').flatMap((block) => block.items);
  const versionItem = listItems.find((item) => item.includes('keep version'));
  assert.ok(versionItem, 'the version bullet exists');
  assert.match(versionItem, /keep version 1\. Older packs and profiles still open\. Extensions add/);
  assert.match(
    notes,
    /Source: https:\/\/github\.com\/Dolfijn004\/Sidetone\/tree\/v1\.2\.0\s*$/,
  );
});
