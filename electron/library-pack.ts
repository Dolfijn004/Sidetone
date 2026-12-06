import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * A shared soundboard library is a plain ZIP with a `library.json` manifest and
 * one audio file per sound under `sounds/`. Writing uses stored (uncompressed)
 * entries because audio is already compressed; reading also accepts deflated
 * entries, so a pack re-zipped with Explorer still imports.
 */

export const PACK_FORMAT = 'soundboard-library';
export const PACK_VERSION = 1;
export const MAX_PACK_BYTES = 600 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const MAX_ENTRY_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1536 * 1024 * 1024;
const MAX_NAME_BYTES = 512;

export type PackSound = {
  file: string;
  name: string;
  emoji: string;
  color: string;
  volume: number;
  output: 'both' | 'board' | 'monitor';
  playback: 'overlap' | 'restart' | 'exclusive';
  toggle: boolean;
  collection: string;
  trimStart: number;
  trimEnd: number;
  loop: boolean;
  favorite: boolean;
  createdAt: number;
  duration: number;
  speed: number;
  normalize: boolean;
  fadeIn: number;
  fadeOut: number;
  lufs?: number;
  peak?: number;
};

export type PackManifest = {
  format: typeof PACK_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  collections: string[];
  sounds: PackSound[];
};

export type ParsedPack = {
  manifest: PackManifest;
  /** Audio bytes keyed by the basename used in the manifest. */
  audio: Map<string, Buffer>;
};

