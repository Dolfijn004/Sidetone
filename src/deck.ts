/**
 * The Deck page and the little pictures the deck shows.
 *
 * Sidetone draws every key itself: the emoji the sound already has, its name in
 * the app's own colours, and a green bar while the sound plays. The picture is
 * turned the way the connected model needs before it goes out (a quarter turn
 * for the Ajazz, half a turn for the MK.2); the picture on this page stays
 * upright.
 *
 * The page follows the model the app found: the Ajazz has six screen keys,
 * three side keys and three encoders, an Elgato MK.2 fifteen screen keys. A
 * control with no sound keeps its normal job.
 */
import { DeckHolds } from './deck-hold.js';
import {
  buildDeckLayout,
  controlId,
  ENCODER_ICONS,
  pickerSelector,
  SIDE_ICONS,
  tileLabel,
  type DeckLayoutModel,
  type DeckTile,
} from './deck-layout.js';
import type { DeckAction, DeckModelCard, DeckSnapshot, Sound } from './types.js';

const KEY_SIZE = 64;
/** Screen keys a state file can hold; the largest model has 36. */
const SLOT_CAP = 36;
const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';

type ControlKind = 'key' | 'side' | 'encoder';

const SIDE_JOBS = ['turns to the page before', 'stops every sound', 'turns to the page after'];
const ENCODER_JOBS = ['mutes the sounds volume', 'plays the pointed slot', 'mutes the master volume'];
/** The same job on a tile, where there is room for a few words. */
const SIDE_SHORT = ['‹ page', 'stop all', 'page ›'];
const ENCODER_SHORT = ['mute sounds', 'play slot', 'mute master'];

const ENCODER_TWIST =
  'Turning encoder 1 sets the sounds volume, encoder 2 picks a slot, and encoder 3 sets the master volume.';

/** The Ajazz layout, for a page that has no deck yet. */
const DEFAULT_MODEL: DeckModelCard = {
  id: 'ajazz-akp03e',
  name: 'Ajazz Stream Dock AKP03E',
  keys: 9,
  displays: 6,
  side: 3,
  encoders: 3,
  cols: 3,
  rows: 2,
  image: { width: 64, rotation: 90, format: 'jpeg' },
};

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

/** One canvas is reused: keys are drawn often, and this stays cheap. */
let scratch: HTMLCanvasElement | null = null;

