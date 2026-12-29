import { contextBridge, ipcRenderer, webUtils } from 'electron';

const sessionMode = ipcRenderer.sendSync('safe-mode:state') as
  | { safeMode?: unknown; themeCssDisabled?: unknown }
  | undefined;

const api = {
  /** The renderer needs this for the few labels and options that differ per OS. */
  platform: process.platform,
  /** Safe mode is decided in main before the final window load, including held Escape. */
  safeMode: sessionMode?.safeMode === true,
  themeCssDisabled: sessionMode?.themeCssDisabled === true || sessionMode?.safeMode === true,
  /** The banner button calls this to restart without the session-only safe flags. */
  restartNormally: () => ipcRenderer.invoke('safe-mode:restart-normally') as Promise<boolean>,
  /** Read before first paint so the saved theme is active without a dark flash. */
  initialTheme: ipcRenderer.sendSync('theme:initial') as { id: string; css: string },
  /** Whether FUSE is present, with the install hint the window shows when it is not. */
  fuseStatus: () => ipcRenderer.invoke('env:fuse'),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  listThemes: () => ipcRenderer.invoke('themes:list'),
  getActiveTheme: () => ipcRenderer.invoke('themes:getActive'),
  setActiveTheme: (themeId: string) => ipcRenderer.invoke('themes:setActive', themeId),
  getThemeAccent: (previewCss?: string) =>
    typeof previewCss === 'string'
      ? ipcRenderer.invoke('themes:getAccent', previewCss)
      : ipcRenderer.invoke('themes:getAccent'),
  setThemeAccent: (accent: string) => ipcRenderer.invoke('themes:setAccent', accent),
  resetThemeAccent: () => ipcRenderer.invoke('themes:resetAccent'),
  importTheme: (resolution?: unknown) =>
    resolution === 'replace' || resolution === 'copy'
      ? ipcRenderer.invoke('themes:import', resolution)
      : ipcRenderer.invoke('themes:import'),
  cancelThemeImport: () => ipcRenderer.invoke('themes:importCancel'),
  exportTheme: (themeId: string) => ipcRenderer.invoke('themes:export', themeId),
  deleteTheme: (themeId: string) => ipcRenderer.invoke('themes:delete', themeId),
  duplicateTheme: (themeId: string, name?: string) =>
    typeof name === 'string'
      ? ipcRenderer.invoke('themes:duplicate', themeId, name)
      : ipcRenderer.invoke('themes:duplicate', themeId),
  getThemeEditor: (themeId: string) => ipcRenderer.invoke('themes:getEditor', themeId),
  saveThemeEditor: (request: unknown) => ipcRenderer.invoke('themes:saveEditor', request),
  listThemeCss: (themeId: string) => ipcRenderer.invoke('themes:cssList', themeId),
  loadThemeCss: (themeId: string, file: string) => ipcRenderer.invoke('themes:cssLoad', themeId, file),
  saveThemeCss: (request: unknown) => ipcRenderer.invoke('themes:cssSave', request),
  renameThemeCss: (request: unknown) => ipcRenderer.invoke('themes:cssRename', request),
  setThemeCssEnabled: (request: unknown) => ipcRenderer.invoke('themes:cssSetEnabled', request),
  deleteThemeCss: (request: unknown) => ipcRenderer.invoke('themes:cssDelete', request),
  listAvailableExtensions: () => ipcRenderer.invoke('extensions:listAvailable'),
  listInstalledExtensions: () => ipcRenderer.invoke('extensions:listInstalled'),
  getExtensionStoreWarning: () => ipcRenderer.invoke('extensions:storeWarning'),
  getExtensionDetails: (id: string) => ipcRenderer.invoke('extensions:details', id),
  getExtensionIcon: (id: string) => ipcRenderer.invoke('extensions:icon', id),
  installExtension: (id: string) => ipcRenderer.invoke('extensions:install', id),
  enableExtension: (id: string) => ipcRenderer.invoke('extensions:enable', id),
  disableExtension: (id: string) => ipcRenderer.invoke('extensions:disable', id),
  saveExtensionSettings: (id: string, settings: Record<string, unknown>) =>
    ipcRenderer.invoke('extensions:saveSettings', id, settings),
  saveExtensionChoice: (id: string, soundId: string, choice: Record<string, unknown> | null) =>
    ipcRenderer.invoke('extensions:saveChoice', id, soundId, choice),
  saveExtensionSecret: (id: string, name: string, value: string) =>
    ipcRenderer.invoke('extensions:saveSecret', id, name, value),
  clearExtensionSecret: (id: string, name: string) =>
    ipcRenderer.invoke('extensions:clearSecret', id, name),
  clearExtensionData: (id: string) => ipcRenderer.invoke('extensions:clearData', id),
  getExtensionLog: (id: string) => ipcRenderer.invoke('extensions:getLog', id),
  clearExtensionLog: (id: string) => ipcRenderer.invoke('extensions:clearLog', id),
  removeExtension: (id: string) => ipcRenderer.invoke('extensions:remove', id),
  emitExtensionSignal: (signal: unknown) => ipcRenderer.invoke('extensions:signal', signal),
  testExtensionSignal: (id: string, soundId?: string) =>
    soundId === undefined
      ? ipcRenderer.invoke('extensions:testSignal', id)
      : ipcRenderer.invoke('extensions:testSignal', id, soundId),
  sendExtensionPanelMessage: (id: string, message: unknown) =>
    ipcRenderer.invoke('extensions:panelMessage', id, message),
  setExtensionPanelOpen: (id: string, open: boolean) =>
    ipcRenderer.invoke('extensions:panelOpen', id, open === true),
  onExtensionPanelMessage: (cb: (payload: { id: string; message: unknown }) => void) => {
    const listener = (_event: unknown, payload: { id: string; message: unknown }) => cb(payload);
    ipcRenderer.on('extensions:panelMessage', listener);
    return () => ipcRenderer.removeListener('extensions:panelMessage', listener);
  },
  getDeck: () => ipcRenderer.invoke('deck:get'),
  setDeckEnabled: (enabled: boolean) => ipcRenderer.invoke('deck:setEnabled', enabled),
  setDeckControl: (kind: string, index: number, soundId: string) =>
    ipcRenderer.invoke('deck:setControl', { kind, index, soundId }),
  selectDeckSlot: (slot: number) => ipcRenderer.invoke('deck:select', slot),
  setDeckPage: (payload: unknown) => ipcRenderer.invoke('deck:page', payload),
  setDeckFolder: (payload: unknown) => ipcRenderer.invoke('deck:folder', payload),
  undoDeck: () => ipcRenderer.invoke('deck:undo'),
  redoDeck: () => ipcRenderer.invoke('deck:redo'),
  importStreamDockBoard: () => ipcRenderer.invoke('deck:import'),
  setDeckImages: (images: { slot: number; data: string }[]) => ipcRenderer.invoke('deck:images', images),
  copyDeckReport: () => ipcRenderer.invoke('deck:report'),
  injectDeckReport: (bytes: number[]) => ipcRenderer.invoke('deck:inject', bytes),
  onDeckState: (cb: (state: unknown) => void) => {
    ipcRenderer.on('deck:state', (_event, state: unknown) => cb(state));
  },
  onDeckAction: (cb: (action: unknown) => void) => {
    ipcRenderer.on('deck:action', (_event, action: unknown) => cb(action));
  },
  patchSound: (sound: unknown) => ipcRenderer.invoke('library:patchSound', sound),
  patchSettings: (settings: unknown) => ipcRenderer.invoke('library:patchSettings', settings),
  setScenes: (scenes: unknown) => ipcRenderer.invoke('library:setScenes', scenes),
  setCollectionColors: (colors: unknown) => ipcRenderer.invoke('library:setCollectionColors', colors),
  setTags: (tags: unknown) => ipcRenderer.invoke('library:setTags', tags),
  importFiles: () => ipcRenderer.invoke('sounds:import'),
  importBuffers: (items: { name: string; data: Uint8Array }[]) => ipcRenderer.invoke('sounds:importBuffers', items),
  pathForFile: (file: unknown) =>
    webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]),
  readAudio: (file: string) => ipcRenderer.invoke('sounds:read', file),
  deleteSound: (id: string) => ipcRenderer.invoke('library:deleteSound', id),
  deleteSounds: (ids: string[]) => ipcRenderer.invoke('library:deleteSounds', ids),
  undoDelete: (token: string) => ipcRenderer.invoke('library:undoDelete', token),
  getHotkeyFailures: () => ipcRenderer.invoke('library:hotkeyFailures'),
  refreshLibrary: () => ipcRenderer.invoke('library:refresh'),
  relinkSound: (id: string) => ipcRenderer.invoke('sounds:relink', id),
  flushSync: (payload: unknown) => ipcRenderer.sendSync('library:flushSync', payload),
  openSoundsFolder: () => ipcRenderer.invoke('sounds:openFolder'),
  ttsVoices: (force?: boolean) => ipcRenderer.invoke('tts:voices', force === true),
  ttsSpeak: (request: { text: string; voice: string; engine: 'sapi' | 'winrt'; rate: number }) =>
    ipcRenderer.invoke('tts:speak', request),
  saveTts: (request: { text: string; voice: string; engine: 'sapi' | 'winrt'; rate: number }) =>
    ipcRenderer.invoke('tts:save', request),
  openSpeechSettings: () => ipcRenderer.invoke('tts:openSettings'),
  downloadLink: (request: { url: string; format: 'mp3' | 'm4a' | 'wav' }) =>
    ipcRenderer.invoke('link:download', request),
  inspectLink: (request: { url: string }) => ipcRenderer.invoke('link:inspect', request),
  inspectSpotify: (request: { url: string }) => ipcRenderer.invoke('spotify:inspect', request),
  searchSpotify: (request: { track: unknown }) => ipcRenderer.invoke('spotify:search', request),
  downloadSpotify: (request: {
    track: unknown;
    url: string;
    coverFile: string;
    format: 'mp3' | 'm4a' | 'wav';
  }) => ipcRenderer.invoke('spotify:download', request),
  readCover: (file: string) => ipcRenderer.invoke('sounds:cover', file),
  fetchArtwork: () => ipcRenderer.invoke('sounds:artwork'),
  cancelLink: () => ipcRenderer.invoke('link:cancel'),
  updateYtDlp: () => ipcRenderer.invoke('link:update'),
  exportLibrary: (ids?: string[]) => ipcRenderer.invoke('library:export', ids ? { ids } : undefined),
  inspectLibraryPack: () => ipcRenderer.invoke('library:inspectPack'),
  importLibraryPack: (filePath: string, target: unknown) =>
    ipcRenderer.invoke('library:importPack', { path: filePath, target }),
  exportProfile: () => ipcRenderer.invoke('profile:export'),
  inspectProfile: () => ipcRenderer.invoke('profile:inspect'),
  restoreProfile: (filePath: string) => ipcRenderer.invoke('profile:restore', { path: filePath }),
  saveRecording: (request: unknown) => ipcRenderer.invoke('sounds:saveRecording', request),
  showWindow: () => ipcRenderer.invoke('window:show'),
  windowMinimize: () => ipcRenderer.invoke('window:minimize') as Promise<void>,
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize') as Promise<boolean>,
  windowClose: () => ipcRenderer.invoke('window:close') as Promise<void>,
  isWindowMaximized: () => ipcRenderer.invoke('window:isMaximized') as Promise<boolean>,
  onWindowMaximized: (cb: (maximized: boolean) => void) => {
    const listener = (_event: unknown, maximized: boolean) => cb(maximized);
    ipcRenderer.on('window:maximized', listener);
    return () => ipcRenderer.removeListener('window:maximized', listener);
  },
  copyDiagnostics: (devices: unknown) => ipcRenderer.invoke('diag:copy', devices),
  openLogFolder: () => ipcRenderer.invoke('diag:openLog'),
  openSource: () => ipcRenderer.invoke('app:openSource'),
  installVbCable: () => ipcRenderer.invoke('cable:install'),
  createCableSink: () => ipcRenderer.invoke('cable:createSink'),
  openCableSite: () => ipcRenderer.invoke('app:openCableSite'),
  onCableState: (cb: (state: unknown) => void) => {
    ipcRenderer.on('cable:state', (_event, state: unknown) => cb(state));
  },
  getUpdateState: () => ipcRenderer.invoke('updates:getState'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  downloadUpdate: () => ipcRenderer.invoke('updates:download'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateState: (cb: (state: unknown) => void) => {
    ipcRenderer.on('updates:state', (_event, state: unknown) => cb(state));
  },
  getWhatsNew: () => ipcRenderer.invoke('whats-new:get'),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  restoreBackup: (filePath: string) => ipcRenderer.invoke('backup:restore', { path: filePath }),
  openBackupsFolder: () => ipcRenderer.invoke('backup:openFolder'),
  openAutoBackupsFolder: () => ipcRenderer.invoke('backup:openAutoFolder'),
  onSettingsChanged: (cb: (settings: unknown) => void) => {
    ipcRenderer.on('settings:changed', (_event, settings: unknown) => cb(settings));
  },
  onLinkStatus: (cb: (message: string) => void) => {
    ipcRenderer.on('link:status', (_event, message: string) => cb(message));
  },
  onTrigger: (cb: (id: string) => void) => {
    ipcRenderer.on('sound:trigger', (_event, id: string) => cb(id));
  },
  onStopAll: (cb: () => void) => {
    ipcRenderer.on('sound:stop', () => cb());
  },
  onRecordToggle: (cb: () => void) => {
    ipcRenderer.on('record:toggle', () => cb());
  },
  onSoundsImported: (cb: (sounds: unknown) => void) => {
    ipcRenderer.on('sounds:imported', (_event, sounds: unknown) => cb(sounds));
  },
  onFolderImport: (cb: (sound: unknown) => void) => {
    ipcRenderer.on('sounds:watched', (_event, sound: unknown) => cb(sound));
  },
};

contextBridge.exposeInMainWorld('api', api);
