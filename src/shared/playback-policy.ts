/**
 * Deep in-process Playback Settings Policy module.
 * Owns canonical Quality Lock, Video Codec Lock (preset expansion + all-3-codec safety guard),
 * and Playback Guards transition rules & metadata shared by content scripts and both UIs.
 */

import type {
  CodecLockSettings,
  CodecPreset,
  PlaybackGuardsSettings,
  QualityLockSettings,
  VideoQualityLevel,
} from './types';
import { normalizeChannelKey } from './youtube';

export const QUALITY_LEVEL_OPTIONS: ReadonlyArray<{ value: VideoQualityLevel; label: string }> = [
  { value: 'auto', label: 'Auto (YouTube Default)' },
  { value: 'highres', label: '4320p (8K)' },
  { value: 'hd2160', label: '2160p (4K)' },
  { value: 'hd1440', label: '1440p (2K)' },
  { value: 'hd1080', label: '1080p (Full HD)' },
  { value: 'hd720', label: '720p (HD)' },
  { value: 'large', label: '480p' },
  { value: 'medium', label: '360p' },
  { value: 'small', label: '240p' },
  { value: 'tiny', label: '144p' },
];

export const QUICK_QUALITY_OPTIONS: ReadonlyArray<{ value: VideoQualityLevel; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'highres', label: '8K' },
  { value: 'hd2160', label: '4K' },
  { value: 'hd1440', label: '1440p' },
  { value: 'hd1080', label: '1080p' },
  { value: 'hd720', label: '720p' },
  { value: 'large', label: '480p' },
  { value: 'medium', label: '360p' },
];

export const CODEC_PRESET_OPTIONS: ReadonlyArray<{ value: CodecPreset; label: string }> = [
  { value: 'auto', label: 'Auto (Default)' },
  { value: 'h264', label: 'Force H.264 / AVC' },
  { value: 'vp9', label: 'Prefer VP9 (Block AV1)' },
  { value: 'av1', label: 'Prefer AV1 (Block VP9)' },
  { value: 'custom', label: 'Custom' },
];

export const QUICK_CODEC_OPTIONS: ReadonlyArray<{ value: CodecPreset; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'h264', label: 'H.264 / AVC' },
  { value: 'vp9', label: 'VP9' },
  { value: 'av1', label: 'AV1' },
];

export function formatQualityDisplayLabel(level: VideoQualityLevel): string {
  return QUALITY_LEVEL_OPTIONS.find((q) => q.value === level)?.label ?? level;
}

export function formatCodecPresetLabel(preset: CodecPreset): string {
  switch (preset) {
    case 'h264':
      return 'Force H.264';
    case 'vp9':
      return 'Prefer VP9';
    case 'av1':
      return 'Prefer AV1';
    case 'custom':
      return 'Custom';
    case 'auto':
    default:
      return 'Auto';
  }
}

export function codecFlagsForPreset(preset: CodecPreset): {
  enabled: boolean;
  blockAv1: boolean;
  blockVp9: boolean;
  blockH264: boolean;
} {
  switch (preset) {
    case 'h264':
      return { enabled: true, blockAv1: true, blockVp9: true, blockH264: false };
    case 'vp9':
      return { enabled: true, blockAv1: true, blockVp9: false, blockH264: false };
    case 'av1':
      return { enabled: true, blockAv1: false, blockVp9: true, blockH264: false };
    case 'auto':
    default:
      return { enabled: false, blockAv1: false, blockVp9: false, blockH264: false };
  }
}

export interface CodecSafetyGuardState {
  blockedCount: number;
  disableBlockAv1: boolean;
  disableBlockVp9: boolean;
  disableBlockH264: boolean;
}

export function getCodecSafetyGuardState(codec: CodecLockSettings): CodecSafetyGuardState {
  const blockedCount =
    Number(codec.blockAv1) + Number(codec.blockVp9) + Number(codec.blockH264);
  return {
    blockedCount,
    disableBlockAv1: !codec.blockAv1 && blockedCount >= 2,
    disableBlockVp9: !codec.blockVp9 && blockedCount >= 2,
    disableBlockH264: !codec.blockH264 && blockedCount >= 2,
  };
}

