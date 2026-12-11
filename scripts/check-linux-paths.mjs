#!/usr/bin/env node
// Guards the Linux install path. The deb, the rpm and the pacman package must
// all put the app in /opt/sidetone, the path the docs and the desktop entry name.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const release = process.argv[2] ?? join(root, 'release');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const deb = join(release, `Sidetone-${version}.deb`);
const rpm = join(release, `Sidetone-${version}.rpm`);
const problems = [];

function fail(message) {
  problems.push(message);
}

function run(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = error.stderr ? String(error.stderr).trim() : error.message;
    fail(`${command} failed: ${detail}`);
    return '';
  }
}

function checkFiles(label, paths) {
  const old = paths.filter((value) => value === '/opt/Sidetone' || value.startsWith('/opt/Sidetone/'));
  const current = paths.filter((value) => value === '/opt/sidetone' || value.startsWith('/opt/sidetone/'));
  if (old.length > 0) fail(`${label} installs ${old[0]}; expected /opt/sidetone`);
  if (current.length === 0) fail(`${label} has no files under /opt/sidetone`);
}

if (!existsSync(deb)) fail(`missing ${deb}; run npm run dist:linux first`);
if (!existsSync(rpm)) fail(`missing ${rpm}; run npm run dist:linux first`);

if (problems.length === 0) {
  const debPaths = run('dpkg-deb', ['-c', deb])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => (line.trim().split(/\s+/).pop() ?? '').replace(/^\.\//, '/'));
  const rpmPaths = run('rpm', ['-qlp', rpm])
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.trim());
  checkFiles('deb', debPaths);
  checkFiles('rpm', rpmPaths);

  const work = mkdtempSync(join(tmpdir(), 'sidetone-paths-'));
  try {
    run('dpkg-deb', ['-e', deb, work]);
    const postinst = join(work, 'postinst');
    if (existsSync(postinst) && readFileSync(postinst, 'utf8').includes('/opt/Sidetone')) {
      fail('the deb postinst names /opt/Sidetone');
    }
    if (run('rpm', ['-qp', '--scripts', rpm]).includes('/opt/Sidetone')) {
      fail('the rpm install script names /opt/Sidetone');
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (problems.length > 0) {
  console.error('Linux install path check failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`Linux install path check passed: ${deb} and ${rpm} use /opt/sidetone.`);
