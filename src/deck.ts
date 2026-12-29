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
 * three plain side keys in a row under them and three dials, an Elgato MK.2
 * fifteen screen keys. A control with no sound keeps its normal job.
 *
 * The page is a dark stage of backlit tiles. Every key of the drawing is a
 * target: a click or a right click opens the palette of that key, where the user
 * picks what it does (a sound, a folder, one of the three navigation jobs, or
 * nothing). A pick is saved at once, so the picture and the deck change
 * together, and Ctrl+Z keeps ten steps back.
 */
import { DeckHolds } from './deck-hold.js';
import {
  buildDeckLayout,
  hasStrip,
  NAV_ICONS,
  NAV_LABELS,
  SIDE_ICONS,
  type DeckLayoutModel,
  type DeckTile,
} from './deck-layout.js';
import {
  deckMenu,
  filterMenu,
  folderIdOf,
  menuItems,
  menuPlacement,
  navJobOf,
  stepMenu,
  type DeckMenuGroup,
  type DeckMenuItem,
} from './deck-menu.js';
import type {
  DeckAction,
  DeckFolderCard,
  DeckModelCard,
  DeckNavJob,
  DeckSnapshot,
  Sound,
} from './types.js';

const KEY_SIZE = 64;
/** Screen keys a state file can hold; the largest model has 36. */
const SLOT_CAP = 36;
const VOLUME_STEP = 0.02;
const VOLUME_MAX = 1.5;
const OFF = '#0d0f14';
/** How long the page turn takes, and how long the tile keeps its class. */
const TURN_MS = 190;

type ControlKind = 'key' | 'side' | 'encoder';

const SIDE_JOBS = [
  'turns to the page before',
  'goes back: out of a folder, to the first page, or stops every sound',
  'turns to the page after',
];
const ENCODER_JOBS = ['mutes the sounds volume', 'plays the pointed slot', 'mutes the master volume'];
/** The same job on a tile, where there is room for a few words. */
const SIDE_SHORT = ['‹ page', 'back', 'page ›'];
const ENCODER_SHORT = ['Mute sounds', 'Play slot', 'Mute master'];
/** The jobs of the navigation bar, in the order the bar shows them. */
const NAV_JOBS: DeckNavJob[] = ['prev', 'back', 'next'];
/** The colour of a navigation key, on the deck and on the page. */
const NAV_ACCENT = '#7c5cff';
/** The colour of a folder key, on the deck and on the page. */
const FOLDER_ACCENT = '#fbbf24';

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
  /** Loads one stored cover for a deck key; tests can supply a plain stand-in. */
  coverArt?(file: string): Promise<CanvasImageSource | null>;
};

export type DeckPanel = {
  /** Redraws the page from the current library and deck state. */
  render(): void;
  /** Sends new key pictures to the deck; unchanged keys are not sent again. */
  sync(): void;
  applyState(state: DeckSnapshot): void;
  /** A volume slider changed outside the deck; forget the deck's mute memory. */
  externalVolume(target?: 'sounds' | 'master'): void;
  /** Drops loaded covers and in-flight reads after a restore or import. */
  invalidateCovers(): void;
  /** Stops timers and listeners when the page goes away. */
  destroy(): void;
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

function artSize(art: CanvasImageSource): { width: number; height: number } {
  const source = art as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number | SVGAnimatedLength;
    height?: number | SVGAnimatedLength;
  };
  const width =
    source.naturalWidth || source.videoWidth || (typeof source.width === 'number' ? source.width : 0);
  const height =
    source.naturalHeight || source.videoHeight || (typeof source.height === 'number' ? source.height : 0);
  return { width, height };
}

/** Draw an album cover across the key, cropped to a centred square. */
function drawCover(ctx: CanvasRenderingContext2D, art: CanvasImageSource): boolean {
  const { width, height } = artSize(art);
  let sx = 0;
  let sy = 0;
  let sw = width;
  let sh = height;
  if (width > 0 && height > 0 && width !== height) {
    const side = Math.min(width, height);
    sx = (width - side) / 2;
    sy = (height - side) / 2;
    sw = side;
    sh = side;
  }
  try {
    if (sw > 0 && sh > 0) ctx.drawImage(art, sx, sy, sw, sh, 0, 0, KEY_SIZE, KEY_SIZE);
    else ctx.drawImage(art, 0, 0, KEY_SIZE, KEY_SIZE);
    return true;
  } catch {
    return false;
  }
}

/**
 * One key picture as a JPEG data URL.
 * `sound` is null for a free slot. `rotation` is the turn the panel needs; the
 * picture on the page is drawn upright. `size` is the model's key size. When
 * the sound has cover art, the cover fills the key and the name sits on a dark
 * strip; without art the emoji and colour stay as they were.
 */
export function drawKey(
  sound: Sound | null,
  playing: boolean,
  selected: boolean,
  rotation: 0 | 90 | 180 | 270 = 90,
  size = KEY_SIZE,
  art: CanvasImageSource | null = null,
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

  const drewCover = art ? drawCover(ctx, art) : false;
  if (drewCover) {
    const shade = ctx.createLinearGradient(0, 24, 0, KEY_SIZE);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.8)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  } else {
    const gradient = ctx.createLinearGradient(0, 0, 0, KEY_SIZE);
    gradient.addColorStop(0, sound.color || '#7c5cff');
    gradient.addColorStop(1, OFF);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (!drewCover) {
    ctx.font = '26px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.fillText(sound.emoji || '🔊', KEY_SIZE / 2, 24);
  }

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

/** The turn and the clear background every key picture starts with. */
function beginPlate(size: number, rotation: 0 | 90 | 180 | 270): CanvasRenderingContext2D | null {
  const ctx = canvasContext(size);
  if (!ctx) return null;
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
  return ctx;
}

/**
 * A key that is not a sound: a folder, or one key of the navigation bar. The
 * picture shows the same word on the deck as on this page.
 */
export function drawPlate(
  icon: string,
  label: string,
  accent: string,
  rotation: 0 | 90 | 180 | 270 = 90,
  size = KEY_SIZE,
): string {
  const ctx = beginPlate(size, rotation);
  if (!ctx) return '';
  ctx.fillStyle = OFF;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  ctx.globalAlpha = 0.34;
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, KEY_SIZE, KEY_SIZE);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '24px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
  ctx.fillText(icon, KEY_SIZE / 2, 23);
  ctx.fillStyle = '#ffffff';
  wrapName(label || 'Folder', ctx, KEY_SIZE - 8).forEach((line, index) => {
    ctx.font = '600 9px Segoe UI, sans-serif';
    ctx.fillText(line, KEY_SIZE / 2, 43 + index * 10);
  });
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
  art: CanvasImageSource | null = null,
): string {
  const size = Math.max(1, model.image.width);
  const jpeg = drawKey(sound, playing, selected, rotation, size, art);
  if (model.image.format !== 'bmp') return jpeg;
  const ctx = canvasContext(size);
  return ctx ? bmpDataUrl(ctx, size) : jpeg;
}

/** One folder or navigation key in the format the connected model accepts. */
function plateImage(
  icon: string,
  label: string,
  accent: string,
  rotation: 0 | 90 | 180 | 270,
  model: DeckModelCard,
): string {
  const size = Math.max(1, model.image.width);
  const jpeg = drawPlate(icon, label, accent, rotation, size);
  if (model.image.format !== 'bmp') return jpeg;
  const ctx = canvasContext(size);
  return ctx ? bmpDataUrl(ctx, size) : jpeg;
}

