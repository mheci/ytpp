/**
 * Pure Logic Core for YTPP Playback Quality Lock & Video Codec Control.
 * Zero DOM/browser runtime dependencies - safe for both MAIN-world and ISOLATED-world bundles.
 */

import type {
  ActiveMediaStreamInfo,
  CodecLockSettings,
  CodecPreset,
  PlaybackGuardsSettings,
  QualityFallbackStrategy,
  QualityLockSettings,
  VideoQualityLevel,
} from '@shared/types';
import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
  hasAnyPlaybackGuardEnabled,
  parsePlaybackGuardsSettings,
} from './playback-guards-core';
import { normalizeChannelKey } from './utils';

export type {
  ActiveMediaStreamInfo,
  CodecLockSettings,
  CodecPreset,
  PlaybackGuardsSettings,
  QualityFallbackStrategy,
  QualityLockSettings,
  VideoQualityLevel,
};

export type ConcreteQualityLevel = Exclude<VideoQualityLevel, 'auto'>;

export interface EffectiveCodecBlocks {
  enabled: boolean;
  blockAv1: boolean;
  blockVp9: boolean;
  blockH264: boolean;
  block60fps: boolean;
  blockHdr: boolean;
  safetyFallbackApplied: boolean;
}

export interface PlayerQualityDataItem {
  quality?: string;
  qualityLabel?: string;
  isPlayable?: boolean;
  paygatedQualityDetails?: unknown;
}

export interface MediaDecodingVideoConfigLike {
  contentType?: string;
  framerate?: number;
  transferFunction?: string;
  colorGamut?: string;
  hdrMetadataType?: string;
}

export interface MediaDecodingConfigurationLike {
  type?: string;
  video?: MediaDecodingVideoConfigLike;
  audio?: { contentType?: string };
}

export interface QualityCodecBridgeConfig {
  version: 1;
  quality: QualityLockSettings;
  codec: CodecLockSettings;
  playbackGuards?: PlaybackGuardsSettings;
  disableAutoplay?: boolean;
  resolvedTargetQuality: VideoQualityLevel;
}

export const YTPP_BRIDGE_STORAGE_KEY = '__ytpp_qc_cfg_v1__';
export const YTPP_QC_CONFIG_EVENT = 'ytpp:qc-config';
export const YTPP_QC_QUERY_MEDIA_EVENT = 'ytpp:qc-query-media';
export const YTPP_QC_MEDIA_INFO_EVENT = 'ytpp:qc-media-info';

export const QUALITY_LADDER: readonly ConcreteQualityLevel[] = [
  'highres',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
] as const;

const VALID_QUALITY_SET = new Set<string>(['auto', ...QUALITY_LADDER]);
const VALID_FALLBACK_SET = new Set<string>(['nearest-lower', 'nearest-higher']);
const VALID_CODEC_PRESET_SET = new Set<string>(['auto', 'h264', 'vp9', 'av1', 'custom']);

const QUALITY_LABEL_MAP: Record<VideoQualityLevel, string> = {
  auto: 'Auto',
  highres: '4320p (8K)',
  hd2160: '2160p (4K)',
  hd1440: '1440p (2K)',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
};

/**
 * Normalize an unknown quality string into a known `VideoQualityLevel`, or `null`.
 */
export function normalizeQualityLevel(level: string | null | undefined): VideoQualityLevel | null {
  if (typeof level !== 'string') return null;
  const trimmed = level.trim().toLowerCase();
  if (VALID_QUALITY_SET.has(trimmed)) {
    return trimmed as VideoQualityLevel;
  }
  return null;
}

/**
 * Format a `VideoQualityLevel` into a human-friendly display label.
 */
export function formatQualityLabel(level: VideoQualityLevel): string {
  return QUALITY_LABEL_MAP[level] ?? 'Auto';
}

/**
 * Resolve effective codec blocks from preset + granular flags.
 * CRITICAL SAFETY GUARD: never allows all 3 video codecs (AV1 + VP9 + H.264) to be blocked
 * simultaneously - automatically keeps H.264 unblocked so playback can never brick.
 */
