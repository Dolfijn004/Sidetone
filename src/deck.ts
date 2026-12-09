/**
 * The deck card in Settings, and the little pictures the deck shows.
 *
 * Sidetone draws every key itself: the emoji the sound already has, its name in
 * the app's own colours, and a green bar while the sound plays. The picture is
 * turned a quarter turn before it goes out, because the panel is mounted that way.
 */
import type { DeckAction, DeckSnapshot, Sound } from './types.js';

const KEY_SIZE = 64;
const SLOTS = 6;
const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';

export type DeckContext = {
  sounds(): Sound[];
  isPlaying(id: string): boolean;
  trigger(sound: Sound): void;
  stopAll(): void;
  volume(target: 'sounds' | 'master'): number;
  setVolume(target: 'sounds' | 'master', value: number): void;
  toast(message: string, bad?: boolean): void;
};

export type DeckPanel = {
  /** Redraws the card from the current library and deck state. */
  render(): void;
  /** Sends new key pictures to the deck; unchanged keys are not sent again. */
  sync(): void;
  applyState(state: DeckSnapshot): void;
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** One canvas is reused: six keys are drawn often, and this stays cheap. */
let scratch: HTMLCanvasElement | null = null;

function canvasContext(): CanvasRenderingContext2D | null {
  if (!scratch) {
    scratch = document.createElement('canvas');
    scratch.width = KEY_SIZE;
    scratch.height = KEY_SIZE;
  }
  const ctx = scratch.getContext('2d');
  return ctx ?? null;
}

/** Two short lines fit a key; the rest gets an ellipsis. */
function wrapName(name: string, ctx: CanvasRenderingContext2D, maxWidth: number): string[] {
  ctx.font = '600 10px Segoe UI, sans-serif';
  const words = name.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) {
      line = next;
      continue;
    }
    lines.push(line);
    line = word;
    if (lines.length === 2) break;
  }
  if (lines.length < 2 && line) lines.push(line);
  return lines.slice(0, 2).map((entry, index, all) => {
    if (index !== all.length - 1) return entry;
    let text = entry;
    while (text.length > 1 && ctx.measureText(text).width > maxWidth) text = text.slice(0, -1);
    return text.length < entry.length ? `${text.slice(0, -1)}…` : text;
  });
}

/**
 * One key picture as a JPEG data URL.
 * `sound` is null for a free slot. `turned` adds the quarter turn the panel
 * needs; the small picture in the card is drawn upright.
 */
export function drawKey(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  turned = true,
): string {
  const ctx = canvasContext();
  if (!ctx) return '';

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, KEY_SIZE, KEY_SIZE);
  if (turned) {
    ctx.translate(KEY_SIZE, 0);
    ctx.rotate(Math.PI / 2);
  }

  ctx.fillStyle = OFF;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  if (!sound) {
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(2.5, 2.5, KEY_SIZE - 5, KEY_SIZE - 5);
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = '600 22px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', KEY_SIZE / 2, KEY_SIZE / 2 - 5);
    ctx.font = '600 8px Segoe UI, sans-serif';
    ctx.fillText('EMPTY', KEY_SIZE / 2, KEY_SIZE / 2 + 15);
    return scratch?.toDataURL('image/jpeg', 0.88) ?? '';
  }

  const gradient = ctx.createLinearGradient(0, 0, 0, KEY_SIZE);
  gradient.addColorStop(0, sound.color || '#7c5cff');
  gradient.addColorStop(1, OFF);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '26px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.fillText(sound.emoji || '🔊', KEY_SIZE / 2, 24);

  ctx.fillStyle = '#ffffff';
  wrapName(sound.name || 'Sound', ctx, KEY_SIZE - 8).forEach((line, index) => {
    ctx.font = '600 10px Segoe UI, sans-serif';
    ctx.fillText(line, KEY_SIZE / 2, 44 + index * 11);
  });

  ctx.fillStyle = playing ? '#2ee6a8' : 'rgba(255,255,255,0.18)';
  ctx.fillRect(6, KEY_SIZE - 4, KEY_SIZE - 12, playing ? 3 : 1);

  if (selected) {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, KEY_SIZE - 2, KEY_SIZE - 2);
  }

  return scratch?.toDataURL('image/jpeg', 0.88) ?? '';
}