const EMPTY_SNAPSHOT: DeckSnapshot = {
  enabled: false,
  status: 'off',
  message: 'The deck is off.',
  device: null,
  model: null,
  pages: [{ name: 'Page 1', keys: Array.from({ length: SLOT_CAP }, () => '') }],
  page: 0,
  folders: [],
  openFolder: '',
  slots: Array.from({ length: SLOT_CAP }, () => ''),
  soundKeys: 6,
  nav: [
    { job: 'prev', kind: 'side', index: 0 },
    { job: 'back', kind: 'side', index: 1 },
    { job: 'next', kind: 'side', index: 2 },
  ],
  side: ['', '', ''],
  encoders: ['', '', ''],
  selected: 0,
  repeatMs: 150,
  undo: null,
  redo: null,
  last: null,
};

/** How long the undo line stays before it goes away by itself. */
const UNDO_LINE_MS = 8000;

type TileView = {
  tile: DeckTile;
  node: HTMLElement;
  icon: HTMLElement;
  name: HTMLElement;
  clear: HTMLElement;
};

/** A CSS variable on a tile or the grid; a test DOM has no style object. */
function setVar(node: HTMLElement, name: string, value: string): void {
  if (node.style && typeof node.style.setProperty === 'function') node.style.setProperty(name, value);
}

/** Clear a CSS variable on a reused node so an old sound colour cannot linger. */
function clearVar(node: HTMLElement, name: string): void {
  if (node.style && typeof node.style.removeProperty === 'function') node.style.removeProperty(name);
}

/** Deck tile colours stay fixed; an empty pad colour uses the default deck colour. */
function deckSoundColor(sound: { color?: string } | null): string {
  const color = typeof sound?.color === 'string' ? sound.color.trim() : '';
  return /^#[0-9a-f]{6}$/i.test(color) ? color : '#7c5cff';
}

