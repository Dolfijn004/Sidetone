#!/usr/bin/env node
// Before prepare makes or edits a release, an existing version tag must point
// at the commit being released. A missing tag is fine: prepare creates it.
// Usage: node scripts/check-release-tag.mjs <tag>
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function git(...args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

const tag = process.argv[2] ?? '';
if (!tag) {
  console.error('Usage: check-release-tag.mjs <tag>');
  process.exit(1);
}

const head = git('rev-parse', 'HEAD');
const local = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`);
const remoteRef = git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`);
const remotePeel = remoteRef
  ? git('ls-remote', '--tags', 'origin', `refs/tags/${tag}^{}`)
  : '';
const remote = (remotePeel.split(/\s+/)[0] || remoteRef.split(/\s+/)[0] || '');

if (!local && !remote) {
  console.log(`  ok    ${tag} does not exist yet; prepare will create it`);
  process.exit(0);
}

const problems = [];
if (local && local !== head) problems.push(`${tag} on this repo points at ${local}, not at HEAD (${head})`);
if (remote && remote !== head) problems.push(`${tag} on origin points at ${remote}, not at HEAD (${head})`);

if (problems.length) {
  for (const problem of problems) console.error(`  FAIL  ${problem}`);
  console.error('Bump the version in package.json, or delete the wrong tag. Do not attach this build to it.');
  process.exit(1);
}

console.log(`  ok    ${tag} points at this commit (${head})`);
