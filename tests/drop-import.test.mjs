// Classification of files dropped onto the window and detection of external file drags.
import assert from 'node:assert/strict';
import test from 'node:test';
import { dropFileKind, isExternalFileDrag } from '../dist/renderer/drop-import.js';

const AUDIO = new Set(['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'webm']);

test('all supported audio formats are imported as sounds', () => {
  for (const ext of AUDIO) {
    assert.equal(dropFileKind(`sound.${ext}`, AUDIO), 'audio', ext);
    assert.equal(dropFileKind(`SOUND.${ext.toUpperCase()}`, AUDIO), 'audio', `${ext} in capitals`);
  }
  assert.equal(dropFileKind('C:\\Users\\jason\\Music\\horn.MP3', AUDIO), 'audio', 'a full path works');
  assert.equal(dropFileKind('/home/jason/clip.opus', AUDIO), 'audio');
});

test('a .sbpack file is recognised as a library pack', () => {
  assert.equal(dropFileKind('Funny sounds.sbpack', AUDIO), 'pack');
  assert.equal(dropFileKind('BACKUP.SBPACK', AUDIO), 'pack');
  assert.equal(dropFileKind('C:\\Users\\jason\\Desktop\\library.sbpack', AUDIO), 'pack');
});

test('other files and names without an extension are unsupported', () => {
  assert.equal(dropFileKind('notes.txt', AUDIO), 'unsupported');
  assert.equal(dropFileKind('archive.zip', AUDIO), 'unsupported');
  assert.equal(dropFileKind('README', AUDIO), 'unsupported');
  assert.equal(dropFileKind('.mp3', AUDIO), 'unsupported', 'a dotfile is not an audio file');
  assert.equal(dropFileKind('', AUDIO), 'unsupported');
});

test('only external file drags open the drop zone', () => {
  assert.equal(isExternalFileDrag({ types: ['Files'] }, false), true, 'Explorer files');
  assert.equal(isExternalFileDrag({ types: ['text/plain', 'Files'] }, false), true, 'files with another type');
  assert.equal(isExternalFileDrag({ types: ['text/plain'] }, false), false, 'text or pad data');
  assert.equal(isExternalFileDrag({ types: [] }, false), false);
  assert.equal(isExternalFileDrag(null, false), false);
  assert.equal(
    isExternalFileDrag({ types: ['Files'] }, true),
    false,
    'an internal drag is never treated as a file import, even if it carries a file type',
  );
});
