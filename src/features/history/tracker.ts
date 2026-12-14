/**
 * Accurate Active Watch-Time Tracker for YouTube `/watch` and `/shorts`.
 *
 * Measures exact real-world active playback seconds (never counting pauses,
 * buffering, seeks, or ads), accumulates watched timeline segments, extracts
 * DOM metadata safely, and flushes typed `HistoryProgressPayload` updates.
 */

import {
  createYouTubeLifecycleHub,
  extractVideoId,
  extractWatchMetadata,
  getVideoElement,
  getVideoThumbnailUrl,
  isShortsUrl,
  type YouTubeLifecycleHub,
} from '../../shared/youtube.js';
import type { HistoryProgressPayload } from './types.js';

export interface ExtractedVideoMetadata {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
  thumbnailUrl: string;
  durationSec: number;
}

export interface WatchTrackerOptions {
  /** Callback invoked to send progress payload to background storage. */
  onFlush: (payload: HistoryProgressPayload) => void | Promise<void>;
  /** Periodic flush interval while playing (ms). Default: 5000. */
  flushIntervalMs?: number;
  /** Master enable flag. When false, attaches zero listeners/timers and performs zero flushes. Default: true. */
  enabled?: boolean;
  /** Whether to track YouTube Shorts pages. Default: true. */
  trackShorts?: boolean;
  /** Initial Incognito / Private pause state. Default: false. */
  paused?: boolean;
  /** Injectable clock for deterministic testing. Default: () => Date.now(). */
  now?: () => number;
  /** Injectable URL provider for testing. Default: () => window.location.href. */
  getUrl?: () => string;
  /** Injectable document reference. Default: document. */
  doc?: Document;
  /** Injectable window reference. Default: window. */
  win?: Window;
  /** Optional shared YouTube SPA lifecycle hub. */
  lifecycleHub?: YouTubeLifecycleHub;
  /** Optional custom video element finder. */
  getVideoElement?: () => HTMLVideoElement | null;
  /** Optional custom metadata extractor. */
  extractMetadata?: (
    videoId: string,
    video: HTMLVideoElement | null,
    doc: Document,
  ) => ExtractedVideoMetadata;
}

const DEFAULT_FLUSH_INTERVAL_MS = 5000;
const TICK_INTERVAL_MS = 1000;
const TIMEUPDATE_THROTTLE_MS = 250;
const MIN_SEGMENT_SEC = 0.05;
const MAX_SINGLE_TICK_WALL_SEC = 10;

function roundSec(val: number): number {
  return Math.round(val * 1000) / 1000;
}

/**
 * Extracts a YouTube video ID from watch, shorts, or live URLs.
 */
export function extractVideoIdFromUrl(
  urlStr: string,
  includeShorts = true,
): string | null {
  if (!includeShorts && isShortsUrl(urlStr)) {
    return null;
  }
  return extractVideoId(urlStr);
}

/**
 * Checks whether YouTube's player is currently showing an advertisement.
 */
export function isAdPlaying(video: HTMLVideoElement | null): boolean {
  if (!video) {
    return false;
  }
  const player = video.closest('.html5-video-player');
  if (!player) {
    return false;
  }
  return (
    player.classList.contains('ad-showing') ||
    player.classList.contains('ad-interrupting')
  );
}

