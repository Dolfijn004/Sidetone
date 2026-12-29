import { mountDeck } from './deck.js';
import { $, AUDIO_EXT, TTS_LINUX_HINT, addCloseBtn, addDialogEl, addFilesBtn, addLibraryBtn, addLinkBtn, addRecordBtn, backupAutoFolderBtn, backupCloseBtn, backupFolderBtn, backupPanelEl, backupsBtn, boardSel, bulkCollectionEl, cableInstallBtn, cableInstallStateEl, cableSiteBtn, clearLibraryCaches, clearSelectionBtn, closeAddDialog, closeToTrayCheck, copyDiagnostics, deckState, deleteSelectedBtn, dropZoneEl, diagnosticsBtn, duckAmountEl, duckAmountOut, duckCheck, duckThresholdEl, duckThresholdOut, engine, exportBtn, exportSelectedBtn, favoriteSelectedBtn, filterState, flushOnUnload, importBtn, isTyping, isWindows, libraryState, linkDoneButton, linkFormatEl, linkPanelEl, linkStatusEl, linkUrlEl, markLibrarySynced, micSel, micTransportCheck, monitorSel, navDeckEl, navExtensionsEl, navRoutingEl, navSettingsEl, navSoundsEl, newCollectionBtn, openAddDialog, openAtLoginCheck, openLogBtn, packCancelBtn, packCloseBtn, packImportBtn, packModeEl, packNewCollectionEl, packPanelEl, packTargetEl, packTargetRowEl, panicBtn, panicClearBtn, profileBackupBtn, profileCancelBtn, profileCloseBtn, profilePanelEl, profileRestoreBtn, profileRestoreGoBtn, recordBarStopBtn, recordChannelEl, recordCloseBtn, recordGoBtn, recordHotkeyBtn, recordHotkeyClearBtn, recordPanelEl, recordRefreshBtn, recordSourceEl, renderUpdateState, routeMasterVolumeEl, routeMicVolumeEl, routeSoundsVolumeEl, routingState, save, saveState, searchInput, selectBtn, selectionState, setView, showHotkeyBtn, showHotkeyClearBtn, sideRecordBtn, sideStopBtn, sideVoicesEl, sortSel, soundsVolumeEl, sourceBtn, state, stopCapture, syncVolumeControls, tagSelectedBtn, toast, ttsPanelEl, ttsRateEl, ttsRateOut, ttsTextEl, ttsVoiceEl, update, updateActionBtn, viewHooks, voicesEl } from './renderer-core.js';
import { dropFileKind, isExternalFileDrag } from './drop-import.js';
import { dismissExtensionDialog, initExtensionsView, refreshExtensions } from './renderer-extensions.js';
import { closeEditor, focusEditorHotkey, recordEditorHotkey, redrawEditorWave, redoEditor, renderEditor, toggleEditorPreview, trapEditorTab, undoEditor } from './renderer-editor.js';
import { bindFilterControls, dismissFilterMenu } from './renderer-filter.js';
import { adoptSound, beginNewCollection, fillDuration, moveByOffset, refreshPadColors, renderAll, renderGrid, renderScenes, renderStatus, resetLibraryInteraction, sortList, startDeckCopy, trigger, visibleSounds } from './renderer-library.js';
import { cancelLink, cleanIpcError, clearLinkPreview, closeLink, downloadLink, inspectLink, openLink, setSpotifySelection, updateDownloader } from './renderer-link.js';
import { closeRecord, fillRecordSources, openRecord, recording, rememberRecordChannel, rememberRecordSource, startRecording, stopRecording, toggleRecording } from './renderer-recording.js';
import { applyRouting, cableOutput, disableMic, effectiveSettings, enableMic, handleDeviceChange, handleMicLost, installCable, pumpMicMeter, refreshControls, refreshDevices, selectCable, updateWarning } from './renderer-routing.js';
import { assignHotkey, deleteSelected, favoriteSelected, globalHotkeyOwner, moveSelectedToCollection, resetBulkDelete, setSelecting, soundHotkeyOwner, toAccelerator, visibleSelectedIds } from './renderer-selection.js';
import { closeBackup, closePack, closeProfile, exportLibrary, exportProfile, inspectLibraryPack, inspectProfile, openBackups, runPackImport, runProfileRestore } from './renderer-sharing.js';
import { dismissTagDialog, openTagEditor } from './renderer-tags.js';
import { closeTts, loadTtsVoices, openTts, saveSpeak, speak } from './renderer-tts.js';
import { bindWhatsNew, dismissWhatsNew, startWhatsNew } from './renderer-whats-new.js';
import { applyExternalSettings, initThemeUi } from './renderer-theme.js';
import { defaultSettings } from './types.js';
import type { ImportResult, LinkFormat, SortBy } from './types.js';

// ------------------------------------------------------------------- events

/** Space plays or pauses the editor preview unless the focus is in a field that needs the key. */
function allowsEditorSpace(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node || !node.tagName) return true;
  if (node.isContentEditable) return false;
  const tag = node.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return false;
  if (tag === 'INPUT') return (node as HTMLInputElement).type === 'range';
  return true;
}

