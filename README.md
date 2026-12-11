<p align="center">
  <img src="assets/brand-banner.svg" alt="YTPP — Nothing (YT): Zero-Footprint YouTube Control for Firefox MV3" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/mheci/ytpp/actions/workflows/ci.yml">
    <img src="https://github.com/mheci/ytpp/actions/workflows/ci.yml/badge.svg" alt="CI Status" />
  </a>
  <a href="https://github.com/mheci/ytpp/releases">
    <img src="https://img.shields.io/badge/version-2.1.0-d71921?style=flat" alt="Version 2.1.0" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-111111?style=flat" alt="MIT License" />
  </a>
  <img src="https://img.shields.io/badge/Firefox-MV3%20(128%2B)-000000?style=flat" alt="Firefox MV3 128+" />
  <img src="https://img.shields.io/badge/telemetry-none-111111?style=flat" alt="Zero Telemetry" />
</p>

**YTPP — Nothing (YT)** is a privacy-first, Firefox-native Manifest V3 WebExtension styled in a stark pure-OLED monochrome + dot-matrix aesthetic that transforms YouTube into a fast, distraction-free, high-signal workspace.

> **Zero-Footprint Philosophy**: Every feature module starts **strictly OFF by default** (`0` injected `<style>` tags, `0` DOM mutations, `0` background API calls). Enable only the exact controls you want from the Popup or full-page **Nothing (YT)** Dashboard.

---

## Core Features

### 1. Audio & Visual Playback Guards *(New in v1.2.0)*
- **Block Stable Volume**: Disables YouTube's dynamic volume compression (`yt-player-drc`, player DRC APIs, and DRC audio tracks) to preserve natural dynamic range.
- **Block Ambient Mode**: Disables YouTube's cinematic glow at `document_start` CSS and player engine level to eliminate background GPU canvas overhead.
- **Block Voice Boost**: Disables YouTube's speech/voice boost audio filter so dialogue and music remain uncolored.
- **Block Auto-Dubbed Videos (Force Original Audio)**: Automatically detects multilingual AI auto-dubbed audio tracks and switches playback back to the creator's **Original** audio track (while respecting manual track changes in YouTube's gear menu), with live `Original Audio` telemetry and optional toast notifications.

### 2. Lock-In Playback Quality & Video Codec Control
- **True `world: "MAIN"` `document_start` Codec Interception**: Wraps `MediaSource.isTypeSupported`, `HTMLMediaElement.prototype.canPlayType`, and `navigator.mediaCapabilities.decodingInfo` before YouTube initializes — enabling reliable **Force H.264**, **Prefer VP9**, **Prefer AV1**, **Block 60fps/HFR**, and **Block HDR** rules without ever blocking audio or bricking playback (built-in 3-codec safety guard).
- **Strict Playback Quality Lock**: Lock `8K` / `4K` / `1440p` / `1080p` / `720p` / `480p` / `360p` with configurable `nearest-lower` or `nearest-higher` fallback, anti-downgrade ABR protection, manual YouTube gear-menu override respect, paygated-only stream skipping, and per-channel quality overrides.
- **Live Stream Telemetry**: View active resolution, FPS, video/audio codec (`AV1` / `VP9` / `H.264` • `Opus` / `AAC`), `HDR`, and `Original Audio` badges directly in the Popup.

### 3. Session History, Watch Analytics & Smart Resume
- **Extension-Origin IndexedDB (`ytpp_history_db`)**: Watch history persists inside extension storage so clearing YouTube site data never erases your progress.
- **Exact Active Watch Time & Merged Coverage**: Tracks real active playback seconds (ignoring pauses, buffering, seeks, and ads) and merges `[start, end]` intervals so rewinds never inflate completion %.
- **Smart Resume Prompt**: Returns you to unfinished videos with a glassmorphic Shadow DOM card showing stopped timestamp, progress bar, relative time, configurable rewind buffer (0–5s), hotkeys (`R` resume, `S` restart, `Esc` dismiss), and optional Auto-Resume.
- **Bookmarks & Analytics**: Timestamped notes (`Alt+B`), per-video watch sessions, 14/30-day pure-SVG watch charts, top channels breakdown, and JSON/CSV export & validated import.

### 4. Privacy-Preserving SponsorBlock Integration
- **k-Anonymity Hash-Prefix Lookups**: Computes SHA-256 of the video ID locally and sends only the **first 4 hex characters** (`GET /api/skipSegments/{prefix}`), filtering exact matches client-side so plaintext video IDs are never transmitted on lookup.
- **All 11 Categories & 5 Action Types**: Per-category policies (`auto-skip`, `manual-skip`, `show-only`, `ignore`), auto-mute with exact prior mute-state restoration, channel whitelisting, color-coded progress bar markers, skip/unskip/vote toast, Jump-to-Highlight, and an in-player Segment Submission Drawer.

