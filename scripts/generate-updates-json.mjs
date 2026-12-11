#!/usr/bin/env node
/**
 * Updates Mozilla Firefox self-hosted `updates.json` manifest with the latest signed `.xpi`
 * version, GitHub Release download URL, and SHA-256 `update_hash`.
 *
 * Usage:
 *   node scripts/generate-updates-json.mjs \
 *     --version 1.1.0 \
 *     --gecko-id ytpp-20401696@ytpp.dev \
 *     --url https://github.com/mheci/ytpp/releases/download/v1.1.0/ytpp-1.1.0.xpi \
 *     --xpi dist/artifacts/ytpp-1.1.0.xpi \
 *     --min-version 128.0
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = 'true';
    }
  }
  return args;
}

function sha256File(filePath) {
  const buf = readFileSync(filePath);
  const digest = createHash('sha256').update(buf).digest('hex');
  return `sha256:${digest}`;
}

export function updateManifestJson(options) {
  const outPath = resolve(ROOT_DIR, options.outPath || 'updates.json');
  const geckoId = options.geckoId;
  const version = options.version;
  const updateLink = options.updateLink;
  const minVersion = options.minVersion || '128.0';
  const updateHash = options.updateHash;

  if (!geckoId) throw new Error('Missing --gecko-id or YTPP_GECKO_ID');
  if (!version) throw new Error('Missing --version');
  if (!updateLink || !updateLink.startsWith('https://')) {
    throw new Error('Missing or non-HTTPS --url for update_link');
  }

  let doc = { addons: {} };
  if (existsSync(outPath)) {
    try {
      const parsed = JSON.parse(readFileSync(outPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.addons && typeof parsed.addons === 'object') {
        doc = parsed;
      }
    } catch {
      doc = { addons: {} };
    }
  }

  if (!doc.addons[geckoId] || !Array.isArray(doc.addons[geckoId].updates)) {
    doc.addons[geckoId] = { updates: [] };
  }

  const entry = {
    version,
    update_link: updateLink,
    ...(updateHash ? { update_hash: updateHash } : {}),
    applications: {
      gecko: {
        strict_min_version: minVersion,
      },
    },
  };

  const existing = doc.addons[geckoId].updates.filter((u) => u && u.version !== version);
  existing.push(entry);
  doc.addons[geckoId].updates = existing;

  writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  console.log(`[ytpp:updates] Updated ${outPath} for ${geckoId} v${version}`);
  return doc;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
  const version = args.version || pkg.version;
  const geckoId = args['gecko-id'] || process.env.YTPP_GECKO_ID || 'ytpp-20401696@ytpp.dev';
  const xpiPath = args.xpi ? resolve(ROOT_DIR, args.xpi) : null;
  const updateHash = args.hash || (xpiPath && existsSync(xpiPath) ? sha256File(xpiPath) : undefined);

  if (xpiPath && !existsSync(xpiPath)) {
    console.error(`[ytpp:updates] ERROR: XPI file not found at ${xpiPath}`);
    process.exit(1);
  }

  updateManifestJson({
    version,
    geckoId,
    updateLink: args.url,
    updateHash,
    minVersion: args['min-version'] || '128.0',
    outPath: args.out || 'updates.json',
  });
}
