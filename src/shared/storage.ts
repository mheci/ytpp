import { getBrowser } from './browser.js';
import {
  createDefaultSettings,
  DEFAULT_CATEGORY_COLORS,
  DEFAULT_CATEGORY_POLICIES,
  DEFAULT_SPONSORBLOCK_STATS,
  SETTINGS_SCHEMA_VERSION,
} from './defaults.js';
import type {
  BlockedChannelEntry,
  CategorySkipPolicy,
  ChannelDefaultTab,
  CodecPreset,
  CustomElementRule,
  DeepPartial,
  ElementPreset,
  QualityFallbackStrategy,
  SponsorBlockStats,
  SponsorCategory,
  UITheme,
  VideoQualityLevel,
  YTPPSettings,
} from './types.js';

export const YTPP_SETTINGS_KEY = 'ytpp_settings';
export const YTPP_COMPILED_CSS_KEY = 'ytpp_compiled_css';
export const YTPP_SB_STATS_KEY = 'ytpp_sb_stats';

const VALID_POLICIES = new Set<CategorySkipPolicy>([
  'auto-skip',
  'manual-skip',
  'show-only',
  'ignore',
]);

const VALID_THEMES = new Set<UITheme>(['system', 'dark', 'light']);

const VALID_QUALITY_LEVELS = new Set<VideoQualityLevel>([
  'auto',
  'highres',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
]);

const VALID_FALLBACK_STRATEGIES = new Set<QualityFallbackStrategy>([
  'nearest-lower',
  'nearest-higher',
]);

const VALID_CODEC_PRESETS = new Set<CodecPreset>(['auto', 'h264', 'vp9', 'av1', 'custom']);

