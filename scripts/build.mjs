#!/usr/bin/env node
/**
 * YTPP Firefox MV3 Build Pipeline.
 *
 * Builds:
 *  - UI pages (popup.html, options.html) via Vite with Preact JSX
 *  - background.js, early.js, content.js as self-contained classic IIFE scripts
 *    (zero ESM chunk imports so Firefox content scripts load reliably!)
 *  - public/icons/* -> dist/firefox/icons/
 *  - dist/firefox/manifest.json generated from src/manifest.ts
 */
import 'dotenv/config';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';
import { generateIcons } from './generate-icons.mjs';
import { buildManifest } from '../src/manifest.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DIST_DIR = resolve(ROOT_DIR, 'dist/firefox');
const PUBLIC_ICONS_DIR = resolve(ROOT_DIR, 'public/icons');
const isWatchOrDev = process.argv.includes('--dev');

const sharedAlias = {
  '@shared': resolve(ROOT_DIR, 'src/shared'),
  '@features': resolve(ROOT_DIR, 'src/features'),
  '@ui': resolve(ROOT_DIR, 'src/ui'),
};

function readPackageVersion() {
  const pkgPath = resolve(ROOT_DIR, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return typeof pkg.version === 'string' ? pkg.version : '1.0.0';
}

async function buildUiPages() {
  const uiRoot = resolve(ROOT_DIR, 'src/ui');
  const popupDirect = resolve(uiRoot, 'popup.html');
  const optionsDirect = resolve(uiRoot, 'options.html');
  const popupNested = resolve(uiRoot, 'popup/index.html');
  const optionsNested = resolve(uiRoot, 'options/index.html');

  const input = {};
  if (existsSync(popupDirect)) input.popup = popupDirect;
  else if (existsSync(popupNested)) input.popup = popupNested;

  if (existsSync(optionsDirect)) input.options = optionsDirect;
  else if (existsSync(optionsNested)) input.options = optionsNested;

  if (Object.keys(input).length === 0) {
    console.warn('[ytpp:build] No UI HTML entry points found in src/ui/ yet; skipping UI build.');
    return;
  }

  await viteBuild({
    configFile: false,
    root: uiRoot,
    base: './',
    resolve: { alias: sharedAlias },
    esbuild: {
      jsx: 'automatic',
      jsxImportSource: 'preact',
    },
    build: {
      outDir: DIST_DIR,
      emptyOutDir: false,
      sourcemap: isWatchOrDev,
      minify: isWatchOrDev ? false : 'esbuild',
      target: 'firefox128',
      rollupOptions: {
        input,
      },
    },
    logLevel: 'warn',
  });

  // If nested HTML entries were used, flatten to dist/firefox/popup.html & options.html
  const nestedPopupOut = resolve(DIST_DIR, 'popup/index.html');
  if (!existsSync(resolve(DIST_DIR, 'popup.html')) && existsSync(nestedPopupOut)) {
    const html = readFileSync(nestedPopupOut, 'utf8').replaceAll('../assets/', './assets/');
    writeFileSync(resolve(DIST_DIR, 'popup.html'), html, 'utf8');
    rmSync(resolve(DIST_DIR, 'popup'), { recursive: true, force: true });
  }
  const nestedOptionsOut = resolve(DIST_DIR, 'options/index.html');
  if (!existsSync(resolve(DIST_DIR, 'options.html')) && existsSync(nestedOptionsOut)) {
    const html = readFileSync(nestedOptionsOut, 'utf8').replaceAll('../assets/', './assets/');
    writeFileSync(resolve(DIST_DIR, 'options.html'), html, 'utf8');
    rmSync(resolve(DIST_DIR, 'options'), { recursive: true, force: true });
  }

  console.log('[ytpp:build] Built UI pages (popup.html, options.html)');
}

async function buildStandaloneScript(entryRelative, fileName, globalName) {
  const entryPath = resolve(ROOT_DIR, entryRelative);
  if (!existsSync(entryPath)) {
    console.warn(`[ytpp:build] Entry ${entryRelative} not found yet; skipping ${fileName}.`);
    return;
  }

  await viteBuild({
    configFile: false,
    root: ROOT_DIR,
    resolve: { alias: sharedAlias },
    build: {
      outDir: DIST_DIR,
      emptyOutDir: false,
      sourcemap: isWatchOrDev,
      minify: isWatchOrDev ? false : 'esbuild',
      target: 'firefox128',
      lib: {
        entry: entryPath,
        name: globalName,
        formats: ['iife'],
        fileName: () => fileName,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          extend: true,
        },
      },
    },
    logLevel: 'warn',
  });

  console.log(`[ytpp:build] Built ${fileName}`);
}

async function main() {
  if (
    !existsSync(resolve(PUBLIC_ICONS_DIR, 'icon-128.png')) ||
    !existsSync(resolve(PUBLIC_ICONS_DIR, 'icon-256.png'))
  ) {
    generateIcons();
  }

  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(DIST_DIR, { recursive: true });

  await buildUiPages();
  await buildStandaloneScript('src/background/index.ts', 'background.js', 'YTPPBackground');
  await buildStandaloneScript(
    'src/content/main-world-bridge.ts',
    'main-world-bridge.js',
    'YTPPMainWorldBridge',
  );
  await buildStandaloneScript('src/content/early.ts', 'early.js', 'YTPPEarly');
  await buildStandaloneScript('src/content/index.ts', 'content.js', 'YTPPContent');

  // Copy icons
  const distIconsDir = resolve(DIST_DIR, 'icons');
  mkdirSync(distIconsDir, { recursive: true });
  cpSync(PUBLIC_ICONS_DIR, distIconsDir, { recursive: true });

  // Write Firefox MV3 manifest.json
  const version = readPackageVersion();
  const manifest = buildManifest({
    version,
    geckoId: process.env.YTPP_GECKO_ID,
    amoChannel: process.env.YTPP_AMO_CHANNEL,
  });
  writeFileSync(resolve(DIST_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(
    `[ytpp:build] Firefox MV3 bundle ready in dist/firefox/ (v${manifest.version}, gecko id: ${manifest.browser_specific_settings.gecko.id})`,
  );
}

main().catch((err) => {
  console.error('[ytpp:build] Build failed:', err);
  process.exitCode = 1;
});
