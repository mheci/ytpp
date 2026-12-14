/**
 * Shorts-to-Watch Redirect & Auto-Preferences (Auto-Theater, Auto-Disable Autoplay,
 * Single Active Video Tab coordination, and Picture-in-Picture quick toggle).
 */

import { showEnhancerToast } from './toast';
import {
  createYouTubeLifecycleHub,
  extractVideoIdLoose as extractVideoIdFromUrl,
  getVideoElement as findPrimaryVideo,
  type YouTubeLifecycleHub,
} from '@shared/youtube';

export type ChannelDefaultTab = 'none' | 'videos' | 'shorts' | 'streams' | 'playlists';

export interface NavigationConfig {
  redirectShortsToWatch: boolean;
  autoTheaterMode: boolean;
  autoDisableAutoplay: boolean;
  singleActiveVideoTab: boolean;
  channelDefaultTab?: ChannelDefaultTab;
}

export interface NavigationHooks {
  onNotifyTabPlaying?: (videoId: string | null) => void;
}

/**
 * Rewrite a YouTube Shorts URL (`/shorts/<id>`) to a standard watch URL (`/watch?v=<id>`),
 * preserving extra query params and hash. Returns `null` if not a redirectable Shorts URL.
 */
export function rewriteShortsToWatchUrl(urlStr: string): string | null {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return null;
  }

  if (!/(?:^|\.)youtube\.com$/i.test(url.hostname)) {
    return null;
  }

  const match = url.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,20})\/?$/);
  if (!match?.[1]) {
    return null;
  }

  const videoId = match[1];
  const next = new URL(url.origin);
  next.pathname = '/watch';
  next.searchParams.set('v', videoId);

  // Preserve extra query params except `v`
  for (const [key, value] of url.searchParams.entries()) {
    if (key !== 'v') {
      next.searchParams.append(key, value);
    }
  }
  if (url.hash) {
    next.hash = url.hash;
  }

  return next.toString();
}

/**
 * Rewrite a YouTube channel root URL (`/@handle`, `/channel/UC...`, `/c/name`, `/user/name`,
 * or `.../featured`) to the configured default landing tab (`/videos`, `/shorts`, `/streams`, `/playlists`).
 * Returns `null` if `defaultTab` is `'none'` or the URL is not a channel landing page.
 */
export function rewriteChannelLandingUrl(
  urlStr: string,
  defaultTab: ChannelDefaultTab = 'none',
): string | null {
  if (defaultTab === 'none') return null;

  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return null;
  }

  if (!/(?:^|\.)youtube\.com$/i.test(url.hostname)) {
    return null;
  }

  // Match channel root or /featured ONLY (do not hijack explicit /videos, /playlists, /about, etc.)
  const match = url.pathname.match(
    /^(\/(?:@[a-zA-Z0-9_.-]+|channel\/[a-zA-Z0-9_-]+|c\/[a-zA-Z0-9_.-]+|user\/[a-zA-Z0-9_.-]+))(?:\/featured)?\/?$/i,
  );
  if (!match?.[1]) {
    return null;
  }

  const next = new URL(url.toString());
  next.pathname = `${match[1]}/${defaultTab}`;
  return next.toString();
}

/**
 * Returns true if the URL is a YouTube watch page.
 */
export function isWatchPageUrl(urlStr: string): boolean {
  try {
    const url = new URL(urlStr);
    return /(?:^|\.)youtube\.com$/i.test(url.hostname) && url.pathname === '/watch' && url.searchParams.has('v');
  } catch {
    return false;
  }
}

/**
 * Toggle Picture-in-Picture mode with graceful fallback message for Firefox if API is absent.
 */