export interface CodecTransitionIntent {
  preset?: CodecPreset;
  enabled?: boolean;
  blockAv1?: boolean;
  blockVp9?: boolean;
  blockH264?: boolean;
  block60fps?: boolean;
  blockHdr?: boolean;
}

export interface CodecTransitionResult {
  next: CodecLockSettings;
  changed: boolean;
  safetyGuardTriggered: boolean;
}

/**
 * Pure state transition for Video Codec Lock settings.
 * Expands non-custom presets, infers enablement, and enforces the all-3-codec safety guard
 * so AV1, VP9, and H.264 can never all be blocked simultaneously.
 */
export function applyCodecSettingsTransition(
  prev: CodecLockSettings,
  intent: CodecTransitionIntent,
): CodecTransitionResult {
  const nextPreset = intent.preset ?? prev.preset;
  const next60 = intent.block60fps ?? prev.block60fps;
  const nextHdr = intent.blockHdr ?? prev.blockHdr;

  let nextBlockAv1 = intent.blockAv1 ?? prev.blockAv1;
  let nextBlockVp9 = intent.blockVp9 ?? prev.blockVp9;
  let nextBlockH264 = intent.blockH264 ?? prev.blockH264;

  if (intent.preset !== undefined && intent.preset !== 'custom') {
    const presetFlags = codecFlagsForPreset(intent.preset);
    nextBlockAv1 = presetFlags.blockAv1;
    nextBlockVp9 = presetFlags.blockVp9;
    nextBlockH264 = presetFlags.blockH264;
  }

  let safetyGuardTriggered = false;
  if (nextBlockAv1 && nextBlockVp9 && nextBlockH264) {
    nextBlockH264 = false;
    safetyGuardTriggered = true;
  }

  const nextEnabled =
    intent.enabled !== undefined
      ? intent.enabled
      : nextPreset !== 'auto' || nextBlockAv1 || nextBlockVp9 || nextBlockH264 || next60 || nextHdr;

  const next: CodecLockSettings = {
    enabled: nextEnabled,
    preset: nextPreset,
    blockAv1: nextBlockAv1,
    blockVp9: nextBlockVp9,
    blockH264: nextBlockH264,
    block60fps: next60,
    blockHdr: nextHdr,
  };

  const changed =
    prev.enabled !== next.enabled ||
    prev.preset !== next.preset ||
    prev.blockAv1 !== next.blockAv1 ||
    prev.blockVp9 !== next.blockVp9 ||
    prev.blockH264 !== next.blockH264 ||
    prev.block60fps !== next.block60fps ||
    prev.blockHdr !== next.blockHdr;

  return { next, changed, safetyGuardTriggered };
}

export function applyQualitySettingsTransition(
  prev: QualityLockSettings,
  intent: {
    targetQuality: VideoQualityLevel;
    enabled?: boolean;
    channelId?: string | null;
  },
): QualityLockSettings {
  const nextEnabled =
    intent.enabled !== undefined ? intent.enabled : intent.targetQuality !== 'auto';

  if (intent.channelId) {
    const key = normalizeChannelKey(intent.channelId) ?? intent.channelId.toLowerCase();
    const nextMap = { ...prev.channelQualities };
    if (intent.targetQuality === 'auto') {
      delete nextMap[key];
    } else {
      nextMap[key] = intent.targetQuality;
    }
    return {
      ...prev,
      enabled: nextEnabled || prev.enabled,
      channelQualities: nextMap,
    };
  }

  return {
    ...prev,
    enabled: nextEnabled,
    targetQuality: intent.targetQuality,
  };
}

export function countActivePlaybackGuards(guards: PlaybackGuardsSettings): number {
  return [
    guards.disableStableVolume,
    guards.disableAmbientMode,
    guards.disableVoiceBoost,
    guards.blockAutoDubbed,
  ].filter(Boolean).length;
}
