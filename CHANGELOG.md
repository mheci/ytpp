# Changelog

All notable changes to **YTPP — Prism for YouTube** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.1.0] - 2026-12-11

### Added
- **Brand Identity — YTPP — Prism for YouTube**: Bespoke obsidian-and-prism SVG/PNG icon set (`16`–`256` px), studio hero banner (`assets/brand-banner.svg`), pure-SVG `BrandMark` component, and prism gradient accents across Popup & Dashboard.
- **Playback Quality Lock (`world: "MAIN"` + ISOLATED controller)**:
  - Lock target playback quality (`8K` / `4K` / `1440p` / `1080p` / `720p` / `480p` / `360p` / `240p` / `144p` / `Auto`) with `nearest-lower` or `nearest-higher` fallback strategies.
  - Anti-downgrade ABR re-locking, manual YouTube gear-menu override respect, paygated-only stream filtering, and per-channel quality overrides.
- **Video Codec Lock (`MediaSource.isTypeSupported`, `canPlayType`, `MediaCapabilities.decodingInfo`)**:
  - One-click presets (`Auto`, `Force H.264`, `Prefer VP9`, `Prefer AV1`, `Custom`) plus granular `Block AV1`, `Block VP9`, `Block H.264`, `Block 60fps/HFR`, and `Block HDR` toggles.
  - Built-in playback safety guard preventing all 3 video codecs from being blocked simultaneously; audio streams are never blocked.
- **Live Stream Telemetry Pill & Command Palette Integration**: Active resolution, FPS, video/audio codec, and HDR badge in Popup plus Quality & Codec quick presets in the `Alt+K` Spotlight Command Palette.
- **Production GitHub & Mozilla AMO CI/CD**:
  - `.github/workflows/ci.yml` (Node 22/24 matrix, strict typecheck, Vitest, static security gate, unlisted + listed `web-ext lint`, artifact packaging).
  - `.github/workflows/release-amo.yml` (tag/dispatch AMO signing for `unlisted` & `listed` channels, GitHub Release publishing with `.xpi`/`.zip`/source archive/`SHA256SUMS.txt`, and automatic `updates.json` self-hosted update manifest publishing).
  - `scripts/package-source.mjs`, `scripts/generate-updates-json.mjs`, `BUILD_FOR_AMO_REVIEWERS.md`, `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `updates.json`, and Dependabot/Issue/PR templates.

## [1.0.0] - 2026-12-11

### Added
- **Session History, Watch Analytics & Smart Resume**: Extension-origin IndexedDB (`ytpp_history_db`), accurate active watch-time tracking with merged watched intervals, Smart Resume Shadow DOM prompt (`R` resume, `S` restart, `Esc` dismiss, rewind buffer, auto-resume), timestamped bookmarks, 14/30-day SVG analytics charts, JSON/CSV export & validated import.
- **Privacy-Preserving SponsorBlock Integration**: 4-character SHA-256 hash-prefix k-anonymity lookup, all 11 categories and 5 action types, auto-skip, auto-mute with mute-state restoration, channel whitelisting, progress bar markers, skip/unskip/vote toast, and interactive segment submission drawer.
- **168-Rule Zero-FOUC Element Controller**: 12 YouTube surface categories, 6 built-in presets + custom presets, Home grid column override, strict CSS selector sanitizer, `1.9 KB` `document_start` CSS injector, and interactive Shadow DOM Visual Element Picker (`Alt+Shift+E`).
- **Power Enhancer Suite**: Precision playback speed (`0.25x`–`4.0x`) with per-channel memory & hold-Space boost, A-B loop controller (`Alt+[/]/\`), native-resolution PNG/WebP screenshot capture, lazy Web Audio Booster (`100%`–`300%`) + Night Mode compressor + Mono downmix, Shorts-to-Watch redirect, Auto-Theater, Disable Autoplay, Single Active Video Tab, Speed-Adjusted Remaining Time, De-Clickbait, and Spotlight Command Palette (`Alt+K`).
- **Firefox MV3 AMO Signing**: Initial signed release (`ytpp-20401696@ytpp.dev`, Mozilla AMO unlisted channel).
