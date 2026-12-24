import { $, extensionPanelId, extensionPanelView, h, setView, state, toast, viewHooks } from './renderer-core.js';
import {
  EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE,
  EXTENSION_PANEL_RESPONSE_TYPE,
  EXTENSION_PERMISSION_LABELS,
  EXTENSION_SECRET_VALUE_MAX_CHARS,
  extensionAuthorFromRepo,
  extensionError,
  extensionErrorMessage,
  extensionPanelUrl,
  extensionStatusLabel,
  isExtensionPanelProtocolType,
  isExtensionPanelRequestId,
  isNewerExtensionRelease,
  isSoundId,
  validateExtensionPanelMessage,
  type ExtensionDetailsResult,
  type ExtensionError,
  type ExtensionIndexEntry,
  type ExtensionLastActivity,
  type ExtensionManifest,
  type ExtensionSecretInfo,
  type ExtensionStatus,
  type InstalledExtension,
} from './shared/extensions.js';
import {
  extensionSettingsFields,
  extensionSettingsForHost,
  validateExtensionSettings,
  type ExtensionSettingField,
} from './shared/extension-settings.js';

type DetailOk = Extract<ExtensionDetailsResult, { ok: true }>;

type FormControl = {
  field: ExtensionSettingField;
  input?: HTMLInputElement | HTMLSelectElement;
  hadValue: boolean;
  originalValue?: unknown;
};

type DialogState = {
  id: string;
  statusEl: HTMLElement | null;
  formControls: FormControl[];
  formStatusEl: HTMLElement | null;
  saveBtn: HTMLButtonElement | null;
  removeOpenBtn: HTMLButtonElement | null;
  removeConfirm: HTMLElement | null;
  removeConfirmBtn: HTMLButtonElement | null;
  removeCancelBtn: HTMLButtonElement | null;
  removeErrorEl: HTMLElement | null;
  testSection: HTMLElement | null;
  testBtn: HTMLButtonElement | null;
  testStatusEl: HTMLElement | null;
  testSoundSelect: HTMLSelectElement | null;
};

type ExtensionActionOutcome =
  | { status: 'ok'; id: string; name: string }
  | { status: 'failed'; id: string; name: string; message: string }
  | { status: 'skipped'; id: string; name: string; reason: string };

type UpdateAllRun = {
  active: boolean;
  total: number;
  position: number;
  currentName: string | null;
  results: ExtensionActionOutcome[];
};

/**
 * The Extensions page keeps its own small state, separate from the library.
 * Installed cards come from extensions.json; available cards come from the
 * index. The page opens local data first and never blocks the soundboard.
 */
export const extensionsState = {
  started: false,
  loadingInstalled: false,
  loadingIndex: false,
  indexOk: false,
  installed: [] as InstalledExtension[],
  available: [] as ExtensionIndexEntry[],
  installedError: null as string | null,
  storeWarning: null as string | null,
  indexError: null as ExtensionError | null,
  details: new Map<string, DetailOk>(),
  detailErrors: new Map<string, ExtensionError>(),
  /** PNG data URLs downloaded from index icon URLs, keyed by id and URL. */
  icons: new Map<string, string>(),
  iconFailures: new Set<string>(),
  iconRequests: new Set<string>(),
  busy: new Set<string>(),
  /** Progress and summary of the last or running Update all action. */
  updateAll: null as UpdateAllRun | null,
  cardErrors: new Map<string, string>(),
  selectedId: null as string | null,
  refreshPromise: null as Promise<void> | null,
  generation: 0,
};

let openDialog: HTMLDialogElement | null = null;
let dialogState: DialogState | null = null;

function installedById(id: string): InstalledExtension | undefined {
  return extensionsState.installed.find((entry) => entry.id === id);
}

function availableById(id: string): ExtensionIndexEntry | undefined {
  return extensionsState.available.find((entry) => entry.id === id);
}

function indexIconKey(entry: ExtensionIndexEntry): string {
  return `${entry.id}\n${entry.iconUrl ?? ''}`;
}

function indexIconFor(entry: ExtensionIndexEntry | undefined): string | undefined {
  if (!entry || typeof entry.iconUrl !== 'string' || entry.iconUrl.length === 0) return undefined;
  return extensionsState.icons.get(indexIconKey(entry));
}

function extensionIconFor(id: string, detail: DetailOk | undefined): string | undefined {
  if (detail?.icon) return detail.icon;
  return indexIconFor(availableById(id));
}

type ExtensionPanelView = {
  id: string;
  root: HTMLElement;
  titleEl: HTMLElement;
  summaryEl: HTMLElement;
  offNotice: HTMLElement;
  offTitleEl: HTMLElement;
  offTextEl: HTMLElement;
  iframe: HTMLIFrameElement;
  frameLoaded: boolean;
  open: boolean;
  cleanup: () => void;
};

type PanelInfo = { name: string; icon?: string };

const panelViews = new Map<string, ExtensionPanelView>();
const panelRegistry = new Map<string, PanelInfo>();
let panelNavButtons = new Map<string, HTMLButtonElement>();

/**
 * Remember which installed extensions have a panel. A detail read that fails
 * keeps the last known panel, so a transient error does not remove the sidebar
 * item or unmount a live panel view.
 */
function refreshPanelRegistry(): void {
  for (const id of [...panelRegistry.keys()]) {
    if (!installedById(id)) panelRegistry.delete(id);
  }
  for (const entry of extensionsState.installed) {
    const detail = extensionsState.details.get(entry.id);
    if (!detail) continue;
    if (detail.manifest.panel) {
      panelRegistry.set(entry.id, {
        name: detail.manifest.name || entry.name,
        icon: detail.icon ?? panelRegistry.get(entry.id)?.icon,
      });
    } else {
      panelRegistry.delete(entry.id);
    }
  }
}

function extensionHasPanel(id: string): boolean {
  return Boolean(installedById(id)) && panelRegistry.has(id);
}

function extensionNavIcon(icon: string | undefined): HTMLElement {
  if (icon) return h('img', { class: 'navIcon', src: icon, alt: '' }) as HTMLImageElement;
  return h('span', { class: 'navIcon navIconFallback', 'aria-hidden': 'true', text: '🧩' });
}

