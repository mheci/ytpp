/**
 * ISOLATED-World Controller for YTPP Playback Quality Lock & Video Codec Control.
 * - Persists validated config into `localStorage` (`YTPP_BRIDGE_STORAGE_KEY`) for synchronous
 *   document_start bootstrap in `world: "MAIN"`.
 * - Broadcasts live config updates to MAIN world via Firefox Xray-safe string CustomEvents.
 * - Queries live `ActiveMediaStreamInfo` from MAIN world with safe `<video>` fallback.
 */

import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
  YTPP_GUARD_EVENT,
  type GuardNotificationPayload,
  type PlaybackGuardsSettings,
} from './playback-guards-core';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  YTPP_QC_MEDIA_INFO_EVENT,
  YTPP_QC_QUERY_MEDIA_EVENT,
  hasAnyBridgeFeatureEnabled,
  parsePlayerMediaInfo,
  resolveTargetQualityForChannel,
  serializeBridgeConfig,
  type ActiveMediaStreamInfo,
  type CodecLockSettings,
  type QualityCodecBridgeConfig,
  type QualityLockSettings,
} from './quality-codec-core';
import { showEnhancerToast } from './toast';
import { extractCurrentChannelId, findPrimaryVideo } from './utils';

export interface QualityCodecControllerConfig {
  quality: QualityLockSettings;
  codec: CodecLockSettings;
  playbackGuards?: PlaybackGuardsSettings;
  disableAutoplay?: boolean;
}

export class QualityCodecController {
  private quality: QualityLockSettings;
  private codec: CodecLockSettings;
  private playbackGuards: PlaybackGuardsSettings;
  private disableAutoplay: boolean;
  private lastMediaInfo: ActiveMediaStreamInfo | null = null;
  private channelRetryTimer: number | null = null;
  private requestCounter = 0;
  private destroyed = false;
  private listening = false;
  private hasSyncedActiveConfig = false;
  private pendingQueryCleanups = new Set<() => void>();

  private readonly onNavigate = (): void => {
    this.syncToMainWorld();
    this.scheduleChannelResync();
    void this.queryMediaInfo(250);
  };

  private readonly onGuardEvent = (event: Event): void => {
    if (!this.playbackGuards.showGuardToast) return;
    const raw = (event as CustomEvent<unknown>).detail;
    if (typeof raw !== 'string') return;
    try {
      const payload = JSON.parse(raw) as GuardNotificationPayload;
      if (payload?.kind === 'auto-dubbed-switched') {
        const targetLabel = payload.toTrackName ? ` (${payload.toTrackName})` : '';
        showEnhancerToast(
          `Switched from Auto-Dubbed to Original audio${targetLabel}`,
          'success',
        );
      }
    } catch {
      // Ignore malformed page events
    }
  };

  constructor(config: QualityCodecControllerConfig) {
    this.quality = this.cloneQuality(config.quality);
    this.codec = { ...config.codec };
    this.playbackGuards = config.playbackGuards
      ? { ...config.playbackGuards }
      : { ...DEFAULT_PLAYBACK_GUARDS_LOCAL };
    this.disableAutoplay = Boolean(config.disableAutoplay);
  }

  private isAnyFeatureActive(): boolean {
    return hasAnyBridgeFeatureEnabled(
      this.quality,
      this.codec,
      this.playbackGuards,
      this.disableAutoplay,
    );
  }

  private syncListeners(): void {
    if (typeof window === 'undefined') return;
    const needed = this.isAnyFeatureActive();
    if (needed && !this.listening) {
      window.addEventListener('yt-navigate-finish', this.onNavigate);
      window.addEventListener('yt-page-data-updated', this.onNavigate);
      window.addEventListener(YTPP_GUARD_EVENT, this.onGuardEvent);
      this.listening = true;
    } else if (!needed && this.listening) {
      window.removeEventListener('yt-navigate-finish', this.onNavigate);
      window.removeEventListener('yt-page-data-updated', this.onNavigate);
      window.removeEventListener(YTPP_GUARD_EVENT, this.onGuardEvent);
      this.listening = false;
    }
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    this.destroyed = false;
    this.syncListeners();
    this.syncToMainWorld();
    if (this.isAnyFeatureActive()) {
      this.scheduleChannelResync();
      void this.queryMediaInfo(250);
    }
  }

  public getQualitySettings(): QualityLockSettings {
    return this.cloneQuality(this.quality);
  }

  public getCodecSettings(): CodecLockSettings {
    return { ...this.codec };
  }

  public getPlaybackGuardsSettings(): PlaybackGuardsSettings {
    return { ...this.playbackGuards };
  }

  public getCachedMediaInfo(): ActiveMediaStreamInfo | null {
    if (this.lastMediaInfo) return this.lastMediaInfo;
    return this.buildFallbackMediaInfo();
  }

  public updateConfig(next: QualityCodecControllerConfig): void {
    this.quality = this.cloneQuality(next.quality);
    this.codec = { ...next.codec };
    if (next.playbackGuards) {
      this.playbackGuards = { ...next.playbackGuards };
    }
    if (next.disableAutoplay !== undefined) {
      this.disableAutoplay = Boolean(next.disableAutoplay);
    }
    this.syncListeners();
    this.syncToMainWorld();
    if (!this.isAnyFeatureActive() && this.channelRetryTimer !== null) {
      window.clearTimeout(this.channelRetryTimer);
      this.channelRetryTimer = null;
    }
  }

