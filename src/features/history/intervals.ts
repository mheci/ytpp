/**
 * Pure utilities for watched-segment interval arithmetic, completion ratio,
 * and human-friendly time formatting.
 */

export type WatchRange = [number, number];

const PRECISION_FACTOR = 1000;

function roundSec(value: number): number {
  return Math.round(value * PRECISION_FACTOR) / PRECISION_FACTOR;
}

/**
 * Normalizes and clamps a single [start, end] range.
 * Returns null if the range is invalid, non-finite, or zero/negative length.
 */
export function normalizeRange(
  range: WatchRange,
  durationSec?: number,
): WatchRange | null {
  if (!Array.isArray(range) || range.length !== 2) {
    return null;
  }

  const rawStart = range[0];
  const rawEnd = range[1];
  if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
    return null;
  }

  const maxBound =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : Number.POSITIVE_INFINITY;

  const start = roundSec(Math.max(0, Math.min(rawStart, maxBound)));
  const end = roundSec(Math.max(0, Math.min(rawEnd, maxBound)));

  if (end <= start) {
    return null;
  }

  return [start, end];
}

/**
 * Merges a list of watched intervals (plus an optional new interval) into a
 * sorted, non-overlapping list of [start, end] pairs.
 *
 * Rewinds and overlapping replays never inflate total unique coverage.
 */
export function mergeIntervals(
  ranges: ReadonlyArray<WatchRange>,
  newRange?: WatchRange | null,
  durationSec?: number,
  mergeGapSec = 0,
): WatchRange[] {
  const gap = Number.isFinite(mergeGapSec) && mergeGapSec > 0 ? mergeGapSec : 0;
  const valid: WatchRange[] = [];

  for (const r of ranges) {
    const normalized = normalizeRange(r, durationSec);
    if (normalized !== null) {
      valid.push(normalized);
    }
  }

  if (newRange !== undefined && newRange !== null) {
    const normalizedNew = normalizeRange(newRange, durationSec);
    if (normalizedNew !== null) {
      valid.push(normalizedNew);
    }
  }

  if (valid.length === 0) {
    return [];
  }

  valid.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  const first = valid[0];
  if (first === undefined) {
    return [];
  }

  const merged: WatchRange[] = [[first[0], first[1]]];

  for (let i = 1; i < valid.length; i++) {
    const current = valid[i];
    const last = merged[merged.length - 1];
    if (current === undefined || last === undefined) {
      continue;
    }

    if (current[0] <= roundSec(last[1] + gap)) {
      if (current[1] > last[1]) {
        last[1] = current[1];
      }
    } else {
      merged.push([current[0], current[1]]);
    }
  }

  return merged;
}

/**
 * Computes the total unique seconds covered by a set of intervals.
 * Safe even if input intervals are unsorted or overlapping.
 */
export function computeUniqueSeconds(
  ranges: ReadonlyArray<WatchRange>,
  durationSec?: number,
): number {
  const merged = mergeIntervals(ranges, undefined, durationSec, 0);
  let total = 0;
  for (const [start, end] of merged) {
    total += end - start;
  }
  return roundSec(total);
}

/**
 * Computes completion ratio in the range [0, 1].
 */
export function computeCompletionRatio(
  contentWatchedSec: number,
  durationSec: number,
): number {
  if (
    !Number.isFinite(contentWatchedSec) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    contentWatchedSec <= 0
  ) {
    return 0;
  }
  const ratio = contentWatchedSec / durationSec;
  return Math.min(1, Math.max(0, Math.round(ratio * 10000) / 10000));
}

/**
 * Formats seconds as M:SS or H:MM:SS (e.g. 872 -> "14:32", 3661 -> "1:01:01").
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0:00';
  }
  const totalSec = Math.floor(seconds);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${minutes}:${pad(secs)}`;
}

/**
 * Formats active watch duration into compact human-readable form.
 * Examples: "45s", "12m 30s", "2h 15m"
 */
export function formatWatchTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0s';
  }
  const totalSec = Math.round(seconds);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return secs > 0 ? `${minutes}m ${secs}s` : `${minutes}m`;
}

/**
 * Formats a past epoch timestamp in ms relative to nowMs.
 */
export function formatRelativeTime(
  timestampMs: number,
  nowMs: number = Date.now(),
): string {
  if (!Number.isFinite(timestampMs) || !Number.isFinite(nowMs)) {
    return 'just now';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));

  if (diffSec < 45) {
    return 'just now';
  }
  if (diffSec < 90) {
    return '1 minute ago';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} minutes ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours === 1) {
    return '1 hour ago';
  }
  if (diffHours < 24) {
    return `${diffHours} hours ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) {
    return 'yesterday';
  }
  if (diffDays < 7) {
    return `${diffDays} days ago`;
  }
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks === 1) {
    return '1 week ago';
  }
  if (diffWeeks < 5) {
    return `${diffWeeks} weeks ago`;
  }
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths <= 1) {
    return '1 month ago';
  }
  if (diffMonths < 12) {
    return `${diffMonths} months ago`;
  }
  const diffYears = Math.floor(diffDays / 365);
  return diffYears <= 1 ? '1 year ago' : `${diffYears} years ago`;
}

/**
 * Converts a timestamp (ms) to a local calendar date string "YYYY-MM-DD".
 */
export function toLocalDateKey(timestampMs: number = Date.now()): string {
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
