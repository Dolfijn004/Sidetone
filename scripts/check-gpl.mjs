#!/usr/bin/env node
// Release guard for the GNU GPL, version 3.
//
// License checks always run. --strict also requires a clean tree, the version
// tag on HEAD, that tag on origin, and release notes with the source link.
// RELEASE_CHECK_DRY_RUN=1 drops the two tag checks, for a build that is tested
// but not published. The clean tree and the notes checks still apply.
// Run with: npm run license:check   (license only)
//           npm run release:check  (strict, used by npm run dist)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_URL = 'https://github.com/Dolfijn004/Sidetone';
const SOURCE_SLUG = 'Dolfijn004/Sidetone';
const LICENSE_ID = 'GPL-3.0-only';
const strict = process.argv.includes('--strict');
const dryRun = process.env.RELEASE_CHECK_DRY_RUN === '1';
const GPL_URL = 'https://www.gnu.org/licenses/gpl-3.0.txt';

const rows = [];
const problems = [];

function check(ok, label, hint) {
  rows.push({ ok, label, hint });
  if (!ok) problems.push(label);
}

const read = (file) => readFileSync(join(root, file), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const tryGit = (...args) => {
  try {
    // stderr is dropped: a missing tag is a normal result here, not an error.
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
};

let pkg = null;
try {
  pkg = JSON.parse(read('package.json'));
} catch {
  console.error('package.json is missing or is not valid JSON.');
  process.exit(1);
}

const tag = `v${pkg.version}`;
const notesPath = `release-notes/${tag}.md`;

const mode = strict ? (dryRun ? ' (strict, dry run: the tag is not checked)' : ' (strict)') : ' (license only)';
console.log(`GPLv3 release check for ${tag}${mode}`);

// 1. The license terms.
check(
  pkg.license === LICENSE_ID,
  `package.json license is ${LICENSE_ID}`,
  `Set "license": "${LICENSE_ID}" in package.json.`,
);

const license = existsSync(join(root, 'LICENSE')) ? read('LICENSE') : '';
const licenseLines = license.split('\n').length;
check(
  license.includes('GNU GENERAL PUBLIC LICENSE') &&
    license.includes('Version 3, 29 June 2007') &&
    license.includes('END OF TERMS AND CONDITIONS') &&
    licenseLines > 600,
  `LICENSE holds the full GPLv3 text (${licenseLines} lines)`,
  `Download it again: curl -fsSL ${GPL_URL} -o LICENSE`,
);

// Line breaks move with the text, so compare one flat string.
const readme = read('README.md').replace(/\s+/g, ' ');
check(
  readme.includes(LICENSE_ID) && readme.includes('GNU General Public License'),
  'README states the license',
  'Add a License part to README.md that names GPL-3.0-only.',
);
check(
  readme.includes(SOURCE_URL),
  'README links the source',
  `Add ${SOURCE_URL} to README.md.`,
);
check(
  readme.toLowerCase().includes('no warranty'),
  'README says there is no warranty',
  'Add one line: the program comes with no warranty.',
);

// The update feed must be the repository that holds the source and the notes.
const publish = pkg.build?.publish ?? {};
check(
  publish.provider === 'github' && `${publish.owner}/${publish.repo}` === SOURCE_SLUG,
  `the update feed is ${SOURCE_SLUG}`,
  `Set build.publish owner and repo to ${SOURCE_SLUG} in package.json.`,
);

// 2. The published source, only when a real build is about to run.
if (strict) {
  const notes = existsSync(join(root, notesPath)) ? read(notesPath) : '';
  check(
    notes.includes(SOURCE_URL),
    `${notesPath} links the source`,
    `Add "Source: ${SOURCE_URL}/tree/${tag}" to ${notesPath}.`,
  );

  check(
    tryGit('status', '--porcelain') === '',
    'working tree is clean',
    'Commit all changes first, so the tag and the installer come from the same code.',
  );

  if (dryRun) {
    rows.push({ ok: true, label: `dry run: ${tag} is not required on HEAD or on origin` });
  } else {
    const head = tryGit('rev-parse', 'HEAD');
    const tagCommit = tryGit('rev-list', '-n', '1', tag);
    check(
      tagCommit !== '' && tagCommit === head,
      `${tag} is on HEAD`,
      `Run: git tag ${tag}   (then push it)`,
    );

    check(
      tryGit('ls-remote', '--tags', 'origin', `refs/tags/${tag}`) !== '',
      `${tag} is on origin`,
      `Run: git push origin ${tag}`,
    );
  }

  check(
    tryGit('remote', 'get-url', 'origin').includes(SOURCE_SLUG),
    `origin is ${SOURCE_SLUG}`,
    `Run: git remote set-url origin ${SOURCE_URL}.git`,
  );
}

// 3. Report.
for (const row of rows) {
  console.log(`  ${row.ok ? 'ok  ' : 'FAIL'}  ${row.label}`);
  if (!row.ok) console.log(`        ${row.hint}`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}. Do not publish this build.`);
  process.exit(1);
}

console.log('\nAll checks pass.');
if (!strict) {
  console.log('This allows a local build only. To build a release, run: npm run dist:release');
}
