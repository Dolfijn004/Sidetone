import { editorEl, formatClock, h, isWindows, recordBarEl, recordBarSourceEl, recordChannelEl, recordGoBtn, recordHotkeyBtn, recordHotkeyClearBtn, recordPanelEl, recordSourceEl, recordSourceHintEl, recordStatusEl, recordTimeEl, save, state, stopCapture, toast } from './renderer-core.js';
import { closePanelsExcept, openEditor } from './renderer-editor.js';
import { adoptSound, renderAll } from './renderer-library.js';
import { cleanIpcError, formatBytes } from './renderer-link.js';
import { refreshControls, refreshDevices } from './renderer-routing.js';
import { fillDuration } from './renderer.js';
import type { RecordChannel } from './types.js';

// ---------------------------------------------------------------- recording

export type RecordingState = {
  active: boolean;
  starting: boolean;
  stream: MediaStream | null;
  rawStream: MediaStream | null;
  channelContext: AudioContext | null;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  startedAt: number;
  timer: number | null;
  sourceLabel: string;
  channelLabel: string;
};

export const recording: RecordingState = {
  active: false,
  starting: false,
  stream: null,
  rawStream: null,
  channelContext: null,
  recorder: null,
  chunks: [],
  startedAt: 0,
  timer: null,
  sourceLabel: '',
  channelLabel: 'Both channels',
};

export function recordingSourceLabel(source: string): string {
  if (source === '__system') return 'System audio';
  const device = state.devices.find((entry) => entry.kind === 'audioinput' && entry.deviceId === source);
  return device?.label || (source ? 'Audio input' : 'System default input');
}

export function recordingChannelLabel(channel: RecordChannel): string {
  if (channel === 'left') return 'Left channel';
  if (channel === 'right') return 'Right channel';
  return 'Both channels';
}

export function currentRecordChannel(): RecordChannel {
  if (recordPanelEl.hidden) return state.lib.settings.recordChannel;
  return recordChannelEl.value === 'left' || recordChannelEl.value === 'right' ? recordChannelEl.value : 'both';
}

/** Route one side of a stereo input into a separate stream for MediaRecorder. */
export async function isolateRecordingChannel(
  raw: MediaStream,
  channel: RecordChannel,
): Promise<{ stream: MediaStream; context: AudioContext | null; label: string }> {
  if (channel === 'both') return { stream: raw, context: null, label: 'Both channels' };
  const track = raw.getAudioTracks()[0];
  const channelCount = track?.getSettings().channelCount ?? 0;
  if (channelCount === 1) {
    toast('That source is mono; recording both channels instead.', true);
    return { stream: raw, context: null, label: 'Both channels (mono source)' };
  }
  const context = new AudioContext();
  try {
    const source = context.createMediaStreamSource(raw);
    const splitter = context.createChannelSplitter(2);
    const destination = context.createMediaStreamDestination();
    source.connect(splitter);
    splitter.connect(destination, channel === 'left' ? 0 : 1);
    await context.resume();
    return {
      stream: destination.stream,
      context,
      label: recordingChannelLabel(channel),
    };
  } catch (err) {
    await context.close().catch(() => undefined);
    throw err;
  }
}

export function fillRecordSources(): void {
  const current = state.lib.settings.recordSourceId;
  const inputs = state.devices.filter(
    (device) =>
      device.kind === 'audioinput' &&
      device.deviceId &&
      device.deviceId !== 'default' &&
      device.deviceId !== 'communications',
  );
  const options: [string, string][] = [['', 'System default input']];
  for (const device of inputs) options.push([device.deviceId, device.label || 'Unnamed input']);
  // Chromium captures the computer's own output on Windows only. On Linux the
  // PulseAudio/PipeWire "Monitor of …" input does the same job.
  if (isWindows) options.push(['__system', 'System audio (what you hear)']);
  recordSourceEl.replaceChildren(...options.map(([value, label]) => h('option', { value, text: label })));
  recordSourceEl.value = options.some(([value]) => value === current) ? current : '';
  recordChannelEl.value =
    state.lib.settings.recordChannel === 'left' || state.lib.settings.recordChannel === 'right'
      ? state.lib.settings.recordChannel
      : 'both';
  const labelsHidden = inputs.length > 0 && inputs.every((device) => !device.label);
  recordSourceHintEl.textContent = labelsHidden
    ? 'Device names are hidden until you grant microphone access under Audio routing.'
    : recordSourceEl.value === '__system'
      ? 'Captures everything this computer plays, including the soundboard.'
      : !isWindows && !inputs.some((device) => /monitor/i.test(device.label))
        ? 'To record system audio on Linux, load a monitor source: pactl load-module module-null-sink sink_name=Soundboard, then pick “Monitor of Soundboard”.'
        : '';
}

