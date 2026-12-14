# Changelog

All notable changes to **YTPP - Prism for YouTube** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [2.2.1] - 2026-12-14

### Changed
- **Extension Name Simplified to `YTPP`**: Updated manifest `name`, `action.default_title`, popup/dashboard page titles, About card, and release title to `YTPP`.
- **Architecture Deepening (Pass 2)**:
  - Unified the ISOLATED <-> MAIN cross-world bridge (`src/shared/bridge.ts`) with zero `@features/*` imports, routing `early.ts`, `QualityCodecController`, and `main-world-runtime.ts` through one `CrossWorldTransport` seam and fixing `targetQuality: 'auto'` active-feature predicate drift.
  - Deepened `YouTubeLifecycleHub` (`src/shared/youtube.ts`) with lazy navigation/video observers and routed all 10 content controllers through one shared hub.
  - Consolidated codec preset expansion, the all-3-codec safety guard, and quality lock transitions into `src/shared/playback-policy.ts`, and extracted the Spotlight Command Palette catalog into `src/features/enhancer/palette-commands.ts`.
  - Removed shallow `src/features/enhancer/utils.ts` pass-throughs, duplicate SponsorBlock transport in `src/content/index.ts`, and orphaned `src/features/creative/av-lab.ts`.

### Chore
- **Renovate Auto-Merge**: Replaced `.github/dependabot.yml` with `renovate.json` configured for grouped non-major auto-merge with a 3-day release cooldown.

## [2.2.0] - 2026-12-12

### Fixed
- **Reliable Cross-Tab Volume & Audio Boost (`0%-300%`)**: Extended the popup and dashboard volume sliders to start at `0%` (instead of clamping the slider floor at `100%`), serialized `UI_SET_AUDIO` updates in `src/background/index.ts`, broadcast updated audio settings across all open YouTube tabs, and hardened `AudioEnhancerController` against YouTube playback/SPA/AudioContext resets.

### Changed
- **Architecture Deepening**:
  - Unified the Shadow DOM overlay and theme host in `src/shared/dom.ts` and removed duplicate `src/features/sponsorblock/dom-utils.ts`.
  - Collapsed the cross-world MAIN/ISOLATED bridge, kill-switch, and pre-boot channel into `src/shared/bridge.ts` (fixing `early.ts` `disableAutoplay` drift).
  - Unified `resolveEffectiveSettings()`, `areAllFeaturesOff()`, and injectable `StorageAdapter`/`SettingsStore` in `src/shared/storage.ts`.
  - Consolidated YouTube SPA lifecycle (`createYouTubeLifecycleHub()`) and metadata extractors in `src/shared/youtube.ts`.
  - Added injectable `MessageTransport` and built-in IPC timeouts in `src/shared/messages.ts`, and extracted feature-owned background handlers for Elements and Feed Filters.

### Added
- **Creative AV Lab (`src/features/creative/av-lab.ts`)**: Added AV Lab creative utilities and expanded unit test coverage across shared modules and audio/wiring flows.

### Chore
- **Typography Cleanup**: Removed all em-dash characters across source, UI, tests, scripts, workflows, and documentation.

## [2.1.0] - 2026-12-11

### Changed
- **Full Brand & Design System Transition - `YTPP - Nothing (YT)`**:
  - Replaced gradient accents with pure `#000000` OLED black dark mode (`#f4f4f2` chalk light mode), `#111111` `20px`-radius widget surfaces, `999px` capsule buttons/tabs/toggles, wide-tracked uppercase monospace headers, dot-matrix accents, stark `#ffffff`/`#000000` high-contrast active states, and a single signature `#d71921` Nothing Red indicator dot.
  - Regenerated bespoke dot-matrix play-triangle icons (`public/icons/icon.svg` + `icon-{16,32,48,96,128,256}.png`) and OLED hero banner (`assets/brand-banner.svg`).
  - Unified every Shadow DOM in-page overlay (`ResumePrompt`, `SponsorBlock` toast/pills/drawer, `Enhancer` toasts/Command Palette/Bookmarks/A-B Loop/Speed/Wheel HUD, and `ElementPicker`) to match the monochrome **Nothing (YT)** design language while keeping all v2.0.0/v2.0.1 zero-footprint, `pointer-events: none`, and `400×560` Firefox cold-open guarantees intact.

