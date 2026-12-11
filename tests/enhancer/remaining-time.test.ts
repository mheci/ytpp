import { describe, it, expect } from 'vitest';
import {
  calculateRealRemainingSeconds,
  formatRemainingTimeLabel,
} from '../../src/features/enhancer/remaining-time';

describe('Speed-adjusted remaining time formatter', () => {
  it('computes exact real-world remaining seconds at elevated and slow speeds', () => {
    // 15 minutes (900s) remaining at 1.5x -> 10 minutes (600s) real time
    expect(calculateRealRemainingSeconds(300, 1200, 1.5)).toBe(600);
    // 10 minutes (600s) remaining at 2.0x -> 5 minutes (300s)
    expect(calculateRealRemainingSeconds(0, 600, 2.0)).toBe(300);
    // 5 minutes (300s) remaining at 0.5x -> 10 minutes (600s)
    expect(calculateRealRemainingSeconds(0, 300, 0.5)).toBe(600);
  });

  it('returns null for invalid or livestream durations', () => {
    expect(calculateRealRemainingSeconds(10, Number.POSITIVE_INFINITY, 1.5)).toBeNull();
    expect(calculateRealRemainingSeconds(10, Number.NaN, 1.5)).toBeNull();
    expect(calculateRealRemainingSeconds(10, 0, 1.5)).toBeNull();
    expect(calculateRealRemainingSeconds(10, 100, 0)).toBeNull();
  });

  it('formats display label cleanly and hides at 1.0x unless showAtNormalSpeed is true', () => {
    // 12:30 (750s) left @ 1.5x -> 500s = 8:20
    expect(formatRemainingTimeLabel(0, 750, 1.5)).toBe(' • 8:20 left @ 1.5x');

    // Over 1 hour remaining
    expect(formatRemainingTimeLabel(0, 7200, 1.5)).toBe(' • 1:20:00 left @ 1.5x');

    // Hidden at 1.0x by default
    expect(formatRemainingTimeLabel(100, 600, 1.0, false)).toBeNull();

    // Shown at 1.0x when explicitly enabled
    expect(formatRemainingTimeLabel(100, 600, 1.0, true)).toBe(' • 8:20 left');
  });
});