const VALID_CHANNEL_TABS = new Set<ChannelDefaultTab>([
  'none',
  'videos',
  'shorts',
  'streams',
  'playlists',
]);

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function clampNumber(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function asString(val: unknown, fallback: string): string {
  return typeof val === 'string' ? val : fallback;
}

function asStringArray(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return [...fallback];
  return val.filter((item): item is string => typeof item === 'string');
}

function sanitizeCustomRules(val: unknown): CustomElementRule[] {
  if (!Array.isArray(val)) return [];
  const out: CustomElementRule[] = [];
  for (const item of val) {
    if (!isRecord(item)) continue;
    const id = asString(item.id, '');
    const selector = asString(item.selector, '');
    if (!id || !selector) continue;
    const mode =
      item.cssMode === 'blur' || item.cssMode === 'dim' || item.cssMode === 'hide'
        ? item.cssMode
        : 'hide';
    out.push({
      id,
      label: asString(item.label, selector),
      selector,
      enabled: asBool(item.enabled, true),
      cssMode: mode,
      createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
    });
  }
  return out;
}

function sanitizeCustomPresets(val: unknown): ElementPreset[] {
  if (!Array.isArray(val)) return [];
  const out: ElementPreset[] = [];
  for (const item of val) {
    if (!isRecord(item)) continue;
    const id = asString(item.id, '');
    const name = asString(item.name, '');
    if (!id || !name) continue;
    out.push({
      id,
      name,
      description: asString(item.description, ''),
      builtIn: false,
      enabledRuleIds: asStringArray(item.enabledRuleIds, []),
      homeGridColumns:
        item.homeGridColumns === null
          ? null
          : typeof item.homeGridColumns === 'number'
            ? clampNumber(item.homeGridColumns, 4, 2, 8)
            : null,
    });
  }
  return out;
}

function sanitizeBlockedChannels(val: unknown): BlockedChannelEntry[] {
  if (!Array.isArray(val)) return [];
  const out: BlockedChannelEntry[] = [];
  for (const item of val) {
    if (!isRecord(item)) continue;
    const identifier = asString(item.identifier, '').trim();
    if (!identifier) continue;
    const label = asString(item.label, '').trim();
    const snoozeUntil =
      item.snoozeUntil === null
        ? null
        : typeof item.snoozeUntil === 'number' && Number.isFinite(item.snoozeUntil)
          ? item.snoozeUntil
          : null;
    out.push({
      identifier,
      ...(label ? { label } : {}),
      addedAt:
        typeof item.addedAt === 'number' && Number.isFinite(item.addedAt)
          ? item.addedAt
          : Date.now(),
      snoozeUntil,
    });
  }
  return out;
}

/**
 * Validates and merges any persisted or partial settings object onto current defaults.
 * Safe against missing keys, older schema versions, or corrupted values.
 */
export function deepMergeSettings(input: unknown, base?: YTPPSettings): YTPPSettings {
  const defaults = base ? structuredClone(base) : createDefaultSettings();
  if (!isRecord(input)) return defaults;

  const enabled = asBool(input.enabled, defaults.enabled);

  const uiTheme =
    typeof input.uiTheme === 'string' && VALID_THEMES.has(input.uiTheme as UITheme)
      ? (input.uiTheme as UITheme)
      : defaults.uiTheme;

  // History
  const rawHistory = isRecord(input.history) ? input.history : {};
  const history = {
    enabled: asBool(rawHistory.enabled, defaults.history.enabled),
    trackingPaused: asBool(rawHistory.trackingPaused, defaults.history.trackingPaused),
    incognitoPause: asBool(rawHistory.incognitoPause, defaults.history.incognitoPause),
    completionThreshold: clampNumber(
      rawHistory.completionThreshold,
      defaults.history.completionThreshold,
      0.5,
      1,
    ),
    resumePromptEnabled: asBool(
      rawHistory.resumePromptEnabled,
      defaults.history.resumePromptEnabled,
    ),
    autoResume: asBool(rawHistory.autoResume, defaults.history.autoResume),
    minResumeSec: clampNumber(rawHistory.minResumeSec, defaults.history.minResumeSec, 0, 600),
    minRemainingSec: clampNumber(
      rawHistory.minRemainingSec,
      defaults.history.minRemainingSec,
      0,
      600,
    ),
    rewindBufferSec: clampNumber(
      rawHistory.rewindBufferSec,
      defaults.history.rewindBufferSec,
      0,
      15,
    ),
    respectUrlTimestamp: asBool(
      rawHistory.respectUrlTimestamp,
      defaults.history.respectUrlTimestamp,
    ),
    autoDismissSec: clampNumber(rawHistory.autoDismissSec, defaults.history.autoDismissSec, 0, 60),
    retentionDays: clampNumber(rawHistory.retentionDays, defaults.history.retentionDays, 0, 3650),
  };

  // SponsorBlock
  const rawSb = isRecord(input.sponsorBlock) ? input.sponsorBlock : {};
  const categoryPolicies = { ...defaults.sponsorBlock.categoryPolicies };
  if (isRecord(rawSb.categoryPolicies)) {
    for (const cat of Object.keys(DEFAULT_CATEGORY_POLICIES) as SponsorCategory[]) {
      const candidate = rawSb.categoryPolicies[cat];
      if (typeof candidate === 'string' && VALID_POLICIES.has(candidate as CategorySkipPolicy)) {
        categoryPolicies[cat] = candidate as CategorySkipPolicy;
      }
    }
  }
  const categoryColors = { ...defaults.sponsorBlock.categoryColors };
  if (isRecord(rawSb.categoryColors)) {
    for (const cat of Object.keys(DEFAULT_CATEGORY_COLORS) as SponsorCategory[]) {
      const candidate = rawSb.categoryColors[cat];
      if (typeof candidate === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(candidate)) {
        categoryColors[cat] = candidate;
      }
    }
  }
  let apiBaseUrl = asString(rawSb.apiBaseUrl, defaults.sponsorBlock.apiBaseUrl).trim();
  if (!/^https:\/\/[^\s]+$/i.test(apiBaseUrl)) {
    apiBaseUrl = defaults.sponsorBlock.apiBaseUrl;
  } else {
    apiBaseUrl = apiBaseUrl.replace(/\/+$/, '');
  }

  const sponsorBlock = {
    enabled: asBool(rawSb.enabled, defaults.sponsorBlock.enabled),
    apiBaseUrl,
    userId: asString(rawSb.userId, defaults.sponsorBlock.userId),
    categoryPolicies,
    categoryColors,
    minSegmentDurationSec: clampNumber(
      rawSb.minSegmentDurationSec,
      defaults.sponsorBlock.minSegmentDurationSec,
      0,
      30,
    ),
    minVotes: clampNumber(rawSb.minVotes, defaults.sponsorBlock.minVotes, -10, 100),
    showProgressBarSegments: asBool(
      rawSb.showProgressBarSegments,
      defaults.sponsorBlock.showProgressBarSegments,
    ),
    showSkipNotice: asBool(rawSb.showSkipNotice, defaults.sponsorBlock.showSkipNotice),
    skipNoticeDurationSec: clampNumber(
      rawSb.skipNoticeDurationSec,
      defaults.sponsorBlock.skipNoticeDurationSec,
      1,
      30,
    ),
    trackViewCount: asBool(rawSb.trackViewCount, defaults.sponsorBlock.trackViewCount),
    whitelistedChannels: asStringArray(
      rawSb.whitelistedChannels,
      defaults.sponsorBlock.whitelistedChannels,
    ),
    showSubmitButton: asBool(rawSb.showSubmitButton, defaults.sponsorBlock.showSubmitButton),
  };

  // Element Controller
  const rawEl = isRecord(input.elements) ? input.elements : {};
  const homeGridColumns =
    rawEl.homeGridColumns === null
      ? null
      : typeof rawEl.homeGridColumns === 'number'
        ? clampNumber(rawEl.homeGridColumns, 4, 2, 8)
        : defaults.elements.homeGridColumns;

  const elements = {
    enabled: asBool(rawEl.enabled, defaults.elements.enabled),
    activePresetId: asString(rawEl.activePresetId, defaults.elements.activePresetId),
    enabledRuleIds:
      rawEl.enabledRuleIds !== undefined
        ? asStringArray(rawEl.enabledRuleIds, defaults.elements.enabledRuleIds)
        : [...defaults.elements.enabledRuleIds],
    customRules:
      rawEl.customRules !== undefined
        ? sanitizeCustomRules(rawEl.customRules)
        : [...defaults.elements.customRules],
    customPresets:
      rawEl.customPresets !== undefined
        ? sanitizeCustomPresets(rawEl.customPresets)
        : [...defaults.elements.customPresets],
    homeGridColumns,
  };

  // Enhancer
  const rawEnh = isRecord(input.enhancer) ? input.enhancer : {};
  const rawSpeed = isRecord(rawEnh.speed) ? rawEnh.speed : {};
  const channelSpeeds: Record<string, number> =
    rawSpeed.channelSpeeds !== undefined
      ? {}
      : { ...defaults.enhancer.speed.channelSpeeds };
  if (isRecord(rawSpeed.channelSpeeds)) {
    for (const [k, v] of Object.entries(rawSpeed.channelSpeeds)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0.25 && v <= 4) {
        channelSpeeds[k] = Math.round(v * 100) / 100;
      }
    }
  }

  const rawAudio = isRecord(rawEnh.audio) ? rawEnh.audio : {};
  const rawQuality = isRecord(rawEnh.quality) ? rawEnh.quality : {};
  const rawCodec = isRecord(rawEnh.codec) ? rawEnh.codec : {};
  const rawGuards = isRecord(rawEnh.playbackGuards) ? rawEnh.playbackGuards : {};
  const rawRyd = isRecord(rawEnh.ryd) ? rawEnh.ryd : {};
  const rawWheel = isRecord(rawEnh.wheelControls) ? rawEnh.wheelControls : {};
  const rawLinkCleaner = isRecord(rawEnh.linkCleaner) ? rawEnh.linkCleaner : {};
  const rawQol = isRecord(rawEnh.playbackQol) ? rawEnh.playbackQol : {};
  const rawDeclick = isRecord(rawEnh.declickbait) ? rawEnh.declickbait : {};

  // Feed Content Filters (top-level)
  const rawFeed = isRecord(input.feedFilters) ? input.feedFilters : {};
  const feedFilters = {
    enabled: asBool(rawFeed.enabled, defaults.feedFilters.enabled),
    blockedChannels:
      rawFeed.blockedChannels !== undefined
        ? sanitizeBlockedChannels(rawFeed.blockedChannels)
        : [...defaults.feedFilters.blockedChannels],
    blockedKeywords:
      rawFeed.blockedKeywords !== undefined
        ? asStringArray(rawFeed.blockedKeywords, [])
            .map((k) => k.trim())
            .filter(Boolean)
        : [...defaults.feedFilters.blockedKeywords],
    hideAutoDubbedCards: asBool(
      rawFeed.hideAutoDubbedCards,
      defaults.feedFilters.hideAutoDubbedCards,
    ),
    hideLiveStreams: asBool(rawFeed.hideLiveStreams, defaults.feedFilters.hideLiveStreams),
    hidePremieres: asBool(rawFeed.hidePremieres, defaults.feedFilters.hidePremieres),
    hideMixes: asBool(rawFeed.hideMixes, defaults.feedFilters.hideMixes),
    hideWatchedCards: asBool(rawFeed.hideWatchedCards, defaults.feedFilters.hideWatchedCards),
    dimWatchedCards: asBool(rawFeed.dimWatchedCards, defaults.feedFilters.dimWatchedCards),
    minViews: clampNumber(rawFeed.minViews, defaults.feedFilters.minViews, 0, 1_000_000_000),
    maxAgeDays: clampNumber(rawFeed.maxAgeDays, defaults.feedFilters.maxAgeDays, 0, 36500),
  };

  const channelDefaultTab: ChannelDefaultTab =
    typeof rawQol.channelDefaultTab === 'string' &&
    VALID_CHANNEL_TABS.has(rawQol.channelDefaultTab as ChannelDefaultTab)
      ? (rawQol.channelDefaultTab as ChannelDefaultTab)
      : defaults.enhancer.playbackQol.channelDefaultTab;
  const rawShot = isRecord(rawEnh.screenshot) ? rawEnh.screenshot : {};
  const rawControls = isRecord(rawEnh.playerControls) ? rawEnh.playerControls : {};

  const channelQualities: Record<string, VideoQualityLevel> =
    rawQuality.channelQualities !== undefined
      ? {}
      : { ...defaults.enhancer.quality.channelQualities };
  if (isRecord(rawQuality.channelQualities)) {
    for (const [k, v] of Object.entries(rawQuality.channelQualities)) {
      if (typeof v === 'string' && VALID_QUALITY_LEVELS.has(v as VideoQualityLevel)) {
        channelQualities[k] = v as VideoQualityLevel;
      }
    }
  }

  const targetQuality: VideoQualityLevel =
    typeof rawQuality.targetQuality === 'string' &&
    VALID_QUALITY_LEVELS.has(rawQuality.targetQuality as VideoQualityLevel)
      ? (rawQuality.targetQuality as VideoQualityLevel)
      : defaults.enhancer.quality.targetQuality;

  const fallbackStrategy: QualityFallbackStrategy =
    typeof rawQuality.fallbackStrategy === 'string' &&
    VALID_FALLBACK_STRATEGIES.has(rawQuality.fallbackStrategy as QualityFallbackStrategy)
      ? (rawQuality.fallbackStrategy as QualityFallbackStrategy)
      : defaults.enhancer.quality.fallbackStrategy;

  const codecPreset: CodecPreset =
    typeof rawCodec.preset === 'string' && VALID_CODEC_PRESETS.has(rawCodec.preset as CodecPreset)
      ? (rawCodec.preset as CodecPreset)
      : defaults.enhancer.codec.preset;

  const blockAv1 = asBool(rawCodec.blockAv1, defaults.enhancer.codec.blockAv1);
  const blockVp9 = asBool(rawCodec.blockVp9, defaults.enhancer.codec.blockVp9);
  // Safety guard: never allow all 3 video codecs to be blocked simultaneously
  const rawBlockH264 = asBool(rawCodec.blockH264, defaults.enhancer.codec.blockH264);
  const blockH264 = blockAv1 && blockVp9 && rawBlockH264 ? false : rawBlockH264;

  const enhancer = {
    speed: {
      enabled: asBool(rawSpeed.enabled, defaults.enhancer.speed.enabled),
      defaultSpeed: clampNumber(
        rawSpeed.defaultSpeed,
        defaults.enhancer.speed.defaultSpeed,
        0.25,
        4,
      ),
      step: clampNumber(rawSpeed.step, defaults.enhancer.speed.step, 0.05, 1),
      rememberChannelSpeed: asBool(
        rawSpeed.rememberChannelSpeed,
        defaults.enhancer.speed.rememberChannelSpeed,
      ),
      channelSpeeds,
      holdBoostEnabled: asBool(
        rawSpeed.holdBoostEnabled,
        defaults.enhancer.speed.holdBoostEnabled,
      ),
      holdBoostKey: asString(rawSpeed.holdBoostKey, defaults.enhancer.speed.holdBoostKey),
      holdBoostSpeed: clampNumber(
        rawSpeed.holdBoostSpeed,
        defaults.enhancer.speed.holdBoostSpeed,
        1.25,
        4,
      ),
    },
    audio: {
      boostPercent: clampNumber(
        rawAudio.boostPercent,
        defaults.enhancer.audio.boostPercent,
        0,
        300,
      ),
      nightMode: asBool(rawAudio.nightMode, defaults.enhancer.audio.nightMode),
      monoDownmix: asBool(rawAudio.monoDownmix, defaults.enhancer.audio.monoDownmix),
    },
    quality: {
      enabled: asBool(rawQuality.enabled, defaults.enhancer.quality.enabled),
      targetQuality,
      fallbackStrategy,
      lockAgainstDowngrade: asBool(
        rawQuality.lockAgainstDowngrade,
        defaults.enhancer.quality.lockAgainstDowngrade,
      ),
      respectManualOverride: asBool(
        rawQuality.respectManualOverride,
        defaults.enhancer.quality.respectManualOverride,
      ),
      skipPaygatedOnly: asBool(
        rawQuality.skipPaygatedOnly,
        defaults.enhancer.quality.skipPaygatedOnly,
      ),
      channelQualities,
    },
    codec: {
      enabled: asBool(rawCodec.enabled, defaults.enhancer.codec.enabled),
      preset: codecPreset,
      blockAv1,
      blockVp9,
      blockH264,
      block60fps: asBool(rawCodec.block60fps, defaults.enhancer.codec.block60fps),
      blockHdr: asBool(rawCodec.blockHdr, defaults.enhancer.codec.blockHdr),
    },
    playbackGuards: {
      disableStableVolume: asBool(
        rawGuards.disableStableVolume,
        defaults.enhancer.playbackGuards.disableStableVolume,
      ),
      disableAmbientMode: asBool(
        rawGuards.disableAmbientMode,
        defaults.enhancer.playbackGuards.disableAmbientMode,
      ),
      disableVoiceBoost: asBool(
        rawGuards.disableVoiceBoost,
        defaults.enhancer.playbackGuards.disableVoiceBoost,
      ),
      blockAutoDubbed: asBool(
        rawGuards.blockAutoDubbed,
        defaults.enhancer.playbackGuards.blockAutoDubbed,
      ),
      showGuardToast: asBool(
        rawGuards.showGuardToast,
        defaults.enhancer.playbackGuards.showGuardToast,
      ),
    },
    ryd: {
      enabled: asBool(rawRyd.enabled, defaults.enhancer.ryd.enabled),
      showRatioBar: asBool(rawRyd.showRatioBar, defaults.enhancer.ryd.showRatioBar),
    },
    wheelControls: {
      enabled: asBool(rawWheel.enabled, defaults.enhancer.wheelControls.enabled),
      volumeStep: clampNumber(rawWheel.volumeStep, defaults.enhancer.wheelControls.volumeStep, 1, 25),
      seekStepSec: clampNumber(
        rawWheel.seekStepSec,
        defaults.enhancer.wheelControls.seekStepSec,
        1,
        60,
      ),
      speedStep: clampNumber(
        rawWheel.speedStep,
        defaults.enhancer.wheelControls.speedStep,
        0.05,
        1,
      ),
      enableVolumeWheel: asBool(
        rawWheel.enableVolumeWheel,
        defaults.enhancer.wheelControls.enableVolumeWheel,
      ),
      enableSeekWheel: asBool(
        rawWheel.enableSeekWheel,
        defaults.enhancer.wheelControls.enableSeekWheel,
      ),
      enableShiftSpeedWheel: asBool(
        rawWheel.enableShiftSpeedWheel,
        defaults.enhancer.wheelControls.enableShiftSpeedWheel,
      ),
    },
    linkCleaner: {
      enabled: asBool(rawLinkCleaner.enabled, defaults.enhancer.linkCleaner.enabled),
      unwrapRedirects: asBool(
        rawLinkCleaner.unwrapRedirects,
        defaults.enhancer.linkCleaner.unwrapRedirects,
      ),
      stripTrackingParams: asBool(
        rawLinkCleaner.stripTrackingParams,
        defaults.enhancer.linkCleaner.stripTrackingParams,
      ),
      cleanClipboardCopy: asBool(
        rawLinkCleaner.cleanClipboardCopy,
        defaults.enhancer.linkCleaner.cleanClipboardCopy,
      ),
    },
    playbackQol: {
      autoConfirmContinueWatching: asBool(
        rawQol.autoConfirmContinueWatching,
        defaults.enhancer.playbackQol.autoConfirmContinueWatching,
      ),
      pauseAutoRewindSec: clampNumber(
        rawQol.pauseAutoRewindSec,
        defaults.enhancer.playbackQol.pauseAutoRewindSec,
        0,
        30,
      ),
      autoExitFullscreenOnEnd: asBool(
        rawQol.autoExitFullscreenOnEnd,
        defaults.enhancer.playbackQol.autoExitFullscreenOnEnd,
      ),
      autoPauseOnTabHide: asBool(
        rawQol.autoPauseOnTabHide,
        defaults.enhancer.playbackQol.autoPauseOnTabHide,
      ),
      autoResumeOnTabShow: asBool(
        rawQol.autoResumeOnTabShow,
        defaults.enhancer.playbackQol.autoResumeOnTabShow,
      ),
      channelDefaultTab,
      enableFrameStepper: asBool(
        rawQol.enableFrameStepper,
        defaults.enhancer.playbackQol.enableFrameStepper,
      ),
      instantReplaySec: clampNumber(
        rawQol.instantReplaySec,
        defaults.enhancer.playbackQol.instantReplaySec,
        1,
        60,
      ),
    },
    declickbait: {
      normalizeTitles: asBool(
        rawDeclick.normalizeTitles,
        defaults.enhancer.declickbait.normalizeTitles,
      ),
      replaceThumbnails: asBool(
        rawDeclick.replaceThumbnails,
        defaults.enhancer.declickbait.replaceThumbnails,
      ),
    },
    screenshot: {
      format: (rawShot.format === 'webp' || rawShot.format === 'png'
        ? rawShot.format
        : defaults.enhancer.screenshot.format) as 'png' | 'webp',
      copyToClipboard: asBool(
        rawShot.copyToClipboard,
        defaults.enhancer.screenshot.copyToClipboard,
      ),
      downloadFile: asBool(rawShot.downloadFile, defaults.enhancer.screenshot.downloadFile),
    },
    playerControls: {
      enabled: asBool(rawControls.enabled, defaults.enhancer.playerControls.enabled),
      showScreenshot: asBool(
        rawControls.showScreenshot,
        defaults.enhancer.playerControls.showScreenshot,
      ),
      showAbLoop: asBool(rawControls.showAbLoop, defaults.enhancer.playerControls.showAbLoop),
      showBookmark: asBool(
        rawControls.showBookmark,
        defaults.enhancer.playerControls.showBookmark,
      ),
      showSponsorSubmit: asBool(
        rawControls.showSponsorSubmit,
        defaults.enhancer.playerControls.showSponsorSubmit,
      ),
      showCommandPalette: asBool(
        rawControls.showCommandPalette,
        defaults.enhancer.playerControls.showCommandPalette,
      ),
    },
    redirectShortsToWatch: asBool(
      rawEnh.redirectShortsToWatch,
      defaults.enhancer.redirectShortsToWatch,
    ),
    autoTheaterMode: asBool(rawEnh.autoTheaterMode, defaults.enhancer.autoTheaterMode),
    disableAutoplay: asBool(rawEnh.disableAutoplay, defaults.enhancer.disableAutoplay),
    singleActiveVideoTab: asBool(
      rawEnh.singleActiveVideoTab,
      defaults.enhancer.singleActiveVideoTab,
    ),
    showRemainingTime: asBool(rawEnh.showRemainingTime, defaults.enhancer.showRemainingTime),
    alwaysShowRemainingTime: asBool(
      rawEnh.alwaysShowRemainingTime,
      defaults.enhancer.alwaysShowRemainingTime,
    ),
    keyboardShortcutsEnabled: asBool(
      rawEnh.keyboardShortcutsEnabled,
      defaults.enhancer.keyboardShortcutsEnabled,
    ),
    commandPaletteEnabled: asBool(
      rawEnh.commandPaletteEnabled,
      defaults.enhancer.commandPaletteEnabled,
    ),
    abLoopEnabled: asBool(rawEnh.abLoopEnabled, defaults.enhancer.abLoopEnabled),
    bookmarksEnabled: asBool(rawEnh.bookmarksEnabled, defaults.enhancer.bookmarksEnabled),
  };

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    enabled,
    uiTheme,
    history,
    sponsorBlock,
    elements,
    feedFilters,
    enhancer,
  };
}