/** Text fields keep their own undo; sliders, checkboxes, colour pickers and buttons do not. */
function usesNativeUndo(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node || !node.tagName) return false;
  if (node.isContentEditable || node.tagName === 'TEXTAREA') return true;
  if (node.tagName !== 'INPUT') return false;
  const type = (node as HTMLInputElement).type;
  return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'color' && type !== 'file';
}

const dropState = { fileDragDepth: 0 };

function internalDragActive(): boolean {
  return Boolean(libraryState.dragging || libraryState.draggingScene);
}

function resetDropUi(): void {
  dropState.fileDragDepth = 0;
  dropZoneEl.hidden = true;
}

function resetDragUi(): void {
  resetDropUi();
  resetLibraryInteraction();
}

function showDropZone(): void {
  dropZoneEl.hidden = false;
}

function bindWindowBar(): void {
  const minBtn = $<HTMLButtonElement>('btnWinMin');
  const maxBtn = $<HTMLButtonElement>('btnWinMax');
  const closeBtn = $<HTMLButtonElement>('btnWinClose');
  const bar = $<HTMLElement>('windowBar');
  const setMaxState = (maximized: boolean): void => {
    if (!maxBtn) return;
    maxBtn.classList.toggle('maximized', maximized);
    maxBtn.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
    maxBtn.title = maximized ? 'Restore' : 'Maximize';
  };
  minBtn?.addEventListener('click', () => {
    if (typeof window.api.windowMinimize === 'function') void window.api.windowMinimize();
  });
  maxBtn?.addEventListener('click', () => {
    if (typeof window.api.windowToggleMaximize !== 'function') return;
    void window.api
      .windowToggleMaximize()
      .then((maximized) => setMaxState(maximized === true))
      .catch(() => undefined);
  });
  closeBtn?.addEventListener('click', () => {
    if (typeof window.api.windowClose === 'function') void window.api.windowClose();
  });
  bar?.addEventListener('dblclick', (event) => {
    const target = event.target as HTMLElement | null;
    if (target && typeof target.closest === 'function') {
      if (target.closest('button, input, select, textarea, a, .pageActions, .windowControls')) return;
    }
    if (typeof window.api.windowToggleMaximize !== 'function') return;
    void window.api
      .windowToggleMaximize()
      .then((maximized) => setMaxState(maximized === true))
      .catch(() => undefined);
  });
  if (typeof window.api.onWindowMaximized === 'function') {
    window.api.onWindowMaximized((maximized) => setMaxState(maximized === true));
  }
  if (typeof window.api.isWindowMaximized === 'function') {
    void window.api
      .isWindowMaximized()
      .then((maximized) => setMaxState(maximized === true))
      .catch(() => undefined);
  }
}

