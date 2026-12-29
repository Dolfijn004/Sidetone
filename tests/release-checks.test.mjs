// The release guard in scripts/check-gpl.mjs is run on a small copy of a repo,
// so a wrong version or a wrong source line turns the check red.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repo, 'scripts', 'check-gpl.mjs');
const VERSION = '1.4.0';
const SOURCE = 'https://github.com/Dolfijn004/Sidetone';

function makeRepo(tweak) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sidetone-release-check-'));
  mkdirSync(path.join(dir, 'scripts'));
  mkdirSync(path.join(dir, 'src'));
  mkdirSync(path.join(dir, 'release-notes'));
  copyFileSync(script, path.join(dir, 'scripts', 'check-gpl.mjs'));
  for (const name of ['check-release-files.mjs', 'check-release-tag.mjs']) {
    copyFileSync(path.join(repo, 'scripts', name), path.join(dir, 'scripts', name));
  }
  writeFileSync(path.join(dir, 'LICENSE'), 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\nEND OF TERMS AND CONDITIONS\n' + 'x\n'.repeat(600));
  writeFileSync(path.join(dir, 'README.md'), 'License: GPL-3.0-only, GNU General Public License. The program comes with no warranty. ' + SOURCE + '\n');
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'sidetone',
      version: VERSION,
      license: 'GPL-3.0-only',
      build: { publish: { provider: 'github', owner: 'Dolfijn004', repo: 'Sidetone' } },
    }),
  );
  writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ version: VERSION, packages: { '': { version: VERSION } } }));
  writeFileSync(path.join(dir, 'src', 'index.html'), `<span class="appVersion">v${VERSION}</span>\n<span class="appVersion">v${VERSION}</span>\n`);
  writeFileSync(path.join(dir, 'release-notes', `v${VERSION}.md`), `Notes.\n\nSource: ${SOURCE}/tree/v${VERSION}\n`);
  // A local bare remote: no test reaches the real repository or its tags.
  const bare = path.join(dir, '.remote', 'Dolfijn004', 'Sidetone.git');
  mkdirSync(bare, { recursive: true });
  writeFileSync(path.join(dir, '.gitignore'), '.remote/\n');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['init', '-q', '--bare', bare], { cwd: dir });
  execFileSync('git', ['remote', 'add', 'origin', bare.replace(/\\/g, '/')], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'test'], { cwd: dir });
  if (tweak) {
    tweak(dir);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'change'], { cwd: dir });
  }
  return dir;
}

function run(dir, args = [], env = {}) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-gpl.mjs'), ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function edit(dir, file, change) {
  const full = path.join(dir, file);
  writeFileSync(full, change(readFileSync(full, 'utf8')));
}

function runTag(dir, tag = `v${VERSION}`) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-release-tag.mjs'), tag], {
    cwd: dir,
    encoding: 'utf8',
  });
}

function runFiles(dir, args) {
  return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-release-files.mjs'), ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
}

function makeRelease(dir) {
  mkdirSync(path.join(dir, 'release'));
  for (const file of [
    `Sidetone-Setup-${VERSION}.exe`,
    'latest.yml',
    `Sidetone-${VERSION}.AppImage`,
    `Sidetone-${VERSION}.deb`,
    `Sidetone-${VERSION}.rpm`,
    'latest-linux.yml',
    `sidetone-${VERSION}-1-x86_64.pkg.tar.zst`,
  ]) {
    writeFileSync(path.join(dir, 'release', file), `version: ${VERSION}\nfiles:\n  - url: ${file}\n`);
  }
}

