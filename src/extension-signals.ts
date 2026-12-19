import type { SoundPlaySignal, SoundPlaySource } from './shared/extensions.js';
import type { Settings, Sound } from './shared/helpers.js';
import { buildSoundPlaySignal } from './shared/sound-signal.js';

type SignalSettings = Pick<Settings, 'soundsVolume' | 'masterVolume'>;

/**
 * Fire-and-forget signal to the main process. Audio never waits for the IPC
 * reply or for an extension handler; any failure stays out of the sound path.
 */
export function sendExtensionSignal(signal: SoundPlaySignal): void {
  try {
    const pending = window.api.emitExtensionSignal(signal);
    if (pending && typeof (pending as PromiseLike<unknown>).then === 'function') {
      void Promise.resolve(pending).catch(() => undefined);
    }
  } catch {
    /* an extension signal must never break playback */
  }
}

export function signalSoundPlay(
  sound: Sound,
  source: SoundPlaySource,
  settings: SignalSettings,
  timestamp = Date.now(),
): void {
  sendExtensionSignal(buildSoundPlaySignal(sound, source, settings, timestamp));
}
