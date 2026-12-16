import { $, TTS_LINUX_HINT, engine, h, isWindows, save, state, toast, ttsPanelEl, ttsRateEl, ttsTextEl, ttsVoiceEl, ttsVoiceHintEl } from './renderer-core.js';
import { closePanelsExcept } from './renderer-editor.js';
import { adoptSound, renderAll } from './renderer-library.js';
import { cleanIpcError } from './renderer-link.js';
import { fillDuration } from './renderer.js';
import { TTS_MAX_TEXT } from './types.js';
import type { TtsRequest, TtsVoice } from './types.js';

// --------------------------------------------------------------- text to speech

export const ttsState = { voicesLoaded: false, speaking: false };

/** Forget cached voices and the speaking guard after the library is replaced. */
export function resetTtsState(): void {
  ttsState.voicesLoaded = false;
  ttsState.speaking = false;
}

export const voiceValue = (voice: TtsVoice): string => JSON.stringify([voice.engine, voice.id]);

export async function loadTtsVoices(force = false): Promise<void> {
  if (ttsState.voicesLoaded && !force) return;
  try {
    const voices = await window.api.ttsVoices(force);
    ttsVoiceEl.replaceChildren();
    if (!voices.length) {
      ttsVoiceEl.append(h('option', { value: '', text: 'No voices installed' }));
      ttsVoiceHintEl.hidden = false;
      ttsVoiceHintEl.textContent = isWindows
        ? 'No Windows voices were found. Open Windows Settings → Time & language → Language & region.'
        : `No espeak-ng voices were found. ${TTS_LINUX_HINT}`;
      return;
    }
    for (const voice of voices) {
      ttsVoiceEl.append(h('option', { value: voiceValue(voice), text: `${voice.name} · ${voice.culture}` }));
    }
    const saved = state.lib.settings.ttsVoice;
    const savedVoice = saved
      ? voices.find((voice) => voiceValue(voice) === saved) ??
        voices.find((voice) => voice.name === saved || voice.id === saved)
      : undefined;
    const dutch = voices.find((voice) => voice.culture.toLowerCase().startsWith('nl'));
    ttsVoiceEl.value = voiceValue(savedVoice ?? dutch ?? voices[0]);
    ttsState.voicesLoaded = true;
    ttsVoiceHintEl.hidden = !!dutch;
    ttsVoiceHintEl.textContent = dutch
      ? ''
      : isWindows
        ? 'No Dutch voice on this PC yet. Windows Settings → Time & language → Language & region → Add a language → Nederlands, tick Speech, install it, then press Refresh voices.'
        : 'No Dutch voice in espeak-ng. Install the language pack (for example sudo apt install espeak-ng-data) and press Refresh voices.';
  } catch (err) {
    ttsVoiceEl.replaceChildren(h('option', { value: '', text: 'Voices unavailable' }));
    toast(`Could not list the voices: ${(err as Error).message}`, true);
  }
}

export function openTts(): void {
  closePanelsExcept('tts');
  ttsTextEl.maxLength = TTS_MAX_TEXT;
  ttsPanelEl.hidden = false;
  void loadTtsVoices();
  ttsTextEl.focus();
}

export function closeTts(): void {
  ttsPanelEl.hidden = true;
}

export async function speak(previewOnly: boolean): Promise<void> {
  if (ttsState.speaking) return;
  const text = ttsTextEl.value.trim().slice(0, TTS_MAX_TEXT);
  if (!text) {
    toast('Type something for the voice to say.', true);
    ttsTextEl.focus();
    return;
  }
  ttsState.speaking = true;
  const speakBtn = $<HTMLButtonElement>('btnSay');
  const previewBtn = $<HTMLButtonElement>('btnTtsLocal');
  const label = speakBtn.textContent ?? '▶ Speak';
  speakBtn.disabled = true;
  previewBtn.disabled = true;
  speakBtn.textContent = 'Generating…';
  try {
    const voice = currentVoice();
    const bytes = await window.api.ttsSpeak({
      text,
      voice: voice.id,
      engine: voice.engine,
      rate: Number(ttsRateEl.value),
    });
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const target: 'board' | 'monitor' | 'both' = previewOnly
      ? 'monitor'
      : state.lib.settings.localMonitor
        ? 'both'
        : 'board';
    const played = await engine.playBytes(buffer, target);
    if (!played) toast('The line was generated but could not be played.', true);
  } catch (err) {
    toast(`Text to speech failed: ${(err as Error).message}`, true);
  } finally {
    ttsState.speaking = false;
    speakBtn.disabled = false;
    previewBtn.disabled = false;
    speakBtn.textContent = label;
  }
}

export function currentVoice(): { engine: TtsRequest['engine']; id: string } {
  try {
    const parsed = JSON.parse(ttsVoiceEl.value) as [unknown, unknown];
    if (Array.isArray(parsed)) {
      const engine =
        parsed[0] === 'winrt' ? 'winrt' : parsed[0] === 'espeak' ? 'espeak' : 'sapi';
      return { engine, id: String(parsed[1] ?? '') };
    }
  } catch {
    /* no voice selected */
  }
  return { engine: 'sapi', id: '' };
}

export async function saveSpeak(): Promise<void> {
  if (ttsState.speaking) return;
  const text = ttsTextEl.value.trim().slice(0, TTS_MAX_TEXT);
  if (!text) {
    toast('Type something for the voice to say.', true);
    ttsTextEl.focus();
    return;
  }
  ttsState.speaking = true;
  const speakBtn = $<HTMLButtonElement>('btnSay');
  const previewBtn = $<HTMLButtonElement>('btnTtsLocal');
  const saveBtn = $<HTMLButtonElement>('btnTtsSave');
  const labels = [speakBtn.textContent ?? '', previewBtn.textContent ?? '', saveBtn.textContent ?? ''];
  for (const button of [speakBtn, previewBtn, saveBtn]) button.disabled = true;
  saveBtn.textContent = 'Saving…';
  try {
    const voice = currentVoice();
    const sound = await window.api.saveTts({
      text,
      voice: voice.id,
      engine: voice.engine,
      rate: Number(ttsRateEl.value),
    });
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    save();
    toast(`Saved “${sound.name}” to the soundboard`);
  } catch (err) {
    toast(`Could not save the voice line: ${cleanIpcError(err)}`, true);
  } finally {
    ttsState.speaking = false;
    speakBtn.disabled = false;
    previewBtn.disabled = false;
    saveBtn.disabled = false;
    speakBtn.textContent = labels[0];
    previewBtn.textContent = labels[1];
    saveBtn.textContent = labels[2];
  }
}