type SlotRow = {
  row: HTMLDivElement;
  preview: HTMLImageElement;
  badge: HTMLElement;
  pick: HTMLSelectElement;
};

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  let snapshot: DeckSnapshot = {
    enabled: false,
    status: 'off',
    message: 'The deck is off.',
    device: null,
    slots: ['', '', '', '', '', ''],
    selected: 0,
  };
  const shown = new Map<number, string>();
  let optionSignature = '';
  const beforeMute: Record<'sounds' | 'master', number> = { sounds: 1, master: 1 };
  const muted: Record<'sounds' | 'master', boolean> = { sounds: false, master: false };

  // The card is built once. Everything after this only updates it, so a select
  // keeps its open list and a key picture keeps its place.
  root.textContent = '';

  const statusLine = element('span', 'hint deckState');
  const head = element('div', 'cardHead');
  const titleWrap = element('div', 'cardTitle');
  titleWrap.append(element('span', 'cardIcon', '▦'), element('h3', '', 'Deck'));
  head.append(titleWrap, statusLine);

  const toggle = element('input', 'switch');
  toggle.type = 'checkbox';
  toggle.id = 'chkDeck';
  const switchRow = element('label', 'switchRow');
  const switchCopy = element('span');
  switchCopy.append(
    element('strong', '', 'Use my deck with Sidetone'),
    element('small', '', 'Sidetone takes the deck while the Stream Dock app stays closed.'),
  );
  switchRow.append(switchCopy, toggle);

  const info = element('p', 'hint deckInfo');
  const slotList = element('div', 'deckSlots');
  const tryAgain = element('button', 'btn ghost small', 'Check again');
  tryAgain.hidden = true;

  const rows: SlotRow[] = [];
  for (let slot = 0; slot < SLOTS; slot += 1) {
    const row = element('div', 'deckSlot');
    const preview = element('img', 'deckSlotImg');
    preview.alt = '';
    preview.width = KEY_SIZE;
    preview.height = KEY_SIZE;
    const copy = element('div', 'deckSlotCopy');
    const title = element('span', 'deckSlotTitle');
    title.append(element('strong', '', `Key ${slot + 1}`));
    const badge = element('em', '', 'pointed at');
    title.append(badge);
    const pick = element('select', 'deckSlotPick');
    pick.setAttribute('aria-label', `Sound for key ${slot + 1}`);
    copy.append(title, pick);
    row.append(preview, copy);
    row.addEventListener('click', (event) => {
      if (event.target === pick) return;
      void window.api.selectDeckSlot(slot).then(applyState);
    });
    pick.addEventListener('change', () => {
      void window.api.setDeckSlot(slot, pick.value).then((next) => {
        applyState(next);
        shown.delete(slot);
        sync();
      });
    });
    rows.push({ row, preview, badge, pick });
    slotList.append(row);
  }

  const keys = element('p', 'hint deckKeys');
  keys.textContent =
    'Side keys ↑ ↓ point at a slot, ⌂ stops every sound. Encoder 1 is the sounds volume, 2 picks a slot (press it to play that slot), 3 is the master volume. Press encoder 1 or 3 to mute.';

  root.append(head, switchRow, info, slotList, keys, tryAgain);

  const soundFor = (id: string): Sound | null =>
    id ? ctx.sounds().find((sound) => sound.id === id) ?? null : null;

  function fillOptions(pick: HTMLSelectElement, chosen: string): void {
    const sounds = ctx.sounds();
    const empty = element('option', '', sounds.length ? 'No sound' : 'No sounds yet');
    empty.value = '';
    pick.textContent = '';
    pick.append(empty);
    for (const entry of sounds) {
      const option = element('option', '', `${entry.emoji} ${entry.name}`);
      option.value = entry.id;
      pick.append(option);
    }
    pick.value = chosen;
  }

  function renderRows(): void {
    const signature = ctx.sounds().map((sound) => `${sound.id}:${sound.name}:${sound.emoji}`).join('|');
    const rebuild = signature !== optionSignature;
    optionSignature = signature;

    for (let slot = 0; slot < SLOTS; slot += 1) {
      const { row, preview, badge, pick } = rows[slot];
      const id = snapshot.slots[slot] ?? '';
      const sound = soundFor(id);
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const selected = slot === snapshot.selected;

      // Names are prefixed: a bare `empty` or `selected` already means
      // something else in this app's stylesheet.
      row.classList.toggle('deckSlotSelected', selected);
      row.classList.toggle('deckSlotFree', !sound);
      badge.hidden = !selected;

      const data = drawKey(sound, playing, selected, false);
      if (data && preview.getAttribute('src') !== data) preview.setAttribute('src', data);
      if (rebuild || pick.value !== id) fillOptions(pick, sound ? id : '');
    }
  }

  // One short word in the card head; the full sentence goes on its own line, so a
  // long message can never run over the switch.
  const SHORT: Record<DeckSnapshot['status'], string> = {
    off: 'Off',
    busy: 'In use',
    missing: 'No deck',
    connected: 'Ready',
    error: 'Error',
  };

  function renderStatus(): void {
    toggle.checked = snapshot.enabled;
    statusLine.textContent = SHORT[snapshot.status] ?? '';
    statusLine.classList.toggle('bad', snapshot.status === 'error');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    info.textContent = snapshot.device
      ? `${snapshot.message} ${snapshot.device.name} · ${snapshot.device.serial}`
      : snapshot.message;
    tryAgain.hidden = !snapshot.enabled || snapshot.status === 'connected';
    slotList.classList.toggle('deckSlotsOff', !snapshot.enabled);
  }

  function sync(): void {
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const sound = soundFor(snapshot.slots[slot] ?? '');
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const data = drawKey(sound, playing, slot === snapshot.selected);
      if (!data) continue;
      // The card shows the same picture as the key, playing bar included, but
      // upright: the turn is only for the panel.
      const { preview } = rows[slot];
      const upright = drawKey(sound, playing, slot === snapshot.selected, false);
      if (upright && preview.getAttribute('src') !== upright) preview.setAttribute('src', upright);
      if (shown.get(slot) === data) continue;
      shown.set(slot, data);
      images.push({ slot, data });
    }
    if (images.length && snapshot.status === 'connected') void window.api.setDeckImages(images);
  }

  function applyState(next: DeckSnapshot): void {
    const wasConnected = snapshot.status === 'connected';
    snapshot = {
      ...next,
      slots: Array.from({ length: SLOTS }, (_, index) => next.slots[index] ?? ''),
    };
    if (!wasConnected && snapshot.status === 'connected') shown.clear();
    renderStatus();
    renderRows();
    sync();
  }

  function setVolume(target: 'sounds' | 'master', value: number): void {
    const next = Math.min(VOLUME_MAX, Math.max(0, Math.round(value * 100) / 100));
    ctx.setVolume(target, next);
    if (next > 0) muted[target] = false;
  }

  function handleAction(action: DeckAction): void {
    switch (action.type) {
      case 'trigger': {
        const sound = soundFor(action.soundId);
        if (!sound) {
          ctx.toast('That deck key points at a sound that is gone. Pick another one in Settings.', true);
          return;
        }
        ctx.trigger(sound);
        window.setTimeout(sync, 150);
        return;
      }
      case 'stopAll':
        ctx.stopAll();
        window.setTimeout(sync, 150);
        return;
      case 'select':
        snapshot = { ...snapshot, selected: action.slot };
        renderRows();
        sync();
        return;
      case 'volume':
        setVolume(action.target, ctx.volume(action.target) + action.delta * VOLUME_STEP);
        return;
      case 'mute': {
        const target = action.target;
        if (muted[target]) {
          muted[target] = false;
          setVolume(target, beforeMute[target] || 1);
        } else {
          beforeMute[target] = ctx.volume(target) || 1;
          muted[target] = true;
          setVolume(target, 0);
        }
        return;
      }
    }
  }

  toggle.addEventListener('change', () => {
    void window.api.setDeckEnabled(toggle.checked).then(applyState);
  });
  tryAgain.addEventListener('click', () => {
    void window.api.setDeckEnabled(true).then(applyState);
  });
  window.api.onDeckState((next) => applyState(next));
  window.api.onDeckAction((action) => handleAction(action));

  void window.api.getDeck().then(applyState);

  return {
    render(): void {
      renderStatus();
      renderRows();
      sync();
    },
    sync,
    applyState,
  };
}
