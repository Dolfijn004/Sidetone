import { autoPreviewRange, needsLoudnessForNormalize, previewSound, type PreviewField } from './editor-preview.js';
import { sameSoundSettings, soundSettings, type SoundSettings } from './editor-settings.js';
import { appShellEl, closeAddDialog, editorEl, engine, firstGrapheme, formatClock, gridEl, h, lastSent, peaks, playLength, save, state, toast, updatePadDuration } from './renderer-core.js';
import { measureLoudness, renderAll, renderGrid, renderScenes } from './renderer-library.js';
import { closeLink } from './renderer-link.js';
import { closeRecord } from './renderer-recording.js';
import { closeBackup, closePack, closeProfile } from './renderer-sharing.js';
import { closeTts } from './renderer-tts.js';
import { fillDuration } from './renderer.js';
import type { PlaybackMode, Sound, SoundOutput } from './types.js';

// ------------------------------------------------------------------- editor

export let editorReturnFocus: HTMLElement | null = null;

// ------------------------------------------------------------------ preview

let previewOnChange = true;
let previewTone: 'now' | 'before' = 'now';
let previewBaseline: SoundSettings | null = null;
let previewSoundId: string | null = null;
let previewFrame = 0;
let autoPreviewTimer = 0;
let previewRequest = 0;

function editingSound(): Sound | undefined {
  return state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
}

function redrawWaveIfEditing(): void {
  const sound = editingSound();
  const canvas = editorEl.querySelector<HTMLCanvasElement>('.peWave');
  if (sound && canvas) drawWave(canvas, sound);
}

function startPreviewLoop(): void {
  if (previewFrame) return;
  previewFrame = window.requestAnimationFrame(function tick() {
    previewFrame = 0;
    const sound = editingSound();
    if (!sound) return;
    if (!engine.isPreviewing()) {
      previewSoundId = null;
      redrawWaveIfEditing();
      return;
    }
    redrawWaveIfEditing();
    previewFrame = window.requestAnimationFrame(tick);
  });
}

