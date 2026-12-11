import { describe, expect, it } from 'vitest';
import {
  computeCompletionRatio,
  computeUniqueSeconds,
  formatDuration,
  formatRelativeTime,
  formatWatchTime,
  mergeIntervals,
  normalizeRange,
  toLocalDateKey,
} from '../../src/features/history/intervals.js';

describe('intervals utility', () => {
  describe('normalizeRange', () => {
    it('clamps negative start and duration overflow', () => {
      expect(normalizeRange([-5, 120], 100)).toEqual([0, 100]);
    });

    it('rejects empty, reversed, or non-finite ranges', () => {
      expect(normalizeRange([10, 10])).toBeNull();
      expect(normalizeRange([20, 10])).toBeNull();
      expect(normalizeRange([Number.NaN, 10])).toBeNull();
      expect(normalizeRange([0, Number.POSITIVE_INFINITY])).toBeNull();
    });
  });

  describe('mergeIntervals', () => {
    it('merges overlapping and touching ranges without inflating coverage', () => {
      const merged = mergeIntervals(
        [
          [0, 30],
          [20, 50],
          [50, 75],
        ],
        [10, 40],
      );
      expect(merged).toEqual([[0, 75]]);
      expect(computeUniqueSeconds(merged)).toBe(75);
    });

    it('keeps disjoint intervals sorted and separate', () => {
      const merged = mergeIntervals(
        [
          [100, 150],
          [0, 20],
        ],
        [40, 60],
      );
      expect(merged).toEqual([
        [0, 20],
        [40, 60],
        [100, 150],
      ]);
      expect(computeUniqueSeconds(merged)).toBe(90);
    });

    it('bridges multiple existing intervals when a new range spans across them', () => {
      const merged = mergeIntervals(
        [
          [0, 10],
          [20, 30],
          [40, 50],
        ],
        [8, 42],
      );
      expect(merged).toEqual([[0, 50]]);
    });

    it('supports optional mergeGapSec tolerance', () => {
      const merged = mergeIntervals([[0, 10]], [10.4, 20], undefined, 0.5);
      expect(merged).toEqual([[0, 20]]);

      const strict = mergeIntervals([[0, 10]], [10.4, 20], undefined, 0);
      expect(strict).toEqual([
        [0, 10],
        [10.4, 20],
      ]);
    });

    it('never inflates unique seconds on repeated rewinds', () => {
      let ranges: [number, number][] = [];
      for (let i = 0; i < 10; i++) {
        ranges = mergeIntervals(ranges, [10, 25], 100);
      }
      expect(ranges).toEqual([[10, 25]]);
      expect(computeUniqueSeconds(ranges)).toBe(15);
    });
  });

  describe('computeUniqueSeconds', () => {
    it('deduplicates even when given raw unsorted overlapping intervals', () => {
      expect(
        computeUniqueSeconds([
          [30, 60],
          [0, 40],
          [10, 20],
        ]),
      ).toBe(60);
    });

    it('returns 0 for empty or invalid lists', () => {
      expect(computeUniqueSeconds([])).toBe(0);
      expect(computeUniqueSeconds([[50, 10]])).toBe(0);
    });
  });

  describe('computeCompletionRatio', () => {
    it('computes clamped [0, 1] ratios', () => {
      expect(computeCompletionRatio(45, 100)).toBe(0.45);
      expect(computeCompletionRatio(120, 100)).toBe(1);
      expect(computeCompletionRatio(0, 100)).toBe(0);
      expect(computeCompletionRatio(50, 0)).toBe(0);
      expect(computeCompletionRatio(-10, 100)).toBe(0);
    });
  });

  describe('formatting helpers', () => {
    it('formats durations as M:SS and H:MM:SS', () => {
      expect(formatDuration(0)).toBe('0:00');
      expect(formatDuration(-5)).toBe('0:00');
      expect(formatDuration(9)).toBe('0:09');
      expect(formatDuration(872)).toBe('14:32');
      expect(formatDuration(3661)).toBe('1:01:01');
    });

    it('formats active watch time cleanly', () => {
      expect(formatWatchTime(0)).toBe('0s');
      expect(formatWatchTime(42)).toBe('42s');
      expect(formatWatchTime(750)).toBe('12m 30s');
      expect(formatWatchTime(3600)).toBe('1h');
      expect(formatWatchTime(8100)).toBe('2h 15m');
    });

    it('formats relative time accurately', () => {
      const now = 1_700_000_000_000;
      expect(formatRelativeTime(now - 10_000, now)).toBe('just now');
      expect(formatRelativeTime(now - 60_000, now)).toBe('1 minute ago');
      expect(formatRelativeTime(now - 15 * 60_000, now)).toBe('15 minutes ago');
      expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3 hours ago');
      expect(formatRelativeTime(now - 24 * 3600_000, now)).toBe('yesterday');
      expect(formatRelativeTime(now - 2 * 24 * 3600_000, now)).toBe('2 days ago');
      expect(formatRelativeTime(now - 14 * 24 * 3600_000, now)).toBe('2 weeks ago');
      expect(formatRelativeTime(now - 65 * 24 * 3600_000, now)).toBe('2 months ago');
      expect(formatRelativeTime(now - 400 * 24 * 3600_000, now)).toBe('1 year ago');
    });

    it('produces YYYY-MM-DD local date keys', () => {
      const date = new Date(2025, 3, 7, 15, 30, 0); // April 7, 2025 local
      expect(toLocalDateKey(date.getTime())).toBe('2025-04-07');
    });
  });
});
