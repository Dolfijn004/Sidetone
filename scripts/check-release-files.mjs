#!/usr/bin/env node
// Checks that a build job made every file it uploads, with this version.
// Usage:
//   node scripts/check-release-files.mjs Windows|Linux|Arch
//     reads the files in release/ and the version line in each update feed.
//   node scripts/check-release-files.mjs assets <list-file>
//     reads the asset names of the GitHub release, one per line.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

const files = {
  Windows: [`Sidetone-Setup-${version}.exe`, 'latest.yml'],
  Linux: [`Sidetone-${version}.AppImage`, `Sidetone-${version}.deb`, `Sidetone-${version}.rpm`, 'latest-linux.yml'],
  Arch: [`sidetone-${version}-1-x86_64.pkg.tar.zst`],
};
const feeds = { 'latest.yml': 'Windows', 'latest-linux.yml': 'Linux' };
const allFiles = Object.values(files).flat();

const rows = [];
const problems = [];

function check(ok, label) {
  rows.push({ ok, label });
  if (!ok) problems.push(label);
}

const mode = process.argv[2] ?? '';

if (mode.toLowerCase() === 'assets') {
  const listFile = process.argv[3] ?? '';
  if (!listFile || !existsSync(listFile)) {
    console.error(`Missing asset list file: ${listFile || '(not given)'}`);
    process.exit(1);
  }
  const names = readFileSync(listFile, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const file of allFiles) {
    check(names.includes(file), `the release has ${file}`);
  }
} else {
  const platform = Object.keys(files).find((name) => name.toLowerCase() === mode.toLowerCase());
  if (!platform) {
    console.error('Usage: check-release-files.mjs Windows|Linux|Arch | assets <list-file>');
    process.exit(1);
  }
  const release = join(root, 'release');
  for (const file of files[platform]) {
    const path = join(release, file);
    if (!existsSync(path)) {
      check(false, `release/${file} exists`);
    } else if (feeds[file]) {
      // electron-builder writes the package version as "version: X.Y.Z".
      const line = readFileSync(path, 'utf8').match(/^version:\s*(\S+)\s*$/m);
      const found = line ? line[1] : '';
      check(found === version, `release/${file} has version ${version} (found ${found || 'none'})`);
    } else {
      check(true, `release/${file} exists`);
    }
  }
}

for (const row of rows) {
  console.log(`  ${row.ok ? 'ok  ' : 'FAIL'}  ${row.label}`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}. The release files are not complete.`);
  process.exit(1);
}

console.log('\nAll release files are in place.');
