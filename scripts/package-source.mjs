#!/usr/bin/env node
/**
 * Creates a clean, reproducible Mozilla AMO reviewer source archive at:
 *   dist/artifacts/ytpp-source-v<version>.zip
 *
 * Excludes node_modules/, dist/, .git/, .env*, *.xpi, *.zip, coverage/, and OS junk.
 * Zero external dependencies — encodes a standard deflate-compressed ZIP archive using Node's zlib.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const ARTIFACTS_DIR = resolve(ROOT_DIR, 'dist/artifacts');

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'coverage',
  '.vscode',
  '.idea',
]);

const EXCLUDED_FILE_PATTERNS = [
  /^\.env(?:\..+)?$/i, // excludes .env, .env.local, etc. (keeps .env.example explicitly below)
  /\.xpi$/i,
  /\.zip$/i,
  /\.user\.js$/i,
  /\.log$/i,
  /^\.DS_Store$/,
  /^Thumbs\.db$/i,
];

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

function shouldExcludeFile(name) {
  if (name === '.env.example') return false;
  return EXCLUDED_FILE_PATTERNS.some((rx) => rx.test(name));
}

function collectFiles(dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    const fullPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      collectFiles(fullPath, out);
    } else if (entry.isFile()) {
      if (shouldExcludeFile(entry.name)) continue;
      out.push(fullPath);
    }
  }
  return out;
}

function toDosTimeDate(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate =
    ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime =
    (date.getUTCHours() << 11) |
    (date.getUTCMinutes() << 5) |
    Math.floor(date.getUTCSeconds() / 2);
  return { dosDate, dosTime };
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { archivePath, data, mtime } of entries) {
    const nameBuf = Buffer.from(archivePath, 'utf8');
    const compressed = deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);
    const { dosDate, dosTime } = toDosTimeDate(mtime);

    // Local file header (30 bytes + name)
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra len

    localParts.push(local, nameBuf, compressed);

    // Central directory header (46 bytes + name)
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8); // UTF-8 flag
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk start
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42); // relative offset

    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export function packageSourceArchive() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
  const version = typeof pkg.version === 'string' ? pkg.version : '1.1.0';

  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const files = collectFiles(ROOT_DIR);

  const entries = files.map((filePath) => {
    const rel = relative(ROOT_DIR, filePath).replaceAll('\\', '/');
    const st = statSync(filePath);
    return {
      archivePath: rel,
      data: readFileSync(filePath),
      mtime: st.mtime,
    };
  });

  const outPath = resolve(ARTIFACTS_DIR, `ytpp-source-v${version}.zip`);
  const zipBuf = buildZipBuffer(entries);
  writeFileSync(outPath, zipBuf);

  console.log(
    `[ytpp:source] Packaged ${entries.length} source files -> ${relative(ROOT_DIR, outPath)} (${zipBuf.length} bytes)`,
  );
  return outPath;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(resolve(ROOT_DIR, 'BUILD_FOR_AMO_REVIEWERS.md'))) {
    console.warn('[ytpp:source] Warning: BUILD_FOR_AMO_REVIEWERS.md not found at repo root.');
  }
  packageSourceArchive();
}