function syncExtensionNavActive(): void {
  for (const [id, button] of panelNavButtons) {
    const active = state.view === extensionPanelView(id);
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

/**
 * The sidebar shows one item for every installed extension that declares a
 * panel. Items sit between Deck and Audio routing, in installed order.
 */
function renderExtensionNav(): void {
  const container = $<HTMLElement>('navExtensionPanels');
  if (!container) return;
  const focused = document.activeElement as HTMLElement | null;
  const focusedId =
    focused && container.contains(focused) ? focused.getAttribute('data-extension-panel-id') : null;
  const buttons = new Map<string, HTMLButtonElement>();
  const nodes: HTMLElement[] = [];
  for (const entry of extensionsState.installed) {
    if (!extensionHasPanel(entry.id)) continue;
    const detail = extensionsState.details.get(entry.id);
    const meta = panelRegistry.get(entry.id);
    const name = detail?.manifest.name || meta?.name || entry.name;
    const icon = detail?.icon ?? extensionIconFor(entry.id, undefined) ?? meta?.icon;
    const button = h('button', {
      class: 'navItem extensionNavItem',
      type: 'button',
      'data-view': extensionPanelView(entry.id),
      'data-extension-panel-id': entry.id,
      title: name,
    }) as HTMLButtonElement;
    button.append(extensionNavIcon(icon), h('span', { class: 'navLabel', text: name }));
    button.addEventListener('click', () => {
      setView(extensionPanelView(entry.id));
    });
    buttons.set(entry.id, button);
    nodes.push(button);
  }
  panelNavButtons = buttons;
  container.replaceChildren(...nodes);
  if (focusedId) buttons.get(focusedId)?.focus();
  syncExtensionNavActive();
}

function setPanelViewOpen(view: ExtensionPanelView, open: boolean): void {
  if (view.open === open) return;
  view.open = open;
  void window.api.setExtensionPanelOpen(view.id, open).catch(() => undefined);
}

function postPanelResponse(view: ExtensionPanelView, payload: Record<string, unknown>): void {
  const target = view.iframe.contentWindow;
  if (!target) return;
  const message = { type: EXTENSION_PANEL_RESPONSE_TYPE, payload };
  const checked = validateExtensionPanelMessage(message);
  if (!checked.ok) return;
  try {
    target.postMessage(checked.value, '*');
  } catch {
    /* the panel frame may already be gone */
  }
}

function panelHostFailure(
  view: ExtensionPanelView,
  requestId: string | null,
  code: 'INVALID_CONFIG' | 'LOAD_FAILED' | 'EXTENSION_NOT_FOUND',
  message: string,
): void {
  postPanelResponse(view, { requestId, ok: false, error: extensionError(code, message) });
}

/**
 * Safe fallback for a panel that cannot build a per-sound form itself: open the
 * normal Extensions detail dialog and focus the existing Per sound row. The
 * form uses the same host validation and save path as manual edits.
 */
async function openChoiceFormFromPanel(view: ExtensionPanelView, message: unknown): Promise<void> {
  const raw = isChoiceObject(message) ? message.payload : null;
  if (!isChoiceObject(raw)) {
    panelHostFailure(view, null, 'INVALID_CONFIG', 'The panel request payload must be a JSON object.');
    return;
  }
  const requestId = isExtensionPanelRequestId(raw.requestId) ? raw.requestId : null;
  if (!requestId) {
    panelHostFailure(
      view,
      null,
      'INVALID_CONFIG',
      'requestId must be a non-empty string of at most 80 characters.',
    );
    return;
  }
  for (const key of Object.keys(raw).sort()) {
    if (key !== 'requestId' && key !== 'soundId') {
      panelHostFailure(view, requestId, 'INVALID_CONFIG', `payload.${key} is not allowed for this request.`);
      return;
    }
  }
  const soundId = typeof raw.soundId === 'string' ? raw.soundId : '';
  if (!isSoundId(soundId)) {
    panelHostFailure(view, requestId, 'INVALID_CONFIG', 'soundId is not valid.');
    return;
  }
  const entry = installedById(view.id);
  if (!entry) {
    panelHostFailure(view, requestId, 'EXTENSION_NOT_FOUND', `Extension "${view.id}" is not installed.`);
    return;
  }
  if (!isActiveInstalled(entry)) {
    panelHostFailure(view, requestId, 'LOAD_FAILED', `Extension "${view.id}" is not active and ready.`);
    return;
  }
  const detail = await fetchDetails(view.id);
  if (!detail) {
    panelHostFailure(
      view,
      requestId,
      'LOAD_FAILED',
      `Could not read the manifest for extension "${view.id}".`,
    );
    return;
  }
  const latest = installedById(view.id);
  if (!latest || !isActiveInstalled(latest)) {
    panelHostFailure(view, requestId, 'LOAD_FAILED', `Extension "${view.id}" is not active and ready.`);
    return;
  }
  const manifest = detail.manifest;
  if (!manifest.panel) {
    panelHostFailure(view, requestId, 'INVALID_CONFIG', `Extension "${view.id}" does not declare a panel.`);
    return;
  }
  const allowed =
    manifest.sounds === 'any' || (Array.isArray(manifest.sounds) && manifest.sounds.includes(soundId));
  if (!allowed) {
    panelHostFailure(
      view,
      requestId,
      'INVALID_CONFIG',
      `Sound "${soundId}" is not in the sound list of extension "${view.id}".`,
    );
    return;
  }
  const librarySounds = Array.isArray(state.lib?.sounds) ? state.lib.sounds : [];
  if (!librarySounds.some((sound) => sound && sound.id === soundId)) {
    panelHostFailure(view, requestId, 'INVALID_CONFIG', `Sound "${soundId}" is not in the sound library.`);
    return;
  }
  setView('extensions');
  await openExtensionDetail(view.id);
  let row: Element | null = null;
  if (openDialog) {
    for (const candidate of openDialog.querySelectorAll('.extensionSoundRow')) {
      if (candidate.getAttribute('data-sound-id') === soundId) {
        row = candidate;
        break;
      }
    }
  }
  if (!row) {
    panelHostFailure(
      view,
      requestId,
      'INVALID_CONFIG',
      `The Per sound form for sound "${soundId}" could not be opened.`,
    );
    return;
  }
  if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
  const focusTarget = row.querySelector('input, select, textarea, button') as HTMLElement | null;
  if (focusTarget && typeof focusTarget.focus === 'function') focusTarget.focus();
  postPanelResponse(view, { requestId, ok: true, result: { soundId, opened: true } });
}

function createExtensionPanelView(entry: InstalledExtension): ExtensionPanelView {
  const id = entry.id;
  const detail = extensionsState.details.get(id);
  const name = detail?.manifest.name || panelRegistry.get(id)?.name || entry.name;
  const titleId = `extensionPanelTitle_${id}`;
  const titleEl = h('h2', { id: titleId, class: 'extensionPanelTitle', text: name });
  const summaryEl = h('p', { class: 'extensionPanelSummary', text: entry.description });
  const offTitleEl = h('strong', { text: `${name} is off` });
  const offTextEl = h('p', { text: 'Turn it on in Extensions to use this panel.' });
  const offNotice = h(
    'div',
    { class: 'extensionPanelOff' },
    h('div', { class: 'extensionPanelOffMessage', role: 'status' }, offTitleEl, offTextEl),
    h('button', {
      class: 'btn',
      type: 'button',
      text: 'Open Extensions',
      'data-extension-action': 'open-extensions',
      onclick: () => setView('extensions'),
    }),
  );
  const iframe = h('iframe', {
    class: 'extensionPanelFrame extensionPanelPageFrame',
    sandbox: 'allow-scripts',
    referrerpolicy: 'no-referrer',
    title: `${name} panel`,
  }) as HTMLIFrameElement;
  iframe.hidden = true;
  const root = h(
    'section',
    {
      class: 'view extensionPanelView',
      'data-extension-panel-view': id,
      'aria-labelledby': titleId,
    },
    h('header', { class: 'pageHead' }, h('div', { class: 'pageHeadCopy' }, titleEl, summaryEl)),
    h('div', { class: 'extensionPanelBody' }, offNotice, iframe),
  ) as HTMLElement;
  root.hidden = true;

  const view: ExtensionPanelView = {
    id,
    root,
    titleEl,
    summaryEl,
    offNotice,
    offTitleEl,
    offTextEl,
    iframe,
    frameLoaded: false,
    open: false,
    cleanup: () => undefined,
  };

  const relayToHost = (event: Event) => {
    const messageEvent = event as MessageEvent;
    if (messageEvent.source !== view.iframe.contentWindow) return;
    if (!view.open || state.view !== extensionPanelView(id)) return;
    const checked = validateExtensionPanelMessage(messageEvent.data);
    if (!checked.ok) {
      const raw = messageEvent.data;
      if (
        isChoiceObject(raw) &&
        isExtensionPanelProtocolType(raw.type) &&
        raw.type !== EXTENSION_PANEL_RESPONSE_TYPE
      ) {
        const payload = isChoiceObject(raw.payload) ? raw.payload : null;
        const requestId = payload && isExtensionPanelRequestId(payload.requestId) ? payload.requestId : null;
        postPanelResponse(view, {
          requestId,
          ok: false,
          error: extensionError(
            'INVALID_CONFIG',
            `The panel request is invalid: ${checked.errors.join('; ').slice(0, 300)}.`,
          ),
        });
      }
      return;
    }
    if (checked.value.type === EXTENSION_PANEL_OPEN_CHOICE_FORM_TYPE) {
      void openChoiceFormFromPanel(view, checked.value);
      return;
    }
    const pending = Promise.resolve(window.api.sendExtensionPanelMessage(id, checked.value));
    if (checked.value.type === 'sidetone.saveSettings') {
      // A settings save can reload or stop the active extension. Refresh the
      // installed state so the open panel view switches to its off notice
      // instead of waiting for host requests that are now rejected.
      void pending
        .catch(() => undefined)
        .then(() => refreshExtensions({ refreshIndex: false, force: true }))
        .catch(() => undefined);
    }
  };
  window.addEventListener('message', relayToHost);
  const stopMainListener = window.api.onExtensionPanelMessage((payload) => {
    if (!payload || payload.id !== id) return;
    if (!view.open || state.view !== extensionPanelView(id)) return;
    const target = view.iframe.contentWindow;
    if (target) target.postMessage(payload.message, '*');
  });
  view.cleanup = () => {
    window.removeEventListener('message', relayToHost);
    stopMainListener();
  };

  panelViews.set(id, view);
  const appMain = $<HTMLElement>('appMain');
  const bottomStack = appMain.querySelector('.bottomStack');
  if (bottomStack) appMain.insertBefore(root, bottomStack);
  else appMain.append(root);
  return view;
}

function updatePanelView(view: ExtensionPanelView, entry: InstalledExtension): void {
  const id = view.id;
  const detail = extensionsState.details.get(id);
  const name = detail?.manifest.name || panelRegistry.get(id)?.name || entry.name;
  const active = state.view === extensionPanelView(id);
  const live = entry.enabled && entry.status === 'ready';
  view.titleEl.textContent = name;
  view.summaryEl.textContent = entry.description;
  view.iframe.setAttribute('title', `${name} panel`);
  view.root.hidden = !active;
  if (active && live) {
    view.offNotice.hidden = true;
    setPanelViewOpen(view, true);
    if (!view.frameLoaded) {
      view.iframe.setAttribute('src', extensionPanelUrl(id));
      view.frameLoaded = true;
    }
    view.iframe.hidden = false;
    return;
  }
  view.iframe.hidden = true;
  setPanelViewOpen(view, false);
  view.offTitleEl.textContent = entry.enabled ? `${name} is not ready` : `${name} is off`;
  view.offTextEl.textContent = entry.enabled
    ? 'Open Extensions to finish setup or read the error.'
    : 'Turn it on in Extensions to use this panel.';
  view.offNotice.hidden = !active;
}

function activateExtensionPanel(id: string): ExtensionPanelView | undefined {
  const entry = installedById(id);
  if (!entry || !extensionHasPanel(id)) return undefined;
  const view = panelViews.get(id) ?? createExtensionPanelView(entry);
  updatePanelView(view, entry);
  return view;
}

function disposePanelView(view: ExtensionPanelView, notify: boolean): void {
  if (notify) setPanelViewOpen(view, false);
  view.cleanup();
  view.root.remove();
  panelViews.delete(view.id);
}

/** Sync one mounted view with its extension; true when the active view had to close. */
function syncPanelView(view: ExtensionPanelView): boolean {
  const entry = installedById(view.id);
  if (!entry || !extensionHasPanel(view.id)) {
    const wasActive = state.view === extensionPanelView(view.id);
    disposePanelView(view, true);
    return wasActive;
  }
  updatePanelView(view, entry);
  return false;
}

function handleExtensionPanelView(id: string | null): void {
  refreshPanelRegistry();
  if (id !== null && !panelViews.has(id) && !activateExtensionPanel(id)) {
    if (state.view === extensionPanelView(id)) setView('extensions');
    return;
  }
  let closeActive = false;
  for (const view of [...panelViews.values()]) {
    if (syncPanelView(view)) closeActive = true;
  }
  if (closeActive) {
    setView('extensions');
    return;
  }
  syncExtensionNavActive();
}

function syncExtensionPanels(): void {
  let closeActive = false;
  for (const view of [...panelViews.values()]) {
    if (syncPanelView(view)) closeActive = true;
  }
  if (closeActive) {
    setView('extensions');
    return;
  }
  const activeId = extensionPanelId(state.view);
  if (activeId !== null && !panelViews.has(activeId)) {
    if (extensionHasPanel(activeId)) activateExtensionPanel(activeId);
    else {
      setView('extensions');
      return;
    }
  }
  syncExtensionNavActive();
}

/** Remove every mounted panel view, its listeners and the extra sidebar items. */
export function closeAllExtensionPanels(): void {
  for (const view of [...panelViews.values()]) {
    view.cleanup();
    view.root.remove();
  }
  panelViews.clear();
  panelRegistry.clear();
  panelNavButtons = new Map();
  const container = $<HTMLElement>('navExtensionPanels');
  if (container) container.replaceChildren();
}

async function loadAvailableIcons(entries: ExtensionIndexEntry[]): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const entry of entries) {
    if (typeof entry.iconUrl !== 'string' || entry.iconUrl.length === 0) continue;
    const key = indexIconKey(entry);
    if (
      extensionsState.icons.has(key) ||
      extensionsState.iconFailures.has(key) ||
      extensionsState.iconRequests.has(key)
    ) {
      continue;
    }
    extensionsState.iconRequests.add(key);
    jobs.push(
      (async () => {
        try {
          const result = await window.api.getExtensionIcon(entry.id);
          if (
            result &&
            result.ok &&
            typeof result.icon === 'string' &&
            result.icon.startsWith('data:image/png;base64,')
          ) {
            extensionsState.icons.set(key, result.icon);
          } else {
            extensionsState.iconFailures.add(key);
          }
        } catch {
          extensionsState.iconFailures.add(key);
        } finally {
          extensionsState.iconRequests.delete(key);
        }
      })(),
    );
  }
  await Promise.all(jobs);
}

function indexUpdateFor(entry: InstalledExtension): ExtensionIndexEntry | undefined {
  const indexEntry = availableById(entry.id);
  return indexEntry && isNewerExtensionRelease(indexEntry.releaseTag, entry.version)
    ? indexEntry
    : undefined;
}

function updateAllCounts(run: UpdateAllRun): { succeeded: number; failed: number; skipped: number } {
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  for (const result of run.results) {
    if (result.status === 'ok') succeeded += 1;
    else if (result.status === 'failed') failed += 1;
    else skipped += 1;
  }
  return { succeeded, failed, skipped };
}

function updateAllSummary(run: UpdateAllRun): string {
  const { succeeded, failed, skipped } = updateAllCounts(run);
  return `Update all finished: ${succeeded} succeeded, ${failed} failed, ${skipped} skipped.`;
}

function upsertInstalled(extension: InstalledExtension): void {
  const index = extensionsState.installed.findIndex((entry) => entry.id === extension.id);
  if (index < 0) extensionsState.installed = [...extensionsState.installed, extension];
  else {
    const next = [...extensionsState.installed];
    next[index] = extension;
    extensionsState.installed = next;
  }
}

function updateDetailExtension(extension: InstalledExtension): void {
  const detail = extensionsState.details.get(extension.id);
  if (detail) extensionsState.details.set(extension.id, { ...detail, extension });
}

function updateDetailSecret(id: string, secret: ExtensionSecretInfo, available: boolean): void {
  const detail = extensionsState.details.get(id);
  if (!detail) return;
  const secrets = Array.isArray(detail.secrets) ? detail.secrets : [];
  const nextSecrets = secrets.some((entry) => entry.name === secret.name)
    ? secrets.map((entry) => (entry.name === secret.name ? { ...secret } : entry))
    : [...secrets, { ...secret }];
  extensionsState.details.set(id, { ...detail, secrets: nextSecrets, secureStorageAvailable: available });
}

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left === 'object' && left !== null && right !== null) {
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return false;
    }
  }
  return false;
}

function setOwnValue(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

function extensionAuthor(
  entry: InstalledExtension | undefined,
  indexEntry: ExtensionIndexEntry | undefined,
): string | undefined {
  return extensionAuthorFromRepo(entry?.source?.repo) ?? extensionAuthorFromRepo(indexEntry?.repo);
}

function authorLine(author: string | undefined): HTMLElement | null {
  if (!author) return null;
  return h('p', { class: 'extensionAuthor', text: `by: ${author}` });
}

function displayVersion(raw: string | undefined): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return 'unknown';
  return text.startsWith('v') || text.startsWith('V') ? text : `v${text}`;
}

function formatLastActivity(activity: ExtensionLastActivity): string {
  const date = new Date(activity.at);
  const time = Number.isNaN(date.getTime())
    ? ''
    : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (activity.ok) {
    const tail = activity.detail || 'ok';
    return `Last activity: ${time ? `${time}, ${tail}` : tail}`;
  }
  const code = activity.code ?? 'LOAD_FAILED';
  return `Last activity: ${time ? `${time}, error (${code})` : `error (${code})`}`;
}

