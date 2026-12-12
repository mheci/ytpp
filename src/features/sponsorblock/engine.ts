import { createDefaultSponsorBlockSettings, getCategoryPolicy } from './categories';
import type {
  CategorySkipPolicy,
  FullVideoLabel,
  MuteEventPayload,
  SkipEventPayload,
  SponsorBlockChannelRef,
  SponsorBlockSettings,
  SponsorSegment,
} from './types';

export interface SponsorBlockEngineCallbacks {
  readonly onSegmentSkipped?: (event: SkipEventPayload) => void;
  readonly onManualSkipAvailable?: (segment: SponsorSegment | null) => void;
  readonly onMuteStateChange?: (event: MuteEventPayload) => void;
  readonly onFullVideoLabelsChange?: (labels: readonly FullVideoLabel[]) => void;
  readonly onHighlightChange?: (highlight: SponsorSegment | null) => void;
  readonly onUnskipped?: (segment: SponsorSegment) => void;
}

export interface SponsorBlockEngineOptions {
  readonly settings?: SponsorBlockSettings;
  readonly callbacks?: SponsorBlockEngineCallbacks;
  /** Interval in ms for precision playback polling while playing & segments exist. Default: 120ms */
  readonly pollIntervalMs?: number;
  /** Tolerance in seconds near segment boundaries to prevent double-skip or premature exit. */
  readonly boundaryEpsilon?: number;
}

/**
 * Binary-search helper over segments sorted by start time.
 * Finds the active segment matching predicate where start <= currentTime < end.
 */
