import type { SponsorSegment } from './types';

export interface CacheEntry {
  readonly segments: readonly SponsorSegment[];
  readonly expiresAt: number;
  readonly negative: boolean;
  readonly cachedAt: number;
}

export interface SponsorBlockCacheOptions {
  /** Maximum number of video entries to retain (LRU eviction). Default: 200 */
  readonly maxEntries?: number;
  /** Time-to-live for positive cache entries in ms. Default: 15 minutes */
  readonly ttlMs?: number;
  /** Shorter TTL for 404 / empty segment results in ms. Default: 2 minutes */
  readonly negativeTtlMs?: number;
  /** Custom clock function for deterministic testing. */
  readonly now?: () => number;
}

export interface CacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly inFlight: number;
  readonly hits: number;
  readonly misses: number;
}

export const DEFAULT_CACHE_MAX_ENTRIES = 200;
export const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_NEGATIVE_CACHE_TTL_MS = 2 * 60 * 1000;

/**
 * In-memory LRU + TTL cache with request deduplication for SponsorBlock lookups.
 */
export class SponsorBlockCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly negativeTtlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<SponsorSegment[]>>();
  private hits = 0;
  private misses = 0;

  constructor(options: SponsorBlockCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES);
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_CACHE_TTL_MS);
    this.negativeTtlMs = Math.max(1, options.negativeTtlMs ?? DEFAULT_NEGATIVE_CACHE_TTL_MS);
    this.now = options.now ?? (() => Date.now());
  }

  get(key: string): SponsorSegment[] | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }

    // Refresh LRU order (most recently used at the end of Map iteration order)
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return [...entry.segments];
  }

  has(key: string): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      return false;
    }
    return true;
  }

  set(
    key: string,
    segments: readonly SponsorSegment[],
    options: { negative?: boolean; ttlMs?: number } = {},
  ): void {
    const negative = options.negative ?? segments.length === 0;
    const ttl = options.ttlMs ?? (negative ? this.negativeTtlMs : this.ttlMs);
    const current = this.now();

    if (this.store.has(key)) {
      this.store.delete(key);
    }

    this.store.set(key, {
      segments: Object.freeze([...segments]),
      cachedAt: current,
      expiresAt: current + Math.max(1, ttl),
      negative,
    });

    this.evictIfNeeded();
  }

  /**
   * Returns a cached result or deduplicates concurrent fetches for the same key.
   */
  async getOrFetch(
    key: string,
    fetcher: () => Promise<{ segments: SponsorSegment[]; negative?: boolean }>,
  ): Promise<SponsorSegment[]> {
    const cached = this.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      try {
        const result = await fetcher();
        this.set(key, result.segments, { negative: result.negative });
        return [...result.segments];
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  invalidate(key: string): boolean {
    return this.store.delete(key);
  }

  /**
   * Invalidates all cached entries whose key matches or starts with `${videoId}:`.
   */
  invalidateByVideoId(videoId: string): number {
    let removed = 0;
    const prefix = `${videoId}:`;
    for (const key of Array.from(this.store.keys())) {
      if (key === videoId || key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  pruneExpired(): number {
    const current = this.now();
    let pruned = 0;
    for (const [key, entry] of this.store.entries()) {
      if (current >= entry.expiresAt) {
        this.store.delete(key);
        pruned += 1;
      }
    }
    return pruned;
  }

  clear(): void {
    this.store.clear();
  }

  getStats(): CacheStats {
    this.pruneExpired();
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      inFlight: this.inFlight.size,
      hits: this.hits,
      misses: this.misses,
    };
  }

  private evictIfNeeded(): void {
    if (this.store.size <= this.maxEntries) {
      return;
    }

    this.pruneExpired();

    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }
}
