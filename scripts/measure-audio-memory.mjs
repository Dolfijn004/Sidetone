// Measure Sidetone's RAM while it plays long sounds (2, 3 and 10+ minutes).
// Runs the real app on an isolated profile with three clips cut from one real
// library track, clicks the pads over DevTools, and samples the whole Electron
// process tree from Windows.
// Usage: node scripts/measure-audio-memory.mjs --label before --out research/audio-memory-before.json
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const label = arg('label', 'run');
const outFile = path.resolve(repo, arg('out', `research/audio-memory-${label}.json`));
const port = Number(arg('port', '9361'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MB = (bytes) => Math.round((bytes / 1048576) * 10) / 10;

const sourceDir = path.join(process.env.APPDATA, 'Sidetone');
const sourceLibrary = JSON.parse(fs.readFileSync(path.join(sourceDir, 'library.json'), 'utf8'));
const template = sourceLibrary.sounds.find((s) => s.file.endsWith('.mp3'));
const sourceTrack = path.join(sourceDir, 'sounds', template.file);
const ffmpeg = process.env.FFMPEG || 'ffmpeg';

// The same three clips for every run, cached in the temp folder.
const clipDir = path.join(os.tmpdir(), 'sidetone-audio-bench-clips');
fs.mkdirSync(clipDir, { recursive: true });
const clips = [
  { id: 'bench-2min', name: 'Bench 2 min', file: 'bench-2min.mp3', seconds: 120, order: 0 },
  { id: 'bench-3min', name: 'Bench 3 min', file: 'bench-3min.mp3', seconds: 180, order: 1 },
  { id: 'bench-10min', name: 'Bench 10+ min', file: 'bench-10min.mp3', seconds: 630, order: 2 },
];
for (const clip of clips) {
  const target = path.join(clipDir, clip.file);
  if (fs.existsSync(target) && fs.statSync(target).size > 10000) continue;
  const inputArgs = clip.seconds > template.duration
    ? ['-stream_loop', '4', '-i', sourceTrack]
    : ['-i', sourceTrack];
  execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', ...inputArgs, '-t', String(clip.seconds), '-c', 'copy', target]);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), `sidetone-audio-bench-${label}-`));
fs.mkdirSync(path.join(profile, 'sounds'), { recursive: true });
for (const clip of clips) {
  fs.copyFileSync(path.join(clipDir, clip.file), path.join(profile, 'sounds', clip.file));
}
const settings = {
  ...sourceLibrary.settings,
  boardDeviceId: 'default',
  boardDeviceLabel: 'Default output',
  monitorDeviceId: 'default',
  monitorDeviceLabel: 'Default output',
  localMonitor: true,
  duckSounds: false,
};
const library = {
  version: sourceLibrary.version ?? 1,
  scenes: [],
  collectionColors: {},
  tags: [],
  settings,
  sounds: clips.map((clip) => ({
    ...template,
    id: clip.id,
    name: clip.name,
    file: clip.file,
    duration: clip.seconds,
    lufs: -15.4,
    peak: 0.9126,
    normalize: false,
    loop: false,
    playback: 'overlap',
    toggle: false,
    trimStart: 0,
    trimEnd: 1,
    volume: 1,
    speed: 1,
    fadeIn: 0,
    fadeOut: 0,
    output: 'both',
    hotkey: '',
    order: clip.order,
    plays: 0,
  })),
};
fs.writeFileSync(path.join(profile, 'library.json'), JSON.stringify(library, null, 2));

const electronExe = path.join(repo, 'node_modules', 'electron', 'dist', 'electron.exe');
const child = spawn(electronExe, ['.', `--remote-debugging-port=${port}`, '--mute-audio'], {
  cwd: repo,
  env: { ...process.env, SIDETONE_USER_DATA: profile },
  stdio: 'ignore',
});

const sampler = spawn(
  'powershell.exe',
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'measure-memory.ps1'), '-RootPid', String(child.pid), '-IntervalMs', '250'],
  { stdio: ['ignore', 'pipe', 'ignore'] },
);
const samples = [];
let buffered = '';
sampler.stdout.on('data', (chunk) => {
  buffered += chunk.toString();
  const lines = buffered.split(/\r?\n/);
  buffered = lines.pop();
  for (const line of lines) {
    const parts = line.trim().split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) continue;
    samples.push({ at: samples.length ? samples[samples.length - 1].at : 0, ms: parts[0], ws: parts[1], priv: parts[2], rendererWs: parts[3] });
  }
});
sampler.stdout.on('data', () => {});
const sampleMark = () => samples.length;
const stats = (from, to = samples.length) => {
  const slice = samples.slice(from, to);
  if (!slice.length) return { peakWsMB: 0, peakPrivateMB: 0, lastWsMB: 0, lastPrivateMB: 0, peakRendererWsMB: 0, samples: 0 };
  return {
    peakWsMB: MB(Math.max(...slice.map((s) => s.ws))),
    peakPrivateMB: MB(Math.max(...slice.map((s) => s.priv))),
    lastWsMB: MB(slice[slice.length - 1].ws),
    lastPrivateMB: MB(slice[slice.length - 1].priv),
    peakRendererWsMB: MB(Math.max(...slice.map((s) => s.rendererWs))),
    samples: slice.length,
  };
};

let failed = 1;
let wsSend = null;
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
  wsSend = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    wsSend.addEventListener('open', res);
    wsSend.addEventListener('error', rej);
  });
  let seq = 1;
  const pending = new Map();
  const logs = [];
  wsSend.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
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
      wsSend.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  await send('Runtime.enable');

  const waitForPads = async () => {
    for (let i = 0; i < 60; i += 1) {
      const count = await evaluate(`document.querySelectorAll('.pad[data-id]').length`);
      if (count >= clips.length) return count;
      await sleep(500);
    }
    throw new Error('pads did not appear');
  };
  await sleep(2500);
  await waitForPads();
  await evaluate(`document.querySelectorAll('dialog[open]').forEach((d) => { try { d.close(); } catch {} }); 1`);
  await sleep(500);

  const report = { label, appVersion: JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version, clips: [] };
  // Reload before every clip so each one starts from the same clean state.
  for (const clip of clips) {
    await send('Page.reload', { ignoreCache: false });
    await sleep(1200);
    await evaluate(`document.querySelectorAll('dialog[open]').forEach((d) => { try { d.close(); } catch {} }); 1`);
    await waitForPads();
    await sleep(6000);
    const idleFrom = sampleMark();
    await sleep(1000);
    const idle = stats(idleFrom);

    const click = () => evaluate(`document.querySelector('.pad[data-id="${clip.id}"] .hit').click(); true`);
    const playFrom = sampleMark();
    await click();
    await sleep(14000);
    const single = stats(playFrom);
    // Two more overlapping presses, the same as tapping a long pad again.
    await click();
    await sleep(1200);
    await click();
    await sleep(10000);
    const repeated = stats(playFrom);
    // Escape stops every voice.
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
    await sleep(9000);
    const afterStop = stats(playFrom);
    const entry = { name: clip.name, seconds: clip.seconds, idle, singlePlay: single, repeatedPlay: repeated, afterStop };
    report.clips.push(entry);
    console.log(JSON.stringify(entry));
  }
  report.logs = logs.slice(-8);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ ...report, samples }, null, 2));
  console.log('saved', outFile);
  failed = 0;
} catch (error) {
  console.error(error);
} finally {
  try { wsSend?.close(); } catch {}
  try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  try { sampler.kill(); } catch {}
  await sleep(1200);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
}
process.exit(failed);
