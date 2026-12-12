/**
 * MAIN-World Runtime for YTPP Playback Quality Lock & Video Codec Control.
 * Loaded at `document_start` in `world: "MAIN"` via `src/content/main-world-bridge.ts`.
 *
 * - Synchronously reads validated codec settings from localStorage BEFORE YouTube's player boots.
 * - Wraps `MediaSource.isTypeSupported`, `HTMLMediaElement.prototype.canPlayType`, and
 *   `navigator.mediaCapabilities.decodingInfo` cleanly with zero overhead when disabled.
 * - Hooks `#movie_player` to enforce locked quality (including anti-ABR downgrade lock)
 *   while respecting user clicks inside `.ytp-settings-menu` when `respectManualOverride` is on.
 * - Responds to `ytpp:qc-query-media` events with live `ActiveMediaStreamInfo`.
 */

import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
  YTPP_AMBIENT_STYLE_ID,
  YTPP_GUARD_EVENT,
  YT_AMBIENT_GUARD_CSS,
  applyYtAutonavStorageGuard,
  applyYtPlayerStorageGuards,
  extractTrackMetadata,
  hasAnyPlaybackGuardEnabled,
  isDisabledUserPrefValue,
  matchesGuardMenuItem,
  selectPreferredAudioTrack,
  type GuardNotificationPayload,
  type PlaybackGuardsSettings,
} from './playback-guards-core';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  YTPP_QC_MEDIA_INFO_EVENT,
  YTPP_QC_QUERY_MEDIA_EVENT,
  hasAnyBridgeFeatureEnabled,
  normalizeQualityLevel,
  parseBridgeConfig,
  parsePlayerMediaInfo,
  resolveCodecBlocks,
  selectBestQualityLevel,
  shouldBlockCodecMime,
  shouldBlockDecodingConfig,
  type ActiveMediaStreamInfo,
  type CodecLockSettings,
  type MediaDecodingConfigurationLike,
  type PlayerQualityDataItem,
  type QualityCodecBridgeConfig,
  type QualityLockSettings,
  type VideoQualityLevel,
} from './quality-codec-core';

export interface YouTubeMoviePlayerLike extends HTMLElement {
  getAvailableQualityLevels?: () => string[];
  getAvailableQualityData?: () => PlayerQualityDataItem[];
  setPlaybackQualityRange?: (min: string, max?: string) => void;
  setPlaybackQuality?: (quality: string) => void;
  getPlaybackQuality?: () => string;
  getPlaybackQualityLabel?: () => string;
  getVideoStats?: () => Record<string, unknown>;
  getVideoData?: () => { video_id?: string };
  setDrcAudioEnabled?: (enabled: boolean) => void;
  setDrcUserPreference?: (pref: number | boolean) => void;
  getDrcUserPreference?: () => unknown;
  setCinematicLightingEnabled?: (enabled: boolean) => void;
  updateCinematicSettings?: (...args: unknown[]) => unknown;
  setVoiceBoostEnabled?: (enabled: boolean) => void;
  setVoiceBoostUserPreference?: (pref: number | boolean) => void;
  getVoiceBoostUserPreference?: () => unknown;
  setOption?: (module: string, option: string, value: unknown) => void;
  setAudioEffect?: (effect: string) => void;
  getAudioTrack?: () => unknown;
  getAvailableAudioTracks?: () => unknown[];
  setAudioTrack?: (track: unknown) => void;
  setAudioTrackById?: (trackId: string) => void;
  setAutonav?: (enabled: boolean) => void;
  setAutonavState?: (state: number) => void;
  addEventListener: HTMLElement['addEventListener'];
  removeEventListener: HTMLElement['removeEventListener'];
}

export interface MainWorldBridgeHandle {
  getConfig: () => QualityCodecBridgeConfig | null;
  applyQualityNow: () => VideoQualityLevel | null;
  enforceGuardsNow: () => void;
  getMediaInfo: () => ActiveMediaStreamInfo;
  destroy: () => void;
}

const DEFAULT_CODEC_SETTINGS: CodecLockSettings = {
  enabled: false,
  preset: 'auto',
  blockAv1: false,
  blockVp9: false,
  blockH264: false,
  block60fps: false,
  blockHdr: false,
};

