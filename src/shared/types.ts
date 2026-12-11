/**
 * Shared TypeScript contracts for YouTube Power Plus (YTPP).
 * Zero runtime dependencies — safe for background, content scripts, and Preact UI.
 */

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends readonly (infer U)[]
    ? U[]
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : T[K] extends object
        ? DeepPartial<T[K]>
        : T[K];
};

export type PageType =
  | 'home'
  | 'watch'
  | 'shorts'
  | 'search'
  | 'channel'
  | 'subscriptions'
  | 'playlist'
  | 'other';

// ============================================================================
// History & Smart Resume
// ============================================================================

/** Inclusive-exclusive watched interval [startSec, endSec] in video seconds. */
export type WatchedRange = [number, number];

export interface VideoHistoryRecord {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
  thumbnailUrl: string;
  durationSec: number;
  lastPositionSec: number;
  maxPositionSec: number;
  /** Real elapsed seconds spent actively watching while playing. */
  activeWatchTimeSec: number;
  /** Unique video content seconds covered across watchedRanges. */
  contentWatchedSec: number;
  /** Merged, sorted, non-overlapping watched video intervals. */
  watchedRanges: WatchedRange[];
  /** Ratio in [0, 1] of unique content watched (or maxPosition/duration). */
  completionRatio: number;
  completed: boolean;
  watchCount: number;
  firstWatchedAt: number;
  lastWatchedAt: number;
  bookmarked: boolean;
  notesCount: number;
}

export interface WatchSessionRecord {
  id?: number;
  videoId: string;
  startedAt: number;
  endedAt: number;
  startPosSec: number;
  endPosSec: number;
  activeDurationSec: number;
  playbackRate: number;
}

export interface DailyWatchStat {
  /** Local date string YYYY-MM-DD. */
  date: string;
  activeWatchTimeSec: number;
  /** Unique videoIds watched on this day. */
  videosWatched: string[];
  sessionsCount: number;
  segmentsSkipped: number;
  timeSavedSec: number;
}

export interface VideoBookmark {
  id?: number;
  videoId: string;
  videoTitle: string;
  timestampSec: number;
  note: string;
  createdAt: number;
}

export interface HistoryProgressPayload {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
  thumbnailUrl: string;
  durationSec: number;
  currentPosSec: number;
  segmentStartSec: number;
  segmentEndSec: number;
  activeDeltaSec: number;
  playbackRate: number;
  timestamp: number;
  sessionStartedAt?: number;
  isSessionEnd?: boolean;
}

export type HistoryStatusFilter = 'all' | 'unfinished' | 'completed' | 'bookmarked';
export type HistorySortBy = 'lastWatchedAt' | 'activeWatchTimeSec' | 'completionRatio' | 'title';