## [2.0.1] - 2026-12-11

### Fixed
- **Firefox First-Click Slim-Line Popup Collapse**: Set explicit intrinsic dimensions (`400px × 560px`) synchronously on `html.ytpp-popup-html` and `body.ytpp-popup-body` before module scripts execute, and removed desktop `@media (max-width: 410px)` overrides that caused Firefox's cold-open XUL `<panel>` measurement to collapse to a ~2px line on first click per tab.
- **Non-Blocking Popup Tab IPC**: Added a `1200ms` timeout guard around `sendTabMessage` calls in `fetchActiveTabContext()` and decoupled `PopupApp` initial loads so settings render immediately even if a cold or restricted tab is slow to respond, backed by a clean Preact error boundary.

## [2.0.0] - 2026-12-11

### Changed (Breaking / Overhaul)
- **Strict All-Features-OFF Default (`SETTINGS_SCHEMA_VERSION = 2`)**: Fresh installations start with every single feature module and standalone toggle strictly OFF (`enabled: false` / `'auto'` / `'none'` / `0` / `[]`) while the extension master power switch is ready (`enabled: true`). YouTube renders 100% untouched - zero injected `<style>` tags, zero DOM nodes, zero observers, zero `localStorage` writes, and zero background API calls - until you opt into the specific modules you want.
- **Complete "Obsidian Precision" UI Redesign (`src/ui/`)**:
  - Disciplined dark (`#0b0c10` / `#13151c`) and light (`#f5f6f8` / `#ffffff`) design system with a single consistent crimson accent (`#ff2d46`) for all active toggles/tabs/CTAs, emerald strictly for live status/saved metrics, and amber strictly for warnings.
  - Eliminated Popup dead space and awkward scrollbar overflow (`400px` precision flex layout, uniform 3×2 action grid, single clean telemetry strip with zero duplicate HDR labels, and subtle "All features are OFF by default" onboarding callout).
  - Promoted **Feed Content Filters** to its own dedicated Dashboard view (7 focused views total: `Overview`, `History`, `SponsorBlock`, `Elements`, `Feed Filters`, `Playback & Guards`, `Backup & Privacy`), removed duplicate theme switcher, fixed the Elements preset grid to a symmetrical 3×2 layout, added an **Overview Module Power Grid** and **"Turn Off All Features"** action, and added responsive narrow-window collapse (`<= 880px`).
- **In-Page YouTube Rendering Overhaul**:
  - Fixed Return YouTube Dislike button width clipping (`data-ytpp-ryd-btn="true"` auto-width) and zero-shift ratio bar placement.
  - Fixed Player Control Bar `.ytp-right-controls` geometry, Speed-Adjusted Remaining Time single-line alignment, SponsorBlock `pointer-events: none` progress bar overlay, and Shadow DOM host `pointer-events: none` across all player overlays (`ResumePrompt`, `SponsorBlock`, `Enhancer` toasts/pills, and `ElementPicker`).
  - Hardened Element Controller catalog selectors to prevent unintended layout breaks.

## [1.2.0] - 2026-12-11