export function rememberRecordSource(): void {
  state.lib.settings.recordSourceId = recordSourceEl.value;
  state.lib.settings.recordSourceLabel = recordSourceEl.selectedOptions[0]?.text ?? '';
  recordSourceHintEl.textContent =
    recordSourceEl.value === '__system'
      ? 'Captures everything this computer plays, including the soundboard.'
      : '';
  save();
}

export function rememberRecordChannel(): void {
  state.lib.settings.recordChannel = currentRecordChannel();
  save();
}

export function updateRecordUi(): void {
  recordHotkeyBtn.textContent = state.capturingRecord ? 'Press keys…' : state.lib.settings.recordHotkey || 'None';
  recordHotkeyBtn.classList.toggle('recording', state.capturingRecord);
  recordGoBtn.textContent = recording.active ? '■ Stop recording' : recording.starting ? 'Starting…' : '● Start recording';
  recordGoBtn.disabled = recording.starting;
  recordGoBtn.classList.toggle('danger', recording.active);
  recordGoBtn.classList.toggle('primary', !recording.active);
  recordSourceEl.disabled = recording.active || recording.starting;
  recordChannelEl.disabled = recording.active || recording.starting;
  recordHotkeyBtn.disabled = recording.active || recording.starting;
  recordHotkeyClearBtn.disabled = recording.active || recording.starting;
  recordBarSourceEl.textContent = recording.active
    ? `${recording.sourceLabel} · ${recording.channelLabel}`
    : '';
}

export async function openRecord(): Promise<void> {
  closePanelsExcept('record');
  recordPanelEl.hidden = false;
  fillRecordSources();
  updateRecordUi();
  recordStatusEl.textContent = recording.active ? 'Recording…' : '';
  await refreshDevices();
  fillRecordSources();
  updateRecordUi();
}

export function closeRecord(): void {
  recordPanelEl.hidden = true;
  if (state.capturingRecord) {
    stopCapture();
    refreshControls();
  }
}

export function startRecordClock(): void {
  if (recording.timer !== null) window.clearInterval(recording.timer);
  const tick = (): void => {
    if (!recording.active) return;
    const elapsed = (Date.now() - recording.startedAt) / 1000;
    recordTimeEl.textContent = formatClock(elapsed);
    if (!recordPanelEl.hidden) recordStatusEl.textContent = `Recording… ${formatClock(elapsed)}`;
  };
  tick();
  recording.timer = window.setInterval(tick, 250);
}

export function stopRecordClock(): void {
  if (recording.timer === null) return;
  window.clearInterval(recording.timer);
  recording.timer = null;
}

/** Clear the recording session, including any open streams and clock. */
export function resetRecording(): void {
  recording.active = false;
  recording.starting = false;
  recording.stream = null;
  recording.rawStream = null;
  recording.channelContext = null;
  recording.recorder = null;
  recording.chunks = [];
  recording.startedAt = 0;
  recording.sourceLabel = '';
  recording.channelLabel = 'Both channels';
  stopRecordClock();
}

