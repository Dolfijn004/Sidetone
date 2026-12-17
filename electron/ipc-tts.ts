import { app, ipcMain, shell } from 'electron';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { espeakRate, isWindows, parseEspeakVoices } from './linux.js';
import { getLibrary, log, storeBuffer } from './ipc-library-store.js';
import { num } from './ipc-library.js';
import { TTS_MAX_TEXT } from '../src/shared/helpers.js';

let trackChild!: <T extends ChildProcess>(child: T) => T;
let persist!: (register?: boolean) => Promise<string[]>;

export type TtsIpcDeps = {
  trackChild: <T extends ChildProcess>(child: T) => T;
  persist: (register?: boolean) => Promise<string[]>;
};

// -------------------------------------------------------------- text to speech

type TtsVoice = { id: string; name: string; culture: string; gender: string; engine: 'sapi' | 'winrt' | 'espeak' };

const TTS_VOICES_PS1 = [
  'param([string]$OutPath)',
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {',
  '  [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name; gender = $_.VoiceInfo.Gender.ToString() }',
  '})',
  '$synth.Dispose()',
  '$json = ConvertTo-Json -InputObject $voices -Compress',
  '[IO.File]::WriteAllText($OutPath, $json, [System.Text.UTF8Encoding]::new($false))',
].join('\n');

/**
 * One long-lived PowerShell process handles every spoken line. Loading the speech
 * assemblies and starting PowerShell costs about half a second, which used to be paid
 * for every utterance; now it is paid once and only the file write remains per line.
 */
const TTS_HOST_PS1 = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$sapi = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  '$winrtReady = $false',
  '$asTaskGeneric = $null',
  'try {',
  '  Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  '    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq \'IAsyncOperation`1\'',
  '  })[0]',
  '  $winrtReady = $true',
  '} catch { }',
  'function Await($operation, [Type]$resultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)',
  '  $task = $asTask.Invoke($null, @($operation))',
  '  $task.Wait(-1) | Out-Null',
  '  $task.Result',
  '}',
  'function Emit([string]$text) {',
  '  [Console]::Out.WriteLine($text)',
  '  [Console]::Out.Flush()',
  '}',
  'while ($true) {',
  '  $path = [Console]::In.ReadLine()',
  '  if ($null -eq $path) { break }',
  '  $path = $path.Trim()',
  '  if (-not $path) { continue }',
  '  $id = "?"',
  '  try {',
  '    $request = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json',
  '    $id = [string]$request.id',
  '    if ($request.action -ne "speak") { throw "Unknown action." }',
  '    if ($request.engine -eq "winrt") {',
  '      if (-not $winrtReady) { throw "The Windows speech engine is not available." }',
  '      $synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer',
  '      if ($request.voice) {',
  '        $voice = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $request.voice -or $_.DisplayName -eq $request.voice } | Select-Object -First 1',
  '        if ($voice) { $synth.Voice = $voice }',
  '      }',
  '      $synth.Options.SpeakingRate = [double]$request.rate',
  '      $stream = Await ($synth.SynthesizeTextToStreamAsync([string]$request.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])',
  '      $inputStream = $stream.GetInputStreamAt(0)',
  '      $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($inputStream)',
  '      $out = [System.IO.File]::Create([string]$request.out)',
  '      $netStream.CopyTo($out)',
  '      $out.Dispose(); $netStream.Dispose(); $stream.Dispose(); $synth.Dispose()',
  '    } else {',
  '      $sapi.Rate = [int]$request.rate',
  '      if ($request.voice) { try { $sapi.SelectVoice([string]$request.voice) } catch { } }',
  '      $sapi.SetOutputToWaveFile([string]$request.out)',
  '      try { $sapi.Speak([string]$request.text) } finally { $sapi.SetOutputToNull() }',
  '    }',
  '    Emit ("OK " + $id)',
  '  } catch {',
  '    Emit ("ERR " + $id + " " + ($_.Exception.Message -replace "\\r?\\n", " "))',
  '  }',
  '}',
].join('\n');

const TTS_WINRT_VOICES_PS1 = [
  'param([string]$OutPath)',
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]',
  '$voices = @([Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ForEach-Object {',
  '  [pscustomobject]@{ id = $_.Id; name = $_.DisplayName; culture = $_.Language; gender = $_.Gender.ToString() }',
  '})',
  '$json = ConvertTo-Json -InputObject $voices -Compress',
  '[IO.File]::WriteAllText($OutPath, $json, [System.Text.UTF8Encoding]::new($false))',
].join('\n');



