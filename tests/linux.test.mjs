import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  autostartEntry,
  autostartFile,
  espeakRate,
  installKind,
  isNewerVersion,
  packageUpdateCommand,
  parseEspeakVoices,
  releaseAssetFor,
  setLinuxAutostart,
  ytDlpTarget,
} from '../dist/electron/linux.js';

const RELEASE_FILES = [
  'Sidetone-1.0.9.AppImage',
  'Sidetone-1.0.9.deb',
  'Sidetone-1.0.9.rpm',
  'Sidetone-1.0.9-1-x86_64.pkg.tar.zst',
  'latest-linux.yml',
  'Sidetone-Setup-1.0.9.exe',
  'latest.yml',
];

test('the AppImage and the install marker say how the app got here', () => {
  assert.equal(installKind({ APPIMAGE: '/home/x/Sidetone-1.0.8.AppImage' }, ''), 'appimage');
  assert.equal(installKind({}, 'deb'), 'deb');
  assert.equal(installKind({}, ' rpm\n'), 'rpm');
  assert.equal(installKind({}, 'pacman'), 'pacman');
  assert.equal(installKind({}, ''), 'source');
  assert.equal(installKind({}, 'something else'), 'source');
});

test('each package kind gets the command of its own package manager', () => {
  assert.equal(packageUpdateCommand('deb'), 'sudo apt install --only-upgrade sidetone');
  assert.match(packageUpdateCommand('rpm'), /dnf upgrade/);
  assert.match(packageUpdateCommand('pacman'), /pacman -Syu sidetone/);
  assert.equal(packageUpdateCommand('source'), '');
});

test('an rpm install uses zypper on openSUSE and dnf on Fedora', () => {
  const leap = 'NAME="openSUSE Leap"\nID="opensuse-leap"\nID_LIKE="suse opensuse"\n';
  const tumbleweed = 'NAME="openSUSE Tumbleweed"\nID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n';
  const sles = 'NAME="SLES"\nID="sles"\nID_LIKE="suse"\n';
  const fedora = 'NAME="Fedora Linux"\nID=fedora\nID_LIKE="fedora"\n';
  assert.equal(packageUpdateCommand('rpm', leap), 'sudo zypper update sidetone');
  assert.equal(packageUpdateCommand('rpm', tumbleweed), 'sudo zypper update sidetone');
  assert.equal(packageUpdateCommand('rpm', sles), 'sudo zypper update sidetone');
  assert.equal(packageUpdateCommand('rpm', fedora), 'sudo dnf upgrade --refresh sidetone');
  assert.equal(packageUpdateCommand('rpm'), 'sudo dnf upgrade --refresh sidetone', 'no os-release falls back to dnf');
  assert.equal(packageUpdateCommand('deb', leap), 'sudo apt install --only-upgrade sidetone', 'deb is unchanged');
});

test('the release file for this copy is picked from the list', () => {
  assert.equal(releaseAssetFor('deb', RELEASE_FILES), 'Sidetone-1.0.9.deb');
  assert.equal(releaseAssetFor('rpm', RELEASE_FILES), 'Sidetone-1.0.9.rpm');
  assert.equal(releaseAssetFor('pacman', RELEASE_FILES), 'Sidetone-1.0.9-1-x86_64.pkg.tar.zst');
  assert.equal(releaseAssetFor('appimage', RELEASE_FILES), 'Sidetone-1.0.9.AppImage');
  assert.equal(releaseAssetFor('source', RELEASE_FILES), '');
  assert.equal(releaseAssetFor('deb', []), '');
});

test('versions compare as numbers, not as text', () => {
  assert.equal(isNewerVersion('1.0.8', '1.0.9'), true);
  assert.equal(isNewerVersion('1.0.8', '1.0.10'), true);
  assert.equal(isNewerVersion('1.0.8', '1.1'), true);
  assert.equal(isNewerVersion('1.0.8', '1.0.8'), false);
  assert.equal(isNewerVersion('1.0.8', '1.0.7'), false);
  assert.equal(isNewerVersion('1.0.8', 'v1.0.9'), true);
  assert.equal(isNewerVersion('2.0', '1.9.9'), false);
});

test('the yt-dlp download matches the platform', () => {
  const target = ytDlpTarget();
  assert.equal(target.file, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux');
  assert.ok(target.url.endsWith(`/${target.file}`));
});

test('the espeak-ng rate keeps the Windows range inside words per minute', () => {
  assert.equal(espeakRate(0), 175);
  assert.equal(espeakRate(-10), 75);
  assert.equal(espeakRate(10), 275);
  assert.equal(espeakRate(99), 275);
});

test('espeak-ng voices are read from the table columns', () => {
  const output = [
    'Pty Language Age/Gender VoiceName          File          Other Languages',
    '  5  af             M  afrikaans            af            (af)',
    '  5  en-us          M  english-us           en/en-us      (en-us 2)',
    '  2  nl             F  dutch                nl            (nl 2)',
  ].join('\n');
  assert.deepEqual(parseEspeakVoices(output), [
    { id: 'af', name: 'afrikaans', culture: 'af', gender: 'Male' },
    { id: 'en-us', name: 'english-us', culture: 'en-us', gender: 'Male' },
    { id: 'nl', name: 'dutch', culture: 'nl', gender: 'Female' },
  ]);
});

test('the autostart file follows XDG_CONFIG_HOME', () => {
  assert.equal(autostartFile({}, '/home/me'), path.join('/home/me', '.config', 'autostart', 'sidetone.desktop'));
  assert.equal(
    autostartFile({ XDG_CONFIG_HOME: '/home/me/.cfg' }, '/home/me'),
    path.join('/home/me/.cfg', 'autostart', 'sidetone.desktop'),
  );
  // A relative folder is not valid per the spec, so the default wins.
  assert.equal(
    autostartFile({ XDG_CONFIG_HOME: 'relative' }, '/home/me'),
    path.join('/home/me', '.config', 'autostart', 'sidetone.desktop'),
  );
});

test('the autostart entry quotes every Exec argument', () => {
  const entry = autostartEntry('/home/me/My Apps/Sidetone.AppImage');
  assert.match(entry, /^\[Desktop Entry\]\n/);
  assert.match(entry, /\nExec="\/home\/me\/My Apps\/Sidetone\.AppImage"\n/);
  assert.match(autostartEntry('/usr/bin/electron', ['/opt/sidetone']), /Exec="\/usr\/bin\/electron" "\/opt\/sidetone"/);
  assert.match(autostartEntry('/opt/a"b'), /Exec="\/opt\/a\\"b"/);
});

test('the autostart file is written when on and removed when off', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sidetone-autostart-'));
  const file = path.join(dir, 'autostart', 'sidetone.desktop');
  try {
    await setLinuxAutostart(true, '/opt/Sidetone.AppImage', [], file);
    assert.match(await readFile(file, 'utf8'), /Exec="\/opt\/Sidetone\.AppImage"/);
    await setLinuxAutostart(false, '/opt/Sidetone.AppImage', [], file);
    await assert.rejects(readFile(file), /ENOENT/);
    // A second off is not an error.
    await setLinuxAutostart(false, '/opt/Sidetone.AppImage', [], file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