function enumLabel(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'None';
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function iconNode(icon: string | undefined, large = false): HTMLElement {
  const extra = large ? ' extensionIconLarge' : '';
  if (typeof icon === 'string' && icon.startsWith('data:image/png;base64,')) {
    return h('img', { class: `extensionIcon${extra}`, src: icon, alt: '' }) as HTMLImageElement;
  }
  return h('span', {
    class: `extensionIcon extensionIconFallback${extra}`,
    'aria-hidden': 'true',
    text: '🧩',
  });
}

function iconWrap(icon: string | undefined, large = false): HTMLElement {
  return h('span', { class: `extensionIconWrap${large ? ' extensionIconWrapLarge' : ''}` }, iconNode(icon, large));
}

function statusPill(status: ExtensionStatus): HTMLElement {
  return h('span', {
    class: `extensionStatus extensionStatus-${status}`,
    text: extensionStatusLabel(status) || 'Off',
  });
}

function statusAndError(entry: InstalledExtension): HTMLElement {
  const box = h('div', { class: 'extensionStatusBox' }, statusPill(entry.status));
  if (entry.error && (entry.status === 'error' || entry.status === 'ready')) {
    const text = entry.status === 'ready' ? `Last error: ${entry.error.message}` : entry.error.message;
    box.append(h('p', { class: 'extensionError', role: 'status', text }));
  }
  return box;
}

function isActiveInstalled(entry: InstalledExtension): boolean {
  return entry.enabled && entry.status === 'ready';
}

function updateAllBanner(run: UpdateAllRun): HTMLElement {
  const running = run.active;
  const counts = updateAllCounts(run);
  const title = running ? 'Updating extensions' : 'Update all finished';
  const progressText = running
    ? `Updating ${run.currentName ?? 'extensions'} (${run.position} of ${run.total})…`
    : `${counts.succeeded} succeeded, ${counts.failed} failed, ${counts.skipped} skipped.`;
  const banner = h(
    'div',
    {
      class: 'extensionBanner extensionUpdateAllBanner',
      role: 'status',
      'aria-live': 'polite',
      'data-update-all-state': running ? 'running' : 'done',
    },
    h('strong', { text: title }),
    h('span', { class: 'extensionUpdateAllText', text: progressText }),
  );
  if (running) {
    banner.append(
      h('progress', {
        class: 'extensionUpdateAllProgress',
        max: run.total,
        value: run.results.length,
      }),
    );
  } else if (run.results.length > 0) {
    const details = h('ul', { class: 'extensionUpdateAllDetails' });
    for (const result of run.results) {
      const text =
        result.status === 'ok'
          ? `Updated ${result.name}`
          : result.status === 'failed'
            ? `Failed ${result.name}: ${result.message}`
            : `Skipped ${result.name}: ${result.reason}`;
      details.append(
        h('li', {
          class: 'extensionUpdateAllDetail',
          'data-update-all-extension-id': result.id,
          'data-update-all-outcome': result.status,
          text,
        }),
      );
    }
    banner.append(details);
  }
  return banner;
}

async function fetchDetails(id: string, generation?: number): Promise<DetailOk | undefined> {
  try {
    const result = await window.api.getExtensionDetails(id);
    if (generation !== undefined && generation !== extensionsState.generation) return undefined;
    if (result && result.ok) {
      extensionsState.details.set(id, result);
      extensionsState.detailErrors.delete(id);
      return result;
    }
    const error =
      result && !result.ok && result.error
        ? result.error
        : extensionError('LOAD_FAILED', `Could not read the details for "${id}".`);
    extensionsState.details.delete(id);
    extensionsState.detailErrors.set(id, error);
  } catch (err) {
    if (generation !== undefined && generation !== extensionsState.generation) return undefined;
    extensionsState.details.delete(id);
    extensionsState.detailErrors.set(
      id,
      extensionError('LOAD_FAILED', `Could not read the details for "${id}": ${extensionErrorMessage(err)}`),
    );
  }
  return undefined;
}

async function loadAllDetails(generation: number): Promise<void> {
  const installedIds = new Set(extensionsState.installed.map((entry) => entry.id));
  for (const id of [...extensionsState.details.keys()]) {
    if (!installedIds.has(id)) extensionsState.details.delete(id);
  }
  for (const id of [...extensionsState.detailErrors.keys()]) {
    if (!installedIds.has(id)) extensionsState.detailErrors.delete(id);
  }
  await Promise.all(
    extensionsState.installed.map(async (entry) => {
      if (extensionsState.details.has(entry.id)) return;
      await fetchDetails(entry.id, generation);
    }),
  );
}

/**
 * Load installed extensions from disk and available extensions from the index
 * in parallel. Installed cards appear as soon as the local file is read; a
 * broken or offline index only adds a banner and leaves installed entries be.
 */
export function refreshExtensions(options: { refreshIndex?: boolean; force?: boolean } = {}): Promise<void> {
  if (extensionsState.refreshPromise && !options.force) return extensionsState.refreshPromise;
  const refreshIndex = options.refreshIndex !== false;
  extensionsState.started = true;
  const generation = ++extensionsState.generation;
  extensionsState.loadingInstalled = true;
  if (refreshIndex) {
    extensionsState.loadingIndex = true;
    extensionsState.iconFailures.clear();
  }
  renderExtensionsPage();

  const task = (async () => {
    const installedTask = (async () => {
      try {
        const list = await window.api.listInstalledExtensions();
        if (generation !== extensionsState.generation) return;
        extensionsState.installed = Array.isArray(list) ? list : [];
        extensionsState.installedError = null;
        extensionsState.loadingInstalled = false;
        await loadAllDetails(generation);
        if (generation !== extensionsState.generation) return;
        renderExtensionsPage();
      } catch (err) {
        if (generation !== extensionsState.generation) return;
        extensionsState.installedError = extensionErrorMessage(err);
        extensionsState.loadingInstalled = false;
        renderExtensionsPage();
      }
    })();

    const indexTask = refreshIndex
      ? (async () => {
          try {
            const result = await window.api.listAvailableExtensions();
            if (generation !== extensionsState.generation) return;
            if (result && result.ok) {
              extensionsState.available = result.extensions;
              extensionsState.indexError = null;
              extensionsState.indexOk = true;
              extensionsState.loadingIndex = false;
              renderExtensionsPage();
              await loadAvailableIcons(extensionsState.available);
              if (generation !== extensionsState.generation) return;
              if (extensionsState.selectedId) updateOpenDialogIcon(extensionsState.selectedId);
            } else {
              extensionsState.available = [];
              extensionsState.indexError =
                result && !result.ok && result.error
                  ? result.error
                  : extensionError('INDEX_UNAVAILABLE', 'Could not read the extension index.');
              extensionsState.indexOk = false;
            }
          } catch (err) {
            if (generation !== extensionsState.generation) return;
            extensionsState.available = [];
            extensionsState.indexError = extensionError(
              'INDEX_UNAVAILABLE',
              `Could not read the extension index: ${extensionErrorMessage(err)}`,
            );
            extensionsState.indexOk = false;
          }
          if (generation !== extensionsState.generation) return;
          extensionsState.loadingIndex = false;
          renderExtensionsPage();
        })()
      : Promise.resolve();

    const warningTask = (async () => {
      try {
        const warning = await window.api.getExtensionStoreWarning();
        if (generation !== extensionsState.generation) return;
        extensionsState.storeWarning = typeof warning === 'string' && warning.trim() ? warning : null;
      } catch {
        /* The warning channel is optional; installed extensions still load. */
      }
    })();

    await Promise.all([installedTask, indexTask, warningTask]);
    if (generation === extensionsState.generation) renderExtensionsPage();
  })().finally(() => {
    if (generation === extensionsState.generation) {
      extensionsState.loadingInstalled = false;
      if (refreshIndex) extensionsState.loadingIndex = false;
      extensionsState.refreshPromise = null;
    }
  });

  extensionsState.refreshPromise = task;
  return task;
}

function renderExtensionsPage(): void {
  refreshPanelRegistry();
  renderExtensionNav();
  syncExtensionPanels();
  const body = $<HTMLElement>('extensionsBody');
  const summary = $<HTMLElement>('extensionsSummary');
  if (!body || !summary) return;

  const installedIds = new Set(extensionsState.installed.map((entry) => entry.id));
  const available = extensionsState.available.filter((entry) => !installedIds.has(entry.id));
  const updates = extensionsState.installed.filter((entry) => Boolean(indexUpdateFor(entry)));
  const runningUpdateAll = Boolean(extensionsState.updateAll?.active);

  const updateAllBtn = $<HTMLButtonElement>('btnExtensionsUpdateAll');
  if (updateAllBtn) {
    const showUpdateAll = runningUpdateAll || updates.length >= 2;
    updateAllBtn.hidden = !showUpdateAll;
    updateAllBtn.disabled = runningUpdateAll || extensionsState.installed.some((entry) => extensionsState.busy.has(entry.id));
    updateAllBtn.textContent = runningUpdateAll ? 'Updating…' : `Update all (${updates.length})`;
  }
  const refreshBtn = $<HTMLButtonElement>('btnExtensionsRefresh');
  if (refreshBtn) refreshBtn.disabled = runningUpdateAll;

  const summaryParts: string[] = [];
  if (extensionsState.loadingInstalled && extensionsState.installed.length === 0) {
    summaryParts.push('Loading installed extensions…');
  } else {
    summaryParts.push(`${extensionsState.installed.length} installed`);
  }
  if (extensionsState.loadingIndex) summaryParts.push('looking for extensions…');
  else if (extensionsState.indexOk) summaryParts.push(`${available.length} available`);
  else if (extensionsState.indexError) summaryParts.push('index unavailable');
  summary.textContent = summaryParts.join(' · ');

  const nodes: (HTMLElement | string)[] = [];

  if (extensionsState.installedError) {
    nodes.push(
      h(
        'div',
        { class: 'extensionBanner extensionBannerWarn', role: 'status' },
        h('strong', { text: 'Could not read installed extensions.' }),
        h('span', { text: extensionsState.installedError }),
      ),
    );
  }
  if (extensionsState.storeWarning) {
    nodes.push(
      h(
        'div',
        { class: 'extensionBanner extensionBannerWarn', role: 'status' },
        h('strong', { text: 'The saved extension state was damaged.' }),
        h('span', { text: extensionsState.storeWarning }),
      ),
    );
  }
  if (extensionsState.indexError) {
    nodes.push(
      h(
        'div',
        { class: 'extensionBanner extensionBannerWarn', role: 'status' },
        h('strong', { text: 'Could not load the extension index.' }),
        h('span', { text: extensionsState.indexError.message }),
        h('span', { class: 'hint', text: 'Installed extensions still work offline. Press Refresh to try again.' }),
      ),
    );
  }
  if (extensionsState.updateAll) nodes.push(updateAllBanner(extensionsState.updateAll));

  if (extensionsState.installed.length > 0) {
    nodes.push(
      h(
        'div',
        { class: 'extensionSectionHead' },
        h('h3', { text: 'Installed' }),
        h('span', {
          class: 'hint',
          text: `${extensionsState.installed.length} extension${extensionsState.installed.length === 1 ? '' : 's'}`,
        }),
      ),
    );
    const grid = h('div', { class: 'extensionGrid' });
    for (const entry of extensionsState.installed) grid.append(installedCard(entry));
    nodes.push(grid);
  }

  if (available.length > 0) {
    nodes.push(
      h(
        'div',
        { class: 'extensionSectionHead' },
        h('h3', { text: 'Available' }),
        h('span', {
          class: 'hint',
          text: `${available.length} extension${available.length === 1 ? '' : 's'} in the index`,
        }),
      ),
    );
    const grid = h('div', { class: 'extensionGrid' });
    for (const entry of available) grid.append(availableCard(entry));
    nodes.push(grid);
  }

  if (extensionsState.loadingInstalled && extensionsState.installed.length === 0) {
    nodes.push(h('p', { class: 'hint extensionLoading', role: 'status', text: 'Loading installed extensions…' }));
  }
  if (extensionsState.loadingIndex) {
    nodes.push(h('p', { class: 'hint extensionLoading', role: 'status', text: 'Looking for extensions in the index…' }));
  }

  if (
    !extensionsState.loadingInstalled &&
    !extensionsState.loadingIndex &&
    extensionsState.installed.length === 0 &&
    available.length === 0
  ) {
    nodes.push(
      h(
        'div',
        { class: 'extensionEmpty' },
        h('strong', { text: 'No extensions yet' }),
        h('p', {
          text: extensionsState.indexError
            ? 'The extension index is not available right now. Press Refresh to try again.'
            : 'There are no extensions in the index and none are installed. Press Refresh to check again.',
        }),
      ),
    );
  }

  body.replaceChildren(...nodes);
}

function installedCard(entry: InstalledExtension): HTMLElement {
  const detail = extensionsState.details.get(entry.id);
  const busy = extensionsState.busy.has(entry.id);
  const updateEntry = indexUpdateFor(entry);
  const card = h('article', { class: 'card extensionCard', 'data-extension-id': entry.id });
  const titleRow = h(
    'div',
    { class: 'extensionCardTitleRow' },
    h('h4', { class: 'extensionName', text: entry.name }),
    h('span', { class: 'extensionVersion', text: `Version ${displayVersion(entry.version)}` }),
  );
  const head = h(
    'div',
    { class: 'extensionCardHead' },
    iconWrap(extensionIconFor(entry.id, detail)),
    h(
      'div',
      { class: 'extensionCardCopy' },
      titleRow,
      authorLine(extensionAuthor(entry, availableById(entry.id))),
      h('p', { class: 'extensionDescription', text: entry.description }),
    ),
  );
  card.append(head);
  card.append(statusAndError(entry));
  if (updateEntry) {
    card.append(
      h('p', {
        class: 'extensionUpdateAvailable',
        role: 'status',
        text: `Update available: ${displayVersion(updateEntry.releaseTag)}`,
      }),
    );
  }

  const cardError = extensionsState.cardErrors.get(entry.id);
  if (cardError) {
    card.append(
      h('p', { class: 'extensionError extensionCardError', role: 'status', text: cardError }),
    );
  }

  const toggle = h('input', {
    class: 'switch extensionToggleInput',
    type: 'checkbox',
    'aria-label': `Enable ${entry.name}`,
    'data-extension-action': 'toggle',
  }) as HTMLInputElement;
  toggle.checked = entry.enabled;
  toggle.disabled = busy;
  toggle.addEventListener('change', () => {
    void setExtensionEnabled(entry.id, toggle.checked);
  });
  const toggleLabel = h(
    'label',
    {
      class: 'extensionToggle',
      title: entry.enabled ? `Turn ${entry.name} off` : `Turn ${entry.name} on`,
    },
    toggle,
    h('span', { class: 'extensionToggleText', text: entry.enabled ? 'On' : 'Off' }),
  );
  const detailsBtn = h('button', {
    class: 'btn ghost small',
    type: 'button',
    text: 'Details',
    'data-extension-action': 'details',
    onclick: () => {
      void openExtensionDetail(entry.id);
    },
  }) as HTMLButtonElement;
  const updateAllRunning = Boolean(extensionsState.updateAll?.active);
  const updateDisabled = busy || updateAllRunning;
  const actions: HTMLElement[] = [toggleLabel];
  if (updateEntry) {
    const updateBtn = h('button', {
      class: 'btn primary small',
      type: 'button',
      text: busy ? 'Updating…' : 'Update',
      'data-extension-action': 'update',
      disabled: updateDisabled,
      onclick: () => {
        if (extensionsState.busy.has(entry.id) || extensionsState.updateAll?.active) return;
        void updateExtensionById(entry.id);
      },
    }) as HTMLButtonElement;
    updateBtn.disabled = updateDisabled;
    actions.push(updateBtn);
  }
  actions.push(detailsBtn);
  card.append(h('div', { class: 'extensionCardActions' }, ...actions));
  return card;
}

function availableCard(entry: ExtensionIndexEntry): HTMLElement {
  const busy = extensionsState.busy.has(entry.id);
  const card = h('article', { class: 'card extensionCard', 'data-extension-id': entry.id });
  const head = h(
    'div',
    { class: 'extensionCardHead' },
    iconWrap(indexIconFor(entry)),
    h(
      'div',
      { class: 'extensionCardCopy' },
      h(
        'div',
        { class: 'extensionCardTitleRow' },
        h('h4', { class: 'extensionName', text: entry.name }),
        h('span', { class: 'extensionVersion', text: `Version ${displayVersion(entry.releaseTag)}` }),
      ),
      authorLine(extensionAuthor(undefined, entry)),
      h('p', { class: 'extensionDescription', text: entry.description }),
    ),
  );
  card.append(head);
  card.append(h('div', { class: 'extensionStatusBox' }, statusPill('off')));
  const cardError = extensionsState.cardErrors.get(entry.id);
  if (cardError) {
    card.append(
      h('p', { class: 'extensionError extensionCardError', role: 'status', text: cardError }),
    );
  }
  const installBtn = h('button', {
    class: 'btn primary small',
    type: 'button',
    text: busy ? 'Installing…' : 'Install',
    'data-extension-action': 'install',
    disabled: busy,
    onclick: () => {
      void installExtensionById(entry.id);
    },
  }) as HTMLButtonElement;
  installBtn.disabled = busy;
  const detailsBtn = h('button', {
    class: 'btn ghost small',
    type: 'button',
    text: 'Details',
    'data-extension-action': 'details',
    onclick: () => {
      void openExtensionDetail(entry.id);
    },
  }) as HTMLButtonElement;
  card.append(h('div', { class: 'extensionCardActions' }, installBtn, detailsBtn));
  return card;
}

async function installOrUpdateExtension(
  id: string,
  update: boolean,
  options: { quiet?: boolean } = {},
): Promise<ExtensionActionOutcome> {
  const fallbackName = installedById(id)?.name ?? availableById(id)?.name ?? id;
  if (extensionsState.busy.has(id)) {
    return { status: 'skipped', id, name: fallbackName, reason: 'Another action is already running for this extension.' };
  }
  extensionsState.busy.add(id);
  extensionsState.cardErrors.delete(id);
  renderExtensionsPage();
  const verb = update ? 'update' : 'install';
  try {
    const result = await window.api.installExtension(id);
    if (result.extension) {
      upsertInstalled(result.extension);
      updateDetailExtension(result.extension);
    }
    if (result.ok) {
      await fetchDetails(id);
      const name = result.extension?.name ?? installedById(id)?.name ?? id;
      if (!options.quiet) toast(update ? `Updated ${name}` : `Installed ${name}`);
      return { status: 'ok', id, name };
    }
    const name = result.extension?.name ?? installedById(id)?.name ?? fallbackName;
    extensionsState.cardErrors.set(id, result.error.message);
    if (!options.quiet) toast(`Could not ${verb}: ${result.error.message}`, true);
    return { status: 'failed', id, name, message: result.error.message };
  } catch (err) {
    const message = extensionErrorMessage(err);
    const name = installedById(id)?.name ?? fallbackName;
    extensionsState.cardErrors.set(id, message);
    if (!options.quiet) toast(`Could not ${verb}: ${message}`, true);
    return { status: 'failed', id, name, message };
  } finally {
    extensionsState.busy.delete(id);
    renderExtensionsPage();
  }
}

export async function installExtensionById(id: string): Promise<void> {
  await installOrUpdateExtension(id, false);
}

export async function updateExtensionById(id: string): Promise<void> {
  if (extensionsState.updateAll?.active) return;
  await installOrUpdateExtension(id, true);
}

function refreshOpenUpdateControls(): void {
  if (!openDialog || !dialogState) return;
  const button = openDialog.querySelector('[data-extension-action="update"]') as HTMLButtonElement | null;
  if (!button) return;
  const busyHere = extensionsState.busy.has(dialogState.id);
  const updateAllRunning = Boolean(extensionsState.updateAll?.active);
  button.disabled = busyHere || updateAllRunning;
  button.textContent = busyHere ? 'Updating…' : 'Update';
}

function refreshOpenDialogAfterUpdate(id: string): void {
  if (!openDialog || !dialogState || dialogState.id !== id) return;
  const entry = installedById(id);
  if (entry) {
    const versionEl = openDialog.querySelector('.extensionDialogHead .extensionVersion');
    if (versionEl) versionEl.textContent = `Version ${displayVersion(entry.version)}`;
  }
  updateOpenDialogIcon(id);
  const updateEntry = entry ? indexUpdateFor(entry) : undefined;
  const notice = openDialog.querySelector('.extensionUpdateNotice');
  if (!updateEntry) {
    if (notice) notice.remove();
  } else if (notice) {
    const versionEl = notice.querySelector('.extensionUpdateVersion');
    if (versionEl) versionEl.textContent = `Version ${displayVersion(updateEntry.releaseTag)} is available.`;
  }
  const detailErrorEl = openDialog.querySelector('.extensionDialogDetailError');
  if (detailErrorEl) {
    const old = detailErrorEl.querySelector('.extensionDialogCardError');
    if (old) old.remove();
    const cardError = extensionsState.cardErrors.get(id);
    if (cardError) {
      detailErrorEl.append(
        h('p', { class: 'extensionError extensionDialogCardError', role: 'status', text: cardError }),
      );
    }
  }
  refreshOpenUpdateControls();
  paintDialogStatus();
}

/**
 * Update every installed extension that has a newer release, one after the
 * other, with the same install route as a single Update. Each extension keeps
 * its own on/off state. A failure marks that extension and the run continues.
 */
export async function updateAllExtensions(): Promise<void> {
  if (extensionsState.updateAll?.active) return;
  const targets = extensionsState.installed
    .filter((entry) => Boolean(indexUpdateFor(entry)))
    .map((entry) => ({ id: entry.id, name: entry.name }));
  if (targets.length < 2) return;
  const run: UpdateAllRun = {
    active: true,
    total: targets.length,
    position: 0,
    currentName: null,
    results: [],
  };
  extensionsState.updateAll = run;
  renderExtensionsPage();
  refreshOpenUpdateControls();
  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index];
    const current = installedById(target.id);
    run.position = index + 1;
    run.currentName = current?.name ?? target.name;
    renderExtensionsPage();
    let outcome: ExtensionActionOutcome;
    if (!current) {
      outcome = {
        status: 'skipped',
        id: target.id,
        name: run.currentName,
        reason: 'The extension is no longer installed.',
      };
    } else if (!indexUpdateFor(current)) {
      outcome = {
        status: 'skipped',
        id: target.id,
        name: run.currentName,
        reason: 'The update is no longer available.',
      };
    } else if (extensionsState.busy.has(target.id)) {
      outcome = {
        status: 'skipped',
        id: target.id,
        name: run.currentName,
        reason: 'Another action is already running for this extension.',
      };
    } else {
      outcome = await installOrUpdateExtension(target.id, true, { quiet: true });
    }
    run.results.push(outcome);
    run.currentName = null;
    renderExtensionsPage();
    if (extensionsState.selectedId === target.id) refreshOpenDialogAfterUpdate(target.id);
  }
  run.active = false;
  run.position = 0;
  run.currentName = null;
  renderExtensionsPage();
  refreshOpenUpdateControls();
  const summary = updateAllSummary(run);
  toast(summary, run.results.some((result) => result.status === 'failed'));
}

