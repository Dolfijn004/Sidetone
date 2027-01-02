import { loudnessGain } from './loudness.js';
import type { Settings, Sound } from './types.js';

type DeviceContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

const DUCK_DEFAULT_THRESHOLD_DB = -38;
const DUCK_DEFAULT_AMOUNT = 0.65;
const DUCK_HYSTERESIS_DB = 6;
const STOP_FADE_SECONDS = 0.12;
const STOP_CLEANUP_MS = 220;
const STOP_SILENCE = 0.0001;
const STOP_TIME_CONSTANT = 0.02;

// Decoded audio is cached for instant retriggers, but only a few minutes per output.
// Longer files are decoded for one play and released when it ends, so a long import
// cannot pin hundreds of megabytes of PCM in memory forever.
const CACHE_MAX_SECONDS = 180;
/** Files longer than this are streamed from disk instead of decoded whole. */
export const LONG_SOUND_SECONDS = 45;
const CACHE_MAX_SOUND_SECONDS = LONG_SOUND_SECONDS;

type Voice = { gain: GainNode; ctx: DeviceContext; soundId?: string };

type StreamHandle = {
  isStream: true;
  audio: HTMLAudioElement;
  node: MediaElementAudioSourceNode;
  gain: GainNode;
  ctx: DeviceContext;
  loopStart: number;
  loopEnd: number;
  timer: number | null;
  endTimer: number | null;
  done: boolean;
  onEnd: (stream: StreamHandle) => void;
};

type VoiceKey = AudioBufferSourceNode | StreamHandle;

const isStreamKey = (key: VoiceKey): key is StreamHandle => (key as StreamHandle).isStream === true;

type PlayOptions = {
  volume: number;
  speed: number;
  normalize: boolean;
  /** Precomputed LUFS gain; undefined means fall back to peak normalization. */
  loudnessGain?: number;
  fadeIn: number;
  fadeOut: number;
  loop: boolean;
  trimStart: number;
  trimEnd: number;
};

const DEFAULT_PLAY: PlayOptions = {
  volume: 1,
  speed: 1,
  normalize: false,
  fadeIn: 0,
  fadeOut: 0,
  loop: false,
  trimStart: 0,
  trimEnd: 1,
};

export type MicStartResult = 'started' | 'failed' | 'superseded';

export type PreviewOptions = {
  /** Fraction of the file to start from; defaults to the trim start. */
  from?: number;
  /** Wall-clock seconds before the preview stops by itself. */
  maxSeconds?: number;
  /** Overrides the pad's loop setting for this preview. */
  loop?: boolean;
};

type PreviewState = {
  source: AudioBufferSourceNode | null;
  stream: StreamHandle | null;
  gain: GainNode;
  ctx: DeviceContext;
  buffer: AudioBuffer | null;
  startedAt: number;
  begin: number;
  loopStart: number;
  loopEnd: number;
  loop: boolean;
  speed: number;
  level: number;
  fadeIn: number;
  fadeOut: number;
  duration: number;
  soundId: string;
  token: number;
};

type PlaybackVoice = {
  source: AudioBufferSourceNode;
  gain: GainNode;
  trimBegin: number;
  begin: number;
  endAt: number;
  speed: number;
  level: number;
  fadeIn: number;
  fadeOut: number;
};

type StreamInfo = {
  begin: number;
  endAt: number;
  trimBegin: number;
  speed: number;
  level: number;
  fadeIn: number;
  fadeOut: number;
  duration: number;
  startedAt: number;
};

function playOptions(sound: Sound): PlayOptions {
  return {
    volume: sound.volume,
    speed: sound.speed ?? 1,
    normalize: sound.normalize === true,
    loudnessGain: sound.normalize ? loudnessGain(sound.lufs, sound.peak) : undefined,
    fadeIn: (sound.fadeIn ?? 0) / 1000,
    fadeOut: (sound.fadeOut ?? 0) / 1000,
    loop: sound.loop,
    trimStart: sound.trimStart,
    trimEnd: sound.trimEnd,
  };
}

const clampSpeed = (value: number): number =>
  Math.max(0.25, Math.min(4, Number.isFinite(value) && value > 0 ? value : 1));
const clampFade = (value: number): number =>
  Math.max(0, Math.min(5, Number.isFinite(value) ? value : 0));

type EnvelopeGeometry = {
  totalWall: number;
  offsetWall: number;
  remainingWall: number;
  fadeInSeconds: number;
  fadeOutStart: number;
  fadeOutAt: number;
};

/** Fade positions in wall-clock seconds for one source position in a trimmed clip. */
function envelopeGeometry(
  trimBegin: number,
  endAt: number,
  speed: number,
  fadeIn: number,
  fadeOut: number,
  loop: boolean,
  pos: number,
): EnvelopeGeometry {
  const totalWall = Math.max(0.02, (endAt - trimBegin) / speed);
  const bounded = Math.max(trimBegin, Math.min(endAt, pos));
  const offsetWall = Math.max(0, (bounded - trimBegin) / speed);
  const remainingWall = Math.max(0.02, (endAt - bounded) / speed);
  const fadeInSeconds = fadeIn > 0 ? Math.min(fadeIn, totalWall * 0.9) : 0;
  const fadeOutEnabled = !loop && fadeOut > 0 && totalWall > 0.08;
  const fadeOutStart = fadeOutEnabled ? Math.max(fadeInSeconds, totalWall - fadeOut) : Number.POSITIVE_INFINITY;
  return { totalWall, offsetWall, remainingWall, fadeInSeconds, fadeOutStart, fadeOutAt: fadeOutStart - offsetWall };
}