  /**
   * Write validated bridge config to `localStorage` and dispatch live `ytpp:qc-config`
   * event using a primitive JSON string (100% Firefox Xray-vision safe).
   * When all bridge features are OFF, removes any stale `localStorage` key and avoids writing.
   */
  public syncToMainWorld(): void {
    if (typeof window === 'undefined') return;

    const active = this.isAnyFeatureActive();
    if (!active) {
      try {
        if (window.localStorage?.getItem(YTPP_BRIDGE_STORAGE_KEY) !== null) {
          window.localStorage.removeItem(YTPP_BRIDGE_STORAGE_KEY);
        }
      } catch {
        // Ignore storage exceptions
      }
      if (!this.hasSyncedActiveConfig) {
        return;
      }
      this.hasSyncedActiveConfig = false;
    } else {
      this.hasSyncedActiveConfig = true;
    }

    const channelId = extractCurrentChannelId();
    const resolvedTargetQuality = resolveTargetQualityForChannel(this.quality, channelId);

    const bridgeConfig: QualityCodecBridgeConfig = {
      version: 1,
      quality: this.cloneQuality(this.quality),
      codec: { ...this.codec },
      playbackGuards: { ...this.playbackGuards },
      disableAutoplay: this.disableAutoplay,
      resolvedTargetQuality,
    };

    const serialized = serializeBridgeConfig(bridgeConfig);
    if (active) {
      try {
        window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serialized);
      } catch {
        // Ignore storage quota or private-browsing exceptions
      }
    }

    try {
      window.dispatchEvent(
        new CustomEvent(YTPP_QC_CONFIG_EVENT, {
          detail: serialized,
        }),
      );
    } catch {
      // Ignore event dispatch errors in detached documents
    }
  }

  /**
   * Query live `ActiveMediaStreamInfo` from MAIN-world `#movie_player` bridge.
   * Falls back cleanly to `<video>` `videoWidth x videoHeight` if `#movie_player` isn't ready.
   */
  public queryMediaInfo(timeoutMs = 220): Promise<ActiveMediaStreamInfo | null> {
    if (this.destroyed || typeof window === 'undefined') {
      return Promise.resolve(null);
    }

    const reqId = `ytpp_qc_${++this.requestCounter}_${Date.now()}`;

    return new Promise((resolve) => {
      let settled = false;

      const finish = (info: ActiveMediaStreamInfo | null): void => {
        if (settled) return;
        settled = true;
        this.pendingQueryCleanups.delete(cancel);
        if (typeof window !== 'undefined') {
          window.removeEventListener(YTPP_QC_MEDIA_INFO_EVENT, onResponse);
          window.clearTimeout(timer);
        }
        if (info) {
          this.lastMediaInfo = info;
        }
        resolve(info ?? (this.destroyed ? null : this.buildFallbackMediaInfo()));
      };

      const cancel = (): void => {
        finish(null);
      };

      const onResponse = (event: Event): void => {
        const raw = (event as CustomEvent<unknown>).detail;
        if (typeof raw !== 'string') return;
        try {
          const parsed = JSON.parse(raw) as {
            requestId?: string;
            info?: ActiveMediaStreamInfo;
          };
          if (parsed.requestId && parsed.requestId !== reqId) return;
          if (parsed.info && typeof parsed.info === 'object') {
            finish(parsed.info);
          }
        } catch {
          // Ignore malformed page events
        }
      };

      const timer = window.setTimeout(() => {
        finish(null);
      }, timeoutMs);

      this.pendingQueryCleanups.add(cancel);
      window.addEventListener(YTPP_QC_MEDIA_INFO_EVENT, onResponse);

      try {
        window.dispatchEvent(
          new CustomEvent(YTPP_QC_QUERY_MEDIA_EVENT, {
            detail: reqId,
          }),
        );
      } catch {
        finish(null);
      }
    });
  }

  private buildFallbackMediaInfo(): ActiveMediaStreamInfo | null {
    const video = findPrimaryVideo();
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    return parsePlayerMediaInfo({
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
    });
  }

  private scheduleChannelResync(): void {
    if (this.channelRetryTimer !== null) {
      window.clearTimeout(this.channelRetryTimer);
    }
    this.channelRetryTimer = window.setTimeout(() => {
      this.channelRetryTimer = null;
      this.syncToMainWorld();
    }, 850);
  }

  private cloneQuality(q: QualityLockSettings): QualityLockSettings {
    return {
      ...q,
      channelQualities: { ...q.channelQualities },
    };
  }

  public destroy(): void {
    this.destroyed = true;
    for (const cancel of Array.from(this.pendingQueryCleanups)) {
      cancel();
    }
    this.pendingQueryCleanups.clear();

    if (this.channelRetryTimer !== null) {
      window.clearTimeout(this.channelRetryTimer);
      this.channelRetryTimer = null;
    }
    if (typeof window !== 'undefined' && this.listening) {
      window.removeEventListener('yt-navigate-finish', this.onNavigate);
      window.removeEventListener('yt-page-data-updated', this.onNavigate);
      window.removeEventListener(YTPP_GUARD_EVENT, this.onGuardEvent);
      this.listening = false;
    }
  }
}