export async function setExtensionEnabled(id: string, enabled: boolean): Promise<void> {
  if (extensionsState.busy.has(id)) return;
  const entry = installedById(id);
  if (!entry) return;
  extensionsState.busy.add(id);
  extensionsState.cardErrors.delete(id);
  renderExtensionsPage();
  try {
    const result = enabled
      ? await window.api.enableExtension(id)
      : await window.api.disableExtension(id);
    if (result.extension) {
      upsertInstalled(result.extension);
      updateDetailExtension(result.extension);
    } else if (!result.ok) {
      const current = installedById(id);
      if (current) {
        const failed: InstalledExtension = {
          ...current,
          enabled: false,
          status: 'error',
          error: result.error,
        };
        upsertInstalled(failed);
        updateDetailExtension(failed);
      }
    }
    if (result.ok) {
      toast(enabled ? `${result.extension.name} is ready` : `${result.extension.name} is off`);
    } else {
      toast(
        enabled
          ? `Could not enable ${entry.name}: ${result.error.message}`
          : `Could not disable ${entry.name}: ${result.error.message}`,
        true,
      );
    }
  } catch (err) {
    const message = extensionErrorMessage(err);
    const current = installedById(id);
    if (current) {
      const failed: InstalledExtension = {
        ...current,
        enabled: false,
        status: 'error',
        error: extensionError('LOAD_FAILED', message),
      };
      upsertInstalled(failed);
      updateDetailExtension(failed);
    }
    extensionsState.cardErrors.set(id, message);
    toast(`Could not ${enabled ? 'enable' : 'disable'} ${entry.name}: ${message}`, true);
  } finally {
    extensionsState.busy.delete(id);
    if (extensionsState.selectedId === id) paintDialogStatus();
    renderExtensionsPage();
  }
}

