#!/usr/bin/env node
// Release guard for the GNU GPL, version 3.
//
// License and version checks always run. --strict also requires a clean tree
// and release notes with the exact source line. When the version tag already
// exists, --strict also requires it on HEAD and on origin. With --main-push, a
// push to main that uses an already tagged version is not a release, so the
// strict checks are skipped. A new version runs them before prepare makes the
// tag, so a missing tag is not a failure.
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
const mainPush = process.argv.includes('--main-push');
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

const version = typeof pkg.version === 'string' ? pkg.version : '';
const tag = `v${version}`;
const notesPath = `release-notes/${tag}.md`;

let mode = ' (license only)';
if (strict) {
  if (dryRun) mode = ' (strict, dry run: the tag is not checked)';
  else if (mainPush) mode = ' (strict, push to main)';
  else mode = ' (strict)';
}
console.log(`GPLv3 release check for ${tag}${mode}`);

// 1. The license terms, and one version everywhere.
check(
  /^\d+\.\d+\.\d+$/.test(version),
  `package.json version is X.Y.Z with no v prefix (${version || 'missing'})`,
  'Set "version" in package.json to X.Y.Z, for example 1.4.0.',
);

let lock = null;
try {
  lock = JSON.parse(read('package-lock.json'));
} catch {
  lock = null;
}
check(
  lock !== null && lock.version === version && lock.packages?.['']?.version === version,
  `package-lock.json holds version ${version} in both fields`,
  'Set the top-level version and packages[""].version in package-lock.json to the package.json version.',
);

const html = existsSync(join(root, 'src/index.html')) ? read('src/index.html') : '';
const labels = [...html.matchAll(/class="[^"]*\bappVersion\b[^"]*"[^>]*>([^<]*)</g)].map((match) => match[1].trim());
check(
  labels.length > 0 && labels.every((label) => label === tag),
  `every appVersion label in src/index.html shows ${tag} (${labels.length} found)`,
  `Set every appVersion label in src/index.html to ${tag}.`,
);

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
  const tagCommit = tryGit('rev-list', '-n', '1', tag);
  const remoteTag = tryGit('ls-remote', '--tags', 'origin', `refs/tags/${tag}`);
  const tagged = tagCommit !== '' || remoteTag !== '';

  if (mainPush && tagged) {
    // A normal push to main after a release must pass. When the version is new,
    // the release checks below run before prepare makes the tag.
    rows.push({
      ok: true,
      label: `${tag} is already tagged, so this push to main is not a release; the release checks are skipped`,
    });
  } else {
    const notes = existsSync(join(root, notesPath)) ? read(notesPath) : '';
    const sourceLine = `Source: ${SOURCE_URL}/tree/${tag}`;
    const notesLines = notes.split(/\r?\n/).map((line) => line.trimEnd());
    check(
      notesLines.includes(sourceLine),
      `${notesPath} has the line "${sourceLine}"`,
      `Add this exact line to ${notesPath}: ${sourceLine}`,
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
      if (!tagged) {
        // A push to main runs before prepare makes the tag. There is nothing to
        // compare yet, and a tag made later must still point at this commit.
        rows.push({ ok: true, label: `${tag} does not exist yet; the tag checks are skipped` });
      } else {
        check(
          tagCommit !== '' && tagCommit === head,
          `${tag} is on HEAD`,
          `Run: git tag ${tag}   (then push it)`,
        );

        check(
          remoteTag !== '',
          `${tag} is on origin`,
          `Run: git push origin ${tag}`,
        );
      }
    }

    check(
      tryGit('remote', 'get-url', 'origin').includes(SOURCE_SLUG),
      `origin is ${SOURCE_SLUG}`,
      `Run: git remote set-url origin ${SOURCE_URL}.git`,
    );
  }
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