/**
 * Two independent Web Audio graphs:
 *  - "board"   -> the output other people hear through (e.g. VB-CABLE). Sounds + mic passthrough.
 *  - "monitor" -> your own headphones/speakers, for previews and local feedback.
 * Chromium's AudioContext.setSinkId picks the physical device per graph.
 */
export class AudioEngine {
  private board: DeviceContext | null = null;
  private monitor: DeviceContext | null = null;
  private soundBus: GainNode | null = null;
  private micBus: GainNode | null = null;
  private previewBus: GainNode | null = null;
  private boardMaster: GainNode | null = null;
  private monitorMaster: GainNode | null = null;
  private boardLimiter: DynamicsCompressorNode | null = null;
  private monitorLimiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserSink: GainNode | null = null;
  private analyserData: Float32Array<ArrayBuffer> | null = null;
  private micStream: MediaStream | null = null;
  private micNode: MediaStreamAudioSourceNode | null = null;
  private micRequest = 0;
  private duckTimer: number | null = null;
  private buffers = new Map<string, { board?: AudioBuffer; monitor?: AudioBuffer; usedAt: number }>();
  private pendingBuffers = new Map<string, Promise<AudioBuffer | null>>();
  private cachedSeconds = { board: 0, monitor: 0 };
  private peaks = new WeakMap<AudioBuffer, number>();
  private cacheGeneration = 0;
  private voices = new Map<VoiceKey, Voice>();
  private settings: Settings | null = null;
  private ducked = false;
  private previewState: PreviewState | null = null;
  private previewRequest = 0;
  private previewSeq = 0;

  onVoices: ((count: number) => void) | null = null;
  onNotice: ((message: string) => void) | null = null;
  onMicEnded: (() => void) | null = null;

  constructor(private readBytes: (file: string) => Promise<ArrayBuffer>) {}

  async init(settings: Settings): Promise<void> {
    this.settings = settings;
    if (!this.board) this.board = new AudioContext({ latencyHint: 'interactive' }) as DeviceContext;
    if (!this.monitor) this.monitor = new AudioContext({ latencyHint: 'interactive' }) as DeviceContext;

    // A limiter after the buses protects the mix when normalized clips, per-sound
    // volume and master volume all add up (and the mic is mixed in as well).
    if (!this.boardLimiter) {
      this.boardLimiter = this.makeLimiter(this.board);
      this.boardLimiter.connect(this.board.destination);
    }
    if (!this.monitorLimiter) {
      this.monitorLimiter = this.makeLimiter(this.monitor);
      this.monitorLimiter.connect(this.monitor.destination);
    }

    this.boardMaster = this.board.createGain();
    this.boardMaster.gain.value = settings.masterVolume;
    this.boardMaster.connect(this.boardLimiter);

    this.soundBus = this.board.createGain();
    this.soundBus.gain.value = settings.soundsVolume;
    this.soundBus.connect(this.boardMaster);

    this.micBus = this.board.createGain();
    this.micBus.gain.value = settings.micVolume;
    this.micBus.connect(this.boardMaster);

    this.monitorMaster = this.monitor.createGain();
    this.monitorMaster.gain.value = settings.masterVolume;
    this.monitorMaster.connect(this.monitorLimiter);

    this.previewBus = this.monitor.createGain();
    this.previewBus.gain.value = settings.soundsVolume;
    this.previewBus.connect(this.monitorMaster);

    await this.applySinks(settings);
    await this.resume();
  }

  private makeLimiter(ctx: DeviceContext): DynamicsCompressorNode {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    return limiter;
  }

  get supportsSinkSelection(): boolean {
    return !!this.board && typeof this.board.setSinkId === 'function';
  }

  get micRunning(): boolean {
    return !!this.micStream;
  }

  /** Current microphone RMS (0..1), for the level meter. */
  getMicLevel(): number {
    if (!this.analyser || !this.analyserData) return 0;
    this.analyser.getFloatTimeDomainData(this.analyserData);
    let sum = 0;
    for (let i = 0; i < this.analyserData.length; i += 1) sum += this.analyserData[i] * this.analyserData[i];
    return Math.sqrt(sum / this.analyserData.length);
  }