function removeOpenDialog(): void {
  const node = openDialog;
  openDialog = null;
  dialogState = null;
  if (!node) return;
  try {
    if (node.open && typeof node.close === 'function') node.close();
  } catch {
    /* the window may already be closing */
  }
  node.remove();
}

export function closeExtensionDetail(): void {
  // Commit an edit that still has focus before the dialog goes away.
  const active = document.activeElement as HTMLElement | null;
  if (active && active !== document.body && typeof active.blur === 'function') active.blur();
  extensionsState.selectedId = null;
  removeOpenDialog();
}

export function dismissExtensionDialog(): boolean {
  if (!openDialog && extensionsState.selectedId === null) return false;
  closeExtensionDetail();
  return true;
}

export async function openExtensionDetail(id: string): Promise<void> {
  extensionsState.selectedId = id;
  const entry = installedById(id);
  if (entry) {
    // Always refresh details so secret status and storage availability are current.
    await fetchDetails(id);
  }
  if (extensionsState.selectedId !== id) return;
  buildDetailDialog(id);
  renderExtensionsPage();
}

function paintDialogStatus(): void {
  if (!dialogState?.statusEl) return;
  const { id, statusEl } = dialogState;
  statusEl.replaceChildren();
  const entry = installedById(id);
  const active = Boolean(entry && isActiveInstalled(entry));
  if (dialogState.testSection) dialogState.testSection.hidden = !active;
  if (dialogState.testBtn) {
    dialogState.testBtn.disabled = !active || extensionsState.busy.has(`test:${id}`);
  }
  if (dialogState.testSoundSelect) {
    dialogState.testSoundSelect.disabled = !active || extensionsState.busy.has(`test:${id}`);
  }
  if (entry) {
    statusEl.append(statusAndError(entry));
    if (entry.lastActivity) {
      statusEl.append(
        h('p', {
          class: 'hint extensionActivity',
          role: 'status',
          text: formatLastActivity(entry.lastActivity),
        }),
      );
    }
    return;
  }
  statusEl.append(h('div', { class: 'extensionStatusBox' }, statusPill('off')));
  const indexEntry = availableById(id);
  if (indexEntry) {
    statusEl.append(
      h('p', {
        class: 'hint extensionSource',
        text: `Available from ${indexEntry.repo} at ${indexEntry.releaseTag}.`,
      }),
    );
  }
}

function dialogHeader(id: string, detail: DetailOk | undefined): HTMLElement {
  const entry = installedById(id);
  const indexEntry = availableById(id);
  const name = entry?.name ?? indexEntry?.name ?? id;
  const version = entry?.version ?? indexEntry?.releaseTag ?? '';
  const closeBtn = h('button', {
    class: 'iconBtn extensionDialogClose',
    type: 'button',
    'aria-label': 'Close extension details',
    title: 'Close',
    text: '×',
    onclick: () => closeExtensionDetail(),
  }) as HTMLButtonElement;
  return h(
    'div',
    { class: 'extensionDialogHead' },
    iconWrap(extensionIconFor(id, detail), true),
    h(
      'div',
      { class: 'extensionDialogTitleCopy' },
      h('h2', { id: 'extensionDialogTitle', class: 'extensionDialogTitle', text: name }),
      h('span', { class: 'extensionVersion', text: `Version ${displayVersion(version)}` }),
      authorLine(extensionAuthor(entry, indexEntry)),
    ),
    closeBtn,
  );
}

function updateOpenDialogIcon(id: string): void {
  if (!openDialog || !dialogState || dialogState.id !== id) return;
  const wrap = openDialog.querySelector('.extensionDialogHead .extensionIconWrap');
  if (!wrap) return;
  const detail = installedById(id) ? extensionsState.details.get(id) : undefined;
  wrap.replaceChildren(iconNode(extensionIconFor(id, detail), true));
}

function permissionsSection(manifest: ExtensionManifest): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionPermissions' });
  section.append(h('h3', { text: 'Permissions' }));
  if (manifest.permissions.length === 0) {
    section.append(h('p', { class: 'hint extensionNoPermissions', text: 'This extension needs no special permissions.' }));
    return section;
  }
  const list = h('div', { class: 'extensionPermissionList' });
  for (const permission of manifest.permissions) {
    const label = EXTENSION_PERMISSION_LABELS[permission.name] ?? permission.name;
    list.append(
      h(
        'div',
        { class: 'extensionPermission', 'data-permission': permission.name },
        h('strong', { class: 'extensionPermissionName', text: label }),
        h('span', { class: 'extensionPermissionReason', text: permission.reason }),
      ),
    );
  }
  section.append(list);
  section.append(
    h('p', {
      class: 'hint extensionPermissionsNote',
      text: 'Permission labels show what the extension uses. They are not enforced until extensions run in a sandbox.',
    }),
  );
  return section;
}

function buildSettingControl(
  field: ExtensionSettingField,
  value: unknown,
  hasValue: boolean,
  id: string,
  dataAttr: 'data-setting-key' | 'data-choice-key' = 'data-setting-key',
): { node: HTMLElement; control: FormControl } {
  const labelText = `${field.title}${field.required ? ' *' : ''}`;
  const group = h('div', { class: 'extensionField', 'data-field-kind': field.kind, 'data-field-key': field.key });
  const control: FormControl = { field, hadValue: hasValue, originalValue: value };

  if (field.kind === 'boolean') {
    const input = h('input', {
      class: 'switch extensionSettingInput',
      id,
      name: field.key,
      type: 'checkbox',
      [dataAttr]: field.key,
    }) as HTMLInputElement;
    input.checked = value === true;
    const copy = h('span', { class: 'extensionFieldCopy' }, h('strong', { text: labelText }));
    if (field.description) copy.append(h('small', { class: 'hint', text: field.description }));
    control.input = input;
    group.append(h('label', { class: 'switchRow extensionSwitchRow', for: id }, copy, input));
    return { node: group, control };
  }

  group.append(h('label', { class: 'extensionFieldLabel', for: id, text: labelText }));

  if (field.kind === 'unsupported') {
    if (field.description) group.append(h('p', { class: 'hint', text: field.description }));
    group.append(
      h('p', {
        class: 'hint extensionUnsupported',
        text: 'This setting type is not supported in the form yet and stays as saved.',
      }),
    );
    return { node: group, control };
  }

  let input: HTMLInputElement | HTMLSelectElement;
  let optionHint: HTMLElement | null = null;
  if (field.kind === 'string') {
    const attrs: Record<string, unknown> = {
      class: 'edInput extensionSettingInput',
      id,
      name: field.key,
      type: 'text',
      [dataAttr]: field.key,
      value: typeof value === 'string' ? value : '',
    };
    if (field.minLength !== undefined) attrs.minlength = String(field.minLength);
    if (field.maxLength !== undefined) attrs.maxlength = String(field.maxLength);
    input = h('input', attrs) as HTMLInputElement;
  } else if (field.kind === 'number' || field.kind === 'integer') {
    const attrs: Record<string, unknown> = {
      class: 'edInput extensionSettingInput',
      id,
      name: field.key,
      type: 'number',
      inputmode: field.kind === 'integer' ? 'numeric' : 'decimal',
      [dataAttr]: field.key,
      value: typeof value === 'number' && Number.isFinite(value) ? String(value) : '',
      step: field.step !== undefined ? String(field.step) : field.kind === 'integer' ? '1' : 'any',
    };
    if (field.minimum !== undefined) attrs.min = String(field.minimum);
    if (field.maximum !== undefined) attrs.max = String(field.maximum);
    input = h('input', attrs) as HTMLInputElement;
  } else {
    input = h('select', {
      class: 'edSelect extensionSettingInput',
      id,
      name: field.key,
      [dataAttr]: field.key,
    }) as HTMLSelectElement;
    let selected = field.enumValues.findIndex((entry) => sameJsonValue(entry, value));
    if (selected < 0 && field.hasDefault) {
      selected = field.enumValues.findIndex((entry) => sameJsonValue(entry, field.defaultValue));
    }
    if (selected < 0 && field.required) selected = 0;
    if (selected < 0) input.append(h('option', { value: '', text: 'Choose…' }));
    field.enumValues.forEach((entry, index) => {
      const label = field.enumLabels[index]?.trim() || enumLabel(entry);
      input.append(h('option', { value: String(index), text: label }));
    });
    input.value = selected >= 0 ? String(selected) : '';
    if (field.enumDescriptions.some((text) => text)) {
      const hintId = `${id}_option_hint`;
      const hint = h('p', {
        class: 'hint extensionOptionHint',
        id: hintId,
        'data-option-hint': field.key,
      }) as HTMLElement;
      const updateOptionHint = () => {
        const raw = input.value;
        const index = raw === '' ? -1 : Number(raw);
        const text = Number.isInteger(index) && index >= 0 ? field.enumDescriptions[index] ?? '' : '';
        hint.textContent = text;
        hint.hidden = !text;
      };
      input.setAttribute('aria-describedby', hintId);
      input.addEventListener('change', updateOptionHint);
      updateOptionHint();
      optionHint = hint;
    }
  }
  control.input = input;
  group.append(input);
  if (optionHint) group.append(optionHint);
  if (field.description) group.append(h('p', { class: 'hint', text: field.description }));
  return { node: group, control };
}

function secretStatusText(info: ExtensionSecretInfo): string {
  if (info.unreadable) return 'Saved, but cannot be read';
  return info.configured ? 'Saved' : 'Not set';
}

