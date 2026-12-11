import type { RydVoteData } from '@shared/types';
import { isValidVideoId } from '@shared/youtube';

export const RYD_API_BASE_URL = 'https://returnyoutubedislikeapi.com';
export const DEFAULT_RYD_CACHE_MAX_ENTRIES = 250;
export const DEFAULT_RYD_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const DEFAULT_RYD_TIMEOUT_MS = 6000;

interface RydCacheEntry {
  readonly data: RydVoteData;
  readonly expiresAt: number;
}

export interface RydCacheOptions {
  readonly maxEntries?: number;
  readonly ttlMs?: number;
  readonly now?: () => number;
}

export interface RydCacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly inFlight: number;
  readonly hits: number;
  readonly misses: number;
}

/**
 * 6-hour LRU memory cache with concurrent request deduplication for RYD vote data.
 */
export class RydCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, RydCacheEntry>();
  private readonly inFlight = new Map<string, Promise<RydVoteData | null>>();
  private hits = 0;
  private misses = 0;

  constructor(options: RydCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_RYD_CACHE_MAX_ENTRIES);
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_RYD_CACHE_TTL_MS);
    this.now = options.now ?? (() => Date.now());
  }

  get(videoId: string): RydVoteData | null {
    const entry = this.store.get(videoId);
    if (!entry) {
      this.misses += 1;
      return null;
    }

    if (this.now() >= entry.expiresAt) {
      this.store.delete(videoId);
      this.misses += 1;
      return null;
    }

    // Refresh LRU recency
    this.store.delete(videoId);
    this.store.set(videoId, entry);
    this.hits += 1;
    return { ...entry.data };
  }

  set(videoId: string, data: RydVoteData): void {
    const current = this.now();
    if (this.store.has(videoId)) {
      this.store.delete(videoId);
    }

    this.store.set(videoId, {
      data: Object.freeze({ ...data }),
      expiresAt: current + this.ttlMs,
    });

    this.evictIfNeeded();
  }

  async getOrFetch(
    videoId: string,
    fetcher: () => Promise<RydVoteData | null>,
  ): Promise<RydVoteData | null> {
    const cached = this.get(videoId);
    if (cached !== null) {
      return cached;
    }

    const existing = this.inFlight.get(videoId);
    if (existing) {
      return existing;
    }

    const promise = (async () => {
      try {
        const result = await fetcher();
        if (result !== null) {
          this.set(videoId, result);
        }
        return result;
      } finally {
        this.inFlight.delete(videoId);
      }
    })();

    this.inFlight.set(videoId, promise);
    return promise;
  }

  invalidate(videoId: string): boolean {
    return this.store.delete(videoId);
  }

  clear(): void {
    this.store.clear();
  }

  getStats(): RydCacheStats {
    this.pruneExpired();
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      inFlight: this.inFlight.size,
      hits: this.hits,
      misses: this.misses,
    };
  }

  private pruneExpired(): void {
    const current = this.now();
    for (const [key, entry] of this.store.entries()) {
      if (current >= entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }

  private evictIfNeeded(): void {
    if (this.store.size <= this.maxEntries) return;
    this.pruneExpired();
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }
}

function clampNonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.trunc(num);
}

function clampRating(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num > 5) return 5;
  return num;
}

/**
 * Strictly validates and sanitizes an untrusted Return YouTube Dislike API response.
 * Clamps negative/NaN numbers to 0 and returns null if payload is malformed.
 */
export function validateRydResponse(
  raw: unknown,
  expectedVideoId: string,
  nowMs = Date.now(),
): RydVoteData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const rec = raw as Record<string, unknown>;
  if (rec.id !== undefined && typeof rec.id === 'string' && rec.id !== expectedVideoId) {
    return null;
  }

  if (rec.likes === undefined && rec.dislikes === undefined) {
    return null;
  }

  return {
    id: expectedVideoId,
    likes: clampNonNegativeInt(rec.likes),
    dislikes: clampNonNegativeInt(rec.dislikes),
    rating: clampRating(rec.rating),
    viewCount: clampNonNegativeInt(rec.viewCount),
    deleted: Boolean(rec.deleted),
    fetchedAt: nowMs,
  };
}

export interface RydApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly cache?: RydCache;
  readonly cacheOptions?: RydCacheOptions;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

/**
 * Privacy-safe, resilient client for Return YouTube Dislike API.
 * Validates videoId, enforces HTTPS, caches for 6h (LRU 250), deduplicates concurrent requests,
 * and fails silently (returns null) on network/timeout/API errors.
 */
export class RydApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  public readonly cache: RydCache;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(options: RydApiClientOptions = {}) {
    const rawBase = (options.baseUrl ?? RYD_API_BASE_URL).trim().replace(/\/+$/, '');
    if (!rawBase.startsWith('https://')) {
      throw new Error('Return YouTube Dislike API base URL must use HTTPS.');
    }
    this.baseUrl = rawBase;
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.cache =
      options.cache ??
      new RydCache({
        now: this.now,
        ...options.cacheOptions,
      });
    this.timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_RYD_TIMEOUT_MS);
  }

  async fetchVotes(
    videoId: string,
    options: { signal?: AbortSignal; bypassCache?: boolean } = {},
  ): Promise<RydVoteData | null> {
    if (!isValidVideoId(videoId)) {
      return null;
    }

    if (options.bypassCache) {
      this.cache.invalidate(videoId);
    }

    try {
      return await this.cache.getOrFetch(videoId, async () => {
        const url = `${this.baseUrl}/votes?videoId=${encodeURIComponent(videoId)}`;
        const response = await this.fetchWithTimeout(url, options.signal);
        if (!response.ok) {
          return null;
        }
        const json: unknown = await response.json();
        return validateRydResponse(json, videoId, this.now());
      });
    } catch {
      return null;
    }
  }

  private async fetchWithTimeout(url: string, externalSignal?: AbortSignal): Promise<Response> {
    const controller = new AbortController();

    const onExternalAbort = (): void => {
      controller.abort(externalSignal?.reason);
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      controller.abort(new Error('RYD request timed out'));
    }, this.timeoutMs);

    try {
      return await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}
