import { describe, it, expect } from 'vitest';
import {
  isWatchPageUrl,
  rewriteShortsToWatchUrl,
} from '../../src/features/enhancer/navigation';
import {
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

describe('Audio booster pure helpers', () => {
  it('clamps gain between 100% and 300% and computes linear gain', () => {
    expect(clampGainPercent(50)).toBe(100);
    expect(clampGainPercent(175)).toBe(175);
    expect(clampGainPercent(500)).toBe(300);
    expect(percentToGain(250)).toBe(2.5);
  });

  it('reports inactive when all audio effects are at default (lazy attachment guard)', () => {
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: false, mono: false })).toBe(false);
    expect(isAudioEffectActive({ gainPercent: 150, nightMode: false, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: true, mono: false })).toBe(true);
    expect(isAudioEffectActive({ gainPercent: 100, nightMode: false, mono: true })).toBe(true);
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