const ESPEAK_HINT =
  'Install espeak-ng first: sudo apt install espeak-ng (Debian/Ubuntu) or sudo pacman -S espeak-ng (Arch).';

/** Every espeak-ng call: the voices list and each spoken line. */
function runEspeak(args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('espeak-ng', args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) {
        resolve(String(stdout ?? ''));
        return;
      }
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      reject(new Error(missing ? ESPEAK_HINT : String(stderr).trim() || error.message));
    });
    trackChild(child);
  });
}

async function listEspeakVoices(): Promise<TtsVoice[]> {
  return parseEspeakVoices(await runEspeak(['--voices'], 15000)).map((voice) => ({
    ...voice,
    engine: 'espeak' as const,
  }));
}

/** espeak-ng writes a WAV, so one line serves both the preview and a saved pad. */
async function synthesizeEspeak(text: string, voice: string, rate: number): Promise<Buffer> {
  await fsp.mkdir(ttsDir(), { recursive: true });
  const id = randomUUID();
  const textFile = path.join(ttsDir(), `line-${id}.txt`);
  const outFile = path.join(ttsDir(), `voice-${id}.wav`);
  await fsp.writeFile(textFile, text, 'utf8');
  try {
    // The text travels in a file, so a leading dash can never become a flag.
    await runEspeak(['-v', voice || 'en', '-s', String(espeakRate(rate)), '-w', outFile, '-f', textFile], 60000);
    return await fsp.readFile(outFile);
  } finally {
    await fsp.unlink(textFile).catch(() => undefined);
    await fsp.unlink(outFile).catch(() => undefined);
  }
}

let ttsVoiceCache: TtsVoice[] | null = null;
let ttsHost: ChildProcess | null = null;
let ttsHostStarting: Promise<ChildProcess> | null = null;
let ttsHostScriptPath: string | null = null;
let ttsHostBuffer = '';
let ttsHostJob: {
  id: string;
  resolve: () => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
} | null = null;
let ttsChain: Promise<unknown> = Promise.resolve();

export function ttsDir(): string {
  return path.join(app.getPath('temp'), 'soundboard-tts');
}

function runPowerShellFile(script: string, args: string[], timeout: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
      { windowsHide: true, timeout },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve();
          return;
        }
        const detail = String(stderr ?? '').trim() || error.message;
        reject(new Error(detail));
      },
    );
    trackChild(child);
  });
}

async function writeTtsScript(name: string, contents: string): Promise<string> {
  const dir = ttsDir();
  await fsp.mkdir(dir, { recursive: true });
  const target = path.join(dir, name);
  // Rewriting the same script on every call made antivirus rescan a fresh .ps1 each time.
  const existing = await fsp.readFile(target, 'utf8').catch(() => null);
  if (existing !== contents) await fsp.writeFile(target, contents, 'utf8');
  return target;
}

function stopTtsHost(message: string): void {
  const host = ttsHost;
  ttsHost = null;
  ttsHostBuffer = '';
  if (host) {
    try {
      host.kill();
    } catch {
      /* already gone */
    }
  }
  const job = ttsHostJob;
  ttsHostJob = null;
  if (job) {
    clearTimeout(job.timer);
    job.reject(new Error(message));
  }
}

function handleTtsHostLine(line: string): void {
  const job = ttsHostJob;
  if (!job) return;
  if (line === `OK ${job.id}`) {
    ttsHostJob = null;
    clearTimeout(job.timer);
    job.resolve();
    return;
  }
  const failure = line.match(/^ERR\s+(\S+)\s*(.*)$/);
  if (failure && failure[1] === job.id) {
    ttsHostJob = null;
    clearTimeout(job.timer);
    job.reject(new Error(failure[2].trim() || 'Text to speech failed.'));
  }
}

