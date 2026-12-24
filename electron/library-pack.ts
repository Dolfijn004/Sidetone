import * as fsp from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { finite, text } from '../src/shared/helpers.js';
import { libraryTagList } from '../src/shared/tags.js';
import { syncCollectionColors } from '../src/shared/pad-color.js';
import { COVER_FILE_RE, parsePackedSound, type PackedSound } from './sound-fields.js';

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

export type PackSound = PackedSound & {
  collection: string;
};

export type PackManifest = {
  format: typeof PACK_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  collections: string[];
  /** Optional own colour per collection; old packs have none and fall back to the theme accent. */
  collectionColors: Record<string, string>;
  /** The library tag list carried by the pack; old packs have none and derive it from sounds. */
  tags: string[];
  sounds: PackSound[];
};

export type ParsedPack = {
  manifest: PackManifest;
  /** Audio bytes keyed by the basename used in the manifest. */
  audio: Map<string, Buffer>;
  /** Cover art bytes keyed by the cover file name in the manifest. */
  covers: Map<string, Buffer>;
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

type ZipRecord = {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
};

/** Read every entry name and its sizes from the central directory. */
function readCentralDirectory(buffer: Buffer): ZipRecord[] {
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

  const records: ZipRecord[] = [];
  let at = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) {
      throw new Error('That library pack is damaged.');
    }
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    if (at + 46 + nameLength > buffer.length) throw new Error('That library pack is damaged.');
    records.push({
      name: safeEntryName(buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8')),
      flags: buffer.readUInt16LE(at + 8),
      method: buffer.readUInt16LE(at + 10),
      crc: buffer.readUInt32LE(at + 16),
      compressedSize: buffer.readUInt32LE(at + 20),
      uncompressedSize: buffer.readUInt32LE(at + 24),
      localOffset: buffer.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return records;
}

function readZipData(buffer: Buffer, record: ZipRecord): Buffer {
  const { name, flags, method, crc, compressedSize, uncompressedSize, localOffset } = record;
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
  return data;
}

export function readZip(buffer: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let total = 0;
  for (const record of readCentralDirectory(buffer)) {
    const data = readZipData(buffer, record);
    total += data.length;
    if (total > MAX_TOTAL_BYTES) throw new Error('That library pack is too large to import.');
    files.set(record.name, data);
  }
  return files;
}

async function readAt(handle: fsp.FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const { bytesRead } = await handle.read(buffer, got, length - got, position + got);
    if (bytesRead <= 0) break;
    got += bytesRead;
  }
  if (got < length) throw new Error('That library pack is damaged.');
  return buffer;
}

/**
 * Read one entry straight from disk without loading the rest of the archive.
 * Listing a folder of large backups then reads the tail, the central directory
 * and that one entry, never the audio.
 */
export async function readZipEntryFromFile(filePath: string, wanted: string): Promise<Buffer | null> {
  const handle = await fsp.open(filePath, 'r');
  try {
    const size = (await handle.stat()).size;
    if (size < 22) throw new Error('That file is not a soundboard library.');
    const tailSize = Math.min(size, 22 + 0xffff);
    const tail = await readAt(handle, size - tailSize, tailSize);
    let eocd = -1;
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail.readUInt32LE(at) !== 0x06054b50) continue;
      if (tail.readUInt16LE(at + 20) === tail.length - 22 - at) {
        eocd = at;
        break;
      }
    }
    if (eocd < 0) throw new Error('That file is not a soundboard library.');
    const count = tail.readUInt16LE(eocd + 10);
    if (count > MAX_ENTRIES) throw new Error('That library pack has too many files.');
    const centralSize = tail.readUInt32LE(eocd + 12);
    const centralOffset = tail.readUInt32LE(eocd + 16);
    if (centralOffset + centralSize > size - tailSize + eocd) throw new Error('That library pack is damaged.');
    const central = await readAt(handle, centralOffset, centralSize);

    let at = 0;
    for (let index = 0; index < count; index += 1) {
      if (at + 46 > central.length || central.readUInt32LE(at) !== 0x02014b50) {
        throw new Error('That library pack is damaged.');
      }
      const nameLength = central.readUInt16LE(at + 28);
      const extraLength = central.readUInt16LE(at + 30);
      const commentLength = central.readUInt16LE(at + 32);
      if (at + 46 + nameLength > central.length) throw new Error('That library pack is damaged.');
      const name = safeEntryName(central.subarray(at + 46, at + 46 + nameLength).toString('utf8'));
      if (name === wanted) {
        const record: ZipRecord = {
          name,
          flags: central.readUInt16LE(at + 8),
          method: central.readUInt16LE(at + 10),
          crc: central.readUInt32LE(at + 16),
          compressedSize: central.readUInt32LE(at + 20),
          uncompressedSize: central.readUInt32LE(at + 24),
          localOffset: central.readUInt32LE(at + 42),
        };
        if (record.flags & 0x0001) throw new Error('Encrypted library packs are not supported.');
        const localHead = await readAt(handle, record.localOffset, 30);
        if (localHead.readUInt32LE(0) !== 0x04034b50) throw new Error('That library pack is damaged.');
        const localNameLength = localHead.readUInt16LE(26);
        const localExtraLength = localHead.readUInt16LE(28);
        const dataStart = record.localOffset + 30 + localNameLength + localExtraLength;
        if (dataStart + record.compressedSize > size) throw new Error('That library pack is damaged.');
        if (record.uncompressedSize > MAX_ENTRY_BYTES) throw new Error(`"${name}" is too large to import.`);
        const raw = await readAt(handle, dataStart, record.compressedSize);
        let data: Buffer;
        if (record.method === 0) data = raw;
        else if (record.method === 8) data = inflateRawSync(raw);
        else throw new Error(`Unsupported compression in "${name}".`);
        if (data.length !== record.uncompressedSize) throw new Error('That library pack is damaged.');
        if (crc32(data) !== record.crc) throw new Error(`"${name}" failed its integrity check.`);
        return data;
      }
      at += 46 + nameLength + extraLength + commentLength;
    }
    return null;
  } finally {
    await handle.close();
  }
}

