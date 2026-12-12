import { describe, expect, it, vi } from 'vitest';
import {
  clearBridgeConfig,
  createMemoryCrossWorldTransport,
  hasAnyMainWorldFeatureActive,
  isKillSwitched,
  publishBridgeConfig,
} from '../../src/shared/bridge.js';
import {
  DEFAULT_CODEC_LOCK_SETTINGS,
  DEFAULT_PLAYBACK_GUARDS_SETTINGS,
  DEFAULT_QUALITY_LOCK_SETTINGS,
} from '../../src/shared/defaults.js';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
} from '../../src/features/enhancer/quality-codec-core.js';

describe('shared/bridge', () => {
  it('handles ?ytpp=off and ?ytpp=on kill-switch via session storage', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };

    expect(isKillSwitched('', storage)).toBe(false);
    expect(isKillSwitched('?ytpp=off', storage)).toBe(true);
    expect(isKillSwitched('', storage)).toBe(true);
    expect(isKillSwitched('?ytpp=on', storage)).toBe(false);
    expect(isKillSwitched('', storage)).toBe(false);
  });

  it('includes disableAutoplay in hasAnyMainWorldFeatureActive (fixes early-vs-idle drift)', () => {
    expect(
      hasAnyMainWorldFeatureActive({
        quality: DEFAULT_QUALITY_LOCK_SETTINGS,
        codec: DEFAULT_CODEC_LOCK_SETTINGS,
        playbackGuards: DEFAULT_PLAYBACK_GUARDS_SETTINGS,
        disableAutoplay: false,
      }),
    ).toBe(false);

    expect(
      hasAnyMainWorldFeatureActive({
        quality: DEFAULT_QUALITY_LOCK_SETTINGS,
        codec: DEFAULT_CODEC_LOCK_SETTINGS,
        playbackGuards: DEFAULT_PLAYBACK_GUARDS_SETTINGS,
        disableAutoplay: true,
      }),
    ).toBe(true);
  });

  it('publishes and clears bridge config over an in-memory transport adapter', () => {
    const transport = createMemoryCrossWorldTransport();
    const received: string[] = [];
    const unsub = transport.subscribe(YTPP_QC_CONFIG_EVENT, (d) => received.push(d));

    // All features OFF -> clears storage and emits nothing
    const empty = publishBridgeConfig(
      {
        quality: DEFAULT_QUALITY_LOCK_SETTINGS,
        codec: DEFAULT_CODEC_LOCK_SETTINGS,
        playbackGuards: DEFAULT_PLAYBACK_GUARDS_SETTINGS,
        disableAutoplay: false,
      },
      transport,
    );
    expect(empty).toBeNull();
    expect(transport.readKey(YTPP_BRIDGE_STORAGE_KEY)).toBeNull();
    expect(received).toHaveLength(0);

    // Enabling disableAutoplay publishes serialized config across transport
    const published = publishBridgeConfig(
      {
        quality: DEFAULT_QUALITY_LOCK_SETTINGS,
        codec: DEFAULT_CODEC_LOCK_SETTINGS,
        playbackGuards: DEFAULT_PLAYBACK_GUARDS_SETTINGS,
        disableAutoplay: true,
      },
      transport,
    );
    expect(published).not.toBeNull();
    expect(transport.readKey(YTPP_BRIDGE_STORAGE_KEY)).toBe(published);
    expect(received).toHaveLength(1);

    clearBridgeConfig(transport);
    expect(transport.readKey(YTPP_BRIDGE_STORAGE_KEY)).toBeNull();
    unsub();
    expect(vi.isMockFunction(unsub)).toBe(false);
  });
});