export async function startRecording(): Promise<void> {
  if (recording.active || recording.starting) return;
  stopCapture();
  recording.starting = true;
  updateRecordUi();
  recordStatusEl.textContent = 'Starting…';
  let stream: MediaStream | null = null;
  let rawStream: MediaStream | null = null;
  let channelContext: AudioContext | null = null;
  try {
    const requested = recordPanelEl.hidden ? state.lib.settings.recordSourceId : recordSourceEl.value;
    let source = requested;
    if (source === '__system') {
      if (navigator.userActivation && !navigator.userActivation.isActive) {
        void openRecord();
        throw new Error(
          'System audio needs one click to start. Press “Start recording” in the Record panel; the global hotkey works with microphones and other inputs.',
        );
      }
      stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      for (const track of stream.getVideoTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
    } else {
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: source ? { ...baseAudio, deviceId: { exact: source } } : baseAudio,
          video: false,
        });
      } catch (err) {
        if (!source) throw err;
        stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio, video: false });
        source = '';
        toast('That input was unavailable; recording from the system default instead.', true);
      }
    }
    if (!stream.getAudioTracks().length) throw new Error('That source has no audio.');

    rawStream = stream;
    const channel = currentRecordChannel();
    const isolated = await isolateRecordingChannel(rawStream, channel);
    stream = isolated.stream;
    channelContext = isolated.context;

    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recording.stream = stream;
    recording.rawStream = rawStream;
    recording.channelContext = channelContext;
    recording.recorder = recorder;
    recording.chunks = [];
    recording.startedAt = Date.now();
    recording.sourceLabel = recordingSourceLabel(source);
    recording.channelLabel = isolated.label;
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size) recording.chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => finishRecording(recorder.mimeType));
    recorder.addEventListener('error', () => {
      toast('The recorder stopped unexpectedly.', true);
      stopRecording();
    });
    recorder.start(250);

    recording.active = true;
    recording.starting = false;
    recordBarEl.hidden = false;
    recordTimeEl.textContent = '0:00';
    startRecordClock();
    updateRecordUi();
    recordStatusEl.textContent = 'Recording… press the hotkey again or Stop when done.';
    if (!recordPanelEl.hidden) {
      recordSourceEl.value = source;
      recordChannelEl.value = channel;
    }
    const shortcut = state.lib.settings.recordHotkey;
    toast(
      `Recording from ${recording.sourceLabel} (${recording.channelLabel})${shortcut ? ` — press ${shortcut} to finish` : ' — press Stop when done'}.`,
    );
  } catch (err) {
    stream?.getTracks().forEach((track) => track.stop());
    rawStream?.getTracks().forEach((track) => track.stop());
    if (channelContext) void channelContext.close().catch(() => undefined);
    resetRecording();
    recordStatusEl.textContent = '';
    updateRecordUi();
    toast(`Could not start recording: ${(err as Error).message}`, true);
  }
}

export function stopRecording(): void {
  const recorder = recording.recorder;
  if (!recorder || recorder.state === 'inactive') return;
  recordStatusEl.textContent = 'Stopping…';
  recorder.stop();
}

export function finishRecording(mimeType: string): void {
  const stream = recording.stream;
  const rawStream = recording.rawStream;
  const channelContext = recording.channelContext;
  const chunks = recording.chunks;
  const duration = Math.max(0.1, (Date.now() - recording.startedAt) / 1000);
  resetRecording();
  stream?.getTracks().forEach((track) => track.stop());
  rawStream?.getTracks().forEach((track) => track.stop());
  if (channelContext) void channelContext.close().catch(() => undefined);
  recordBarEl.hidden = true;
  updateRecordUi();
  void window.api.showWindow().catch(() => undefined);

  const type = mimeType || chunks[0]?.type || 'audio/webm';
  const blob = new Blob(chunks, { type });
  if (blob.size < 512) {
    recordStatusEl.textContent = 'That recording was empty.';
    toast('The recording was empty — check the selected source.', true);
    return;
  }
  const extension: 'ogg' | 'webm' = type.includes('ogg') ? 'ogg' : 'webm';
  recordStatusEl.textContent = `Recorded ${formatClock(duration)} — name it and save.`;
  openRecordingSaveDialog(blob, duration, extension);
}

export function defaultRecordingName(): string {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `Recording ${time}`;
}