function canvasContext(size: number): CanvasRenderingContext2D | null {
  if (!scratch) scratch = document.createElement('canvas');
  if (scratch.width !== size || scratch.height !== size) {
    scratch.width = size;
    scratch.height = size;
  }
  return scratch.getContext('2d') ?? null;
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
 * `sound` is null for a free slot. `rotation` is the turn the panel needs; the
 * picture on the page is drawn upright. `size` is the model's key size.
 */
export function drawKey(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  rotation: 0 | 90 | 180 | 270 = 90,
  size = KEY_SIZE,
): string {
  const ctx = canvasContext(size);
  if (!ctx) return '';
  const scale = size / KEY_SIZE;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  if (rotation === 90) {
    ctx.translate(size, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    ctx.translate(size, size);
    ctx.rotate(Math.PI);
  } else if (rotation === 270) {
    ctx.translate(0, size);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.scale(scale, scale);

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

/**
 * The Mini and the 2017 deck want a BMP, not a JPEG. The canvas already holds
 * the turned picture, so this only repacks the pixels: 24-bit, bottom-up, rows
 * padded to four bytes.
 */
function bmpDataUrl(ctx: CanvasRenderingContext2D, size: number): string {
  const { data } = ctx.getImageData(0, 0, size, size);
  const rowSize = Math.ceil((size * 3) / 4) * 4;
  const pixelBytes = rowSize * size;
  const out = new Uint8Array(54 + pixelBytes);
  const view = new DataView(out.buffer);
  out[0] = 0x42; // B
  out[1] = 0x4d; // M
  view.setUint32(2, out.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, size, true);
  view.setInt32(22, size, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelBytes, true);
  for (let y = 0; y < size; y += 1) {
    const source = (size - 1 - y) * size * 4;
    let target = 54 + y * rowSize;
    for (let x = 0; x < size; x += 1) {
      const pixel = source + x * 4;
      out[target] = data[pixel + 2];
      out[target + 1] = data[pixel + 1];
      out[target + 2] = data[pixel];
      target += 3;
    }
  }
  let binary = '';
  for (let index = 0; index < out.length; index += 0x8000) {
    binary += String.fromCharCode(...out.subarray(index, index + 0x8000));
  }
  return `data:image/bmp;base64,${btoa(binary)}`;
}

/** One key picture in the format the connected model accepts. */
function keyImage(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  rotation: 0 | 90 | 180 | 270,
  model: DeckModelCard,
): string {
  const size = Math.max(1, model.image.width);
  const jpeg = drawKey(sound, playing, selected, rotation, size);
  if (model.image.format !== 'bmp') return jpeg;
  const ctx = canvasContext(size);
  return ctx ? bmpDataUrl(ctx, size) : jpeg;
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
  model: null,
  pages: [{ name: 'Page 1', keys: Array.from({ length: SLOT_CAP }, () => '') }],
  page: 0,
  slots: Array.from({ length: SLOT_CAP }, () => ''),
  side: ['', '', ''],
  encoders: ['', '', ''],
  selected: 0,
  repeatMs: 150,
};

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  root.textContent = '';
  let snapshot: DeckSnapshot = EMPTY_SNAPSHOT;
  let active: DeckModelCard = DEFAULT_MODEL;
  let optionSignature = '';
  const shown = new Map<number, string>();
  const rows: Row[] = [];

  // One short word in the page head; the full sentence goes on its own line, so a
  // long message can never run over the switch.
  const SHORT: Record<DeckSnapshot['status'], string> = {
    off: 'Off',
    busy: 'In use',
    missing: 'No deck',
    unsupported: 'Not supported',
    connected: 'Ready',
    error: 'Error',
  };
  const NAV: Record<DeckSnapshot['status'], string> = {
    off: 'Off · turn it on',
    busy: 'In use',
    missing: 'No deck',
    unsupported: 'Not supported',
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
    element('small', '', 'Sidetone takes the deck while the vendor app stays closed.'),
  );
  switchRow.append(switchCopy, toggle);

  const info = element('p', 'hint deckInfo');
  const actionRow = element('div', 'row wrapRow');
  const tryAgain = element('button', 'btn ghost small', 'Check again');
  tryAgain.hidden = true;
  // The board a user already had in the Stream Dock app comes over from that
  // app's own files: its sounds, the names their keys showed, and their pages.
  const importBtn = element('button', 'btn ghost small', '📥 Bring over the Stream Dock board');
  importBtn.type = 'button';
  importBtn.title =
    'Reads the soundboard in the Stream Dock app on this PC: its sounds, their names and the pages their keys were on. The keys on this deck are replaced by those pages.';
  const reportBtn = element('button', 'btn ghost small', '📋 Copy deck report');
  reportBtn.type = 'button';
  reportBtn.title =
    'Copy the HID devices, the model Sidetone chose, the first reports in hex, the app version and the OS';
  actionRow.append(tryAgain, importBtn, reportBtn);
  const reportHint = element(
    'span',
    'hint',
    'A deck that is not recognised is named here. Copy the report and send it back when the deck still does not work.',
  );
  const importHint = element(
    'span',
    'hint',
    'A board brought over from the Stream Dock app replaces the pages of this deck. The sounds stay in your library.',
  );
  statusCard.append(statusHead, switchRow, info, actionRow, reportHint, importHint);

  /** A card with a title and one list of controls. */
  function group(title: string, hintText: string): { list: HTMLDivElement; section: HTMLElement } {
    const section = element('section', 'card');
    const head = element('div', 'cardHead');
    const titleWrap = element('div', 'cardTitle');
    titleWrap.append(element('h3', '', title));
    const hint = element('span', 'hint', hintText);
    head.append(titleWrap, hint);
    const list = element('div', 'deckSlots');
    section.append(head, list);
    root.append(section);
    return { list, section };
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
    if (kind === 'key' && active.displays > 0) {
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

  // ------------------------------------------------------------------ pages
  // The screen keys sit on pages, as they did in the vendor app. The two side
  // keys turn the page on the deck; this bar turns it here, and a wheel over the
  // names scrolls through them.
  const pagesCard = element('section', 'card deckPagesCard');
  const pagesHead = element('div', 'cardHead');
  const pagesTitle = element('div', 'cardTitle');
  pagesTitle.append(element('h3', '', 'Pages'));
  const pagesCount = element('span', 'hint', '');
  pagesHead.append(pagesTitle, pagesCount);
  const pageBar = element('div', 'deckPageBar');
  const pagePrev = element('button', 'btn ghost small deckPageStep', '‹');
  pagePrev.type = 'button';
  pagePrev.title = 'The page before this one';
  const pageNext = element('button', 'btn ghost small deckPageStep', '›');
  pageNext.type = 'button';
  pageNext.title = 'The page after this one';
  const pageChips = element('div', 'deckPageChips');
  pageBar.append(pagePrev, pageChips, pageNext);
  const pageName = element('input', 'deckPageName');
  pageName.type = 'text';
  pageName.maxLength = 40;
  pageName.placeholder = 'Page name';
  pageName.setAttribute('aria-label', 'Name of this page');
  const pageAdd = element('button', 'btn ghost small', '+ Add page');
  pageAdd.type = 'button';
  const pageRemove = element('button', 'btn ghost small', '✕ Remove page');
  pageRemove.type = 'button';
  const pageTools = element('div', 'row wrapRow');
  pageTools.append(pageName, pageAdd, pageRemove);
  const pagesHint = element(
    'p',
    'hint deckKeys',
    'Side key ↑ turns back and side key ↓ turns on, on the deck itself. A wheel over the names scrolls through the pages.',
  );
  pagesCard.append(pagesHead, pageBar, pageTools, pagesHint);

  // ---------------------------------------------------------------- drawing
  // The deck as it lies in front of the user: side keys on the left, the screen
  // keys in rows, the encoders under them. A tile is the same control as a row
  // in the list below, so a click always opens that row's picker.
  const mapCard = element('section', 'card deckMapCard');
  const mapHead = element('div', 'cardHead');
  const mapTitle = element('div', 'cardTitle');
  mapTitle.append(element('h3', '', 'The deck in front of you'));
  const mapHint = element('span', 'hint', 'click a key to pick its sound');
  mapHead.append(mapTitle, mapHint);
  const map = element('div', 'deckMap');
  const sideCol = element('div', 'deckMapSide');
  const mainCol = element('div', 'deckMapMain');
  const keyGrid = element('div', 'deckMapKeys');
  const encoderRow = element('div', 'deckMapEncoders');
  mainCol.append(keyGrid, encoderRow);
  map.append(sideCol, mainCol);
  mapCard.append(mapHead, map);
  root.append(pagesCard, mapCard);

  type TileView = {
    tile: DeckTile;
    node: HTMLElement;
    img: HTMLImageElement | null;
    name: HTMLElement;
    clear: HTMLElement;
  };
  const tileViews: TileView[] = [];
  const tilePaint = new Map<string, { sig: string; data: string }>();

  // ------------------------------------------------------------- page state
  let pageSignature = '';
  /** The chip of the page that is on the deck, so it can be scrolled into view. */
  let onChip: HTMLElement | null = null;

  /** The pages a state file can hold; the deck layer always sends one. */
  function pages(): { name: string; keys: string[] }[] {
    const list = snapshot.pages;
    return list && list.length ? list : EMPTY_SNAPSHOT.pages;
  }

  function pageNow(): number {
    const asked = Number(snapshot.page);
    const index = Number.isFinite(asked) ? asked : 0;
    return Math.min(pages().length - 1, Math.max(0, index));
  }

  function goPage(payload: Parameters<typeof window.api.setDeckPage>[0]): void {
    void window.api.setDeckPage(payload).then(applyState);
  }

  /** Keeps the chip of the page that is on the deck inside the bar. */
  function scrollChip(chip: HTMLElement | null): void {
    chip?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  function renderPages(): void {
    const list = pages();
    const current = pageNow();
    const signature = `${list.map((page) => page.name).join('|')}#${current}`;
    if (signature !== pageSignature) {
      pageSignature = signature;
      pageChips.textContent = '';
      onChip = null;
      list.forEach((page, index) => {
        const chip = element('button', `deckPageChip${index === current ? ' deckPageChipOn' : ''}`, page.name);
        chip.type = 'button';
        chip.title = `${page.name} · show this page`;
        chip.dataset.page = String(index);
        chip.addEventListener('click', () => goPage({ type: 'select', index }));
        pageChips.append(chip);
        if (index === current) onChip = chip;
      });
      // After the bar is laid out, so a page far to the right is scrolled into view.
      const chip = onChip;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scrollChip(chip));
      else scrollChip(chip);
    }
    const name = list[current]?.name ?? '';
    if (document.activeElement !== pageName) pageName.value = name;
    pagesCount.textContent = `Page ${current + 1} of ${list.length}`;
    const few = list.length < 2;
    pagePrev.disabled = few;
    pageNext.disabled = few;
    pageRemove.disabled = few;
    pagesCard.classList.toggle('deckSlotsOff', !snapshot.enabled);
  }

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

  function tileImage(key: string, sound: Sound | null, playing: boolean): string {
    const sig = sound
      ? `${sound.id}|${sound.name}|${sound.emoji}|${sound.color ?? ''}|${playing}`
      : `empty|${playing}`;
    const held = tilePaint.get(key);
    if (held && held.sig === sig) return held.data;
    const data = keyImage(sound, playing, false, 0, active);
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
      // A side key or an encoder with no sound still has a job; the tile says which.
      const short = view.tile.kind === 'side' ? SIDE_SHORT : ENCODER_SHORT;
      view.name.textContent = sound
        ? sound.name
        : view.tile.kind === 'key'
          ? 'Empty'
          : short[view.tile.index] ?? 'Empty';
      view.clear.hidden = !sound;
      if (view.img) {
        const data = tileImage(view.tile.control, sound, playing);
        if (data && view.img.getAttribute('src') !== data) view.img.setAttribute('src', data);
      }
    }
  }

  root.append(statusCard);

  const keyGroup = group('Screen keys', 'one sound each');
  const sideGroup = group('Side keys', 'a sound, or their normal job');
  const encoderGroup = group('Encoders', 'the press can play a sound');

  const twistHint = element('p', 'hint deckKeys', ENCODER_TWIST);
  // The rule for a held control, in Dutch because the owner asked for it in his
  // own words. The tempo comes from deck.json.
  const ruleHint = element('p', 'hint deckRule');
  root.append(ruleHint, twistHint);

  /** Rebuilds the list rows for the model that is connected. */
  function rebuildRows(): void {
    rows.length = 0;
    keyGroup.list.textContent = '';
    sideGroup.list.textContent = '';
    encoderGroup.list.textContent = '';
    const keyCount = active.displays || active.keys;
    for (let slot = 0; slot < keyCount; slot += 1) {
      const row = buildRow('key', slot);
      rows.push(row);
      keyGroup.list.append(row.row);
    }
    for (let side = 0; side < active.side; side += 1) {
      const row = buildRow('side', side);
      rows.push(row);
      sideGroup.list.append(row.row);
    }
    for (let encoder = 0; encoder < active.encoders; encoder += 1) {
      const row = buildRow('encoder', encoder);
      rows.push(row);
      encoderGroup.list.append(row.row);
    }
    keyGroup.section.hidden = keyCount === 0;
    mapCard.hidden = active.displays === 0;
    pagesCard.hidden = active.displays === 0;
    sideGroup.section.hidden = active.side === 0;
    encoderGroup.section.hidden = active.encoders === 0;
    twistHint.hidden = active.encoders === 0;
  }

  /** Rebuilds the drawing for the model that is connected. */
  function rebuildTiles(): void {
    tileViews.length = 0;
    tilePaint.clear();
    sideCol.textContent = '';
    keyGrid.textContent = '';
    encoderRow.textContent = '';
    keyGrid.style.gridTemplateColumns = `repeat(${Math.max(1, active.cols)}, var(--deckKey))`;
    sideCol.hidden = active.side === 0;
    encoderRow.hidden = active.encoders === 0;
    for (const tile of buildDeckLayout(active as DeckLayoutModel)) tileViews.push(buildTile(tile));
  }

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
    statusLine.classList.toggle('bad', snapshot.status === 'error' || snapshot.status === 'unsupported');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    info.textContent = snapshot.enabled
      ? snapshot.message
      : `The deck is off. Switch it on to let Sidetone use the ${
          active.displays || active.keys
        } keys.`;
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
        const data = keyImage(sound, sound ? ctx.isPlaying(sound.id) : false, selected, 0, active);
        if (data && row.preview.getAttribute('src') !== data) row.preview.setAttribute('src', data);
      }
      // A row built after a model change has no list yet, even when it has no sound.
      if (rebuild || !row.pick.options.length || row.pick.value !== (sound ? id : '')) {
        fillOptions(row.pick, sound ? id : '');
      }
    }
    paintTiles();
  }

  function sync(): void {
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < active.displays; slot += 1) {
      const sound = soundFor(snapshot.slots[slot] ?? '');
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const data = keyImage(sound, playing, slot === snapshot.selected, active.image.rotation, active);
      if (!data) continue;
      // The page shows the same picture, playing bar included, but upright.
      const preview = rows.find((row) => row.kind === 'key' && row.index === slot)?.preview;
      const upright = keyImage(sound, playing, slot === snapshot.selected, 0, active);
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
    const nextModel = next.model ?? DEFAULT_MODEL;
    const modelChanged = nextModel.id !== active.id;
    snapshot = {
      ...next,
      slots: Array.from({ length: SLOT_CAP }, (_, index) => next.slots[index] ?? ''),
      side: Array.from({ length: 3 }, (_, index) => next.side?.[index] ?? ''),
      encoders: Array.from({ length: 3 }, (_, index) => next.encoders?.[index] ?? ''),
    };
    active = nextModel;
    if (modelChanged) {
      shown.clear();
      rebuildRows();
      rebuildTiles();
    }
    if (!wasConnected && snapshot.status === 'connected') shown.clear();
    if (!snapshot.enabled) holds.clear();
    renderStatus();
    renderPages();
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

  pagePrev.addEventListener('click', () => goPage({ type: 'turn', delta: -1 }));
  pageNext.addEventListener('click', () => goPage({ type: 'turn', delta: 1 }));
  pageAdd.addEventListener('click', () => goPage({ type: 'add' }));
  pageRemove.addEventListener('click', () => goPage({ type: 'remove', index: pageNow() }));
  pageName.addEventListener('change', () => {
    const name = pageName.value.trim();
    if (name && name !== pages()[pageNow()]?.name) goPage({ type: 'rename', index: pageNow(), name });
  });
  pageChips.addEventListener(
    'wheel',
    (event) => {
      if (pages().length < 2) return;
      event.preventDefault();
      const delta = event.deltaY > 0 || event.deltaX > 0 ? 1 : -1;
      goPage({ type: 'turn', delta });
    },
    { passive: false },
  );

  importBtn.addEventListener('click', () => {
    importBtn.disabled = true;
    void window.api
      .importStreamDockBoard()
      .then((result) => {
        ctx.toast(result.message, !result.ok);
        if (result.missing.length) {
          const names = result.missing.slice(0, 6).join(', ');
          const more = result.missing.length > 6 ? ` and ${result.missing.length - 6} more` : '';
          ctx.toast(`No file on this PC for: ${names}${more}. Those keys stay empty.`, true);
        }
        return window.api.getDeck();
      })
      .then(applyState)
      .catch((error: Error) => ctx.toast(`The board could not be read: ${error.message}`, true))
      .finally(() => {
        importBtn.disabled = false;
      });
  });

  toggle.addEventListener('change', () => {
    void window.api.setDeckEnabled(toggle.checked).then(applyState);
  });
  tryAgain.addEventListener('click', () => {
    void window.api.setDeckEnabled(true).then(applyState);
  });
  reportBtn.addEventListener('click', () => {
    reportBtn.disabled = true;
    void window.api
      .copyDeckReport()
      .then((text) => {
        ctx.toast(
          text
            ? 'Deck report copied. Paste it into your message.'
            : 'The deck report is empty. Switch the deck on and try again.',
          !text,
        );
      })
      .catch((error: Error) => ctx.toast(`Could not copy the deck report: ${error.message}`, true))
      .finally(() => {
        reportBtn.disabled = false;
      });
  });
  window.api.onDeckState((next) => applyState(next));
  window.api.onDeckAction((action) => handleAction(action));

  rebuildRows();
  rebuildTiles();
  void window.api.getDeck().then(applyState);

  renderStatus();
  renderPages();
  renderRows();

  return {
    render(): void {
      renderStatus();
      renderPages();
      renderRows();
      sync();
    },
    sync,
    applyState,
  };
}
