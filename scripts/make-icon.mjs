// Draws the app icon and writes build/icon.ico (16-256 px), build/icon.png
// (512 px), the 32 px tray icon, the 128 px header icon and the 256 px window
// icon that Windows shows in Alt-Tab and the taskbar.
// Run with: npm run icon
//
// The mark is two pads: a violet one behind, a cream one in front, offset on the
// diagonal. Colours are the app's own tokens from src/styles.css, so the icon and
// the window agree. Sizes 24 px and under use their own drawing: the rim, the
// face light and the bottom shade are dropped before they can smear.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'build');

// src/styles.css: --sidebar, --line, --text, --accent, hover accent, --muted.
const INK = [16, 19, 27];
const LINE = [42, 49, 66];
const CREAM = [233, 237, 246];
const VIOLET = [111, 75, 240];
const VIOLET_HI = [128, 96, 255];
const MUTED = [141, 151, 171];

const TILE_HALF = 0.5;
const TILE_R = 0.235;
const BACK = { x: 0.605, y: 0.605, half: 0.235, r: 0.09 };
const FRONT = { x: 0.395, y: 0.395, half: 0.235, r: 0.09 };
const GAP = 0.022;

function inRoundRect(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  if (dx <= 0 && dy <= 0) return true;
  const qx = Math.max(dx, 0);
  const qy = Math.max(dy, 0);
  return qx * qx + qy * qy <= r * r;
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const over = (base, color, a) => [
  color[0] * a + base[0] * (1 - a),
  color[1] * a + base[1] * (1 - a),
  color[2] * a + base[2] * (1 - a),
];

// Violet light around the back pad, like the logo glow in the app sidebar.
function addGlow(rgb, x, y) {
  const d = Math.hypot(x - BACK.x, y - BACK.y) - BACK.half;
  if (d <= 0 || d >= 0.33) return rgb;
  return over(rgb, VIOLET_HI, (1 - d / 0.33) ** 2 * 0.24);
}

/** Colour of one sample point in 0..1 icon space; alpha 0 outside the tile. */
function sample(x, y, size) {
  if (!inRoundRect(x, y, 0.5, 0.5, TILE_HALF, TILE_HALF, TILE_R)) return [0, 0, 0, 0];
  const small = size <= 24;
  let rgb = INK;

  // A lifted rim on 32 px and up. Under that it would only muddy the edge.
  if (!small && !inRoundRect(x, y, 0.5, 0.5, 0.47, 0.47, 0.21)) rgb = mix(INK, LINE, 0.5);

  rgb = addGlow(rgb, x, y);

  if (inRoundRect(x, y, BACK.x, BACK.y, BACK.half, BACK.half, BACK.r)) rgb = VIOLET;
  if (!small && inRoundRect(x, y, BACK.x, BACK.y - 0.012, BACK.half - 0.03, BACK.half - 0.032, 0.075)) {
    rgb = mix(VIOLET, VIOLET_HI, 0.45);
  }

  // Ink ring, so the cream pad sits in front and the two never merge.
  if (inRoundRect(x, y, FRONT.x, FRONT.y, FRONT.half + GAP, FRONT.half + GAP, FRONT.r + 0.025)) rgb = INK;
  if (inRoundRect(x, y, FRONT.x, FRONT.y, FRONT.half, FRONT.half, FRONT.r)) rgb = CREAM;
  if (size >= 64 && inRoundRect(x, y, FRONT.x, FRONT.y + 0.02, FRONT.half - 0.02, FRONT.half - 0.06, 0.06)) {
    rgb = mix(CREAM, MUTED, 0.1);
  }

  // The sound on the pad. Below 64 px the three bars smear into one dot (the
  // sidebar and the Alt-Tab tile show this), so those sizes keep the pad plain
  // and let the two pads carry the mark.
  if (size >= 64) {
    const bars = [
      [-0.07, 0.1],
      [0, 0.145],
      [0.07, 0.11],
    ];
    for (const [dx, half] of bars) {
      if (inRoundRect(x, y, FRONT.x + dx, FRONT.y, 0.028, half, 0.028)) rgb = VIOLET;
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
          const [r, g, b, a] = sample((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size, size);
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
const ico = encodeIco(images);
writeFileSync(join(outDir, 'icon.ico'), ico);
// The window icon, so Windows can pick the 16, 32 or 48 px drawing instead of
// scaling the 256 px one down into a blur.
writeFileSync(join(root, 'assets', 'app-icon.ico'), ico);
writeFileSync(join(outDir, 'icon.png'), encodePng(512, render(512)));
writeFileSync(join(root, 'assets', 'tray.png'), encodePng(32, render(32)));
writeFileSync(join(root, 'src', 'app-icon.png'), encodePng(128, render(128)));
writeFileSync(join(root, 'assets', 'app-icon.png'), encodePng(256, render(256)));

console.log(
  `Wrote build/icon.ico (${sizes.join(', ')} px), build/icon.png (512 px), assets/tray.png (32 px), src/app-icon.png (128 px), assets/app-icon.png (256 px) and assets/app-icon.ico.`,
);
