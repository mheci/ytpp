import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  isWatchPageUrl,
  rewriteShortsToWatchUrl,
} from '../../src/features/enhancer/navigation';
import {
  AudioEnhancerController,
  clampGainPercent,
  isAudioEffectActive,
  percentToGain,
} from '../../src/features/enhancer/audio';
import {
  buildScreenshotFilename,
  getScreenshotMimeType,
} from '../../src/features/enhancer/screenshot';

describe('Shorts-to-Watch URL rewriter', () => {
  it('rewrites /shorts/<id> URLs to /watch?v=<id> preserving query params and hash', () => {
    expect(rewriteShortsToWatchUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(
      rewriteShortsToWatchUrl('https://www.youtube.com/shorts/abcDEF_1234/?feature=share#t=10'),
    ).toBe('https://www.youtube.com/watch?v=abcDEF_1234&feature=share#t=10');
    expect(rewriteShortsToWatchUrl('https://m.youtube.com/shorts/xyz98765432')).toBe(
      'https://m.youtube.com/watch?v=xyz98765432',
    );
  });

  it('returns null for non-Shorts URLs or non-YouTube domains', () => {
    expect(rewriteShortsToWatchUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(rewriteShortsToWatchUrl('https://www.youtube.com/shorts')).toBeNull();
    expect(rewriteShortsToWatchUrl('https://example.com/shorts/dQw4w9WgXcQ')).toBeNull();
    expect(rewriteShortsToWatchUrl('invalid-url')).toBeNull();
  });

  it('detects watch pages accurately', () => {
    expect(isWatchPageUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isWatchPageUrl('https://www.youtube.com/')).toBe(false);
    expect(isWatchPageUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(false);
  });
});

describe('Audio booster pure helpers & controller', () => {
  afterEach(() => {
    document.body.textContent = '';
    vi.restoreAllMocks();
  });

  it('clamps gain between 0% and 300% and computes linear gain', () => {
    expect(clampGainPercent(-10)).toBe(0);
    expect(clampGainPercent(0)).toBe(0);
    expect(clampGainPercent(50)).toBe(50);
    expect(clampGainPercent(175)).toBe(175);
    expect(clampGainPercent(500)).toBe(300);
    expect(percentToGain(0)).toBe(0);
    expect(percentToGain(50)).toBe(0.5);
    expect(percentToGain(250)).toBe(2.5);
  });

  it('reports inactive when all audio effects are at default (lazy attachment guard)', () => {
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: false, mono: false })).toBe(false);
    expect(isAudioEffectActive({ gainPercent: 50, nightMode: false, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 0, nightMode: false, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 150, nightMode: false, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: true, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: false, mono: true })).toBe(true);
  });

  it('enforces gain across 0%–300%, re-enforces on video events, and attaches to late-mounted videos', async () => {
    const gainParam = {
      value: 1,
      cancelScheduledValues: vi.fn(),
      setTargetAtTime: vi.fn((target: number) => {
        gainParam.value = target;
      }),
    };
    const resumeMock = vi.fn(async () => {
      mockCtx.state = 'running';
    });
    const mockCtx = {
      state: 'suspended' as 'suspended' | 'running',
      currentTime: 0,
      destination: {},
      resume: resumeMock,
      addEventListener: vi.fn(),
      createMediaElementSource: vi.fn(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createDynamicsCompressor: vi.fn(() => ({
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 0 },
        attack: { value: 0 },
        release: { value: 0 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      })),
      createGain: vi.fn(() => ({
        gain: gainParam,
        channelCount: 2,
        channelCountMode: 'max',
        channelInterpretation: 'speakers',
        connect: vi.fn(),
      })),
    };
    (window as unknown as { AudioContext: unknown }).AudioContext = vi.fn(function () {
      return mockCtx;
    });

    const ctrl = new AudioEnhancerController({ gainPercent: 45, nightMode: false, mono: false });
    ctrl.start();

    const video = document.createElement('video');
    video.className = 'html5-main-video';
    document.body.appendChild(video);

    await new Promise((r) => setTimeout(r, 10));
    expect(gainParam.value).toBe(0.45);
    expect(resumeMock).toHaveBeenCalled();

    mockCtx.state = 'running';
    gainParam.value = 1;
    video.dispatchEvent(new Event('playing'));
    expect(gainParam.cancelScheduledValues).toHaveBeenCalled();
    expect(gainParam.value).toBe(0.45);

    ctrl.updateConfig({ gainPercent: 220, nightMode: false, mono: false });
    expect(gainParam.value).toBe(2.2);

    ctrl.destroy();
  });
});

describe('Screenshot filename & MIME helpers', () => {
  it('builds sanitized YTPP_<videoId>_<HH-MM-SS>.<ext> filenames', () => {
    expect(buildScreenshotFilename('dQw4w9WgXcQ', 3665, 'png')).toBe(
      'YTPP_dQw4w9WgXcQ_01-01-05.png',
    );
    expect(buildScreenshotFilename('abc-123_XYZ', 42, 'webp')).toBe(
      'YTPP_abc-123_XYZ_00-00-42.webp',
    );
    expect(buildScreenshotFilename('../bad/id', 0, 'png')).toBe('YTPP_badid_00-00-00.png');
  });

  it('maps formats to correct MIME types', () => {
    expect(getScreenshotMimeType('png')).toBe('image/png');
    expect(getScreenshotMimeType('webp')).toBe('image/webp');
  });
});