export async function loadSettings(): Promise<YTPPSettings> {
  const api = getBrowser();
  if (!api?.storage?.local) return createDefaultSettings();
  try {
    const result = await api.storage.local.get(YTPP_SETTINGS_KEY);
    return deepMergeSettings(result[YTPP_SETTINGS_KEY]);
  } catch {
    return createDefaultSettings();
  }
}

export async function saveSettings(settings: YTPPSettings): Promise<void> {
  const api = getBrowser();
  if (!api?.storage?.local) return;
  const validated = deepMergeSettings(settings);
  await api.storage.local.set({ [YTPP_SETTINGS_KEY]: validated });
}

export async function updateSettings(patch: DeepPartial<YTPPSettings>): Promise<YTPPSettings> {
  const current = await loadSettings();
  const next = deepMergeSettings(patch, current);
  await saveSettings(next);
  return next;
}

export async function resetSettings(): Promise<YTPPSettings> {
  const fresh = createDefaultSettings();
  await saveSettings(fresh);
  return fresh;
}

export function onSettingsChanged(
  listener: (next: YTPPSettings, prev?: YTPPSettings) => void,
): () => void {
  const api = getBrowser();
  if (!api?.storage?.onChanged) return () => undefined;

  const handler = (
    changes: Record<string, browser.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'local') return;
    const change = changes[YTPP_SETTINGS_KEY];
    if (!change) return;
    const next = deepMergeSettings(change.newValue);
    const prev = change.oldValue !== undefined ? deepMergeSettings(change.oldValue) : undefined;
    listener(next, prev);
  };

  api.storage.onChanged.addListener(handler);
  return () => {
    api.storage.onChanged.removeListener(handler);
  };
}