function buildSecretsSection(
  manifest: ExtensionManifest,
  entry: InstalledExtension,
  detail: DetailOk,
): HTMLElement | null {
  const declarations = Array.isArray(manifest.secrets) ? manifest.secrets : [];
  if (declarations.length === 0) return null;
  const infoByName = new Map<string, ExtensionSecretInfo>();
  for (const info of Array.isArray(detail.secrets) ? detail.secrets : []) infoByName.set(info.name, info);
  const ownerDialog = dialogState;
  let available = detail.secureStorageAvailable === true;
  const controls: (() => void)[] = [];

  const section = h('section', { class: 'extensionDialogSection extensionSecretsSection' });
  section.append(h('h3', { text: 'Secrets' }));
  section.append(
    h('p', {
      class: 'hint',
      text: 'Secrets are stored encrypted with your system keyring. Saved values are never shown again.',
    }),
  );
  const unavailableEl = h('p', {
    class: 'hint extensionSecretsUnavailable',
    role: 'status',
    text: 'Secure storage is not available. Unlock or install a system keyring (GNOME Keyring or KWallet) and restart Sidetone.',
  });
  unavailableEl.hidden = available;
  section.append(unavailableEl);

  const list = h('div', { class: 'extensionSecretList' });
  declarations.forEach((declaration, index) => {
    let info: ExtensionSecretInfo = {
      name: declaration.name,
      title: declaration.title,
      description: declaration.description ?? '',
      configured: false,
      unreadable: false,
      ...(infoByName.get(declaration.name) ?? {}),
    };
    const inputId = `extSecret_${index}`;
    const row = h('div', { class: 'extensionSecretRow', 'data-secret-name': declaration.name });
    const head = h(
      'div',
      { class: 'extensionSecretHead' },
      h('label', { class: 'extensionFieldLabel', for: inputId, text: declaration.title }),
    );
    const statusEl = h('span', { class: 'extensionSecretStatus', role: 'status', text: secretStatusText(info) });
    head.append(statusEl);
    row.append(head);
    if (declaration.description) row.append(h('p', { class: 'hint', text: declaration.description }));

    const input = h('input', {
      class: 'edInput extensionSettingInput extensionSecretInput',
      id: inputId,
      name: declaration.name,
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(EXTENSION_SECRET_VALUE_MAX_CHARS),
      placeholder: 'Enter a new value',
      'data-secret-input': declaration.name,
    }) as HTMLInputElement;
    input.value = '';
    row.append(input);

    const actions = h('div', { class: 'extensionFormActions extensionSecretActions' });
    const saveBtn = h('button', {
      class: 'btn primary small',
      type: 'button',
      text: 'Save',
      'data-extension-action': 'secret-save',
      'data-secret-name': declaration.name,
    }) as HTMLButtonElement;
    const clearBtn = h('button', {
      class: 'btn ghost small',
      type: 'button',
      text: 'Clear',
      'data-extension-action': 'secret-clear',
      'data-secret-name': declaration.name,
      'aria-label': `Clear ${declaration.title}`,
    }) as HTMLButtonElement;
    actions.append(saveBtn, clearBtn);
    row.append(actions);

    const feedbackEl = h('p', { class: 'extensionSecretFeedback', role: 'status' });
    feedbackEl.hidden = true;
    row.append(feedbackEl);

    let rowBusy = false;
    const paint = () => {
      statusEl.textContent = secretStatusText(info);
    };
    const setFeedback = (text: string, bad = false) => {
      feedbackEl.textContent = text;
      feedbackEl.className = bad
        ? 'extensionSecretFeedback extensionSecretFeedbackBad'
        : 'extensionSecretFeedback';
      feedbackEl.hidden = !text;
    };
    const updateControls = () => {
      unavailableEl.hidden = available;
      input.disabled = !available || rowBusy;
      saveBtn.disabled = !available || rowBusy;
      clearBtn.disabled = !info.configured || rowBusy;
    };

    const run = async (kind: 'save' | 'clear') => {
      if (rowBusy) return;
      const value = input.value;
      if (kind === 'save' && value.length === 0) {
        setFeedback('Enter a value.', true);
        return;
      }
      if (kind === 'save' && value.length > EXTENSION_SECRET_VALUE_MAX_CHARS) {
        setFeedback(`Use at most ${EXTENSION_SECRET_VALUE_MAX_CHARS} characters.`, true);
        return;
      }
      const busyKey = `secret:${entry.id}:${declaration.name}`;
      if (extensionsState.busy.has(busyKey)) return;
      rowBusy = true;
      extensionsState.busy.add(busyKey);
      setFeedback('');
      updateControls();
      try {
        const result =
          kind === 'save'
            ? await window.api.saveExtensionSecret(entry.id, declaration.name, value)
            : await window.api.clearExtensionSecret(entry.id, declaration.name);
        if (result.secret) info = { ...result.secret };
        else if (result.ok || result.secretChanged) {
          info = { ...info, configured: kind === 'save', unreadable: false };
        }
        const sameDialog = dialogState === ownerDialog;
        const sameInstall = installedById(entry.id)?.installedAt === entry.installedAt;
        const unavailableNow = !result.ok && result.error.code === 'SECRET_STORE_UNAVAILABLE';
        if (sameInstall && result.extension) {
          upsertInstalled(result.extension);
          updateDetailExtension(result.extension);
        }
        if (sameInstall) updateDetailSecret(entry.id, info, unavailableNow ? false : available);
        if (sameDialog) {
          if (result.ok) {
            input.value = '';
            setFeedback('');
          } else if (result.secretChanged) {
            input.value = '';
            setFeedback(
              `${kind === 'save' ? 'Saved' : 'Cleared'}, but the extension failed: ${result.error.message}`,
              true,
            );
          } else {
            setFeedback(result.error.message, true);
            if (result.error.code === 'SECRET_STORE_UNAVAILABLE') {
              available = false;
              for (const update of controls) update();
            }
          }
          paint();
          updateControls();
          paintDialogStatus();
        }
      } catch (err) {
        if (dialogState === ownerDialog) {
          setFeedback(extensionErrorMessage(err), true);
          updateControls();
        }
      } finally {
        rowBusy = false;
        extensionsState.busy.delete(busyKey);
        if (dialogState === ownerDialog) {
          paint();
          updateControls();
          if (installedById(entry.id)?.installedAt === entry.installedAt) paintDialogStatus();
        }
        renderExtensionsPage();
      }
    };

    saveBtn.addEventListener('click', () => {
      void run('save');
    });
    clearBtn.addEventListener('click', () => {
      void run('clear');
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void run('save');
      }
    });
    controls.push(updateControls);
    updateControls();
    list.append(row);
  });
  section.append(list);
  return section;
}

function buildSettingsSection(manifest: ExtensionManifest, entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionSettingsSection' });
  section.append(h('h3', { text: 'Settings' }));
  const fields = extensionSettingsFields(manifest.settings);
  if (fields.length === 0) {
    section.append(h('p', { class: 'hint extensionNoSettings', text: 'This extension has no settings.' }));
    return section;
  }
  const values = extensionSettingsForHost(manifest.settings, entry.settings);
  const form = h('form', { class: 'extensionForm', novalidate: 'novalidate' }) as HTMLFormElement;
  const controls: FormControl[] = [];
  fields.forEach((field, index) => {
    const hasValue = Object.prototype.hasOwnProperty.call(values, field.key);
    const built = buildSettingControl(field, values[field.key], hasValue, `extSetting_${index}`);
    controls.push(built.control);
    form.append(built.node);
  });
  const statusEl = h('p', { class: 'extensionFormStatus', role: 'status' });
  const saveBtn = h('button', {
    class: 'btn primary extensionSaveBtn',
    type: 'submit',
    text: 'Save settings',
    'data-extension-action': 'save-settings',
  }) as HTMLButtonElement;
  form.append(
    h('div', { class: 'extensionFormActions' }, saveBtn),
    statusEl,
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveSettingsFromDialog(entry.id);
  });
  if (dialogState) {
    dialogState.formControls = controls;
    dialogState.formStatusEl = statusEl;
    dialogState.saveBtn = saveBtn;
  }
  section.append(form);
  return section;
}

function collectFormSettings(
  controls: FormControl[],
  schema: unknown,
): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
  const payload: Record<string, unknown> = {};
  for (const control of controls) {
    const { field, input } = control;
    if (field.kind === 'unsupported') {
      if (control.hadValue) setOwnValue(payload, field.key, control.originalValue);
      continue;
    }
    if (!input) continue;
    if (field.kind === 'boolean') {
      setOwnValue(payload, field.key, (input as HTMLInputElement).checked);
      continue;
    }
    const raw = input.value;
    const blank = raw.trim() === '';
    if (blank) {
      // Send an empty string so an optional string field with a schema default
      // can be cleared; the schema validation decides whether '' is allowed.
      if (field.kind === 'string') setOwnValue(payload, field.key, raw);
      continue;
    }
    if (field.kind === 'number' || field.kind === 'integer') {
      setOwnValue(payload, field.key, Number(raw));
    } else if (field.kind === 'enum') {
      const index = Number(raw);
      setOwnValue(
        payload,
        field.key,
        Number.isInteger(index) && index >= 0 && index < field.enumValues.length
          ? field.enumValues[index]
          : raw,
      );
    } else {
      setOwnValue(payload, field.key, raw);
    }
  }
  const checked = validateExtensionSettings(schema, payload);
  if (!checked.ok) return { ok: false, message: checked.errors.join(' ') };
  return { ok: true, value: checked.value };
}

function setFormStatus(text: string, bad = false): void {
  const statusEl = dialogState?.formStatusEl;
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.className = bad ? 'extensionFormStatus extensionFormStatusBad' : 'extensionFormStatus';
}

async function saveSettingsFromDialog(id: string): Promise<void> {
  if (!dialogState || dialogState.id !== id) return;
  const detail = extensionsState.details.get(id);
  if (!detail) {
    setFormStatus('Settings are not available for this extension.', true);
    return;
  }
  if (extensionsState.busy.has(`save:${id}`)) return;
  const collected = collectFormSettings(dialogState.formControls, detail.manifest.settings);
  if (!collected.ok) {
    setFormStatus(collected.message, true);
    return;
  }
  extensionsState.busy.add(`save:${id}`);
  const saveBtn = dialogState.saveBtn;
  if (saveBtn) saveBtn.disabled = true;
  setFormStatus('Saving…');
  try {
    const result = await window.api.saveExtensionSettings(id, collected.value);
    if (result.extension) {
      upsertInstalled(result.extension);
      updateDetailExtension(result.extension);
    }
    if (result.ok) {
      if (dialogState?.id === id) setFormStatus('Saved.');
      toast(`Settings saved for ${result.extension.name}`);
    } else {
      if (dialogState?.id === id) setFormStatus(result.error.message, true);
      toast(`Could not save settings: ${result.error.message}`, true);
    }
  } catch (err) {
    const message = extensionErrorMessage(err);
    if (dialogState?.id === id) setFormStatus(message, true);
    toast(`Could not save settings: ${message}`, true);
  } finally {
    extensionsState.busy.delete(`save:${id}`);
    if (dialogState?.id === id && dialogState.saveBtn) dialogState.saveBtn.disabled = false;
    paintDialogStatus();
    renderExtensionsPage();
  }
}

function isChoiceObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function setChoiceStatus(
  ownerDialog: DialogState | null,
  statusEl: HTMLElement,
  text: string,
  bad = false,
): void {
  if (!ownerDialog || dialogState !== ownerDialog) return;
  statusEl.textContent = text;
  statusEl.className = bad
    ? 'extensionChoiceStatus extensionChoiceStatusBad'
    : 'extensionChoiceStatus extensionChoiceStatusOk';
}

function buildSoundSection(manifest: ExtensionManifest, entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionSoundSection' });
  section.append(h('h3', { text: 'Per sound' }));
  const withSettings = manifest.soundSettings !== undefined;
  const fields = withSettings ? extensionSettingsFields(manifest.soundSettings) : [];
  section.append(
    h('p', {
      class: 'hint',
      text: 'Choose for which sounds this extension acts. The extension still receives signals for its sounds and decides itself what to do when a sound has no choice.',
    }),
  );

  const librarySounds = Array.isArray(state.lib?.sounds) ? state.lib.sounds : [];
  const allowed =
    manifest.sounds === 'any' ? null : new Set<string>(Array.isArray(manifest.sounds) ? manifest.sounds : []);
  const sounds = allowed ? librarySounds.filter((sound) => allowed.has(sound.id)) : librarySounds;
  if (sounds.length === 0) {
    section.append(
      h('p', { class: 'hint extensionNoSounds', text: 'No sounds in the library match this extension.' }),
    );
    return section;
  }

  const ownerDialog = dialogState;
  const list = h('div', { class: 'extensionSoundList' });

  sounds.forEach((sound, soundIndex) => {
    const hasChoice =
      Object.prototype.hasOwnProperty.call(entry.choices, sound.id) && isChoiceObject(entry.choices[sound.id]);
    const saved = hasChoice ? entry.choices[sound.id] : null;
    const checkboxId = `extChoice_${soundIndex}_use`;
    const checkbox = h('input', {
      class: 'switch extensionChoiceToggle',
      id: checkboxId,
      type: 'checkbox',
      'data-extension-action': 'choice-toggle',
      'data-sound-id': sound.id,
    }) as HTMLInputElement;
    checkbox.checked = hasChoice;
    const useLabel = h(
      'label',
      { class: 'extensionSoundUse', for: checkboxId },
      checkbox,
      h('span', { text: 'Use for this sound' }),
    );
    const row = h(
      'div',
      { class: 'extensionSoundRow', 'data-sound-id': sound.id },
      h(
        'div',
        { class: 'extensionSoundHead' },
        h('strong', { class: 'extensionSoundName', text: sound.name || sound.id }),
        useLabel,
      ),
    );

    const controls: FormControl[] = [];
    let fieldsWrap: HTMLElement | null = null;
    let fieldsBuilt = false;
    if (withSettings) {
      fieldsWrap = h('div', { class: 'extensionSoundFields' });
      fieldsWrap.hidden = !hasChoice;
      row.append(fieldsWrap);
    }
    const rowStatusEl = h('p', { class: 'extensionChoiceStatus', role: 'status' });
    row.append(rowStatusEl);

    const buildFields = (): void => {
      const wrap = fieldsWrap;
      if (!withSettings || fieldsBuilt || !wrap) return;
      fieldsBuilt = true;
      if (fields.length === 0) {
        wrap.append(
          h('p', { class: 'hint extensionNoSoundSettings', text: 'This extension has no per-sound settings.' }),
        );
        return;
      }
      const values = extensionSettingsForHost(manifest.soundSettings, saved ?? {});
      fields.forEach((field, fieldIndex) => {
        const hasValue = Object.prototype.hasOwnProperty.call(values, field.key);
        const built = buildSettingControl(
          field,
          values[field.key],
          hasValue,
          `extChoice_${soundIndex}_${fieldIndex}`,
          'data-choice-key',
        );
        controls.push(built.control);
        wrap.append(built.node);
        if (built.control.input) {
          built.control.input.addEventListener('change', () => {
            if (!checkbox.checked) return;
            void persist(true, true);
          });
        }
      });
    };

    let rowBusy = false;
    const persist = async (desiredChecked: boolean, previousChecked: boolean) => {
      if (rowBusy) return;
      let choice: Record<string, unknown> | null;
      if (desiredChecked) {
        if (withSettings) {
          buildFields();
          const collected = collectFormSettings(controls, manifest.soundSettings);
          if (!collected.ok) {
            if (fieldsWrap) fieldsWrap.hidden = false;
            setChoiceStatus(ownerDialog, rowStatusEl, `Could not save ${sound.name}: ${collected.message}`, true);
            return;
          }
          choice = collected.value;
        } else {
          choice = {};
        }
      } else {
        choice = null;
      }

      const busyKey = `choice:${entry.id}:${sound.id}`;
      if (extensionsState.busy.has(busyKey)) {
        if (dialogState === ownerDialog) checkbox.checked = previousChecked;
        return;
      }
      rowBusy = true;
      extensionsState.busy.add(busyKey);
      checkbox.disabled = true;
      for (const control of controls) if (control.input) control.input.disabled = true;
      setChoiceStatus(ownerDialog, rowStatusEl, 'Saving…');
      try {
        const result = await window.api.saveExtensionChoice(entry.id, sound.id, choice);
        // A late reply must not bring back an extension that was removed or replaced meanwhile.
        const sameInstall = installedById(entry.id)?.installedAt === entry.installedAt;
        if (sameInstall && result.extension) {
          upsertInstalled(result.extension);
          updateDetailExtension(result.extension);
        }
        const sameDialog = dialogState === ownerDialog;
        if (result.ok) {
          if (sameDialog) {
            checkbox.checked = desiredChecked;
            if (fieldsWrap) fieldsWrap.hidden = !desiredChecked;
          }
          setChoiceStatus(ownerDialog, rowStatusEl, 'Saved.');
        } else {
          if (sameDialog) {
            checkbox.checked = previousChecked;
            if (fieldsWrap) fieldsWrap.hidden = !previousChecked;
          }
          const message = result.error.message;
          setChoiceStatus(ownerDialog, rowStatusEl, `Could not save ${sound.name}: ${message}`, true);
          if (sameInstall) toast(`Could not save the choice for ${sound.name}: ${message}`, true);
        }
      } catch (err) {
        if (dialogState === ownerDialog) {
          checkbox.checked = previousChecked;
          if (fieldsWrap) fieldsWrap.hidden = !previousChecked;
        }
        const message = extensionErrorMessage(err);
        setChoiceStatus(ownerDialog, rowStatusEl, `Could not save ${sound.name}: ${message}`, true);
        if (installedById(entry.id)?.installedAt === entry.installedAt) {
          toast(`Could not save the choice for ${sound.name}: ${message}`, true);
        }
      } finally {
        rowBusy = false;
        extensionsState.busy.delete(busyKey);
        if (dialogState === ownerDialog) {
          checkbox.disabled = false;
          for (const control of controls) if (control.input) control.input.disabled = false;
          paintDialogStatus();
        }
        renderExtensionsPage();
      }
    };

    checkbox.addEventListener('change', () => {
      const desired = checkbox.checked;
      if (desired) buildFields();
      void persist(desired, !desired);
    });
    if (hasChoice) buildFields();
    list.append(row);
  });
  section.append(list);
  return section;
}