async function startTtsHost(): Promise<ChildProcess> {
  if (!isWindows) throw new Error('The Windows speech host is not used on Linux.');
  ttsHostScriptPath = ttsHostScriptPath ?? (await writeTtsScript('tts-host.ps1', TTS_HOST_PS1));
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ttsHostScriptPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  ttsHost = child;
  ttsHostBuffer = '';
  log('[tts] started the speech engine');
  child.stdout?.on('data', (chunk: Buffer) => {
    ttsHostBuffer += chunk.toString('utf8');
    const lines = ttsHostBuffer.split(/\r?\n/);
    ttsHostBuffer = lines.pop() ?? '';
    for (const line of lines) handleTtsHostLine(line.trim());
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    const first = String(chunk).trim().split(/\r?\n/)[0];
    if (first) log(`[tts] ${first}`);
  });
  child.on('error', (err) => {
    if (ttsHost === child) stopTtsHost(`The speech engine could not start: ${err.message}`);
  });
  child.on('exit', (code) => {
    if (ttsHost === child) stopTtsHost(`The speech engine stopped (code ${code}).`);
  });
  trackChild(child);
  return child;
}

/** Starts the host once and hands the same process to every later line. */
function ensureTtsHost(): Promise<ChildProcess> {
  if (ttsHost && !ttsHost.killed && ttsHost.exitCode === null) return Promise.resolve(ttsHost);
  if (!ttsHostStarting) {
    ttsHostStarting = startTtsHost().finally(() => {
      ttsHostStarting = null;
    });
  }
  return ttsHostStarting;
}

async function runTtsHostJob(request: {
  action: 'speak';
  text: string;
  voice: string;
  engine: 'sapi' | 'winrt';
  rate: number;
  out: string;
}): Promise<void> {
  const host = await ensureTtsHost();
  const id = randomUUID();
  const file = path.join(ttsDir(), `job-${id}.json`);
  await fsp.mkdir(ttsDir(), { recursive: true });
  await fsp.writeFile(file, JSON.stringify({ id, ...request }), 'utf8');
  try {
    await new Promise<void>((resolve, reject) => {
      if (!host.stdin || host.stdin.destroyed) {
        reject(new Error('The speech engine is not running.'));
        return;
      }
      const timer = setTimeout(() => stopTtsHost('Text to speech took too long.'), 60000);
      ttsHostJob = { id, resolve, reject, timer };
      host.stdin.write(`${file}\n`, (error) => {
        if (error) stopTtsHost(`Could not reach the speech engine: ${error.message}`);
      });
    });
  } finally {
    await fsp.unlink(file).catch(() => undefined);
  }
}

async function readTtsVoices(
  scriptName: string,
  script: string,
  engine: 'sapi' | 'winrt',
): Promise<TtsVoice[]> {
  const scriptPath = await writeTtsScript(scriptName, script);
  const outPath = path.join(ttsDir(), `${engine}-${randomUUID()}.json`);
  try {
    await runPowerShellFile(scriptPath, [outPath], 25000);
    const parsed = JSON.parse(await fsp.readFile(outPath, 'utf8')) as unknown;
    const list = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    return list
      .map((entry) => (entry ?? {}) as Record<string, unknown>)
      .filter((entry) => typeof entry.name === 'string' && entry.name)
      .map((entry) => ({
        id: engine === 'sapi' ? String(entry.name) : String(entry.id ?? entry.name),
        name: String(entry.name),
        culture: String(entry.culture ?? ''),
        gender: String(entry.gender ?? ''),
        engine,
      }));
  } finally {
    await fsp.unlink(outPath).catch(() => undefined);
  }
}

