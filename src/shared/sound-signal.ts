import type { SoundPlaySignal, SoundPlaySource } from './extensions.js';
import type { Settings, Sound } from './helpers.js';

type SignalSound = Pick<Sound, 'id' | 'name' | 'tags' | 'volume'>;
type SignalSettings = Pick<Settings, 'soundsVolume' | 'masterVolume'>;

function finiteVolume(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

function clampVolume(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * The gain the app uses for a sound: its own volume times the sound bus and
 * the master bus. Fades, ducking and loudness matching are not included.
 */
export function effectiveSoundPlayVolume(soundVolume: unknown, soundsVolume: unknown, masterVolume: unknown): number {
  return clampVolume(finiteVolume(soundVolume) * finiteVolume(soundsVolume) * finiteVolume(masterVolume));
}

export function buildSoundPlaySignal(
  sound: SignalSound,
  source: SoundPlaySource,
  settings: SignalSettings,
  timestamp = Date.now(),
): SoundPlaySignal {
  const tags = Array.isArray(sound.tags) ? sound.tags.filter((tag): tag is string => typeof tag === 'string') : [];
  return {
    type: 'sound.play',
    soundId: sound.id,
    name: sound.name,
    tags: [...tags],
    volume: effectiveSoundPlayVolume(sound.volume, settings.soundsVolume, settings.masterVolume),
    source,
    timestamp,
  };
}

export function buildTestSoundPlaySignal(timestamp = Date.now()): SoundPlaySignal {
  return {
    type: 'sound.play',
    soundId: 'test',
    name: 'Test',
    tags: [],
    volume: 0.8,
    source: 'ui',
    timestamp,
  };
}