export function resolveCodecBlocks(settings: CodecLockSettings): EffectiveCodecBlocks {
  if (!settings.enabled) {
    return {
      enabled: false,
      blockAv1: false,
      blockVp9: false,
      blockH264: false,
      block60fps: false,
      blockHdr: false,
      safetyFallbackApplied: false,
    };
  }

  let blockAv1 = false;
  let blockVp9 = false;
  let blockH264 = false;

  switch (settings.preset) {
    case 'auto':
      blockAv1 = false;
      blockVp9 = false;
      blockH264 = false;
      break;
    case 'h264':
      blockAv1 = true;
      blockVp9 = true;
      blockH264 = false;
      break;
    case 'vp9':
      blockAv1 = true;
      blockVp9 = false;
      blockH264 = false;
      break;
    case 'av1':
      blockAv1 = false;
      blockVp9 = true;
      blockH264 = false;
      break;
    case 'custom':
      blockAv1 = Boolean(settings.blockAv1);
      blockVp9 = Boolean(settings.blockVp9);
      blockH264 = Boolean(settings.blockH264);
      break;
  }

  let safetyFallbackApplied = false;
  if (blockAv1 && blockVp9 && blockH264) {
    blockH264 = false;
    safetyFallbackApplied = true;
  }

  return {
    enabled: true,
    blockAv1,
    blockVp9,
    blockH264,
    block60fps: Boolean(settings.block60fps),
    blockHdr: Boolean(settings.blockHdr),
    safetyFallbackApplied,
  };
}

/**
 * Check whether an AV1 codec token represents 10/12-bit or HDR transfer characteristics.
 * Handles both standard `av01.P.LLT.DD[.mono.chroma.primaries.transfer...]` and shorthand `av01.*.10M`/`10H`.
 */