function stopPreview(redraw = true): void {
  previewRequest += 1;
  if (autoPreviewTimer) {
    window.clearTimeout(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
  engine.stopPreview();
  if (previewFrame) {
    window.cancelAnimationFrame(previewFrame);
    previewFrame = 0;
  }
  previewSoundId = null;
  if (redraw) redrawWaveIfEditing();
}

function startEditorSession(sound: Sound): void {
  stopPreview(false);
  previewOnChange = true;
  previewTone = 'now';
  previewBaseline = soundSettings(sound);
}

function endEditorSession(): void {
  stopPreview(false);
  previewBaseline = null;
  previewTone = 'now';
  previewOnChange = true;
}

async function playPreview(sound: Sound, options: { field?: PreviewField; explicitFrom?: number } = {}): Promise<void> {
  if (state.editing !== sound.id || state.missing.has(sound.id)) return;
  let from = sound.trimStart;
  let maxSeconds: number | undefined;
  let loop = sound.loop;
  if (options.explicitFrom !== undefined) {
    from = Math.max(sound.trimStart, Math.min(sound.trimEnd - 0.001, options.explicitFrom));
  } else if (options.field) {
    const range = autoPreviewRange(sound, options.field);
    from = range.from;
    maxSeconds = range.maxSeconds;
    loop = false;
  }
  const source = previewSound(sound, previewBaseline, previewTone);
  const request = (previewRequest += 1);
  previewSoundId = sound.id;
  const started = await engine.preview(source, { from, maxSeconds, loop });
  if (request !== previewRequest || state.editing !== sound.id) return;
  if (!started) {
    previewSoundId = null;
    redrawWaveIfEditing();
    return;
  }
  redrawWaveIfEditing();
  startPreviewLoop();
}

function autoPreview(field: PreviewField): void {
  if (!previewOnChange) return;
  const sound = editingSound();
  if (!sound || state.missing.has(sound.id)) return;
  if (autoPreviewTimer) window.clearTimeout(autoPreviewTimer);
  autoPreviewTimer = window.setTimeout(() => {
    autoPreviewTimer = 0;
    const current = editingSound();
    if (!current) return;
    void playPreview(current, { field });
  }, 180);
}

export function startEditorPreview(): void {
  const sound = editingSound();
  if (sound) void playPreview(sound);
}

export function stopEditorPreview(): void {
  const sound = editingSound();
  stopPreview();
  if (sound) engine.stop(sound.id);
}

export function toggleEditorPreview(): void {
  const sound = editingSound();
  if (!sound) return;
  if (engine.isPreviewing() || previewSoundId !== null) {
    stopPreview();
    return;
  }
  void playPreview(sound);
}

function toggleCompare(sound: Sound): void {
  if (!previewBaseline) return;
  previewTone = previewTone === 'before' ? 'now' : 'before';
  renderEditor();
  void playPreview(sound, { field: 'start' });
}

export function openEditor(id: string): void {
  closePanelsExcept('editor');
  closeAddDialog();
  const fresh = state.editing !== id;
  if (!state.editing) {
    const active = document.activeElement;
    editorReturnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  state.editing = id;
  if (fresh) {
    const sound = state.lib.sounds.find((entry) => entry.id === id);
    if (sound) startEditorSession(sound);
    else endEditorSession();
  }
  appShellEl.inert = true;
  renderEditor();
  editorEl.querySelector<HTMLButtonElement>('.peBack')?.focus({ preventScroll: true });
}

export function closeEditor(): void {
  const id = state.editing;
  if (!id) return;
  endEditorSession();
  const returnFocus = editorReturnFocus;
  editorReturnFocus = null;
  state.editing = null;
  state.capturing = null;
  renderEditor();
  const fallback = gridEl.querySelector<HTMLElement>(`.pad[data-id="${id}"] .hit`);
  const target = returnFocus?.isConnected ? returnFocus : fallback;
  target?.focus({ preventScroll: true });
}

export function focusEditorHotkey(): void {
  editorEl.querySelector<HTMLButtonElement>('.peShortcutCard .hotkeyBtn')?.focus({ preventScroll: true });
}

/** Keep Tab inside the editor: the shell is inert, but overlays outside it are not. */
export function trapEditorTab(event: KeyboardEvent): boolean {
  if (!state.editing || event.key !== 'Tab') return false;
  const items = [...editorEl.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => element.offsetParent !== null);
  if (!items.length) return false;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey && (active === first || !editorEl.contains(active))) {
    event.preventDefault();
    last.focus({ preventScroll: true });
    return true;
  }
  if (!event.shiftKey && (active === last || !editorEl.contains(active))) {
    event.preventDefault();
    first.focus({ preventScroll: true });
    return true;
  }
  return false;
}

export type PanelName = 'editor' | 'record' | 'tts' | 'link' | 'pack' | 'profile' | 'backup';

/** Close every side panel except the one about to open. */
export function closePanelsExcept(except: PanelName): void {
  if (except !== 'editor') closeEditor();
  if (except !== 'record') closeRecord();
  if (except !== 'tts') closeTts();
  if (except !== 'link') closeLink();
  if (except !== 'pack') closePack();
  if (except !== 'profile') closeProfile();
  if (except !== 'backup') closeBackup();
}

export function renderEditor(): void {
  const sound = state.editing ? state.lib.sounds.find((entry) => entry.id === state.editing) : undefined;
  if (!sound) {
    if (previewBaseline || previewSoundId || engine.isPreviewing()) endEditorSession();
    appShellEl.inert = false;
    editorEl.hidden = true;
    editorEl.replaceChildren();
    return;
  }
  editorEl.hidden = false;
  editorEl.replaceChildren();

  const missing = state.missing.has(sound.id);

  const nameInput = h('input', {
    class: 'edName',
    value: sound.name,
    maxlength: '80',
    spellcheck: 'false',
    'aria-label': 'Sound name',
  }) as HTMLInputElement;
  nameInput.addEventListener('input', () => {
    sound.name = nameInput.value;
    save();
    renderGrid();
  });

  const emojiTile = h('div', { class: 'peEmoji', text: sound.emoji || '🔊', 'aria-hidden': 'true' });

  const hotkeyBtn = h('button', {
    class: state.capturing === sound.id ? 'hotkeyBtn recording' : 'hotkeyBtn',
    text: state.capturing === sound.id ? 'Press keys…' : sound.hotkey || 'None',
    'aria-label':
      state.capturing === sound.id
        ? 'Press keys for the global hotkey'
        : `Global hotkey: ${sound.hotkey || 'none'}`,
  });
  hotkeyBtn.addEventListener('click', () => {
    if (sound.hotkey && state.capturing !== sound.id) {
      state.capturing = sound.id;
      renderEditor();
      focusEditorHotkey();
      return;
    }
    state.capturing = state.capturing === sound.id ? null : sound.id;
    renderEditor();
    focusEditorHotkey();
  });

  const clearHotkey = h('button', {
    class: 'btn ghost small',
    text: 'Clear',
    onclick: () => {
      sound.hotkey = '';
      state.capturing = null;
      save();
      renderEditor();
      focusEditorHotkey();
    },
  });

  const canvas = h('canvas', { class: 'peWave' }) as HTMLCanvasElement;
  const startRange = h('input', {
    type: 'range',
    min: '0',
    max: '1000',
    value: String(Math.round(sound.trimStart * 1000)),
    'aria-label': 'Trim start',
  }) as HTMLInputElement;
  const endRange = h('input', {
    type: 'range',
    min: '0',
    max: '1000',
    value: String(Math.round(sound.trimEnd * 1000)),
    'aria-label': 'Trim end',
  }) as HTMLInputElement;

  startRange.addEventListener('input', () => {
    sound.trimStart = Math.min(Number(startRange.value) / 1000, sound.trimEnd - 0.01);
    startRange.value = String(Math.round(sound.trimStart * 1000));
    refreshMeta();
    drawWave(canvas, sound);
    save();
    updatePadDuration(sound);
  });
  startRange.addEventListener('change', () => autoPreview('trimStart'));
  endRange.addEventListener('input', () => {
    sound.trimEnd = Math.max(Number(endRange.value) / 1000, sound.trimStart + 0.01);
    endRange.value = String(Math.round(sound.trimEnd * 1000));
    refreshMeta();
    drawWave(canvas, sound);
    save();
    updatePadDuration(sound);
  });
  endRange.addEventListener('change', () => autoPreview('trimEnd'));

  const volumeOut = h('output', { text: `${Math.round(sound.volume * 100)}%` });
  const volumeRange = h('input', {
    type: 'range',
    min: '0',
    max: '150',
    step: '1',
    value: String(Math.round(sound.volume * 100)),
    'aria-label': 'Volume',
  }) as HTMLInputElement;
  volumeRange.addEventListener('input', () => {
    sound.volume = Number(volumeRange.value) / 100;
    volumeOut.textContent = `${volumeRange.value}%`;
    save();
  });
  volumeRange.addEventListener('change', () => autoPreview('volume'));

  const speedOut = h('output', { text: `${Math.round((sound.speed ?? 1) * 100)}%` });
  const speedRange = h('input', {
    type: 'range',
    min: '50',
    max: '200',
    step: '5',
    value: String(Math.round((sound.speed ?? 1) * 100)),
    'aria-label': 'Speed and pitch',
  }) as HTMLInputElement;
  speedRange.addEventListener('input', () => {
    sound.speed = Number(speedRange.value) / 100;
    speedOut.textContent = `${speedRange.value}%`;
    refreshMeta();
    save();
    updatePadDuration(sound);
  });
  speedRange.addEventListener('change', () => autoPreview('speed'));

  const fadeInOut = h('output', { text: `${sound.fadeIn ?? 0} ms` });
  const fadeInRange = h('input', {
    type: 'range',
    min: '0',
    max: '3000',
    step: '25',
    value: String(sound.fadeIn ?? 0),
    'aria-label': 'Fade in',
  }) as HTMLInputElement;
  fadeInRange.addEventListener('input', () => {
    sound.fadeIn = Number(fadeInRange.value);
    fadeInOut.textContent = `${fadeInRange.value} ms`;
    drawWave(canvas, sound);
    save();
  });
  fadeInRange.addEventListener('change', () => autoPreview('fadeIn'));

  const fadeOutOut = h('output', { text: `${sound.fadeOut ?? 0} ms` });
  const fadeOutRange = h('input', {
    type: 'range',
    min: '0',
    max: '3000',
    step: '25',
    value: String(sound.fadeOut ?? 0),
    'aria-label': 'Fade out',
  }) as HTMLInputElement;
  fadeOutRange.addEventListener('input', () => {
    sound.fadeOut = Number(fadeOutRange.value);
    fadeOutOut.textContent = `${fadeOutRange.value} ms`;
    drawWave(canvas, sound);
    save();
  });
  fadeOutRange.addEventListener('change', () => autoPreview('fadeOut'));

  const normalizeInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  normalizeInput.checked = sound.normalize === true;
  normalizeInput.addEventListener('change', () => {
    sound.normalize = normalizeInput.checked;
    save();
    if (needsLoudnessForNormalize(sound, normalizeInput.checked)) {
      void measureLoudness(sound).then(() => {
        refreshLoudness();
        if (state.editing === sound.id) autoPreview('normalize');
      });
    } else {
      autoPreview('normalize');
    }
  });

  const emojiInput = h('input', {
    class: 'peEmojiInput',
    value: sound.emoji,
    'aria-label': 'Emoji',
  }) as HTMLInputElement;
  emojiInput.addEventListener('input', () => {
    const next = firstGrapheme(emojiInput.value) || '🔊';
    if (emojiInput.value !== next) emojiInput.value = next;
    sound.emoji = next;
    emojiTile.textContent = next;
    save();
    renderGrid();
  });

  const colorValue = h('span', { class: 'peColorValue', text: sound.color.toUpperCase() });
  const colorInput = h('input', {
    class: 'peColorInput',
    type: 'color',
    value: sound.color,
    'aria-label': 'Pad color',
  }) as HTMLInputElement;
  colorInput.addEventListener('input', () => {
    sound.color = colorInput.value;
    colorValue.textContent = colorInput.value.toUpperCase();
    save();
    renderGrid();
    drawWave(canvas, sound);
  });

  const loopInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  loopInput.checked = sound.loop;
  loopInput.addEventListener('change', () => {
    sound.loop = loopInput.checked;
    save();
  });

  const outputSelect = h(
    'select',
    { class: 'edSelect', 'aria-label': 'Pad output' },
    h('option', { value: 'both', text: 'Sidetone and my headphones' }),
    h('option', { value: 'board', text: 'Sidetone only (other people)' }),
    h('option', { value: 'monitor', text: 'My headphones only' }),
  ) as HTMLSelectElement;
  outputSelect.value = sound.output ?? 'both';
  outputSelect.addEventListener('change', () => {
    sound.output = outputSelect.value as SoundOutput;
    save();
  });

  const playbackSelect = h(
    'select',
    { class: 'edSelect', 'aria-label': 'Behaviour when this pad is already playing' },
    h('option', { value: 'overlap', text: 'Let both play (overlap)' }),
    h('option', { value: 'restart', text: 'Restart this pad' }),
    h('option', { value: 'exclusive', text: 'Stop every other sound' }),
  ) as HTMLSelectElement;
  playbackSelect.value = sound.playback ?? 'overlap';
  playbackSelect.addEventListener('change', () => {
    sound.playback = playbackSelect.value as PlaybackMode;
    save();
  });

  const toggleInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  toggleInput.checked = sound.toggle === true;
  toggleInput.addEventListener('change', () => {
    sound.toggle = toggleInput.checked;
    save();
  });

  const playsText = (): string => (sound.duration ? formatClock(playLength(sound)) : '—');
  const fullText = () => (sound.duration ? formatClock(sound.duration) : '—');
  const waveMetaEl = h(
    'div',
    { class: 'peWaveMeta' },
    h('span', { text: `Plays ${playsText()}` }),
    h('span', { text: `Full file ${fullText()}` }),
  );
  const trimStartTimeEl = h('output', { text: sound.duration ? formatClock(sound.duration * sound.trimStart) : '—' });
  const trimEndTimeEl = h('output', { text: sound.duration ? formatClock(sound.duration * sound.trimEnd) : '—' });
  const refreshMeta = (): void => {
    waveMetaEl.replaceChildren(
      h('span', { text: `Plays ${playsText()}` }),
      h('span', { text: `Full file ${fullText()}` }),
    );
    trimStartTimeEl.textContent = sound.duration ? formatClock(sound.duration * sound.trimStart) : '—';
    trimEndTimeEl.textContent = sound.duration ? formatClock(sound.duration * sound.trimEnd) : '—';
  };

  const loudnessValueEl = h('span', { class: 'peStatValue', text: loudnessLufs(sound) });
  const peakValueEl = h('span', { class: 'peStatValue', text: loudnessPeak(sound) });
  const refreshLoudness = (): void => {
    loudnessValueEl.textContent = loudnessLufs(sound);
    peakValueEl.textContent = loudnessPeak(sound);
  };

  const collectionSelect = h('select', { class: 'peCollection', 'aria-label': 'Collection' }) as HTMLSelectElement;
  collectionSelect.append(h('option', { value: '', text: 'Unsorted' }));
  for (const scene of state.lib.scenes) collectionSelect.append(h('option', { value: scene, text: scene }));
  collectionSelect.value = state.lib.scenes.includes(sound.scene) ? sound.scene : '';
  collectionSelect.addEventListener('change', () => {
    const next = collectionSelect.value;
    if (next === sound.scene) return;
    sound.scene = next;
    save();
    renderScenes();
    renderGrid();
    refreshMeta();
  });

  const head = h(
    'header',
    { class: 'peHead' },
    h('button', { class: 'peBack', text: '←', title: 'Back to sounds (Esc)', 'aria-label': 'Close editor', onclick: closeEditor }),
    h('span', { class: 'peHeadDivider' }),
    emojiTile,
    h(
      'div',
      { class: 'peHeadCopy' },
      h('span', { class: 'peKicker', text: 'EDIT SOUND' }),
      nameInput,
    ),
    collectionSelect,
    h('span', { class: 'peHeadSpacer' }),
    h('div', { class: 'peSaved' }, h('span', { text: '✓' }), h('span', { text: 'Saved automatically' })),
  );

  const fileType = (sound.file.split('.').pop() ?? '').toUpperCase() || 'AUDIO';

  const waveCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▤' }), h('h3', { text: 'Waveform' })),
      h('span', { class: 'peHint', text: `${playsText()} of ${fullText()}` }),
    ),
    canvas,
    h(
      'div',
      { class: 'peTrimField' },
      h('div', { class: 'peTrimHead' }, h('label', { text: 'START' }), trimStartTimeEl),
      startRange,
    ),
    h(
      'div',
      { class: 'peTrimField' },
      h('div', { class: 'peTrimHead' }, h('label', { text: 'END' }), trimEndTimeEl),
      endRange,
    ),
    waveMetaEl,
  );

  const fileCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▣' }), h('h3', { text: 'Audio file' })),
      h('span', { class: 'peBadge', text: fileType }),
    ),
    h(
      'div',
      { class: 'peStats' },
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'DURATION' }), h('span', { class: 'peStatValue', text: fullText() })),
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'LOUDNESS' }), loudnessValueEl),
      h('div', { class: 'peStat' }, h('span', { class: 'peStatLabel', text: 'PEAK' }), peakValueEl),
    ),
    h(
      'div',
      { class: 'peNormalizeRow' },
      h('label', { class: 'peSwitch' }, normalizeInput, h('span', { text: 'Match loudness to other pads (LUFS)' })),
      h('button', {
        class: 'btn ghost small',
        text: 'Re-measure',
        onclick: () => {
          sound.lufs = undefined;
          sound.peak = undefined;
          save();
          refreshLoudness();
          void measureLoudness(sound).then(refreshLoudness);
        },
      }),
    ),
    h(
      'div',
      { class: 'peLocate' },
      h('span', { text: missing ? '⚠' : '⌂' }),
      h('span', { text: missing ? 'The audio file for this pad is missing.' : 'Relink a moved or renamed file without losing this pad.' }),
      h('button', { class: 'btn ghost small', text: 'Locate file…', onclick: () => void relinkSound(sound) }),
    ),
  );

  const soundCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '≡' }), h('h3', { text: 'Sound' })),
      h('span', { class: 'peHint', text: 'Per-pad level and shape' }),
    ),
    h(
      'div',
      { class: 'peSliderField' },
      h('div', { class: 'peSliderHead' }, h('label', {}, h('span', { text: 'Volume' })), volumeOut),
      volumeRange,
    ),
    h(
      'div',
      { class: 'peSliderField' },
      h('div', { class: 'peSliderHead' }, h('label', {}, h('span', { text: 'Speed / pitch' })), speedOut),
      speedRange,
    ),
    h(
      'div',
      { class: 'peFadeRow' },
      h('div', { class: 'peSliderField' }, h('div', { class: 'peSliderHead' }, h('label', { text: 'Fade in' }), fadeInOut), fadeInRange),
      h('div', { class: 'peSliderField' }, h('div', { class: 'peSliderHead' }, h('label', { text: 'Fade out' }), fadeOutOut), fadeOutRange),
    ),
  );

  const playbackCard = h(
    'section',
    { class: 'peCard' },
    h(
      'div',
      { class: 'peCardHead' },
      h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '▶' }), h('h3', { text: 'Playback' })),
      h('span', { class: 'peHint', text: 'Where and how it fires' }),
    ),
    h('div', { class: 'peSelectRow' }, h('label', { text: 'PLAYS TO' }), outputSelect),
    h('div', { class: 'peSelectRow' }, h('label', { text: 'ALREADY PLAYING' }), playbackSelect),
    h('label', { class: 'peToggleRow' }, h('span', { text: 'Press again to stop' }), toggleInput),
    h('label', { class: 'peToggleRow' }, h('span', { text: 'Loop until stopped' }), loopInput),
    h('span', { class: 'peHint', text: 'Pad settings win over the global local-monitor switch.' }),
  );

  const shortcutCard = h(
    'section',
    { class: 'peCard peShortcutCard' },
    h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '⌨' }), h('h3', { text: 'Shortcut' })),
    h('span', { class: 'peHint', text: 'GLOBAL HOTKEY' }),
    h('div', { class: 'peShortcutRow' }, hotkeyBtn, clearHotkey),
    h('span', { class: 'peHint', text: 'Works while another app is focused.' }),
  );

  const appearanceCard = h(
    'section',
    { class: 'peCard' },
    h('div', { class: 'peCardTitle' }, h('span', { class: 'peCardIcon', text: '✨' }), h('h3', { text: 'Appearance' })),
    h(
      'div',
      { class: 'peAppearanceRow' },
      emojiInput,
      colorInput,
      colorValue,
    ),
    h('span', { class: 'peHint', text: 'Pad color and emoji show in the grid.' }),
  );

  const deleteBtn = deleteButton(sound, '✕ Delete sound');
  deleteBtn.className = 'peDelete';

  const compareDirty = previewBaseline !== null && !sameSoundSettings(soundSettings(sound), previewBaseline);
  if (!compareDirty) previewTone = 'now';

  const hearInput = h('input', { type: 'checkbox' }) as HTMLInputElement;
  hearInput.checked = previewOnChange;
  hearInput.addEventListener('change', () => {
    previewOnChange = hearInput.checked;
    if (!previewOnChange && autoPreviewTimer) {
      window.clearTimeout(autoPreviewTimer);
      autoPreviewTimer = 0;
    }
  });

  const compareButton = h('button', {
    class: 'btn ghost small peCompare',
    text: previewTone === 'before' ? 'A/B: Before' : 'A/B: Now',
    title:
      previewTone === 'before'
        ? 'Hear the sound with your changes'
        : 'Hear the sound as it was when you opened the editor',
    disabled: !compareDirty,
    onclick: () => toggleCompare(sound),
  });

  const footer = h(
    'footer',
    { class: 'peFooter' },
    deleteBtn,
    h('span', { class: 'peDeleteHint', text: 'Deletes ask first' }),
    h('span', { class: 'peFooterSpacer' }),
    h(
      'label',
      { class: 'peSwitch peHear', title: 'Play a short preview after changing a sound control' },
      hearInput,
      h('span', { text: 'Hear changes' }),
    ),
    compareButton,
    h('button', {
      class: 'btn ghost',
      text: '▶ Play',
      title: 'Play only in your headphones; nothing goes to the soundboard output',
      onclick: startEditorPreview,
    }),
    h('button', {
      class: 'btn ghost',
      text: '■ Stop',
      title: 'Stop the preview and any playing copy of this sound',
      onclick: stopEditorPreview,
    }),
    h('button', { class: 'btn primary', text: '✓ Done', title: 'Close the editor (Esc)', onclick: closeEditor }),
  );

  editorEl.append(
    head,
    h(
      'div',
      { class: 'peBody' },
      h('div', { class: 'peLeft' }, waveCard, fileCard),
      h('div', { class: 'peRight' }, soundCard, playbackCard, h('div', { class: 'peMetaRow' }, shortcutCard, appearanceCard)),
    ),
    footer,
  );

  if (!missing) {
    void computePeaks(sound).then(() => {
      drawWave(canvas, sound);
      refreshMeta();
    });
  }
}

