import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  formatQualityLabel,
  normalizeQualityLevel,
  parseBridgeConfig,
  parsePlayerMediaInfo,
  resolveCodecBlocks,
  resolveTargetQualityForChannel,
  selectBestQualityLevel,
  serializeBridgeConfig,
  shouldBlockCodecMime,
  shouldBlockDecodingConfig,
  type CodecLockSettings,
  type QualityCodecBridgeConfig,
  type QualityLockSettings,
} from '../../src/features/enhancer/quality-codec-core';
import {
  initMainWorldQualityCodecBridge,
  type YouTubeMoviePlayerLike,
} from '../../src/features/enhancer/main-world-runtime';
import { QualityCodecController } from '../../src/features/enhancer/quality-codec';

const BASE_CODEC: CodecLockSettings = {
  enabled: true,
  preset: 'auto',
  blockAv1: false,
  blockVp9: false,
  blockH264: false,
  block60fps: false,
  blockHdr: false,
};

const BASE_QUALITY: QualityLockSettings = {
  enabled: true,
  targetQuality: 'hd1080',
  fallbackStrategy: 'nearest-lower',
  lockAgainstDowngrade: true,
  respectManualOverride: true,
  skipPaygatedOnly: true,
  channelQualities: {},
};

describe('Codec MIME & MediaCapabilities blocker', () => {
  it('maps presets correctly and protects against blocking all 3 codecs simultaneously', () => {
    expect(resolveCodecBlocks({ ...BASE_CODEC, enabled: false, preset: 'h264' })).toMatchObject({
      enabled: false,
      blockAv1: false,
      blockVp9: false,
      blockH264: false,
    });

    expect(resolveCodecBlocks({ ...BASE_CODEC, preset: 'h264' })).toMatchObject({
      blockAv1: true,
      blockVp9: true,
      blockH264: false,
      safetyFallbackApplied: false,
    });

    expect(resolveCodecBlocks({ ...BASE_CODEC, preset: 'vp9' })).toMatchObject({
      blockAv1: true,
      blockVp9: false,
      blockH264: false,
    });

    expect(resolveCodecBlocks({ ...BASE_CODEC, preset: 'av1' })).toMatchObject({
      blockAv1: false,
      blockVp9: true,
      blockH264: false,
    });

    // CRITICAL SAFETY GUARD: blocking AV1 + VP9 + H.264 keeps H.264 unblocked
    const safe = resolveCodecBlocks({
      ...BASE_CODEC,
      preset: 'custom',
      blockAv1: true,
      blockVp9: true,
      blockH264: true,
    });
    expect(safe.blockAv1).toBe(true);
    expect(safe.blockVp9).toBe(true);
    expect(safe.blockH264).toBe(false);
    expect(safe.safetyFallbackApplied).toBe(true);
  });

  it('blocks AV1, VP9, and H.264 MIME types accurately while never blocking audio-only MIME', () => {
    const forceH264: CodecLockSettings = { ...BASE_CODEC, preset: 'h264' };
    expect(shouldBlockCodecMime('video/mp4; codecs="av01.0.08M.08"', forceH264)).toBe(true);
    expect(shouldBlockCodecMime('video/webm; codecs="vp09.00.41.08"', forceH264)).toBe(true);
    expect(shouldBlockCodecMime('video/webm; codecs="vp9"', forceH264)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="avc1.640028"', forceH264)).toBe(false);

    // Audio is NEVER blocked even with aggressive codec blocks
    expect(shouldBlockCodecMime('audio/webm; codecs="opus"', forceH264)).toBe(false);
    expect(shouldBlockCodecMime('audio/mp4; codecs="mp4a.40.2"', forceH264)).toBe(false);

    const blockH264Custom: CodecLockSettings = {
      ...BASE_CODEC,
      preset: 'custom',
      blockH264: true,
    };
    expect(shouldBlockCodecMime('video/mp4; codecs="avc1.4d401f"', blockH264Custom)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="avc3.640028"', blockH264Custom)).toBe(true);
    expect(shouldBlockCodecMime('video/webm; codecs="vp09.00.41.08"', blockH264Custom)).toBe(false);
  });

  it('blocks 60fps/HFR (>30fps) and HDR in MIME strings and MediaCapabilities decodingInfo', () => {
    const no60fps: CodecLockSettings = { ...BASE_CODEC, block60fps: true };
    expect(shouldBlockCodecMime('video/webm; codecs="vp9"; framerate=60', no60fps)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="avc1.64002a"; framerate=50', no60fps)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="avc1.64002a"; framerate=48', no60fps)).toBe(true);
    expect(shouldBlockCodecMime('video/webm; codecs="vp9"; framerate=30', no60fps)).toBe(false);

    expect(
      shouldBlockDecodingConfig(
        { type: 'media-source', video: { contentType: 'video/webm; codecs="vp9"', framerate: 60 } },
        no60fps,
      ),
    ).toBe(true);
    expect(
      shouldBlockDecodingConfig(
        { type: 'media-source', video: { contentType: 'video/webm; codecs="vp9"', framerate: 24 } },
        no60fps,
      ),
    ).toBe(false);

    const noHdr: CodecLockSettings = { ...BASE_CODEC, blockHdr: true };
    expect(shouldBlockCodecMime('video/webm; codecs="vp09.02.10.10.01.09.16.09.01"', noHdr)).toBe(true);
    expect(shouldBlockCodecMime('video/webm; codecs="vp09.00.41.08"', noHdr)).toBe(false);
    expect(shouldBlockCodecMime('video/mp4; codecs="av01.0.12M.10.0.110.09.16.09.0"', noHdr)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="av01.0.10M"', noHdr)).toBe(true);
    expect(shouldBlockCodecMime('video/mp4; codecs="av01.0.08M.08"', noHdr)).toBe(false);

    expect(
      shouldBlockDecodingConfig(
        {
          type: 'media-source',
          video: { contentType: 'video/webm; codecs="vp9"', transferFunction: 'pq' },
        },
        noHdr,
      ),
    ).toBe(true);
    expect(
      shouldBlockDecodingConfig(
        {
          type: 'media-source',
          video: { contentType: 'video/webm; codecs="vp9"', transferFunction: 'hlg' },
        },
        noHdr,
      ),
    ).toBe(true);
    // Audio-only decodingInfo probe is never blocked
    expect(
      shouldBlockDecodingConfig(
        { type: 'media-source', audio: { contentType: 'audio/webm; codecs="opus"' } },
        { ...BASE_CODEC, preset: 'h264', block60fps: true, blockHdr: true },
      ),
    ).toBe(false);
  });
});

describe('Quality selection ladder, paygated filter, fallback strategy & channel overrides', () => {
  it('picks exact match, nearest-lower fallback, and nearest-higher fallback accurately', () => {
    expect(
      selectBestQualityLevel({
        target: 'hd2160',
        availableLevels: ['hd1080', 'hd720', 'large', 'medium', 'auto'],
        fallbackStrategy: 'nearest-lower',
        skipPaygatedOnly: true,
      }),
    ).toBe('hd1080');

    expect(
      selectBestQualityLevel({
        target: 'hd720',
        availableLevels: ['hd1080', 'large', 'medium'],
        fallbackStrategy: 'nearest-higher',
        skipPaygatedOnly: true,
      }),
    ).toBe('hd1080');

    expect(
      selectBestQualityLevel({
        target: 'hd2160',
        availableLevels: ['hd1080', 'hd720'],
        fallbackStrategy: 'nearest-higher',
        skipPaygatedOnly: true,
      }),
    ).toBe('hd1080');

    expect(
      selectBestQualityLevel({
        target: 'auto',
        availableLevels: ['hd1080', 'hd720'],
        fallbackStrategy: 'nearest-lower',
        skipPaygatedOnly: true,
      }),
    ).toBeNull();
  });

  it('skips paygated-only bitrates while preserving free playable variants at same resolution', () => {
    // 1080p has ONLY paygated premium -> skip and fall back to 720p
    expect(
      selectBestQualityLevel({
        target: 'hd1080',
        availableLevels: ['hd1080', 'hd720', 'large'],
        availableQualityData: [
          { quality: 'hd1080', isPlayable: false, paygatedQualityDetails: { paygatedIndicatorText: 'Premium' } },
          { quality: 'hd720', isPlayable: true },
        ],
        fallbackStrategy: 'nearest-lower',
        skipPaygatedOnly: true,
      }),
    ).toBe('hd720');

    // 1080p has BOTH a paygated Enhanced Bitrate item AND a free 1080p item -> keep 1080p!
    expect(
      selectBestQualityLevel({
        target: 'hd1080',
        availableLevels: ['hd1080', 'hd720'],
        availableQualityData: [
          { quality: 'hd1080', isPlayable: false, paygatedQualityDetails: { paygatedIndicatorText: 'Premium' } },
          { quality: 'hd1080', isPlayable: true },
          { quality: 'hd720', isPlayable: true },
        ],
        fallbackStrategy: 'nearest-lower',
        skipPaygatedOnly: true,
      }),
    ).toBe('hd1080');
  });

  it('resolves per-channel quality overrides and validates bridge config JSON strictly', () => {
    const qSettings: QualityLockSettings = {
      ...BASE_QUALITY,
      targetQuality: 'hd1080',
      channelQualities: { '@mkbhd': 'hd2160' },
    };
    expect(resolveTargetQualityForChannel(qSettings, 'https://www.youtube.com/@MKBHD')).toBe('hd2160');
    expect(resolveTargetQualityForChannel(qSettings, '@other')).toBe('hd1080');

    const cfg: QualityCodecBridgeConfig = {
      version: 1,
      quality: qSettings,
      codec: { ...BASE_CODEC, preset: 'vp9' },
      playbackGuards: {
        disableStableVolume: true,
        disableAmbientMode: false,
        disableVoiceBoost: true,
        blockAutoDubbed: true,
        showGuardToast: true,
      },
      disableAutoplay: false,
      resolvedTargetQuality: 'hd2160',
    };
    expect(parseBridgeConfig(serializeBridgeConfig(cfg))).toEqual(cfg);

    // Backward-compatible v1.1 config without playbackGuards hydrates v2.0.0 safe OFF defaults
    const legacyV11 = { ...cfg };
    delete legacyV11.playbackGuards;
    expect(parseBridgeConfig(JSON.stringify(legacyV11))?.playbackGuards).toEqual({
      disableStableVolume: false,
      disableAmbientMode: false,
      disableVoiceBoost: false,
      blockAutoDubbed: false,
      showGuardToast: true,
    });

    // Reject hostile / malformed JSON
    expect(parseBridgeConfig('not-json')).toBeNull();
    expect(parseBridgeConfig('{"version":2}')).toBeNull();
    expect(
      parseBridgeConfig(
        JSON.stringify({ version: 1, quality: { targetQuality: 'evil' }, codec: { preset: 'auto' } }),
      ),
    ).toBeNull();

    expect(normalizeQualityLevel('HD1080')).toBe('hd1080');
    expect(formatQualityLabel('hd2160')).toBe('2160p (4K)');
  });

  it('parses YouTube getVideoStats telemetry accurately', () => {
    const info = parsePlayerMediaInfo({
      stats: {
        vct: 'video/mp4; codecs="av01.0.12M.10.0.110.09.16.09.0"',
        ac: 'audio/webm; codecs="opus"',
        optimal_format: '3840x2160@60',
      },
      qualityLevel: 'hd2160',
      qualityLabel: '2160p60 HDR',
      availableLevels: ['hd2160', 'hd1440', 'hd1080', 'auto'],
    });
    expect(info).toEqual({
      qualityLabel: '2160p60 HDR',
      qualityLevel: 'hd2160',
      availableQualities: ['hd2160', 'hd1440', 'hd1080'],
      videoCodec: 'AV1',
      audioCodec: 'Opus',
      fps: 60,
      isHdr: true,
      resolution: '3840x2160',
    });
  });
});

describe('MAIN-world bridge & ISOLATED QualityCodecController integration', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };

  beforeEach(() => {
    document.body.textContent = '';
    store.clear();
    Object.defineProperty(window, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    document.body.textContent = '';
    store.clear();
  });

  it('locks #movie_player quality, respects manual menu override, blocks codecs, and serves media telemetry', async () => {
    // Prepare mock MediaSource
    const nativeSupported = vi.fn(() => true);
    const origMediaSource = globalThis.MediaSource;
    (globalThis as unknown as { MediaSource: { isTypeSupported: (t: string) => boolean } }).MediaSource = {
      isTypeSupported: nativeSupported,
    };

    // Prepare mock #movie_player
    let currentQuality = 'medium';
    const setPlaybackQualityRange = vi.fn((q: string) => {
      currentQuality = q;
    });
    const setPlaybackQuality = vi.fn((q: string) => {
      currentQuality = q;
    });

    const player = document.createElement('div') as unknown as YouTubeMoviePlayerLike;
    player.id = 'movie_player';
    player.getAvailableQualityLevels = () => ['hd2160', 'hd1080', 'hd720', 'medium', 'auto'];
    player.getAvailableQualityData = () => [
      { quality: 'hd2160', isPlayable: true },
      { quality: 'hd1080', isPlayable: true },
      { quality: 'hd720', isPlayable: true },
    ];
    player.setPlaybackQualityRange = setPlaybackQualityRange;
    player.setPlaybackQuality = setPlaybackQuality;
    player.getPlaybackQuality = () => currentQuality;
    player.getPlaybackQualityLabel = () => (currentQuality === 'hd1080' ? '1080p60' : '360p');
    player.getVideoStats = () => ({
      vct: 'video/webm; codecs="vp09.00.41.08"',
      ac: 'audio/webm; codecs="opus"',
      optimal_format: '1920x1080@60',
    });
    player.getVideoData = () => ({ video_id: 'dQw4w9WgXcQ' });
    document.body.appendChild(player);

    // Pre-seed localStorage as ISOLATED world does
    const initialBridgeCfg: QualityCodecBridgeConfig = {
      version: 1,
      quality: { ...BASE_QUALITY, targetQuality: 'hd1080' },
      codec: { ...BASE_CODEC, preset: 'vp9' },
      resolvedTargetQuality: 'hd1080',
    };
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serializeBridgeConfig(initialBridgeCfg));

    const bridge = initMainWorldQualityCodecBridge({ forceReinit: true });

    // 1. Quality immediately locked to hd1080
    expect(setPlaybackQualityRange).toHaveBeenCalledWith('hd1080', 'hd1080');
    expect(setPlaybackQuality).toHaveBeenCalledWith('hd1080');
    expect(currentQuality).toBe('hd1080');

    // 2. Codec lock blocks AV1 while allowing VP9 & audio
    expect(MediaSource.isTypeSupported('video/mp4; codecs="av01.0.08M.08"')).toBe(false);
    expect(MediaSource.isTypeSupported('video/webm; codecs="vp09.00.41.08"')).toBe(true);
    expect(MediaSource.isTypeSupported('audio/webm; codecs="opus"')).toBe(true);

    // 3. Respect manual override when user clicks `.ytp-settings-menu`
    const settingsMenu = document.createElement('div');
    settingsMenu.className = 'ytp-settings-menu';
    const menuItem = document.createElement('div');
    settingsMenu.appendChild(menuItem);
    document.body.appendChild(settingsMenu);

    setPlaybackQuality.mockClear();
    setPlaybackQualityRange.mockClear();

    // Simulate user clicking quality menu & YouTube firing onPlaybackQualityChange
    menuItem.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    currentQuality = 'hd720';
    // Wait for internal lock guard (200ms) -> use direct test wait or verify after >210ms
    await new Promise((r) => setTimeout(r, 230));
    player.dispatchEvent(new Event('onPlaybackQualityChange'));
    // Must NOT override user's manual 720p choice!
    expect(setPlaybackQuality).not.toHaveBeenCalled();

    // 4. ISOLATED-world controller queries live media info & updates config
    const isoCtrl = new QualityCodecController({
      quality: { ...BASE_QUALITY, targetQuality: 'hd2160' },
      codec: { ...BASE_CODEC, preset: 'h264' },
    });
    isoCtrl.start();

    // Updating target quality resets manual override and locks to hd2160!
    expect(setPlaybackQualityRange).toHaveBeenCalledWith('hd2160', 'hd2160');
    expect(MediaSource.isTypeSupported('video/webm; codecs="vp09.00.41.08"')).toBe(false);
    expect(MediaSource.isTypeSupported('video/mp4; codecs="avc1.640028"')).toBe(true);

    const mediaInfo = await isoCtrl.queryMediaInfo(200);
    expect(mediaInfo?.videoCodec).toBe('VP9');
    expect(mediaInfo?.audioCodec).toBe('Opus');
    expect(mediaInfo?.fps).toBe(60);
    expect(mediaInfo?.resolution).toBe('1920x1080');

    isoCtrl.destroy();
    bridge.destroy();
    (globalThis as unknown as { MediaSource: typeof MediaSource }).MediaSource = origMediaSource;
  });
});
