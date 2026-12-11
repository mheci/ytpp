# Build Instructions for Mozilla AMO Reviewers

This document describes how to reproducibly build **YTPP — Prism for YouTube** from the submitted source archive (`ytpp-source-v<version>.zip`).

## Build Environment

- **Operating System**: Linux, macOS, or Windows (Ubuntu Linux recommended for CI parity)
- **Node.js**: v22.x LTS (tested on Node 22 and Node 26)
- **npm**: v10+ (bundled with Node.js)

## Reproducible Build Steps

1. Extract the source archive into a clean directory and enter it:
   ```bash
   unzip ytpp-source-v2.0.1.zip -d ytpp-src
   cd ytpp-src
   ```

2. Install exact locked dependencies from `package-lock.json`:
   ```bash
   npm ci
   ```

3. Build the Firefox MV3 extension bundle into `dist/firefox/`:
   - For a **listed** AMO review build (omits `update_url`):
     ```bash
     YTPP_AMO_CHANNEL=listed YTPP_GECKO_ID=ytpp-20401696@ytpp.dev npm run build
     ```
   - For an **unlisted** self-hosted build (includes `update_url`):
     ```bash
     YTPP_AMO_CHANNEL=unlisted YTPP_GECKO_ID=ytpp-20401696@ytpp.dev npm run build
     ```

4. Optionally verify TypeScript types, unit tests, and `web-ext lint`:
   ```bash
   npm run typecheck
   npm test
   npm run lint:ext:listed   # or `npm run lint:ext` for unlisted builds
   ```

## Output Artifacts

The compiled extension directory is written to `dist/firefox/`:
- `dist/firefox/manifest.json` — Generated from `src/manifest.ts`
- `dist/firefox/background.js` — Classic IIFE bundle built from `src/background/index.ts`
- `dist/firefox/main-world-bridge.js` — Classic IIFE MAIN-world bundle built from `src/content/main-world-bridge.ts`
- `dist/firefox/early.js` — Classic IIFE `document_start` bundle built from `src/content/early.ts`
- `dist/firefox/content.js` — Classic IIFE `document_idle` bundle built from `src/content/index.ts`
- `dist/firefox/popup.html` & `dist/firefox/options.html` — Preact UI bundles built from `src/ui/`
- `dist/firefox/icons/` — Generated PNG/SVG icons from `scripts/generate-icons.mjs`

## Security & Code Notes for Reviewers

- **Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `dangerouslySetInnerHTML` / `eval` / `new Function`**: Every injected YouTube UI component uses pure DOM APIs (`createElement`, `createElementNS`, `textContent`) inside Shadow DOM roots. The single `web-ext lint` `UNSAFE_VAR_ASSIGNMENT` warning originates solely from Preact's standard runtime library (`node_modules/preact`), and `dangerouslySetInnerHTML` is never used anywhere in `src/`.
- **MAIN-world Content Script (`main-world-bridge.js`)**: Declared statically in `manifest.json` with `world: "MAIN"` and `run_at: "document_start"`. It wraps only `MediaSource.isTypeSupported`, `HTMLMediaElement.prototype.canPlayType`, and `navigator.mediaCapabilities.decodingInfo` for user-configured codec filtering (AV1/VP9/H.264/60fps/HDR) and calls YouTube's `#movie_player` quality methods when Quality Lock is enabled.
- **Zero Telemetry / Zero External Assets**: All scripts, CSS, and SVG icons are bundled locally. The only non-YouTube host permission is `https://sponsor.ajay.app/*`, accessed via privacy-preserving 4-character SHA-256 hash-prefix lookups (plaintext video IDs are never sent on lookup).
