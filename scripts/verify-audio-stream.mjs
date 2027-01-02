// Live check that a long pad really streams from disk: plays a 3-minute clip,
// watches the media element advance, stops it with Escape, and checks it paused
// and released its source.
// Usage: node scripts/verify-audio-stream.mjs [--port 9363]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1] || 9363);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const clipDir = path.join(os.tmpdir(), 'sidetone-audio-bench-clips');
const clipFile = path.join(clipDir, 'bench-3min.mp3');
if (!fs.existsSync(clipFile)) {
  console.log('run scripts/measure-audio-memory.mjs first to create the bench clips');
  process.exit(1);
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sidetone-stream-check-'));
fs.mkdirSync(path.join(profile, 'sounds'), { recursive: true });
fs.copyFileSync(clipFile, path.join(profile, 'sounds', 'bench-3min.mp3'));
const sound = {
  id: 'bench-3min',
  name: 'Bench 3 min',
  file: 'bench-3min.mp3',
  emoji: '🔊',
  color: '#7c5cff',
  volume: 1,
  output: 'both',
  playback: 'overlap',
  toggle: false,
  scene: '',
  hotkey: '',
  trimStart: 0,
  trimEnd: 1,
  loop: false,
  favorite: false,
  tags: [],
  createdAt: 0,
  order: 0,
  duration: 180,
  plays: 0,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  lufs: -15.4,
  peak: 0.9126,
};
const settings = {
  boardDeviceId: 'default',
  boardDeviceLabel: 'Default output',
  monitorDeviceId: 'default',
  monitorDeviceLabel: 'Default output',
  micDeviceId: '',
  micDeviceLabel: '',
  micPassthrough: false,
  micVolume: 1,
  duckSounds: false,
  duckThreshold: -38,
  duckAmount: 0.65,
  sortBy: 'default',
  linkFormat: 'mp3',
  localMonitor: true,
  soundsVolume: 0.5,
  masterVolume: 0.8,
};
fs.writeFileSync(
  path.join(profile, 'library.json'),
  JSON.stringify({ version: 1, sounds: [sound], scenes: [], collectionColors: {}, tags: [], settings }, null, 2),
);

const electronExe = path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
const child = spawn(electronExe, ['.', `--remote-debugging-port=${port}`, '--mute-audio'], {
  cwd: repo,
  env: { ...process.env, SIDETONE_USER_DATA: profile },
  stdio: 'ignore',
});

let failed = 1;
let ws;
try {
  let target;
  for (let i = 0; i < 45; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (target) break;
    } catch {}
    await sleep(1000);
  }
  if (!target) throw new Error('no renderer page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  let seq = 1;
  const pending = new Map();
  const logs = [];
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.consoleAPICalled') logs.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = seq++;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Runtime.enable');
  await sleep(2500);
  for (let i = 0; i < 60; i += 1) {
    if ((await evaluate(`document.querySelectorAll('.pad[data-id]').length`)) > 0) break;
    await sleep(500);
  }
  await evaluate(`document.querySelectorAll('dialog[open]').forEach((d) => { try { d.close(); } catch {} }); 1`);
  await evaluate(`(() => {
    window.__benchAudios = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!window.__benchAudios.includes(this)) window.__benchAudios.push(this);
      return play.call(this);
    };
    return true;
  })()`);
  await sleep(500);
  await evaluate(`document.querySelector('.pad[data-id="bench-3min"] .hit').click(); true`);
  await sleep(3000);
  const playing = await evaluate(`window.__benchAudios.map((a) => ({
    src: a.currentSrc || a.src,
    paused: a.paused,
    currentTime: Math.round(a.currentTime * 100) / 100,
    duration: a.duration,
    readyState: a.readyState,
    playbackRate: a.playbackRate,
    preservesPitch: a.preservesPitch,
  }))`);
  const beforeStop = await evaluate(`document.querySelector('.pad[data-id="bench-3min"]').className`);
  await sleep(1500);
  const later = await evaluate(`window.__benchAudios.map((a) => Math.round(a.currentTime * 100) / 100)`);
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await sleep(1600);
  const stopped = await evaluate(`window.__benchAudios.map((a) => ({
    srcAttr: a.getAttribute('src'),
    paused: a.paused,
    readyState: a.readyState,
    currentTime: Math.round(a.currentTime * 100) / 100,
  }))`);
  const advancing = playing.length > 0 && later.some((t, i) => t > playing[i].currentTime + 0.5);
  const released = stopped.every((a) => a.paused && !a.srcAttr && a.readyState === 0);
  console.log(JSON.stringify({ playing, later, stopped, advancing, released, beforeStop, logs: logs.slice(-5) }, null, 2));
  failed = advancing && released && playing.every((a) => /\/audio\/bench-3min\.mp3$/.test(a.src)) ? 0 : 1;
  console.log(failed === 0 ? 'STREAM PLAY OK' : 'STREAM PLAY FAIL');
} catch (error) {
  console.error(error);
} finally {
  try { ws?.close(); } catch {}
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  await sleep(1000);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.exit(failed);
