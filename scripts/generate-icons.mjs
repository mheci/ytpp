#!/usr/bin/env node
/**
 * Generates crisp anti-aliased SVG and PNG icons for YTPP — Prism for YouTube in public/icons/.
 * Emblem: Obsidian rounded squircle with a faceted crimson-coral (#ff2d46) to prism-violet (#a855f7)
 * geometric prism and a crisp luminous white play-arrow cutout.
 * Zero native dependencies — encodes standards-compliant RGBA PNGs via Node's zlib.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const ICONS_DIR = resolve(ROOT_DIR, 'public/icons');
const SIZES = [16, 32, 48, 96, 128, 256];

const SVG_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="ytpp-obsidian" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#191e2e"/>
      <stop offset="50%" stop-color="#10131e"/>
      <stop offset="100%" stop-color="#090b12"/>
    </linearGradient>
    <linearGradient id="ytpp-prism-main" x1="10%" y1="5%" x2="90%" y2="95%">
      <stop offset="0%" stop-color="#ff2d46"/>
      <stop offset="52%" stop-color="#e93588"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
    <linearGradient id="ytpp-prism-top" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ff5e78"/>
      <stop offset="100%" stop-color="#ff2d46"/>
    </linearGradient>
    <linearGradient id="ytpp-prism-bottom" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#c026d3"/>
      <stop offset="100%" stop-color="#7c3aed"/>
    </linearGradient>
    <linearGradient id="ytpp-rim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ff2d46" stop-opacity="0.55"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#a855f7" stop-opacity="0.60"/>
    </linearGradient>
  </defs>
  <!-- Obsidian squircle -->
  <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#ytpp-obsidian)"/>
  <rect x="7.5" y="7.5" width="113" height="113" rx="26.5" fill="none" stroke="url(#ytpp-rim)" stroke-width="2.2"/>
  <!-- Faceted hexagonal prism -->
  <polygon points="64,17 105,40.5 105,87.5 64,111 23,87.5 23,40.5" fill="url(#ytpp-prism-main)"/>
  <!-- Upper-left light facet -->
  <polygon points="64,17 105,40.5 64,64 23,40.5" fill="url(#ytpp-prism-top)" opacity="0.52"/>
  <!-- Lower-right violet facet -->
  <polygon points="105,40.5 105,87.5 64,111 64,64" fill="url(#ytpp-prism-bottom)" opacity="0.55"/>
  <!-- Crisp luminous play arrow cutout -->
  <polygon points="49,42 49,86 88,64" fill="#ffffff"/>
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

function lerp(a, b, t) {
  return a + (b - a) * t;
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

function pointInPolygon(px, py, verts) {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i][0];
    const yi = verts[i][1];
    const xj = verts[j][0];
    const yj = verts[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function blendOver(dst, src) {
  const sa = src[3];
  if (sa <= 0) return dst;
  const da = dst[3];
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
    (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
    (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
    outA,
  ];
}

const HEX_PRISM = [
  [64, 17],
  [105, 40.5],
  [105, 87.5],
  [64, 111],
  [23, 87.5],
  [23, 40.5],
];

const FACET_TOP = [
  [64, 17],
  [105, 40.5],
  [64, 64],
  [23, 40.5],
];

const FACET_BOTTOM_RIGHT = [
  [105, 40.5],
  [105, 87.5],
  [64, 111],
  [64, 64],
];

function sampleIcon(nx, ny) {
  const x = nx * 128;
  const y = ny * 128;
  let col = [0, 0, 0, 0];

  // 1. Obsidian rounded squircle
  const bgDist = sdRoundedBox(x, y, 64, 64, 58, 58, 28);
  if (bgDist <= 0) {
    const t = Math.min(1, Math.max(0, (nx + ny) * 0.5));
    const r = lerp(25, 9, t);
    const g = lerp(30, 11, t);
    const b = lerp(46, 18, t);
    col = [r, g, b, 1];

    // Subtle prism rim stroke around outer squircle
    const rimDist = Math.abs(sdRoundedBox(x, y, 64, 64, 56.5, 56.5, 26.5));
    if (rimDist <= 1.25) {
      const rr = lerp(255, 168, t);
      const rg = lerp(45, 85, t);
      const rb = lerp(70, 247, t);
      col = blendOver(col, [rr, rg, rb, 0.48]);
    }
  }

  // 2. Faceted crimson-coral -> prism-violet geometric hexagon
  if (pointInPolygon(x, y, HEX_PRISM)) {
    const pt = Math.min(1, Math.max(0, (x - 20 + (y - 16)) / 180));
    let pr, pg, pb;
    if (pt < 0.52) {
      const u = pt / 0.52;
      pr = lerp(255, 233, u);
      pg = lerp(45, 53, u);
      pb = lerp(70, 136, u);
    } else {
      const u = (pt - 0.52) / 0.48;
      pr = lerp(233, 168, u);
      pg = lerp(53, 85, u);
      pb = lerp(136, 247, u);
    }
    col = blendOver(col, [pr, pg, pb, 1]);

    // Upper specular coral facet
    if (pointInPolygon(x, y, FACET_TOP)) {
      col = blendOver(col, [255, 115, 135, 0.32]);
    }

    // Lower-right deep violet facet
    if (pointInPolygon(x, y, FACET_BOTTOM_RIGHT)) {
      col = blendOver(col, [109, 40, 217, 0.36]);
    }
  }

  // 3. Crisp luminous white play arrow cutout
  if (pointInTriangle(x, y, 49, 42, 49, 86, 88, 64)) {
    col = blendOver(col, [255, 255, 255, 1]);
  }

  return col;
}

function renderPngIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 32 ? 6 : 4; // extra supersampling at 16/32px for razor-sharp clarity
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
          const [r, g, b, a] = sampleIcon(nx, ny);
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
    `[ytpp:icons] Generated YTPP Prism SVG + PNG icons (${SIZES.join(', ')}) in public/icons/`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generateIcons();
}