export function bindEvents(): void {
  bindWindowBar();
  viewHooks.padColors = refreshPadColors;
  navSoundsEl.addEventListener('click', () => setView('sounds'));
  navDeckEl.addEventListener('click', () => setView('deck'));
  navRoutingEl.addEventListener('click', () => setView('routing'));
  navExtensionsEl.addEventListener('click', () => setView('extensions'));
  navSettingsEl.addEventListener('click', () => setView('settings'));
  initExtensionsView();

  $<HTMLButtonElement>('btnAdd').addEventListener('click', openAddDialog);
  addCloseBtn.addEventListener('click', closeAddDialog);
  addDialogEl.addEventListener('click', (event) => {
    if (event.target === addDialogEl) closeAddDialog();
  });
  addFilesBtn.addEventListener('click', () => {
    closeAddDialog();
    void importViaDialog();
  });
  addLinkBtn.addEventListener('click', () => {
    closeAddDialog();
    openLink();
  });
  addLibraryBtn.addEventListener('click', () => {
    closeAddDialog();
    void inspectLibraryPack();
  });
  addRecordBtn.addEventListener('click', () => {
    closeAddDialog();
    void openRecord();
  });

  sideStopBtn.addEventListener('click', () => void engine.stopAll());

  newCollectionBtn.addEventListener('click', beginNewCollection);
  selectBtn.addEventListener('click', () => setSelecting(!state.selecting));
  clearSelectionBtn.addEventListener('click', () => setSelecting(false));
  exportSelectedBtn.addEventListener('click', () => {
    const ids = visibleSelectedIds();
    if (!ids.length) return;
    void exportLibrary(ids);
  });
  favoriteSelectedBtn.addEventListener('click', favoriteSelected);
  tagSelectedBtn.addEventListener('click', () => {
    const ids = visibleSelectedIds();
    if (ids.length) openTagEditor(ids, tagSelectedBtn);
  });
  libraryState.openTagEditor = openTagEditor;
  bulkCollectionEl.addEventListener('change', () => {
    const target = bulkCollectionEl.value;
    bulkCollectionEl.value = '';
    if (!target || !state.selected.size) return;
    moveSelectedToCollection(target === '__unsorted' ? '' : target);
  });
  deleteSelectedBtn.addEventListener('click', () => {
    if (!state.selected.size) return;
    if (!selectionState.armed) {
      selectionState.armed = true;
      deleteSelectedBtn.textContent = `Confirm: move ${state.selected.size} to Recycle Bin`;
      selectionState.timer = window.setTimeout(resetBulkDelete, 4000);
      return;
    }
    void deleteSelected();
  });

  panicBtn.addEventListener('click', () => {
    const next = !state.capturingPanic;
    stopCapture();
    state.capturingPanic = next;
    refreshControls();
  });
  showHotkeyBtn.addEventListener('click', () => {
    const next = !state.capturingShow;
    stopCapture();
    state.capturingShow = next;
    refreshControls();
  });
  showHotkeyClearBtn.addEventListener('click', () => {
    state.lib.settings.showHotkey = '';
    stopCapture();
    save();
    refreshControls();
  });
  closeToTrayCheck.addEventListener('change', () => {
    state.lib.settings.closeToTray = closeToTrayCheck.checked;
    save();
  });
  openAtLoginCheck.addEventListener('change', () => {
    state.lib.settings.openAtLogin = openAtLoginCheck.checked;
    save();
  });
  updateActionBtn.addEventListener('click', () => {
    if (!update.state) return;
    const action = update.state;
    void (async () => {
      try {
        if (action.status === 'available') await window.api.downloadUpdate();
        else if (action.status === 'ready') {
          updateActionBtn.disabled = true;
          updateActionBtn.textContent = 'Restarting…';
          try {
            await window.api.installUpdate();
          } finally {
            if (update.state) renderUpdateState(update.state);
          }
        } else await window.api.checkForUpdates();
      } catch (err) {
        toast(`Update failed: ${(err as Error).message}`, true);
      }
    })();
  });

  bindWhatsNew();
  exportBtn.addEventListener('click', () => void exportLibrary());
  importBtn.addEventListener('click', () => void inspectLibraryPack());
  profileBackupBtn.addEventListener('click', () => void exportProfile());
  profileRestoreBtn.addEventListener('click', () => void inspectProfile());
  backupsBtn.addEventListener('click', () => void openBackups());
  backupCloseBtn.addEventListener('click', closeBackup);
  backupFolderBtn.addEventListener('click', () => void window.api.openBackupsFolder());
  backupAutoFolderBtn.addEventListener('click', () => void window.api.openAutoBackupsFolder());
  packCloseBtn.addEventListener('click', closePack);
  packCancelBtn.addEventListener('click', closePack);
  packImportBtn.addEventListener('click', () => void runPackImport());
  packModeEl.addEventListener('change', () => {
    packTargetRowEl.hidden = packModeEl.value !== 'single';
  });
  packTargetEl.addEventListener('change', () => {
    const isNew = packTargetEl.value === '__new';
    packNewCollectionEl.hidden = !isNew;
    if (isNew) packNewCollectionEl.focus();
  });
  profileCloseBtn.addEventListener('click', closeProfile);
  profileCancelBtn.addEventListener('click', closeProfile);
  profileRestoreGoBtn.addEventListener('click', () => void runProfileRestore());
  panicClearBtn.addEventListener('click', () => {
    state.lib.settings.panicHotkey = '';
    stopCapture();
    save();
    refreshControls();
    renderStatus();
  });

  window.addEventListener('beforeunload', () => deckState.panel?.destroy());
  window.addEventListener('beforeunload', flushOnUnload);
  window.api.onStopAll(() => void engine.stopAll());
  $<HTMLButtonElement>('btnCable').addEventListener('click', () => {
    const cable = cableOutput();
    if (!cable) {
      toast(
        isWindows
          ? 'No virtual cable output found. Press Install VB-CABLE in this panel.'
          : 'No virtual sink found. Create one with pactl load-module module-null-sink sink_name=Soundboard, then press Refresh.',
        true,
      );
      return;
    }
    selectCable(cable);
    toast(`Sidetone output → ${cable.label}`);
  });
  cableInstallBtn.addEventListener('click', () => void installCable());
  cableSiteBtn.addEventListener('click', () => void window.api.openCableSite());

  $<HTMLButtonElement>('btnMicPerm').addEventListener('click', () => void grantAccess());
  $<HTMLButtonElement>('btnFolder').addEventListener('click', () => void window.api.openSoundsFolder());
  diagnosticsBtn.addEventListener('click', () => void copyDiagnostics());
  openLogBtn.addEventListener('click', () => void window.api.openLogFolder());
  sourceBtn.addEventListener('click', () => void window.api.openSource());

  sideRecordBtn.addEventListener('click', () => {
    if (recordPanelEl.hidden) void openRecord();
    else closeRecord();
  });
  recordCloseBtn.addEventListener('click', closeRecord);
  recordRefreshBtn.addEventListener('click', () => {
    void refreshDevices().then(fillRecordSources);
  });
  recordSourceEl.addEventListener('change', rememberRecordSource);
  recordChannelEl.addEventListener('change', rememberRecordChannel);
  recordGoBtn.addEventListener('click', () => {
    if (recording.active) stopRecording();
    else void startRecording();
  });
  recordBarStopBtn.addEventListener('click', stopRecording);
  recordHotkeyBtn.addEventListener('click', () => {
    const next = !state.capturingRecord;
    stopCapture();
    state.capturingRecord = next;
    refreshControls();
  });
  recordHotkeyClearBtn.addEventListener('click', () => {
    state.lib.settings.recordHotkey = '';
    stopCapture();
    save();
    refreshControls();
  });

  $<HTMLButtonElement>('btnTts').addEventListener('click', () => {
    if (ttsPanelEl.hidden) openTts();
    else closeTts();
  });
  $<HTMLButtonElement>('btnTtsClose').addEventListener('click', closeTts);
  $<HTMLButtonElement>('btnSay').addEventListener('click', () => void speak(false));
  $<HTMLButtonElement>('btnTtsLocal').addEventListener('click', () => void speak(true));
  $<HTMLButtonElement>('btnTtsSave').addEventListener('click', () => void saveSpeak());
  ttsVoiceEl.addEventListener('change', () => {
    state.lib.settings.ttsVoice = ttsVoiceEl.value;
    save();
  });
  ttsRateEl.addEventListener('input', () => {
    state.lib.settings.ttsRate = Number(ttsRateEl.value);
    ttsRateOut.textContent = ttsRateEl.value;
    save();
  });
  ttsTextEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void speak(false);
    }
  });
  $<HTMLButtonElement>('btnTtsRefresh').addEventListener('click', () => void loadTtsVoices(true));
  const ttsDutchBtn = $<HTMLButtonElement>('btnTtsDutch');
  // espeak-ng is installed by the package manager, so there is nothing to open.
  if (!isWindows) ttsDutchBtn.hidden = true;
  ttsDutchBtn.addEventListener('click', () => void window.api.openSpeechSettings());
  if (!isWindows) $<HTMLElement>('ttsLinuxHint').hidden = false;
  if (!isWindows) $<HTMLElement>('ttsLinuxHint').textContent = TTS_LINUX_HINT;
  $<HTMLElement>('openAtLoginTitle').textContent = isWindows ? 'Start with Windows' : 'Start at login';
  if (!isWindows) {
    // The cable steps name Windows tools; Linux has the same thing as a sink.
    $<HTMLElement>('platformName').textContent = 'Linux';
    $<HTMLElement>('platformLine').textContent = 'Linux';
    $<HTMLElement>('cableCheckDiscord').textContent = "Check in Discord: set its input to Monitor of Soundboard.";
    $<HTMLElement>('cableCheckHint').textContent =
      'A null sink is where sounds go in; Discord listens to its monitor.';
    $<HTMLElement>('recordHint').textContent =
      'Input covers microphones, line-in and virtual sinks. To record what the computer plays, pick the “Monitor of …” input of your sink.';
  }

  $<HTMLButtonElement>('btnLinkClose').addEventListener('click', closeLink);
  linkDoneButton.addEventListener('click', closeLink);
  $<HTMLButtonElement>('btnLinkGo').addEventListener('click', () => void downloadLink());
  $<HTMLButtonElement>('btnLinkCancel').addEventListener('click', cancelLink);
  $<HTMLButtonElement>('btnLinkUpdate').addEventListener('click', () => void updateDownloader());
  linkUrlEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void downloadLink();
    }
  });
  linkUrlEl.addEventListener('input', clearLinkPreview);
  linkFormatEl.addEventListener('change', () => {
    state.lib.settings.linkFormat = linkFormatEl.value as LinkFormat;
    save();
  });
  $<HTMLButtonElement>('btnLinkInfo').addEventListener('click', () => void inspectLink());
  $<HTMLButtonElement>('btnSpotifyAll').addEventListener('click', () => setSpotifySelection(true));
  $<HTMLButtonElement>('btnSpotifyNone').addEventListener('click', () => setSpotifySelection(false));

  boardSel.addEventListener('change', () => {
    state.lib.settings.boardDeviceId = boardSel.value;
    state.lib.settings.boardDeviceLabel = boardSel.value ? boardSel.selectedOptions[0]?.text ?? '' : '';
    save();
    void applyRouting();
  });
  monitorSel.addEventListener('change', () => {
    state.lib.settings.monitorDeviceId = monitorSel.value;
    state.lib.settings.monitorDeviceLabel = monitorSel.value ? monitorSel.selectedOptions[0]?.text ?? '' : '';
    save();
    void applyRouting();
  });
  micSel.addEventListener('change', () => {
    state.lib.settings.micDeviceId = micSel.value;
    state.lib.settings.micDeviceLabel = micSel.value ? micSel.selectedOptions[0]?.text ?? '' : '';
    save();
    if (state.lib.settings.micPassthrough) void applyRouting(true);
    else updateWarning();
  });

  const passthrough = $<HTMLInputElement>('chkPassthrough');
  passthrough.addEventListener('change', () => {
    if (passthrough.checked) void enableMic();
    else void disableMic();
  });

  duckCheck.addEventListener('change', () => {
    state.lib.settings.duckSounds = duckCheck.checked;
    void engine.setDucking(duckCheck.checked);
    save();
    refreshControls();
  });

  duckThresholdEl.addEventListener('input', () => {
    state.lib.settings.duckThreshold = Number(duckThresholdEl.value);
    duckThresholdOut.textContent = `${duckThresholdEl.value} dB`;
    engine.setLevels(effectiveSettings());
    save();
  });

  duckAmountEl.addEventListener('input', () => {
    state.lib.settings.duckAmount = Number(duckAmountEl.value) / 100;
    duckAmountOut.textContent = `${duckAmountEl.value}%`;
    engine.setLevels(effectiveSettings());
    save();
  });

  const local = $<HTMLInputElement>('chkLocal');
  local.addEventListener('change', () => {
    state.lib.settings.localMonitor = local.checked;
    save();
  });

  const bindVolume = (
    inputs: HTMLInputElement[],
    key: 'micVolume' | 'soundsVolume' | 'masterVolume',
  ): void => {
    for (const input of inputs) {
      input.addEventListener('input', () => {
        state.lib.settings[key] = Number(input.value);
        if (key === 'soundsVolume' || key === 'masterVolume') {
          deckState.panel?.externalVolume(key === 'soundsVolume' ? 'sounds' : 'master');
        }
        syncVolumeControls(state.lib.settings);
        engine.setLevels(effectiveSettings());
        save();
      });
    }
  };
  bindVolume([$<HTMLInputElement>('micVolume'), routeMicVolumeEl], 'micVolume');
  bindVolume([soundsVolumeEl, routeSoundsVolumeEl], 'soundsVolume');
  bindVolume([$<HTMLInputElement>('masterVolume'), routeMasterVolumeEl], 'masterVolume');

  micTransportCheck.addEventListener('change', () => {
    if (micTransportCheck.checked) void enableMic();
    else void disableMic();
  });

  navigator.mediaDevices?.addEventListener('devicechange', () => void handleDeviceChange());

  let focusRefreshTimer = 0;
  window.addEventListener('focus', () => {
    window.clearTimeout(focusRefreshTimer);
    focusRefreshTimer = window.setTimeout(() => void refreshFromDisk(true), 500);
  });

  bindFilterControls();
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    renderGrid();
  });

  sortSel.addEventListener('change', () => {
    const next = sortSel.value as SortBy;
    if (next === state.lib.settings.sortBy) return;
    if (next === 'manual') {
      // Start from the order the pads are in right now, so nothing jumps.
      sortList([...state.lib.sounds], state.lib.settings.sortBy).forEach((sound, index) => {
        sound.order = index;
      });
    }
    state.lib.settings.sortBy = next;
    save();
    renderGrid();
  });

  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && dismissWhatsNew()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'Escape' && dismissExtensionDialog()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'Escape' && dismissTagDialog()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === 'Escape' && filterState.menu) {
        event.preventDefault();
        event.stopPropagation();
        dismissFilterMenu();
        return;
      }

      if (state.capturingPanic) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
          stopCapture();
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the panic key does not steal normal typing.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'panic');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.panicHotkey = accelerator;
        stopCapture();
        save();
        refreshControls();
        renderStatus();
        toast(`Stop everything: ${accelerator}`);
        return;
      }

      if (state.capturingShow) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          stopCapture();
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the hotkey works from other apps.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'show');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.showHotkey = accelerator;
        stopCapture();
        save();
        refreshControls();
        toast(`Show Sidetone: ${accelerator}`);
        return;
      }

      if (state.capturingRecord) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          stopCapture();
          refreshControls();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        if (!/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt so the record hotkey works from other apps.', true);
          return;
        }
        const global = globalHotkeyOwner(accelerator, 'record');
        const sound = soundHotkeyOwner(accelerator);
        const clash = global
          ? `${global.label} (${global.hotkey})`
          : sound
            ? `${sound.name} (${sound.hotkey})`
            : '';
        if (clash) {
          toast(`That hotkey is already used by ${clash}. Choose another.`, true);
          return;
        }
        state.lib.settings.recordHotkey = accelerator;
        stopCapture();
        save();
        refreshControls();
        toast(`Record hotkey: ${accelerator}`);
        return;
      }

      if (state.capturing) {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          stopCapture();
          renderEditor();
          focusEditorHotkey();
          return;
        }
        const accelerator = toAccelerator(event);
        if (!accelerator) return;
        const isFunctionKey = /^F\d{1,2}$/.test(accelerator);
        if (!isFunctionKey && !/(Control|Alt|Super)\+/.test(accelerator)) {
          toast('Add Ctrl or Alt (or use an F-key) so the hotkey does not steal normal typing.', true);
          return;
        }
        const soundId = state.capturing;
        const displaced = state.lib.sounds
          .filter((entry) => entry.id !== soundId && entry.hotkey && entry.hotkey.toLowerCase() === accelerator.toLowerCase())
          .map((entry) => ({ id: entry.id, hotkey: entry.hotkey }));
        if (assignHotkey(soundId, accelerator)) {
          recordEditorHotkey(soundId, displaced);
          stopCapture();
          renderEditor();
          focusEditorHotkey();
        }
        return;
      }

      if (
        state.editing &&
        !state.capturing &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !usesNativeUndo(event.target)
      ) {
        const key = event.key.toLowerCase();
        if (key === 'z' || key === 'y') {
          event.preventDefault();
          event.stopPropagation();
          if (key === 'y' || event.shiftKey) redoEditor();
          else undoEditor();
          return;
        }
      }

      if (state.editing && event.key === 'Tab' && trapEditorTab(event)) return;

      if (state.editing && event.key === ' ' && !event.repeat && allowsEditorSpace(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        toggleEditorPreview();
        return;
      }

      if (state.editing && event.key === 'Escape') {
        event.preventDefault();
        closeEditor();
        return;
      }

      if (isTyping(event.target)) return;

      if (
        state.lib.settings.sortBy === 'manual' &&
        event.altKey &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      ) {
        const pad = (document.activeElement as HTMLElement | null)?.closest('.pad') as HTMLElement | null;
        const id = pad?.dataset.id;
        if (id) {
          event.preventDefault();
          moveByOffset(id, event.key === 'ArrowLeft' ? -1 : 1);
          return;
        }
      }

      if (event.key === 'Escape' && state.selecting) {
        event.preventDefault();
        setSelecting(false);
        return;
      }

      // The Themes panel handles its own Escape so an open theme dialog keeps priority.
      if (event.key === 'Escape' && state.view === 'themes') return;

      if (event.key === 'Escape') {
        // A drawer or the editor closes first; only a bare window press stops everything.
        if (!ttsPanelEl.hidden) return void closeTts();
        if (!linkPanelEl.hidden) return void closeLink();
        if (!packPanelEl.hidden) return void closePack();
        if (!profilePanelEl.hidden) return void closeProfile();
        if (!backupPanelEl.hidden) return void closeBackup();
        if (!recordPanelEl.hidden) return void closeRecord();
        if (state.editing) return void closeEditor();
        if (addDialogEl.open) return void closeAddDialog();
        void engine.stopAll();
        return;
      }
      if (state.editing) return;
      if (/^[1-9]$/.test(event.key) && !state.selecting) {
        const sound = visibleSounds()[Number(event.key) - 1];
        if (sound) {
          event.preventDefault();
          void trigger(sound);
        }
      }
    },
    true,
  );

  // Only external file drags open the drop zone; pad and collection drags stay internal.
  window.addEventListener('dragenter', (event) => {
    if (!isExternalFileDrag(event.dataTransfer, internalDragActive())) return;
    event.preventDefault();
    dropState.fileDragDepth += 1;
    showDropZone();
  });
  window.addEventListener('dragover', (event) => {
    if (isExternalFileDrag(event.dataTransfer, internalDragActive())) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      showDropZone();
      return;
    }
    event.preventDefault();
    if (!event.dataTransfer) return;
    // A pad drag only allows "move"; claiming "copy" here would cancel the drop.
    event.dataTransfer.dropEffect = internalDragActive() ? 'move' : 'copy';
  });
  window.addEventListener('dragleave', (event) => {
    if (!dropState.fileDragDepth) return;
    if (
      event.clientX <= 0 ||
      event.clientY <= 0 ||
      event.clientX >= window.innerWidth ||
      event.clientY >= window.innerHeight
    ) {
      resetDropUi();
      return;
    }
    dropState.fileDragDepth = Math.max(0, dropState.fileDragDepth - 1);
    if (dropState.fileDragDepth === 0) dropZoneEl.hidden = true;
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    const external = isExternalFileDrag(event.dataTransfer, internalDragActive());
    resetDropUi();
    if (!external) return;
    void importDropped(event);
  });
  window.addEventListener('dragend', resetDragUi);
  window.addEventListener('blur', resetDragUi);
}

