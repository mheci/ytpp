import type {
  CategorySkipPolicy,
  CodecLockSettings,
  ElementControllerSettings,
  EnhancerSettings,
  FeedFilterSettings,
  HistorySettings,
  LinkCleanerSettings,
  PlaybackGuardsSettings,
  PlaybackQolSettings,
  QualityLockSettings,
  ReturnYouTubeDislikeSettings,
  SponsorBlockSettings,
  SponsorBlockStats,
  SponsorCategory,
  WheelControlsSettings,
  YTPPSettings,
} from './types.js';

export const SETTINGS_SCHEMA_VERSION = 1;

export const DEFAULT_CATEGORY_POLICIES: Record<SponsorCategory, CategorySkipPolicy> = {
  sponsor: 'auto-skip',
  selfpromo: 'auto-skip',
  interaction: 'auto-skip',
  intro: 'manual-skip',
  outro: 'manual-skip',
  preview: 'manual-skip',
  filler: 'show-only',
  music_offtopic: 'auto-skip',
  exclusive_access: 'show-only',
  poi_highlight: 'show-only',
  chapter: 'show-only',
};

export const DEFAULT_CATEGORY_COLORS: Record<SponsorCategory, string> = {
  sponsor: '#00d400',
  selfpromo: '#ffff00',
  interaction: '#cc00ff',
  intro: '#00ffff',
  outro: '#0202ed',
  preview: '#008fd6',
  filler: '#7300ff',
  music_offtopic: '#ff9900',
  exclusive_access: '#008a5c',
  poi_highlight: '#ff1684',
  chapter: '#ffd983',
};

export const DEFAULT_HISTORY_SETTINGS: HistorySettings = {
  enabled: true,
  trackingPaused: false,
  incognitoPause: true,
  completionThreshold: 0.9,
  resumePromptEnabled: true,
  autoResume: false,
  minResumeSec: 15,
  minRemainingSec: 15,
  rewindBufferSec: 2,
  respectUrlTimestamp: true,
  autoDismissSec: 12,
  retentionDays: 0,
};

export const DEFAULT_SPONSORBLOCK_SETTINGS: SponsorBlockSettings = {
  enabled: true,
  apiBaseUrl: 'https://sponsor.ajay.app',
  userId: '',
  categoryPolicies: { ...DEFAULT_CATEGORY_POLICIES },
  categoryColors: { ...DEFAULT_CATEGORY_COLORS },
  minSegmentDurationSec: 0.5,
  minVotes: -1,
  showProgressBarSegments: true,
  showSkipNotice: true,
  skipNoticeDurationSec: 6,
  trackViewCount: false,
  whitelistedChannels: [],
  showSubmitButton: true,
};

export const DEFAULT_SPONSORBLOCK_STATS: SponsorBlockStats = {
  segmentsSkipped: 0,
  timeSavedSec: 0,
  segmentsSubmitted: 0,
  votesCast: 0,
  byCategory: {},
};

export const DEFAULT_ELEMENT_CONTROLLER_SETTINGS: ElementControllerSettings = {
  enabled: true,
  activePresetId: 'default',
  enabledRuleIds: [],
  customRules: [],
  customPresets: [],
  homeGridColumns: null,
};

export const DEFAULT_QUALITY_LOCK_SETTINGS: QualityLockSettings = {
  enabled: false,
  targetQuality: 'hd1080',
  fallbackStrategy: 'nearest-lower',
  lockAgainstDowngrade: true,
  respectManualOverride: true,
  skipPaygatedOnly: true,
  channelQualities: {},
};

export const DEFAULT_CODEC_LOCK_SETTINGS: CodecLockSettings = {
  enabled: false,
  preset: 'auto',
  blockAv1: false,
  blockVp9: false,
  blockH264: false,
  block60fps: false,
  blockHdr: false,
};

export const DEFAULT_PLAYBACK_GUARDS_SETTINGS: PlaybackGuardsSettings = {
  disableStableVolume: true,
  disableAmbientMode: true,
  disableVoiceBoost: true,
  blockAutoDubbed: true,
  showGuardToast: true,
};

export const DEFAULT_RYD_SETTINGS: ReturnYouTubeDislikeSettings = {
  enabled: true,
  showRatioBar: true,
};

export const DEFAULT_WHEEL_CONTROLS_SETTINGS: WheelControlsSettings = {
  enabled: true,
  volumeStep: 5,
  seekStepSec: 5,
  speedStep: 0.1,
  enableVolumeWheel: true,
  enableSeekWheel: true,
  enableShiftSpeedWheel: true,
};

export const DEFAULT_LINK_CLEANER_SETTINGS: LinkCleanerSettings = {
  enabled: true,
  unwrapRedirects: true,
  stripTrackingParams: true,
  cleanClipboardCopy: true,
};