export async function relinkSound(sound: Sound): Promise<void> {
  try {
    const updated = await window.api.relinkSound(sound.id);
    if (!updated) return;
    Object.assign(sound, updated);
    state.missing.delete(sound.id);
    engine.forget(sound.id);
    peaks.delete(sound.id);
    sound.lufs = undefined;
    sound.peak = undefined;
    await fillDuration(sound);
    renderAll();
    toast(`Relinked "${sound.name}"`);
  } catch (err) {
    toast(`Could not relink: ${(err as Error).message}`, true);
  }
}

export async function computePeaks(sound: Sound): Promise<void> {
  if (peaks.has(sound.id)) return;
  const buffer = await engine.getBuffer(sound, 'board');
  if (!buffer) return;
  const data = buffer.getChannelData(0);
  const buckets = 900;
  const step = Math.max(1, Math.floor(data.length / buckets));
  const result = new Float32Array(buckets);
  for (let i = 0; i < buckets; i += 1) {
    let max = 0;
    const offset = i * step;
    for (let j = 0; j < step; j += 1) {
      const value = Math.abs(data[offset + j] ?? 0);
      if (value > max) max = value;
    }
    result[i] = max;
  }
  peaks.set(sound.id, result);
  if (!sound.duration) sound.duration = buffer.duration;
}

