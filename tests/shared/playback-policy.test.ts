import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CODEC_LOCK_SETTINGS,
  DEFAULT_PLAYBACK_GUARDS_SETTINGS,
  DEFAULT_QUALITY_LOCK_SETTINGS,
} from '../../src/shared/defaults.js';
import {
  applyCodecSettingsTransition,
  applyQualitySettingsTransition,
  countActivePlaybackGuards,
  getCodecSafetyGuardState,
} from '../../src/shared/playback-policy.js';

describe('shared/playback-policy', () => {
  it('expands codec presets and enforces the all-3-codec safety guard', () => {
    const h264 = applyCodecSettingsTransition(DEFAULT_CODEC_LOCK_SETTINGS, { preset: 'h264' });
    expect(h264.changed).toBe(true);
    expect(h264.safetyGuardTriggered).toBe(false);
    expect(h264.next).toMatchObject({
      enabled: true,
      preset: 'h264',
      blockAv1: true,
      blockVp9: true,
      blockH264: false,
    });

    const guardState = getCodecSafetyGuardState(h264.next);
    expect(guardState).toEqual({
      blockedCount: 2,
      disableBlockAv1: false,
      disableBlockVp9: false,
      disableBlockH264: true,
    });

    const blockedAll = applyCodecSettingsTransition(h264.next, {
      preset: 'custom',
      blockH264: true,
    });
    expect(blockedAll.safetyGuardTriggered).toBe(true);
    expect(blockedAll.next.blockH264).toBe(false);
  });

  it('applies global and per-channel quality lock transitions cleanly', () => {
    const locked = applyQualitySettingsTransition(DEFAULT_QUALITY_LOCK_SETTINGS, {
      targetQuality: 'hd1440',
    });
    expect(locked.enabled).toBe(true);
    expect(locked.targetQuality).toBe('hd1440');

    const perChannel = applyQualitySettingsTransition(locked, {
      targetQuality: 'hd720',
      channelId: 'https://www.youtube.com/@Veritasium',
    });
    expect(perChannel.channelQualities['@veritasium']).toBe('hd720');

    const clearedChannel = applyQualitySettingsTransition(perChannel, {
      targetQuality: 'auto',
      channelId: '@veritasium',
    });
    expect('@veritasium' in clearedChannel.channelQualities).toBe(false);
  });

  it('counts active playback guards', () => {
    expect(countActivePlaybackGuards(DEFAULT_PLAYBACK_GUARDS_SETTINGS)).toBe(0);
    expect(
      countActivePlaybackGuards({
        ...DEFAULT_PLAYBACK_GUARDS_SETTINGS,
        disableStableVolume: true,
        blockAutoDubbed: true,
      }),
    ).toBe(2);
  });
});