  async resume(): Promise<void> {
    for (const ctx of [this.board, this.monitor]) {
      if (ctx && ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          /* ignore */
        }
      }
    }
  }

  async applySinks(settings: Settings): Promise<void> {
    this.settings = settings;
    await this.setSink(this.board, settings.boardDeviceId);
    await this.setSink(this.monitor, settings.monitorDeviceId);
    this.applyLevels();
  }

  private async setSink(ctx: DeviceContext | null, deviceId: string): Promise<boolean> {
    if (!ctx) return false;
    if (typeof ctx.setSinkId !== 'function') {
      this.onNotice?.('This build of Chromium cannot switch audio outputs.');
      return false;
    }
    try {
      // "default" / "communications" are enumerateDevices pseudo-IDs, not real
      // sink IDs. Web Audio expects an empty string for the system default.
      const sinkId = deviceId === 'default' || deviceId === 'communications' ? '' : deviceId;
      await ctx.setSinkId(sinkId);
      return true;
    } catch (err) {
      this.onNotice?.(`Could not switch output device: ${(err as Error).message}`);
      return false;
    }
  }

  applyLevels(): void {
    const settings = this.settings;
    if (!settings || !this.soundBus || !this.micBus || !this.previewBus || !this.boardMaster || !this.monitorMaster) {
      return;
    }
    const amount = Math.max(0, Math.min(1, settings.duckAmount ?? DUCK_DEFAULT_AMOUNT));
    const duckFactor = this.ducked && settings.duckSounds ? 1 - amount : 1;
    this.soundBus.gain.value = settings.soundsVolume * duckFactor;
    this.micBus.gain.value = settings.micVolume;
    this.previewBus.gain.value = settings.soundsVolume;
    this.boardMaster.gain.value = settings.masterVolume;
    this.monitorMaster.gain.value = settings.masterVolume;
  }

  setLevels(settings: Settings): void {
    this.settings = settings;
    this.applyLevels();
  }

  async setDucking(enabled: boolean): Promise<void> {
    if (this.settings) this.settings.duckSounds = enabled;
    if (enabled) this.startDuckLoop();
    else this.stopDuckLoop();
  }

  // ---------------------------------------------------------------- playback

  async play(sound: Sound, target: 'board' | 'monitor' | 'both'): Promise<boolean> {
    await this.resume();
    const options = playOptions(sound);
    let played = false;
    const streamed = this.shouldStream(sound, options);
    if (target !== 'monitor') {
      if (streamed) {
        if (await this.playStream(sound, 'board', options)) played = true;
      } else {
        const buffer = await this.buffer(sound, 'board');
        if (buffer && this.board && this.soundBus) {
          this.start(this.board, this.soundBus, buffer, options, sound.id);
          played = true;
        }
      }
    }
    if (target !== 'board') {
      if (streamed) {
        if (await this.playStream(sound, 'monitor', options)) played = true;
      } else {
        const buffer = await this.buffer(sound, 'monitor');
        if (buffer && this.monitor && this.previewBus) {
          this.start(this.monitor, this.previewBus, buffer, options, sound.id);
          played = true;
        }
      }
    }
    return played;
  }

  /** Play raw audio bytes (a synthesized WAV, for example) without adding anything to the library. */
  async playBytes(bytes: ArrayBuffer, target: 'board' | 'monitor' | 'both', overrides: Partial<PlayOptions> = {}): Promise<boolean> {
    await this.resume();
    const options: PlayOptions = { ...DEFAULT_PLAY, ...overrides };
    let played = false;
    for (const kind of ['board', 'monitor'] as const) {
      if (kind === 'board' && target === 'monitor') continue;
      if (kind === 'monitor' && target === 'board') continue;
      const ctx = kind === 'board' ? this.board : this.monitor;
      const bus = kind === 'board' ? this.soundBus : this.previewBus;
      if (!ctx || !bus) continue;
      try {
        const copy = bytes.slice(0);
        const decoded = await ctx.decodeAudioData(copy);
        this.start(ctx, bus, decoded, options);
        played = true;
      } catch (err) {
        this.onNotice?.(`Could not play audio: ${(err as Error).message}`);
      }
    }
    return played;
  }

  /** True while a local editor preview is playing. */
  isPreviewing(): boolean {
    return this.previewState !== null;
  }

  private previewPosition(state: PreviewState, now = state.ctx.currentTime): number {
    const elapsed = Math.max(0, now - state.startedAt) * state.speed;
    let pos = state.begin + elapsed;
    if (state.loop) {
      const span = Math.max(0.02, state.loopEnd - state.loopStart);
      if (pos >= state.loopEnd) pos = state.loopStart + ((pos - state.loopStart) % span);
    }
    return pos;
  }

  /** The preview position as a fraction of the file, or null when nothing previews. */
  previewFraction(): number | null {
    const state = this.previewState;
    if (!state) return null;
    const pos = this.previewPosition(state);
    if (!state.loop && pos >= state.loopEnd) return null;
    return Math.max(0, Math.min(1, pos / Math.max(0.001, state.duration)));
  }

  /** The gain the current envelope gives at a source position, in buffer seconds. */
  private previewGainAt(state: PreviewState, pos: number): number {
    const geo = envelopeGeometry(state.loopStart, state.loopEnd, state.speed, state.fadeIn, state.fadeOut, state.loop, pos);
    let value = state.level;
    if (geo.fadeInSeconds > 0 && geo.offsetWall < geo.fadeInSeconds) {
      value = Math.max(0.0001, Math.min(state.level, state.level * (geo.offsetWall / geo.fadeInSeconds)));
    }
    if (geo.fadeOutAt <= 0) {
      const left = Math.max(0, geo.totalWall - geo.offsetWall);
      const span = Math.max(0.001, geo.totalWall - geo.fadeOutStart);
      value = Math.min(value, Math.max(0.0001, state.level * Math.min(1, left / span)));
    }
    return Math.max(0.0001, value);
  }

  /** Rebuild the remaining fade envelope from the current position without a new source. */
  private reschedulePreviewGain(state: PreviewState, pos: number, currentGain: number, now: number): void {
    const param = state.gain.gain;
    const holdParam = param as AudioParam & { cancelAndHoldAtTime?: (time: number) => void };
    const geo = envelopeGeometry(state.loopStart, state.loopEnd, state.speed, state.fadeIn, state.fadeOut, state.loop, pos);
    const fadeInLeft = Math.max(0, geo.fadeInSeconds - geo.offsetWall);
    let held = false;
    try {
      if (typeof holdParam.cancelAndHoldAtTime === 'function') {
        holdParam.cancelAndHoldAtTime(now);
        held = true;
      } else {
        param.cancelScheduledValues(now);
      }
    } catch {
      try {
        param.cancelScheduledValues(now);
      } catch {
        /* ignore */
      }
    }
    if (!held) param.setValueAtTime(currentGain, now);
    if (fadeInLeft > 0) {
      param.linearRampToValueAtTime(state.level, now + fadeInLeft);
      if (geo.fadeOutAt < geo.remainingWall) {
        if (geo.fadeOutAt > fadeInLeft) param.setValueAtTime(state.level, now + geo.fadeOutAt);
        param.linearRampToValueAtTime(0.0001, now + geo.remainingWall);
      }
      return;
    }
    if (geo.fadeOutAt < geo.remainingWall) {
      if (geo.fadeOutAt <= 0) {
        const span = Math.max(0.001, geo.totalWall - geo.fadeOutStart);
        const left = Math.max(0, geo.totalWall - geo.offsetWall);
        const target = Math.max(0.0001, state.level * Math.min(1, left / span));
        const smooth = Math.min(0.02, Math.max(0.001, geo.remainingWall * 0.5));
        if (held || Math.abs(currentGain - target) > 0.0001) {
          param.linearRampToValueAtTime(target, now + smooth);
        }
        param.linearRampToValueAtTime(0.0001, now + geo.remainingWall);
      } else {
        const smooth = Math.min(0.02, geo.fadeOutAt);
        param.linearRampToValueAtTime(state.level, now + smooth);
        if (geo.fadeOutAt > smooth) param.setValueAtTime(state.level, now + geo.fadeOutAt);
        param.linearRampToValueAtTime(0.0001, now + geo.remainingWall);
      }
      return;
    }
    if (held || Math.abs(currentGain - state.level) > 0.0001) {
      param.linearRampToValueAtTime(state.level, now + 0.02);
    }
  }

  private playLevel(options: PlayOptions, buffer: AudioBuffer | null): number {
    const level = Math.max(0, Math.min(2, options.volume));
    const boost = options.normalize ? (options.loudnessGain ?? (buffer ? this.normalizationGain(buffer) : 1)) : 1;
    return Math.max(0.0001, Math.min(4, level * boost));
  }

  /** Long files are streamed from disk instead of decoded into one huge buffer. */
  private shouldStream(sound: Sound, options: PlayOptions): boolean {
    if (!(sound.duration > CACHE_MAX_SOUND_SECONDS)) return false;
    // Normalizing without a stored loudness measurement needs the whole decoded peak.
    if (options.normalize && options.loudnessGain === undefined) return false;
    return true;
  }

  private streamUrl(file: string): string {
    const base = typeof location !== 'undefined' && location.href ? location.href : 'app://soundboard/index.html';
    return `${base.slice(0, base.lastIndexOf('/') + 1)}audio/${encodeURIComponent(file)}`;
  }

  private async playStream(sound: Sound, kind: 'board' | 'monitor', options: PlayOptions): Promise<boolean> {
    const ctx = kind === 'board' ? this.board : this.monitor;
    const bus = kind === 'board' ? this.soundBus : this.previewBus;
    if (!ctx || !bus) return false;
    const result = await this.createStream(ctx, bus, sound, options, undefined, undefined, (stream) => {
      this.voices.delete(stream);
      this.emitVoices();
    });
    if (!result) return false;
    if (result.stream.done) return false;
    this.voices.set(result.stream, { gain: result.stream.gain, ctx, soundId: sound.id });
    this.emitVoices();
    return true;
  }

  private disposeStream(stream: StreamHandle): void {
    if (stream.done) return;
    stream.done = true;
    if (stream.timer !== null) window.clearInterval(stream.timer);
    if (stream.endTimer !== null) window.clearTimeout(stream.endTimer);
    stream.timer = null;
    stream.endTimer = null;
    try {
      stream.audio.pause();
      stream.audio.removeAttribute('src');
      stream.audio.load();
    } catch {
      /* ignore */
    }
    try {
      stream.node.disconnect();
      stream.gain.disconnect();
    } catch {
      /* ignore */
    }
    try {
      stream.onEnd(stream);
    } catch {
      /* ignore */
    }
  }

  /** Start one streaming voice; its element stays out of the decoded buffer cache. */
  private async createStream(
    ctx: DeviceContext,
    bus: GainNode,
    sound: Sound,
    options: PlayOptions,
    fromFraction: number | undefined,
    maxSeconds: number | undefined,
    onEnd: (stream: StreamHandle) => void,
  ): Promise<{ stream: StreamHandle; info: StreamInfo } | null> {
    const audio = new Audio();
    audio.preload = 'auto';
    const pitch = audio as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean };
    // BufferSource shifts pitch with speed; a media element keeps pitch unless told otherwise.
    audio.preservesPitch = false;
    pitch.webkitPreservesPitch = false;
    pitch.mozPreservesPitch = false;
    audio.src = this.streamUrl(sound.file);
    const ready = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean): void => {
        if (settled) return;
        settled = true;
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.removeEventListener('error', onError);
        window.clearTimeout(timer);
        resolve(ok);
      };
      const onMeta = (): void => finish(true);
      const onError = (): void => finish(false);
      const timer = window.setTimeout(() => finish(false), 6000);
      audio.addEventListener('loadedmetadata', onMeta);
      audio.addEventListener('error', onError);
    });
    if (!ready) {
      try {
        audio.removeAttribute('src');
        audio.load();
      } catch {
        /* ignore */
      }
      this.onNotice?.(`Could not decode "${sound.name}"`);
      return null;
    }

    const speed = clampSpeed(options.speed);
    audio.playbackRate = speed;
    const actual = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : sound.duration;
    const duration = Math.max(0.02, actual > 0 ? actual : 0.02);
    const trimStart = Math.max(0, Math.min(1, Number.isFinite(options.trimStart) ? options.trimStart : 0));
    const trimEnd = Math.max(trimStart, Math.min(1, Number.isFinite(options.trimEnd) ? options.trimEnd : 1));
    const trimBegin = Math.max(0, Math.min(duration * trimStart, Math.max(0, duration - 0.02)));
    const endAt = Math.min(duration, Math.max(trimBegin + 0.02, duration * trimEnd));
    const begin =
      fromFraction === undefined
        ? trimBegin
        : Math.max(trimBegin, Math.min(endAt - 0.02, duration * Math.max(0, Math.min(1, fromFraction))));
    const volume = this.playLevel(options, null);
    const fadeIn = clampFade(options.fadeIn);
    const fadeOut = clampFade(options.fadeOut);

    const node = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    node.connect(gain).connect(bus);
    audio.currentTime = begin;
    try {
      await audio.play();
    } catch (err) {
      try {
        node.disconnect();
        gain.disconnect();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        /* ignore */
      }
      this.onNotice?.(`Could not play "${sound.name}": ${(err as Error).message}`);
      return null;
    }

    const pos = Math.max(trimBegin, Math.min(endAt, Number.isFinite(audio.currentTime) ? audio.currentTime : begin));
    const geo = envelopeGeometry(trimBegin, endAt, speed, fadeIn, fadeOut, options.loop, pos);
    const now = ctx.currentTime;
    const stream: StreamHandle = {
      isStream: true,
      audio,
      node,
      gain,
      ctx,
      loopStart: trimBegin,
      loopEnd: endAt,
      timer: null,
      endTimer: null,
      done: false,
      onEnd,
    };
    try {
      gain.gain.cancelScheduledValues(now);
      this.scheduleEnvelope(gain, geo, volume, now);
    } catch {
      /* ignore */
    }
    if (options.loop) {
      stream.timer = window.setInterval(() => {
        if (stream.done) return;
        if (audio.currentTime >= stream.loopEnd - 0.01) {
          try {
            audio.currentTime = stream.loopStart;
          } catch {
            /* ignore */
          }
        }
      }, 25);
    } else {
      stream.timer = window.setInterval(() => {
        if (stream.done) return;
        if (audio.ended || audio.currentTime >= stream.loopEnd - 0.004) this.disposeStream(stream);
      }, 25);
    }
    // A loop has a finite envelope end for its fade-out, but it must not end the voice.
    if (!options.loop || (maxSeconds && maxSeconds > 0)) {
      let endWall = geo.remainingWall;
      if (maxSeconds && maxSeconds > 0) endWall = options.loop ? maxSeconds : Math.min(maxSeconds, endWall);
      stream.endTimer = window.setTimeout(() => this.disposeStream(stream), Math.max(0.02, endWall) * 1000 + 90);
    }
    return {
      stream,
      info: {
        begin: pos,
        endAt,
        trimBegin,
        speed,
        level: volume,
        fadeIn,
        fadeOut,
        duration,
        startedAt: now - Math.max(0, (pos - begin) / speed),
      },
    };
  }

  /**
   * Change volume, loudness matching, fades or speed of the running preview in
   * place. The source keeps playing and the playhead stays at the same position.
   * Trim and loop changes need a fresh preview instead.
   */
  updatePreview(sound: Sound): boolean {
    const state = this.previewState;
    if (!state || state.soundId !== sound.id) return false;
    const now = state.ctx.currentTime;
    const pos = this.previewPosition(state, now);
    if (!state.loop && pos >= state.loopEnd) return false;
    const options = playOptions(sound);
    const speed = clampSpeed(options.speed);
    const level = this.playLevel(options, state.buffer);
    const fadeIn = clampFade(options.fadeIn);
    const fadeOut = clampFade(options.fadeOut);
    if (speed === state.speed && level === state.level && fadeIn === state.fadeIn && fadeOut === state.fadeOut) {
      return true;
    }
    const currentGain = this.previewGainAt(state, pos);
    if (speed !== state.speed) {
      if (state.stream) state.stream.audio.playbackRate = speed;
      else if (state.source) state.source.playbackRate.value = speed;
    }
    state.startedAt = now;
    state.begin = pos;
    state.speed = speed;
    state.level = level;
    state.fadeIn = fadeIn;
    state.fadeOut = fadeOut;
    this.reschedulePreviewGain(state, pos, currentGain, now);
    return true;
  }

  /**
   * Play a pad in the monitor output only, for the sound editor. It uses the same
   * settings as playback but never touches the board or the pad voice count. Starting
   * a preview stops the previous one; `stopPreview()` also cancels a pending start.
   */
  async preview(sound: Sound, options: PreviewOptions = {}): Promise<boolean> {
    this.stopPreview();
    const request = this.previewRequest;
    await this.resume();
    if (request !== this.previewRequest) return false;
    const ctx = this.monitor;
    const bus = this.previewBus;
    if (!ctx || !bus) return false;
    const base = playOptions(sound);
    const loop = options.loop === undefined ? base.loop : options.loop;
    const token = (this.previewSeq += 1);
    if (this.shouldStream(sound, { ...base, loop })) {
      const result = await this.createStream(
        ctx,
        bus,
        sound,
        { ...base, loop },
        options.from,
        options.maxSeconds,
        (stream) => {
          if (this.previewState?.token === token && this.previewState.stream === stream) this.previewState = null;
        },
      );
      if (request !== this.previewRequest) {
        if (result) this.disposeStream(result.stream);
        return false;
      }
      if (!result) return false;
      const { stream, info } = result;
      this.previewState = {
        source: null,
        stream,
        gain: stream.gain,
        ctx,
        buffer: null,
        startedAt: info.startedAt,
        begin: info.begin,
        loopStart: info.trimBegin,
        loopEnd: info.endAt,
        loop,
        speed: info.speed,
        level: info.level,
        fadeIn: info.fadeIn,
        fadeOut: info.fadeOut,
        duration: info.duration,
        soundId: sound.id,
        token,
      };
      return true;
    }
    const buffer = await this.buffer(sound, 'monitor');
    if (!buffer || request !== this.previewRequest) return false;

    const voice = this.beginPlayback(ctx, bus, buffer, { ...base, loop }, options.from);
    const { source, gain, begin, endAt, trimBegin, speed, level, fadeIn, fadeOut } = voice;
    if (options.maxSeconds && options.maxSeconds > 0) {
      const wall = loop ? options.maxSeconds : Math.min(options.maxSeconds, Math.max(0, (endAt - begin) / speed));
      if (wall > 0) source.stop(ctx.currentTime + wall);
    }
    source.onended = () => {
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        /* ignore */
      }
      if (this.previewState?.token === token) this.previewState = null;
    };
    this.previewState = {
      source,
      stream: null,
      gain,
      ctx,
      buffer,
      startedAt: ctx.currentTime,
      begin,
      loopStart: trimBegin,
      loopEnd: endAt,
      loop,
      speed,
      level,
      fadeIn,
      fadeOut,
      duration: buffer.duration,
      soundId: sound.id,
      token,
    };
    return true;
  }

  stopPreview(): void {
    this.previewRequest += 1;
    const state = this.previewState;
    if (!state) return;
    this.previewState = null;
    const now = state.ctx.currentTime;
    try {
      state.gain.gain.cancelScheduledValues(now);
      state.gain.gain.setTargetAtTime(STOP_SILENCE, now, STOP_TIME_CONSTANT);
    } catch {
      /* ignore */
    }
    if (state.stream) {
      const stream = state.stream;
      window.setTimeout(() => this.disposeStream(stream), STOP_CLEANUP_MS);
      return;
    }
    try {
      state.source?.stop(now + STOP_FADE_SECONDS);
    } catch {
      /* ignore */
    }
  }

  /**
   * Decode the pads on screen ahead of the first click. Sequential on purpose:
   * a burst of parallel decodes is slower than one at a time and can stall the UI.
   */
  async preload(sounds: Sound[]): Promise<number> {
    if (!this.board) return 0;
    let warmed = 0;
    for (const sound of sounds) {
      if (sound.duration > CACHE_MAX_SOUND_SECONDS) continue;
      let decoded = false;
      const kinds: ('board' | 'monitor')[] = this.settings?.localMonitor ? ['board', 'monitor'] : ['board'];
      for (const kind of kinds) {
        const held = kind === 'board' ? this.buffers.get(sound.id)?.board : this.buffers.get(sound.id)?.monitor;
        if (held) continue;
        const buffer = await this.buffer(sound, kind);
        if (buffer) decoded = true;
      }
      if (decoded) warmed += 1;
    }
    return warmed;
  }

  /** Whether a pad currently has at least one voice playing on either output. */
  isPlaying(soundId: string): boolean {
    for (const voice of this.voices.values()) {
      if (voice.soundId === soundId) return true;
    }
    return false;
  }

  /** Stop only the voices belonging to one sound (both outputs). */
  stop(soundId: string): void {
    const targets = [...this.voices].filter(([, voice]) => voice.soundId === soundId);
    if (!targets.length) return;
    this.fadeOutVoices(targets);
  }

  async stopAll(): Promise<void> {
    this.stopPreview();
    this.fadeOutVoices([...this.voices]);
  }

  /** Drop decoded buffers and in-flight decodes after a profile or backup restore. */
  clearCache(): void {
    this.stopPreview();
    this.cacheGeneration += 1;
    this.buffers.clear();
    this.pendingBuffers.clear();
    this.cachedSeconds = { board: 0, monitor: 0 };
    this.peaks = new WeakMap();
  }

  private fadeOutVoices(targets: [VoiceKey, Voice][]): void {
    for (const [key, voice] of targets) {
      try {
        voice.gain.gain.cancelScheduledValues(voice.ctx.currentTime);
        voice.gain.gain.setTargetAtTime(STOP_SILENCE, voice.ctx.currentTime, STOP_TIME_CONSTANT);
      } catch {
        /* ignore */
      }
      if (isStreamKey(key)) {
        window.setTimeout(() => this.disposeStream(key), STOP_CLEANUP_MS);
        continue;
      }
      try {
        key.stop(voice.ctx.currentTime + STOP_FADE_SECONDS);
      } catch {
        /* ignore */
      }
    }
    window.setTimeout(() => {
      // Only remove the voices that were playing when this call started; a new
      // exclusive pad may begin during the fade-out window.
      for (const [key, voice] of targets) {
        if (isStreamKey(key)) continue;
        try {
          key.disconnect();
          voice.gain.disconnect();
        } catch {
          /* ignore */
        }
        this.voices.delete(key);
      }
      this.emitVoices();
    }, STOP_CLEANUP_MS);
  }

  private start(
    ctx: DeviceContext,
    bus: GainNode,
    buffer: AudioBuffer,
    options: PlayOptions,
    soundId?: string,
  ): void {
    const { source, gain } = this.beginPlayback(ctx, bus, buffer, options);
    this.voices.set(source, { gain, ctx, soundId });
    this.emitVoices();

    source.onended = () => {
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        /* ignore */
      }
      this.voices.delete(source);
      this.emitVoices();
    };
  }

  /**
   * Create one source and gain, schedule the fades and start it. `fromFraction` lets a
   * preview start in the middle of the trimmed region; pad playback leaves it unset.
   */
  /** Schedule the volume and fade envelope of one voice on the audio clock. */
  private scheduleEnvelope(gain: GainNode, geo: EnvelopeGeometry, volume: number, now: number): void {
    let startLevel = volume;
    let fadeInLeft = 0;
    if (geo.fadeInSeconds > 0 && geo.offsetWall < geo.fadeInSeconds) {
      fadeInLeft = geo.fadeInSeconds - geo.offsetWall;
      startLevel = Math.max(0.0001, Math.min(volume, volume * (geo.offsetWall / geo.fadeInSeconds)));
    }
    if (geo.fadeOutAt <= 0) {
      const left = Math.max(0, geo.totalWall - geo.offsetWall);
      const span = Math.max(0.001, geo.totalWall - geo.fadeOutStart);
      startLevel = Math.min(startLevel, Math.max(0.0001, volume * Math.min(1, left / span)));
    }
    gain.gain.setValueAtTime(startLevel, now);
    if (fadeInLeft > 0) gain.gain.linearRampToValueAtTime(volume, now + fadeInLeft);
    if (geo.fadeOutAt <= 0) {
      gain.gain.linearRampToValueAtTime(0.0001, now + geo.remainingWall);
    } else if (geo.fadeOutAt < geo.remainingWall) {
      gain.gain.setValueAtTime(volume, now + geo.fadeOutAt);
      gain.gain.linearRampToValueAtTime(0.0001, now + geo.remainingWall);
    }
  }

  private beginPlayback(
    ctx: DeviceContext,
    bus: GainNode,
    buffer: AudioBuffer,
    options: PlayOptions,
    fromFraction?: number,
  ): PlaybackVoice {
    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const speed = clampSpeed(options.speed);
    source.playbackRate.value = speed;

    const duration = buffer.duration;
    const trimStart = Math.max(0, Math.min(1, Number.isFinite(options.trimStart) ? options.trimStart : 0));
    const trimEnd = Math.max(trimStart, Math.min(1, Number.isFinite(options.trimEnd) ? options.trimEnd : 1));
    const trimBegin = Math.max(0, Math.min(duration * trimStart, Math.max(0, duration - 0.02)));
    const endAt = Math.min(duration, Math.max(trimBegin + 0.02, duration * trimEnd));
    const begin =
      fromFraction === undefined
        ? trimBegin
        : Math.max(trimBegin, Math.min(endAt - 0.02, duration * Math.max(0, Math.min(1, fromFraction))));
    const volume = this.playLevel(options, buffer);
    const fadeIn = clampFade(options.fadeIn);
    const fadeOut = clampFade(options.fadeOut);
    const geo = envelopeGeometry(trimBegin, endAt, speed, fadeIn, fadeOut, options.loop, begin);

    const gain = ctx.createGain();
    this.scheduleEnvelope(gain, geo, volume, ctx.currentTime);

    source.connect(gain).connect(bus);

    if (options.loop) {
      source.loop = true;
      source.loopStart = trimBegin;
      source.loopEnd = endAt;
      source.start(0, begin);
    } else {
      source.start(0, begin, Math.max(0.02, endAt - begin));
    }
    return { source, gain, trimBegin, begin, endAt, speed, level: volume, fadeIn, fadeOut };
  }

  /** 0.95 / peak, capped at 4x, so quiet clips are lifted and clipped ones are not pushed further. */
  private normalizationGain(buffer: AudioBuffer): number {
    let peak = this.peaks.get(buffer);
    if (peak === undefined) {
      peak = 0;
      for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
        const data = buffer.getChannelData(channel);
        for (let i = 0; i < data.length; i += 1) {
          const value = Math.abs(data[i]);
          if (value > peak) peak = value;
        }
      }
      this.peaks.set(buffer, peak);
    }
    if (!peak || peak < 0.0001) return 1;
    return Math.min(4, 0.95 / peak);
  }

  private emitVoices(): void {
    this.onVoices?.(this.voices.size);
  }

  private buffer(sound: Sound, kind: 'board' | 'monitor'): Promise<AudioBuffer | null> {
    const key = `${sound.id}:${kind}`;
    const pending = this.pendingBuffers.get(key);
    if (pending) return pending;
    const generation = this.cacheGeneration;
    const task = this.loadBuffer(sound, kind, generation);
    this.pendingBuffers.set(key, task);
    const cleanup = (): void => {
      if (this.pendingBuffers.get(key) === task) this.pendingBuffers.delete(key);
    };
    void task.then(cleanup, cleanup);
    return task;
  }

  private async loadBuffer(sound: Sound, kind: 'board' | 'monitor', generation: number): Promise<AudioBuffer | null> {
    const ctx = kind === 'board' ? this.board : this.monitor;
    if (!ctx) return null;

    const cached = this.cachedBuffer(sound.id, kind);
    if (cached) return cached;

    try {
      const bytes = await this.readBytes(sound.file);
      const copy = bytes.slice(0);
      const decoded = await ctx.decodeAudioData(copy);
      if (generation === this.cacheGeneration) this.cacheBuffer(sound.id, kind, decoded);
      return decoded;
    } catch (err) {
      this.onNotice?.(`Could not decode "${sound.name}": ${(err as Error).message}`);
      return null;
    }
  }

  private cachedBuffer(id: string, kind: 'board' | 'monitor'): AudioBuffer | null {
    const entry = this.buffers.get(id);
    if (!entry) return null;
    const buffer = kind === 'board' ? entry.board : entry.monitor;
    if (!buffer) return null;
    entry.usedAt = Date.now();
    return buffer;
  }

  private cacheBuffer(id: string, kind: 'board' | 'monitor', buffer: AudioBuffer): void {
    if (buffer.duration > CACHE_MAX_SOUND_SECONDS) return;
    const entry = this.buffers.get(id) ?? { usedAt: Date.now() };
    const previous = kind === 'board' ? entry.board : entry.monitor;
    if (previous) this.cachedSeconds[kind] -= previous.duration;
    if (kind === 'board') entry.board = buffer;
    else entry.monitor = buffer;
    entry.usedAt = Date.now();
    this.buffers.set(id, entry);
    this.cachedSeconds[kind] += buffer.duration;

    while (this.cachedSeconds[kind] > CACHE_MAX_SECONDS) {
      let oldestId: string | null = null;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [key, value] of this.buffers) {
        const held = kind === 'board' ? value.board : value.monitor;
        if (!held) continue;
        if (value.usedAt < oldestAt) {
          oldestAt = value.usedAt;
          oldestId = key;
        }
      }
      if (!oldestId) break;
      const victim = this.buffers.get(oldestId);
      const stale = victim ? (kind === 'board' ? victim.board : victim.monitor) : undefined;
      if (!victim || !stale) break;
      this.cachedSeconds[kind] -= stale.duration;
      if (kind === 'board') delete victim.board;
      else delete victim.monitor;
      if (!victim.board && !victim.monitor) this.buffers.delete(oldestId);
    }
  }

  async getBuffer(sound: Sound, kind: 'board' | 'monitor' = 'board'): Promise<AudioBuffer | null> {
    await this.resume();
    return this.buffer(sound, kind);
  }

  forget(id: string): void {
    if (this.previewState?.soundId === id) this.stopPreview();
    const entry = this.buffers.get(id);
    if (entry?.board) this.cachedSeconds.board -= entry.board.duration;
    if (entry?.monitor) this.cachedSeconds.monitor -= entry.monitor.duration;
    this.buffers.delete(id);
  }

  // -------------------------------------------------------------------- mic

  async startMic(deviceId: string): Promise<MicStartResult> {
    if (!this.board || !this.micBus) return 'failed';
    this.stopMic();
    const request = this.micRequest;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });
      if (request !== this.micRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return 'superseded';
      }
      await this.resume();
      if (request !== this.micRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return 'superseded';
      }
      this.micStream = stream;
      this.micNode = this.board.createMediaStreamSource(stream);
      this.micNode.connect(this.micBus);
      const track = stream.getAudioTracks()[0];
      if (track) track.onended = () => this.onMicEnded?.();

      this.analyser = this.board.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.4;
      this.analyserData = new Float32Array(this.analyser.fftSize);
      this.analyserSink = this.board.createGain();
      this.analyserSink.gain.value = 0;
      this.micBus.connect(this.analyser);
      this.analyser.connect(this.analyserSink).connect(this.boardLimiter ?? this.board.destination);

      if (this.settings?.duckSounds !== false) this.startDuckLoop();
      return 'started';
    } catch (err) {
      if (request !== this.micRequest) return 'superseded';
      this.stopMic();
      this.onNotice?.(`Microphone unavailable: ${(err as Error).message}`);
      return 'failed';
    }
  }

  stopMic(): void {
    this.micRequest += 1;
    this.stopDuckLoop();
    try {
      this.micNode?.disconnect();
      if (this.micBus && this.analyser) this.micBus.disconnect(this.analyser);
      this.analyser?.disconnect();
      this.analyserSink?.disconnect();
    } catch {
      /* ignore */
    }
    this.micStream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    this.micNode = null;
    this.micStream = null;
    this.analyser = null;
    this.analyserSink = null;
    this.analyserData = null;
  }

  private startDuckLoop(): void {
    if (this.duckTimer !== null) return;
    this.ducked = false;
    this.duckTimer = window.setInterval(() => this.tickDuck(), 90);
  }

  private stopDuckLoop(): void {
    if (this.duckTimer !== null) {
      window.clearInterval(this.duckTimer);
      this.duckTimer = null;
    }
    this.ducked = false;
    if (this.soundBus && this.settings) this.soundBus.gain.value = this.settings.soundsVolume;
  }

  private tickDuck(): void {
    if (!this.analyser || !this.analyserData || !this.board || !this.soundBus || !this.settings) return;
    const settings = this.settings;
    const data = this.analyserData;
    this.analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    const db = 20 * Math.log10(Math.max(rms, 0.0000001));
    const threshold = Math.max(-60, Math.min(-20, settings.duckThreshold ?? DUCK_DEFAULT_THRESHOLD_DB));

    // Engage just above the threshold, release only 6 dB below it, so a voice
    // hovering around the line cannot make the music flutter.
    if (!this.ducked && db > threshold) this.ducked = true;
    else if (this.ducked && db < threshold - DUCK_HYSTERESIS_DB) this.ducked = false;

    const amount = Math.max(0, Math.min(1, settings.duckAmount ?? DUCK_DEFAULT_AMOUNT));
    const target = this.ducked ? settings.soundsVolume * (1 - amount) : settings.soundsVolume;
    const current = this.soundBus.gain.value;
    if (Math.abs(current - target) > 0.01) {
      this.soundBus.gain.setTargetAtTime(target, this.board.currentTime, this.ducked ? 0.05 : 0.2);
    }
  }
}