/** A box on the page; a test DOM has none. */
function boxOf(node: HTMLElement): { left: number; top: number; width: number; height: number } {
  if (typeof node.getBoundingClientRect !== 'function') return { left: 0, top: 0, width: 0, height: 0 };
  const rect = node.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

export function mountDeck(root: HTMLElement, ctx: DeckContext): DeckPanel {
  root.textContent = '';
  let snapshot: DeckSnapshot = EMPTY_SNAPSHOT;
  let active: DeckModelCard = DEFAULT_MODEL;
  const shown = new Map<number, string>();
  const tileViews: TileView[] = [];
  const transient = {
    menu: null as HTMLElement | null,
    menuFor: null as TileView | null,
    menuGroups: [] as DeckMenuGroup[],
    menuChoices: [] as DeckMenuItem[],
    menuIndex: 0,
    menuBody: null as HTMLElement | null,
    menuSearch: null as HTMLInputElement | null,
    menuButtons: new Map<number, HTMLButtonElement>(),
    undo: null as { kind: ControlKind; index: number; label: string; value: string; page: number } | null,
    undoHide: 0,
    undoSeq: 0,
    pageSignature: '',
    folderSignature: '',
    turnKey: '',
    turnTimer: 0,
    onChip: null as HTMLElement | null,
    syncTimers: new Set<number>(),
    muted: { sounds: false, master: false },
    beforeMute: { sounds: 1, master: 1 },
    seenVolume: { sounds: ctx.volume('sounds'), master: ctx.volume('master') },
    destroyed: false,
  };

  // Cover art per file name, loaded once for the session. A failed read stays
  // null, so the key falls back to its icon instead of retrying on every sync.
  const coverArts = new Map<string, CanvasImageSource | null>();
  const coverPending = new Set<string>();
  let coverGeneration = 0;
  async function loadCoverArt(file: string): Promise<CanvasImageSource | null> {
    if (ctx.coverArt) return ctx.coverArt(file);
    if (typeof Image === 'undefined' || typeof window.api?.readCover !== 'function') return null;
    const data = await window.api.readCover(file).catch(() => '');
    if (!data) return null;
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = data;
    });
  }
  function artFor(file: string | undefined): CanvasImageSource | null {
    if (!file) return null;
    if (coverArts.has(file)) return coverArts.get(file) ?? null;
    if (!coverPending.has(file)) {
      coverPending.add(file);
      const generation = coverGeneration;
      void loadCoverArt(file)
        .then((art) => {
          if (generation !== coverGeneration) return;
          coverArts.set(file, art);
          coverPending.delete(file);
          if (!transient.destroyed) sync();
        })
        .catch(() => {
          if (generation !== coverGeneration) return;
          coverArts.set(file, null);
          coverPending.delete(file);
        });
    }
    return null;
  }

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

  const stage = element('div', 'deckLumen');

  // ---------------------------------------------------------------- page bar
  // The page name is the title of the stage, set large; the pages sit under it
  // as tabs. A wheel over the tabs turns too, as it always did.
  const head = element('div', 'deckStageHead');
  const headTitle = element('div', 'deckStageTitle');
  const pageTitle = element('button', 'deckPageTitle');
  pageTitle.type = 'button';
  pageTitle.title = 'Double-click to rename this page';
  const pageCount = element('span', 'deckPageCount');
  pageTitle.addEventListener('dblclick', () => beginRename());
  headTitle.append(pageTitle, pageCount);

  const pageName = element('input', 'deckPageName');
  pageName.type = 'text';
  pageName.maxLength = 40;
  pageName.placeholder = 'Page name';
  pageName.setAttribute('aria-label', 'Name of this page');
  pageName.hidden = true;

  const pagePrev = element('button', 'deckPageStep', '‹');
  pagePrev.type = 'button';
  pagePrev.title = 'The page before this one';
  const pageNext = element('button', 'deckPageStep', '›');
  pageNext.type = 'button';
  pageNext.title = 'The page after this one';
  const pageAdd = element('button', 'deckAddPage', '+ Add page');
  pageAdd.type = 'button';
  const pageRemove = element('button', 'deckRemovePage', 'Remove page');
  pageRemove.type = 'button';
  pageRemove.title = 'Delete this page and its keys. Ctrl+Z puts it back.';
  head.append(headTitle, pageName, pagePrev, pageNext, pageAdd, pageRemove);

  const tabs = element('div', 'deckPageChips');
  stage.append(head, tabs);

  // ------------------------------------------------------------------ stage
  const stageTop = element('div', 'deckStageTop');
  const pathLine = element('span', 'deckPath');
  const specLine = element('span', 'deckSpec');
  stageTop.append(pathLine, specLine);

  const map = element('div', 'deckMap');
  map.setAttribute('role', 'group');
  map.setAttribute('aria-label', 'The deck in front of you');
  const keyGrid = element('div', 'deckMapKeys');
  const sideRow = element('div', 'deckMapSide');
  const strip = element('div', 'deckStrip');
  const dialRow = element('div', 'deckMapEncoders');
  map.append(keyGrid, sideRow, strip, dialRow);

  const meta = element('div', 'deckStageMeta');
  const live = element('span', 'deckLive');
  const liveDot = element('span', 'deckDot');
  const liveText = element('span');
  live.append(liveDot, liveText);
  const note = element('span', 'deckNote', 'click a key to change what it does');
  // Says so when the connected deck has fewer keys than the page uses.
  const mapFit = element('span', 'deckFit');
  mapFit.hidden = true;
  const undoOne = element('button', 'deckUndoBtn', '↶ Undo');
  undoOne.type = 'button';
  undoOne.hidden = true;
  const power = element('label', 'deckPower');
  const toggle = element('input', 'switch');
  toggle.type = 'checkbox';
  toggle.id = 'chkDeck';
  power.append(toggle, element('span', '', 'Deck on'));
  // The three rare tools sit on the same line as the rest of the stage facts:
  // they are there when a deck is not, and quiet when everything works.
  const tools = element('span', 'deckMetaTools');
  const tryAgain = element('button', 'deckToolBtn', 'Check again');
  tryAgain.type = 'button';
  tryAgain.hidden = true;
  const importBtn = element('button', 'deckToolBtn', 'Bring over board');
  importBtn.type = 'button';
  importBtn.setAttribute('aria-label', 'Bring over the Stream Dock board');
  importBtn.title =
    'Reads the soundboard in the Stream Dock app on this PC: its sounds, their names and the pages their keys were on. The keys on this deck are replaced by those pages.';
  const reportBtn = element('button', 'deckToolBtn', 'Copy report');
  reportBtn.type = 'button';
  reportBtn.setAttribute('aria-label', 'Copy deck report');
  reportBtn.title =
    'Copy the HID devices, the model Sidetone chose, the first reports in hex, the app version and the OS';
  tools.append(tryAgain, importBtn, reportBtn);
  meta.append(live, note, mapFit, undoOne, tools, power);

  // The rules of the deck and the status of the deck, one quiet line each.
  const statusLine = element('span', 'deckState');
  const info = element('span', 'deckHint');
  const reportHint = element(
    'span',
    'deckHint',
    'A deck that is not recognised is named here. Copy the report and send it back when the deck still does not work.',
  );
  const importHint = element(
    'span',
    'deckHint',
    'A board brought over from the Stream Dock app replaces the pages of this deck. The sounds stay in your library.',
  );
  // The rule for a held control, in Dutch because the owner asked for it in his
  // own words. The tempo comes from deck.json.
  const ruleHint = element('span', 'deckHint deckRule');
  const twistHint = element('span', 'deckHint', ENCODER_TWIST);
  ruleHint.title = ruleHint.textContent;
  twistHint.title = ENCODER_TWIST;
  const notes = element('div', 'deckNotes');
  notes.append(statusLine, info, reportHint, importHint, ruleHint, twistHint);

  const board = element('div', 'deckStageBody');
  board.append(stageTop, map, meta, notes);

  // ---------------------------------------------------------------- trays
  const trays = element('div', 'deckTrays');

  const navTray = element('section', 'deckTray');
  const navHead = element('div', 'deckTrayHead');
  const navWhere = element('span', '');
  navHead.append(element('h3', '', 'Navigation'), navWhere);
  const navKeys = element('div', 'deckNavKeys');
  const navButtons = new Map<DeckNavJob, HTMLButtonElement>();
  for (const job of NAV_JOBS) {
    const button = element('button', 'deckNavKey');
    button.type = 'button';
    button.dataset.nav = job;
    button.append(
      element('span', 'deckNavGlyph', NAV_ICONS[job]),
      element('span', '', NAV_LABELS[job]),
    );
    button.title =
      job === 'back'
        ? 'Back: out of a folder, to the first page, or stop every sound'
        : job === 'prev'
          ? 'The page before this one, on the deck too'
          : 'The page after this one, on the deck too';
    button.addEventListener('click', () => pressNav(job));
    button.hidden = true;
    navButtons.set(job, button);
    navKeys.append(button);
  }
  const navNote = element('p', 'deckTrayNote', '');
  navTray.append(navHead, navKeys, navNote);

  const foldersTray = element('section', 'deckTray');
  const foldersHead = element('div', 'deckTrayHead');
  const foldersCount = element('span', '');
  // The tray makes a folder: it lands on the first free key of this page, and
  // its name is changed in place, like any other folder name.
  const folderNew = element('button', 'deckFolderNew', '+ New folder');
  folderNew.type = 'button';
  folderNew.title = 'Make a folder and put it on the first free key of this page';
  const folderClose = element('button', 'deckFolderBack', '⌂ Back to the page');
  folderClose.type = 'button';
  foldersHead.append(element('h3', '', 'Folders'), foldersCount, folderNew, folderClose);
  const foldersList = element('div', 'deckFolders');
  folderNew.addEventListener('click', () => {
    changeFolder({ type: 'add', name: '' });
    ctx.toast('Folder made. Give it a name in the Folders tray.');
  });
  const foldersNote = element(
    'p',
    'deckTrayNote',
    'A folder holds sounds, one level deep. A key that holds a folder opens it, and back closes it.',
  );
  foldersTray.append(foldersHead, foldersList, foldersNote);
  trays.append(navTray, foldersTray);

  stage.append(board, trays);
  root.append(stage);

  // ------------------------------------------------------------- undo line
  // A change a user regrets leaves a short line at the bottom of the window for
  // eight seconds, with Undo. The page makes room for it, so it never covers a
  // key. Ctrl+Z works at any time, and Escape closes the line without undoing.
  const undoBar = element('div', 'deckUndoBar');
  undoBar.setAttribute('role', 'status');
  undoBar.setAttribute('aria-live', 'polite');
  undoBar.hidden = true;
  const undoText = element('span', 'deckUndoText');
  const undoGo = element('button', 'deckUndoGo', 'Undo');
  undoGo.type = 'button';
  const redoGo = element('button', 'deckUndoGo', 'Redo');
  redoGo.type = 'button';
  const undoClose = element('button', 'deckUndoClose', '✕');
  undoClose.type = 'button';
  undoClose.setAttribute('aria-label', 'Close');
  undoBar.append(undoText, undoGo, redoGo, undoClose);
  root.append(undoBar);
  function hideUndo(): void {
    if (transient.undoHide) window.clearTimeout(transient.undoHide);
    transient.undoHide = 0;
    undoBar.hidden = true;
    root.classList.remove('deckUndoOpen');
  }

  function showUndo(text: string, canUndo: boolean, canRedo: boolean): void {
    undoText.textContent = text;
    undoGo.hidden = !canUndo;
    redoGo.hidden = !canRedo;
    undoBar.hidden = false;
    root.classList.add('deckUndoOpen');
    if (transient.undoHide) window.clearTimeout(transient.undoHide);
    transient.undoHide = window.setTimeout(hideUndo, UNDO_LINE_MS);
  }

  /** The line follows the undo list: a change, an undo or a redo. */
  function renderUndo(): void {
    const last = snapshot.last;
    if (!last || last.seq === transient.undoSeq) return;
    transient.undoSeq = last.seq;
    if (last.kind === 'change') showUndo(`${last.label} · Undo`, true, false);
    else if (last.kind === 'undo') showUndo(`Undone: ${last.label}`, false, true);
    else showUndo(`Redone: ${last.label}`, true, false);
  }

  /** Forget the one-step tile undo after the page, folder or model changes. */
  function clearUndoState(): void {
    transient.undo = null;
    undoOne.hidden = true;
    undoOne.title = '';
  }

  // -------------------------------------------------------------- library
  function soundFor(id: string): Sound | null {
    return id ? ctx.sounds().find((sound) => sound.id === id) ?? null : null;
  }

  /** The folder a key holds, or null when it holds a sound or a navigation job. */
  function folderOf(value: string): DeckFolderCard | null {
    const id = folderIdOf(value);
    return id ? snapshot.folders.find((folder) => folder.id === id) ?? null : null;
  }

  function soundIdFor(kind: ControlKind, index: number): string {
    const list = kind === 'key' ? snapshot.slots : kind === 'side' ? snapshot.side : snapshot.encoders;
    return list[index] ?? '';
  }

  /** What one control of the drawing holds: a sound id, a folder or a job. */
  function currentValue(tile: DeckTile): string {
    return soundIdFor(tile.kind, tile.index);
  }

  /** One press of the navigation bar, from this page. */
  function pressNav(job: DeckNavJob): void {
    void window.api.setDeckPage({ type: 'nav', job }).then(applyState);
  }

  function changeFolder(payload: Parameters<typeof window.api.setDeckFolder>[0]): void {
    void window.api.setDeckFolder(payload).then(applyState);
  }

  function goPage(payload: Parameters<typeof window.api.setDeckPage>[0]): void {
    void window.api.setDeckPage(payload).then(applyState);
  }

  // ---------------------------------------------------------------- pages
  /** The tab of the page that is on the deck, so it can be scrolled into view. */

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

  function openFolderNow(): DeckFolderCard | null {
    return snapshot.folders.find((folder) => folder.id === snapshot.openFolder) ?? null;
  }

  /** The page turn: the grid slides in 16 px and fades. A click never waits for it. */
  function turnGrid(): void {
    keyGrid.classList.remove('deckTurn');
    void keyGrid.offsetWidth;
    keyGrid.classList.add('deckTurn');
    if (transient.turnTimer) window.clearTimeout(transient.turnTimer);
    transient.turnTimer = window.setTimeout(() => keyGrid.classList.remove('deckTurn'), TURN_MS + 40);
  }

  /** Keeps the tab of the page that is on the deck inside the bar. */
  function scrollChip(chip: HTMLElement | null): void {
    if (chip && typeof chip.scrollIntoView === 'function') {
      chip.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  /** Renames the page that is on the deck, in place. */
  function beginRename(): void {
    if (snapshot.openFolder) return;
    pageName.value = pages()[pageNow()]?.name ?? '';
    pageName.hidden = false;
    pageTitle.hidden = true;
    pageName.focus();
    pageName.select();
  }

  function endRename(save: boolean): void {
    if (pageName.hidden) return;
    const name = pageName.value.trim();
    pageName.hidden = true;
    pageTitle.hidden = false;
    if (save && name && name !== pages()[pageNow()]?.name) {
      goPage({ type: 'rename', index: pageNow(), name });
    }
  }

  pageName.addEventListener('change', () => endRename(true));
  pageName.addEventListener('blur', () => endRename(true));
  pageName.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') endRename(true);
    if (event.key === 'Escape') endRename(false);
  });

  function renderPages(): void {
    const list = pages();
    const current = pageNow();
    const folder = openFolderNow();
    const signature = `${list.map((page) => page.name).join('|')}#${current}`;
    pageTitle.textContent = folder ? folder.name : list[current]?.name ?? '';
    pageCount.textContent = folder ? 'Folder · open on the deck' : `Page ${current + 1} of ${list.length}`;
    if (signature !== transient.pageSignature) {
      transient.pageSignature = signature;
      tabs.textContent = '';
      transient.onChip = null;
      list.forEach((page, index) => {
        const chip = element('button', `deckPageChip${index === current && !folder ? ' deckPageChipOn' : ''}`, page.name);
        chip.type = 'button';
        chip.title = `${page.name} · show this page`;
        chip.dataset.page = String(index);
        chip.addEventListener('click', () => goPage({ type: 'select', index }));
        tabs.append(chip);
        if (index === current && !folder) transient.onChip = chip;
      });
      // After the bar is laid out, so a page far to the right is scrolled into view.
      const chip = transient.onChip;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => scrollChip(chip));
      else scrollChip(chip);
    }
    const few = list.length < 2;
    pagePrev.disabled = few || Boolean(folder);
    pageNext.disabled = few || Boolean(folder);
    pageRemove.disabled = few;
    if (!pageName.hidden && document.activeElement !== pageName) endRename(true);
  }

  // ------------------------------------------------------------------ menu
  // One palette at a time, under the key it belongs to. A pick is sent to the
  // deck layer at once; the stage keeps the value the key had before it, so one
  // step back is always possible.
  /** The whole menu of this key, before the find field narrows it. */

  /** The job the automatic bar put on this control, or null. */
  function autoJobOf(tile: DeckTile): DeckNavJob | null {
    if (tile.nav) return tile.nav;
    return snapshot.nav.find((key) => key.kind === tile.kind && key.index === tile.index)?.job ?? null;
  }

  /** What a key value means, in the words the user sees on the page. */
  function describe(value: string): string {
    const job = navJobOf(value);
    if (job) return NAV_LABELS[job];
    const folder = folderOf(value);
    if (folder) return `folder ${folder.name}`;
    return soundFor(value)?.name ?? 'nothing';
  }

  /** The line under the key's name in the palette: where the key sits. */
  function menuSub(tile: DeckTile): string {
    const folder = openFolderNow();
    const where = folder ? `Folder ${folder.name}` : pages()[pageNow()]?.name ?? '';
    if (autoJobOf(tile) && !currentValue(tile)) return `${where} · fixed by the navigation bar`;
    const value = currentValue(tile);
    return value ? `${where} · ${describe(value)}` : `${where} · empty`;
  }

  /** The mark is a colour, so the find field keeps the keyboard for typing. */
  function markItem(): void {
    for (const [at, node] of transient.menuButtons) {
      node.tabIndex = at === transient.menuIndex ? 0 : -1;
      node.classList.toggle('deckMenuItemFocus', at === transient.menuIndex);
    }
    const marked = transient.menuButtons.get(transient.menuIndex);
    if (marked && typeof marked.scrollIntoView === 'function') marked.scrollIntoView({ block: 'nearest' });
  }

  /** The lines that match the typed text, in the same groups. */
  function showChoices(query: string): void {
    if (!transient.menuBody) return;
    transient.menuBody.textContent = '';
    transient.menuButtons.clear();
    const groups = filterMenu(transient.menuGroups, query);
    transient.menuChoices = menuItems(groups);
    for (const group of groups) {
      const box = element('div', 'deckMenuGroup');
      if (group.title) box.append(element('span', 'deckMenuGroupTitle', group.title));
      for (const item of group.items) {
        const at = item.disabled ? -1 : transient.menuChoices.indexOf(item);
        const button = menuButton(item, at);
        if (at >= 0) transient.menuButtons.set(at, button);
        box.append(button);
      }
      transient.menuBody.append(box);
    }
    if (!transient.menuChoices.length) {
      transient.menuBody.append(element('p', 'deckHint deckMenuNone', 'No action matches that.'));
    }
    transient.menuIndex = Math.min(Math.max(0, transient.menuIndex), Math.max(0, transient.menuChoices.length - 1));
    markItem();
  }

  function menuButton(item: DeckMenuItem, at: number): HTMLButtonElement {
    const button = element(
      'button',
      `deckMenuItem${item.on ? ' deckMenuItemOn' : ''}${item.danger ? ' deckMenuItemDanger' : ''}`,
    );
    button.type = 'button';
    button.setAttribute('role', 'menuitemradio');
    button.setAttribute('aria-checked', item.on ? 'true' : 'false');
    button.tabIndex = -1;
    if (item.danger) button.append(element('span', 'deckMenuTick'));
    else button.append(element('span', 'deckMenuTick', '✓'));
    button.append(
      element('span', 'deckMenuIcon', item.icon),
      element('span', 'deckMenuLabel', item.label),
    );
    if (item.hint) button.append(element('span', 'deckMenuHint', item.hint));
    if (item.disabled) {
      button.disabled = true;
      return button;
    }
    button.addEventListener('click', () => applyPick(item));
    button.addEventListener('pointerenter', () => {
      transient.menuIndex = at;
      markItem();
    });
    return button;
  }

  function openMenu(view: TileView): void {
    // A second click on the same key puts the palette away, like a click outside.
    if (transient.menuFor === view) {
      closeMenu();
      return;
    }
    closeMenu();
    const tile = view.tile;
    const auto = autoJobOf(tile);
    const groups: DeckMenuGroup[] = deckMenu({
      value: currentValue(tile),
      auto,
      sounds: ctx.sounds().map((sound) => ({ id: sound.id, name: sound.name, emoji: sound.emoji })),
      folders: snapshot.folders.map((folder) => ({ id: folder.id, name: folder.name })),
      // A navigation job goes on a screen key of a page, never inside a folder.
      nav: tile.kind === 'key' && !snapshot.openFolder,
    });
    if (auto) {
      for (const group of groups) {
        for (const item of group.items) if (item.auto && item.hint !== 'from the bar') item.hint = 'from the bar';
      }
    }

    const panel = element('div', 'deckMenu');
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', `What ${tile.label} does`);

    // The header: the key itself, in miniature, and what it does now.
    const panelHead = element('div', 'deckMenuHead');
    const mini = element('span', 'deckMenuMini');
    const value = currentValue(tile);
    const job = tile.nav ?? navJobOf(value);
    const folder = job ? null : folderOf(value);
    const sound = job || folder ? null : soundFor(value);
    const miniText = job ? NAV_ICONS[job] : folder ? '📁' : sound?.emoji || '+';
    mini.textContent = miniText;
    if (job) mini.classList.add('deckMenuMini-nav');
    else if (folder) mini.classList.add('deckMenuMini-folder');
    else if (!sound) mini.classList.add('deckMenuMini-empty');
    if (sound) setVar(mini, '--c', deckSoundColor(sound));
    const panelTitle = element('span', 'deckMenuHeadTitle');
    panelTitle.append(element('strong', '', tile.label), element('span', 'deckMenuHeadSub', menuSub(tile)));
    panelHead.append(mini, panelTitle);
    if (auto && !value) panelHead.append(element('span', 'deckMenuChip', 'Fixed'));

    // The find field is always there on a key that can change: typing is the
    // fastest way through a large library.
    const find = element('div', 'deckMenuFind');
    const search = element('input', 'deckMenuSearch');
    search.type = 'text';
    search.placeholder = 'Find a sound, folder or job';
    search.setAttribute('aria-label', 'Find a sound, folder or job');
    search.addEventListener('input', () => {
      transient.menuIndex = 0;
      showChoices(search.value);
    });
    if (!(auto && !value)) find.append(element('span', 'deckMenuFindIcon', '⌕'), search);

    const body = element('div', 'deckMenuBody');
    const foot = element('div', 'deckMenuFoot');
    if (auto && !value) {
      foot.append(element('span', '', 'Set by the navigation bar · same on every page'));
    } else {
      foot.append(
        element('span', 'deckKbd', '↑'),
        element('span', 'deckKbd', '↓'),
        element('span', '', 'move'),
        element('span', 'deckKbd', 'Enter'),
        element('span', '', 'pick'),
        element('span', 'deckMenuGrow'),
        element('span', 'deckKbd', 'Esc'),
        element('span', '', 'close'),
      );
    }
    panel.append(panelHead, find, body, foot);
    document.body.append(panel);
    transient.menuGroups = groups;
    transient.menuBody = body;
    transient.menuSearch = auto && !value ? null : search;
    transient.menuIndex = Math.max(0, menuItems(groups).findIndex((item) => item.on));
    showChoices('');

    // It opens under the key and flips above when the key sits near the bottom.
    const anchor = boxOf(view.node);
    const box = boxOf(panel);
    const spot = menuPlacement(
      { x: anchor.left, y: anchor.top, width: anchor.width, height: anchor.height },
      { width: box.width, height: box.height },
      { width: window.innerWidth, height: window.innerHeight },
    );
    panel.style.left = `${spot.x}px`;
    panel.style.top = `${spot.y}px`;
    panel.dataset.side = spot.side;

    transient.menu = panel;
    transient.menuFor = view;
    transient.menuIndex = Math.max(0, transient.menuChoices.findIndex((item) => item.on));
    markItem();
    if (transient.menuSearch) search.focus();
    view.node.classList.add('deckTileMenuOpen');
    view.node.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outsideClick, true);
    document.addEventListener('keydown', menuKey, true);
    window.addEventListener('resize', closeMenu);
    window.addEventListener('scroll', menuScroll, true);
  }

  function closeMenu(): void {
    if (!transient.menu) return;
    document.removeEventListener('pointerdown', outsideClick, true);
    document.removeEventListener('keydown', menuKey, true);
    window.removeEventListener('resize', closeMenu);
    window.removeEventListener('scroll', menuScroll, true);
    transient.menu.remove();
    transient.menu = null;
    const view = transient.menuFor;
    transient.menuFor = null;
    transient.menuGroups = [];
    transient.menuChoices = [];
    transient.menuButtons.clear();
    transient.menuBody = null;
    transient.menuSearch = null;
    if (view) {
      view.node.classList.remove('deckTileMenuOpen');
      view.node.setAttribute('aria-expanded', 'false');
    }
  }

  /** A click anywhere but the menu puts it away; a click on a key opens its own. */
  function outsideClick(event: PointerEvent): void {
    const target = event.target as Node | null;
    if (!transient.menu || !target || transient.menu.contains(target)) return;
    closeMenu();
  }

  /** A scroll inside the list keeps it open; a scroll of the page behind closes it. */
  function menuScroll(event: Event): void {
    const target = event.target as Node | null;
    if (transient.menu && target && transient.menu.contains(target)) return;
    closeMenu();
  }

  function menuKey(event: KeyboardEvent): void {
    if (!transient.menu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      // The typed text goes first, the palette second: one Escape never surprises.
      if (transient.menuSearch?.value) {
        transient.menuSearch.value = '';
        transient.menuIndex = 0;
        showChoices('');
        return;
      }
      const view = transient.menuFor;
      closeMenu();
      view?.node.focus();
      return;
    }
    if (!transient.menu.contains(event.target as Node)) return;
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      if (!transient.menuBody) return;
      const page = Math.max(32, Math.round((transient.menuBody.clientHeight || 200) * 0.9));
      const from = transient.menuBody.scrollTop || 0;
      const next = Math.max(0, from + (event.key === 'PageDown' ? page : -page));
      if (next === from) return;
      event.preventDefault();
      transient.menuBody.scrollTop = next;
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const choice = transient.menuChoices[transient.menuIndex];
      if (choice) applyPick(choice);
      return;
    }
    // Tab walks the same list as the arrow keys, so the find field keeps focus.
    const asked = event.key === 'Tab' ? (event.shiftKey ? 'ArrowUp' : 'ArrowDown') : event.key;
    const next = stepMenu(transient.menuIndex, transient.menuChoices.length, asked);
    if (next === transient.menuIndex) return;
    event.preventDefault();
    transient.menuIndex = next;
    markItem();
  }

  /** One pick: saved at once, and one step back stays on the stage. */
  function applyPick(item: DeckMenuItem): void {
    const view = transient.menuFor;
    if (!view || item.disabled) return;
    const tile = view.tile;
    const before = currentValue(tile);
    closeMenu();
    if (item.value === before) return;
    transient.undo = { kind: tile.kind, index: tile.index, label: tile.label, value: before, page: pageNow() };
    note.textContent = `${tile.label}: ${describe(item.value)}`;
    undoOne.hidden = false;
    undoOne.title = `Put ${tile.label} back to ${describe(before)}`;
    void window.api.setDeckControl(tile.kind, tile.index, item.value).then(applyState);
  }

  function clearControl(tile: DeckTile): void {
    const before = currentValue(tile);
    if (!before) return;
    transient.undo = { kind: tile.kind, index: tile.index, label: tile.label, value: before, page: pageNow() };
    undoOne.hidden = false;
    undoOne.title = `Put ${tile.label} back to ${describe(before)}`;
    void window.api.setDeckControl(tile.kind, tile.index, '').then(applyState);
  }

  // -------------------------------------------------------------- the board
  function buildTile(tile: DeckTile): TileView {
    const node = element('div', `deckTile deckTile-${tile.kind}`);
    node.dataset.control = tile.control;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-haspopup', 'menu');
    node.setAttribute('aria-expanded', 'false');
    node.tabIndex = 0;
    node.title = `${tile.label}: click to change what it does`;

    if (tile.kind === 'encoder') {
      node.append(element('span', 'deckTileDial'));
    }
    const icon = element('span', tile.kind === 'key' ? 'deckTileEmoji' : 'deckTileIcon');
    const name = element('span', 'deckTileName');
    node.append(icon, name);

    const clear = element('span', 'deckTileClear', '✕');
    clear.setAttribute('role', 'button');
    clear.setAttribute('aria-label', `Clear ${tile.label}`);
    clear.title = 'Remove this assignment';
    node.append(clear);
    clear.addEventListener('click', (event) => {
      event.stopPropagation();
      clearControl(tile);
    });

    const view: TileView = { tile, node, icon, name, clear };
    node.addEventListener('click', (event) => {
      if (event.target === clear) return;
      openMenu(view);
    });
    node.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      openMenu(view);
    });
    node.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openMenu(view);
    });

    const target = tile.kind === 'side' ? sideRow : tile.kind === 'encoder' ? dialRow : keyGrid;
    target.append(node);
    return view;
  }

  /** Rebuilds the drawing for the model that is connected. */
  function rebuildTiles(): void {
    holds.clear();
    tileViews.length = 0;
    keyGrid.textContent = '';
    sideRow.textContent = '';
    dialRow.textContent = '';
    setVar(keyGrid, '--cols', String(Math.max(1, active.cols)));
    sideRow.hidden = active.side === 0;
    dialRow.hidden = active.encoders === 0;
    strip.hidden = !hasStrip(active as DeckLayoutModel);
    if (!strip.hidden) {
      strip.textContent = '';
      strip.title = 'Touch strip: not used by Sidetone yet';
      setVar(strip, '--stripCols', String(Math.max(1, active.encoders)));
      for (let index = 0; index < active.encoders; index += 1) {
        strip.append(element('span', 'deckStripSeg', index === 0 ? '' : '—'));
      }
    }
    for (const tile of buildDeckLayout(active as DeckLayoutModel, snapshot.nav)) {
      tileViews.push(buildTile(tile));
    }
    map.dataset.cols = String(Math.max(1, active.cols));
    twistHint.hidden = active.encoders === 0;
  }

  /** Paints every tile from what its control holds now. */
  function paintTiles(): void {
    const folder = openFolderNow();
    for (const view of tileViews) {
      const tile = view.tile;
      const raw = currentValue(tile);
      const job = tile.nav ?? (tile.kind === 'key' ? navJobOf(raw) : null);
      const held = job ? null : folderOf(raw);
      const sound = job || held ? null : soundFor(raw);
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      const pointed = tile.kind === 'key' && tile.index === snapshot.selected && !folder;

      if (sound) setVar(view.node, '--c', deckSoundColor(sound));
      else clearVar(view.node, '--c');
      view.node.classList.toggle('deckTileSound', Boolean(sound));
      view.node.classList.toggle('deckTilePlaying', playing);
      view.node.classList.toggle('deckTileEmpty', !sound && !held && !job);
      view.node.classList.toggle('deckTileFolder', Boolean(held));
      view.node.classList.toggle('deckTileFolderOpen', Boolean(held && folder && held.id === folder.id));
      view.node.classList.toggle('deckTileNav', Boolean(job));
      view.node.classList.toggle('deckTileNavBusy', job === 'back' && Boolean(folder));
      view.node.classList.toggle('deckTilePointed', Boolean(pointed));

      if (tile.kind === 'key') {
        view.icon.textContent = job ? NAV_ICONS[job] : held ? '📁' : sound ? sound.emoji || '🔊' : '+';
      } else if (tile.kind === 'side') {
        view.icon.textContent = job ? NAV_ICONS[job] : sound ? sound.emoji || '🔊' : SIDE_ICONS[tile.index] ?? '•';
      }
      view.name.textContent = job
        ? NAV_LABELS[job]
        : held
          ? held.name
          : sound
            ? sound.name
            : tile.kind === 'key'
              ? 'Empty'
              : tile.kind === 'side'
                ? SIDE_SHORT[tile.index] ?? 'Empty'
                : ENCODER_SHORT[tile.index] ?? 'Press';
      // The bar and a fixed side key never take a clear button.
      view.clear.hidden = !raw || Boolean(tile.nav);
      if (tile.kind === 'side') {
        view.node.title = job
          ? `${tile.label}: ${NAV_LABELS[job]}${held ? '' : ` (${SIDE_JOBS[tile.index] ?? ''})`}`
          : `${tile.label}: click to change what it does`;
      }
      if (tile.kind === 'encoder') {
        view.node.title = `${tile.label}: ${ENCODER_JOBS[tile.index] ?? ''}`;
      }
    }
    const firstSeg = strip.firstChild as HTMLElement | null;
    if (firstSeg && !strip.hidden) firstSeg.textContent = folder ? folder.name : pages()[pageNow()]?.name ?? '';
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
    ruleHint.title = ruleHint.textContent;
    statusLine.textContent = snapshot.status === 'connected' ? '' : SHORT[snapshot.status] ?? '';
    statusLine.classList.toggle('bad', snapshot.status === 'error' || snapshot.status === 'unsupported');
    statusLine.classList.toggle('ok', snapshot.status === 'connected');
    info.textContent = snapshot.enabled
      ? snapshot.status === 'connected'
        ? ''
        : snapshot.message
      : `The deck is off. Switch it on to let Sidetone use the ${
          active.displays || active.keys
        } keys.`;
    info.title = info.textContent;
    tryAgain.hidden = !snapshot.enabled || snapshot.status === 'connected';
    // The long hints are for a deck that does not work; the titles of the two
    // buttons say the same in a tooltip at any time.
    const trouble = snapshot.status === 'unsupported' || snapshot.status === 'error';
    reportHint.hidden = !trouble;
    importHint.hidden = !trouble;
    liveText.textContent = snapshot.enabled
      ? snapshot.status === 'connected'
        ? `${active.name} connected`
        : snapshot.status === 'busy'
          ? `${active.name}: open in the Stream Dock app`
          : snapshot.message
      : 'Deck off';
    liveDot.classList.toggle('ok', snapshot.enabled && snapshot.status === 'connected');
    map.classList.toggle('deckMapOff', !snapshot.enabled);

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

  /** The navigation jobs the user put on the page that is on the deck. */
  function manualNav(): { job: DeckNavJob; index: number }[] {
    const found: { job: DeckNavJob; index: number }[] = [];
    (pages()[pageNow()]?.keys ?? []).forEach((value, index) => {
      const job = navJobOf(value);
      if (job) found.push({ job, index });
    });
    return found;
  }

  /** The tray under the stage: the same three presses as on the deck. */
  function renderNav(): void {
    const bar = snapshot.nav;
    const placed = snapshot.openFolder ? [] : manualNav();
    for (const [job, button] of navButtons) {
      button.hidden = !bar.some((key) => key.job === job) && !placed.some((entry) => entry.job === job);
      button.classList.toggle('deckNavBusy', job === 'back' && Boolean(snapshot.openFolder));
    }
    const whereBar = bar.length
      ? bar.every((key) => key.kind === 'side')
        ? `on side keys ${bar.map((key) => key.index + 1).join(', ')}`
        : `on key${bar.length === 1 ? '' : 's'} ${bar.map((key) => key.index + 1).join(', ')}`
      : '';
    const whereHand = placed.length
      ? `${placed.length} placed by hand on key${placed.length === 1 ? '' : 's'} ${placed
          .map((entry) => entry.index + 1)
          .join(', ')}`
      : '';
    navWhere.textContent = [whereBar, whereHand].filter(Boolean).join(' · ') || 'no keys to spare';
    const noBack = !bar.some((key) => key.job === 'back');
    navNote.textContent = noBack
      ? 'This deck has no Back key. Page back and Page on still turn the page; put Back on any key from its palette.'
      : 'Fixed on the deck, same on every page. Back closes a folder, goes to page 1, then stops all sounds.';
    navTray.classList.toggle('deckTrayOff', !snapshot.enabled);
  }

  /** Where the deck is: the page, and the folder when one is open. */
  function renderPath(): void {
    const page = pages()[pageNow()]?.name ?? '';
    const folder = openFolderNow();
    pathLine.textContent = folder
      ? `${page} / ${folder.name} · the keys below are this folder`
      : `${page} · on the deck now`;
    pathLine.title = folder
      ? `The deck shows folder ${folder.name} of page ${page}. Back leaves the folder.`
      : `The deck shows page ${page}.`;
    specLine.textContent = `${active.cols} × ${active.rows} keys${
      active.side ? ` · ${active.side} side keys` : ''
    }${active.encoders ? ` · ${active.encoders} dials` : ''}`;
    // A real change of page or folder is the only thing that turns the grid.
    const next = `${pageNow()}|${snapshot.openFolder}`;
    if (transient.turnKey && next !== transient.turnKey) turnGrid();
    transient.turnKey = next;
  }

  /** Says so when the page uses keys that this deck cannot show. */
  function renderFit(): void {
    const shown = Math.max(0, Math.trunc(active.displays));
    const folder = openFolderNow();
    const keys = folder ? folder.sounds : pages()[pageNow()]?.keys ?? [];
    let lost = 0;
    for (let index = shown; index < keys.length; index += 1) if (keys[index]) lost += 1;
    if (!shown || !lost) {
      mapFit.hidden = true;
      return;
    }
    const total = keys.filter(Boolean).length;
    const what = folder ? 'folder' : 'page';
    mapFit.hidden = false;
    mapFit.textContent =
      `This deck has ${shown} keys. This ${what} uses ${total}, so ${lost} key${
        lost === 1 ? '' : 's'
      } cannot be reached from this deck.`;
  }

  /** Every folder, with its name, its sounds and the key that opens it. */
  function renderFolders(): void {
    const open = openFolderNow();
    const list = snapshot.folders;
    const signature = `${list
      .map((folder) => `${folder.id}:${folder.name}:${folder.sounds.filter(Boolean).length}`)
      .join('|')}#${snapshot.openFolder}`;
    foldersCount.textContent = list.length
      ? `${list.length} folder${list.length === 1 ? '' : 's'} · one level deep`
      : 'no folders yet';
    folderClose.hidden = !open;
    foldersTray.classList.toggle('deckTrayOff', !snapshot.enabled);
    if (signature === transient.folderSignature) return;
    transient.folderSignature = signature;
    foldersList.textContent = '';
    for (const folder of list) {
      const isOpen = folder.id === snapshot.openFolder;
      const card = element('div', `deckFolder${isOpen ? ' deckFolderOpen' : ''}`);
      card.dataset.folder = folder.id;

      const icon = element('span', 'deckFolderIcon', '📁');
      const copy = element('span', 'deckFolderCopy');
      const name = element('input', 'deckFolderName');
      name.type = 'text';
      name.value = folder.name;
      name.maxLength = 24;
      name.setAttribute('aria-label', `Name of ${folder.name}`);
      name.addEventListener('change', () => {
        const next = name.value.trim();
        if (next && next !== folder.name) changeFolder({ type: 'rename', id: folder.id, name: next });
      });
      const count = folder.sounds.filter(Boolean).length;
      copy.append(
        name,
        element('span', 'deckFolderCount', `${count} sound${count === 1 ? '' : 's'}`),
      );

      const openBtn = element('button', 'deckFolderBtn', isOpen ? 'Back' : 'Open');
      openBtn.type = 'button';
      openBtn.dataset.folderOpen = folder.id;
      openBtn.title = isOpen ? `Close ${folder.name} on the deck` : `Open ${folder.name} on the deck`;
      openBtn.addEventListener('click', () => {
        if (isOpen) changeFolder({ type: 'close' });
        else changeFolder({ type: 'open', id: folder.id });
      });
      const del = element('button', 'deckFolderDelete', '✕');
      del.type = 'button';
      del.title = `Delete ${folder.name}; its sounds stay in the library`;
      del.setAttribute('aria-label', `Delete ${folder.name}`);
      del.addEventListener('click', () => {
        changeFolder({ type: 'remove', id: folder.id });
        ctx.toast(`Folder ${folder.name} deleted. Its sounds stay in the library.`);
      });
      card.append(icon, copy, openBtn, del);
      foldersList.append(card);
    }
    if (!list.length) {
      foldersList.append(
        element('p', 'deckTrayNote', 'No folders yet. Make one, and it takes the first free key of this page.'),
      );
    }
  }

  function sync(): void {
    if (transient.destroyed) return;
    // No deck, no pictures to draw: the board on this page is plain DOM, so a
    // page turn or a pick costs nothing while the deck is off or away.
    if (snapshot.status !== 'connected') {
      paintTiles();
      return;
    }
    const images: { slot: number; data: string }[] = [];
    for (let slot = 0; slot < active.displays; slot += 1) {
      const raw = snapshot.slots[slot] ?? '';
      const barJob = snapshot.nav.find((key) => key.kind === 'key' && key.index === slot)?.job ?? null;
      // A job the user placed by hand draws the same plate as a bar key.
      const job: DeckNavJob | null = barJob ?? (navJobOf(raw) || null);
      const folder = job ? null : folderOf(raw);
      const sound = job || folder ? null : soundFor(raw);
      const playing = sound ? ctx.isPlaying(sound.id) : false;
      // A navigation key and a folder key have their own picture, the same on
      // the deck as on this page.
      const picture = (rotation: 0 | 90 | 180 | 270): string =>
        job
          ? plateImage(NAV_ICONS[job], NAV_LABELS[job], NAV_ACCENT, rotation, active)
          : folder
            ? plateImage('📁', folder.name, FOLDER_ACCENT, rotation, active)
            : keyImage(sound, playing, slot === snapshot.selected, rotation, active, artFor(sound?.cover));
      const data = picture(active.image.rotation);
      if (!data) continue;
      if (shown.get(slot) === data) continue;
      shown.set(slot, data);
      images.push({ slot, data });
    }
    if (images.length && snapshot.status === 'connected') void window.api.setDeckImages(images);
    paintTiles();
  }

  function clearSyncTimers(): void {
    for (const timer of transient.syncTimers) window.clearTimeout(timer);
    transient.syncTimers.clear();
  }

  /** Redraw after a deck press, tracking the timeout so destroy can cancel it. */
  function scheduleSync(delay = 150): void {
    const timer = window.setTimeout(() => {
      transient.syncTimers.delete(timer);
      if (!transient.destroyed) sync();
    }, delay);
    transient.syncTimers.add(timer);
  }

  /** Close the palette and cancel short-lived UI timers. */
  function closeTransientUi(): void {
    closeMenu();
    clearSyncTimers();
    if (transient.turnTimer) {
      window.clearTimeout(transient.turnTimer);
      transient.turnTimer = 0;
    }
    keyGrid.classList.remove('deckTurn');
  }

  /** Drop per-deck session state after a rebuild, reconnect, power-off or teardown. */
  function resetDeckSession(): void {
    closeTransientUi();
    clearUndoState();
    hideUndo();
    transient.turnKey = '';
    holds.clear();
    resetMuteState();
  }

  function applyState(next: DeckSnapshot): void {
    if (transient.destroyed) return;
    syncExternalVolume();
    const wasConnected = snapshot.status === 'connected';
    const wasEnabled = snapshot.enabled;
    const previousPage = pageNow();
    const previousFolder = snapshot.openFolder ?? '';
    const nextModel = next.model ?? DEFAULT_MODEL;
    const modelChanged = nextModel.id !== active.id;
    const nextSoundKeys = Math.max(0, Math.trunc(Number(next.soundKeys ?? nextModel.displays)));
    const barChanged = nextSoundKeys !== soundKeysShown;
    soundKeysShown = nextSoundKeys;
    // Where the bar sits can move without the key count changing, when a job is
    // placed by hand or a hand-placed key is emptied, so the bar is watched too.
    const navSig = (next.nav ?? []).map((key) => `${key.kind}${key.index}${key.job}`).join(',');
    snapshot = {
      ...next,
      folders: next.folders ?? [],
      openFolder: next.openFolder ?? '',
      nav: next.nav ?? [],
      soundKeys: nextSoundKeys,
      slots: Array.from({ length: SLOT_CAP }, (_, index) => next.slots[index] ?? ''),
      side: Array.from({ length: 3 }, (_, index) => next.side?.[index] ?? ''),
      encoders: Array.from({ length: 3 }, (_, index) => next.encoders?.[index] ?? ''),
    };
    active = nextModel;
    const pageChanged = pageNow() !== previousPage;
    const folderChanged = (snapshot.openFolder ?? '') !== previousFolder;
    const connectedNow = snapshot.status === 'connected';
    const rebuilt = modelChanged || barChanged || navSig !== navShown;
    if (rebuilt) {
      shown.clear();
      rebuildTiles();
    }
    navShown = navSig;
    if (!wasConnected && connectedNow) {
      shown.clear();
      resetDeckSession();
    }
    if (wasEnabled && !snapshot.enabled) resetDeckSession();
    if (rebuilt || pageChanged || folderChanged) closeTransientUi();
    if (modelChanged || pageChanged || folderChanged) clearUndoState();
    if (!connectedNow) holds.clear();
    renderStatus();
    renderPages();
    renderNav();
    renderPath();
    renderFit();
    renderFolders();
    paintTiles();
    renderUndo();
    sync();
  }

  /** Screen keys that carry a sound; the other keys are the bar. */
  let soundKeysShown = EMPTY_SNAPSHOT.soundKeys;
  /** Where the bar sat after the last snapshot, so a hand-placed key redraws it. */
  let navShown = '';

  function resetMuteState(): void {
    for (const target of ['sounds', 'master'] as const) {
      if (transient.muted[target]) {
        // Give the audio back instead of leaving it silent with a forgotten level.
        setVolume(target, transient.beforeMute[target] || 1);
      } else {
        const current = ctx.volume(target);
        transient.beforeMute[target] = current > 0 ? current : 1;
        transient.seenVolume[target] = current;
      }
    }
  }

  /** A change made outside the deck clears its mute memory for that volume. */
  function noteExternalVolume(target?: 'sounds' | 'master'): void {
    const targets: readonly ('sounds' | 'master')[] = target ? [target] : ['sounds', 'master'];
    for (const name of targets) {
      const actual = ctx.volume(name);
      transient.seenVolume[name] = actual;
      transient.muted[name] = false;
      transient.beforeMute[name] = actual > 0 ? actual : 1;
    }
  }

  /** A change made outside the deck clears its mute memory for that volume. */
  function syncExternalVolume(): void {
    for (const target of ['sounds', 'master'] as const) {
      const actual = ctx.volume(target);
      if (Math.abs(actual - transient.seenVolume[target]) > 0.0001) noteExternalVolume(target);
    }
  }

  function setVolume(target: 'sounds' | 'master', value: number): void {
    const next = Math.min(VOLUME_MAX, Math.max(0, Math.round(value * 100) / 100));
    ctx.setVolume(target, next);
    transient.seenVolume[target] = next;
    if (next > 0) transient.muted[target] = false;
  }

  function handleAction(action: DeckAction): void {
    if (transient.destroyed) return;
    syncExternalVolume();
    switch (action.type) {
      case 'press': {
        const sound = soundFor(action.soundId);
        if (!sound) {
          ctx.toast('That deck control points at a sound that is gone. Pick another one on the Deck page.', true);
          return;
        }
        holds.press(action.control, sound.id);
        scheduleSync();
        return;
      }
      case 'release':
        holds.release(action.control);
        return;
      case 'stopAll':
        ctx.stopAll();
        scheduleSync();
        return;
      case 'select':
        snapshot = { ...snapshot, selected: action.slot };
        paintTiles();
        sync();
        return;
      case 'nav':
        pressNav(action.job);
        return;
      case 'folder':
        changeFolder({ type: 'open', id: action.folder });
        return;
      case 'volume':
        setVolume(action.target, ctx.volume(action.target) + action.delta * VOLUME_STEP);
        return;
      case 'mute': {
        const target = action.target;
        if (transient.muted[target]) {
          transient.muted[target] = false;
          setVolume(target, transient.beforeMute[target] || 1);
        } else {
          transient.beforeMute[target] = ctx.volume(target) || 1;
          transient.muted[target] = true;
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
  folderClose.addEventListener('click', () => changeFolder({ type: 'close' }));
  tabs.addEventListener(
    'wheel',
    (event) => {
      if (pages().length < 2) return;
      event.preventDefault();
      const delta = event.deltaY > 0 || event.deltaX > 0 ? 1 : -1;
      goPage({ type: 'turn', delta });
    },
    { passive: false },
  );

  undoOne.addEventListener('click', () => {
    const last = transient.undo;
    if (!last) return;
    clearUndoState();
    note.textContent = 'click a key to change what it does';
    void window.api.setDeckControl(last.kind, last.index, last.value).then(applyState);
    ctx.toast(`${last.label} is back to ${describe(last.value)}.`);
  });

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
          text ? 'Deck report copied. Paste it into your message.' : 'The deck report is empty. Switch the deck on and try again.',
          !text,
        );
      })
      .catch((error: Error) => ctx.toast(`Could not copy the deck report: ${error.message}`, true))
      .finally(() => {
        reportBtn.disabled = false;
      });
  });

  undoGo.addEventListener('click', () => {
    void window.api.undoDeck().then(applyState);
  });
  redoGo.addEventListener('click', () => {
    void window.api.redoDeck().then(applyState);
  });
  undoClose.addEventListener('click', hideUndo);

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (transient.destroyed) return;
    if (event.key === 'Escape' && !undoBar.hidden) {
      // Escape closes the line and leaves the board alone.
      hideUndo();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() !== 'z') return;
    const view = document.getElementById('deckView');
    if (view && view.hidden) return;
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase() ?? '';
    // A name field keeps its own undo.
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
    event.preventDefault();
    if (event.shiftKey) void window.api.redoDeck().then(applyState);
    else void window.api.undoDeck().then(applyState);
  }
  window.addEventListener('keydown', handleWindowKeydown);

  window.api.onDeckState((next) => applyState(next));
  window.api.onDeckAction((action) => handleAction(action));

  rebuildTiles();
  void window.api.getDeck().then(applyState);

  renderStatus();
  renderPages();
  renderNav();
  renderFolders();
  paintTiles();

  function destroy(): void {
    if (transient.destroyed) return;
    transient.destroyed = true;
    resetDeckSession();
    window.removeEventListener('keydown', handleWindowKeydown);
  }

  return {
    render(): void {
      if (transient.destroyed) return;
      syncExternalVolume();
      renderStatus();
      renderPages();
      renderNav();
      renderPath();
      renderFit();
      renderFolders();
      paintTiles();
      sync();
    },
    sync,
    applyState,
    externalVolume(target?: 'sounds' | 'master'): void {
      if (transient.destroyed) return;
      noteExternalVolume(target);
    },
    invalidateCovers(): void {
      coverGeneration += 1;
      coverArts.clear();
      coverPending.clear();
    },
    destroy,
  };
}