export interface HistoryQueryFilter {
  search?: string;
  status?: HistoryStatusFilter;
  channelId?: string;
  fromDate?: string;
  toDate?: string;
  sortBy?: HistorySortBy;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface HistoryQueryResult {
  items: VideoHistoryRecord[];
  total: number;
}

export interface ChannelAnalytics {
  channelId: string;
  channelName: string;
  channelUrl: string;
  totalWatchTimeSec: number;
  videoCount: number;
  completedCount: number;
}

export interface HistoryAnalytics {
  totalActiveWatchTimeSec: number;
  totalVideosWatched: number;
  completedVideosCount: number;
  unfinishedVideosCount: number;
  totalBookmarks: number;
  totalSegmentsSkipped: number;
  totalTimeSavedSec: number;
  daily: DailyWatchStat[];
  topChannels: ChannelAnalytics[];
}

export interface HistoryExportBundle {
  schemaVersion: number;
  exportedAt: number;
  videos: VideoHistoryRecord[];
  sessions: WatchSessionRecord[];
  dailyStats: DailyWatchStat[];
  bookmarks: VideoBookmark[];
}

export interface HistorySettings {
  enabled: boolean;
  trackingPaused: boolean;
  incognitoPause: boolean;
  completionThreshold: number;
  resumePromptEnabled: boolean;
  autoResume: boolean;
  minResumeSec: number;
  minRemainingSec: number;
  rewindBufferSec: number;
  respectUrlTimestamp: boolean;
  autoDismissSec: number;
  /** 0 means keep forever. */
  retentionDays: number;
}

// ============================================================================
// SponsorBlock
// ============================================================================

export type SponsorCategory =
  | 'sponsor'
  | 'selfpromo'
  | 'interaction'
  | 'intro'
  | 'outro'
  | 'preview'
  | 'filler'
  | 'music_offtopic'
  | 'exclusive_access'
  | 'poi_highlight'
  | 'chapter';

export type SponsorActionType = 'skip' | 'mute' | 'full' | 'poi' | 'chapter';

export type CategorySkipPolicy = 'auto-skip' | 'manual-skip' | 'show-only' | 'ignore';

export interface SponsorSegment {
  UUID: string;
  segment: [number, number];
  category: SponsorCategory;
  actionType: SponsorActionType;
  votes: number;
  locked: number;
  videoDuration: number;
  description?: string;
  videoID?: string;
}

export interface SponsorSegmentSubmission {
  segment: [number, number];
  category: SponsorCategory;
  actionType: SponsorActionType;
  description?: string;
}

export interface SponsorBlockUserInfo {
  userID: string;
  userName: string;
  minutesSaved: number;
  segmentCount: number;
  ignoredSegmentCount: number;
  viewCount: number;
  ignoredViewCount: number;
  warnings: number;
  reputation: number;
  vip: boolean;
}

export interface SponsorBlockStats {
  segmentsSkipped: number;
  timeSavedSec: number;
  segmentsSubmitted: number;
  votesCast: number;
  byCategory: Partial<Record<SponsorCategory, number>>;
}

export interface SponsorBlockSettings {
  enabled: boolean;
  apiBaseUrl: string;
  userId: string;
  categoryPolicies: Record<SponsorCategory, CategorySkipPolicy>;
  categoryColors: Record<SponsorCategory, string>;
  minSegmentDurationSec: number;
  minVotes: number;
  showProgressBarSegments: boolean;
  showSkipNotice: boolean;
  skipNoticeDurationSec: number;
  trackViewCount: boolean;
  whitelistedChannels: string[];
  showSubmitButton: boolean;
}

// ============================================================================
// Element Controller
// ============================================================================

export type ElementCategory =
  | 'header'
  | 'sidebar'
  | 'home'
  | 'player'
  | 'watch_info'
  | 'comments'
  | 'watch_sidebar'
  | 'shorts'
  | 'search'
  | 'channel'
  | 'subscriptions'
  | 'popups';

export type ElementPageScope =
  | 'global'
  | 'home'
  | 'watch'
  | 'shorts'
  | 'search'
  | 'channel'
  | 'subscriptions'
  | 'popups';

export type ElementCssMode = 'hide' | 'blur' | 'dim' | 'custom';

export interface ElementRule {
  id: string;
  name: string;
  description: string;
  category: ElementCategory;
  pageScopes: ElementPageScope[];
  selectors: string[];
  cssMode: ElementCssMode;
  customDeclaration?: string;
  defaultEnabled: boolean;
  tags: string[];
}

export interface CustomElementRule {
  id: string;
  label: string;
  selector: string;
  enabled: boolean;
  cssMode: 'hide' | 'blur' | 'dim';
  createdAt: number;
}

export interface ElementPreset {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  enabledRuleIds: string[];
  homeGridColumns?: number | null;
}

export interface ElementControllerSettings {
  enabled: boolean;
  activePresetId: string;
  enabledRuleIds: string[];
  customRules: CustomElementRule[];
  customPresets: ElementPreset[];
  /** null = YouTube default; otherwise 3, 4, 5, or 6 columns. */
  homeGridColumns: number | null;
}

// ============================================================================
// Power Enhancer (Speed, Audio, Quality & Codec Lock, Tools)
// ============================================================================

export type VideoQualityLevel =
  | 'auto'
  | 'highres'
  | 'hd2160'
  | 'hd1440'
  | 'hd1080'
  | 'hd720'
  | 'large'
  | 'medium'
  | 'small'
  | 'tiny';

export type QualityFallbackStrategy = 'nearest-lower' | 'nearest-higher';

export type CodecPreset = 'auto' | 'h264' | 'vp9' | 'av1' | 'custom';

export interface QualityLockSettings {
  enabled: boolean;
  targetQuality: VideoQualityLevel;
  fallbackStrategy: QualityFallbackStrategy;
  lockAgainstDowngrade: boolean;
  respectManualOverride: boolean;
  skipPaygatedOnly: boolean;
  channelQualities: Record<string, VideoQualityLevel>;
}

export interface CodecLockSettings {
  enabled: boolean;
  preset: CodecPreset;
  blockAv1: boolean;
  blockVp9: boolean;
  blockH264: boolean;
  block60fps: boolean;
  blockHdr: boolean;
}

export interface PlaybackGuardsSettings {
  disableStableVolume: boolean;
  disableAmbientMode: boolean;
  disableVoiceBoost: boolean;
  blockAutoDubbed: boolean;
  showGuardToast: boolean;
}

export interface ReturnYouTubeDislikeSettings {
  enabled: boolean;
  showRatioBar: boolean;
}

export interface RydVoteData {
  id: string;
  likes: number;
  dislikes: number;
  rating: number;
  viewCount: number;
  deleted: boolean;
  fetchedAt: number;
}

export interface WheelControlsSettings {
  enabled: boolean;
  volumeStep: number;
  seekStepSec: number;
  speedStep: number;
  enableVolumeWheel: boolean;
  enableSeekWheel: boolean;
  enableShiftSpeedWheel: boolean;
}

export interface LinkCleanerSettings {
  enabled: boolean;
  unwrapRedirects: boolean;
  stripTrackingParams: boolean;
  cleanClipboardCopy: boolean;
}

export type ChannelDefaultTab = 'none' | 'videos' | 'shorts' | 'streams' | 'playlists';

export interface PlaybackQolSettings {
  autoConfirmContinueWatching: boolean;
  pauseAutoRewindSec: number;
  autoExitFullscreenOnEnd: boolean;
  autoPauseOnTabHide: boolean;
  autoResumeOnTabShow: boolean;
  channelDefaultTab: ChannelDefaultTab;
  enableFrameStepper: boolean;
  instantReplaySec: number;
}

export interface BlockedChannelEntry {
  identifier: string;
  label?: string;
  addedAt: number;
  snoozeUntil?: number | null;
}

export interface FeedFilterSettings {
  enabled: boolean;
  blockedChannels: BlockedChannelEntry[];
  blockedKeywords: string[];
  hideAutoDubbedCards: boolean;
  hideLiveStreams: boolean;
  hidePremieres: boolean;
  hideMixes: boolean;
  hideWatchedCards: boolean;
  dimWatchedCards: boolean;
  minViews: number;
  maxAgeDays: number;
}

export interface ActiveMediaStreamInfo {
  qualityLabel: string | null;
  qualityLevel: VideoQualityLevel | null;
  availableQualities: VideoQualityLevel[];
  videoCodec: string | null;
  audioCodec: string | null;
  fps: number | null;
  isHdr: boolean;
  resolution: string | null;
  audioTrackName?: string | null;
  audioTrackOriginalForced?: boolean;
  stableVolumeDisabled?: boolean;
  ambientModeDisabled?: boolean;
  voiceBoostDisabled?: boolean;
}

export interface SpeedSettings {
  enabled: boolean;
  defaultSpeed: number;
  step: number;
  rememberChannelSpeed: boolean;
  channelSpeeds: Record<string, number>;
  holdBoostEnabled: boolean;
  holdBoostKey: string;
  holdBoostSpeed: number;
}

export interface AudioSettings {
  /** 100 to 300 (%). 100 = default bypass. */
  boostPercent: number;
  nightMode: boolean;
  monoDownmix: boolean;
}

export interface DeClickbaitSettings {
  normalizeTitles: boolean;
  replaceThumbnails: boolean;
}

export interface ScreenshotSettings {
  format: 'png' | 'webp';
  copyToClipboard: boolean;
  downloadFile: boolean;
}

export interface PlayerControlsSettings {
  enabled: boolean;
  showScreenshot: boolean;
  showAbLoop: boolean;
  showBookmark: boolean;
  showSponsorSubmit: boolean;
  showCommandPalette: boolean;
}

export interface EnhancerSettings {
  speed: SpeedSettings;
  audio: AudioSettings;
  quality: QualityLockSettings;
  codec: CodecLockSettings;
  playbackGuards: PlaybackGuardsSettings;
  ryd: ReturnYouTubeDislikeSettings;
  wheelControls: WheelControlsSettings;
  linkCleaner: LinkCleanerSettings;
  playbackQol: PlaybackQolSettings;
  declickbait: DeClickbaitSettings;
  screenshot: ScreenshotSettings;
  playerControls: PlayerControlsSettings;
  redirectShortsToWatch: boolean;
  autoTheaterMode: boolean;
  disableAutoplay: boolean;
  singleActiveVideoTab: boolean;
  showRemainingTime: boolean;
  alwaysShowRemainingTime: boolean;
  keyboardShortcutsEnabled: boolean;
  commandPaletteEnabled: boolean;
  abLoopEnabled: boolean;
  bookmarksEnabled: boolean;
}

// ============================================================================
// Active Video State (Popup <-> Content Script)
// ============================================================================

export interface ActiveVideoState {
  videoId: string;
  title: string;
  channelName: string;
  channelId: string;
  currentTimeSec: number;
  durationSec: number;
  paused: boolean;
  playbackRate: number;
  muted: boolean;
  abLoop: {
    a: number | null;
    b: number | null;
    active: boolean;
  };
  audio: {
    boostPercent: number;
    nightMode: boolean;
    monoDownmix: boolean;
  };
  isChannelWhitelisted: boolean;
  mediaInfo?: ActiveMediaStreamInfo | null;
}

// ============================================================================
// Master Settings & Full Backup
// ============================================================================

export type UITheme = 'system' | 'dark' | 'light';

export interface YTPPSettings {
  schemaVersion: number;
  /** Master extension power switch (ready by default; all individual features default OFF). */
  enabled: boolean;
  uiTheme: UITheme;
  history: HistorySettings;
  sponsorBlock: SponsorBlockSettings;
  elements: ElementControllerSettings;
  feedFilters: FeedFilterSettings;
  enhancer: EnhancerSettings;
}

export interface YTPPFullExportBundle {
  app: 'YTPP';
  schemaVersion: number;
  exportedAt: number;
  settings: YTPPSettings;
  history?: HistoryExportBundle;
  sponsorBlockStats?: SponsorBlockStats;
}