function buildPanelSection(entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionPanelSection' });
  section.append(h('h3', { text: 'Panel' }));
  section.append(
    h('p', {
      class: 'hint',
      text: 'Open the panel as a full page from the sidebar. It runs in a sandboxed frame without access to Sidetone or the network.',
    }),
  );
  const openBtn = h('button', {
    class: 'btn',
    type: 'button',
    text: `Open ${entry.name}`,
    'data-extension-action': 'open-panel',
    onclick: () => {
      closeExtensionDetail();
      setView(extensionPanelView(entry.id));
      panelNavButtons.get(entry.id)?.focus();
    },
  });
  section.append(openBtn);
  return section;
}

function buildTestSection(entry: InstalledExtension, manifest: ExtensionManifest): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionTestSection' });
  section.append(h('h3', { text: 'Test' }));
  const librarySounds = Array.isArray(state.lib?.sounds) ? state.lib.sounds : [];
  const allowed =
    manifest.sounds === 'any' ? null : new Set<string>(Array.isArray(manifest.sounds) ? manifest.sounds : []);
  const choiceSounds = librarySounds.filter(
    (sound) =>
      (!allowed || allowed.has(sound.id)) &&
      Object.prototype.hasOwnProperty.call(entry.choices, sound.id) &&
      isChoiceObject(entry.choices[sound.id]),
  );
  section.append(
    h('p', {
      class: 'hint',
      text:
        choiceSounds.length > 0
          ? 'Send a sound.play test signal to this extension. Pick a sound to send its saved choice.'
          : 'Send a sound.play test signal to this extension.',
    }),
  );
  const statusEl = h('p', { class: 'extensionTestStatus', role: 'status' });
  const testBtn = h('button', {
    class: 'btn',
    type: 'button',
    text: 'Test',
    'data-extension-action': 'test',
    'aria-label': `Send a test signal to ${entry.name}`,
  }) as HTMLButtonElement;
  let soundSelect: HTMLSelectElement | null = null;
  if (choiceSounds.length > 0) {
    soundSelect = h('select', {
      class: 'edSelect extensionTestSound',
      'data-extension-action': 'test-sound',
      'aria-label': `Sound choice to test for ${entry.name}`,
    }) as HTMLSelectElement;
    soundSelect.append(h('option', { value: '', text: 'No sound (no choice)' }));
    for (const sound of choiceSounds) {
      soundSelect.append(h('option', { value: sound.id, text: sound.name || sound.id }));
    }
  }
  testBtn.addEventListener('click', () => {
    void testExtensionFromDialog(entry.id);
  });
  section.append(
    h('div', { class: 'extensionTestActions' }, ...(soundSelect ? [soundSelect] : []), testBtn),
    statusEl,
  );
  if (dialogState) {
    dialogState.testSection = section;
    dialogState.testBtn = testBtn;
    dialogState.testStatusEl = statusEl;
    dialogState.testSoundSelect = soundSelect;
  }
  return section;
}

async function testExtensionFromDialog(id: string): Promise<void> {
  if (!dialogState || dialogState.id !== id) return;
  if (extensionsState.busy.has(`test:${id}`)) return;
  const entry = installedById(id);
  if (!entry) return;
  const soundId = dialogState.testSoundSelect?.value || undefined;
  const statusEl = dialogState.testStatusEl;
  const testBtn = dialogState.testBtn;
  extensionsState.busy.add(`test:${id}`);
  if (testBtn) {
    testBtn.disabled = true;
    testBtn.textContent = 'Sending…';
  }
  if (statusEl) {
    statusEl.textContent = '';
    statusEl.className = 'extensionTestStatus';
  }
  try {
    const result = await window.api.testExtensionSignal(id, soundId);
    // A late reply must not bring back an extension that was removed or replaced meanwhile.
    const sameExtension = installedById(id) === entry;
    if (sameExtension && result.extension) {
      upsertInstalled(result.extension);
      updateDetailExtension(result.extension);
    }
    if (result.ok) {
      if (sameExtension) {
        if (dialogState?.id === id && statusEl) {
          statusEl.textContent = 'Test signal sent.';
          statusEl.className = 'extensionTestStatus extensionTestStatusOk';
        }
        toast(`Test signal sent to ${result.extension?.name ?? entry.name}`);
      }
    } else {
      const message = result.error.message;
      if (dialogState?.id === id && statusEl) {
        statusEl.textContent = `Test failed: ${message}`;
        statusEl.className = 'extensionTestStatus extensionTestStatusBad';
      }
      if (sameExtension) toast(`Test failed for ${entry.name}: ${message}`, true);
    }
  } catch (err) {
    const message = extensionErrorMessage(err);
    if (dialogState?.id === id && statusEl) {
      statusEl.textContent = `Test failed: ${message}`;
      statusEl.className = 'extensionTestStatus extensionTestStatusBad';
    }
    if (installedById(id) === entry) toast(`Test failed for ${entry.name}: ${message}`, true);
  } finally {
    extensionsState.busy.delete(`test:${id}`);
    if (dialogState?.id === id) {
      if (testBtn) testBtn.textContent = 'Test';
      paintDialogStatus();
    }
    renderExtensionsPage();
  }
}

function buildDataSection(entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionDataSection' });
  section.append(h('h3', { text: 'Data' }));
  const question = h('p', {
    class: 'extensionDataQuestion',
    text: `Clear data for ${entry.name}? This deletes its extension-data folder and per-sound choices. Settings and saved secrets stay.`,
  });
  const errorEl = h('p', { class: 'extensionError extensionDataError', role: 'status' });
  const openBtn = h('button', {
    class: 'btn danger small',
    type: 'button',
    text: 'Clear data',
    'data-extension-action': 'clear-data-open',
    'aria-label': `Clear data for ${entry.name}`,
  }) as HTMLButtonElement;
  const cancelBtn = h('button', {
    class: 'btn ghost',
    type: 'button',
    text: 'Cancel',
    'data-extension-action': 'clear-data-cancel',
  }) as HTMLButtonElement;
  const confirmBtn = h('button', {
    class: 'btn danger',
    type: 'button',
    text: 'Clear extension data',
    'data-extension-action': 'clear-data-confirm',
  }) as HTMLButtonElement;
  const confirm = h(
    'div',
    {
      class: 'extensionDataConfirm',
      role: 'group',
      'aria-label': `Confirm clearing data for ${entry.name}`,
    },
    question,
    errorEl,
    h('div', { class: 'extensionDataActions' }, cancelBtn, confirmBtn),
  );
  confirm.hidden = true;
  openBtn.addEventListener('click', () => {
    openBtn.hidden = true;
    confirm.hidden = false;
    errorEl.textContent = '';
    cancelBtn.disabled = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Clear extension data';
  });
  cancelBtn.addEventListener('click', () => {
    confirm.hidden = true;
    openBtn.hidden = false;
    errorEl.textContent = '';
    cancelBtn.disabled = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Clear extension data';
  });
  const setBusy = (busy: boolean) => {
    confirmBtn.disabled = busy;
    cancelBtn.disabled = busy;
    confirmBtn.textContent = busy ? 'Clearing…' : 'Clear extension data';
  };
  confirmBtn.addEventListener('click', () => {
    void (async () => {
      if (extensionsState.busy.has(`clear-data:${entry.id}`)) return;
      const current = installedById(entry.id);
      if (!current) return;
      extensionsState.busy.add(`clear-data:${entry.id}`);
      errorEl.textContent = '';
      setBusy(true);
      let cleared = false;
      try {
        const result = await window.api.clearExtensionData(entry.id);
        if (result.extension) {
          upsertInstalled(result.extension);
          updateDetailExtension(result.extension);
        }
        if (result.ok) {
          cleared = true;
          extensionsState.cardErrors.delete(entry.id);
          await fetchDetails(entry.id);
          toast(`${current.name} data cleared`);
          renderExtensionsPage();
          if (dialogState?.id === entry.id) buildDetailDialog(entry.id);
          return;
        }
        errorEl.textContent = result.error.message;
        toast(`Could not clear data for ${current.name}: ${result.error.message}`, true);
        paintDialogStatus();
        renderExtensionsPage();
      } catch (err) {
        const message = extensionErrorMessage(err);
        errorEl.textContent = message;
        toast(`Could not clear data for ${current.name}: ${message}`, true);
      } finally {
        extensionsState.busy.delete(`clear-data:${entry.id}`);
        if (!cleared) {
          setBusy(false);
          renderExtensionsPage();
        }
      }
    })();
  });
  section.append(openBtn, confirm);
  return section;
}