export function findActiveSegment(
  sortedSegments: readonly SponsorSegment[],
  currentTime: number,
  predicate?: (seg: SponsorSegment) => boolean,
  epsilon = 0.05,
): SponsorSegment | null {
  const len = sortedSegments.length;
  if (len === 0 || !Number.isFinite(currentTime)) {
    return null;
  }

  let lo = 0;
  let hi = len - 1;
  let upperIdx = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const midSeg = sortedSegments[mid];
    if (midSeg && midSeg.segment[0] <= currentTime + epsilon) {
      upperIdx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (upperIdx === -1) {
    return null;
  }

  let best: SponsorSegment | null = null;
  for (let i = upperIdx; i >= 0; i -= 1) {
    const seg = sortedSegments[i];
    if (!seg) continue;
    const [start, end] = seg.segment;
    if (currentTime + epsilon >= start && currentTime < end - epsilon) {
      if (!predicate || predicate(seg)) {
        best = seg;
      }
    }
  }

  return best;
}

/**
 * Checks whether a channel matches the user's whitelist (case-insensitive by ID, handle, or name).
 */
export function isChannelWhitelisted(
  channel: SponsorBlockChannelRef | null,
  whitelist: readonly string[],
): boolean {
  if (!channel || whitelist.length === 0) {
    return false;
  }

  const normalizedSet = new Set(
    whitelist.map((entry) => entry.trim().toLowerCase()).filter(Boolean),
  );
  if (normalizedSet.size === 0) return false;

  const candidates = [channel.channelId, channel.channelHandle, channel.channelName]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  for (const candidate of candidates) {
    if (normalizedSet.has(candidate)) {
      return true;
    }
    if (candidate.startsWith('@') && normalizedSet.has(candidate.slice(1))) {
      return true;
    }
    if (!candidate.startsWith('@') && normalizedSet.has(`@${candidate}`)) {
      return true;
    }
  }

  return false;
}

/**
 * High-performance SponsorBlock playback engine handling auto-skip, manual-skip,
 * auto-mute with exact state restoration, full-video labels, POI highlights, and channel whitelisting.
 */
export class SponsorBlockEngine {
  private settings: SponsorBlockSettings;
  private callbacks: SponsorBlockEngineCallbacks;
  private readonly pollIntervalMs: number;
  private readonly boundaryEpsilon: number;

  private video: HTMLVideoElement | null = null;
  private videoId = '';
  private channel: SponsorBlockChannelRef | null = null;
  private allSegments: readonly SponsorSegment[] = [];

  private activeActionSegments: readonly SponsorSegment[] = [];
  private skipSegments: readonly SponsorSegment[] = [];
  private muteSegments: readonly SponsorSegment[] = [];
  private fullVideoLabels: readonly FullVideoLabel[] = [];
  private highlightSegment: SponsorSegment | null = null;

  private readonly unskippedUuids = new Set<string>();
  private readonly skippedThisSession = new Set<string>();

  private currentManualSegmentUuid: string | null = null;
  private activeMuteSegment: SponsorSegment | null = null;
  private mutedBeforeEngine: boolean | null = null;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isSeekingInternally = false;

  private readonly boundOnTimeUpdate: () => void;
  private readonly boundOnPlay: () => void;
  private readonly boundOnPauseOrEnd: () => void;
  private readonly boundOnSeeking: () => void;
  private readonly boundOnVisibilityChange: () => void;
  private visibilityListenerAttached = false;

  constructor(options: SponsorBlockEngineOptions = {}) {
    this.settings = options.settings ?? createDefaultSponsorBlockSettings();
    this.callbacks = options.callbacks ?? {};
    this.pollIntervalMs = Math.max(40, options.pollIntervalMs ?? 120);
    this.boundaryEpsilon = Math.max(0.01, options.boundaryEpsilon ?? 0.05);

    this.boundOnTimeUpdate = () => this.evaluateCurrentTime();
    this.boundOnPlay = () => this.syncPollingTimer();
    this.boundOnPauseOrEnd = () => this.stopPollingTimer();
    this.boundOnSeeking = () => this.handleUserSeek();
    this.boundOnVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.stopPollingTimer();
      } else {
        this.syncPollingTimer();
        this.evaluateCurrentTime();
      }
    };
  }

  attach(video: HTMLVideoElement): void {
    if (this.video === video) return;
    this.detach();

    this.video = video;

    video.addEventListener('timeupdate', this.boundOnTimeUpdate, { passive: true });
    video.addEventListener('play', this.boundOnPlay, { passive: true });
    video.addEventListener('playing', this.boundOnPlay, { passive: true });
    video.addEventListener('pause', this.boundOnPauseOrEnd, { passive: true });
    video.addEventListener('ended', this.boundOnPauseOrEnd, { passive: true });
    video.addEventListener('seeking', this.boundOnSeeking, { passive: true });

    if (typeof document !== 'undefined' && !this.visibilityListenerAttached) {
      document.addEventListener('visibilitychange', this.boundOnVisibilityChange, { passive: true });
      this.visibilityListenerAttached = true;
    }

    this.syncPollingTimer();
    this.evaluateCurrentTime();
  }

  detach(): void {
    this.stopPollingTimer();
    this.restoreMuteState();
    this.clearManualSkipPrompt();

    if (typeof document !== 'undefined' && this.visibilityListenerAttached) {
      document.removeEventListener('visibilitychange', this.boundOnVisibilityChange);
      this.visibilityListenerAttached = false;
    }

    if (this.video) {
      this.video.removeEventListener('timeupdate', this.boundOnTimeUpdate);
      this.video.removeEventListener('play', this.boundOnPlay);
      this.video.removeEventListener('playing', this.boundOnPlay);
      this.video.removeEventListener('pause', this.boundOnPauseOrEnd);
      this.video.removeEventListener('ended', this.boundOnPauseOrEnd);
      this.video.removeEventListener('seeking', this.boundOnSeeking);
      this.video = null;
    }
  }

  setCallbacks(callbacks: SponsorBlockEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  updateSettings(settings: SponsorBlockSettings): void {
    this.settings = settings;
    this.rebuildIndices();
    this.syncPollingTimer();
    this.evaluateCurrentTime();
  }

  setChannel(channel: SponsorBlockChannelRef | null): void {
    this.channel = channel;
    if (this.isBypassed()) {
      this.restoreMuteState();
      this.clearManualSkipPrompt();
      this.stopPollingTimer();
    } else {
      this.syncPollingTimer();
      this.evaluateCurrentTime();
    }
  }

  /**
   * Loads segments for a video session, resetting per-video unskip/mute state on video change.
   */
  setVideoSegments(
    videoId: string,
    segments: readonly SponsorSegment[],
    channel?: SponsorBlockChannelRef | null,
  ): void {
    const videoChanged = videoId !== this.videoId;
    if (videoChanged) {
      this.restoreMuteState();
      this.clearManualSkipPrompt();
      this.unskippedUuids.clear();
      this.skippedThisSession.clear();
      this.videoId = videoId;
    }

    if (channel !== undefined) {
      this.channel = channel;
    }

    this.allSegments = segments;
    this.rebuildIndices();
    this.syncPollingTimer();
    this.evaluateCurrentTime();
  }

  getVideoId(): string {
    return this.videoId;
  }

  getAllSegments(): readonly SponsorSegment[] {
    return this.allSegments;
  }

  getVisibleSegments(): readonly SponsorSegment[] {
    if (!this.settings.enabled) return [];
    return this.allSegments.filter((seg) => this.isSegmentEligible(seg));
  }

  getFullVideoLabels(): readonly FullVideoLabel[] {
    return this.fullVideoLabels;
  }

  getHighlightSegment(): SponsorSegment | null {
    return this.highlightSegment;
  }

  isWhitelisted(): boolean {
    return isChannelWhitelisted(this.channel, this.settings.whitelistedChannels);
  }

  isBypassed(): boolean {
    return !this.settings.enabled || this.isWhitelisted();
  }

  isMutedByEngine(): boolean {
    return this.activeMuteSegment !== null;
  }

  isPolling(): boolean {
    return this.pollTimer !== null;
  }

  /**
   * Manually triggers skipping the given segment (e.g. from the manual-skip prompt).
   */
  skipSegmentManually(uuid: string): boolean {
    if (!this.video) return false;
    const seg = this.skipSegments.find((s) => s.UUID === uuid);
    if (!seg) return false;

    this.performSkip(seg, false);
    return true;
  }

  /**
   * Unskips a previously skipped segment: seeks back to segment.start and marks it
   * unskipped for this video session so it won't auto-skip again.
   */
  unskip(uuid: string): boolean {
    if (!this.video) return false;
    const seg = this.allSegments.find((s) => s.UUID === uuid);
    if (!seg) return false;

    this.unskippedUuids.add(uuid);
    this.seekVideoTo(seg.segment[0]);
    this.callbacks.onUnskipped?.(seg);
    return true;
  }

  /**
   * Jumps directly to the video's POI highlight timestamp if available.
   */
  jumpToHighlight(): boolean {
    if (!this.video || !this.highlightSegment) return false;
    this.seekVideoTo(this.highlightSegment.segment[0]);
    return true;
  }

  /**
   * Evaluates current playback position against active skip and mute segments.
   */
  evaluateCurrentTime(): void {
    if (!this.video) return;

    if (this.isBypassed()) {
      this.restoreMuteState();
      this.clearManualSkipPrompt();
      return;
    }

    const currentTime = this.video.currentTime;
    if (!Number.isFinite(currentTime)) return;

    // 1. Evaluate mute segments
    const activeMute = findActiveSegment(
      this.muteSegments,
      currentTime,
      (seg) => {
        if (this.unskippedUuids.has(seg.UUID)) return false;
        return this.getEffectivePolicy(seg) === 'auto-skip';
      },
      this.boundaryEpsilon,
    );

    if (activeMute) {
      this.enterMuteSegment(activeMute);
    } else if (this.activeMuteSegment) {
      this.restoreMuteState();
    }

    // 2. Evaluate skip segments
    const activeSkip = findActiveSegment(
      this.skipSegments,
      currentTime,
      (seg) => !this.unskippedUuids.has(seg.UUID),
      this.boundaryEpsilon,
    );

    if (!activeSkip) {
      this.clearManualSkipPrompt();
      return;
    }

    const policy = this.getEffectivePolicy(activeSkip);
    if (policy === 'auto-skip') {
      this.clearManualSkipPrompt();
      this.performSkip(activeSkip, true);
    } else if (policy === 'manual-skip') {
      if (this.currentManualSegmentUuid !== activeSkip.UUID) {
        this.currentManualSegmentUuid = activeSkip.UUID;
        this.callbacks.onManualSkipAvailable?.(activeSkip);
      }
    } else {
      this.clearManualSkipPrompt();
    }
  }

  private handleUserSeek(): void {
    if (this.isSeekingInternally || !this.video) return;
    const seekTarget = this.video.currentTime;

    // If the user manually seeks back inside an already-skipped segment, mark it unskipped
    // to prevent an infinite skip loop.
    for (const seg of this.skipSegments) {
      if (!this.skippedThisSession.has(seg.UUID)) continue;
      const [start, end] = seg.segment;
      if (seekTarget >= start && seekTarget < end - this.boundaryEpsilon) {
        this.unskippedUuids.add(seg.UUID);
      }
    }
  }

  private performSkip(segment: SponsorSegment, automatic: boolean): void {
    if (!this.video) return;

    const currentTime = this.video.currentTime;
    const [, end] = segment.segment;
    const duration = this.video.duration;
    const targetTime =
      Number.isFinite(duration) && duration > 0 ? Math.min(end, duration) : end;

    const skippedSeconds = Math.max(0, targetTime - Math.max(currentTime, segment.segment[0]));

    this.skippedThisSession.add(segment.UUID);
    this.seekVideoTo(targetTime);
    this.clearManualSkipPrompt();

    this.callbacks.onSegmentSkipped?.({
      videoId: this.videoId,
      segment,
      skippedSeconds,
      automatic,
      timestamp: Date.now(),
    });
  }

  private seekVideoTo(targetTime: number): void {
    if (!this.video) return;
    this.isSeekingInternally = true;
    try {
      this.video.currentTime = Math.max(0, targetTime);
    } finally {
      this.isSeekingInternally = false;
    }
  }

  private enterMuteSegment(segment: SponsorSegment): void {
    if (!this.video) return;

    if (this.activeMuteSegment?.UUID === segment.UUID) {
      return;
    }

    if (this.activeMuteSegment === null) {
      this.mutedBeforeEngine = this.video.muted;
    }

    this.activeMuteSegment = segment;
    if (!this.video.muted) {
      this.video.muted = true;
    }

    this.callbacks.onMuteStateChange?.({
      videoId: this.videoId,
      segment,
      mutedByEngine: true,
    });
  }

  private restoreMuteState(): void {
    if (this.activeMuteSegment === null) return;

    const prevMuted = this.mutedBeforeEngine;
    this.activeMuteSegment = null;
    this.mutedBeforeEngine = null;

    if (this.video && prevMuted !== null) {
      this.video.muted = prevMuted;
    }

    this.callbacks.onMuteStateChange?.({
      videoId: this.videoId,
      segment: null,
      mutedByEngine: false,
    });
  }

  private clearManualSkipPrompt(): void {
    if (this.currentManualSegmentUuid !== null) {
      this.currentManualSegmentUuid = null;
      this.callbacks.onManualSkipAvailable?.(null);
    }
  }

  private rebuildIndices(): void {
    const eligible = this.allSegments.filter((seg) => this.isSegmentEligible(seg));

    const skips: SponsorSegment[] = [];
    const mutes: SponsorSegment[] = [];
    const fulls: FullVideoLabel[] = [];
    let highlight: SponsorSegment | null = null;

    for (const seg of eligible) {
      if (seg.actionType === 'skip') {
        skips.push(seg);
      } else if (seg.actionType === 'mute') {
        mutes.push(seg);
      } else if (seg.actionType === 'full') {
        fulls.push({
          UUID: seg.UUID,
          category: seg.category,
          votes: seg.votes,
          locked: seg.locked,
        });
      } else if (seg.actionType === 'poi' || seg.category === 'poi_highlight') {
        if (!highlight || seg.votes > highlight.votes) {
          highlight = seg;
        }
      }
    }

    const byStart = (a: SponsorSegment, b: SponsorSegment): number =>
      a.segment[0] - b.segment[0] || a.segment[1] - b.segment[1];

    skips.sort(byStart);
    mutes.sort(byStart);

    this.skipSegments = skips;
    this.muteSegments = mutes;
    this.activeActionSegments = [...skips, ...mutes].sort(byStart);
    this.fullVideoLabels = fulls;
    this.highlightSegment = highlight;

    this.callbacks.onFullVideoLabelsChange?.(this.fullVideoLabels);
    this.callbacks.onHighlightChange?.(this.highlightSegment);
  }

  private isSegmentEligible(segment: SponsorSegment): boolean {
    const policy = this.getEffectivePolicy(segment);
    if (policy === 'ignore') {
      return false;
    }

    if (segment.locked !== 1 && segment.votes < this.settings.minVotes) {
      return false;
    }

    if (segment.actionType === 'skip' || segment.actionType === 'mute') {
      const length = segment.segment[1] - segment.segment[0];
      if (length < this.settings.minSegmentDurationSec) {
        return false;
      }
    }

    return true;
  }

  private getEffectivePolicy(segment: SponsorSegment): CategorySkipPolicy {
    return getCategoryPolicy(segment.category, this.settings);
  }

  private syncPollingTimer(): void {
    const isHidden = typeof document !== 'undefined' && document.hidden;
    const shouldPoll =
      !isHidden &&
      this.video !== null &&
      !this.video.paused &&
      !this.video.ended &&
      !this.isBypassed() &&
      this.activeActionSegments.length > 0;

    if (shouldPoll && this.pollTimer === null) {
      this.pollTimer = setInterval(() => this.evaluateCurrentTime(), this.pollIntervalMs);
    } else if (!shouldPoll && this.pollTimer !== null) {
      this.stopPollingTimer();
    }
  }

  private stopPollingTimer(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