export async function importDropped(event: DragEvent): Promise<void> {
  resetDropUi();
  try {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const accepted: { name: string; data: Uint8Array }[] = [];
    const packs: { name: string; path: string }[] = [];
    const rejected: string[] = [];
    for (const file of files) {
      const kind = dropFileKind(file.name, AUDIO_EXT);
      if (kind === 'unsupported') {
        rejected.push(file.name);
        continue;
      }
      if (kind === 'pack') {
        let filePath = '';
        try {
          filePath = window.api.pathForFile(file).trim();
        } catch {
          filePath = '';
        }
        if (!filePath) {
          toast(`Could not read the location of ${file.name}.`, true);
          continue;
        }
        packs.push({ name: file.name, path: filePath });
        continue;
      }
      const buffer = await file.arrayBuffer();
      accepted.push({ name: file.name, data: new Uint8Array(buffer) });
    }
    if (rejected.length) {
      toast(`Skipped unsupported file${rejected.length === 1 ? '' : 's'}: ${rejected.join(', ')}`, true);
    }
    if (accepted.length) await afterImport(await window.api.importBuffers(accepted));
    if (packs.length) await importDroppedPacks(packs);
  } catch (err) {
    toast(`Could not add dropped files: ${cleanIpcError(err)}`, true);
  }
}

