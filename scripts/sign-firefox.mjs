#!/usr/bin/env node
/**
 * YTPP Firefox AMO Signing Script.
 *
 * Supports both `unlisted` (self-hosted signed .xpi, default) and `listed` (AMO store) channels:
 * - Loads credentials from .env / environment (NEVER prints secret values).
 * - Runs `web-ext lint` with `--self-hosted` for unlisted or strict mode for listed.
 * - For `listed` channel (or when `YTPP_UPLOAD_SOURCE=true`), automatically builds and
 *   uploads the clean reviewer source archive (`--upload-source-code`).
 * - Submits `dist/firefox/` to Mozilla AMO via `web-ext sign` into `dist/artifacts/`.
 */
import 'dotenv/config';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageSourceArchive } from './package-source.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const SOURCE_DIR = resolve(ROOT_DIR, 'dist/firefox');
const ARTIFACTS_DIR = resolve(ROOT_DIR, 'dist/artifacts');

const PLACEHOLDER_PATTERN = /^(your_|changeme|example|placeholder)/i;

function fail(message) {
  console.error(`[ytpp:sign] ERROR: ${message}`);
  process.exit(1);
}

function runWebExt(args, extraEnv = {}) {
  const webExtJs = resolve(ROOT_DIR, 'node_modules/web-ext/bin/web-ext.js');
  const command = existsSync(webExtJs) ? process.execPath : 'web-ext';
  const finalArgs = existsSync(webExtJs) ? [webExtJs, ...args] : args;

  const result = spawnSync(command, finalArgs, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: false,
    env: {
      ...process.env,
      ...extraEnv,
    },
  });

  if (result.error) {
    fail(`Failed to execute web-ext: ${result.error.message}`);
  }
  if (typeof result.status === 'number' && result.status !== 0) {
    fail(`web-ext exited with status ${result.status}`);
  }
}

function main() {
  const apiKey = process.env.WEB_EXT_API_KEY?.trim() ?? '';
  const apiSecret = process.env.WEB_EXT_API_SECRET?.trim() ?? '';
  const rawChannel = (process.env.YTPP_AMO_CHANNEL?.trim() || 'unlisted').toLowerCase();

  if (!apiKey || PLACEHOLDER_PATTERN.test(apiKey)) {
    fail(
      'Missing or placeholder WEB_EXT_API_KEY (AMO JWT Issuer). Copy .env.example to .env and set your Mozilla AMO API credentials.',
    );
  }
  if (!apiSecret || PLACEHOLDER_PATTERN.test(apiSecret)) {
    fail(
      'Missing or placeholder WEB_EXT_API_SECRET (AMO JWT Secret). Set your Mozilla AMO API secret in .env.',
    );
  }
  if (rawChannel !== 'unlisted' && rawChannel !== 'listed') {
    fail(`Invalid YTPP_AMO_CHANNEL "${rawChannel}". Expected "unlisted" or "listed".`);
  }

  const manifestPath = resolve(SOURCE_DIR, 'manifest.json');
  if (!existsSync(manifestPath)) {
    fail('dist/firefox/manifest.json not found. Run `npm run build` first.');
  }

  // Guard against channel / manifest update_url mismatch
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const hasUpdateUrl = Boolean(manifest?.browser_specific_settings?.gecko?.update_url);
  if (rawChannel === 'listed' && hasUpdateUrl) {
    fail(
      'dist/firefox/manifest.json contains `update_url`, which Mozilla AMO forbids for listed add-ons. Rebuild with `YTPP_AMO_CHANNEL=listed npm run build` first.',
    );
  }

  mkdirSync(ARTIFACTS_DIR, { recursive: true });

  console.log(`[ytpp:sign] Step 1/2: Running web-ext lint (channel: ${rawChannel})...`);
  const lintArgs = ['lint', '--source-dir', SOURCE_DIR];
  if (rawChannel === 'unlisted') {
    lintArgs.push('--self-hosted');
  }
  runWebExt(lintArgs);

  const signArgs = [
    'sign',
    '--source-dir',
    SOURCE_DIR,
    '--artifacts-dir',
    ARTIFACTS_DIR,
    '--channel',
    rawChannel,
    '--no-input',
  ];

  // Configure approval timeout: listed reviews are async (0 = submit without blocking),
  // unlisted auto-signing waits up to 15 minutes by default.
  const rawTimeout = process.env.YTPP_AMO_APPROVAL_TIMEOUT?.trim();
  const approvalTimeout =
    rawTimeout && /^\d+$/.test(rawTimeout)
      ? rawTimeout
      : rawChannel === 'listed'
        ? '0'
        : '900000';
  signArgs.push('--approval-timeout', approvalTimeout);

  // Attach clean reproducible source archive for listed submissions (or opt-in via env)
  const shouldUploadSource =
    rawChannel === 'listed' || process.env.YTPP_UPLOAD_SOURCE?.toLowerCase() === 'true';
  if (shouldUploadSource) {
    const sourceZip = packageSourceArchive();
    signArgs.push('--upload-source-code', sourceZip);
  }

  console.log(
    `[ytpp:sign] Step 2/2: Submitting dist/firefox/ to Mozilla AMO (channel: ${rawChannel}, approval-timeout: ${approvalTimeout}ms)...`,
  );

  // Credentials are passed strictly via environment variables (never printed or passed as CLI args)
  runWebExt(signArgs, {
    WEB_EXT_API_KEY: apiKey,
    WEB_EXT_API_SECRET: apiSecret,
  });

  console.log('[ytpp:sign] Signing complete! Artifacts written to dist/artifacts/.');
}

main();