function isAv1HdrCodecToken(lowerMime: string): boolean {
  // Standard 4+ field AV1 codec string: av01.<profile>.<level><tier>.<bitDepth>(...)
  const fullMatch = lowerMime.match(/\bav01\.(\d+)\.(\d+[mh])\.(\d+)(?:\.([0-9.]+))?/);
  if (fullMatch) {
    const bitDepth = fullMatch[3];
    if (bitDepth === '10' || bitDepth === '12') return true;
    const rest = fullMatch[4];
    if (rest) {
      // Fields after bitDepth: [mono, chroma, primaries, transfer, matrix, range]
      const extraParts = rest.split('.');
      const transfer = extraParts[3];
      if (transfer === '16' || transfer === '18') return true;
    }
    return false;
  }

  // Shorthand / custom AV1 HDR notation: av01.*.10M or av01.*.10H without explicit .08 bit depth
  if (/\bav01\.[^;,."']*\.10[mh](?=[;,."'\s]|$)/.test(lowerMime)) {
    return true;
  }

  return false;
}

/**
 * Determine whether a MIME string (from `MediaSource.isTypeSupported` or `canPlayType`)
 * should be blocked according to `CodecLockSettings`.
 * Never blocks audio-only MIME types (`audio/*`, `opus`, `mp4a`, etc.).
 */
export function shouldBlockCodecMime(mime: string, settings: CodecLockSettings): boolean {
  if (typeof mime !== 'string' || !mime.trim()) return false;

  const blocks = resolveCodecBlocks(settings);
  if (
    !blocks.enabled ||
    (!blocks.blockAv1 &&
      !blocks.blockVp9 &&
      !blocks.blockH264 &&
      !blocks.block60fps &&
      !blocks.blockHdr)
  ) {
    return false;
  }

  const lower = mime.trim().toLowerCase();

  // Never block audio-only MIME types
  if (lower.startsWith('audio/')) {
    return false;
  }

  // Video codec checks
  if (blocks.blockAv1 && /\bav01(?:\.[0-9a-z]+)*/.test(lower)) {
    return true;
  }
  if (blocks.blockVp9 && /\b(?:vp09(?:\.[0-9a-z]+)*|vp9|vp8)\b/.test(lower)) {
    return true;
  }
  if (blocks.blockH264 && /\b(?:avc1|avc3)(?:\.[0-9a-f]+)*/.test(lower)) {
    return true;
  }

  // 60fps / HFR check (any framerate > 30, including 48, 50, 60)
  if (blocks.block60fps) {
    const fpsMatch = lower.match(/\bframerate\s*=\s*([0-9]+(?:\.[0-9]+)?)/);
    if (fpsMatch?.[1]) {
      const fps = Number(fpsMatch[1]);
      if (Number.isFinite(fps) && fps > 30) {
        return true;
      }
    }
  }

  // HDR check (VP9 Profile 2, AV1 10-bit/HDR, PQ/HLG transfer, colorMetadata)
  if (blocks.blockHdr) {
    if (/\bvp09\.02\b/.test(lower)) return true;
    if (isAv1HdrCodecToken(lower)) return true;
    if (/\b(?:transferfunction|eotf)\s*=\s*["']?(?:pq|hlg|smpte2084|arib-std-b67)["']?/.test(lower)) {
      return true;
    }
    if (/\bcolormetadata\b/.test(lower) || /\b(?:bt2020|rec2020)\b/.test(lower)) {
      return true;
    }
  }

  return false;
}

/**
 * Determine whether a `navigator.mediaCapabilities.decodingInfo(config)` probe should be blocked.
 * Never blocks audio-only decoding probes (no `config.video`).
 */
export function shouldBlockDecodingConfig(
  config: MediaDecodingConfigurationLike | null | undefined,
  settings: CodecLockSettings,
): boolean {
  if (!config || !config.video) return false;

  const blocks = resolveCodecBlocks(settings);
  if (!blocks.enabled) return false;

  const video = config.video;
  if (typeof video.contentType === 'string' && shouldBlockCodecMime(video.contentType, settings)) {
    return true;
  }

  if (blocks.block60fps && typeof video.framerate === 'number' && Number.isFinite(video.framerate)) {
    if (video.framerate > 30) return true;
  }

  if (blocks.blockHdr) {
    const tf = typeof video.transferFunction === 'string' ? video.transferFunction.toLowerCase() : '';
    if (tf === 'pq' || tf === 'hlg') return true;

    const gamut = typeof video.colorGamut === 'string' ? video.colorGamut.toLowerCase() : '';
    if (gamut === 'rec2020') return true;

    if (typeof video.hdrMetadataType === 'string' && video.hdrMetadataType.trim().length > 0) {
      return true;
    }
  }

  return false;
}

/**
 * Resolve the target quality level for a channel, falling back to global targetQuality.
 */
export function resolveTargetQualityForChannel(
  settings: QualityLockSettings,
  channelId: string | null,
): VideoQualityLevel {
  if (channelId) {
    const normalizedKey = normalizeChannelKey(channelId) ?? channelId.toLowerCase();
    const override = settings.channelQualities[normalizedKey] ?? settings.channelQualities[channelId];
    const valid = normalizeQualityLevel(override);
    if (valid) return valid;
  }
  return normalizeQualityLevel(settings.targetQuality) ?? 'auto';
}

/**
 * Select the best playable quality level from YouTube's available qualities using
 * the target quality, optional paygated-only filter, and fallback strategy.
 */
export function selectBestQualityLevel(params: {
  target: VideoQualityLevel;
  availableLevels: readonly string[];
  availableQualityData?: readonly PlayerQualityDataItem[] | null;
  fallbackStrategy: QualityFallbackStrategy;
  skipPaygatedOnly: boolean;
}): ConcreteQualityLevel | null {
  const target = normalizeQualityLevel(params.target);
  if (!target || target === 'auto') return null;

  // Build paygated-only exclusion set when requested and quality data is available
  const paygatedExcluded = new Set<ConcreteQualityLevel>();
  if (params.skipPaygatedOnly && Array.isArray(params.availableQualityData) && params.availableQualityData.length > 0) {
    const byQuality = new Map<ConcreteQualityLevel, PlayerQualityDataItem[]>();
    for (const item of params.availableQualityData) {
      const q = normalizeQualityLevel(item?.quality);
      if (!q || q === 'auto') continue;
      const list = byQuality.get(q) ?? [];
      list.push(item);
      byQuality.set(q, list);
    }

    for (const [quality, items] of byQuality.entries()) {
      const hasFreePlayable = items.some(
        (item) => item.isPlayable !== false && !item.paygatedQualityDetails,
      );
      if (!hasFreePlayable) {
        paygatedExcluded.add(quality);
      }
    }
  }

  // Deduplicate & sort available concrete levels from highest (rank 0) to lowest (rank 8)
  const availableSet = new Set<ConcreteQualityLevel>();
  for (const raw of params.availableLevels) {
    const q = normalizeQualityLevel(raw);
    if (!q || q === 'auto') continue;
    if (paygatedExcluded.has(q)) continue;
    availableSet.add(q);
  }

  if (availableSet.size === 0) return null;

  const sortedAvailable = QUALITY_LADDER.filter((q) => availableSet.has(q));
  if (sortedAvailable.length === 0) return null;

  // Exact match
  if (availableSet.has(target)) {
    return target;
  }

  const targetRank = QUALITY_LADDER.indexOf(target);
  if (targetRank === -1) return null;

  if (params.fallbackStrategy === 'nearest-higher') {
    // Closest higher quality (largest rank index strictly less than targetRank)
    let closestHigher: ConcreteQualityLevel | null = null;
    for (const q of sortedAvailable) {
      const r = QUALITY_LADDER.indexOf(q);
      if (r < targetRank) {
        closestHigher = q; // sortedAvailable goes high->low, so last one < targetRank is closest higher
      }
    }
    if (closestHigher) return closestHigher;
    // If nothing higher exists, pick highest available below target
    return sortedAvailable[0] ?? null;
  }

  // Default: 'nearest-lower' - highest quality with rank > targetRank
  for (const q of sortedAvailable) {
    const r = QUALITY_LADDER.indexOf(q);
    if (r > targetRank) {
      return q;
    }
  }

  // If nothing lower exists (e.g. target 144p, lowest available 360p), pick lowest available
  return sortedAvailable[sortedAvailable.length - 1] ?? null;
}

/**
 * Returns true if any MAIN-world bridge feature (Quality Lock, Codec Lock, or Playback Guards)
 * is currently enabled. When false, the bridge stays completely dormant with zero DOM/storage footprint.
 */
export function hasAnyBridgeFeatureEnabled(
  quality: QualityLockSettings | null | undefined,
  codec: CodecLockSettings | null | undefined,
  playbackGuards?: PlaybackGuardsSettings | null,
  disableAutoplay = false,
): boolean {
  const qualityActive = Boolean(quality?.enabled && quality.targetQuality !== 'auto');
  const codecActive = Boolean(
    codec?.enabled &&
      (codec.preset !== 'auto' ||
        codec.blockAv1 ||
        codec.blockVp9 ||
        codec.blockH264 ||
        codec.block60fps ||
        codec.blockHdr),
  );
  return (
    qualityActive ||
    codecActive ||
    hasAnyPlaybackGuardEnabled(playbackGuards) ||
    Boolean(disableAutoplay)
  );
}

/**
 * Serialize validated bridge config for synchronous MAIN-world `localStorage` bootstrap.
 */
export function serializeBridgeConfig(config: QualityCodecBridgeConfig): string {
  return JSON.stringify(config);
}

/**
 * Strictly parse & validate a `QualityCodecBridgeConfig` JSON string so a hostile page script
 * cannot poison the MAIN-world bridge with malformed values or prototype keys.
 */
export function parseBridgeConfig(raw: string | null | undefined): QualityCodecBridgeConfig | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 32768) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const rawQuality = obj.quality;
  const rawCodec = obj.codec;
  if (
    !rawQuality ||
    typeof rawQuality !== 'object' ||
    Array.isArray(rawQuality) ||
    !rawCodec ||
    typeof rawCodec !== 'object' ||
    Array.isArray(rawCodec)
  ) {
    return null;
  }

  const q = rawQuality as Record<string, unknown>;
  const c = rawCodec as Record<string, unknown>;

  const targetQuality = normalizeQualityLevel(typeof q.targetQuality === 'string' ? q.targetQuality : null);
  const fallbackStrategy =
    typeof q.fallbackStrategy === 'string' && VALID_FALLBACK_SET.has(q.fallbackStrategy)
      ? (q.fallbackStrategy as QualityFallbackStrategy)
      : null;
  const preset =
    typeof c.preset === 'string' && VALID_CODEC_PRESET_SET.has(c.preset)
      ? (c.preset as CodecPreset)
      : null;

  if (!targetQuality || !fallbackStrategy || !preset) {
    return null;
  }

  const channelQualities: Record<string, VideoQualityLevel> = {};
  if (q.channelQualities && typeof q.channelQualities === 'object' && !Array.isArray(q.channelQualities)) {
    for (const [k, v] of Object.entries(q.channelQualities as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string') {
        const normalized = normalizeQualityLevel(v);
        if (normalized) channelQualities[k] = normalized;
      }
    }
  }

  const resolvedTargetQuality =
    normalizeQualityLevel(
      typeof obj.resolvedTargetQuality === 'string' ? obj.resolvedTargetQuality : null,
    ) ?? targetQuality;

  const playbackGuards =
    obj.playbackGuards !== undefined
      ? parsePlaybackGuardsSettings(obj.playbackGuards)
      : { ...DEFAULT_PLAYBACK_GUARDS_LOCAL };

  const disableAutoplay = typeof obj.disableAutoplay === 'boolean' ? obj.disableAutoplay : false;

  return {
    version: 1,
    quality: {
      enabled: Boolean(q.enabled),
      targetQuality,
      fallbackStrategy,
      lockAgainstDowngrade: Boolean(q.lockAgainstDowngrade),
      respectManualOverride: Boolean(q.respectManualOverride),
      skipPaygatedOnly: Boolean(q.skipPaygatedOnly),
      channelQualities,
    },
    codec: {
      enabled: Boolean(c.enabled),
      preset,
      blockAv1: Boolean(c.blockAv1),
      blockVp9: Boolean(c.blockVp9),
      blockH264: Boolean(c.blockH264),
      block60fps: Boolean(c.block60fps),
      blockHdr: Boolean(c.blockHdr),
    },
    playbackGuards,
    disableAutoplay,
    resolvedTargetQuality,
  };
}