async function listTtsVoices(force = false): Promise<TtsVoice[]> {
  if (force) ttsVoiceCache = null;
  if (ttsVoiceCache) return ttsVoiceCache;
  if (!isWindows) {
    ttsVoiceCache = await listEspeakVoices();
    return ttsVoiceCache;
  }

  // SAPI5 (System.Speech) sees the old desktop voices; the modern Windows speech pack voices
  // (including the Dutch one) are only exposed through the WinRT synthesizer.
  const [sapi, winrt] = await Promise.all([
    readTtsVoices('voices.ps1', TTS_VOICES_PS1, 'sapi').catch(() => [] as TtsVoice[]),
    readTtsVoices('winrt-voices.ps1', TTS_WINRT_VOICES_PS1, 'winrt').catch(() => [] as TtsVoice[]),
  ]);

  const seen = new Set(
    winrt.map((voice) => `${voice.name.replace(/ desktop$/i, '')}|${voice.culture}`.toLowerCase()),
  );
  const merged: TtsVoice[] = [...winrt];
  for (const voice of sapi) {
    const key = `${voice.name.replace(/ desktop$/i, '')}|${voice.culture}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(voice);
  }
  merged.sort((a, b) => a.culture.localeCompare(b.culture) || a.name.localeCompare(b.name));
  ttsVoiceCache = merged;
  return merged;
}

async function synthesizeTtsNow(
  text: string,
  voice: string,
  engine: TtsVoice['engine'],
  rate: number,
): Promise<Uint8Array> {
  if (!isWindows) return new Uint8Array(await synthesizeEspeak(text, voice, rate));
  const id = randomUUID();
  const outPath = path.join(ttsDir(), `voice-${id}.wav`);
  const winrt = engine === 'winrt';
  const speakingRate = winrt ? Math.max(0.5, Math.min(2, 1 + rate / 10)) : rate;
  try {
    await runTtsHostJob({
      action: 'speak',
      text,
      voice,
      engine: winrt ? 'winrt' : 'sapi',
      rate: speakingRate,
      out: outPath,
    });
    const wav = await fsp.readFile(outPath);
    return new Uint8Array(wav);
  } finally {
    await fsp.unlink(outPath).catch(() => undefined);
  }
}

function synthesizeTts(
  text: string,
  voice: string,
  engine: TtsVoice['engine'],
  rate: number,
): Promise<Uint8Array> {
  // The host handles one line at a time, so overlapping calls queue instead of mixing output.
  const run = (): Promise<Uint8Array> => synthesizeTtsNow(text, voice, engine, rate);
  const job = ttsChain.then(run, run);
  ttsChain = job.then(
    () => {},
    () => {},
  );
  return job;
}

export function registerTtsIpc(deps: TtsIpcDeps): void {
  trackChild = deps.trackChild;
  persist = deps.persist;

  ipcMain.handle('tts:voices', async (_event, force?: unknown) => {
    // Opening the panel warms the host, so even the first line skips PowerShell startup.
    void ensureTtsHost().catch(() => undefined);
    return listTtsVoices(force === true);
  });

  ipcMain.handle('tts:openSettings', async () => {
    // Windows Settings has no Linux counterpart; the panel shows the package name instead.
    if (!isWindows) return;
    await shell.openExternal('ms-settings:regionlanguage');
  });

  ipcMain.handle('tts:speak', async (_event, request: unknown) => {
    const value = (request ?? {}) as { text?: unknown; voice?: unknown; engine?: unknown; rate?: unknown };
    const text = typeof value.text === 'string' ? value.text.trim().slice(0, TTS_MAX_TEXT) : '';
    if (!text) throw new Error('There is no text to speak.');
    const voice = typeof value.voice === 'string' ? value.voice : '';
    const engine = value.engine === 'winrt' ? 'winrt' : value.engine === 'espeak' ? 'espeak' : 'sapi';
    const rate = Math.max(-10, Math.min(10, Math.round(num(value.rate, 0))));
    return synthesizeTts(text, voice, engine, rate);
  });

  // Saving a line reuses the same synthesizer and stores the WAV as a normal sound.
  ipcMain.handle('tts:save', async (_event, request: unknown) => {
    const value = (request ?? {}) as { text?: unknown; voice?: unknown; engine?: unknown; rate?: unknown };
    const text = typeof value.text === 'string' ? value.text.trim().slice(0, TTS_MAX_TEXT) : '';
    if (!text) throw new Error('There is no text to save.');
    const voice = typeof value.voice === 'string' ? value.voice : '';
    const engine = value.engine === 'winrt' ? 'winrt' : value.engine === 'espeak' ? 'espeak' : 'sapi';
    const rate = Math.max(-10, Math.min(10, Math.round(num(value.rate, 0))));
    const label = text.replace(/\s+/g, ' ').slice(0, 80);
    const wav = await synthesizeTts(text, voice, engine, rate);
    const stored = await storeBuffer(`${label}.wav`, Buffer.from(wav), true);
    if (!stored.sound) throw new Error('Could not save that voice line as audio.');
    stored.sound.name = label;
    getLibrary().sounds.push(stored.sound);
    await persist(false);
    return stored.sound;
  });
}