export function drawWave(canvas: HTMLCanvasElement, sound: Sound): void {
  const data = peaks.get(sound.id);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 640;
  const height = canvas.clientHeight || 180;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const mid = height / 2;
  const pad = 8;
  const top = pad;
  const usable = height - pad * 2;
  const startX = pad + Math.round(sound.trimStart * (width - pad * 2));
  const endX = pad + Math.round(sound.trimEnd * (width - pad * 2));

  // A faint centre line keeps an empty region readable even when the clip is quiet.
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(pad, mid, width - pad * 2, 1);

  if (!data) {
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '11px "Segoe UI", system-ui';
    ctx.fillText('waveform unavailable', 14, mid + 4);
    return;
  }

  // Peak envelope: bars outside the trim fade back, the selection keeps the pad colour.
  const barWidth = (width - pad * 2) / data.length;
  for (let i = 0; i < data.length; i += 1) {
    const x = pad + i * barWidth;
    const inside = x >= startX && x <= endX;
    const barHeight = Math.max(1, data[i] * usable);
    ctx.fillStyle = inside ? sound.color || '#8b74ff' : 'rgba(255,255,255,0.18)';
    ctx.fillRect(x, mid - barHeight / 2, Math.max(0.8, barWidth - 0.2), barHeight);
  }

  // Fade-in and fade-out shape the volume, so show them where they act.
  const region = Math.max(1, endX - startX);
  const fadeInPx = Math.min(region, ((sound.fadeIn ?? 0) / 1000 / Math.max(0.01, playLength(sound))) * region);
  const fadeOutPx = Math.min(region, ((sound.fadeOut ?? 0) / 1000 / Math.max(0.01, playLength(sound))) * region);
  ctx.strokeStyle = 'rgba(233,237,246,0.5)';
  ctx.lineWidth = 1.5;
  if (fadeInPx > 1) {
    ctx.beginPath();
    ctx.moveTo(startX, top + usable);
    ctx.lineTo(startX + fadeInPx, top);
    ctx.stroke();
  }
  if (fadeOutPx > 1) {
    ctx.beginPath();
    ctx.moveTo(endX - fadeOutPx, top);
    ctx.lineTo(endX, top + usable);
    ctx.stroke();
  }

  ctx.fillStyle = sound.color || '#8b74ff';
  ctx.fillRect(startX, top, 2, usable);
  ctx.fillRect(endX - 2, top, 2, usable);

  ctx.fillStyle = 'rgba(61,220,151,0.95)';
  ctx.font = '600 9px "Segoe UI", system-ui';
  ctx.fillText('IN', Math.min(width - 16, Math.max(pad, startX + 4)), height - 3);
  const outLabel = 'OUT';
  ctx.fillText(outLabel, Math.min(width - 24, Math.max(pad, endX - 24)), height - 3);

  if (previewSoundId === sound.id) {
    const fraction = engine.previewFraction();
    if (fraction !== null) {
      const fractionX = pad + fraction * (width - pad * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(fractionX - 1, top, 2, usable);
    }
  }
}

export function deleteButton(sound: Sound, label = 'Delete'): HTMLButtonElement {
  const button = h('button', { class: 'btn del', text: label }) as HTMLButtonElement;
  let armed = false;
  let timer = 0;
  button.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      button.classList.add('armed');
      button.textContent = 'Click again to delete';
      timer = window.setTimeout(() => {
        armed = false;
        button.classList.remove('armed');
        button.textContent = label;
      }, 4000);
      return;
    }
    window.clearTimeout(timer);
    void deleteSound(sound);
  });
  return button;
}