// Common YouTube itag sets for accurate codec & HDR telemetry fallback
const AV1_ITAGS = new Set(['394', '395', '396', '397', '398', '399', '400', '401', '402', '571', '694', '695', '696', '697', '698', '699', '700', '701', '702']);
const VP9_ITAGS = new Set(['242', '243', '244', '247', '248', '271', '278', '302', '303', '308', '313', '315', '330', '331', '332', '333', '334', '335', '336', '337']);
const H264_ITAGS = new Set(['133', '134', '135', '136', '137', '160', '298', '299', '18', '22']);
const HDR_ITAGS = new Set(['330', '331', '332', '333', '334', '335', '336', '337', '694', '695', '696', '697', '698', '699', '700', '701', '702']);
const OPUS_ITAGS = new Set(['249', '250', '251', '256', '258', '338']);
const AAC_ITAGS = new Set(['139', '140', '141']);

/**
 * Parse YouTube `#movie_player.getVideoStats()` + player quality info into `ActiveMediaStreamInfo`.
 */
export function parsePlayerMediaInfo(params: {
  stats?: Record<string, unknown> | null;
  qualityLevel?: string | null;
  qualityLabel?: string | null;
  availableLevels?: readonly string[] | null;
  videoWidth?: number;
  videoHeight?: number;
}): ActiveMediaStreamInfo {
  const stats = params.stats ?? {};
  const vct = typeof stats.vct === 'string' ? stats.vct : '';
  const fmt = stats.fmt !== undefined && stats.fmt !== null ? String(stats.fmt) : '';
  const ac = typeof stats.ac === 'string' ? stats.ac : '';
  const afmt = stats.afmt !== undefined && stats.afmt !== null ? String(stats.afmt) : '';
  const optimalFormat = typeof stats.optimal_format === 'string' ? stats.optimal_format : '';

  // Video codec detection
  let videoCodec: string | null = null;
  const vctLower = vct.toLowerCase();
  if (vctLower.includes('av01') || vctLower.includes('av1') || AV1_ITAGS.has(fmt)) {
    videoCodec = 'AV1';
  } else if (vctLower.includes('vp09') || vctLower.includes('vp9') || VP9_ITAGS.has(fmt)) {
    videoCodec = 'VP9';
  } else if (vctLower.includes('vp8')) {
    videoCodec = 'VP8';
  } else if (vctLower.includes('avc1') || vctLower.includes('avc3') || vctLower.includes('h264') || H264_ITAGS.has(fmt)) {
    videoCodec = 'H.264';
  }

  // Audio codec detection
  let audioCodec: string | null = null;
  const acLower = ac.toLowerCase();
  if (acLower.includes('opus') || OPUS_ITAGS.has(afmt)) {
    audioCodec = 'Opus';
  } else if (acLower.includes('mp4a') || acLower.includes('aac') || AAC_ITAGS.has(afmt)) {
    audioCodec = 'AAC';
  } else if (acLower.includes('ec-3') || acLower.includes('ac-3')) {
    audioCodec = 'Dolby';
  }

  // Resolution & FPS from optimal_format (e.g. "1920x1080@60") or <video> dimensions
  let resolution: string | null = null;
  let fps: number | null = null;
  const optMatch = optimalFormat.match(/(\d{2,5}x\d{2,5})(?:@(\d+(?:\.\d+)?))?/);
  if (optMatch?.[1]) {
    resolution = optMatch[1];
    if (optMatch[2]) {
      const parsedFps = Math.round(Number(optMatch[2]));
      if (Number.isFinite(parsedFps) && parsedFps > 0) {
        fps = parsedFps;
      }
    }
  } else if (
    typeof params.videoWidth === 'number' &&
    typeof params.videoHeight === 'number' &&
    params.videoWidth > 0 &&
    params.videoHeight > 0
  ) {
    resolution = `${params.videoWidth}x${params.videoHeight}`;
  }

  // Fallback FPS from qualityLabel (e.g. "1080p60" or "2160p60 HDR")
  const label = typeof params.qualityLabel === 'string' && params.qualityLabel.trim()
    ? params.qualityLabel.trim()
    : null;
  if (fps === null && label) {
    const labelFps = label.match(/\d+p(\d{2,3})/i);
    if (labelFps?.[1]) {
      const parsed = Number(labelFps[1]);
      if (Number.isFinite(parsed) && parsed > 0) fps = parsed;
    }
  }

  // HDR detection
  const isHdr =
    HDR_ITAGS.has(fmt) ||
    /\bvp09\.02\b/.test(vctLower) ||
    isAv1HdrCodecToken(vctLower) ||
    Boolean(label && /\bhdr\b/i.test(label));

  // Normalize available qualities
  const availableQualities: VideoQualityLevel[] = [];
  if (Array.isArray(params.availableLevels)) {
    const seen = new Set<VideoQualityLevel>();
    for (const raw of params.availableLevels) {
      const norm = normalizeQualityLevel(raw);
      if (norm && norm !== 'auto' && !seen.has(norm)) {
        seen.add(norm);
        availableQualities.push(norm);
      }
    }
  }

  const qualityLevel = normalizeQualityLevel(params.qualityLevel);

  return {
    qualityLabel: label ?? (qualityLevel ? formatQualityLabel(qualityLevel) : null),
    qualityLevel,
    availableQualities,
    videoCodec,
    audioCodec,
    fps,
    isHdr,
    resolution,
  };
}