async function importDroppedPacks(packs: { name: string; path: string }[]): Promise<void> {
  let createdTotal = 0;
  let skippedTotal = 0;
  let collectionsTotal = 0;
  const failed: string[] = [];
  for (const pack of packs) {
    try {
      const result = await window.api.importLibraryPack(pack.path, { mode: 'keep' });
      for (const collection of result.collections) {
        if (!state.lib.scenes.some((scene) => scene.toLowerCase() === collection.toLowerCase())) {
          state.lib.scenes.push(collection);
        }
      }
      if (result.collectionColors) state.lib.collectionColors = { ...result.collectionColors };
      for (const sound of result.created) adoptSound(sound);
      if (result.created.length) {
        clearLibraryCaches();
        renderAll();
        for (const sound of result.created) void fillDuration(sound);
        save();
      }
      createdTotal += result.created.length;
      skippedTotal += result.skipped;
      collectionsTotal += result.collections.length;
      if (!result.created.length) {
        toast(
          result.skipped
            ? `Nothing new from ${pack.name}: those sounds are already in your library.`
            : `Nothing could be imported from ${pack.name}.`,
          true,
        );
      }
    } catch (err) {
      failed.push(`${pack.name} (${cleanIpcError(err)})`);
    }
  }
  if (createdTotal > 0) {
    const addedCollections = collectionsTotal
      ? ` · ${collectionsTotal} new collection${collectionsTotal === 1 ? '' : 's'}`
      : '';
    const skipped = skippedTotal ? ` · ${skippedTotal} skipped` : '';
    toast(
      `Imported ${createdTotal} sound${createdTotal === 1 ? '' : 's'} into the pack's collections${addedCollections}${skipped}`,
    );
  }
  for (const failure of failed) toast(`Could not import ${failure}`, true);
}

