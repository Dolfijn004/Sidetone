// The helpers both processes read key values with must give the same answer,
// including for values a hand-edited file or an old state can hold.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  folderIdOf as pageFolderIdOf,
  folderRef as pageFolderRef,
  navJobOf as pageNavJobOf,
  navRef as pageNavRef,
} from '../dist/renderer/deck-menu.js';
import {
  DEFAULT_REPEAT_MS,
  MAX_REPEAT_MS,
  MIN_REPEAT_MS,
  clampRepeatMs as pageClamp,
} from '../dist/renderer/deck-hold.js';
import { defaultSettings } from '../dist/renderer/types.js';
import * as pageShared from '../dist/renderer/shared/helpers.js';

const require = createRequire(import.meta.url);
const mainShared = require('../dist/src/shared/helpers.js');
const { navJobOf: mainNavJobOf, navRef: mainNavRef } = require('../dist/electron/deck-nav.js');
const {
  folderIdOf: mainFolderIdOf,
  folderRef: mainFolderRef,
  clampRepeatMs: mainClamp,
} = require('../dist/electron/deck-actions.js');

test('both processes read a navigation value the same way', () => {
  for (const job of ['prev', 'back', 'next', 'loud', '', undefined, null]) {
    assert.equal(mainNavRef(job), pageNavRef(job), `navRef(${JSON.stringify(job)})`);
  }
  for (const value of ['nav:prev', 'nav:back', 'nav:next', 'nav:loud', 'nav:', 'next', '', undefined, null, 7]) {
    assert.equal(mainNavJobOf(value), pageNavJobOf(value), `navJobOf(${JSON.stringify(value)})`);
  }
  assert.equal(mainNavRef('next'), 'nav:next');
  assert.equal(mainNavRef('loud'), '', 'an unknown job is not written as a navigation key');
  assert.equal(mainNavJobOf('nav:loud'), null);
});

test('both processes read a folder value the same way', () => {
  for (const id of ['folder-1', '', 'f_2']) {
    assert.equal(mainFolderRef(id), pageFolderRef(id), `folderRef(${JSON.stringify(id)})`);
  }
  const values = [
    'folder:folder-1',
    'folder:',
    'folder:  abc ',
    'folder:bad id',
    `folder:${'a'.repeat(65)}`,
    'sound-1',
    '',
    undefined,
    null,
    7,
  ];
  for (const value of values) {
    assert.equal(mainFolderIdOf(value), pageFolderIdOf(value), `folderIdOf(${JSON.stringify(value)})`);
  }
  assert.equal(mainFolderIdOf('folder:folder-1'), 'folder-1');
  assert.equal(mainFolderIdOf('folder:  abc '), '', 'a folder id with spaces is not a folder id');
  assert.equal(mainFolderIdOf('sound-1'), '');
});

test('both processes keep the repeat tempo in the same range', () => {
  for (const value of [150, 40, 5000, '200', 199.9, 'nonsense', undefined, null, NaN, Infinity, -5]) {
    assert.equal(mainClamp(value), pageClamp(value), `clampRepeatMs(${String(value)})`);
  }
  assert.equal(DEFAULT_REPEAT_MS, 150);
  assert.equal(MIN_REPEAT_MS, 80);
  assert.equal(MAX_REPEAT_MS, 1000);
});

test('both processes start from the same settings', () => {
  const expected = {
    boardDeviceId: '',
    boardDeviceLabel: '',
    monitorDeviceId: '',
    monitorDeviceLabel: '',
    micDeviceId: '',
    micDeviceLabel: '',
    micPassthrough: false,
    micVolume: 1,
    duckSounds: true,
    duckThreshold: -38,
    duckAmount: 0.65,
    sortBy: 'default',
    linkFormat: 'mp3',
    localMonitor: true,
    soundsVolume: 1,
    masterVolume: 1,
    ttsVoice: '',
    ttsRate: 0,
    panicHotkey: 'Control+Alt+Escape',
    showHotkey: '',
    recordHotkey: '',
    recordSourceId: '',
    recordSourceLabel: '',
    recordChannel: 'both',
    closeToTray: true,
    openAtLogin: false,
    themeId: 'dark',
  };
  assert.deepEqual(defaultSettings(), expected);
});

test('both compiled copies of the shared helpers are the same', () => {
  for (const name of [
    'navRef',
    'navJobOf',
    'folderRef',
    'folderIdOf',
    'clampRepeatMs',
    'finite',
    'text',
    'defaultSettings',
  ]) {
    assert.equal(typeof mainShared[name], 'function', `${name} is in the main-process build`);
    assert.equal(typeof pageShared[name], 'function', `${name} is in the page build`);
  }
  assert.equal(mainShared.navRef('loud'), '', 'an unknown job is empty on both sides');
  assert.equal(mainShared.folderIdOf('folder:  abc '), '', 'a spaced folder id is empty on both sides');
  assert.deepEqual(mainShared.defaultSettings(), pageShared.defaultSettings());
  assert.deepEqual(mainShared.defaultSettings(), defaultSettings());
});
