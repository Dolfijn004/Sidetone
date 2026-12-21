import { $, h, toast } from './renderer-core.js';
import { parseReleaseInline, parseReleaseNotes } from './release-notes.js';
import type { WhatsNewInfo } from './types.js';

type WhatsNewMode = 'browse' | 'update';

export const whatsNewState = {
  bound: false,
  loaded: false,
  info: null as WhatsNewInfo | null,
  loading: null as Promise<WhatsNewInfo | null> | null,
  openedForUpdate: false,
};

function dialogEl(): HTMLDialogElement {
  return $<HTMLDialogElement>('whatsNewDialog');
}

function versionLabel(version: string): string {
  return `v${version.trim().replace(/^v/i, '')}`;
}

function sameVersion(left: string, right: string): boolean {
  return left.trim().replace(/^v/i, '') === right.trim().replace(/^v/i, '');
}

function appendInline(parent: HTMLElement, text: string): void {
  for (const part of parseReleaseInline(text)) {
    if (part.kind === 'bold') parent.append(h('strong', { text: part.text }));
    else if (part.kind === 'code') parent.append(h('code', { text: part.text }));
    else parent.append(h('span', { text: part.text }));
  }
}

function renderReleaseNotes(container: HTMLElement, notes: string): void {
  container.replaceChildren();
  for (const block of parseReleaseNotes(notes)) {
    if (block.kind === 'heading') {
      container.append(h(block.level === 3 ? 'h3' : 'h2', { text: block.text }));
      continue;
    }
    if (block.kind === 'paragraph') {
      const paragraph = h('p');
      appendInline(paragraph, block.text);
      container.append(paragraph);
      continue;
    }
    const list = h(block.ordered ? 'ol' : 'ul');
    for (const item of block.items) {
      const row = h('li');
      appendInline(row, item);
      list.append(row);
    }
    container.append(list);
  }
  container.scrollTop = 0;
}

function paintDialog(mode: WhatsNewMode, requestedVersion?: string): void {
  const info = whatsNewState.info;
  const releases = info?.releases ?? [];
  const title = $<HTMLElement>('whatsNewTitle');
  const kicker = $<HTMLElement>('whatsNewKicker');
  const subtitle = $<HTMLElement>('whatsNewSubtitle');
  const select = $<HTMLSelectElement>('whatsNewVersion');
  const body = $<HTMLElement>('whatsNewBody');
  const hint = $<HTMLElement>('whatsNewHint');

  title.textContent = "What's new";
  if (mode === 'update' && info) {
    kicker.textContent = `Updated to ${versionLabel(info.currentVersion)}`;
    subtitle.textContent = 'Here is what changed in this update.';
  } else {
    kicker.textContent = 'Release notes';
    subtitle.textContent = 'Read what changed in each Sidetone version.';
  }

  select.replaceChildren();
  for (const release of releases) {
    const current = info && sameVersion(release.version, info.currentVersion) ? ' (current)' : '';
    select.append(h('option', { value: release.version, text: `${versionLabel(release.version)}${current}` }));
  }
  select.disabled = releases.length === 0;

  const wanted = requestedVersion ?? info?.currentVersion ?? releases[0]?.version ?? '';
  const chosen =
    releases.find((release) => sameVersion(release.version, wanted))?.version ??
    releases.find((release) => info && sameVersion(release.version, info.currentVersion))?.version ??
    releases[0]?.version ??
    '';
  select.value = chosen;

  const release = releases.find((entry) => entry.version === chosen);
  if (!release) {
    body.replaceChildren(
      h('p', { class: 'whatsNewEmpty', text: 'Release notes are not available in this build.' }),
    );
    hint.textContent = '';
    return;
  }
  renderReleaseNotes(body, release.notes);
  hint.textContent = 'Choose a version to read its notes.';
}

function showDialog(mode: WhatsNewMode, version?: string): void {
  paintDialog(mode, version);
  const dialog = dialogEl();
  if (!dialog.open) dialog.showModal();
}

export function dismissWhatsNew(): boolean {
  const dialog = dialogEl();
  if (!dialog.open) return false;
  dialog.close();
  return true;
}

function closeWhatsNew(): void {
  dismissWhatsNew();
}

async function loadInfo(): Promise<WhatsNewInfo | null> {
  if (whatsNewState.loaded) return whatsNewState.info;
  if (whatsNewState.loading) return whatsNewState.loading;
  if (typeof window.api.getWhatsNew !== 'function') return null;
  whatsNewState.loading = (async () => {
    try {
      const info = await window.api.getWhatsNew();
      whatsNewState.info = info;
      whatsNewState.loaded = true;
      return info;
    } catch (err) {
      toast(`Could not load release notes: ${(err as Error).message}`, true);
      return null;
    } finally {
      whatsNewState.loading = null;
    }
  })();
  return whatsNewState.loading;
}

/** Open the release notes from the What's new button. */
export async function openWhatsNew(version?: string): Promise<void> {
  const info = await loadInfo();
  if (!info) return;
  showDialog('browse', version);
}

/** Open the current notes once after an update, when the main process asks. */
export async function startWhatsNew(): Promise<void> {
  const info = await loadInfo();
  if (!info || whatsNewState.openedForUpdate || !info.showAfterUpdate) return;
  const hasCurrent = info.releases.some((release) => sameVersion(release.version, info.currentVersion));
  if (!hasCurrent) return;
  whatsNewState.openedForUpdate = true;
  showDialog('update', info.currentVersion);
}

export function bindWhatsNew(): void {
  if (whatsNewState.bound) return;
  whatsNewState.bound = true;
  $<HTMLButtonElement>('btnWhatsNew').addEventListener('click', () => void openWhatsNew());
  $<HTMLButtonElement>('btnWhatsNewClose').addEventListener('click', closeWhatsNew);
  $<HTMLButtonElement>('btnWhatsNewDone').addEventListener('click', closeWhatsNew);
  const select = $<HTMLSelectElement>('whatsNewVersion');
  select.addEventListener('change', () => {
    if (!whatsNewState.info) return;
    paintDialog('browse', select.value);
  });
  const dialog = dialogEl();
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeWhatsNew();
  });
}