type ZipEntry = { name: string; data: Buffer };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosStamp(date: Date): { time: number; date: number } {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

/** Reject names that could escape the sounds folder when unpacked. */
function safeEntryName(name: string): string {
  const normalized = name.replace(/\\/g, '/');
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe file name in pack: ${name}`);
  }
  const parts = normalized.split('/');
  if (parts.some((part) => part === '..' || part === '.' || part === '')) {
    throw new Error(`Unsafe file name in pack: ${name}`);
  }
  if (Buffer.byteLength(normalized, 'utf8') > MAX_NAME_BYTES) throw new Error('File name in pack is too long.');
  return normalized;
}

export function createZip(entries: ZipEntry[]): Buffer {
  if (entries.length > 0xffff) throw new Error('Too many files for one pack.');
  const stamp = dosStamp(new Date());
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(safeEntryName(entry.name), 'utf8');
    const data = entry.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, end]);
}

export function readZip(buffer: Buffer): Map<string, Buffer> {
  if (buffer.length < 22) throw new Error('That file is not a soundboard library.');

  let eocd = -1;
  const start = Math.max(0, buffer.length - 22 - 0xffff);
  for (let at = buffer.length - 22; at >= start; at -= 1) {
    if (buffer.readUInt32LE(at) !== 0x06054b50) continue;
    const commentLength = buffer.readUInt16LE(at + 20);
    if (at + 22 + commentLength === buffer.length) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) throw new Error('That file is not a soundboard library.');

  const count = buffer.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) throw new Error('That library pack has too many files.');
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > eocd) throw new Error('That library pack is damaged.');

  const files = new Map<string, Buffer>();
  let total = 0;
  let at = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) {
      throw new Error('That library pack is damaged.');
    }
    const flags = buffer.readUInt16LE(at + 8);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const uncompressedSize = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    const name = safeEntryName(buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8'));

    if (flags & 0x0001) throw new Error('Encrypted library packs are not supported.');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('That library pack is damaged.');
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buffer.length) throw new Error('That library pack is damaged.');
    if (uncompressedSize > MAX_ENTRY_BYTES) throw new Error(`"${name}" is too large to import.`);

    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`Unsupported compression in "${name}".`);

    if (data.length !== uncompressedSize) throw new Error('That library pack is damaged.');
    if (crc32(data) !== crc) throw new Error(`"${name}" failed its integrity check.`);

    total += data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error('That library pack is too large to import.');
    files.set(name, data);

    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown, fallback: string, max = 200): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

/** Validate the manifest; anything unknown is dropped and every number is clamped. */
function readManifest(raw: unknown): PackManifest {
  const value = (raw ?? {}) as Record<string, unknown>;
  if (value.format !== PACK_FORMAT) throw new Error('That file is not a soundboard library.');
  const version = finite(value.version, 0);
  if (version > PACK_VERSION) throw new Error('That library was made by a newer version of Soundboard.');
  if (!Array.isArray(value.sounds)) throw new Error('That library pack has no sounds list.');

  const collections = Array.isArray(value.collections)
    ? [...new Set(value.collections.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()).map((entry) => entry.trim().slice(0, 24)))]
    : [];

  const sounds: PackSound[] = [];
  for (const item of value.sounds) {
    if (!item || typeof item !== 'object') continue;
    const sound = item as Record<string, unknown>;
    const file = text(sound.file, '');
    if (!file || path.basename(file) !== file) continue;
    if (!/\.(mp3|wav|ogg|oga|opus|flac|m4a|aac|webm)$/i.test(file)) continue;

    const lufs = finite(sound.lufs, Number.NaN);
    const peak = finite(sound.peak, Number.NaN);
    const trimStart = Math.max(0, Math.min(0.98, finite(sound.trimStart, 0)));
    const trimEnd = Math.max(trimStart + 0.01, Math.min(1, finite(sound.trimEnd, 1)));
    sounds.push({
      file,
      name: text(sound.name, path.basename(file, path.extname(file)), 80),
      emoji: text(sound.emoji, '🔊', 16),
      color: /^#[0-9a-f]{6}$/i.test(text(sound.color, '')) ? text(sound.color, '#7d5bff', 7) : '#7d5bff',
      volume: Math.max(0, Math.min(2, finite(sound.volume, 1))),
      output: sound.output === 'board' || sound.output === 'monitor' ? sound.output : 'both',
      playback: sound.playback === 'restart' || sound.playback === 'exclusive' ? sound.playback : 'overlap',
      toggle: sound.toggle === true,
      collection: text(sound.collection, '', 24),
      trimStart,
      trimEnd,
      loop: sound.loop === true,
      favorite: sound.favorite === true,
      createdAt: Math.max(0, finite(sound.createdAt, Date.now())),
      duration: Math.max(0, finite(sound.duration, 0)),
      speed: Math.max(0.25, Math.min(4, finite(sound.speed, 1))),
      normalize: sound.normalize === true,
      fadeIn: Math.max(0, Math.min(5000, finite(sound.fadeIn, 0))),
      fadeOut: Math.max(0, Math.min(5000, finite(sound.fadeOut, 0))),
      ...(Number.isFinite(lufs) ? { lufs: Math.max(-70, Math.min(10, lufs)) } : {}),
      ...(Number.isFinite(peak) ? { peak: Math.max(0, Math.min(4, peak)) } : {}),
    });
  }

  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    app: text(value.app, 'Soundboard', 80),
    exportedAt: text(value.exportedAt, '', 40),
    collections,
    sounds,
  };
}

export function createPack(manifest: PackManifest, audio: Map<string, Buffer>): Buffer {
  const entries: ZipEntry[] = [
    { name: 'library.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
  ];
  for (const sound of manifest.sounds) {
    const data = audio.get(sound.file);
    if (!data) continue;
    entries.push({ name: `sounds/${sound.file}`, data });
  }
  return createZip(entries);
}

export function parsePack(buffer: Buffer): ParsedPack {
  const files = readZip(buffer);
  const manifestBytes = files.get('library.json');
  if (!manifestBytes) throw new Error('That pack has no library.json.');
  let raw: unknown;
  try {
    raw = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    throw new Error('That pack has an unreadable library.json.');
  }
  const manifest = readManifest(raw);

  const audio = new Map<string, Buffer>();
  for (const [name, data] of files) {
    if (!name.startsWith('sounds/')) continue;
    const base = name.slice('sounds/'.length);
    if (base.includes('/')) continue;
    audio.set(base, data);
  }
  return { manifest, audio };
}
