/**
 * The Deck page and the little pictures the deck shows.
 *
 * Sidetone draws every key itself: the emoji the sound already has, its name in
 * the app's own colours, and a green bar while the sound plays. The picture is
 * turned a quarter turn before it goes out, because the panel is mounted that
 * way; the picture on this page stays upright.
 *
 * Every control can carry a sound: the six screen keys, the three side keys and
 * the three encoder presses. A control with no sound keeps its normal job.
 */
import { DeckHolds } from './deck-hold.js';
import {
  controlId,
  DECK_LAYOUT,
  ENCODER_ICONS,
  pickerSelector,
  SIDE_ICONS,
  tileLabel,
  type DeckTile,
} from './deck-layout.js';
import type { DeckAction, DeckSnapshot, Sound } from './types.js';

const KEY_SIZE = 64;
const SLOTS = 6;
const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';

type ControlKind = 'key' | 'side' | 'encoder';

const SIDE_JOBS = ['points at the previous slot', 'stops every sound', 'points at the next slot'];
const ENCODER_JOBS = ['mutes the sounds volume', 'plays the pointed slot', 'mutes the master volume'];

const ENCODER_TWIST =
  'Turning encoder 1 sets the sounds volume, encoder 2 picks a slot, and encoder 3 sets the master volume.';

export type DeckContext = {
  sounds(): Sound[];
  isPlaying(id: string): boolean;
  /** One more copy of a sound, with nothing cut off and no toggle. */
  repeat(sound: Sound): void;
  /** Stops every copy of one sound. */
  stop(soundId: string): void;
  stopAll(): void;
  volume(target: 'sounds' | 'master'): number;
  setVolume(target: 'sounds' | 'master', value: number): void;
  toast(message: string, bad?: boolean): void;
};