export async function togglePictureInPicture(
  videoOverride?: HTMLVideoElement | null,
): Promise<boolean> {
  const video = videoOverride ?? findPrimaryVideo();
  if (!video) {
    showEnhancerToast('No active video found for Picture-in-Picture', 'warning');
    return false;
  }

  const doc = document as Document & {
    pictureInPictureElement?: Element | null;
    pictureInPictureEnabled?: boolean;
    exitPictureInPicture?: () => Promise<void>;
  };

  const vid = video as HTMLVideoElement & {
    requestPictureInPicture?: () => Promise<unknown>;
  };

  try {
    if (doc.pictureInPictureElement) {
      if (typeof doc.exitPictureInPicture === 'function') {
        await doc.exitPictureInPicture();
        showEnhancerToast('Exited Picture-in-Picture', 'info', 1400);
        return true;
      }
    }

    if (typeof vid.requestPictureInPicture === 'function' && doc.pictureInPictureEnabled !== false) {
      await vid.requestPictureInPicture();
      showEnhancerToast('Picture-in-Picture active', 'success', 1500);
      return true;
    }

    showEnhancerToast(
      'Firefox native PiP: press Ctrl+Shift+] (or click the blue PiP toggle on the video)',
      'info',
      3200,
    );
    return false;
  } catch {
    showEnhancerToast('Could not toggle Picture-in-Picture for this video', 'warning');
    return false;
  }
}

export class NavigationController {
  private config: NavigationConfig;
  private hooks: NavigationHooks;
  private video: HTMLVideoElement | null = null;
  private theaterAppliedForVideoId: string | null = null;
  private redirectedChannelBase: string | null = null;
  private prefRetryTimer: number | null = null;
  private listening = false;
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  private readonly onNavigateStart = (): void => {
    if (this.checkAndRedirectShorts()) return;
    this.checkAndRedirectChannelLanding();
  };

  private readonly onNavigateFinish = (): void => {
    if (this.checkAndRedirectShorts()) return;
    if (this.checkAndRedirectChannelLanding()) return;
    this.attachVideo();
    this.applyWatchPreferences();
    this.schedulePreferenceRetry();
  };

  private readonly onVideoPlay = (): void => {
    if (!this.config.singleActiveVideoTab) return;
    const videoId =
      typeof window !== 'undefined' ? extractVideoIdFromUrl(window.location.href) : null;
    this.hooks.onNotifyTabPlaying?.(videoId);
  };

