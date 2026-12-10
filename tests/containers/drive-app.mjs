// Functional test for the Linux build: real window, real audio, real import.
// Runs inside the container against a running app with --remote-debugging-port.
import { spawn, spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { connect } from './cdp.mjs';

const options = Object.fromEntries(
  process.argv.slice(2).map((entry) => {
    const [key, ...rest] = entry.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  }),
);
const PORT = Number(options.port ?? 9222);
const OUT = options.out ?? '/out';
const PREFIX = options.prefix ?? 'linux';
const PHASE = options.phase ?? 'full';
const SPOTIFY = options.spotify ?? 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT';
const SINK = options.sink ?? 'Soundboard.monitor';

const results = [];
function log(step, data) {
  const line = `RESULT ${step} ${JSON.stringify(data)}`;
  console.log(line);
  results.push({ step, ...data });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function measure(file) {
  const run = spawnSync('python3', ['/src/tests/containers/audio-fixture.py', 'measure', file], {
    encoding: 'utf8',
  });
  if (run.status !== 0) throw new Error(`measure failed: ${run.stderr || run.stdout}`);
  return JSON.parse(run.stdout.trim());
}

/** Record the sink monitor while `action` runs, then measure what came out. */
async function capture(file, action, tail = 2200) {
  await app.click('#btnSideStop').catch(() => undefined);
  await sleep(400);
  const recorder = spawn('parecord', [
    `--device=${SINK}`,
    '--format=s16le',
    '--rate=44100',
    '--channels=1',
    '--file-format=wav',
    file,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let error = '';
  recorder.stderr.on('data', (chunk) => (error += chunk));
  await sleep(700);
  await action();
  await sleep(tail);
  recorder.kill('SIGINT');
  await new Promise((resolve) => {
    recorder.on('close', resolve);
    setTimeout(resolve, 4000);
  });
  const measured = measure(file);
  return { ...measured, recorderError: error.trim().slice(0, 300) };
}

function xdotool(args) {
  const run = spawnSync('xdotool', args, { encoding: 'utf8' });
  return { status: run.status, stdout: (run.stdout ?? '').trim(), stderr: (run.stderr ?? '').trim() };
}

const app = await connect(PORT);
log('app', {
  title: await app.evaluate('document.title'),
  version: await app.evaluate('(document.querySelector(".brandVersion, .sideFoot")?.textContent ?? "").trim()'),
  pads: await app.evaluate('document.querySelectorAll(".pad").length'),
});

// ------------------------------------------------------------------ soundboard
await app.screenshot(`${OUT}/${PREFIX}-soundboard.png`);

const single = await capture(`${OUT}/${PREFIX}-pad1.wav`, async () => {
  await app.click('.pad[data-id="t1"] .hit');
}, 2200);
log('pad-single', single);

const volume = await capture(`${OUT}/${PREFIX}-pad2.wav`, async () => {
  await app.click('.pad[data-id="t2"] .hit');
}, 2200);
log('pad-volume-50', volume);

const together = await capture(`${OUT}/${PREFIX}-two-pads.wav`, async () => {
  await app.click('.pad[data-id="t1"] .hit');
  await sleep(150);
  await app.click('.pad[data-id="t2"] .hit');
}, 2200);
log('pad-two', together);

const stopped = await capture(`${OUT}/${PREFIX}-long-stopped.wav`, async () => {
  await app.click('.pad[data-id="t3"] .hit');
  await sleep(2500);
  await app.click('#btnSideStop');
}, 1500);
log('long-stopped', stopped);

if (PHASE === 'full' || PHASE === 'wayland') {
  // ---------------------------------------------------------------- hotkey
  if (PHASE === 'full') {
    const appWindows = xdotool(['search', '--name', 'Sidetone']).stdout.split('\n').filter(Boolean);
    const focus = xdotool(['search', '--class', 'stalonetray']);
    const trayWindow = focus.stdout.split('\n').filter(Boolean)[0];
    if (trayWindow) xdotool(['windowfocus', trayWindow]);
    else if (appWindows[0]) xdotool(['windowfocus', appWindows[0]]);
    await sleep(500);
    const focusedName = xdotool(['getwindowfocus', 'getwindowname']).stdout;
    const hotkey = await capture(`${OUT}/${PREFIX}-hotkey.wav`, async () => {
      const key = xdotool(['key', '--clearmodifiers', 'ctrl+1']);
      if (key.status !== 0) console.log(`RESULT xdotool ${JSON.stringify(key)}`);
    }, 2200);
    log('hotkey', {
      ...hotkey,
      focusedOtherWindow: !!trayWindow && trayWindow !== appWindows[0],
      focusedWindow: focusedName,
      appWindows,
      trayWindow: trayWindow ?? '',
    });
  }

  log('hotkey-failures', { failures: await app.evaluate('window.api.getHotkeyFailures()') });
  log('fuse', { status: await app.evaluate('window.api.fuseStatus()') });
  log('display', {
    screen: await app.evaluate('[window.screen.width, window.screen.height]'),
    audioContext: await app.evaluate('(() => { const c = new AudioContext(); const state = c.state; c.close(); return state; })()'),
  });
}

if (PHASE === 'full') {

  // --------------------------------------------------------------- spotify
  await app.evaluate(`(() => {
    document.getElementById('linkPanel').hidden = false;
    const input = document.getElementById('linkUrl');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(SPOTIFY)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await app.click('#btnLinkGo');
  const preview = await app
    .waitFor(
      `(() => {
        const status = document.getElementById('linkStatus').textContent.trim();
        const block = document.getElementById('spotifyBlock');
        const rows = document.querySelectorAll('#spotifyList .spotifyRow, #spotifyList li').length;
        if (!status) return null;
        if (block.hidden && !/could not|not|instead|no tracks/i.test(status)) return null;
        return { status, name: document.getElementById('spotifyName').textContent.trim(),
                 meta: document.getElementById('spotifyMeta').textContent.trim(),
                 count: document.getElementById('spotifyCount').textContent.trim(), rows };
      })()`,
      45000,
    )
    .catch(async (error) => ({
      status: `(no answer) ${error.message}`,
      toast: await app.evaluate('[...document.querySelectorAll(".toast")].map(t => t.textContent).join(" | ")'),
    }));
  log('spotify-preview', preview);
  await app.screenshot(`${OUT}/${PREFIX}-spotify.png`);

  if (preview.rows > 0) {
    const before = await app.evaluate(`document.getElementById('spotifyList').textContent.replace(/\\s+/g, ' ').trim()`);
    await app.click('#btnLinkGo');
    const deadline = Date.now() + 240000;
    let matches = null;
    while (Date.now() < deadline) {
      const state = await app.evaluate(`(() => ({
        status: document.getElementById('linkStatus').textContent.replace(/\\s+/g, ' ').trim(),
        list: document.getElementById('spotifyList').textContent.replace(/\\s+/g, ' ').trim(),
        rows: document.querySelectorAll('#spotifyList > *').length,
        buttons: [...document.querySelectorAll('#btnLinkGo, #btnLinkCancel')].map(b => b.textContent.trim()),
        toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.replace(/\\s+/g, ' ').trim()).join(' | '),
      }))()`);
      const failed = /could not|failed|error|no match|no track has a match|timed out/i.test(state.status + ' ' + state.toast);
      const busy = state.buttons.some((label) => /searching|downloading/i.test(label));
      const ready = state.buttons.some((label) => /download selected|download and add/i.test(label)) && !busy;
      if (failed || ready) {
        matches = { ...state, changed: state.list !== before };
        break;
      }
      await sleep(2000);
    }
    log('spotify-search', matches ?? { timeout: true });
    await app.screenshot(`${OUT}/${PREFIX}-spotify-matches.png`);
  }

  // ------------------------------------------------------------------- deck
  log('deck', {
    sideButtons: await app.evaluate(
      '[...document.querySelectorAll("#linkPanel ~ *, aside button")].map(b => b.textContent.trim()).filter(Boolean).slice(0, 40)',
    ),
    deckMatches: await app.evaluate(
      '[...document.querySelectorAll("*")].filter(e => /\\bdeck\\b|AKP03/i.test(e.textContent || "") && e.children.length === 0).length',
    ),
  });
}

await writeFile(`${OUT}/${PREFIX}-results.json`, JSON.stringify(results, null, 2));
app.close();
console.log(`DONE ${results.length} results`);
