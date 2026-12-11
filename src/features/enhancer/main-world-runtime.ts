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
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  YTPP_QC_MEDIA_INFO_EVENT,
  YTPP_QC_QUERY_MEDIA_EVENT,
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
  addEventListener: HTMLElement['addEventListener'];
  removeEventListener: HTMLElement['removeEventListener'];
}

export interface MainWorldBridgeHandle {
  getConfig: () => QualityCodecBridgeConfig | null;
  applyQualityNow: () => VideoQualityLevel | null;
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
  let lastManualMenuClickMs = 0;
  let applyingInternalQuality = false;
  let retryTimer: number | null = null;
  let retryCount = 0;

  const getCodecConfig = (): CodecLockSettings => config?.codec ?? DEFAULT_CODEC_SETTINGS;
  const getQualityConfig = (): QualityLockSettings => config?.quality ?? DEFAULT_QUALITY_SETTINGS;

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
      }
      scheduleQualityLock(true);
    }
  };

  const detachPlayerListeners = (): void => {
    if (!attachedPlayer) return;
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
    }

    try {
      player.addEventListener('onPlaybackQualityChange', onPlaybackQualityChange as EventListener);
      player.addEventListener('onStateChange', onStateChange as EventListener);
    } catch {
      // ignore
    }
  };

  // Detect manual quality selection clicks inside `.ytp-settings-menu`
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('.ytp-settings-menu, .ytp-quality-menu')) {
      lastManualMenuClickMs = Date.now();
    }
  };

  const onNavigate = (): void => {
    const player = findMoviePlayer();
    const vid = getCurrentVideoId(player);
    if (vid !== currentVideoId) {
      currentVideoId = vid;
      manualOverrideActive = false;
    }
    attachPlayerListeners();
    scheduleQualityLock(true);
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
    }

    return parsePlayerMediaInfo({
      stats,
      qualityLevel,
      qualityLabel,
      availableLevels,
      videoWidth: video?.videoWidth,
      videoHeight: video?.videoHeight,
    });
  };

  const onConfigEvent = (event: Event): void => {
    const detail = (event as CustomEvent<unknown>).detail;
    const raw = typeof detail === 'string' ? detail : null;
    const validated = parseBridgeConfig(raw);
    if (!validated) return;

    const prevTarget = config?.resolvedTargetQuality;
    const prevEnabled = config?.quality.enabled;
    config = validated;

    // Reset manual override if user explicitly changed quality lock settings via YTPP
    if (
      validated.resolvedTargetQuality !== prevTarget ||
      validated.quality.enabled !== prevEnabled
    ) {
      manualOverrideActive = false;
    }

    // Ensure codec blocks compute cleanly (warm/validate)
    resolveCodecBlocks(validated.codec);

    attachPlayerListeners();
    if (validated.quality.enabled) {
      scheduleQualityLock(true);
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
    attachPlayerListeners();
    scheduleQualityLock(true);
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
    getMediaInfo,
    destroy: () => {
      clearRetryTimer();
      detachPlayerListeners();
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
