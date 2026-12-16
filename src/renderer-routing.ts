import { $, CABLE_PRESENT_RE, CABLE_RE, boardSel, cableCheckBoardEl, cableCheckBoardMarkEl, cableCheckIconEl, cableCheckMicEl, cableCheckMicMarkEl, cableCheckStateEl, cableCreditEl, cableHelpTitleEl, cableInstallBtn, cableInstallStateEl, cableStep1El, cableStep2El, cableStep3El, closeToTrayCheck, duckAmountEl, duckAmountOut, duckCheck, duckHintEl, duckThresholdEl, duckThresholdOut, engine, h, isWindows, linkFormatEl, micMeterEl, micMeterFillEl, micSel, monitorSel, navRouteDotEl, openAtLoginCheck, panicBtn, recordPanelEl, routeDotEl, routeStatusDotEl, routeStatusPillEl, routeStatusTextEl, routeSummaryEl, routingState, save, settingsLibraryCountEl, showHotkeyBtn, sideCableDeviceEl, sideCableStateEl, sideMicStateEl, sortSel, state, syncVolumeControls, toast, ttsRateEl, ttsRateOut, warningEl } from './renderer-core.js';
import { fillRecordSources, updateRecordUi } from './renderer-recording.js';
import type { Settings } from './types.js';

// ------------------------------------------------------------------ devices

export function resolveId(kind: MediaDeviceKind, id: string, label: string): string {
  // "default" and "communications" are enumerateDevices pseudo-IDs. Web Audio's
  // setSinkId wants an empty string for the system default, so never persist those.
  const normalized = id === 'default' || id === 'communications' ? '' : id;
  if (!normalized) return '';
  const devices = state.devices.filter((device) => device.kind === kind && device.deviceId);
  if (!devices.length) return normalized;
  if (devices.some((device) => device.deviceId === normalized)) return normalized;
  if (label) {
    const byLabel = devices.find((device) => device.label === label);
    const byLabelId = byLabel?.deviceId;
    if (byLabelId && byLabelId !== 'default' && byLabelId !== 'communications') return byLabelId;
  }
  return '';
}