export async function importViaDialog(): Promise<void> {
  try {
    await afterImport(await window.api.importFiles());
  } catch (err) {
    toast(`Could not add files: ${cleanIpcError(err)}`, true);
  }
}

export async function afterImport(result: ImportResult): Promise<void> {
  if (result.skipped) {
    toast(
      `${result.skipped} file${result.skipped === 1 ? ' is' : 's are'} already in the library — not added again.`,
      true,
    );
  }
  if (!result.created.length) return;
  for (const sound of result.created) adoptSound(sound);
  renderAll();
  for (const sound of result.created) void fillDuration(sound);
  toast(`Added ${result.created.length} sound${result.created.length === 1 ? '' : 's'}`);
  save();
}

export async function refreshFromDisk(announce: boolean): Promise<void> {
  try {
    const result = await window.api.refreshLibrary();
    const previousMissing = state.missing;
    const nextMissing = new Set(result.missing);
    const missingChanged =
      previousMissing.size !== nextMissing.size || [...nextMissing].some((id) => !previousMissing.has(id));
    state.missing = nextMissing;
    let added = 0;
    for (const sound of result.added) {
      if (state.lib.sounds.some((entry) => entry.id === sound.id)) continue;
      adoptSound(sound);
      added += 1;
    }
    if (added) {
      for (const sound of result.added) void fillDuration(sound);
      renderScenes();
      renderGrid();
      if (announce) toast(`Found ${added} new sound${added === 1 ? '' : 's'} in the sounds folder`);
    } else if (missingChanged) {
      renderGrid();
    }
  } catch {
    /* the sounds folder may be temporarily unavailable */
  }
}

