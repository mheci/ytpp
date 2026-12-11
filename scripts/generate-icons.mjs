#!/usr/bin/env node
/**
 * Generates crisp anti-aliased SVG and PNG icons for YTPP — Nothing (YT) in public/icons/.
 * Emblem: Pure #000000 OLED rounded squircle with a crisp #2b2b2b border,
 * a geometric pure #ffffff dot-matrix play triangle, and a single iconic #d71921 Nothing Red dot.
 * Zero gradients, zero native dependencies — encodes standards-compliant RGBA PNGs via Node's zlib.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const ICONS_DIR = resolve(ROOT_DIR, 'public/icons');
const SIZES = [16, 32, 48, 96, 128, 256];

// Dot-matrix play triangle coordinates in 128x128 design space (clean 5-column stepped lattice)
const PLAY_DOTS = [
  // Col 1 (x=38, 5 dots)
  [38, 36],
  [38, 50],
  [38, 64],
  [38, 78],
  [38, 92],
  // Col 2 (x=52, 4 dots)
  [52, 43],
  [52, 57],
  [52, 71],
  [52, 85],
  // Col 3 (x=66, 3 dots)
  [66, 50],
  [66, 64],
  [66, 78],
  // Col 4 (x=80, 2 dots)
  [80, 57],
  [80, 71],
  // Col 5 (x=94, 1 tip dot)
  [94, 64],
];

const DOT_RADIUS = 4.6;
const RED_DOT = { x: 96, y: 32, r: 9.5 };

const SVG_DOTS = PLAY_DOTS.map(
  ([cx, cy]) => `  <circle cx="${cx}" cy="${cy}" r="${DOT_RADIUS}" fill="#ffffff"/>`,
).join('\n');

const SVG_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <!-- Pure OLED black squircle with crisp #2b2b2b hairline border -->
  <rect x="4" y="4" width="120" height="120" rx="28" fill="#000000"/>
  <rect x="5.5" y="5.5" width="117" height="117" rx="26.5" fill="none" stroke="#2b2b2b" stroke-width="3"/>
  <!-- Pure white dot-matrix play triangle -->
${SVG_DOTS}
  <!-- Iconic Nothing Red dot -->
  <circle cx="${RED_DOT.x}" cy="${RED_DOT.y}" r="${RED_DOT.r}" fill="#d71921"/>
</svg>
`;

// Precompute CRC32 table for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function sampleIcon(nx, ny, size) {
  const x = nx * 128;
  const y = ny * 128;

  // 1. Pure #000000 OLED rounded squircle + crisp #2b2b2b border
  const bgDist = sdRoundedBox(x, y, 64, 64, 60, 60, 28);
  if (bgDist > 0) {
    return [0, 0, 0, 0];
  }

  let col = [0, 0, 0, 1];
  const borderHalfWidth = size <= 32 ? 2.4 : 1.75;
  const rimDist = Math.abs(sdRoundedBox(x, y, 64, 64, 58.2, 58.2, 26.5));
  if (rimDist <= borderHalfWidth) {
    col = [43, 43, 43, 1]; // #2b2b2b
  }

  // 2. Iconic #d71921 Nothing Red dot in top-right corner (slightly boosted at 16px for crispness)
  const redRadius = size <= 16 ? 12.5 : size <= 32 ? 10.8 : RED_DOT.r;
  const redX = size <= 16 ? 98 : RED_DOT.x;
  const redY = size <= 16 ? 30 : RED_DOT.y;
  if (Math.hypot(x - redX, y - redY) <= redRadius) {
    return [215, 25, 33, 1]; // #d71921
  }

  // 3. Pure #ffffff play mark:
  //    - At 16px: crisp high-contrast solid geometric play triangle so it stays razor-sharp
  //    - At 32px+: unmistakable pure white dot-matrix play triangle lattice
  if (size <= 16) {
    if (pointInTriangle(x, y, 36, 36, 36, 94, 92, 65)) {
      return [255, 255, 255, 1];
    }
  } else {
    const r = size <= 32 ? 5.2 : DOT_RADIUS;
    for (let i = 0; i < PLAY_DOTS.length; i++) {
      const dx = x - PLAY_DOTS[i][0];
      const dy = y - PLAY_DOTS[i][1];
      if (dx * dx + dy * dy <= r * r) {
        return [255, 255, 255, 1];
      }
    }
  }

  return col;
}

function renderPngIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 32 ? 6 : 4;
  const invSamples = 1 / (ss * ss);

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const nx = (px + (sx + 0.5) / ss) / size;
          const ny = (py + (sy + 0.5) / ss) / size;
          const [r, g, b, a] = sampleIcon(nx, ny, size);
          rSum += r * a;
          gSum += g * a;
          bSum += b * a;
          aSum += a;
        }
      }

      const avgA = aSum * invSamples;
      const offset = (py * size + px) * 4;
      if (avgA > 0.001) {
        rgba[offset] = Math.min(255, Math.round(rSum / aSum));
        rgba[offset + 1] = Math.min(255, Math.round(gSum / aSum));
        rgba[offset + 2] = Math.min(255, Math.round(bSum / aSum));
        rgba[offset + 3] = Math.min(255, Math.round(avgA * 255));
      }
    }
  }

  return encodePng(size, size, rgba);
}

export function generateIcons() {
  mkdirSync(ICONS_DIR, { recursive: true });
  writeFileSync(resolve(ICONS_DIR, 'icon.svg'), SVG_SOURCE, 'utf8');

  for (const size of SIZES) {
    const png = renderPngIcon(size);
    writeFileSync(resolve(ICONS_DIR, `icon-${size}.png`), png);
  }
  console.log(
    `[ytpp:icons] Generated YTPP — Nothing (YT) SVG + PNG icons (${SIZES.join(', ')}) in public/icons/`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons();
}