export async function loadCompiledCss(): Promise<string> {
  const api = getBrowser();
  if (!api?.storage?.local) return '';
  try {
    const res = await api.storage.local.get(YTPP_COMPILED_CSS_KEY);
    return typeof res[YTPP_COMPILED_CSS_KEY] === 'string'
      ? (res[YTPP_COMPILED_CSS_KEY] as string)
      : '';
  } catch {
    return '';
  }
}

export async function saveCompiledCss(css: string): Promise<void> {
  const api = getBrowser();
  if (!api?.storage?.local) return;
  await api.storage.local.set({ [YTPP_COMPILED_CSS_KEY]: css });
}

export async function loadSponsorBlockStats(): Promise<SponsorBlockStats> {
  const api = getBrowser();
  if (!api?.storage?.local) return { ...DEFAULT_SPONSORBLOCK_STATS, byCategory: {} };
  try {
    const res = await api.storage.local.get(YTPP_SB_STATS_KEY);
    const raw = res[YTPP_SB_STATS_KEY];
    if (!isRecord(raw)) return { ...DEFAULT_SPONSORBLOCK_STATS, byCategory: {} };
    const byCategory: Partial<Record<SponsorCategory, number>> = {};
    if (isRecord(raw.byCategory)) {
      for (const [k, v] of Object.entries(raw.byCategory)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          byCategory[k as SponsorCategory] = v;
        }
      }
    }
    return {
      segmentsSkipped: clampNumber(raw.segmentsSkipped, 0, 0, Number.MAX_SAFE_INTEGER),
      timeSavedSec: clampNumber(raw.timeSavedSec, 0, 0, Number.MAX_SAFE_INTEGER),
      segmentsSubmitted: clampNumber(raw.segmentsSubmitted, 0, 0, Number.MAX_SAFE_INTEGER),
      votesCast: clampNumber(raw.votesCast, 0, 0, Number.MAX_SAFE_INTEGER),
      byCategory,
    };
  } catch {
    return { ...DEFAULT_SPONSORBLOCK_STATS, byCategory: {} };
  }
}