export function loudnessLufs(sound: Sound): string {
  return sound.lufs === undefined ? 'Not measured' : `${sound.lufs.toFixed(1)} LUFS`;
}

export function loudnessPeak(sound: Sound): string {
  return sound.peak !== undefined && sound.peak > 0 ? `${(20 * Math.log10(sound.peak)).toFixed(1)} dBFS` : '—';
}

export async function undoDelete(token: string): Promise<void> {
  try {
    const result = await window.api.undoDelete(token);
    state.hotkeyFailures = result.hotkeyFailures;
    if (!result.restored.length) {
      toast('That delete can no longer be undone — the file is already in the Recycle Bin.', true);
      return;
    }
    for (const entry of result.restored) {
      const index = Math.min(entry.index, state.lib.sounds.length);
      state.lib.sounds.splice(index, 0, entry.sound);
      lastSent.sounds.set(entry.sound.id, JSON.stringify(entry.sound));
      state.missing.delete(entry.sound.id);
    }
    renderAll();
    toast(
      result.restored.length === 1
        ? `Restored “${result.restored[0].sound.name}”`
        : `Restored ${result.restored.length} sounds`,
    );
  } catch (err) {
    toast(`Could not undo: ${(err as Error).message}`, true);
  }
}

export async function deleteSound(sound: Sound): Promise<void> {
  let token: string | null = null;
  try {
    const result = await window.api.deleteSound(sound.id);
    state.hotkeyFailures = result.hotkeyFailures;
    token = result.token;
  } catch (err) {
    toast(`Could not delete "${sound.name}": ${(err as Error).message}`, true);
    return;
  }
  state.lib.sounds = state.lib.sounds.filter((entry) => entry.id !== sound.id);
  lastSent.sounds.delete(sound.id);
  state.missing.delete(sound.id);
  engine.forget(sound.id);
  peaks.delete(sound.id);
  if (state.editing === sound.id) {
    state.editing = null;
    state.capturing = null;
  }
  renderAll();
  toast(
    `Deleted “${sound.name}”`,
    false,
    token ? { label: 'Undo', run: () => void undoDelete(token as string) } : undefined,
  );
}