export const DEFAULT_PLAYBACK_QOL_SETTINGS: PlaybackQolSettings = {
  autoConfirmContinueWatching: true,
  pauseAutoRewindSec: 0,
  autoExitFullscreenOnEnd: false,
  autoPauseOnTabHide: false,
  autoResumeOnTabShow: false,
  channelDefaultTab: 'none',
  enableFrameStepper: true,
  instantReplaySec: 10,
};

export const DEFAULT_FEED_FILTER_SETTINGS: FeedFilterSettings = {
  enabled: true,
  blockedChannels: [],
  blockedKeywords: [],
  hideAutoDubbedCards: false,
  hideLiveStreams: false,
  hidePremieres: false,
  hideMixes: false,
  hideWatchedCards: false,
  dimWatchedCards: false,
  minViews: 0,
  maxAgeDays: 0,
};

export const DEFAULT_ENHANCER_SETTINGS: EnhancerSettings = {
  speed: {
    defaultSpeed: 1,
    step: 0.25,
    rememberChannelSpeed: true,
    channelSpeeds: {},
    holdBoostEnabled: true,
    holdBoostKey: 'Space',
    holdBoostSpeed: 2,
  },
  audio: {
    boostPercent: 100,
    nightMode: false,
    monoDownmix: false,
  },
  quality: DEFAULT_QUALITY_LOCK_SETTINGS,
  codec: DEFAULT_CODEC_LOCK_SETTINGS,
  playbackGuards: DEFAULT_PLAYBACK_GUARDS_SETTINGS,
  ryd: DEFAULT_RYD_SETTINGS,
  wheelControls: DEFAULT_WHEEL_CONTROLS_SETTINGS,
  linkCleaner: DEFAULT_LINK_CLEANER_SETTINGS,
  playbackQol: DEFAULT_PLAYBACK_QOL_SETTINGS,
  declickbait: {
    normalizeTitles: false,
    replaceThumbnails: false,
  },
  screenshot: {
    format: 'png',
    copyToClipboard: true,
    downloadFile: true,
  },
  playerControls: {
    showScreenshot: true,
    showAbLoop: true,
    showBookmark: true,
    showSponsorSubmit: true,
    showCommandPalette: true,
  },
  redirectShortsToWatch: false,
  autoTheaterMode: false,
  disableAutoplay: false,
  singleActiveVideoTab: false,
  showRemainingTime: true,
  alwaysShowRemainingTime: false,
  keyboardShortcutsEnabled: true,
  commandPaletteEnabled: true,
  abLoopEnabled: true,
  bookmarksEnabled: true,
};

export const DEFAULT_SETTINGS: YTPPSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  uiTheme: 'system',
  history: DEFAULT_HISTORY_SETTINGS,
  sponsorBlock: DEFAULT_SPONSORBLOCK_SETTINGS,
  elements: DEFAULT_ELEMENT_CONTROLLER_SETTINGS,
  feedFilters: DEFAULT_FEED_FILTER_SETTINGS,
  enhancer: DEFAULT_ENHANCER_SETTINGS,
};

export function createDefaultSettings(): YTPPSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    uiTheme: DEFAULT_SETTINGS.uiTheme,
    history: { ...DEFAULT_HISTORY_SETTINGS },
    sponsorBlock: {
      ...DEFAULT_SPONSORBLOCK_SETTINGS,
      categoryPolicies: { ...DEFAULT_CATEGORY_POLICIES },
      categoryColors: { ...DEFAULT_CATEGORY_COLORS },
      whitelistedChannels: [],
    },
    elements: {
      ...DEFAULT_ELEMENT_CONTROLLER_SETTINGS,
      enabledRuleIds: [],
      customRules: [],
      customPresets: [],
    },
    feedFilters: {
      ...DEFAULT_FEED_FILTER_SETTINGS,
      blockedChannels: [],
      blockedKeywords: [],
    },
    enhancer: {
      ...DEFAULT_ENHANCER_SETTINGS,
      speed: {
        ...DEFAULT_ENHANCER_SETTINGS.speed,
        channelSpeeds: {},
      },
      audio: { ...DEFAULT_ENHANCER_SETTINGS.audio },
      quality: {
        ...DEFAULT_QUALITY_LOCK_SETTINGS,
        channelQualities: {},
      },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...DEFAULT_PLAYBACK_GUARDS_SETTINGS },
      ryd: { ...DEFAULT_RYD_SETTINGS },
      wheelControls: { ...DEFAULT_WHEEL_CONTROLS_SETTINGS },
      linkCleaner: { ...DEFAULT_LINK_CLEANER_SETTINGS },
      playbackQol: { ...DEFAULT_PLAYBACK_QOL_SETTINGS },
      declickbait: { ...DEFAULT_ENHANCER_SETTINGS.declickbait },
      screenshot: { ...DEFAULT_ENHANCER_SETTINGS.screenshot },
      playerControls: { ...DEFAULT_ENHANCER_SETTINGS.playerControls },
    },
  };
}