/** Validate the manifest; anything unknown is dropped and every number is clamped. */
function readManifest(raw: unknown): PackManifest {
  const value = (raw ?? {}) as Record<string, unknown>;
  if (value.format !== PACK_FORMAT) throw new Error('That file is not a soundboard library.');
  const version = finite(value.version, 0);
  if (version > PACK_VERSION) throw new Error('That library was made by a newer version of Sidetone.');
  if (!Array.isArray(value.sounds)) throw new Error('That library pack has no sounds list.');

  const collections = Array.isArray(value.collections)
    ? [...new Set(value.collections.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()).map((entry) => entry.trim().slice(0, 24)))]
    : [];

  const sounds: PackSound[] = [];
  for (const item of value.sounds) {
    const parsed = parsePackedSound(item);
    if (!parsed) continue;
    const sound = item as Record<string, unknown>;
    sounds.push({
      ...parsed,
      collection: text(sound.collection, '', 24),
    });
  }

  const colorNames = [...collections, ...sounds.map((sound) => sound.collection).filter(Boolean)];
  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    app: text(value.app, 'Sidetone', 80),
    exportedAt: text(value.exportedAt, '', 40),
    collections,
    collectionColors: syncCollectionColors(colorNames, value.collectionColors),
    tags: libraryTagList(value.tags, sounds),
    sounds,
  };
}

export function createPack(
  manifest: PackManifest,
  audio: Map<string, Buffer>,
  covers: Map<string, Buffer> = new Map(),
): Buffer {
  const entries: ZipEntry[] = [
    { name: 'library.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
  ];
  const includedCovers = new Set<string>();
  for (const sound of manifest.sounds) {
    const data = audio.get(sound.file);
    if (data) entries.push({ name: `sounds/${sound.file}`, data });
    if (!sound.cover || includedCovers.has(sound.cover) || !COVER_FILE_RE.test(sound.cover)) continue;
    const cover = covers.get(sound.cover);
    if (!cover) continue;
    includedCovers.add(sound.cover);
    entries.push({ name: `covers/${sound.cover}`, data: cover });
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
  const covers = new Map<string, Buffer>();
  for (const [name, data] of files) {
    if (name.startsWith('sounds/')) {
      const base = name.slice('sounds/'.length);
      if (base.includes('/')) continue;
      audio.set(base, data);
    } else if (name.startsWith('covers/')) {
      const base = name.slice('covers/'.length);
      if (base.includes('/') || !COVER_FILE_RE.test(base)) continue;
      covers.set(base, data);
    }
  }
  return { manifest, audio, covers };
}
