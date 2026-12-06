// Draws the app icon and writes build/icon.ico (16-256 px), build/icon.png
// (512 px), the 32 px tray icon and the 128 px header icon.
// Run with: npm run icon
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'build');

const TOP = [124, 92, 255];
const BOTTOM = [76, 110, 245];
const WHITE = [255, 255, 255];

const FADERS = [
  { x: 0.3, knob: 0.34 },
  { x: 0.5, knob: 0.64 },
  { x: 0.7, knob: 0.47 },
];
const TRACK_HALF = 0.028;
const TRACK_HALF_H = 0.27;
const KNOB_HALF_W = 0.088;
const KNOB_HALF_H = 0.046;

function insideRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  const qx = Math.max(dx, 0);
  const qy = Math.max(dy, 0);
  return qx * qx + qy * qy <= r * r;
}

function over(base, color, alpha) {
  return [
    color[0] * alpha + base[0] * (1 - alpha),
    color[1] * alpha + base[1] * (1 - alpha),
    color[2] * alpha + base[2] * (1 - alpha),
  ];
}

/** Colour of one sample point in 0..1 icon space; alpha 0 outside the tile. */
function sample(x, y) {
  if (!insideRoundRect(x, y, 0.5, 0.5, 0.47, 0.47, 0.21)) return [0, 0, 0, 0];
  const t = Math.max(0, Math.min(1, (y - 0.03) / 0.94));
  const light = 1 + 0.1 * (1 - Math.min(1, Math.hypot(x - 0.2, y - 0.15) / 1.1));
  let rgb = [
    Math.min(255, (TOP[0] + (BOTTOM[0] - TOP[0]) * t) * light),
    Math.min(255, (TOP[1] + (BOTTOM[1] - TOP[1]) * t) * light),
    Math.min(255, (TOP[2] + (BOTTOM[2] - TOP[2]) * t) * light),
  ];
  for (const fader of FADERS) {
    if (insideRoundRect(x, y, fader.x, 0.5, TRACK_HALF, TRACK_HALF_H, TRACK_HALF)) {
      rgb = over(rgb, WHITE, 0.4);
    }
    if (insideRoundRect(x, y, fader.x, fader.knob, KNOB_HALF_W, KNOB_HALF_H, KNOB_HALF_H)) {
      rgb = over(rgb, WHITE, 1);
    }
  }
  return [rgb[0], rgb[1], rgb[2], 1];
}

/** Renders RGBA pixels, averaging supersamples so edges stay smooth at every size. */
function render(size) {
  const ss = size <= 48 ? 8 : 4;
  const data = Buffer.alloc(size * size * 4);
  const samples = ss * ss;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let sumA = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const [r, g, b, a] = sample((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
          sumA += a;
          sumR += r * a;
          sumG += g * a;
          sumB += b * a;
        }
      }
      const i = (y * size + x) * 4;
      if (sumA > 0) {
        data[i] = Math.round(sumR / sumA);
        data[i + 1] = Math.round(sumG / sumA);
        data[i + 2] = Math.round(sumB / sumA);
      }
      data[i + 3] = Math.round((sumA / samples) * 255);
    }
  }
  return data;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([length, name, data, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const directory = Buffer.alloc(images.length * 16);
  let offset = 6 + directory.length;
  images.forEach((image, index) => {
    const entry = index * 16;
    directory[entry] = image.size === 256 ? 0 : image.size;
    directory[entry + 1] = image.size === 256 ? 0 : image.size;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(image.png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += image.png.length;
  });
  return Buffer.concat([header, directory, ...images.map((image) => image.png)]);
}

mkdirSync(outDir, { recursive: true });

const sizes = [16, 32, 48, 64, 128, 256];
const images = sizes.map((size) => ({ size, png: encodePng(size, render(size)) }));
writeFileSync(join(outDir, 'icon.ico'), encodeIco(images));
writeFileSync(join(outDir, 'icon.png'), encodePng(512, render(512)));
writeFileSync(join(root, 'assets', 'tray.png'), encodePng(32, render(32)));
writeFileSync(join(root, 'src', 'app-icon.png'), encodePng(128, render(128)));

console.log(
  `Wrote build/icon.ico (${sizes.join(', ')} px), build/icon.png (512 px), assets/tray.png (32 px) and src/app-icon.png (128 px).`,
);
