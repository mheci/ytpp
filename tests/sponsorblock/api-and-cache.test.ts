import { describe, expect, it, vi } from 'vitest';
import {
  SponsorBlockApiClient,
  computeVideoIdHashPrefix,
  generateAnonymousUserId,
  isValidUserId,
  parseHashLookupResponse,
  sha256Hex,
  validateBaseUrl,
  validateSegment,
  validateSubmissionInput,
} from '@features/sponsorblock/api';
import { SponsorBlockCache } from '@features/sponsorblock/cache';
import { CATEGORY_LIST, CATEGORY_REGISTRY } from '@features/sponsorblock/categories';
import {
  SPONSORBLOCK_ACTION_TYPES,
  SPONSORBLOCK_CATEGORIES,
  type SponsorSegment,
} from '@features/sponsorblock/types';

function makeSegment(overrides: Partial<SponsorSegment> = {}): SponsorSegment {
  return {
    UUID: 'abcdef1234567890',
    category: 'sponsor',
    actionType: 'skip',
    segment: [10, 40],
    votes: 5,
    locked: 0,
    videoDuration: 300,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SponsorBlock Category Registry', () => {
  it('defines metadata for all 11 official SponsorBlock categories', () => {
    expect(SPONSORBLOCK_CATEGORIES).toHaveLength(11);
    expect(CATEGORY_LIST).toHaveLength(11);
    for (const category of SPONSORBLOCK_CATEGORIES) {
      const meta = CATEGORY_REGISTRY[category];
      expect(meta).toBeDefined();
      expect(meta.id).toBe(category);
      expect(meta.defaultColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(meta.supportedActions.length).toBeGreaterThan(0);
    }
    expect(SPONSORBLOCK_ACTION_TYPES).toEqual(['skip', 'mute', 'full', 'poi', 'chapter']);
  });
});

describe('SponsorBlock URL & Identity Validation', () => {
  it('enforces strict HTTPS base URLs and rejects unsafe schemes or credentials', () => {
    expect(validateBaseUrl('https://sponsor.ajay.app/')).toBe('https://sponsor.ajay.app');
    expect(validateBaseUrl('https://sb.example.com/proxy///')).toBe('https://sb.example.com/proxy');

    expect(() => validateBaseUrl('')).toThrow();
    expect(() => validateBaseUrl('http://sponsor.ajay.app')).toThrow(/HTTPS/i);
    expect(() => validateBaseUrl('javascript:alert(1)')).toThrow(/HTTPS/i);
    expect(() => validateBaseUrl('https://user:pass@sponsor.ajay.app')).toThrow(/credentials/i);
    expect(() => validateBaseUrl('not-a-url')).toThrow();
  });

  it('generates cryptographically strong 36-char anonymous user IDs', () => {
    const id1 = generateAnonymousUserId();
    const id2 = generateAnonymousUserId();

    expect(id1).toHaveLength(36);
    expect(id2).toHaveLength(36);
    expect(id1).not.toBe(id2);
    expect(isValidUserId(id1)).toBe(true);
    expect(isValidUserId('short')).toBe(false);
    expect(isValidUserId('invalid spaces !@#$%^&*()_+1234567890')).toBe(false);
  });
});

describe('SponsorBlock Privacy-Preserving k-Anonymity API Client', () => {
  it('sends ONLY the 4-char SHA-256 hash prefix and NEVER sends plaintext videoId on lookup', async () => {
    const videoId = 'dQw4w9WgXcQ';
    const expectedHash = await sha256Hex(videoId);
    const { prefix } = await computeVideoIdHashPrefix(videoId);

    expect(prefix).toBe(expectedHash.slice(0, 4));
    expect(prefix).toHaveLength(4);

    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return jsonResponse([
        {
          videoID: 'OtherVid123',
          hash: `${prefix}${'0'.repeat(60)}`,
          segments: [
            {
              UUID: '1111222233334444',
              category: 'sponsor',
              actionType: 'skip',
              segment: [5, 15],
              votes: 2,
              locked: 0,
              videoDuration: 120,
            },
          ],
        },
        {
          videoID: videoId,
          hash: expectedHash,
          segments: [
            {
              UUID: 'aaaa1111bbbb2222',
              category: 'sponsor',
              actionType: 'skip',
              segment: [30, 75.5],
              votes: 12,
              locked: 1,
              videoDuration: 212,
            },
            {
              UUID: 'cccc3333dddd4444',
              category: 'poi_highlight',
              actionType: 'poi',
              segment: [120, 120],
              votes: 8,
              locked: 0,
              videoDuration: 212,
            },
          ],
        },
      ]);
    });

    const client = new SponsorBlockApiClient({ fetchImpl: mockFetch });
    const res = await client.getSegments(videoId);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data).toHaveLength(2);
      expect(res.data[0]?.UUID).toBe('aaaa1111bbbb2222');
      expect(res.data[1]?.category).toBe('poi_highlight');
    }

    // Critical privacy assertion: plaintext videoId MUST NOT appear in URL, headers, or body
    expect(capturedUrl).toContain(`/api/skipSegments/${prefix}?`);
    expect(capturedUrl).not.toContain(videoId);
    expect(JSON.stringify(capturedInit?.headers ?? {})).not.toContain(videoId);
    expect(capturedInit?.body).toBeUndefined();
  });

  it('validates and sanitizes untrusted API payloads, dropping malformed segments', () => {
    expect(validateSegment(null)).toBeNull();
    expect(validateSegment({ UUID: 'bad', category: 'sponsor', segment: [0, 10] })).toBeNull();
    expect(
      validateSegment({ UUID: 'abcdef123456', category: 'not_a_cat', segment: [0, 10] }),
    ).toBeNull();
    expect(
      validateSegment({ UUID: 'abcdef123456', category: 'sponsor', segment: [20, 10] }),
    ).toBeNull();
    expect(
      validateSegment({ UUID: 'abcdef123456', category: 'sponsor', segment: [-5, 10] }),
    ).toBeNull();
    expect(
      validateSegment({
        UUID: 'abcdef123456',
        category: 'sponsor',
        actionType: 'bogus',
        segment: [0, 10],
      }),
    ).toBeNull();

    const parsed = parseHashLookupResponse(
      [
        {
          videoID: 'abc123XYZ89',
          segments: [
            { UUID: 'bb22222233334444', category: 'outro', actionType: 'skip', segment: [100, 120] },
            { UUID: 'aa11111122223333', category: 'sponsor', actionType: 'mute', segment: [15, 30] },
            // Duplicate UUID should be dropped
            { UUID: 'aa11111122223333', category: 'sponsor', actionType: 'mute', segment: [15, 30] },
            // Invalid segment should be dropped
            { UUID: 'bad', category: 'sponsor', segment: [10, 5] },
          ],
        },
      ],
      'abc123XYZ89',
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.UUID).toBe('aa11111122223333');
    expect(parsed[1]?.UUID).toBe('bb22222233334444');
  });

  it('handles 404 gracefully as empty segments and caches briefly', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => new Response('Not Found', { status: 404 }));
    const client = new SponsorBlockApiClient({ fetchImpl: mockFetch });

    const first = await client.getSegments('vid404test1');
    const second = await client.getSegments('vid404test1');

    expect(first).toEqual({ ok: true, data: [] });
    expect(second).toEqual({ ok: true, data: [] });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('handles network failures and AbortSignal cleanly', async () => {
    const offlineFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const client = new SponsorBlockApiClient({ fetchImpl: offlineFetch });
    const offlineRes = await client.getSegments('offlineVid1');
    expect(offlineRes.ok).toBe(false);

    const abortController = new AbortController();
    abortController.abort();
    const abortFetch = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.signal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }
      return jsonResponse([]);
    });
    const abortClient = new SponsorBlockApiClient({ fetchImpl: abortFetch });
    const abortRes = await abortClient.getSegments('abortVid123', {
      signal: abortController.signal,
    });
    expect(abortRes.ok).toBe(false);
  });

  it('supports submitSegments (with cache invalidation), voteOnSegment, markSegmentViewed, and getUserInfo', async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      const url = String(input);
      if (url.includes('/api/skipSegments/')) {
        return jsonResponse([]);
      }
      if (url.endsWith('/api/skipSegments') && init?.method === 'POST') {
        return jsonResponse([makeSegment({ UUID: 'deadbeef12345678' })]);
      }
      if (url.includes('/api/voteOnSponsorTime')) {
        return new Response('OK', { status: 200 });
      }
      if (url.includes('/api/viewedVideoSponsorTime')) {
        return new Response('OK', { status: 200 });
      }
      if (url.includes('/api/userInfo')) {
        return jsonResponse({
          userID: 'public-hash',
          userName: 'Tester',
          minutesSaved: 42.5,
          segmentCount: 7,
          ignoredSegmentCount: 0,
          viewCount: 150,
          ignoredViewCount: 0,
          warnings: 0,
          reputation: 10,
          vip: false,
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const client = new SponsorBlockApiClient({ fetchImpl: mockFetch, trackViews: false });
    const userId = generateAnonymousUserId();

    // Populate cache first
    await client.getSegments('submitVid01');
    expect(client.cache.getStats().size).toBe(1);

    // Submit invalidates cache for submitVid01
    const submitRes = await client.submitSegments(
      'submitVid01',
      [{ segment: [12, 48], category: 'sponsor', actionType: 'skip' }],
      userId,
      200,
    );
    expect(submitRes.ok).toBe(true);
    expect(client.cache.getStats().size).toBe(0);

    // Vote
    const voteRes = await client.voteOnSegment('deadbeef12345678', userId, 1);
    expect(voteRes).toEqual({ ok: true, data: true });

    // markSegmentViewed no-ops when trackViews is false
    const viewDisabled = await client.markSegmentViewed('deadbeef12345678');
    expect(viewDisabled).toEqual({ ok: true, data: false });
    expect(calls.some((c) => c.url.includes('/api/viewedVideoSponsorTime'))).toBe(false);

    // markSegmentViewed sends request when enabled
    client.setTrackViews(true);
    const viewEnabled = await client.markSegmentViewed('deadbeef12345678');
    expect(viewEnabled).toEqual({ ok: true, data: true });
    expect(calls.some((c) => c.url.includes('/api/viewedVideoSponsorTime'))).toBe(true);

    // getUserInfo sends hashed publicUserID (never raw private userId)
    const infoRes = await client.getUserInfo(userId);
    expect(infoRes.ok).toBe(true);
    if (infoRes.ok) {
      expect(infoRes.data.minutesSaved).toBe(42.5);
      expect(infoRes.data.segmentCount).toBe(7);
    }
    const userInfoCall = calls.find((c) => c.url.includes('/api/userInfo'));
    expect(userInfoCall?.url).not.toContain(userId);
  });

  it('validates submission inputs across skip, mute, poi, and full action types', () => {
    expect(
      validateSubmissionInput({ segment: [10, 25], category: 'sponsor', actionType: 'skip' }, 100),
    ).toBeNull();
    expect(
      validateSubmissionInput({ segment: [25, 10], category: 'sponsor', actionType: 'skip' }, 100),
    ).toMatch(/greater than start/i);
    expect(
      validateSubmissionInput({ segment: [10, 10.1], category: 'sponsor', actionType: 'skip' }, 100),
    ).toMatch(/0\.25/i);
    expect(
      validateSubmissionInput({ segment: [10, 150], category: 'sponsor', actionType: 'skip' }, 100),
    ).toMatch(/exceeds video duration/i);
    expect(
      validateSubmissionInput(
        { segment: [45, 45], category: 'poi_highlight', actionType: 'poi' },
        100,
      ),
    ).toBeNull();
    expect(
      validateSubmissionInput(
        { segment: [0, 0], category: 'exclusive_access', actionType: 'full' },
        100,
      ),
    ).toBeNull();
  });
});