const DEFAULT_QUALITY_SETTINGS: QualityLockSettings = {
  enabled: false,
  targetQuality: 'auto',
  fallbackStrategy: 'nearest-lower',
  lockAgainstDowngrade: true,
  respectManualOverride: true,
  skipPaygatedOnly: true,
  channelQualities: {},
};

const INIT_FLAG = '__ytppMainWorldQcBridgeInitialized';

function readInitialConfig(): QualityCodecBridgeConfig | null {
  try {
    const raw = window.localStorage.getItem(YTPP_BRIDGE_STORAGE_KEY);
    return parseBridgeConfig(raw);
  } catch {
    return null;
  }
}

function getCurrentVideoId(player: YouTubeMoviePlayerLike | null): string | null {
  try {
    const data = player?.getVideoData?.();
    if (data?.video_id) return data.video_id;
  } catch {
    // fallback to URL
  }
  try {
    const url = new URL(window.location.href);
    const v = url.searchParams.get('v');
    if (v) return v;
    const m = url.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

function findMoviePlayer(): YouTubeMoviePlayerLike | null {
  if (typeof document === 'undefined') return null;
  return (
    document.getElementById('movie_player') ??
    document.querySelector<HTMLElement>('.html5-video-player')
  ) as YouTubeMoviePlayerLike | null;
}

/**
 * Initialize the MAIN-world Quality & Codec bridge.
 * Idempotent per window unless `forceReinit` is passed (for isolated unit tests).
 */
export function initMainWorldQualityCodecBridge(options?: {
  forceReinit?: boolean;
}): MainWorldBridgeHandle {
  const win = window as unknown as Record<string, unknown>;
  if (!options?.forceReinit && win[INIT_FLAG]) {
    const existing = win[INIT_FLAG] as MainWorldBridgeHandle;
    return existing;
  }

  let config: QualityCodecBridgeConfig | null = readInitialConfig();
  let attachedPlayer: YouTubeMoviePlayerLike | null = null;
  let currentVideoId: string | null = null;
  let manualOverrideActive = false;
  let manualAudioOverrideActive = false;
  let lastManualMenuClickMs = 0;
  let applyingInternalQuality = false;
  let retryTimer: number | null = null;
  let retryCount = 0;
  let guardRetryTimer: number | null = null;
  let guardRetryCount = 0;
  let audioTrackOriginalForced = false;
  let lastNotifiedAutoDubVideoId: string | null = null;
  let ambientObserver: MutationObserver | null = null;
  let observedWatchFlexy: Element | null = null;

  interface WrappedPlayerMethods {
    setDrcUserPreference?: (pref: number | boolean) => void;
    setVoiceBoostUserPreference?: (pref: number | boolean) => void;
    updateCinematicSettings?: (...args: unknown[]) => unknown;
  }
  const wrappedPlayers = new WeakMap<YouTubeMoviePlayerLike, WrappedPlayerMethods>();

  const getCodecConfig = (): CodecLockSettings => config?.codec ?? DEFAULT_CODEC_SETTINGS;
  const getQualityConfig = (): QualityLockSettings => config?.quality ?? DEFAULT_QUALITY_SETTINGS;
  const getGuardsConfig = (): PlaybackGuardsSettings =>
    config?.playbackGuards ?? DEFAULT_PLAYBACK_GUARDS_LOCAL;
  const isDisableAutoplayEnabled = (): boolean => Boolean(config?.disableAutoplay);

  const isAnyMainFeatureActive = (): boolean => {
    if (!config) return false;
    return hasAnyBridgeFeatureEnabled(
      config.quality,
      config.codec,
      getGuardsConfig(),
      isDisableAutoplayEnabled(),
    );
  };

  // -------------------------------------------------------------------------
  // 0. Pre-boot Playback Guards (localStorage + instant Ambient Mode CSS)
  // -------------------------------------------------------------------------
  const syncAmbientGuardStyle = (disableAmbientMode: boolean): void => {
    if (typeof document === 'undefined') return;
    const existing = document.getElementById(YTPP_AMBIENT_STYLE_ID);
    if (disableAmbientMode) {
      if (!existing) {
        const style = document.createElement('style');
        style.id = YTPP_AMBIENT_STYLE_ID;
        style.textContent = YT_AMBIENT_GUARD_CSS;
        (document.head ?? document.documentElement)?.appendChild(style);
      }
    } else if (existing) {
      existing.remove();
    }
  };

  const applyPreBootGuards = (): void => {
    const guards = getGuardsConfig();
    const disableAutoplay = isDisableAutoplayEnabled();
    if (hasAnyPlaybackGuardEnabled(guards) || disableAutoplay) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          applyYtPlayerStorageGuards(window.localStorage, guards);
          applyYtAutonavStorageGuard(window.localStorage, disableAutoplay);
        }
      } catch {
        // ignore localStorage access failures
      }
    }
    syncAmbientGuardStyle(guards.disableAmbientMode);
  };

  if (isAnyMainFeatureActive()) {
    applyPreBootGuards();
  }

  // -------------------------------------------------------------------------
  // 1. Synchronous Codec Blocking Hooks (before YouTube player scripts run)
  // -------------------------------------------------------------------------
  const nativeMediaSource = typeof MediaSource !== 'undefined' ? MediaSource : null;
  const origIsTypeSupported = nativeMediaSource?.isTypeSupported
    ? nativeMediaSource.isTypeSupported.bind(nativeMediaSource)
    : null;

  if (nativeMediaSource && origIsTypeSupported) {
    nativeMediaSource.isTypeSupported = function ytppIsTypeSupported(type: string): boolean {
      const codecCfg = getCodecConfig();
      if (codecCfg.enabled && shouldBlockCodecMime(type, codecCfg)) {
        return false;
      }
      return origIsTypeSupported(type);
    };
  }

  const mediaProto =
    typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null;
  const origCanPlayType = mediaProto?.canPlayType ?? null;

  if (mediaProto && origCanPlayType) {
    mediaProto.canPlayType = function ytppCanPlayType(
      this: HTMLMediaElement,
      type: string,
    ): CanPlayTypeResult {
      const codecCfg = getCodecConfig();
      if (codecCfg.enabled && shouldBlockCodecMime(type, codecCfg)) {
        return '';
      }
      return origCanPlayType.call(this, type);
    };
  }

  const mediaCapabilities =
    typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined;
  const origDecodingInfo = mediaCapabilities?.decodingInfo
    ? mediaCapabilities.decodingInfo.bind(mediaCapabilities)
    : null;

  if (mediaCapabilities && origDecodingInfo) {
    mediaCapabilities.decodingInfo = function ytppDecodingInfo(
      decodingConfig: MediaDecodingConfiguration,
    ): Promise<MediaCapabilitiesDecodingInfo> {
      const codecCfg = getCodecConfig();
      if (
        codecCfg.enabled &&
        shouldBlockDecodingConfig(
          decodingConfig as unknown as MediaDecodingConfigurationLike,
          codecCfg,
        )
      ) {
        return Promise.resolve({
          supported: false,
          smooth: false,
          powerEfficient: false,
          keySystemAccess: null,
        } as MediaCapabilitiesDecodingInfo);
      }
      return origDecodingInfo(decodingConfig);
    };
  }

  // -------------------------------------------------------------------------
  // 2. Player Quality Lock Engine
  // -------------------------------------------------------------------------
  const clearRetryTimer = (): void => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const clearGuardRetryTimer = (): void => {
    if (guardRetryTimer !== null) {
      window.clearTimeout(guardRetryTimer);
      guardRetryTimer = null;
    }
  };

  const disableCheckedSettingsMenuItem = (
    guard: 'stableVolume' | 'ambientMode' | 'voiceBoost',
  ): void => {
    if (typeof document === 'undefined') return;
    const items = document.querySelectorAll<HTMLElement>(
      '.ytp-settings-menu .ytp-menuitem[aria-checked="true"]',
    );
    for (const item of items) {
      const label =
        item.querySelector<HTMLElement>('.ytp-menuitem-label')?.textContent ??
        item.getAttribute('aria-label') ??
        item.textContent ??
        '';
      if (matchesGuardMenuItem(label, guard)) {
        try {
          item.click();
        } catch {
          // ignore
        }
      }
    }
  };

  const dispatchGuardEvent = (payload: GuardNotificationPayload): void => {
    try {
      window.dispatchEvent(
        new CustomEvent(YTPP_GUARD_EVENT, {
          detail: JSON.stringify(payload),
        }),
      );
    } catch {
      // ignore
    }
  };

  const stopAmbientObserver = (): void => {
    if (ambientObserver) {
      ambientObserver.disconnect();
      ambientObserver = null;
    }
    observedWatchFlexy = null;
  };

  const syncAmbientFlexyObserver = (disableAmbientMode: boolean): void => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    if (!disableAmbientMode) {
      stopAmbientObserver();
      return;
    }
    const watchFlexy = document.querySelector<HTMLElement & { isCinematicLightingEnabled?: boolean }>(
      'ytd-watch-flexy',
    );
    if (!watchFlexy) return;

    if (watchFlexy.hasAttribute('ambient-mode-enabled')) {
      watchFlexy.removeAttribute('ambient-mode-enabled');
    }
    if ('isCinematicLightingEnabled' in watchFlexy) {
      try {
        watchFlexy.isCinematicLightingEnabled = false;
      } catch {
        // ignore
      }
    }

    if (observedWatchFlexy === watchFlexy && ambientObserver) return;
    stopAmbientObserver();

    observedWatchFlexy = watchFlexy;
    ambientObserver = new MutationObserver(() => {
      if (getGuardsConfig().disableAmbientMode && watchFlexy.hasAttribute('ambient-mode-enabled')) {
        watchFlexy.removeAttribute('ambient-mode-enabled');
      }
    });
    ambientObserver.observe(watchFlexy, {
      attributes: true,
      attributeFilter: ['ambient-mode-enabled'],
    });
  };

  const wrapPlayerGuardMethods = (player: YouTubeMoviePlayerLike): void => {
    if (wrappedPlayers.has(player)) return;
    const originals: WrappedPlayerMethods = {};

    if (typeof player.setDrcUserPreference === 'function') {
      const orig = player.setDrcUserPreference;
      originals.setDrcUserPreference = orig;
      player.setDrcUserPreference = function ytppSetDrcUserPreference(pref: number | boolean): void {
        if (getGuardsConfig().disableStableVolume) {
          return orig.call(this, 0);
        }
        return orig.call(this, pref);
      };
    }

    if (typeof player.setVoiceBoostUserPreference === 'function') {
      const orig = player.setVoiceBoostUserPreference;
      originals.setVoiceBoostUserPreference = orig;
      player.setVoiceBoostUserPreference = function ytppSetVoiceBoostUserPreference(
        pref: number | boolean,
      ): void {
        if (getGuardsConfig().disableVoiceBoost) {
          return orig.call(this, 0);
        }
        return orig.call(this, pref);
      };
    }

    if (typeof player.updateCinematicSettings === 'function') {
      const orig = player.updateCinematicSettings;
      originals.updateCinematicSettings = orig;
      player.updateCinematicSettings = function ytppUpdateCinematicSettings(
        ...args: unknown[]
      ): unknown {
        if (getGuardsConfig().disableAmbientMode) {
          return undefined;
        }
        return orig.apply(this, args);
      };
    }

    wrappedPlayers.set(player, originals);
  };

  const unwrapPlayerGuardMethods = (player: YouTubeMoviePlayerLike | null): void => {
    if (!player) return;
    const originals = wrappedPlayers.get(player);
    if (!originals) return;
    if (originals.setDrcUserPreference) {
      player.setDrcUserPreference = originals.setDrcUserPreference;
    }
    if (originals.setVoiceBoostUserPreference) {
      player.setVoiceBoostUserPreference = originals.setVoiceBoostUserPreference;
    }
    if (originals.updateCinematicSettings) {
      player.updateCinematicSettings = originals.updateCinematicSettings;
    }
    wrappedPlayers.delete(player);
  };

  /**
   * Enforce Stable Volume, Ambient Mode, Voice Boost, and Auto-Dubbed audio guards on `#movie_player`.
   * Returns `true` if audio tracks were already available/checked (no further polling needed).
   */
  const enforceAutoplayGuard = (player: YouTubeMoviePlayerLike | null): void => {
    if (!isDisableAutoplayEnabled() || !player) return;
    try {
      player.setAutonav?.(false);
    } catch {
      // ignore
    }
    try {
      // YouTube autonav state: 1 = OFF, 2 = ON
      player.setAutonavState?.(1);
    } catch {
      // ignore
    }
  };

  const enforceGuardsInternal = (): boolean => {
    const guards = getGuardsConfig();
    const disableAutoplay = isDisableAutoplayEnabled();
    syncAmbientGuardStyle(guards.disableAmbientMode);
    syncAmbientFlexyObserver(guards.disableAmbientMode);

    const player = findMoviePlayer();
    if (disableAutoplay) {
      enforceAutoplayGuard(player);
    }

    if (!hasAnyPlaybackGuardEnabled(guards)) {
      unwrapPlayerGuardMethods(player);
      return Boolean(player) || !disableAutoplay;
    }

    if (!player) return false;

    wrapPlayerGuardMethods(player);

    // 1. Block Stable Volume (DRC)
    if (guards.disableStableVolume) {
      try {
        if (typeof player.setDrcUserPreference === 'function') {
          const currentPref =
            typeof player.getDrcUserPreference === 'function'
              ? player.getDrcUserPreference()
              : 1;
          if (!isDisabledUserPrefValue(currentPref)) {
            player.setDrcUserPreference(0);
          }
        }
      } catch {
        // ignore
      }
      try {
        player.setDrcAudioEnabled?.(false);
      } catch {
        // ignore
      }
      try {
        player.setOption?.('drc', 'enabled', false);
      } catch {
        // ignore
      }
      disableCheckedSettingsMenuItem('stableVolume');
    }

    // 2. Block Ambient Mode (Cinematic Lighting)
    if (guards.disableAmbientMode) {
      try {
        player.setCinematicLightingEnabled?.(false);
      } catch {
        // ignore
      }
      disableCheckedSettingsMenuItem('ambientMode');
    }

    // 3. Block Voice Boost
    if (guards.disableVoiceBoost) {
      try {
        if (typeof player.setVoiceBoostUserPreference === 'function') {
          const currentPref =
            typeof player.getVoiceBoostUserPreference === 'function'
              ? player.getVoiceBoostUserPreference()
              : 1;
          if (!isDisabledUserPrefValue(currentPref)) {
            player.setVoiceBoostUserPreference(0);
          }
        }
      } catch {
        // ignore
      }
      try {
        player.setVoiceBoostEnabled?.(false);
      } catch {
        // ignore
      }
      try {
        player.setOption?.('audio', 'voiceBoost', false);
      } catch {
        // ignore
      }
      try {
        player.setAudioEffect?.('none');
      } catch {
        // ignore
      }
      disableCheckedSettingsMenuItem('voiceBoost');
    }

    // 4. Block Auto-Dubbed Videos (Force Original Audio) & avoid DRC audio track
    if (!guards.blockAutoDubbed && !guards.disableStableVolume) {
      return true;
    }

    if (manualAudioOverrideActive) {
      return true;
    }

    if (typeof player.getAvailableAudioTracks !== 'function') {
      return false;
    }

    let tracks: unknown[] = [];
    let currentTrack: unknown = null;
    try {
      tracks = player.getAvailableAudioTracks() ?? [];
      currentTrack = typeof player.getAudioTrack === 'function' ? player.getAudioTrack() : null;
    } catch {
      return false;
    }

    if (tracks.length === 0) {
      return false;
    }

    const selection = selectPreferredAudioTrack(tracks, currentTrack, {
      blockAutoDubbed: guards.blockAutoDubbed,
      disableStableVolume: guards.disableStableVolume,
    });

    if (
      selection &&
      (typeof player.setAudioTrack === 'function' ||
        (typeof player.setAudioTrackById === 'function' && selection.meta.id))
    ) {
      const fromMeta = currentTrack ? extractTrackMetadata(currentTrack) : null;
      try {
        if (typeof player.setAudioTrack === 'function') {
          player.setAudioTrack(selection.track);
        } else if (typeof player.setAudioTrackById === 'function' && selection.meta.id) {
          player.setAudioTrackById(selection.meta.id);
        }
        if (selection.reason === 'auto-dubbed') {
          audioTrackOriginalForced = true;
          const vid = getCurrentVideoId(player) ?? '__unknown__';
          if (lastNotifiedAutoDubVideoId !== vid) {
            lastNotifiedAutoDubVideoId = vid;
            dispatchGuardEvent({
              kind: 'auto-dubbed-switched',
              fromTrackName: fromMeta?.name || null,
              toTrackName: selection.meta.name || null,
            });
          }
        } else if (selection.reason === 'drc') {
          dispatchGuardEvent({
            kind: 'drc-switched',
            fromTrackName: fromMeta?.name || null,
            toTrackName: selection.meta.name || null,
          });
        }
      } catch {
        // ignore transient player track-switch errors
      }
    }

    return true;
  };

  const enforceGuardsNow = (): void => {
    enforceGuardsInternal();
  };

  const scheduleGuardEnforcement = (resetRetries = false): void => {
    if (resetRetries) guardRetryCount = 0;
    clearGuardRetryTimer();

    const settled = enforceGuardsInternal();
    if (settled) return;

    if (guardRetryCount < 8) {
      guardRetryCount++;
      guardRetryTimer = window.setTimeout(() => {
        guardRetryTimer = null;
        attachPlayerListeners();
        scheduleGuardEnforcement(false);
      }, 450);
    }
  };

  const applyQualityNow = (): VideoQualityLevel | null => {
    const qCfg = getQualityConfig();
    if (!qCfg.enabled) return null;

    const target = config?.resolvedTargetQuality ?? qCfg.targetQuality;
    if (!target || target === 'auto') return null;

    if (qCfg.respectManualOverride && manualOverrideActive) {
      return null;
    }

    const player = findMoviePlayer();
    if (!player || typeof player.getAvailableQualityLevels !== 'function') {
      return null;
    }

    let availableLevels: string[] = [];
    let availableQualityData: PlayerQualityDataItem[] | null = null;
    try {
      availableLevels = player.getAvailableQualityLevels() ?? [];
      if (typeof player.getAvailableQualityData === 'function') {
        availableQualityData = player.getAvailableQualityData() ?? null;
      }
    } catch {
      return null;
    }

    if (availableLevels.length === 0) {
      return null;
    }

    const chosen = selectBestQualityLevel({
      target,
      availableLevels,
      availableQualityData,
      fallbackStrategy: qCfg.fallbackStrategy,
      skipPaygatedOnly: qCfg.skipPaygatedOnly,
    });

    if (!chosen) return null;

    const current = normalizeQualityLevel(
      typeof player.getPlaybackQuality === 'function' ? player.getPlaybackQuality() : null,
    );
    if (current === chosen) {
      return chosen;
    }

    applyingInternalQuality = true;
    try {
      if (typeof player.setPlaybackQualityRange === 'function') {
        player.setPlaybackQualityRange(chosen, chosen);
      }
      if (typeof player.setPlaybackQuality === 'function') {
        player.setPlaybackQuality(chosen);
      }
    } catch {
      // Ignore transient player initialization errors
    } finally {
      window.setTimeout(() => {
        applyingInternalQuality = false;
      }, 200);
    }

    return chosen;
  };

  const scheduleQualityLock = (resetRetries = false): void => {
    if (resetRetries) retryCount = 0;
    clearRetryTimer();

    const applied = applyQualityNow();
    if (applied || !getQualityConfig().enabled) return;

    if (retryCount < 10) {
      retryCount++;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        attachPlayerListeners();
        scheduleQualityLock(false);
      }, 450);
    }
  };

  const onPlaybackQualityChange = (): void => {
    if (applyingInternalQuality) return;
    const qCfg = getQualityConfig();
    if (!qCfg.enabled) return;

    const now = Date.now();
    // User clicked inside YouTube's settings/quality gear menu within the last 3.5 seconds
    if (qCfg.respectManualOverride && now - lastManualMenuClickMs < 3500) {
      manualOverrideActive = true;
      return;
    }

    if (qCfg.lockAgainstDowngrade && !(qCfg.respectManualOverride && manualOverrideActive)) {
      applyQualityNow();
    }
  };

  const onStateChange = (state: unknown): void => {
    // YouTube states: -1 unstarted, 1 playing, 3 buffering, 5 cued
    if (state === 1 || state === 3 || state === 5) {
      const player = findMoviePlayer();
      const vid = getCurrentVideoId(player);
      if (vid && vid !== currentVideoId) {
        currentVideoId = vid;
        manualOverrideActive = false;
        manualAudioOverrideActive = false;
        audioTrackOriginalForced = false;
      }
      scheduleQualityLock(true);
      scheduleGuardEnforcement(true);
    }
  };

  const detachPlayerListeners = (): void => {
    if (!attachedPlayer) return;
    unwrapPlayerGuardMethods(attachedPlayer);
    try {
      attachedPlayer.removeEventListener('onPlaybackQualityChange', onPlaybackQualityChange as EventListener);
      attachedPlayer.removeEventListener('onStateChange', onStateChange as EventListener);
    } catch {
      // ignore
    }
    attachedPlayer = null;
  };

  const attachPlayerListeners = (): void => {
    const player = findMoviePlayer();
    if (!player || player === attachedPlayer) return;

    detachPlayerListeners();
    attachedPlayer = player;

    const vid = getCurrentVideoId(player);
    if (vid && vid !== currentVideoId) {
      currentVideoId = vid;
      manualOverrideActive = false;
      manualAudioOverrideActive = false;
      audioTrackOriginalForced = false;
    }

    try {
      player.addEventListener('onPlaybackQualityChange', onPlaybackQualityChange as EventListener);
      player.addEventListener('onStateChange', onStateChange as EventListener);
    } catch {
      // ignore
    }
  };

  // Detect manual quality / audio track selection clicks inside `.ytp-settings-menu`
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    const settingsMenu = target.closest('.ytp-settings-menu, .ytp-quality-menu');
    if (settingsMenu) {
      lastManualMenuClickMs = Date.now();
      // If user clicks inside an audio track submenu item (isTrusted or explicit manual selection),
      // respect their choice for the remainder of this video!
      const menuItem = target.closest<HTMLElement>('.ytp-menuitem');
      const panelTitle =
        settingsMenu.querySelector<HTMLElement>('.ytp-panel-title')?.textContent ?? '';
      if (
        menuItem &&
        (/audio\s*track|오디오\s*트랙|音轨|音声トラック|pista\s+de\s+audio|piste\s+audio/i.test(
          panelTitle,
        ) ||
          menuItem.getAttribute('role') === 'menuitemradio')
      ) {
        // Only mark manual audio override if panel is audio track menu (not quality/speed)
        if (
          /audio\s*track|오디오\s*트랙|音轨|音声トラック|pista\s+de\s+audio|piste\s+audio/i.test(
            panelTitle,
          ) ||
          /original|dubbed|english|spanish|french|german|japanese|korean|hindi|portuguese/i.test(
            menuItem.textContent ?? '',
          )
        ) {
          manualAudioOverrideActive = true;
        }
      }
    }
  };

  const onNavigate = (): void => {
    const player = findMoviePlayer();
    const vid = getCurrentVideoId(player);
    if (vid !== currentVideoId) {
      currentVideoId = vid;
      manualOverrideActive = false;
      manualAudioOverrideActive = false;
      audioTrackOriginalForced = false;
      clearGuardRetryTimer();
    }
    attachPlayerListeners();
    scheduleQualityLock(true);
    scheduleGuardEnforcement(true);
  };

  // -------------------------------------------------------------------------
  // 3. Telemetry Query & Config Sync Events (MAIN <-> ISOLATED)
  // -------------------------------------------------------------------------
  const getMediaInfo = (): ActiveMediaStreamInfo => {
    const player = findMoviePlayer();
    const video =
      document.querySelector<HTMLVideoElement>('video.html5-main-video') ??
      document.querySelector<HTMLVideoElement>('video');

    let stats: Record<string, unknown> | null = null;
    let qualityLevel: string | null = null;
    let qualityLabel: string | null = null;
    let availableLevels: string[] | null = null;
    let audioTrackName: string | null = null;

    if (player) {
      try {
        stats = typeof player.getVideoStats === 'function' ? player.getVideoStats() : null;
      } catch {
        stats = null;
      }
      try {
        qualityLevel =
          typeof player.getPlaybackQuality === 'function' ? player.getPlaybackQuality() : null;
      } catch {
        qualityLevel = null;
      }
      try {
        qualityLabel =
          typeof player.getPlaybackQualityLabel === 'function'
            ? player.getPlaybackQualityLabel()
            : null;
      } catch {
        qualityLabel = null;
      }
      try {
        availableLevels =
          typeof player.getAvailableQualityLevels === 'function'
            ? player.getAvailableQualityLevels()
            : null;
      } catch {
        availableLevels = null;
      }
      try {
        if (typeof player.getAudioTrack === 'function') {
          const trackMeta = extractTrackMetadata(player.getAudioTrack());
          audioTrackName = trackMeta.name || null;
        }
      } catch {
        audioTrackName = null;
      }
    }

    const guards = getGuardsConfig();
    const baseInfo = parsePlayerMediaInfo({
      stats,
      qualityLevel,
      qualityLabel,
      availableLevels,
      videoWidth: video?.videoWidth,
      videoHeight: video?.videoHeight,
    });

    return {
      ...baseInfo,
      audioTrackName,
      audioTrackOriginalForced,
      stableVolumeDisabled: guards.disableStableVolume,
      ambientModeDisabled: guards.disableAmbientMode,
      voiceBoostDisabled: guards.disableVoiceBoost,
    };
  };

  const onConfigEvent = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    const raw = typeof detail === 'string' ? detail : null;
    const validated = parseBridgeConfig(raw);
    if (!validated) return;

    const prevTarget = config?.resolvedTargetQuality;
    const prevEnabled = config?.quality.enabled;
    const prevAutoDub = config?.playbackGuards?.blockAutoDubbed;
    config = validated;

    // Reset manual override if user explicitly changed quality lock settings via YTPP
    if (
      validated.resolvedTargetQuality !== prevTarget ||
      validated.quality.enabled !== prevEnabled
    ) {
      manualOverrideActive = false;
    }

    // Reset manual audio override if user explicitly re-enabled auto-dub blocking
    if (validated.playbackGuards?.blockAutoDubbed && !prevAutoDub) {
      manualAudioOverrideActive = false;
    }

    // Ensure codec blocks & pre-boot guards sync cleanly
    resolveCodecBlocks(validated.codec);
    applyPreBootGuards();

    if (!isAnyMainFeatureActive()) {
      clearRetryTimer();
      clearGuardRetryTimer();
      stopAmbientObserver();
      detachPlayerListeners();
      syncAmbientGuardStyle(false);
      return;
    }

    attachPlayerListeners();
    if (validated.quality.enabled) {
      scheduleQualityLock(true);
    }
    if (hasAnyPlaybackGuardEnabled(validated.playbackGuards) || isDisableAutoplayEnabled()) {
      scheduleGuardEnforcement(true);
    } else {
      clearGuardRetryTimer();
      stopAmbientObserver();
      unwrapPlayerGuardMethods(findMoviePlayer());
    }
  };

  const onQueryMediaEvent = (event: Event): void => {
    const rawDetail = (event as CustomEvent<unknown>).detail;
    const requestId = typeof rawDetail === 'string' ? rawDetail : undefined;
    const info = getMediaInfo();

    window.dispatchEvent(
      new CustomEvent(YTPP_QC_MEDIA_INFO_EVENT, {
        detail: JSON.stringify({ requestId, info }),
      }),
    );
  };

  const onDomReady = (): void => {
    if (!isAnyMainFeatureActive()) return;
    attachPlayerListeners();
    if (getQualityConfig().enabled) {
      scheduleQualityLock(true);
    }
    if (hasAnyPlaybackGuardEnabled(getGuardsConfig()) || isDisableAutoplayEnabled()) {
      scheduleGuardEnforcement(true);
    }
  };

  window.addEventListener(YTPP_QC_CONFIG_EVENT, onConfigEvent);
  window.addEventListener(YTPP_QC_QUERY_MEDIA_EVENT, onQueryMediaEvent);
  window.addEventListener('yt-navigate-finish', onNavigate);
  window.addEventListener('yt-page-data-updated', onNavigate);
  document.addEventListener('click', onDocumentClick, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  } else {
    onDomReady();
  }

  const handle: MainWorldBridgeHandle = {
    getConfig: () => config,
    applyQualityNow,
    enforceGuardsNow,
    getMediaInfo,
    destroy: () => {
      clearRetryTimer();
      clearGuardRetryTimer();
      stopAmbientObserver();
      detachPlayerListeners();
      syncAmbientGuardStyle(false);
      window.removeEventListener(YTPP_QC_CONFIG_EVENT, onConfigEvent);
      window.removeEventListener(YTPP_QC_QUERY_MEDIA_EVENT, onQueryMediaEvent);
      window.removeEventListener('yt-navigate-finish', onNavigate);
      window.removeEventListener('yt-page-data-updated', onNavigate);
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('DOMContentLoaded', onDomReady);

      if (nativeMediaSource && origIsTypeSupported) {
        nativeMediaSource.isTypeSupported = origIsTypeSupported;
      }
      if (mediaProto && origCanPlayType) {
        mediaProto.canPlayType = origCanPlayType;
      }
      if (mediaCapabilities && origDecodingInfo) {
        mediaCapabilities.decodingInfo = origDecodingInfo;
      }

      if (win[INIT_FLAG] === handle) {
        delete win[INIT_FLAG];
      }
    },
  };

  win[INIT_FLAG] = handle;
  return handle;
}