export function openRecordingSaveDialog(blob: Blob, duration: number, extension: 'webm' | 'ogg'): void {
  const url = URL.createObjectURL(blob);
  const dialog = h('dialog', { class: 'confirmDialog recordDialog', 'aria-label': 'Save recording' });
  const title = h('h2', { text: 'Save recording' });
  const meta = h('div', { class: 'recordMeta', text: `${formatClock(duration)} · ${formatBytes(blob.size)}` });
  const audio = h('audio', { class: 'recordPreview', controls: '', src: url }) as HTMLAudioElement;
  const nameInput = h('input', {
    class: 'edInput',
    value: defaultRecordingName(),
    maxlength: '80',
    'aria-label': 'Recording name',
  }) as HTMLInputElement;
  const sceneSelect = h('select', { class: 'edSelect', 'aria-label': 'Recording collection' }) as HTMLSelectElement;
  sceneSelect.append(h('option', { value: '', text: 'Unsorted' }));
  for (const scene of state.lib.scenes) sceneSelect.append(h('option', { value: scene, text: scene }));
  sceneSelect.append(h('option', { value: '__new', text: 'New collection…' }));
  if (state.scene !== 'all' && state.scene !== 'favorites' && state.lib.scenes.includes(state.scene)) {
    sceneSelect.value = state.scene;
  }
  const newScene = h('input', {
    class: 'edInput',
    placeholder: 'New collection name',
    maxlength: '24',
    hidden: true,
  }) as HTMLInputElement;
  sceneSelect.addEventListener('change', () => {
    newScene.hidden = sceneSelect.value !== '__new';
    if (!newScene.hidden) newScene.focus();
  });

  const actions = h('div', { class: 'confirmActions' });
  const discard = h('button', { class: 'btn ghost', text: 'Discard' });
  const saveBtn = h('button', { class: 'btn primary', text: 'Save and edit' });
  let closed = false;
  let saving = false;
  const cleanup = (): void => {
    if (closed) return;
    closed = true;
    URL.revokeObjectURL(url);
    dialog.remove();
  };
  discard.addEventListener('click', () => dialog.close('discard'));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && !saving) dialog.close('discard');
  });
  dialog.addEventListener('cancel', (event) => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener('close', cleanup, { once: true });
  saveBtn.addEventListener('click', () => {
    void (async () => {
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.focus();
        return;
      }
      let scene = sceneSelect.value === '__new' ? newScene.value.trim() : sceneSelect.value;
      if (sceneSelect.value === '__new' && !scene) {
        newScene.focus();
        return;
      }
      if (/^(all|favorites)$/i.test(scene)) {
        toast('“All” and “Favorites” are reserved names.', true);
        newScene.focus();
        return;
      }
      scene = state.lib.scenes.find((entry) => entry.toLowerCase() === scene.toLowerCase()) ?? scene;
      saving = true;
      saveBtn.disabled = true;
      discard.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const data = new Uint8Array(await blob.arrayBuffer());
        const sound = await window.api.saveRecording({ name, scene, extension, data });
        if (scene && !state.lib.scenes.some((entry) => entry.toLowerCase() === scene.toLowerCase())) {
          state.lib.scenes.push(scene);
        }
        dialog.close('saved');
        adoptSound(sound);
        renderAll();
        void fillDuration(sound);
        save();
        closeRecord();
        openEditor(sound.id);
        window.setTimeout(() => {
          const input = editorEl.querySelector<HTMLInputElement>('.edName');
          input?.focus();
          input?.select();
        }, 0);
        toast(`Saved recording “${sound.name}”`);
      } catch (err) {
        saving = false;
        saveBtn.disabled = false;
        discard.disabled = false;
        saveBtn.textContent = 'Save and edit';
        toast(`Could not save the recording: ${cleanIpcError(err)}`, true);
      }
    })();
  });

  actions.append(discard, saveBtn);
  dialog.append(
    title,
    meta,
    audio,
    h('div', { class: 'edRow' }, h('label', { text: 'Name' }), nameInput),
    h('div', { class: 'edRow' }, h('label', { text: 'Collection' }), sceneSelect, newScene),
    actions,
  );
  document.body.append(dialog);
  dialog.showModal();
  nameInput.focus();
  nameInput.select();
}

export function toggleRecording(): void {
  if (recording.active) {
    stopRecording();
    return;
  }
  if (recording.starting || document.querySelector('dialog.recordDialog')) return;
  void startRecording();
}
