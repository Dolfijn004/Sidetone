import test from 'node:test';
import assert from 'node:assert/strict';
import { espeakRate, parseEspeakVoices, ytDlpTarget } from '../dist/electron/linux.js';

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