export function effectiveSettings(): Settings {
  const settings = state.lib.settings;
  const board = state.devices.find((d) => d.kind === 'audiooutput' && d.deviceId === resolveId('audiooutput', settings.boardDeviceId, settings.boardDeviceLabel));
  const monitor = state.devices.find((d) => d.kind === 'audiooutput' && d.deviceId === resolveId('audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel));
  const mic = state.devices.find((d) => d.kind === 'audioinput' && d.deviceId === resolveId('audioinput', settings.micDeviceId, settings.micDeviceLabel));
  return {
    ...settings,
    boardDeviceId: resolveId('audiooutput', settings.boardDeviceId, settings.boardDeviceLabel),
    boardDeviceLabel: board?.label ?? settings.boardDeviceLabel,
    monitorDeviceId: resolveId('audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel),
    monitorDeviceLabel: monitor?.label ?? settings.monitorDeviceLabel,
    micDeviceId: resolveId('audioinput', settings.micDeviceId, settings.micDeviceLabel),
    micDeviceLabel: mic?.label ?? settings.micDeviceLabel,
  };
}

export function adoptResolvedDevices(): void {
  const settings = state.lib.settings;
  const effective = effectiveSettings();
  let changed = false;
  const adopt = (
    idKey: 'boardDeviceId' | 'monitorDeviceId' | 'micDeviceId',
    labelKey: 'boardDeviceLabel' | 'monitorDeviceLabel' | 'micDeviceLabel',
  ): void => {
    if (settings[idKey] === 'default' || settings[idKey] === 'communications') {
      settings[idKey] = '';
      changed = true;
    }
    const id = effective[idKey];
    const label = effective[labelKey];
    if (!id) return;
    if (settings[idKey] !== id) {
      settings[idKey] = id;
      changed = true;
    }
    if (label && settings[labelKey] !== label) {
      settings[labelKey] = label;
      changed = true;
    }
  };
  adopt('boardDeviceId', 'boardDeviceLabel');
  adopt('monitorDeviceId', 'monitorDeviceLabel');
  adopt('micDeviceId', 'micDeviceLabel');
  if (changed) save();
}

/**
 * Windows gives a freshly installed cable a new id and, after the restart that
 * finishes the driver, a new name: "Speakers (VB-Audio Virtual Cable)" becomes
 * "CABLE Input (VB-Audio Virtual Cable)". When the saved soundboard device is
 * gone but it was a cable, keep the soundboard on the cable instead of falling
 * back to the system default.
 */
export function recoverCableOutput(): void {
  if (!isWindows || boardSel.value) return;
  if (!CABLE_PRESENT_RE.test(state.lib.settings.boardDeviceLabel ?? '')) return;
  const cable = cableOutput();
  if (!cable) return;
  state.lib.settings.boardDeviceId = cable.deviceId;
  state.lib.settings.boardDeviceLabel = cable.label;
  boardSel.value = cable.deviceId;
  save();
  toast(`Sidetone output → ${cable.label}`);
}

export function fillSelect(select: HTMLSelectElement, kind: MediaDeviceKind, id: string, label: string): void {
  const devices = state.devices.filter(
    (device) =>
      device.kind === kind &&
      device.deviceId &&
      device.deviceId !== 'default' &&
      device.deviceId !== 'communications',
  );
  select.replaceChildren();
  select.append(h('option', { value: '', text: kind === 'audioinput' ? 'System default microphone' : 'System default output' }));
  const seen = new Set<string>();
  for (const device of devices) {
    if (seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    select.append(h('option', { value: device.deviceId, text: device.label || 'Unnamed device' }));
  }
  select.value = resolveId(kind, id, label);
}

export function findCable(devices: MediaDeviceInfo[]): MediaDeviceInfo | undefined {
  return devices.find(
    (device) => device.kind === 'audiooutput' && device.deviceId && CABLE_RE.test(device.label),
  );
}

export function cableOutput(): MediaDeviceInfo | undefined {
  return findCable(state.devices);
}

export function selectCable(cable: MediaDeviceInfo): void {
  state.lib.settings.boardDeviceId = cable.deviceId;
  state.lib.settings.boardDeviceLabel = cable.label;
  boardSel.value = cable.deviceId;
  save();
  void applyRouting(true);
}

/**
 * Chromium lists a new PulseAudio sink a moment after pactl makes it, so the
 * list right after the call can still be empty. Poll the device list, then
 * refresh the panel once when the sink shows up.
 */
export async function refreshUntilCable(): Promise<MediaDeviceInfo | undefined> {
  const deadline = Date.now() + 3000;
  for (;;) {
    const cable = findCable(await navigator.mediaDevices.enumerateDevices());
    if (cable) {
      await refreshDevices();
      return cableOutput() ?? cable;
    }
    if (Date.now() >= deadline) return undefined;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

/**
 * The install button shows while no cable is present. After a Windows run it
 * stays away for this session: the vendor's setup removes a cable it finds, so a
 * second press would undo the first.
 */
export function updateCableCard(): void {
  const settings = state.lib.settings;
  const outputs = state.devices.filter((device) => device.kind === 'audiooutput');
  // Chromium can list the outputs without names while the page starts. Only
  // then, use the saved names: a cable that was removed must not keep the
  // install button hidden for good.
  const named = outputs.map((device) => device.label).filter(Boolean);
  const labels = named.length ? named : [settings.boardDeviceLabel, settings.monitorDeviceLabel];
  const present = labels.some((label) => (isWindows ? CABLE_PRESENT_RE : /soundboard/i).test(label));
  const onCable = present && CABLE_RE.test(boardSel.selectedOptions[0]?.text ?? '');
  const micName = isWindows ? 'CABLE Output' : 'Monitor of Soundboard';

  // Once the cable is there, the card moves on to the steps that are left.
  cableHelpTitleEl.textContent = present ? 'Cable ready' : 'First time with a cable?';
  if (present) {
    cableStep1El.textContent = onCable
      ? '1. Sounds go to your cable.'
      : '1. Press Use cable to pick your cable.';
    cableStep2El.textContent = `2. Set Discord's mic to ${micName}.`;
    cableStep3El.textContent = '3. Play a sound to test.';
  } else {
    cableStep1El.textContent = isWindows
      ? '1. Install VB-CABLE and reboot if it asks.'
      : '1. Press Create audio sink.';
    cableStep2El.textContent = '2. Pick your cable as the Sidetone output.';
    cableStep3El.textContent = `3. Set Discord's mic to ${micName}.`;
  }

  const show = !present && !routingState.cableDone;
  cableInstallBtn.hidden = !show;
  cableInstallBtn.textContent = isWindows ? 'Install VB-CABLE' : 'Create audio sink';
  // The vendor's licence asks for these two lines, including after the install.
  cableCreditEl.hidden = !isWindows;
  cableInstallBtn.disabled = routingState.cableBusy;
}

export async function installCable(): Promise<void> {
  if (routingState.cableBusy) return;
  routingState.cableBusy = true;
  cableInstallStateEl.hidden = false;
  cableInstallStateEl.textContent = isWindows ? 'Downloading VB-CABLE…' : 'Creating the Soundboard sink…';
  updateCableCard();
  try {
    if (!isWindows) {
      const made = await window.api.createCableSink();
      cableInstallStateEl.textContent = made.message;
      if (!made.ok) return;
      const sink = await refreshUntilCable();
      if (sink) {
        selectCable(sink);
        cableInstallStateEl.textContent = 'The Soundboard sink is ready and selected.';
      } else {
        // Chromium keeps an old device list if PulseAudio restarted under it.
        cableInstallStateEl.textContent = 'The Soundboard sink is ready. Restart Sidetone if it does not appear.';
      }
      return;
    }
    const result = await window.api.installVbCable();
    if (!result.ok) {
      cableInstallStateEl.textContent = result.message;
      return;
    }
    routingState.cableDone = true;
    await refreshDevices();
    const cable = cableOutput();
    if (!cable) {
      cableInstallStateEl.textContent = 'Restart Windows to finish the VB-CABLE install.';
      return;
    }
    selectCable(cable);
    cableInstallStateEl.textContent = "VB-CABLE is installed and selected. Set Discord's mic to CABLE Output.";
  } catch (err) {
    cableInstallStateEl.textContent = (err as Error).message;
  } finally {
    routingState.cableBusy = false;
    updateCableCard();
  }
}

export async function refreshDevices(): Promise<void> {
  try {
    state.devices = await navigator.mediaDevices.enumerateDevices();
  } catch (err) {
    state.devices = [];
    toast(`Could not list audio devices: ${(err as Error).message}`, true);
  }
  const settings = state.lib.settings;
  fillSelect(boardSel, 'audiooutput', settings.boardDeviceId, settings.boardDeviceLabel);
  fillSelect(monitorSel, 'audiooutput', settings.monitorDeviceId, settings.monitorDeviceLabel);
  fillSelect(micSel, 'audioinput', settings.micDeviceId, settings.micDeviceLabel);
  adoptResolvedDevices();
  recoverCableOutput();
  if (!recordPanelEl.hidden) fillRecordSources();
  await engine.applySinks(effectiveSettings());
  updateRouteSummary();
  updateWarning();
}

export function updateRouteSummary(): void {
  const settings = state.lib.settings;
  const boardName = boardSel.selectedOptions[0]?.text ?? 'System default';
  const monitorName = monitorSel.selectedOptions[0]?.text ?? 'System default';
  const parts = [`Sounds → ${boardName}`, `You → ${monitorName}`];
  if (settings.micPassthrough) parts.push('mic through');
  routeSummaryEl.textContent = parts.join('  ·  ');
  const selectedOutput = boardSel.value;
  const cable = !!selectedOutput && CABLE_RE.test(boardName);
  routeDotEl.classList.toggle('ok', cable);
  navRouteDotEl.classList.toggle('ok', cable);
  routeStatusDotEl.classList.toggle('ok', cable);
  routeStatusPillEl.classList.toggle('ok', cable);
  routeStatusTextEl.textContent = cable ? 'Cable connected' : state.devices.length ? 'No cable selected' : 'Checking devices…';

  // The sidebar card reports what is actually selected, not a guess.
  sideCableStateEl.textContent = cable ? 'Cable connected' : selectedOutput ? 'Output selected' : 'System default output';
  const sideDetail = selectedOutput ? boardName : 'Pick a virtual cable';
  sideCableDeviceEl.textContent = sideDetail;
  sideCableDeviceEl.title = sideDetail;

  cableCheckStateEl.textContent = cable ? 'Looks good' : 'Needs a cable';
  cableCheckIconEl.textContent = cable ? '✓' : '!';
  cableCheckIconEl.classList.toggle('successIcon', cable);
  cableCheckIconEl.classList.toggle('warnIcon', !cable);
  cableCheckBoardMarkEl.textContent = cable ? '✓' : '•';
  cableCheckBoardEl.textContent = cable
    ? `Sidetone output → ${boardName}`
    : `Sidetone output → ${boardName} (pick your cable)`;
  cableCheckMicMarkEl.textContent = settings.micPassthrough ? '✓' : '•';
  cableCheckMicEl.textContent = settings.micPassthrough
    ? 'Mic passthrough → on'
    : 'Mic stays on your own microphone only';

  updateCableCard();

  settingsLibraryCountEl.textContent = `${state.lib.sounds.length} sound${state.lib.sounds.length === 1 ? '' : 's'}`;
}

export function updateWarning(): void {
  const boardName = boardSel.selectedOptions[0]?.text ?? '';
  const problems: string[] = [];

  if (!engine.supportsSinkSelection) {
    problems.push('This Chromium build cannot select audio outputs, so everything plays on your system default device.');
  }
  if (!boardSel.value) {
    problems.push('The soundboard is on your system default output — most voice-chat apps will not hear it. Pick your virtual cable as the Sidetone output.');
  } else if (!CABLE_RE.test(boardName)) {
    problems.push(`Sounds and mic are being sent to "${boardName}". If that is a speaker, use headphones to avoid feedback; if it is a cable, you are all set.`);
  }

  warningEl.hidden = problems.length === 0;
  warningEl.textContent = problems.join(' ');
}

export async function applyRouting(restartMic = false): Promise<void> {
  const effective = effectiveSettings();
  await engine.applySinks(effective);
  engine.setLevels(effective);
  if (state.lib.settings.micPassthrough && restartMic) {
    const result = await engine.startMic(effective.micDeviceId);
    if (result === 'failed') handleMicLost();
  }
  updateRouteSummary();
  updateWarning();
}

export async function enableMic(): Promise<void> {
  engine.setLevels(effectiveSettings());
  const result = await engine.startMic(effectiveSettings().micDeviceId);
  if (result === 'superseded') return;
  state.lib.settings.micPassthrough = result === 'started';
  ($<HTMLInputElement>('chkPassthrough')).checked = state.lib.settings.micPassthrough;
  save();
  refreshControls();
  updateWarning();
}

export async function disableMic(): Promise<void> {
  engine.stopMic();
  state.lib.settings.micPassthrough = false;
  save();
  refreshControls();
  updateWarning();
}

/** Cancel pending device work after a profile or backup restore. */
export function resetRoutingTransient(): void {
  if (routingState.deviceChangeTimer !== null) {
    window.clearTimeout(routingState.deviceChangeTimer);
    routingState.deviceChangeTimer = null;
  }
  routingState.lastSideMic = '';
}

export function handleMicLost(): void {
  if (!state.lib.settings.micPassthrough) return;
  engine.stopMic();
  state.lib.settings.micPassthrough = false;
  $<HTMLInputElement>('chkPassthrough').checked = false;
  save();
  refreshControls();
  updateWarning();
  toast('Microphone disconnected — passthrough is off. Pick a device and enable it again.', true);
}

export async function handleDeviceChange(): Promise<void> {
  if (routingState.deviceChangeTimer !== null) window.clearTimeout(routingState.deviceChangeTimer);
  routingState.deviceChangeTimer = window.setTimeout(() => {
    routingState.deviceChangeTimer = null;
    void (async () => {
      const beforeMic = effectiveSettings().micDeviceId;
      await refreshDevices();
      const afterMic = effectiveSettings().micDeviceId;
      if (state.lib.settings.micPassthrough) {
        // Only touch the mic stream when the microphone actually changed or died;
        // an output being plugged in used to cause a pointless mic dropout.
        if (afterMic !== beforeMic || !engine.micRunning) {
          const result = await engine.startMic(afterMic);
          if (result === 'failed') {
            handleMicLost();
            return;
          }
          if (result === 'superseded') return;
        }
      }
      await applyRouting(false);
    })();
  }, 600);
}

export function renderSideMic(rawLevel: number, active: boolean): void {
  let label = 'Mic off';
  if (active) {
    const db = Math.max(-60, Math.min(0, Math.round(20 * Math.log10(Math.max(rawLevel, 0.000001)))));
    label = `Mic ${db < 0 ? `−${Math.abs(db)}` : '0'} dB`;
  }
  if (label === routingState.lastSideMic) return;
  routingState.lastSideMic = label;
  sideMicStateEl.textContent = label;
  sideMicStateEl.classList.toggle('on', active);
}

export function pumpMicMeter(): void {
  const active = state.lib.settings.micPassthrough && engine.micRunning;
  micMeterEl.classList.toggle('off', !active);
  const raw = engine.getMicLevel();
  renderSideMic(raw, active);
  const level = active ? Math.min(1, Math.sqrt(raw) * 2.4) : 0;
  micMeterFillEl.style.width = `${Math.round(level * 100)}%`;
  window.requestAnimationFrame(pumpMicMeter);
}

export function refreshControls(): void {
  const settings = state.lib.settings;
  $<HTMLInputElement>('chkPassthrough').checked = settings.micPassthrough;
  $<HTMLInputElement>('chkDuck').checked = settings.duckSounds;
  $<HTMLInputElement>('chkLocal').checked = settings.localMonitor;
  syncVolumeControls(settings);
  ttsRateEl.value = String(settings.ttsRate);
  ttsRateOut.textContent = ttsRateEl.value;
  sortSel.value = settings.sortBy;
  linkFormatEl.value = settings.linkFormat;
  duckCheck.checked = settings.duckSounds;
  duckCheck.disabled = !settings.micPassthrough;
  const duckAdjustable = settings.micPassthrough && settings.duckSounds;
  duckThresholdEl.disabled = !duckAdjustable;
  duckAmountEl.disabled = !duckAdjustable;
  duckThresholdEl.value = String(Math.round(settings.duckThreshold));
  duckThresholdOut.textContent = `${Math.round(settings.duckThreshold)} dB`;
  const duckPercent = Math.round(settings.duckAmount * 100);
  duckAmountEl.value = String(duckPercent);
  duckAmountOut.textContent = `${duckPercent}%`;
  duckHintEl.textContent = !settings.micPassthrough
    ? 'Enable mic passthrough above to use ducking.'
    : settings.duckSounds
      ? 'Sounds drop when your mic passes the threshold, and return 6 dB below it.'
      : 'Tick “Lower sounds while I’m talking” to use ducking.';
  panicBtn.textContent = state.capturingPanic ? 'Press keys…' : settings.panicHotkey || 'None';
  panicBtn.classList.toggle('recording', state.capturingPanic);
  showHotkeyBtn.textContent = state.capturingShow ? 'Press keys…' : settings.showHotkey || 'None';
  showHotkeyBtn.classList.toggle('recording', state.capturingShow);
  closeToTrayCheck.checked = settings.closeToTray;
  openAtLoginCheck.checked = settings.openAtLogin;
  updateRecordUi();
  updateRouteSummary();
}