test('the release tag check accepts a missing tag or a tag on this commit', () => {
  const dir = makeRepo();
  try {
    const missing = runTag(dir);
    assert.equal(missing.status, 0, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /does not exist yet; prepare will create it/);

    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    const match = runTag(dir);
    assert.equal(match.status, 0, match.stdout + match.stderr);
    assert.match(match.stdout, /points at this commit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the release tag check accepts an annotated tag on this commit', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'tag', '-a', `v${VERSION}`, '-m', 'release'], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    const result = runTag(dir);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the release tag check fails when the tag sits on an older commit', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    edit(dir, 'src/index.html', (text) => `${text}<span class="appVersion">v${VERSION}</span>\n`);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'next'], { cwd: dir });
    const result = runTag(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /v1\.4\.0 on origin points at .* not at HEAD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the release tag check fails for a local tag on an older commit', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    edit(dir, 'src/index.html', (text) => `${text}<span class="appVersion">v${VERSION}</span>\n`);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'next'], { cwd: dir });
    const result = runTag(dir);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /v1\.4\.0 on this repo points at/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each build job has its files and update feed with this version', () => {
  const dir = makeRepo();
  try {
    makeRelease(dir);
    for (const platform of ['Windows', 'Linux', 'Arch']) {
      const result = runFiles(dir, [platform]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the build file check fails on a missing file or a feed with another version', () => {
  const dir = makeRepo();
  try {
    makeRelease(dir);
    rmSync(path.join(dir, 'release', `Sidetone-${VERSION}.rpm`));
    writeFileSync(path.join(dir, 'release', 'latest.yml'), 'version: 1.3.0\n');
    const linux = runFiles(dir, ['Linux']);
    assert.equal(linux.status, 1);
    assert.match(linux.stdout, /FAIL {2}release\/Sidetone-1\.4\.0\.rpm exists/);
    const windows = runFiles(dir, ['Windows']);
    assert.equal(windows.status, 1);
    assert.match(windows.stdout, /FAIL {2}release\/latest\.yml has version 1\.4\.0 \(found 1\.3\.0\)/);
    const arch = runFiles(dir, ['Arch']);
    assert.equal(arch.status, 0, arch.stdout + arch.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the final check needs all seven files with this version on the release', () => {
  const dir = makeRepo();
  try {
    const list = path.join(dir, 'assets.txt');
    const names = [
      `Sidetone-Setup-${VERSION}.exe`,
      'latest.yml',
      `Sidetone-${VERSION}.AppImage`,
      `Sidetone-${VERSION}.deb`,
      `Sidetone-${VERSION}.rpm`,
      'latest-linux.yml',
      `sidetone-${VERSION}-1-x86_64.pkg.tar.zst`,
    ];
    writeFileSync(list, names.join('\n'));
    const ok = runFiles(dir, ['assets', list]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    writeFileSync(list, names.filter((name) => name !== 'latest.yml').join('\n'));
    const missing = runFiles(dir, ['assets', list]);
    assert.equal(missing.status, 1);
    assert.match(missing.stdout, /FAIL {2}the release has latest\.yml/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('license:check passes when every version field and label matches', () => {
  const dir = makeRepo();
  try {
    const result = run(dir);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /every appVersion label in src\/index\.html shows v1\.4\.0 \(2 found\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('license:check fails when a lock field or an index.html label has the wrong version', () => {
  const lockDir = makeRepo((dir) =>
    edit(dir, 'package-lock.json', (text) => text.replace('"version":"1.4.0"', '"version":"1.3.0"')),
  );
  try {
    const result = run(lockDir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}package-lock\.json holds version/);
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }

  const htmlDir = makeRepo((dir) => edit(dir, 'src/index.html', (text) => text.replace(/v1\.4\.0<\/span>\n$/, 'v1.3.0</span>\n')));
  try {
    const result = run(htmlDir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}every appVersion label/);
  } finally {
    rmSync(htmlDir, { recursive: true, force: true });
  }
});

test('license:check fails when the version has a v prefix', () => {
  const dir = makeRepo((dir) =>
    edit(dir, 'package.json', (text) => text.replace('"version":"1.4.0"', '"version":"v1.4.0"')),
  );
  try {
    const result = run(dir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}package\.json version is X\.Y\.Z/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check needs the exact Source line with the tag', () => {
  const dir = makeRepo((dir) =>
    edit(dir, 'release-notes/v1.4.0.md', () => `Notes.\n\nSource: ${SOURCE}\n`),
  );
  try {
    const result = run(dir, ['--strict'], { RELEASE_CHECK_DRY_RUN: '1' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}release-notes\/v1\.4\.0\.md has the line/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check skips the tag checks while the tag does not exist yet', () => {
  const dir = makeRepo();
  try {
    const result = run(dir, ['--strict'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /v1\.4\.0 does not exist yet; the tag checks are skipped/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check fails when the tag sits on an older commit', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    edit(dir, 'src/index.html', (text) => `${text}<span class="appVersion">v${VERSION}</span>\n`);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'next'], { cwd: dir });
    const result = run(dir, ['--strict'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}v1\.4\.0 is on HEAD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check --main-push passes when the version tag sits on an older commit', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    edit(dir, 'src/index.html', (text) => `${text}<span class="appVersion">v${VERSION}</span>\n`);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'next'], { cwd: dir });
    const result = run(dir, ['--strict', '--main-push'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /v1\.4\.0 is already tagged, so this push to main is not a release; the release checks are skipped/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check --main-push waits for the tag when the version is new', () => {
  const dir = makeRepo();
  try {
    const result = run(dir, ['--strict', '--main-push'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /v1\.4\.0 does not exist yet; the tag checks are skipped/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check --main-push keeps the release checks when the version is not tagged yet', () => {
  const dir = makeRepo((dir) =>
    edit(dir, 'release-notes/v1.4.0.md', () => `Notes.\n\nSource: ${SOURCE}\n`),
  );
  try {
    const result = run(dir, ['--strict', '--main-push'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}release-notes\/v1\.4\.0\.md has the line/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check --main-push passes when the version tag is only on origin', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    execFileSync('git', ['tag', '-d', `v${VERSION}`], { cwd: dir });
    edit(dir, 'src/index.html', (text) => `${text}<span class="appVersion">v${VERSION}</span>\n`);
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '-m', 'next'], { cwd: dir });
    const result = run(dir, ['--strict', '--main-push'], { RELEASE_CHECK_DRY_RUN: '' });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /v1\.4\.0 is already tagged, so this push to main is not a release; the release checks are skipped/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release:check fails when the tag is only on origin', () => {
  const dir = makeRepo();
  try {
    execFileSync('git', ['tag', `v${VERSION}`], { cwd: dir });
    execFileSync('git', ['push', '-q', 'origin', `refs/tags/v${VERSION}`], { cwd: dir });
    execFileSync('git', ['tag', '-d', `v${VERSION}`], { cwd: dir });
    const result = run(dir, ['--strict']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL {2}v1\.4\.0 is on HEAD/);
    assert.match(result.stdout, /ok {4}v1\.4\.0 is on origin/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