describe('SponsorBlockCache (LRU + TTL + Deduplication)', () => {
  it('evicts least-recently-used entries and refreshes recency on get()', () => {
    let now = 1000;
    const cache = new SponsorBlockCache({ maxEntries: 2, ttlMs: 10_000, now: () => now });

    const s1 = [makeSegment({ UUID: 'seg_11111111' })];
    const s2 = [makeSegment({ UUID: 'seg_22222222' })];
    const s3 = [makeSegment({ UUID: 'seg_33333333' })];

    cache.set('v1:all', s1);
    cache.set('v2:all', s2);
    // Access v1 so v2 becomes LRU
    expect(cache.get('v1:all')?.[0]?.UUID).toBe('seg_11111111');

    cache.set('v3:all', s3);
    expect(cache.has('v1:all')).toBe(true);
    expect(cache.has('v2:all')).toBe(false);
    expect(cache.has('v3:all')).toBe(true);
  });

  it('expires positive entries at ttlMs and negative entries at shorter negativeTtlMs', () => {
    let now = 10_000;
    const cache = new SponsorBlockCache({
      maxEntries: 10,
      ttlMs: 15_000,
      negativeTtlMs: 2_000,
      now: () => now,
    });

    cache.set('pos:all', [makeSegment()]);
    cache.set('neg:all', [], { negative: true });

    now += 2_500;
    expect(cache.get('neg:all')).toBeUndefined();
    expect(cache.get('pos:all')).toHaveLength(1);

    now += 15_000;
    expect(cache.get('pos:all')).toBeUndefined();
  });

  it('deduplicates concurrent in-flight requests via getOrFetch()', async () => {
    const cache = new SponsorBlockCache();
    let resolveFetch!: (val: { segments: SponsorSegment[] }) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<{ segments: SponsorSegment[] }>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const p1 = cache.getOrFetch('vidA:all', fetcher);
    const p2 = cache.getOrFetch('vidA:all', fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch({ segments: [makeSegment({ UUID: 'dedup_123456' })] });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1[0]?.UUID).toBe('dedup_123456');
    expect(r2[0]?.UUID).toBe('dedup_123456');
  });
});