function buildLogSection(entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionLogSection' });
  section.append(h('h3', { text: 'Log' }));
  section.append(
    h('p', {
      class: 'hint',
      text: 'Last lines written with context.log. Do not log secrets; the host does not remove them from this buffer.',
    }),
  );
  const statusEl = h('p', { class: 'extensionLogStatus', role: 'status' });
  const output = h('pre', { class: 'extensionLog', 'data-extension-log': '', hidden: true });
  const empty = h('p', { class: 'hint extensionLogEmpty', text: 'No log lines yet.' });
  empty.hidden = true;
  const showBtn = h('button', {
    class: 'btn small',
    type: 'button',
    text: 'Show log',
    'data-extension-action': 'log-show',
  }) as HTMLButtonElement;
  const clearBtn = h('button', {
    class: 'btn ghost small',
    type: 'button',
    text: 'Clear log',
    'data-extension-action': 'log-clear',
  }) as HTMLButtonElement;
  let shown = false;
  let lines: string[] = [];
  let busy = false;
  const paint = () => {
    showBtn.textContent = shown ? 'Hide log' : 'Show log';
    showBtn.disabled = busy;
    clearBtn.disabled = busy;
    output.hidden = !shown;
    output.textContent = lines.join('\n');
    empty.hidden = !shown || lines.length > 0;
  };
  const setStatus = (text: string, bad = false) => {
    statusEl.textContent = text;
    statusEl.className = bad ? 'extensionLogStatus extensionLogStatusBad' : 'extensionLogStatus';
  };
  showBtn.addEventListener('click', () => {
    void (async () => {
      if (busy) return;
      if (shown) {
        shown = false;
        paint();
        return;
      }
      busy = true;
      setStatus('');
      paint();
      try {
        const result = await window.api.getExtensionLog(entry.id);
        if (result.ok) {
          lines = result.lines.slice();
          shown = true;
        } else {
          setStatus(result.error.message, true);
        }
      } catch (err) {
        setStatus(extensionErrorMessage(err), true);
      } finally {
        busy = false;
        paint();
      }
    })();
  });
  clearBtn.addEventListener('click', () => {
    void (async () => {
      if (busy) return;
      busy = true;
      setStatus('');
      paint();
      try {
        const result = await window.api.clearExtensionLog(entry.id);
        if (result.ok) {
          lines = [];
          if (shown) setStatus('Log cleared.');
        } else {
          setStatus(result.error.message, true);
        }
      } catch (err) {
        setStatus(extensionErrorMessage(err), true);
      } finally {
        busy = false;
        paint();
      }
    })();
  });
  paint();
  section.append(h('div', { class: 'extensionLogActions' }, showBtn, clearBtn), output, empty, statusEl);
  return section;
}

function buildRemoveSection(entry: InstalledExtension): HTMLElement {
  const section = h('section', { class: 'extensionDialogSection extensionRemoveSection' });
  section.append(h('h3', { text: 'Remove' }));
  const question = h('p', {
    class: 'extensionRemoveQuestion',
    text: `Remove ${entry.name}? This deletes the installed files and saved secrets. Your per-sound choices stay.`,
  });
  const errorEl = h('p', { class: 'extensionError extensionRemoveError', role: 'status' });
  const removeBtn = h('button', {
    class: 'btn danger extensionRemoveBtn',
    type: 'button',
    text: 'Remove',
    'data-extension-action': 'remove-open',
    'aria-label': `Remove ${entry.name}`,
  }) as HTMLButtonElement;
  const cancelBtn = h('button', {
    class: 'btn ghost',
    type: 'button',
    text: 'Cancel',
    'data-extension-action': 'remove-cancel',
  }) as HTMLButtonElement;
  const confirmBtn = h('button', {
    class: 'btn danger',
    type: 'button',
    text: 'Remove extension',
    'data-extension-action': 'remove-confirm',
  }) as HTMLButtonElement;
  const confirm = h(
    'div',
    {
      class: 'extensionRemoveConfirm',
      role: 'group',
      'aria-label': `Confirm removing ${entry.name}`,
    },
    question,
    errorEl,
    h('div', { class: 'extensionRemoveActions' }, cancelBtn, confirmBtn),
  );
  confirm.hidden = true;
  removeBtn.addEventListener('click', () => {
    removeBtn.hidden = true;
    confirm.hidden = false;
    errorEl.textContent = '';
    cancelBtn.disabled = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Remove extension';
  });
  cancelBtn.addEventListener('click', () => {
    confirm.hidden = true;
    removeBtn.hidden = false;
    errorEl.textContent = '';
    cancelBtn.disabled = false;
    confirmBtn.disabled = false;
    confirmBtn.textContent = 'Remove extension';
  });
  confirmBtn.addEventListener('click', () => {
    void removeExtensionFromDialog(entry.id);
  });
  section.append(removeBtn, confirm);
  if (dialogState) {
    dialogState.removeOpenBtn = removeBtn;
    dialogState.removeConfirm = confirm;
    dialogState.removeConfirmBtn = confirmBtn;
    dialogState.removeCancelBtn = cancelBtn;
    dialogState.removeErrorEl = errorEl;
  }
  return section;
}

async function removeExtensionFromDialog(id: string): Promise<void> {
  if (!dialogState || dialogState.id !== id) return;
  if (extensionsState.busy.has(`remove:${id}`)) return;
  const entry = installedById(id);
  if (!entry) return;
  const openBtn = dialogState.removeOpenBtn;
  const confirmBtn = dialogState.removeConfirmBtn;
  const cancelBtn = dialogState.removeCancelBtn;
  const errorEl = dialogState.removeErrorEl;
  extensionsState.busy.add(`remove:${id}`);
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Removing…';
  }
  if (cancelBtn) cancelBtn.disabled = true;
  if (errorEl) errorEl.textContent = '';
  let removed = false;
  try {
    const result = await window.api.removeExtension(id);
    if (result.ok) {
      removed = true;
      extensionsState.installed = extensionsState.installed.filter((item) => item.id !== id);
      extensionsState.details.delete(id);
      extensionsState.detailErrors.delete(id);
      extensionsState.cardErrors.delete(id);
      toast(`${entry.name} removed`);
      if (dialogState?.id === id) closeExtensionDetail();
      renderExtensionsPage();
      return;
    }
    if (result.extension) {
      upsertInstalled(result.extension);
      updateDetailExtension(result.extension);
    }
    if (errorEl) errorEl.textContent = result.error.message;
    toast(`Could not remove ${entry.name}: ${result.error.message}`, true);
    paintDialogStatus();
    renderExtensionsPage();
  } catch (err) {
    const message = extensionErrorMessage(err);
    if (errorEl) errorEl.textContent = message;
    toast(`Could not remove ${entry.name}: ${message}`, true);
    paintDialogStatus();
    renderExtensionsPage();
  } finally {
    extensionsState.busy.delete(`remove:${id}`);
    if (!removed && dialogState?.id === id) {
      if (openBtn) openBtn.hidden = true;
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Remove extension';
      }
      if (cancelBtn) cancelBtn.disabled = false;
    }
  }
}

function buildDetailDialog(id: string): void {
  removeOpenDialog();
  const entry = installedById(id);
  const indexEntry = availableById(id);
  if (!entry && !indexEntry) return;
  const detail = entry ? extensionsState.details.get(id) : undefined;
  extensionsState.selectedId = id;

  const dialog = h('dialog', { class: 'tagDialog extensionDialog', 'aria-labelledby': 'extensionDialogTitle' }) as HTMLDialogElement;
  const statusEl = h('div', { class: 'extensionDialogStatus' });
  const detailErrorEl = h('div', { class: 'extensionDialogDetailError' });
  dialogState = {
    id,
    statusEl,
    formControls: [],
    formStatusEl: null,
    saveBtn: null,
    removeOpenBtn: null,
    removeConfirm: null,
    removeConfirmBtn: null,
    removeCancelBtn: null,
    removeErrorEl: null,
    testSection: null,
    testBtn: null,
    testStatusEl: null,
    testSoundSelect: null,
  };

  dialog.append(dialogHeader(id, detail));
  dialog.append(statusEl);
  const description = entry?.description ?? indexEntry?.description ?? '';
  dialog.append(h('p', { class: 'extensionDialogDescription', text: description }));

  const updateEntry = entry ? indexUpdateFor(entry) : undefined;
  if (entry && updateEntry) {
    const busyHere = extensionsState.busy.has(id);
    const updateAllRunning = Boolean(extensionsState.updateAll?.active);
    const updating = busyHere || updateAllRunning;
    const updateBtn = h('button', {
      class: 'btn primary small',
      type: 'button',
      text: busyHere ? 'Updating…' : 'Update',
      'data-extension-action': 'update',
      onclick: () => {
        if (extensionsState.busy.has(id) || extensionsState.updateAll?.active) return;
        void (async () => {
          updateBtn.disabled = true;
          updateBtn.textContent = 'Updating…';
          await updateExtensionById(id);
          if (extensionsState.selectedId === id && dialogState?.id === id) buildDetailDialog(id);
        })();
      },
    }) as HTMLButtonElement;
    updateBtn.disabled = updating;
    dialog.append(
      h(
        'div',
        { class: 'extensionUpdateNotice', role: 'status' },
        h(
          'div',
          { class: 'extensionUpdateCopy' },
          h('strong', { class: 'extensionUpdateTitle', text: 'Update available' }),
          h('span', {
            class: 'hint extensionUpdateVersion',
            text: `Version ${displayVersion(updateEntry.releaseTag)} is available.`,
          }),
        ),
        updateBtn,
      ),
    );
  }

  const cardError = extensionsState.cardErrors.get(id);
  if (cardError) {
    detailErrorEl.append(
      h('p', { class: 'extensionError extensionDialogCardError', role: 'status', text: cardError }),
    );
  }
  if (entry) {
    const detailError = extensionsState.detailErrors.get(id);
    if (detailError) {
      detailErrorEl.append(
        h('p', {
          class: 'extensionError',
          role: 'status',
          text: `Could not read the extension files: ${detailError.message}`,
        }),
      );
    } else if (!detail) {
      detailErrorEl.append(
        h('p', { class: 'hint', text: 'The extension manifest could not be read.' }),
      );
    }
  }
  dialog.append(detailErrorEl);

  if (entry) {
    if (detail?.manifest.panel) dialog.append(buildPanelSection(entry));
    if (detail) {
      dialog.append(permissionsSection(detail.manifest));
      dialog.append(buildSettingsSection(detail.manifest, entry));
      const secretsSection = buildSecretsSection(detail.manifest, entry, detail);
      if (secretsSection) dialog.append(secretsSection);
      dialog.append(buildSoundSection(detail.manifest, entry));
    }
    if (detail && isActiveInstalled(entry)) dialog.append(buildTestSection(entry, detail.manifest));
    dialog.append(buildDataSection(entry));
    dialog.append(buildLogSection(entry));
    dialog.append(buildRemoveSection(entry));
  } else {
    const installBtn = h('button', {
      class: 'btn primary',
      type: 'button',
      text: extensionsState.busy.has(id) ? 'Installing…' : 'Install',
      'data-extension-action': 'install',
      onclick: () => {
        void (async () => {
          installBtn.disabled = true;
          installBtn.textContent = 'Installing…';
          await installExtensionById(id);
          if (extensionsState.selectedId === id) buildDetailDialog(id);
        })();
      },
    }) as HTMLButtonElement;
    installBtn.disabled = extensionsState.busy.has(id);
    const actions = h(
      'div',
      { class: 'extensionDialogActions' },
      installBtn,
      h('button', {
        class: 'btn ghost',
        type: 'button',
        text: 'Close',
        onclick: () => closeExtensionDetail(),
      }),
    );
    dialog.append(
      h('p', {
        class: 'hint extensionInstallHint',
        text: 'Install this extension to see its permissions and settings.',
      }),
      actions,
    );
  }

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeExtensionDetail();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeExtensionDetail();
    }
  });

  document.body.append(dialog);
  openDialog = dialog;
  paintDialogStatus();
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', 'open');
}

export function initExtensionsView(): void {
  viewHooks.extensionPanel = handleExtensionPanelView;
  viewHooks.extensions = () => {
    renderExtensionsPage();
    if (extensionsState.refreshPromise) {
      const pending = extensionsState.refreshPromise;
      void pending.then(() => {
        if (state.view === 'extensions' && !extensionsState.indexOk && !extensionsState.indexError) {
          void refreshExtensions({ refreshIndex: true });
        }
      });
      return;
    }
    // Reload installed state every time the page opens so a new Last error is
    // visible at once. The index stays cached unless the first load failed.
    const refreshIndex = !extensionsState.started || !extensionsState.indexOk;
    void refreshExtensions({ refreshIndex });
  };
  const refreshBtn = $<HTMLButtonElement>('btnExtensionsRefresh');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      if (extensionsState.updateAll?.active) return;
      void refreshExtensions();
    });
  }
  const updateAllBtn = $<HTMLButtonElement>('btnExtensionsUpdateAll');
  if (updateAllBtn) {
    updateAllBtn.addEventListener('click', () => {
      void updateAllExtensions();
    });
  }
}