  constructor(
    config: NavigationConfig,
    hooks: NavigationHooks = {},
    lifecycleHub?: YouTubeLifecycleHub,
  ) {
    this.config = { ...config };
    this.hooks = hooks;
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  private isAnyFeatureActive(): boolean {
    return (
      this.config.redirectShortsToWatch ||
      this.config.autoTheaterMode ||
      this.config.autoDisableAutoplay ||
      this.config.singleActiveVideoTab ||
      (this.config.channelDefaultTab !== undefined && this.config.channelDefaultTab !== 'none')
    );
  }

  private syncListeners(): void {
    if (typeof window === 'undefined') return;
    const needed = this.isAnyFeatureActive();
    if (needed && !this.listening) {
      window.addEventListener('yt-navigate-start', this.onNavigateStart);
      this.unsubscribeNav = this.lifecycleHub.subscribe((_snap, reason) => {
        if (reason === 'popstate') {
          this.onNavigateStart();
        } else if (reason === 'yt-navigate-finish') {
          this.onNavigateFinish();
        }
      });
      this.listening = true;
    } else if (!needed && this.listening) {
      window.removeEventListener('yt-navigate-start', this.onNavigateStart);
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
  }

  private detachVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('play', this.onVideoPlay);
    this.video = null;
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    if (!this.isAnyFeatureActive()) return;

    if (this.checkAndRedirectShorts()) return;
    if (this.checkAndRedirectChannelLanding()) return;

    this.syncListeners();
    if (this.config.singleActiveVideoTab) {
      this.attachVideo();
    }
    if (this.config.autoTheaterMode || this.config.autoDisableAutoplay) {
      this.applyWatchPreferences();
      this.schedulePreferenceRetry();
    }
  }

  public updateConfig(next: NavigationConfig): void {
    this.config = { ...next };
    this.syncListeners();
    if (!this.isAnyFeatureActive()) {
      if (this.prefRetryTimer !== null) {
        window.clearTimeout(this.prefRetryTimer);
        this.prefRetryTimer = null;
      }
      this.detachVideo();
      return;
    }
    if (this.checkAndRedirectShorts()) return;
    if (this.checkAndRedirectChannelLanding()) return;
    if (this.config.singleActiveVideoTab) {
      this.attachVideo();
    }
    this.applyWatchPreferences();
  }

  /**
   * Pause the local video when another YouTube tab begins playback.
   */
  public pauseFromRemoteTab(): void {
    const video = this.getVideo();
    if (video && !video.paused) {
      video.pause();
    }
  }

  public checkAndRedirectShorts(): boolean {
    if (!this.config.redirectShortsToWatch || typeof window === 'undefined') {
      return false;
    }
    const target = rewriteShortsToWatchUrl(window.location.href);
    if (!target || target === window.location.href) {
      return false;
    }
    window.location.replace(target);
    return true;
  }

  public checkAndRedirectChannelLanding(): boolean {
    const tab = this.config.channelDefaultTab ?? 'none';
    if (tab === 'none' || typeof window === 'undefined') {
      return false;
    }

    const target = rewriteChannelLandingUrl(window.location.href, tab);
    if (!target || target === window.location.href) {
      return false;
    }

    // Avoid trapping user if they deliberately click back to Home/Featured on the same channel
    const baseMatch = new URL(target).pathname.replace(/\/[^/]+$/, '');
    if (this.redirectedChannelBase === baseMatch) {
      return false;
    }
    this.redirectedChannelBase = baseMatch;
    window.location.replace(target);
    return true;
  }

  public applyWatchPreferences(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (!isWatchPageUrl(window.location.href)) return;

    if (this.config.autoTheaterMode) {
      this.ensureTheaterMode();
    }
    if (this.config.autoDisableAutoplay) {
      this.ensureAutoplayDisabled();
    }
  }

  private ensureTheaterMode(): void {
    const videoId = extractVideoIdFromUrl(window.location.href);
    if (videoId && this.theaterAppliedForVideoId === videoId) {
      return;
    }

    const watchFlexy = document.querySelector<HTMLElement>('ytd-watch-flexy');
    if (!watchFlexy) return;

    if (watchFlexy.hasAttribute('theater') || watchFlexy.hasAttribute('fullscreen')) {
      if (videoId) this.theaterAppliedForVideoId = videoId;
      return;
    }

    const sizeBtn = document.querySelector<HTMLButtonElement>('.ytp-size-button');
    if (sizeBtn) {
      sizeBtn.click();
      if (videoId) this.theaterAppliedForVideoId = videoId;
    }
  }

  private ensureAutoplayDisabled(): boolean {
    const toggle = document.querySelector<HTMLElement>('.ytp-autonav-toggle-button');
    if (!toggle) return false;
    if (toggle.getAttribute('aria-checked') === 'true') {
      toggle.click();
    }
    return true;
  }

  private schedulePreferenceRetry(): void {
    if (this.prefRetryTimer !== null) {
      window.clearTimeout(this.prefRetryTimer);
    }
    // Skip retry when autoplay toggle is already found & off and theater is not requested
    if (
      !this.config.autoTheaterMode &&
      this.config.autoDisableAutoplay &&
      document.querySelector('.ytp-autonav-toggle-button[aria-checked="false"]')
    ) {
      return;
    }
    this.prefRetryTimer = window.setTimeout(() => {
      this.prefRetryTimer = null;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.applyWatchPreferences();
    }, 900);
  }

  private getVideo(): HTMLVideoElement | null {
    if (!this.video || !this.video.isConnected) {
      this.attachVideo();
    }
    return this.video;
  }

  private attachVideo(): void {
    const found = findPrimaryVideo();
    if (found === this.video) return;

    if (this.video) {
      this.video.removeEventListener('play', this.onVideoPlay);
    }
    this.video = found;
    if (this.video) {
      this.video.addEventListener('play', this.onVideoPlay);
    }
  }

  public destroy(): void {
    if (this.prefRetryTimer !== null) {
      window.clearTimeout(this.prefRetryTimer);
      this.prefRetryTimer = null;
    }
    if (this.listening) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('yt-navigate-start', this.onNavigateStart);
      }
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.detachVideo();
  }
}
