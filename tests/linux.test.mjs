import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  autostartEntry,
  autostartFile,
  espeakRate,
  parseEspeakVoices,
  setLinuxAutostart,
  ytDlpTarget,
} from '../dist/electron/linux.js';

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