function cleanText(node: Element | null | undefined): string {
  return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function parseChannelIdFromHref(href: string): string {
  const trimmed = href.trim();
  if (!trimmed) {
    return '';
  }
  const channelMatch = trimmed.match(/\/(?:channel|c|user)\/([^/?#]+)/);
  if (channelMatch && channelMatch[1]) {
    return channelMatch[1];
  }
  const handleMatch = trimmed.match(/\/(@[^/?#]+)/);
  if (handleMatch && handleMatch[1]) {
    return handleMatch[1];
  }
  return '';
}

/**
 * Safely extracts video metadata from YouTube's DOM (watch & Shorts) without innerHTML.
 */
export function extractYouTubeMetadata(
  videoId: string,
  video: HTMLVideoElement | null,
  doc: Document = document,
): ExtractedVideoMetadata {
  const onShorts =
    typeof doc.location?.pathname === 'string' &&
    doc.location.pathname.startsWith('/shorts/');

  let title = '';
  let channelName = '';
  let channelId = '';
  let channelUrl = '';

  if (onShorts) {
    const activeReel = doc.querySelector('ytd-reel-video-renderer[is-active]') ?? doc;
    title =
      cleanText(activeReel.querySelector('h2.title yt-formatted-string')) ||
      cleanText(activeReel.querySelector('.ytShortsVideoTitleViewModelShortsVideoTitle')) ||
      cleanText(activeReel.querySelector('h2.title'));
    const channelLink = activeReel.querySelector<HTMLAnchorElement>(
      'ytd-channel-name a, a[href*="/@"], a[href*="/channel/"]',
    );
    if (channelLink) {
      channelName = cleanText(channelLink);
      const href = channelLink.getAttribute('href') ?? '';
      if (href) {
        channelUrl = href.startsWith('http')
          ? href
          : `https://www.youtube.com${href.startsWith('/') ? href : `/${href}`}`;
        channelId = parseChannelIdFromHref(href);
      }
    }
    if (!title && doc.title) {
      title = doc.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
    }
  } else {
    const watchMeta = extractWatchMetadata(doc);
    title = watchMeta.title;
    channelName = watchMeta.channelName;
    channelId = watchMeta.channelId;
    channelUrl = watchMeta.channelUrl;
  }

  const rawDuration = video?.duration ?? 0;
  const durationSec =
    Number.isFinite(rawDuration) && rawDuration > 0 ? roundSec(rawDuration) : 0;

  return {
    videoId,
    title: title || 'Untitled Video',
    channelName: channelName || 'Unknown Channel',
    channelId,
    channelUrl,
    thumbnailUrl: getVideoThumbnailUrl(videoId, 'mqdefault'),
    durationSec,
  };
}

export class WatchTimeTracker {
  private readonly onFlush: (payload: HistoryProgressPayload) => void | Promise<void>;
  private readonly flushIntervalMs: number;
  private enabled: boolean;
  private trackShorts: boolean;
  private paused: boolean;
  private readonly now: () => number;
  private readonly getUrl: () => string;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly findVideo: () => HTMLVideoElement | null;
  private readonly extractMeta: (
    videoId: string,
    video: HTMLVideoElement | null,
    doc: Document,
  ) => ExtractedVideoMetadata;

  private destroyed = false;
  private started = false;
  private listenersAttached = false;
  private resumeHeld = false;

  // Current video & session state
  private currentVideoId: string | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private sessionStartedAt: number | null = null;

  // Active playback tracking state
  private isActivelyTracking = false;
  private isBuffering = false;
  private isSeeking = false;
  private lastTickWallMs: number | null = null;
  private segmentStartPosSec: number | null = null;
  private lastKnownVideoPosSec = 0;
  private currentPlaybackRate = 1;

  // Pending unsent deltas for current contiguous segment
  private pendingActiveSec = 0;
  private pendingSegStartSec: number | null = null;
  private pendingSegEndSec: number | null = null;
  private lastFlushWallMs = 0;
  private lastTimeUpdateWallMs = 0;

  // Timers
  private tickTimerId: ReturnType<typeof setInterval> | null = null;
  private videoPollTimerId: ReturnType<typeof setInterval> | null = null;

  // Bound event listeners
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;
  private readonly boundHandlePlay = () => this.onVideoPlay();
  private readonly boundHandlePlaying = () => this.onVideoPlaying();
  private readonly boundHandlePause = () => this.onVideoPause();
  private readonly boundHandleWaiting = () => this.onVideoWaiting();
  private readonly boundHandleStalled = () => this.onVideoWaiting();
  private readonly boundHandleSeeking = () => this.onVideoSeeking();
  private readonly boundHandleSeeked = () => this.onVideoSeeked();
  private readonly boundHandleRateChange = () => this.onVideoRateChange();
  private readonly boundHandleTimeUpdate = () => this.onVideoTimeUpdate();
  private readonly boundHandleEnded = () => this.onVideoEnded();
  private readonly boundHandleVisibility = () => this.onVisibilityChange();
  private readonly boundHandleNavigate = () => this.onNavigate();
  private readonly boundHandleUnload = () => this.onPageUnload();

  constructor(options: WatchTrackerOptions) {
    this.onFlush = options.onFlush;
    this.flushIntervalMs = Math.max(1000, options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
    this.enabled = options.enabled ?? true;
    this.trackShorts = options.trackShorts ?? true;
    this.paused = options.paused ?? false;
    this.now = options.now ?? (() => Date.now());
    this.doc = options.doc ?? document;
    this.win = options.win ?? window;
    this.getUrl = options.getUrl ?? (() => this.win.location.href);
    this.findVideo = options.getVideoElement ?? (() => getVideoElement(this.doc));
    this.extractMeta = options.extractMetadata ?? extractYouTubeMetadata;
    this.ownsLifecycleHub = !options.lifecycleHub;
    this.lifecycleHub =
      options.lifecycleHub ??
      createYouTubeLifecycleHub({
        targetWindow: this.win,
        doc: this.doc,
        getUrl: this.getUrl,
      });
  }

  public start(): void {
    if (this.destroyed || this.started) {
      return;
    }
    this.started = true;

    if (!this.enabled) {
      return;
    }

    this.attachGlobalListeners();
    this.syncForCurrentUrl();
  }

  /**
   * Master enable/disable toggle. When disabled, removes all listeners/timers
   * and guarantees zero tracking and zero IPC flushes.
   */
  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) {
      return;
    }
    this.enabled = enabled;
    if (this.destroyed || !this.started) {
      return;
    }

    if (!enabled) {
      this.stopActiveTracking();
      this.detachVideoListeners();
      this.clearVideoPoll();
      this.detachGlobalListeners();
      this.currentVideoId = null;
      this.sessionStartedAt = null;
      this.pendingActiveSec = 0;
      this.pendingSegStartSec = null;
      this.pendingSegEndSec = null;
      return;
    }

    this.attachGlobalListeners();
    this.syncForCurrentUrl();
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Toggles Incognito / Private pause mode.
   * When paused, no time is counted and no progress is flushed.
   */
  public setPaused(paused: boolean): void {
    if (this.paused === paused) {
      return;
    }
    if (paused) {
      this.commitActiveDelta();
      this.flush(false, false);
      this.stopActiveTracking();
      this.paused = true;
    } else {
      this.paused = false;
      if (this.videoEl && this.canCountActive(this.videoEl)) {
        this.beginActiveTracking(this.videoEl);
      }
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  /**
   * Temporarily holds watch-time tracking and flushing while Smart Resume is
   * checking saved progress or displaying the Resume Prompt.
   * Kept independent from user `paused` so settings hot-reloads never clear it.
   */
  public setResumeHold(held: boolean): void {
    if (this.resumeHeld === held) {
      return;
    }
    if (held) {
      this.resumeHeld = true;
      this.stopActiveTracking();
      this.pendingActiveSec = 0;
      this.pendingSegStartSec = null;
      this.pendingSegEndSec = null;
      return;
    }

    this.resumeHeld = false;
    this.pendingActiveSec = 0;
    this.pendingSegStartSec = null;
    this.pendingSegEndSec = null;
    this.lastFlushWallMs = this.now();

    if (this.videoEl && !this.destroyed) {
      const pos = this.safeCurrentTime(this.videoEl);
      this.lastKnownVideoPosSec = pos;
      this.segmentStartPosSec = pos;
      if (!this.paused && this.canCountActive(this.videoEl)) {
        this.beginActiveTracking(this.videoEl);
      }
    }
  }

  public isResumeHeld(): boolean {
    return this.resumeHeld;
  }

  public setTrackShorts(trackShorts: boolean): void {
    this.trackShorts = trackShorts;
    if (this.started && !this.destroyed) {
      this.syncForCurrentUrl();
    }
  }

  public getCurrentVideoId(): string | null {
    return this.currentVideoId;
  }

  /**
   * Manually attaches to a specific video element and videoId.
   */
  public attachToVideo(videoId: string, video: HTMLVideoElement): void {
    if (this.destroyed || !this.enabled) {
      return;
    }

    if (this.currentVideoId !== null && this.currentVideoId !== videoId) {
      this.commitActiveDelta();
      this.flush(false, true);
    }

    this.detachVideoListeners();
    this.clearVideoPoll();

    const isDifferentVideo = this.currentVideoId !== videoId;
    this.currentVideoId = videoId;
    this.videoEl = video;
    this.isBuffering = false;
    this.isSeeking = false;
    this.currentPlaybackRate =
      Number.isFinite(video.playbackRate) && video.playbackRate > 0
        ? video.playbackRate
        : 1;
    this.lastKnownVideoPosSec = this.safeCurrentTime(video);

    if (isDifferentVideo || this.sessionStartedAt === null) {
      this.sessionStartedAt = this.now();
      this.pendingActiveSec = 0;
      this.pendingSegStartSec = null;
      this.pendingSegEndSec = null;
      this.lastFlushWallMs = this.now();
    }

    video.addEventListener('play', this.boundHandlePlay);
    video.addEventListener('playing', this.boundHandlePlaying);
    video.addEventListener('pause', this.boundHandlePause);
    video.addEventListener('waiting', this.boundHandleWaiting);
    video.addEventListener('stalled', this.boundHandleStalled);
    video.addEventListener('seeking', this.boundHandleSeeking);
    video.addEventListener('seeked', this.boundHandleSeeked);
    video.addEventListener('ratechange', this.boundHandleRateChange);
    video.addEventListener('timeupdate', this.boundHandleTimeUpdate);
    video.addEventListener('ended', this.boundHandleEnded);

    if (!this.paused && this.canCountActive(video)) {
      this.beginActiveTracking(video);
    }
  }

  /**
   * Forces an immediate flush of accumulated active time / watched segment / position.
   */
  public flush(forcePositionUpdate = false, isSessionEnd = false): void {
    if (this.destroyed || !this.enabled || this.paused || this.resumeHeld) {
      return;
    }
    if (!this.currentVideoId || !this.videoEl) {
      return;
    }
    if (isAdPlaying(this.videoEl)) {
      return;
    }

    const hasPendingTime = this.pendingActiveSec > 0;
    const hasPendingSeg =
      this.pendingSegStartSec !== null &&
      this.pendingSegEndSec !== null &&
      this.pendingSegEndSec > this.pendingSegStartSec;

    if (!hasPendingTime && !hasPendingSeg && !forcePositionUpdate) {
      return;
    }

    const nowMs = this.now();
    const meta = this.extractMeta(this.currentVideoId, this.videoEl, this.doc);
    const currentPosSec = this.safeCurrentTime(this.videoEl);
    const activeDeltaSec = roundSec(this.pendingActiveSec);
    const segmentStartSec = hasPendingSeg && this.pendingSegStartSec !== null
      ? roundSec(this.pendingSegStartSec)
      : currentPosSec;
    const segmentEndSec = hasPendingSeg && this.pendingSegEndSec !== null
      ? roundSec(this.pendingSegEndSec)
      : currentPosSec;

    this.pendingActiveSec = 0;
    this.pendingSegStartSec = null;
    this.pendingSegEndSec = null;
    this.lastFlushWallMs = nowMs;

    const payload: HistoryProgressPayload = {
      videoId: meta.videoId,
      title: meta.title,
      channelName: meta.channelName,
      channelId: meta.channelId,
      channelUrl: meta.channelUrl,
      thumbnailUrl: meta.thumbnailUrl,
      durationSec: meta.durationSec,
      currentPosSec,
      segmentStartSec,
      segmentEndSec,
      activeDeltaSec,
      playbackRate: this.currentPlaybackRate,
      timestamp: nowMs,
      sessionStartedAt: this.sessionStartedAt ?? nowMs,
      isSessionEnd,
    };

    try {
      const result = this.onFlush(payload);
      if (result && typeof (result as Promise<void>).then === 'function') {
        void (result as Promise<void>).then(undefined, () => {
          // Swallow transient bfcache / disconnected runtime port rejections cleanly
        });
      }
    } catch {
      // Swallow synchronous callback / disconnected extension context errors cleanly
    }
  }

  /**
   * Synchronizes tracker with the current page URL (call on SPA navigation).
   */
  public syncForCurrentUrl(): void {
    if (this.destroyed || !this.enabled) {
      return;
    }
    const nextVideoId = extractVideoIdFromUrl(this.getUrl(), this.trackShorts);

    if (nextVideoId === null) {
      this.commitActiveDelta();
      this.flush(false, true);
      this.stopActiveTracking();
      this.detachVideoListeners();
      this.clearVideoPoll();
      this.currentVideoId = null;
      this.sessionStartedAt = null;
      return;
    }

    if (
      nextVideoId === this.currentVideoId &&
      this.videoEl !== null &&
      this.videoEl.isConnected
    ) {
      return;
    }

    if (this.currentVideoId !== null && this.currentVideoId !== nextVideoId) {
      this.commitActiveDelta();
      this.flush(false, true);
      this.stopActiveTracking();
      this.detachVideoListeners();
      this.currentVideoId = null;
      this.sessionStartedAt = null;
    }

    const video = this.findVideo();
    if (video) {
      this.attachToVideo(nextVideoId, video);
      return;
    }

    this.clearVideoPoll();
    let attempts = 0;
    this.videoPollTimerId = setInterval(() => {
      attempts += 1;
      if (this.destroyed || attempts > 40) {
        this.clearVideoPoll();
        return;
      }
      const found = this.findVideo();
      const latestId = extractVideoIdFromUrl(this.getUrl(), this.trackShorts);
      if (found && latestId) {
        this.clearVideoPoll();
        this.attachToVideo(latestId, found);
      }
    }, 250);
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.commitActiveDelta();
    this.flush(false, true);

    this.destroyed = true;
    this.started = false;

    this.stopActiveTracking();
    this.detachVideoListeners();
    this.clearVideoPoll();
    this.detachGlobalListeners();
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
  }

  private attachGlobalListeners(): void {
    if (this.listenersAttached) {
      return;
    }
    this.listenersAttached = true;
    this.doc.addEventListener('visibilitychange', this.boundHandleVisibility);
    this.unsubscribeNav = this.lifecycleHub.subscribe((_snap, reason) => {
      if (reason === 'yt-navigate-finish' || reason === 'popstate') {
        this.boundHandleNavigate();
      }
    });
    this.win.addEventListener('pagehide', this.boundHandleUnload);
    this.win.addEventListener('beforeunload', this.boundHandleUnload);
  }

  private detachGlobalListeners(): void {
    if (!this.listenersAttached) {
      return;
    }
    this.listenersAttached = false;
    this.doc.removeEventListener('visibilitychange', this.boundHandleVisibility);
    this.unsubscribeNav?.();
    this.unsubscribeNav = null;
    this.win.removeEventListener('pagehide', this.boundHandleUnload);
    this.win.removeEventListener('beforeunload', this.boundHandleUnload);
  }

  // --- Internal State Machine ---

  private canCountActive(video: HTMLVideoElement): boolean {
    if (
      !this.enabled ||
      this.paused ||
      this.resumeHeld ||
      this.destroyed ||
      this.isBuffering ||
      this.isSeeking
    ) {
      return false;
    }
    if (video.paused || video.ended || video.readyState < 2) {
      return false;
    }
    if (isAdPlaying(video)) {
      return false;
    }
    return true;
  }

  private safeCurrentTime(video: HTMLVideoElement): number {
    const t = video.currentTime;
    if (!Number.isFinite(t) || t < 0) {
      return 0;
    }
    return roundSec(t);
  }

  private beginActiveTracking(video: HTMLVideoElement): void {
    if (!this.canCountActive(video)) {
      return;
    }
    const nowMs = this.now();
    const pos = this.safeCurrentTime(video);
    this.isActivelyTracking = true;
    this.lastTickWallMs = nowMs;
    this.segmentStartPosSec = pos;
    this.lastKnownVideoPosSec = pos;
    this.currentPlaybackRate =
      Number.isFinite(video.playbackRate) && video.playbackRate > 0
        ? video.playbackRate
        : 1;

    if (this.tickTimerId === null) {
      this.tickTimerId = setInterval(() => this.onTick(), TICK_INTERVAL_MS);
    }
  }

  private stopActiveTracking(): void {
    this.isActivelyTracking = false;
    this.lastTickWallMs = null;
    this.segmentStartPosSec = null;
    if (this.tickTimerId !== null) {
      clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
  }

  private recordPendingSegment(start: number, end: number): void {
    if (end - start < MIN_SEGMENT_SEC) {
      return;
    }
    if (this.pendingSegStartSec === null || this.pendingSegEndSec === null) {
      this.pendingSegStartSec = start;
      this.pendingSegEndSec = end;
      return;
    }
    // If contiguous/overlapping with current pending segment, extend it
    if (start <= this.pendingSegEndSec + 0.5 && end >= this.pendingSegStartSec - 0.5) {
      this.pendingSegStartSec = Math.min(this.pendingSegStartSec, start);
      this.pendingSegEndSec = Math.max(this.pendingSegEndSec, end);
    } else {
      // Disjoint segment: flush the previous segment first so neither is lost
      this.flush(false, false);
      this.pendingSegStartSec = start;
      this.pendingSegEndSec = end;
    }
  }

  /**
   * Commits active wall-clock seconds and watched timeline segment since the last anchor.
   */
  private commitActiveDelta(explicitEndPosSec?: number): void {
    if (
      !this.isActivelyTracking ||
      this.lastTickWallMs === null ||
      !this.videoEl ||
      this.resumeHeld
    ) {
      return;
    }
    if (this.paused || isAdPlaying(this.videoEl)) {
      this.lastTickWallMs = null;
      this.segmentStartPosSec = null;
      return;
    }

    const nowMs = this.now();
    const rawWallDeltaSec = (nowMs - this.lastTickWallMs) / 1000;
    const wallDeltaSec =
      rawWallDeltaSec > 0 ? Math.min(rawWallDeltaSec, MAX_SINGLE_TICK_WALL_SEC) : 0;

    if (wallDeltaSec > 0) {
      this.pendingActiveSec += wallDeltaSec;
    }

    const endPos =
      explicitEndPosSec !== undefined
        ? explicitEndPosSec
        : this.safeCurrentTime(this.videoEl);

    if (this.segmentStartPosSec !== null) {
      const startPos = this.segmentStartPosSec;
      const expectedMaxAdvance = Math.max(
        4,
        wallDeltaSec * Math.max(1, this.currentPlaybackRate) * 2.5,
      );
      const videoAdvance = endPos - startPos;

      if (videoAdvance >= MIN_SEGMENT_SEC && videoAdvance <= expectedMaxAdvance) {
        this.recordPendingSegment(startPos, endPos);
      } else if (
        this.lastKnownVideoPosSec - startPos >= MIN_SEGMENT_SEC &&
        this.lastKnownVideoPosSec - startPos <= expectedMaxAdvance
      ) {
        this.recordPendingSegment(startPos, this.lastKnownVideoPosSec);
      }
    }

    this.lastTickWallMs = nowMs;
    this.segmentStartPosSec = endPos;
    this.lastKnownVideoPosSec = endPos;
  }

  private onTick(): void {
    if (this.destroyed || !this.videoEl) {
      this.stopActiveTracking();
      return;
    }

    if (!this.canCountActive(this.videoEl)) {
      this.commitActiveDelta(this.lastKnownVideoPosSec);
      this.stopActiveTracking();
      return;
    }

    this.commitActiveDelta();

    if (this.now() - this.lastFlushWallMs >= this.flushIntervalMs) {
      this.flush(false, false);
    }
  }

  private onVideoPlay(): void {
    if (!this.videoEl || this.paused) {
      return;
    }
    if (this.canCountActive(this.videoEl) && !this.isActivelyTracking) {
      this.beginActiveTracking(this.videoEl);
    }
  }

  private onVideoPlaying(): void {
    if (!this.videoEl) {
      return;
    }
    this.isBuffering = false;
    this.isSeeking = false;
    if (!this.paused && this.canCountActive(this.videoEl) && !this.isActivelyTracking) {
      this.beginActiveTracking(this.videoEl);
    }
  }

  private onVideoWaiting(): void {
    if (!this.videoEl) {
      return;
    }
    this.commitActiveDelta(this.lastKnownVideoPosSec);
    this.isBuffering = true;
    this.stopActiveTracking();
  }

  private onVideoPause(): void {
    if (!this.videoEl) {
      return;
    }
    this.commitActiveDelta();
    this.stopActiveTracking();
    this.flush(true, false);
  }

  private onVideoSeeking(): void {
    if (!this.videoEl) {
      return;
    }
    this.commitActiveDelta(this.lastKnownVideoPosSec);
    this.isSeeking = true;
    this.stopActiveTracking();
  }

  private onVideoSeeked(): void {
    if (!this.videoEl) {
      return;
    }
    this.isSeeking = false;
    const newPos = this.safeCurrentTime(this.videoEl);
    this.lastKnownVideoPosSec = newPos;
    this.segmentStartPosSec = newPos;

    this.flush(true, false);

    if (!this.paused && this.canCountActive(this.videoEl)) {
      this.beginActiveTracking(this.videoEl);
    }
  }

  private onVideoRateChange(): void {
    if (!this.videoEl) {
      return;
    }
    if (this.isActivelyTracking) {
      this.commitActiveDelta();
    }
    this.currentPlaybackRate =
      Number.isFinite(this.videoEl.playbackRate) && this.videoEl.playbackRate > 0
        ? this.videoEl.playbackRate
        : 1;
  }

  private onVideoTimeUpdate(): void {
    if (!this.videoEl || this.paused || !this.enabled || this.resumeHeld) {
      return;
    }

    const nowMs = this.now();
    if (nowMs - this.lastTimeUpdateWallMs < TIMEUPDATE_THROTTLE_MS) {
      return;
    }
    this.lastTimeUpdateWallMs = nowMs;

    if (isAdPlaying(this.videoEl)) {
      if (this.isActivelyTracking) {
        this.stopActiveTracking();
      }
      return;
    }

    const pos = this.safeCurrentTime(this.videoEl);

    if (this.isActivelyTracking && this.lastTickWallMs !== null) {
      const wallElapsed = Math.max(0.5, (nowMs - this.lastTickWallMs) / 1000);
      const maxContinuousStep = Math.max(4, wallElapsed * this.currentPlaybackRate * 2.5);
      const jump = pos - this.lastKnownVideoPosSec;

      if (jump < -1 || jump > maxContinuousStep) {
        this.commitActiveDelta(this.lastKnownVideoPosSec);
        this.flush(false, false);
        this.segmentStartPosSec = pos;
      }
      this.lastKnownVideoPosSec = pos;
    } else if (!this.isSeeking && !this.isBuffering && this.canCountActive(this.videoEl)) {
      this.beginActiveTracking(this.videoEl);
    } else {
      this.lastKnownVideoPosSec = pos;
    }
  }

  private onVideoEnded(): void {
    if (!this.videoEl) {
      return;
    }
    const endPos =
      Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0
        ? roundSec(this.videoEl.duration)
        : this.safeCurrentTime(this.videoEl);
    this.commitActiveDelta(endPos);
    this.stopActiveTracking();
    this.flush(true, true);
  }

  private onVisibilityChange(): void {
    if (this.doc.visibilityState === 'hidden') {
      this.commitActiveDelta();
      this.flush(true, false);
    }
  }

  private onNavigate(): void {
    this.syncForCurrentUrl();
  }

  private onPageUnload(): void {
    this.commitActiveDelta();
    this.flush(true, true);
  }

  private detachVideoListeners(): void {
    if (!this.videoEl) {
      return;
    }
    this.videoEl.removeEventListener('play', this.boundHandlePlay);
    this.videoEl.removeEventListener('playing', this.boundHandlePlaying);
    this.videoEl.removeEventListener('pause', this.boundHandlePause);
    this.videoEl.removeEventListener('waiting', this.boundHandleWaiting);
    this.videoEl.removeEventListener('stalled', this.boundHandleStalled);
    this.videoEl.removeEventListener('seeking', this.boundHandleSeeking);
    this.videoEl.removeEventListener('seeked', this.boundHandleSeeked);
    this.videoEl.removeEventListener('ratechange', this.boundHandleRateChange);
    this.videoEl.removeEventListener('timeupdate', this.boundHandleTimeUpdate);
    this.videoEl.removeEventListener('ended', this.boundHandleEnded);
    this.videoEl = null;
  }

  private clearVideoPoll(): void {
    if (this.videoPollTimerId !== null) {
      clearInterval(this.videoPollTimerId);
      this.videoPollTimerId = null;
    }
  }
}