### 5. 176-Rule Zero-FOUC Element Controller & Feed Content Filters
- **176 Resilient YouTube Rules** across 12 surfaces (`header`, `sidebar`, `home`, `player`, `watch_info`, `comments`, `watch_sidebar`, `shorts`, `search`, `channel`, `subscriptions`, `popups`), including Auto-Dubbed feed/badge hiding, static non-sticky header, unclamped titles, AI Ask/Summaries hiding, and custom Home grid columns.
- **Feed Content Filters Suite**: Filter video cards across feeds by **Blocked Channels** (permanent or 7d/30d snooze + 1-click Popup block), **Blocked Keywords**, **Auto-Dubbed**, **Live Streams**, **Premieres**, **Mixes**, **Watched Cards** (hide/dim), **Min Views**, and **Max Age**.
- **Built-in & Custom Presets**: `Default`, `Clean Focus`, `Zen Study`, `No Shorts`, `Minimal Player`, and `Theater Cinema`.
- **~2.8 KB Zero-FOUC `document_start` Injector**: Injects cached compiled CSS directly onto `document.documentElement` in a single `storage.local` IPC before first paint.
- **Interactive Visual Element Picker (`Alt+Shift+E`)**: Hover, step parent/child, click to hide with resilient selectors, and undo with `Ctrl+Z`.

