/**
 * ISOLATED-World Controller for YTPP Playback Quality Lock & Video Codec Control.
 * - Persists validated config into `localStorage` (`YTPP_BRIDGE_STORAGE_KEY`) for synchronous
 *   document_start bootstrap in `world: "MAIN"`.
 * - Broadcasts live config updates to MAIN world via Firefox Xray-safe string CustomEvents.
 * - Queries live `ActiveMediaStreamInfo` from MAIN world with safe `<video>` fallback.
 */

import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
  createDomCrossWorldTransport,
  hasAnyMainWorldFeatureActive,
  publishBridgeConfig,
  queryBridgeMediaInfo,
  subscribeBridgeGuardNotifications,
  type CrossWorldTransport,
  type GuardNotificationPayload,
} from '@shared/bridge';
import {
  createYouTubeLifecycleHub,
  extractCurrentChannelId,
  getVideoElement as findPrimaryVideo,
  type YouTubeLifecycleHub,
} from '@shared/youtube';
import type { PlaybackGuardsSettings } from './playback-guards-core';
import {
  parsePlayerMediaInfo,
  resolveTargetQualityForChannel,
  type ActiveMediaStreamInfo,
  type CodecLockSettings,
  type QualityLockSettings,
} from './quality-codec-core';
import { showEnhancerToast } from './toast';

export interface QualityCodecControllerConfig {
  quality: QualityLockSettings;
  codec: CodecLockSettings;
  playbackGuards?: PlaybackGuardsSettings;
  disableAutoplay?: boolean;
  transport?: CrossWorldTransport;
  lifecycleHub?: YouTubeLifecycleHub;
}

export class QualityCodecController {
  private quality: QualityLockSettings;
  private codec: CodecLockSettings;
  private playbackGuards: PlaybackGuardsSettings;
  private disableAutoplay: boolean;
  private readonly transport: CrossWorldTransport;
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private lastMediaInfo: ActiveMediaStreamInfo | null = null;
  private channelRetryTimer: number | null = null;
  private destroyed = false;
  private listening = false;
  private hasSyncedActiveConfig = false;
  private unsubscribeNav: (() => void) | null = null;
  private unsubscribeGuard: (() => void) | null = null;
  private pendingQueryCleanups = new Set<() => void>();

  private readonly onNavigate = (): void => {
    this.syncToMainWorld();
    this.scheduleChannelResync();
    void this.queryMediaInfo(250);
  };

  private readonly onGuardNotification = (payload: GuardNotificationPayload): void => {
    if (!this.playbackGuards.showGuardToast) return;
    if (payload.kind === 'auto-dubbed-switched') {
      const targetLabel = payload.toTrackName ? ` (${payload.toTrackName})` : '';
      showEnhancerToast(
        `Switched from Auto-Dubbed to Original audio${targetLabel}`,
        'success',
      );
    }
  };

  constructor(config: QualityCodecControllerConfig) {
    this.quality = this.cloneQuality(config.quality);
    this.codec = { ...config.codec };
    this.playbackGuards = config.playbackGuards
      ? { ...config.playbackGuards }
      : { ...DEFAULT_PLAYBACK_GUARDS_LOCAL };
    this.disableAutoplay = Boolean(config.disableAutoplay);
    this.transport = config.transport ?? createDomCrossWorldTransport();
    this.ownsLifecycleHub = !config.lifecycleHub;
    this.lifecycleHub = config.lifecycleHub ?? createYouTubeLifecycleHub();
  }

  private isAnyFeatureActive(): boolean {
    return hasAnyMainWorldFeatureActive({
      quality: this.quality,
      codec: this.codec,
      playbackGuards: this.playbackGuards,
      disableAutoplay: this.disableAutoplay,
    });
  }

  private syncListeners(): void {
    const needed = this.isAnyFeatureActive();
    if (needed && !this.listening) {
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      this.unsubscribeGuard = subscribeBridgeGuardNotifications(
        this.onGuardNotification,
        this.transport,
      );
      this.listening = true;
    } else if (!needed && this.listening) {
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.unsubscribeGuard?.();
      this.unsubscribeGuard = null;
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
   * Publish validated bridge config via the shared CrossWorldTransport seam.
   * When all bridge features are OFF, removes any stale key and only notifies MAIN
   * world if an active config was previously synced.
   */
  public syncToMainWorld(): void {
    const active = this.isAnyFeatureActive();
    const notifyWhenInactive = !active && this.hasSyncedActiveConfig;
    this.hasSyncedActiveConfig = active;

    const channelId = extractCurrentChannelId();
    const resolvedTargetQuality = resolveTargetQualityForChannel(this.quality, channelId);

    publishBridgeConfig(
      {
        quality: this.cloneQuality(this.quality),
        codec: { ...this.codec },
        playbackGuards: { ...this.playbackGuards },
        disableAutoplay: this.disableAutoplay,
        resolvedTargetQuality,
      },
      this.transport,
      { notifyWhenInactive, syncAmbientCss: false },
    );
  }

  /**
   * Query live `ActiveMediaStreamInfo` from MAIN-world `#movie_player` bridge.
   * Falls back cleanly to `<video>` `videoWidth x videoHeight` if `#movie_player` isn't ready.
   */
  public async queryMediaInfo(timeoutMs = 220): Promise<ActiveMediaStreamInfo | null> {
    if (this.destroyed) {
      return null;
    }

    const { promise, cancel } = queryBridgeMediaInfo(this.transport, timeoutMs);
    this.pendingQueryCleanups.add(cancel);
    try {
      const info = await promise;
      if (info) {
        this.lastMediaInfo = info;
      }
      return info ?? (this.destroyed ? null : this.buildFallbackMediaInfo());
    } finally {
      this.pendingQueryCleanups.delete(cancel);
    }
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
    if (this.listening) {
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.unsubscribeGuard?.();
      this.unsubscribeGuard = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
  }
}