export async function backfillDurations(): Promise<void> {
  for (const sound of [...state.lib.sounds]) {
    if (sound.duration) continue;
    await fillDuration(sound);
  }
}

export async function grantAccess(): Promise<void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    toast('Microphone access granted — device names are now visible.');
  } catch (err) {
    toast(`Could not access the microphone: ${(err as Error).message}`, true);
  }
  await refreshDevices();
  if (state.lib.settings.micPassthrough) await applyRouting(true);
}


// --------------------------------------------------------------------- boot

/** Linked tracks without a cover get the site's image; effects keep their icon. */
async function fetchMissingArtwork(): Promise<void> {
  const current = state.lib;
  try {
    const updated = await window.api.fetchArtwork();
    // A restore replaces the library while the scan runs; its result is stale.
    if (!updated.length || state.lib !== current) return;
    for (const entry of updated) {
      const sound = state.lib.sounds.find((item) => item.id === entry.id);
      if (sound && entry.cover) sound.cover = entry.cover;
    }
    renderAll();
  } catch {
    /* artwork is optional; the plain icon and card stay */
  }
}

/** Global hotkeys and other triggers from the main process arrive here. */
export function handleMainTrigger(id: string): void {
  const sound = state.lib.sounds.find((entry) => entry.id === id);
  if (sound) void trigger(sound, 'hotkey');
}

