import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { windowChromeFor } = require('../dist/electron/window-bar.js');
const {
  THEME_ELEMENTS,
  THEME_ELEMENT_PROPERTIES,
  snippetCssForLayer,
  validateSnippetCss,
} = require('../dist/src/shared/theme-css.js');

function rule(css, selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `missing CSS rule ${selector}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

test('window chrome is frameless on Windows and Linux and keeps native traffic lights on macOS', () => {
  assert.deepEqual(windowChromeFor('win32'), { frame: false });
  assert.deepEqual(windowChromeFor('linux'), { frame: false });
  const mac = windowChromeFor('darwin');
  assert.equal(mac.frame, true);
  assert.equal(mac.titleBarStyle, 'hiddenInset');
  assert.ok(mac.trafficLightPosition && mac.trafficLightPosition.x >= 0 && mac.trafficLightPosition.y >= 0);
});

test('custom window bar holds the brand, page slot and window controls', async () => {
  const html = await fsp.readFile(new URL('../src/index.html', import.meta.url), 'utf8');
  const barStart = html.indexOf('<header class="top-bar" id="windowBar"');
  const barEnd = html.indexOf('</header>', barStart);
  assert.ok(barStart >= 0 && barEnd > barStart, 'the top bar header exists');
  const bar = html.slice(barStart, barEnd);
  assert.match(bar, /class="sideBrand"/, 'the logo and brand sit in the window bar');
  assert.match(bar, /<h1>Sidetone<\/h1>/);
  assert.match(bar, /by Dolfijn · <span class="appVersion">/);
  assert.match(bar, /<div id="topBarPage" class="topBarPage"><\/div>/, 'the active page header slot exists');
  for (const id of ['btnWinMin', 'btnWinMax', 'btnWinClose']) {
    assert.match(bar, new RegExp(`id="${id}" class="windowBtn`));
  }
  assert.match(bar, /id="btnWinMax"[^>]*title="Maximize"[^>]*aria-label="Maximize"/);
  assert.match(bar, /id="btnWinMin"[^>]*aria-label="Minimize"/);
  assert.match(bar, /id="btnWinClose"[^>]*aria-label="Close"/);
  assert.equal(/\bclass="btn\b/.test(bar), false, 'window buttons are not styled as normal app buttons');

  const sidebarStart = html.indexOf('<aside class="sidebar"');
  const sidebarEnd = html.indexOf('</aside>', sidebarStart);
  const sidebar = html.slice(sidebarStart, sidebarEnd);
  assert.equal(sidebar.includes('class="sideBrand"'), false, 'the brand is not duplicated in the sidebar');
});

test('window bar CSS keeps drag, buttons and macOS traffic lights safe', async () => {
  const css = (await fsp.readFile(new URL('../src/styles.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(rule(css, '.top-bar'), /-webkit-app-region:\s*drag/);
  assert.match(rule(css, '.topBarPage'), /display:\s*flex/);
  assert.match(rule(css, '.top-bar .searchWrap'), /width:\s*200px/);
  assert.match(rule(css, '.top-bar .sortSelect'), /max-width:\s*112px/);
  assert.match(rule(css, '.top-bar .pageActions .btn'), /padding:\s*8px 10px/);
  assert.match(rule(css, '.windowControls'), /-webkit-app-region:\s*no-drag/);
  assert.match(rule(css, '.windowBtn'), /-webkit-app-region:\s*no-drag/);
  assert.match(rule(css, '.top-bar button,\n.top-bar input,\n.top-bar select,\n.top-bar textarea,\n.top-bar a,\n.top-bar .pageActions,\n.top-bar .themeHeadActions,\n.top-bar .windowControls'), /-webkit-app-region:\s*no-drag/);
  assert.match(rule(css, 'html.platform-darwin .windowControls'), /display:\s*none/);
  assert.match(rule(css, '.windowBtn.maximized .iconRestore'), /display:\s*block/);
  assert.match(rule(css, '.windowBtn.maximized .iconMax'), /display:\s*none/);

  const appShell = rule(css, '.appShell');
  assert.match(appShell, /grid-template-rows:\s*auto minmax\(0, 1fr\)/);
  assert.match(rule(css, '.sidebar'), /grid-row:\s*2/);
  assert.match(rule(css, '.appMain'), /grid-row:\s*2/);
});

test('window control IPC is wired in main, preload and the renderer API types', async () => {
  const main = await fsp.readFile(new URL('../electron/main.ts', import.meta.url), 'utf8');
  const preload = await fsp.readFile(new URL('../electron/preload.ts', import.meta.url), 'utf8');
  const types = await fsp.readFile(new URL('../src/types.ts', import.meta.url), 'utf8');
  const boot = await fsp.readFile(new URL('../src/theme-boot.js', import.meta.url), 'utf8');
  for (const channel of ['window:minimize', 'window:toggleMaximize', 'window:close', 'window:isMaximized']) {
    assert.ok(main.includes(`ipcMain.handle('${channel}'`), `${channel} is handled in main`);
  }
  assert.match(main, /created\.on\('maximize', sendMaximized\)/);
  assert.match(main, /created\.on\('unmaximize', sendMaximized\)/);
  assert.match(main, /\.\.\.windowChromeFor\(process\.platform\)/);
  assert.match(main, /if \(win\.isMaximized\(\)\) win\.unmaximize\(\);\s*else win\.maximize\(\);/);
  assert.match(preload, /windowMinimize: \(\) => ipcRenderer\.invoke\('window:minimize'\)/);
  assert.match(preload, /windowToggleMaximize: \(\) => ipcRenderer\.invoke\('window:toggleMaximize'\)/);
  assert.match(preload, /windowClose: \(\) => ipcRenderer\.invoke\('window:close'\)/);
  assert.match(preload, /isWindowMaximized: \(\) => ipcRenderer\.invoke\('window:isMaximized'\)/);
  assert.match(preload, /ipcRenderer\.on\('window:maximized'/);
  for (const name of ['windowMinimize', 'windowToggleMaximize', 'windowClose', 'isWindowMaximized', 'onWindowMaximized']) {
    assert.ok(types.includes(`${name}(`), `${name} is in the renderer API type`);
  }
  assert.match(boot, /platform-.*window\.api\.platform/);
});

test('top bar is the 13th selector and safe CSS cannot change layout or drag', () => {
  assert.equal(THEME_ELEMENTS.length, 13);
  const topBar = THEME_ELEMENTS.find((element) => element.id === 'top-bar');
  assert.ok(topBar);
  assert.equal(topBar.selector, '.top-bar');
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('display'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('position'), false);
  assert.equal(THEME_ELEMENT_PROPERTIES.includes('-webkit-app-region'), false);

  const css = '.top-bar { background-color: var(--surface); color: var(--text); border-color: var(--line); padding: 8px 12px; }';
  assert.equal(validateSnippetCss(css), css);
  assert.equal(snippetCssForLayer(css), css);

  assert.throws(() => validateSnippetCss('.top-bar { display: none; }'), /not allowed/i);
  assert.throws(() => validateSnippetCss('.top-bar { position: fixed; }'), /not allowed/i);
  assert.throws(() => validateSnippetCss('.top-bar { -webkit-app-region: no-drag; }'), /not allowed/i);
});