export type DeckPanel = {
  /** Redraws the page from the current library and deck state. */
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
 * needs; the picture on the page is drawn upright.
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

type Row = {
  kind: ControlKind;
  index: number;
  row: HTMLDivElement;
  preview: HTMLImageElement | null;
  pick: HTMLSelectElement;
  clear: HTMLButtonElement;
  badge: HTMLElement | null;
  job: HTMLElement | null;
};

const EMPTY_SNAPSHOT: DeckSnapshot = {
  enabled: false,
  status: 'off',
  message: 'The deck is off.',
  device: null,
  slots: ['', '', '', '', '', ''],
  side: ['', '', ''],
  encoders: ['', '', ''],
  selected: 0,
  repeatMs: 150,
};

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  root.textContent = '';
  let snapshot: DeckSnapshot = EMPTY_SNAPSHOT;
  let optionSignature = '';
  const shown = new Map<number, string>();
  const rows: Row[] = [];

  // One short word in the page head; the full sentence goes on its own line, so a
  // long message can never run over the switch.
  const SHORT: Record<DeckSnapshot['status'], string> = {
    off: 'Off',
    busy: 'In use',
    missing: 'No deck',
    connected: 'Ready',
    error: 'Error',
  };
  const NAV: Record<DeckSnapshot['status'], string> = {
    off: 'Off · turn it on',
    busy: 'In use',
    missing: 'No deck',
    connected: 'Ready',
    error: 'Error',
  };

  const pill = document.getElementById('deckPill');
  const pillText = document.getElementById('deckPillText');
  const navState = document.getElementById('deckNavState');
  const summary = document.getElementById('deckSummary');

  // ---------------------------------------------------------------- controls
  const statusCard = element('section', 'card');
  const statusHead = element('div', 'cardHead');
  const statusTitle = element('div', 'cardTitle');
  statusTitle.append(element('span', 'cardIcon', '▦'), element('h3', '', 'Deck'));
  const statusLine = element('span', 'deckState');
  statusHead.append(statusTitle, statusLine);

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
  const tryAgain = element('button', 'btn ghost small', 'Check again');
  tryAgain.hidden = true;
  statusCard.append(statusHead, switchRow, info, tryAgain);

  /** A card with a title and one list of controls. */
  function group(title: string, hintText: string): HTMLDivElement {
    const section = element('section', 'card');
    const head = element('div', 'cardHead');
    const titleWrap = element('div', 'cardTitle');
    titleWrap.append(element('h3', '', title));
    head.append(titleWrap, element('span', 'hint', hintText));
    const list = element('div', 'deckSlots');
    section.append(head, list);
    root.append(section);
    return list;
  }

  function soundFor(id: string): Sound | null {
    return id ? ctx.sounds().find((sound) => sound.id === id) ?? null : null;
  }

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

  function soundIdFor(kind: ControlKind, index: number): string {
    const list = kind === 'key' ? snapshot.slots : kind === 'side' ? snapshot.side : snapshot.encoders;
    return list[index] ?? '';
  }

  function currentId(row: Row): string {
    return soundIdFor(row.kind, row.index);
  }

  function buildRow(kind: ControlKind, index: number): Row {
    const row = element('div', 'deckSlot');
    let preview: HTMLImageElement | null = null;
    if (kind === 'key') {
      preview = element('img', 'deckSlotImg');
      preview.alt = '';
      preview.width = KEY_SIZE;
      preview.height = KEY_SIZE;
      row.append(preview);
    } else {
      const icon = element('span', 'deckSlotIcon', kind === 'side' ? SIDE_ICONS[index] : ENCODER_ICONS[index]);
      row.append(icon);
    }

    const copy = element('div', 'deckSlotCopy');
    const title = element('span', 'deckSlotTitle');
    const label = tileLabel(kind, index);
    title.append(element('strong', '', label));
    let badge: HTMLElement | null = null;
    if (kind === 'key') {
      badge = element('em', '', 'pointed at');
      badge.hidden = true;
      title.append(badge);
    }

    const pick = element('select', 'deckSlotPick');
    pick.setAttribute('aria-label', `Sound for ${label.toLowerCase()}`);
    // The drawing finds this picker by the same name the deck uses.
    pick.dataset.control = controlId(kind, index);

    let job: HTMLElement | null = null;
    if (kind !== 'key') {
      const fallback = kind === 'side' ? SIDE_JOBS[index] : ENCODER_JOBS[index];
      job = element('small', 'deckSlotJob', `No sound: ${fallback}`);
    }

    const clear = element('button', 'deckSlotClear', '✕');
    clear.type = 'button';
    clear.title = 'Remove this assignment';

    copy.append(title, pick);
    if (job) copy.append(job);
    row.append(copy, clear);

    if (kind === 'key') {
      row.addEventListener('click', (event) => {
        if (event.target === pick || event.target === clear) return;
        void window.api.selectDeckSlot(index).then(applyState);
      });
    }

    pick.addEventListener('change', () => {
      void window.api.setDeckControl(kind, index, pick.value).then(applyState);
    });
    clear.addEventListener('click', () => {
      void window.api.setDeckControl(kind, index, '').then(applyState);
    });

    return { kind, index, row, preview, pick, clear, badge, job };
  }

  // ---------------------------------------------------------------- drawing
  // The deck as it lies in front of the user: side keys on the left, six keys in
  // two rows of three, the encoders under them. A tile is the same control as a
  // row in the list below, so a click always opens that row's picker.
  const mapCard = element('section', 'card deckMapCard');
  const mapHead = element('div', 'cardHead');
  const mapTitle = element('div', 'cardTitle');
  mapTitle.append(element('h3', '', 'The deck in front of you'));
  mapHead.append(mapTitle, element('span', 'hint', 'click a key to pick its sound'));
  const map = element('div', 'deckMap');
  const sideCol = element('div', 'deckMapSide');
  const mainCol = element('div', 'deckMapMain');
  const keyGrid = element('div', 'deckMapKeys');
  const encoderRow = element('div', 'deckMapEncoders');
  mainCol.append(keyGrid, encoderRow);
  map.append(sideCol, mainCol);
  mapCard.append(mapHead, map);
  root.append(mapCard);

  type TileView = {
    tile: DeckTile;
    node: HTMLElement;
    img: HTMLImageElement | null;
    name: HTMLElement;
    clear: HTMLElement;
  };
  const tileViews: TileView[] = [];
  const tilePaint = new Map<string, { sig: string; data: string }>();

  function pickerFor(tile: DeckTile): HTMLSelectElement | null {
    return root.querySelector<HTMLSelectElement>(pickerSelector(tile));
  }

  function openPicker(tile: DeckTile): void {
    const pick = pickerFor(tile);
    if (!pick) return;
    pick.focus();
    const show = (pick as HTMLSelectElement & { showPicker?: () => void }).showPicker;
    if (typeof show === 'function') {
      try {
        show.call(pick);
        return;
      } catch {
        /* an engine without it falls through to a plain click */
      }
    }
    pick.click();
  }

  function clearControl(tile: DeckTile): void {
    void window.api.setDeckControl(tile.kind, tile.index, '').then(applyState);
  }

  function buildTile(tile: DeckTile): TileView {
    const node = element('div', `deckTile deckTile-${tile.kind}`);
    node.dataset.control = tile.control;
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.title = `${tile.label}: click to pick a sound, right-click to clear it`;

    let img: HTMLImageElement | null = null;
    if (tile.kind === 'key') {
      img = element('img', 'deckTileImg');
      img.alt = '';
      img.width = KEY_SIZE;
      img.height = KEY_SIZE;
      node.append(img);
    } else {
      const icons = tile.kind === 'side' ? SIDE_ICONS : ENCODER_ICONS;
      node.append(element('span', 'deckTileIcon', icons[tile.index]));
    }
    const name = element('span', 'deckTileName', 'Empty');
    const clear = element('span', 'deckTileClear', '✕');
    clear.setAttribute('role', 'button');
    clear.setAttribute('aria-label', `Clear ${tile.label}`);
    node.append(name, clear);

    node.addEventListener('click', (event) => {
      if (event.target === clear) {
        clearControl(tile);
        return;
      }
      openPicker(tile);
    });
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      clearControl(tile);
    });
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openPicker(tile);
    });

    const target = tile.kind === 'side' ? sideCol : tile.kind === 'encoder' ? encoderRow : keyGrid;
    target.append(node);
    return { tile, node, img, name, clear };
  }

  for (const tile of DECK_LAYOUT) tileViews.push(buildTile(tile));

  function tileImage(key: string, sound: Sound | null, playing: boolean): string {
    const sig = sound
      ? `${sound.id}|${sound.name}|${sound.emoji}|${sound.color ?? ''}|${playing}`
      : `empty|${playing}`;
    const held = tilePaint.get(key);
    if (held && held.sig === sig) return held.data;
    const data = drawKey(sound, playing, false, false);
    tilePaint.set(key, { sig, data });
    return data;
  }

  function paintTiles(): void {
    for (const view of tileViews) {
      const sound = soundFor(soundIdFor(view.tile.kind, view.tile.index));
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      view.node.classList.toggle('deckTilePlaying', playing);
      view.node.classList.toggle('deckTileEmpty', !sound);
      view.node.classList.toggle('deckTileOff', !snapshot.enabled);
      view.name.textContent = sound ? sound.name : 'Empty';
      view.clear.hidden = !sound;
      if (view.img) {
        const data = tileImage(view.tile.control, sound, playing);
        if (data && view.img.getAttribute('src') !== data) view.img.setAttribute('src', data);
      }
    }
  }

  root.append(statusCard);

  const keyList = group('Screen keys', 'six keys, one sound each');
  const keyRows: Row[] = [];
  for (let slot = 0; slot < SLOTS; slot += 1) {
    const row = buildRow('key', slot);
    rows.push(row);
    keyRows.push(row);
    keyList.append(row.row);
  }

  const sideList = group('Side keys', 'a sound, or their normal job');
  for (let side = 0; side < 3; side += 1) {
    const row = buildRow('side', side);
    rows.push(row);
    sideList.append(row.row);
  }

  const encoderList = group('Encoders', 'the press can play a sound');
  for (let encoder = 0; encoder < 3; encoder += 1) {
    const row = buildRow('encoder', encoder);
    rows.push(row);
    encoderList.append(row.row);
  }

  const twistHint = element('p', 'hint deckKeys', ENCODER_TWIST);
  // The rule for a held control, in Dutch because the owner asked for it in his
  // own words. The tempo comes from deck.json.
  const ruleHint = element('p', 'hint deckRule');
  root.append(ruleHint, twistHint);

  // ------------------------------------------------------------------ states
  const holds = new DeckHolds({
    isPlaying: (id) => ctx.isPlaying(id),
    start: (id) => {
      const sound = soundFor(id);
      if (sound) ctx.repeat(sound);
    },
    stop: (id) => ctx.stop(id),
    every: (callback, ms) => window.setInterval(callback, ms),
    cancel: (timer) => window.clearInterval(timer as number),
  });

  function renderStatus(): void {
    toggle.checked = snapshot.enabled;
    holds.setRepeatMs(snapshot.repeatMs);
    ruleHint.textContent =
      `Vasthouden herhaalt: houd een toets vast en het geluid start elke ${snapshot.repeatMs} ms opnieuw, ` +
      'zonder de vorige weergave af te kappen. Nog een druk op dezelfde knop stopt het geluid; ' +
      'is het al afgelopen, dan start de volgende druk weer.';
    statusLine.textContent = SHORT[snapshot.status] ?? '';
    statusLine.classList.toggle('bad', snapshot.status === 'error');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    info.textContent = snapshot.enabled
      ? snapshot.message
      : 'The deck is off. Switch it on to let Sidetone use the six keys.';
    tryAgain.hidden = !snapshot.enabled || snapshot.status === 'connected';
    for (const row of rows) row.row.classList.toggle('deckSlotsOff', !snapshot.enabled);

    if (pillText) pillText.textContent = SHORT[snapshot.status] ?? '';
    pill?.classList.toggle('ok', snapshot.status === 'connected');
    if (navState) navState.textContent = NAV[snapshot.status] ?? 'Off';
    if (summary) {
      summary.textContent = snapshot.enabled
        ? snapshot.device
          ? `${snapshot.device.name} · ${snapshot.device.serial}`
          : snapshot.message
        : 'No deck is linked. Turn the deck on below.';
    }
  }

  function renderRows(): void {
    const signature = ctx.sounds().map((sound) => `${sound.id}:${sound.name}:${sound.emoji}`).join('|');
    const rebuild = signature !== optionSignature;
    optionSignature = signature;

    for (const row of rows) {
      const id = currentId(row);
      const sound = soundFor(id);
      const selected = row.kind === 'key' && row.index === snapshot.selected;

      // Names are prefixed: a bare `empty` or `selected` already means
      // something else in this app's stylesheet.
      row.row.classList.toggle('deckSlotSelected', selected);
      row.row.classList.toggle('deckSlotFree', !sound);
      if (row.badge) row.badge.hidden = !selected;
      if (row.job) row.job.hidden = Boolean(sound);
      row.clear.disabled = !id;

      if (row.preview) {
        const data = drawKey(sound, sound ? ctx.isPlaying(sound.id) : false, selected, false);
        if (data && row.preview.getAttribute('src') !== data) row.preview.setAttribute('src', data);
      }
      if (rebuild || row.pick.value !== (sound ? id : '')) fillOptions(row.pick, sound ? id : '');
    }
    paintTiles();
  }

  function sync(): void {
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < SLOTS; slot += 1) {
      const sound = soundFor(snapshot.slots[slot] ?? '');
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const data = drawKey(sound, playing, slot === snapshot.selected);
      if (!data) continue;
      // The page shows the same picture, playing bar included, but upright.
      const preview = keyRows[slot]?.preview;
      const upright = drawKey(sound, playing, slot === snapshot.selected, false);
      if (preview && upright && preview.getAttribute('src') !== upright) {
        preview.setAttribute('src', upright);
      }
      if (shown.get(slot) === data) continue;
      shown.set(slot, data);
      images.push({ slot, data });
    }
    if (images.length && snapshot.status === 'connected') void window.api.setDeckImages(images);
    paintTiles();
  }

  function applyState(next: DeckSnapshot): void {
    const wasConnected = snapshot.status === 'connected';
    snapshot = {
      ...next,
      slots: Array.from({ length: SLOTS }, (_, index) => next.slots[index] ?? ''),
      side: Array.from({ length: 3 }, (_, index) => next.side?.[index] ?? ''),
      encoders: Array.from({ length: 3 }, (_, index) => next.encoders?.[index] ?? ''),
    };
    if (!wasConnected && snapshot.status === 'connected') shown.clear();
    if (!snapshot.enabled) holds.clear();
    renderStatus();
    renderRows();
    sync();
  }

  const muted = { sounds: false, master: false };
  const beforeMute = { sounds: 1, master: 1 };

  function setVolume(target: 'sounds' | 'master', value: number): void {
    const next = Math.min(VOLUME_MAX, Math.max(0, Math.round(value * 100) / 100));
    ctx.setVolume(target, next);
    if (next > 0) muted[target] = false;
  }

  function handleAction(action: DeckAction): void {
    switch (action.type) {
      case 'press': {
        const sound = soundFor(action.soundId);
        if (!sound) {
          ctx.toast('That deck control points at a sound that is gone. Pick another one on the Deck page.', true);
          return;
        }
        holds.press(action.control, sound.id);
        window.setTimeout(sync, 150);
        return;
      }
      case 'release':
        holds.release(action.control);
        return;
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

  renderStatus();
  renderRows();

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