### 6. Return YouTube Dislike, Mouse-Wheel Controls & Power Enhancer Suite
- **Return YouTube Dislike (RYD)**: Restores dislike counts (`1.2K`, `45K`) and an optional Like/Dislike ratio bar via a 6-hour cached background proxy (`returnyoutubedislikeapi.com`).
- **Mouse-Wheel Player Controls**: Scroll over the player for Volume, over the scrubber bar for Seek, and `Shift+Wheel` for Playback Speed with crisp Shadow DOM HUD pills.
- **Privacy Link Hygiene**: Unwraps YouTube `/redirect?q=...` links safely and strips tracking params (`si`, `feature`, `pp`, `utm_*`, `gclid`, `fbclid`) on links and clipboard copy.
- **Playback QoL**: Auto-Confirm `"Continue watching?"` (with destructive-action safety guard), Pause Auto-Rewind, Auto-Exit Fullscreen on end, Auto-Pause on Tab Hide (+ optional Auto-Resume), Channel Default Landing Tab, Frame Stepper (`Alt+,` / `Alt+.`), Instant Replay (`Alt+J`), and `?ytpp=off` / `?ytpp=on` emergency kill-switch.
- **Speed & Channel Memory**: Precision speed (`0.25x`–`4.0x`), per-channel remembered speed, hold-`Space` boost, and input-safe shortcuts (`[`, `]`, `\`).
- **A-B Loop Controller**: Mark A (`Alt+[`), B (`Alt+]`), clear (`Alt+\`), with progress bar brackets and `±0.5s` nudges.
- **Lossless Frame Screenshot**: Native-resolution PNG/WebP capture to clipboard and/or file download.
- **Lazy Web Audio Booster & Night Mode**: `100%`–`300%` `GainNode`, `DynamicsCompressorNode` loudness normalizer, and mono downmix with zero overhead when off.
- **Workflow Power Tools**: Shorts-to-Watch redirect, Auto-Theater, Auto-Disable Autoplay, Single Active YouTube Tab, Speed-Adjusted Remaining Time, De-Clickbait (title casing + neutral frame thumbnails), PiP toggle, and **Spotlight Command Palette (`Alt+K`)**.

---

## Security & Privacy Architecture

- **Zero `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `dangerouslySetInnerHTML` / `eval` / `new Function`**: Verified automatically by CI security gate and tests.
- **Strict MV3 CSP**: `script-src 'self'; object-src 'none';` — 100% self-contained offline UI with zero external fonts or CDNs.
- **CSS Injection Protection**: Strict selector sanitizer blocks `{`, `}`, `;`, `@import`, `url(`, `expression(`, `javascript:`, and `</style`.
- **Minimal Permissions**: `storage`, `tabs`, `alarms`, `unlimitedStorage`, and host permissions strictly scoped to `https://*.youtube.com/*`, `https://sponsor.ajay.app/*`, and `https://returnyoutubedislikeapi.com/*`.
- **Zero Telemetry**: Declared in `manifest.json` via `data_collection_permissions: { required: ["none"] }`.

---

## Installation

### Signed Release (Recommended)
1. Download the latest signed `ytpp-<version>.xpi` from [GitHub Releases](https://github.com/mheci/ytpp/releases).
2. Drag and drop the `.xpi` file into Firefox (128+) and click **Add**.
3. Self-hosted unlisted releases automatically check `https://raw.githubusercontent.com/mheci/ytpp/main/updates.json` for signed updates.

### Local Development Load in Firefox
```bash
npm ci
npm run build
npm run run:firefox
```
Or open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** → select `dist/firefox/manifest.json`.

---

## Development & Verification Commands

```bash
npm run icons           # Regenerate YTPP Prism SVG + PNG icons (16–256 px)
npm run typecheck       # Strict TypeScript check (noUncheckedIndexedAccess: true)
npm test                # Run full Vitest suite
npm run build           # Build dist/firefox/ (unlisted default, or YTPP_AMO_CHANNEL=listed)
npm run lint:ext        # web-ext lint --self-hosted (unlisted/self-hosted)
npm run lint:ext:listed # web-ext lint (strict AMO listed validation)
npm run package:firefox # Build unsigned dist/artifacts/*.zip
npm run package:source  # Build reproducible AMO reviewer source zip
npm run sign:firefox    # Lint + submit & sign on Mozilla AMO
```

---

## Automated Mozilla AMO Signing & GitHub Actions CI/CD

### Local Signing Setup
1. Generate your **JWT Issuer** (`WEB_EXT_API_KEY`) and **JWT Secret** (`WEB_EXT_API_SECRET`) at [Mozilla Add-ons Developer Hub](https://addons.mozilla.org/developers/addon/api/key/).
2. Copy `.env.example` to `.env` (gitignored — never commit `.env`!) and set:
   ```dotenv
   YTPP_GECKO_ID=ytpp-20401696@ytpp.dev
   WEB_EXT_API_KEY=your_jwt_issuer
   WEB_EXT_API_SECRET=your_jwt_secret
   YTPP_AMO_CHANNEL=unlisted
   ```
3. Build and sign:
   ```bash
   npm run build
   npm run sign:firefox
   ```

### GitHub Actions Release Pipeline (`.github/workflows/release-amo.yml`)
Configure two Repository Secrets and one optional Variable in GitHub Settings → Secrets and variables → Actions:
- Secret `WEB_EXT_API_KEY` — Mozilla AMO JWT Issuer
- Secret `WEB_EXT_API_SECRET` — Mozilla AMO JWT Secret
- Variable `YTPP_GECKO_ID` — `ytpp-20401696@ytpp.dev`

Trigger a release by pushing a matching semver tag (`git tag v1.1.0 && git push origin v1.1.0`) or via **Actions → Release & Sign Firefox Add-on (AMO) → Run workflow** (`channel: unlisted | listed`, `dry_run: true | false`). The workflow automatically:
1. Validates tag == `package.json` version, runs `typecheck`, `vitest`, static security gate, and `web-ext lint`.
2. Packages both the extension `.zip` and clean AMO reviewer source archive (`ytpp-source-vX.Y.Z.zip`).
3. Signs via Mozilla AMO (uploading reviewer source automatically for `listed` submissions).
4. Generates `SHA256SUMS.txt` and publishes a GitHub Release with all artifacts.
5. For `unlisted` releases, updates `updates.json` on `main` with the new version, release URL, and `sha256:` hash for automatic Firefox updates.

---

## Project Structure

```text
├── assets/                   # Brand hero banner (brand-banner.svg)
├── public/icons/             # YTPP Prism SVG & PNG icons (16, 32, 48, 96, 128, 256)
├── scripts/
│   ├── generate-icons.mjs    # Zero-dependency anti-aliased Prism PNG + SVG generator
│   ├── build.mjs             # Multi-entry Vite build -> dist/firefox/
│   ├── package-source.mjs    # Reproducible AMO reviewer source archive builder
│   ├── generate-updates-json.mjs # Firefox self-hosted updates.json updater
│   └── sign-firefox.mjs      # Automated lint + Mozilla AMO signing CLI
├── .github/                  # CI, AMO Release workflow, Dependabot & templates
├── src/
│   ├── manifest.ts           # Firefox MV3 manifest generator (unlisted & listed modes)
│   ├── shared/               # Types, defaults, storage, messaging, safe DOM & YouTube utils
│   ├── features/
│   │   ├── history/          # IndexedDB engine, intervals, watch tracker, resume prompt
│   │   ├── sponsorblock/     # k-anonymity API client, cache, skip/mute engine, overlays
│   │   ├── elements/         # 176-rule catalog, presets, CSS compiler, visual picker
│   │   ├── feed-filters/     # Blocked channels/keywords, view/age/live/dubbed card filters
│   │   ├── ryd/              # Return YouTube Dislike API client, 6h cache & watch UI
│   │   └── enhancer/         # Playback Guards, Quality/Codec Lock, wheel, link hygiene, QoL
│   ├── ui/                   # Preact Popup & Full-Page Options/Analytics Dashboard
│   ├── background/           # Extension background router, IndexedDB & SponsorBlock host
│   └── content/              # main-world-bridge.ts, early.ts (1.9 KB), index.ts
└── tests/                    # Comprehensive Vitest unit, UI & integration suites
```

## License

[MIT](LICENSE)