export async function boot(): Promise<void> {
  try {
    state.lib = await window.api.getLibrary();
    saveState.libraryLoaded = true;
  } catch (err) {
    toast(`Could not load the library: ${(err as Error).message}`, true);
  }
  try {
    state.hotkeyFailures = await window.api.getHotkeyFailures();
  } catch {
    /* the status bar simply shows no failures */
  }
  state.lib.settings = { ...defaultSettings(), ...state.lib.settings };
  await initThemeUi();
  void window.api
    .fuseStatus()
    .then((fuse) => {
      if (fuse.present || !fuse.hint) return;
      const banner = $<HTMLElement>('fuseWarning');
      banner.textContent = fuse.hint;
      banner.hidden = false;
    })
    .catch(() => undefined);
  markLibrarySynced();
  await refreshFromDisk(false);

  refreshControls();
  try {
    renderUpdateState(await window.api.getUpdateState());
  } catch {
    /* updates are optional; the rest of the app still works */
  }
  window.api.onUpdateState(renderUpdateState);
  await engine.init(effectiveSettings());
  engine.onVoices = (count) => {
    voicesEl.textContent = count > 0 ? `${count} playing` : '';
    sideVoicesEl.textContent = count > 0 ? `${count} playing` : '';
    sideVoicesEl.hidden = count === 0;
    deckState.panel?.sync();
  };
  engine.onNotice = (message) => toast(message, true);
  engine.onMicEnded = handleMicLost;

  for (const type of ['pointerdown', 'keydown'] as const) {
    window.addEventListener(type, () => void engine.resume(), { once: true });
  }

  deckState.panel = mountDeck($<HTMLElement>('deckPage'), {
    sounds: () => state.lib.sounds,
    isPlaying: (id) => engine.isPlaying(id),
    repeat: (sound) => startDeckCopy(sound),
    stop: (soundId) => {
      engine.stop(soundId);
      deckState.panel?.sync();
    },
    stopAll: () => void engine.stopAll(),
    volume: (target) =>
      target === 'sounds' ? state.lib.settings.soundsVolume : state.lib.settings.masterVolume,
    setVolume: (target, value) => {
      if (target === 'sounds') state.lib.settings.soundsVolume = value;
      else state.lib.settings.masterVolume = value;
      syncVolumeControls(state.lib.settings);
      engine.setLevels(effectiveSettings());
      save();
    },
    toast: (message, bad) => toast(message, bad),
  });

  bindEvents();
  setView('sounds');
  // Load installed extensions at start so panel sidebar items appear before Extensions is opened.
  void refreshExtensions({ refreshIndex: false });
  void startWhatsNew();
  await refreshDevices();

  if (state.lib.settings.micPassthrough) {
    const result = await engine.startMic(effectiveSettings().micDeviceId);
    if (result === 'failed') {
      state.lib.settings.micPassthrough = false;
      refreshControls();
      save();
    }
  }

  renderAll();
  updateWarning();
  window.requestAnimationFrame(pumpMicMeter);
  void backfillDurations();
  void fetchMissingArtwork();

  window.api.onTrigger(handleMainTrigger);
  window.api.onRecordToggle(() => toggleRecording());
  console.log(
    `ready: ${state.lib.sounds.length} sounds, ${state.devices.length} audio devices, board output "${boardSel.selectedOptions[0]?.text ?? ''}"`,
  );

  window.api.onLinkStatus((message) => {
    linkStatusEl.textContent = message;
  });

  window.api.onCableState((next) => {
    if (!routingState.cableBusy) return;
    cableInstallStateEl.hidden = false;
    cableInstallStateEl.textContent = next.message;
  });

  window.api.onFolderImport((sound) => {
    if (state.lib.sounds.some((entry) => entry.id === sound.id)) return;
    adoptSound(sound);
    renderAll();
    void fillDuration(sound);
    toast(`Found new sound: ${sound.name}`);
  });

  // A board brought over from the Stream Dock app arrives as one list, so the
  // window says it once and draws the pads once.
  window.api.onSoundsImported((sounds) => {
    const fresh = sounds.filter((sound) => !state.lib.sounds.some((entry) => entry.id === sound.id));
    if (!fresh.length) return;
    for (const sound of fresh) {
      adoptSound(sound);
      void fillDuration(sound);
    }
    renderAll();
    toast(`Added ${fresh.length} sounds from the Stream Dock board`);
  });

  window.api.onSettingsChanged((settings) => {
    void applyExternalSettings(settings).then(() => {
      refreshControls();
      renderGrid();
    });
  });

  window.addEventListener('resize', () => {
    if (!state.editing) return;
    redrawEditorWave();
  });
}

void boot();