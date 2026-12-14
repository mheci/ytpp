/**
 * Speed-Adjusted Remaining Time indicator next to YouTube's `.ytp-time-display`.
 * Displays exact real-world remaining time (e.g. `• 8:20 left @ 1.5x`) cleanly inline
 * without wrapping or shifting YouTube's chapter title.
 * Strict zero-footprint when OFF.
 */

import { domEl as createEl } from '@shared/dom';
import {
  createYouTubeLifecycleHub,
  formatTimestamp as formatDuration,
  getVideoElement as findPrimaryVideo,
  roundToPrecision,
  type YouTubeLifecycleHub,
} from '@shared/youtube';

export interface RemainingTimeConfig {
  enabled: boolean;
  showAtNormalSpeed?: boolean;
}

/**
 * Compute real-world remaining playback seconds adjusted for `playbackRate`.
 * Returns `null` for livestreams, invalid durations, or invalid playback rates.
 */
export function calculateRealRemainingSeconds(
  currentTime: number,
  duration: number,
  playbackRate: number,
): number | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  if (!Number.isFinite(currentTime) || currentTime < 0) return null;
  if (!Number.isFinite(playbackRate) || playbackRate <= 0) return null;

  const rawRemaining = Math.max(0, duration - currentTime);
  return rawRemaining / playbackRate;
}

/**
 * Format the speed-adjusted remaining time label.
 * Returns `null` when hidden (e.g. at 1.0x if `showAtNormalSpeed` is false, or livestream).
 */
export function formatRemainingTimeLabel(
  currentTime: number,
  duration: number,
  playbackRate: number,
  showAtNormalSpeed = false,
): string | null {
  const realRemaining = calculateRealRemainingSeconds(currentTime, duration, playbackRate);
  if (realRemaining === null) return null;

  const roundedRate = roundToPrecision(playbackRate, 2);
  const isNormalSpeed = Math.abs(roundedRate - 1) < 0.005;

  if (isNormalSpeed && !showAtNormalSpeed) {
    return null;
  }

  const formattedTime = formatDuration(realRemaining);
  if (isNormalSpeed) {
    return ` • ${formattedTime} left`;
  }
  return ` • ${formattedTime} left @ ${roundedRate}x`;
}

const BADGE_CLASS = 'ytpp-remaining-time';

export class RemainingTimeController {
  private config: RemainingTimeConfig;
  private video: HTMLVideoElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private lastRenderMs = 0;
  private listening = false;

  private readonly onUpdate = (): void => {
    const now = Date.now();
    if (now - this.lastRenderMs < 250) return;
    this.lastRenderMs = now;
    this.render();
  };

  private readonly onImmediateUpdate = (): void => {
    this.lastRenderMs = Date.now();
    this.render();
  };

  private readonly onNavigate = (): void => {
    if (!this.config.enabled) return;
    this.attach();
    this.render();
  };

  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  constructor(config: RemainingTimeConfig, lifecycleHub?: YouTubeLifecycleHub) {
    this.config = { ...config };
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  public start(): void {
    this.syncState();
  }

  public updateConfig(next: RemainingTimeConfig): void {
    this.config = { ...next };
    this.syncState();
  }

  private syncState(): void {
    if (!this.config.enabled) {
      if (this.listening) {
        this.unsubscribeNav?.();
        this.unsubscribeNav = null;
        this.listening = false;
      }
      this.detachVideoListeners();
      this.removeBadge();
      return;
    }

    if (!this.listening) {
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      this.listening = true;
    }
    this.attach();
    this.render();
  }

  public attach(videoOverride?: HTMLVideoElement | null): void {
    if (!this.config.enabled) return;
    const video = videoOverride ?? findPrimaryVideo();
    if (video === this.video) return;

    this.detachVideoListeners();
    this.video = video;

    if (this.video) {
      this.video.addEventListener('timeupdate', this.onUpdate);
      this.video.addEventListener('ratechange', this.onImmediateUpdate);
      this.video.addEventListener('durationchange', this.onImmediateUpdate);
      this.video.addEventListener('loadedmetadata', this.onImmediateUpdate);
      this.video.addEventListener('seeked', this.onImmediateUpdate);
    }
  }

  public render(): void {
    if (typeof document === 'undefined') return;
    if (!this.config.enabled) {
      this.removeBadge();
      return;
    }

    if (!this.video || !this.video.isConnected) {
      this.attach();
    }
    if (!this.video) return;

    const isLive = Boolean(document.querySelector('.ytp-live'));
    if (isLive) {
      this.removeBadge();
      return;
    }

    const label = formatRemainingTimeLabel(
      this.video.currentTime,
      this.video.duration,
      this.video.playbackRate,
      Boolean(this.config.showAtNormalSpeed),
    );

    if (!label) {
      if (this.badgeEl) {
        this.badgeEl.style.display = 'none';
      }
      return;
    }

    const badge = this.ensureBadgeElement();
    if (!badge) return;

    badge.style.display = 'inline-flex';
    if (badge.textContent !== label) {
      badge.textContent = label;
    }
  }

  private ensureBadgeElement(): HTMLSpanElement | null {
    if (this.badgeEl && this.badgeEl.isConnected) {
      return this.badgeEl;
    }

    const timeDisplay = document.querySelector<HTMLElement>('.ytp-time-display');
    if (!timeDisplay || !timeDisplay.parentElement) {
      return null;
    }

    const existing = timeDisplay.parentElement.querySelector<HTMLSpanElement>(`.${BADGE_CLASS}`);
    if (existing) {
      this.badgeEl = existing;
      return existing;
    }

    const badge = createEl('span', {
      className: BADGE_CLASS,
      'data-ytpp-remaining-time': 'true',
    });
    badge.style.display = 'inline-flex';
    badge.style.alignItems = 'center';
    badge.style.whiteSpace = 'nowrap';
    badge.style.marginLeft = '6px';
    badge.style.fontSize = '12px';
    badge.style.lineHeight = '1';
    badge.style.opacity = '0.85';
    badge.style.fontVariantNumeric = 'tabular-nums';
    badge.style.pointerEvents = 'none';
    badge.style.userSelect = 'none';
    badge.style.verticalAlign = 'middle';
    badge.style.color = 'inherit';

    timeDisplay.insertAdjacentElement('afterend', badge);
    this.badgeEl = badge;
    return badge;
  }

  private removeBadge(): void {
    if (this.badgeEl) {
      this.badgeEl.remove();
      this.badgeEl = null;
    } else if (typeof document !== 'undefined') {
      document.querySelector(`.${BADGE_CLASS}`)?.remove();
    }
  }

  private detachVideoListeners(): void {
    if (!this.video) return;
    this.video.removeEventListener('timeupdate', this.onUpdate);
    this.video.removeEventListener('ratechange', this.onImmediateUpdate);
    this.video.removeEventListener('durationchange', this.onImmediateUpdate);
    this.video.removeEventListener('loadedmetadata', this.onImmediateUpdate);
    this.video.removeEventListener('seeked', this.onImmediateUpdate);
    this.video = null;
  }

  public destroy(): void {
    if (this.listening) {
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.detachVideoListeners();
    this.removeBadge();
  }
}