### Added
- **Audio & Visual Playback Guards Engine** (all enabled by default, hardened with native `#movie_player` preference wrappers, individually toggleable in Popup, Dashboard, and `Alt+K` Command Palette):
  - **Block Stable Volume**: Wraps `setDrcUserPreference(0)` + `yt-player-drc`, player DRC APIs, and DRC audio track avoidance to preserve unmodified dynamic range.
  - **Block Ambient Mode**: Disables YouTube's cinematic glow at `document_start` CSS (`#ytpp-ambient-guard`), wraps `updateCinematicSettings`, strips `ambient-mode-enabled` via targeted `MutationObserver`, and disables `yt-player-cinematic-lighting` to eliminate background GPU canvas overhead.
  - **Block Voice Boost**: Wraps `setVoiceBoostUserPreference(0)` + `yt-player-voice-boost` and player audio effect APIs so dialogue and music remain uncolored.
  - **Block Auto-Dubbed Videos (Force Original Audio)**: Closure-safe audio track classifier detects multilingual AI auto-dubbed tracks (`dubbed-auto` / `isAutoDubbed` / localized labels) and automatically switches back to the creator's Original audio track (`audioIsOriginal`, `acont=original`, `.4`, `setAudioTrack` / `setAudioTrackById` fallback), respecting manual gear-menu overrides with optional Shadow DOM toast and `Original Audio` Popup telemetry badge.
- **Return YouTube Dislike (RYD) Integration** (`src/features/ryd/`):
  - Background-proxied API client (`https://returnyoutubedislikeapi.com/votes`) with 6-hour 250-entry LRU cache and request deduplication.
  - Injects compact dislike counts (`1.2K`, `45K`) into the visible Watch dislike button (skipping `.ytp-fullscreen-quick-actions`) plus an optional Like/Dislike ratio bar with exact percentage tooltip.
- **Feed Content Filters Suite** (`src/features/feed-filters/`):
  - Zero-thrash `rAF`/throttled card scanner filtering Home, Search, Subscriptions, and Watch sidebar cards by **Blocked Channels** (permanent or 7d/30d snooze, plus 1-click **Block Ch** in Popup), **Blocked Title Keywords** (substring or ReDoS-safe `/pattern/i`), **Auto-Dubbed Cards**, **Live Streams**, **Premieres**, **Mixes/Radios**, **Watched Cards** (hide or dim), **Min Views**, and **Max Age (days)**.
- **Mouse-Wheel Player Controls, Privacy Link Hygiene & Playback QoL**:
  - Delegated `wheel` controls over `#movie_player` (Volume), `.ytp-progress-bar-container` (Seek), and `Shift+Wheel` (Speed) with Shadow DOM HUD pill.
  - Privacy Link Hygiene unwrapping `/redirect?q=...` links (blocking `javascript:`/`data:`), stripping tracking params (`si`, `feature`, `pp`, `utm_*`, `gclid`, `fbclid`) on anchors and `copy` clipboard events.
  - Playback QoL: safe Auto-Confirm `"Continue watching?"` dialog (skipping destructive verbs), Pause Auto-Rewind, Auto-Exit Fullscreen on end, Auto-Pause on Tab Hide (+ optional Auto-Resume), Channel Default Landing Tab (`videos`/`shorts`/`streams`/`playlists`), Frame Stepper (`Alt+,` / `Alt+.`), and Instant Replay (`Alt+J`).
- **8 New Element Controller Rules** (now **176 rules** across 12 categories):
  - `home_auto_dubbed_videos`, `watch_auto_dubbed_badge`, `header_static_non_sticky`, `home_unclamp_titles`, `player_gradient_vignette`, `player_double_tap_overlay`, `watch_ai_ask_button`, `watch_ai_summaries_shelf`.
- **Emergency Kill-Switch (`?ytpp=off` / `?ytpp=on`)**: Session-scoped URL bypass across `main-world-bridge.js`, `early.js`, and `content.js` for effortless troubleshooting.

## [1.1.0] - 2026-12-11

### Added
- **Brand Identity - YTPP - Prism for YouTube**: Bespoke obsidian-and-prism SVG/PNG icon set (`16`–`256` px), studio hero banner (`assets/brand-banner.svg`), pure-SVG `BrandMark` component, and prism gradient accents across Popup & Dashboard.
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