export async function saveSponsorBlockStats(stats: SponsorBlockStats): Promise<void> {
  const api = getBrowser();
  if (!api?.storage?.local) return;
  await api.storage.local.set({ [YTPP_SB_STATS_KEY]: stats });
}

/**
 * Deep clone helper using structuredClone with JSON fallback.
 */
export function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Master-switch zero-footprint projection.
 * When `settings.enabled` is false, returns an all-disabled projection preserving only UI theme.
 */
export function resolveEffectiveSettings(raw: YTPPSettings): YTPPSettings {
  if (raw.enabled) {
    return raw;
  }
  const off = createDefaultSettings();
  return {
    ...off,
    enabled: false,
    uiTheme: raw.uiTheme,
  };
}

/**
 * Single authoritative check for whether every user-facing feature in YTPP is OFF/neutral.
 */
export function areAllFeaturesOff(settings: YTPPSettings): boolean {
  const e = settings.enhancer;
  const g = e.playbackGuards;
  const q = e.playbackQol;
  return !(
    settings.history.enabled ||
    settings.sponsorBlock.enabled ||
    settings.elements.enabled ||
    settings.feedFilters.enabled ||
    e.quality.enabled ||
    e.codec.enabled ||
    e.ryd.enabled ||
    e.wheelControls.enabled ||
    e.linkCleaner.enabled ||
    e.speed.enabled ||
    e.playerControls.enabled ||
    e.audio.boostPercent !== 100 ||
    e.audio.nightMode ||
    e.audio.monoDownmix ||
    g.disableStableVolume ||
    g.disableAmbientMode ||
    g.disableVoiceBoost ||
    g.blockAutoDubbed ||
    e.redirectShortsToWatch ||
    e.autoTheaterMode ||
    e.disableAutoplay ||
    e.singleActiveVideoTab ||
    e.showRemainingTime ||
    e.commandPaletteEnabled ||
    e.keyboardShortcutsEnabled ||
    e.abLoopEnabled ||
    e.bookmarksEnabled ||
    e.declickbait.normalizeTitles ||
    e.declickbait.replaceThumbnails ||
    q.autoConfirmContinueWatching ||
    q.pauseAutoRewindSec > 0 ||
    q.autoExitFullscreenOnEnd ||
    q.autoPauseOnTabHide ||
    q.channelDefaultTab !== 'none' ||
    q.enableFrameStepper
  );
}

/**
 * Injectable storage seam: `browser.storage.local` in production, in-memory in tests.
 */
export interface StorageAdapter {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  subscribe(key: string, listener: (next: unknown, prev?: unknown) => void): () => void;
}

export function createMemoryStorageAdapter(initial?: Record<string, unknown>): StorageAdapter {
  const store = new Map<string, unknown>(Object.entries(initial ?? {}));
  const listeners = new Map<string, Set<(next: unknown, prev?: unknown) => void>>();
  return {
    async get(key) {
      return store.has(key) ? cloneValue(store.get(key)) : undefined;
    },
    async set(key, value) {
      const prev = store.has(key) ? cloneValue(store.get(key)) : undefined;
      const cloned = cloneValue(value);
      store.set(key, cloned);
      const set = listeners.get(key);
      if (set) {
        for (const fn of set) fn(cloneValue(cloned), prev);
      }
    },
    subscribe(key, listener) {
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
  };
}

export interface SettingsStore {
  load(): Promise<YTPPSettings>;
  save(settings: YTPPSettings): Promise<YTPPSettings>;
  update(patch: DeepPartial<YTPPSettings>): Promise<YTPPSettings>;
  reset(): Promise<YTPPSettings>;
  subscribe(listener: (next: YTPPSettings, prev?: YTPPSettings) => void): () => void;
}

export function createSettingsStore(adapter: StorageAdapter): SettingsStore {
  return {
    async load() {
      const raw = await adapter.get(YTPP_SETTINGS_KEY);
      return deepMergeSettings(raw);
    },
    async save(settings) {
      const normalized = deepMergeSettings(settings);
      await adapter.set(YTPP_SETTINGS_KEY, normalized);
      return normalized;
    },
    async update(patch) {
      const current = await this.load();
      const merged = deepMergeSettings(patch, current);
      await adapter.set(YTPP_SETTINGS_KEY, merged);
      return merged;
    },
    async reset() {
      const fresh = createDefaultSettings();
      await adapter.set(YTPP_SETTINGS_KEY, fresh);
      return fresh;
    },
    subscribe(listener) {
      return adapter.subscribe(YTPP_SETTINGS_KEY, (nextRaw, prevRaw) => {
        listener(
          deepMergeSettings(nextRaw),
          prevRaw !== undefined ? deepMergeSettings(prevRaw) : undefined,
        );
      });
    },
  };
}
