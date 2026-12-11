import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RydVoteData } from '@shared/types';
import {
  DEFAULT_RYD_CACHE_TTL_MS,
  RydApiClient,
  RydCache,
  validateRydResponse,
} from '@features/ryd/api';
import { RydBackgroundHandler } from '@features/ryd/background-handler';
import {
  RYD_BUTTON_ATTR,
  RYD_COUNT_CLASS,
  RYD_PILL_ATTR,
  RYD_RATIO_BAR_ID,
  RYD_STYLE_ID,
  RydController,
  computeLikeRatio,
  findWatchDislikeButton,
  formatCompactCount,
  formatRatioTooltip,
  type RydTransport,
} from '@features/ryd/controller';

function makeVoteData(overrides: Partial<RydVoteData> = {}): RydVoteData {
  return {
    id: 'dQw4w9WgXcQ',
    likes: 12000,
    dislikes: 1250,
    rating: 4.62,
    viewCount: 500000,
    deleted: false,
    fetchedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
  vi.useRealTimers();
});

describe('RYD API Validation & Client', () => {
  it('validates responses and clamps negative/NaN values cleanly', () => {
    expect(validateRydResponse(null, 'dQw4w9WgXcQ')).toBeNull();
    expect(validateRydResponse([], 'dQw4w9WgXcQ')).toBeNull();
    expect(validateRydResponse({ id: 'wrongVideo1', likes: 10, dislikes: 2 }, 'dQw4w9WgXcQ')).toBeNull();
    expect(validateRydResponse({ rating: 4.5 }, 'dQw4w9WgXcQ')).toBeNull();

    const sanitized = validateRydResponse(
      {
        id: 'dQw4w9WgXcQ',
        likes: -50,
        dislikes: Number.NaN,
        rating: 9.9,
        viewCount: -100,
        deleted: 0,
      },
      'dQw4w9WgXcQ',
      12345,
    );

    expect(sanitized).toEqual({
      id: 'dQw4w9WgXcQ',
      likes: 0,
      dislikes: 0,
      rating: 5,
      viewCount: 0,
      deleted: false,
      fetchedAt: 12345,
    });
  });

  it('rejects invalid videoIds without calling fetch and handles errors/timeouts silently', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () => jsonResponse(makeVoteData()));
    const client = new RydApiClient({ fetchImpl: mockFetch });

    expect(await client.fetchVotes('not-valid')).toBeNull();
    expect(await client.fetchVotes('../etc/passwd')).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();

    // Non-200 returns null silently
    const failingFetch = vi.fn<typeof fetch>(async () => new Response('Server Error', { status: 503 }));
    const failingClient = new RydApiClient({ fetchImpl: failingFetch });
    expect(await failingClient.fetchVotes('dQw4w9WgXcQ')).toBeNull();

    // Network throw returns null silently
    const throwFetch = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Offline');
    });
    const offlineClient = new RydApiClient({ fetchImpl: throwFetch });
    expect(await offlineClient.fetchVotes('dQw4w9WgXcQ')).toBeNull();
  });

  it('fetches from returnyoutubedislikeapi.com with encoded videoId and caches for 6h with LRU + deduplication', async () => {
    let now = 10_000;
    let resolvePending!: (res: Response) => void;
    const mockFetch = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const client = new RydApiClient({
      fetchImpl: mockFetch,
      now: () => now,
      cacheOptions: { maxEntries: 2, ttlMs: DEFAULT_RYD_CACHE_TTL_MS, now: () => now },
    });

    // Deduplicate concurrent fetches
    const p1 = client.fetchVotes('dQw4w9WgXcQ');
    const p2 = client.fetchVotes('dQw4w9WgXcQ');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(String(mockFetch.mock.calls[0]?.[0])).toBe(
      'https://returnyoutubedislikeapi.com/votes?videoId=dQw4w9WgXcQ',
    );

    resolvePending(jsonResponse(makeVoteData({ dislikes: 45200 })));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.dislikes).toBe(45200);
    expect(r2?.dislikes).toBe(45200);

    // Subsequent fetch within 6h hits cache
    now += 5 * 60 * 60 * 1000;
    const cached = await client.fetchVotes('dQw4w9WgXcQ');
    expect(cached?.dislikes).toBe(45200);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // After 6h TTL expires -> refetches
    now += 2 * 60 * 60 * 1000;
    mockFetch.mockResolvedValueOnce(jsonResponse(makeVoteData({ dislikes: 46000 })));
    const refreshed = await client.fetchVotes('dQw4w9WgXcQ');
    expect(refreshed?.dislikes).toBe(46000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('evicts least-recently-used entries in RydCache when maxEntries exceeded', () => {
    let now = 1000;
    const cache = new RydCache({ maxEntries: 2, ttlMs: DEFAULT_RYD_CACHE_TTL_MS, now: () => now });

    cache.set('vid11111111', makeVoteData({ id: 'vid11111111', dislikes: 10 }));
    cache.set('vid22222222', makeVoteData({ id: 'vid22222222', dislikes: 20 }));
    // Touch vid1 so vid2 becomes LRU
    expect(cache.get('vid11111111')?.dislikes).toBe(10);

    cache.set('vid33333333', makeVoteData({ id: 'vid33333333', dislikes: 30 }));
    expect(cache.get('vid11111111')?.dislikes).toBe(10);
    expect(cache.get('vid22222222')).toBeNull();
    expect(cache.get('vid33333333')?.dislikes).toBe(30);
  });
});

describe('RydBackgroundHandler', () => {
  it('identifies and handles RYD_FETCH_VOTES cleanly', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () =>
      jsonResponse(makeVoteData({ id: 'abcDEF12345', dislikes: 999 })),
    );
    const handler = new RydBackgroundHandler({
      apiOptions: { fetchImpl: mockFetch },
    });

    expect(handler.isRydMessage({ type: 'RYD_FETCH_VOTES', videoId: 'abcDEF12345' })).toBe(true);
    expect(handler.isRydMessage({ type: 'SETTINGS_GET' })).toBe(false);

    const res = await handler.handleMessage({ type: 'RYD_FETCH_VOTES', videoId: 'abcDEF12345' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data?.dislikes).toBe(999);
    }

    handler.clearCache();
    expect(handler.getCacheStats().size).toBe(0);
  });
});

describe('RYD Formatting & Ratio Math', () => {
  it('formats compact dislike counts and calculates exact like/dislike ratios', () => {
    expect(formatCompactCount(0)).toBe('0');
    expect(formatCompactCount(-5)).toBe('0');
    expect(formatCompactCount(1250)).toBe('1.3K');
    expect(formatCompactCount(45000)).toBe('45K');
    expect(formatCompactCount(1300000)).toBe('1.3M');

    expect(computeLikeRatio(900, 100)).toEqual({ likePercent: 90, total: 1000 });
    expect(computeLikeRatio(0, 0)).toEqual({ likePercent: 0, total: 0 });

    expect(formatRatioTooltip(12345, 678)).toBe('12,345 / 678 (94.8% liked)');
    expect(formatRatioTooltip(0, 0)).toBe('0 / 0 (0.0% liked)');
  });
});

describe('RydController (Watch-Page DOM Injection & Teardown)', () => {
  it('skips .ytp-fullscreen-quick-actions and injects count + ratio bar into the real watch dislike button', async () => {
    // Fullscreen overlay quick-action dislike button (MUST be ignored!)
    const fsOverlay = document.createElement('div');
    fsOverlay.className = 'ytp-fullscreen-quick-actions';
    const fsDislikeModel = document.createElement('dislike-button-view-model');
    const fsDislikeBtn = document.createElement('button');
    fsDislikeModel.appendChild(fsDislikeBtn);
    fsOverlay.appendChild(fsDislikeModel);

    // Real watch-page segmented like/dislike pill
    const watchMeta = document.createElement('ytd-watch-metadata');
    const pill = document.createElement('yt-segmented-like-dislike-button-view-model');
    const realDislikeModel = document.createElement('dislike-button-view-model');
    const realDislikeBtn = document.createElement('button');
    realDislikeModel.appendChild(realDislikeBtn);
    pill.appendChild(realDislikeModel);
    watchMeta.appendChild(pill);

    document.body.append(fsOverlay, watchMeta);

    expect(findWatchDislikeButton(document)).toBe(realDislikeBtn);

    const fetchVotes = vi.fn<RydTransport['fetchVotes']>(async (videoId) =>
      makeVoteData({ id: videoId, likes: 9500, dislikes: 500 }),
    );

    const controller = new RydController({
      settings: { enabled: true, showRatioBar: true },
      transport: { fetchVotes },
    });

    await controller.loadVideo('dQw4w9WgXcQ');

    // Fullscreen overlay button remains untouched
    expect(fsDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();

    // Real watch dislike button gets compact count span + auto-width attribute
    const countSpan = realDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`);
    expect(countSpan).not.toBeNull();
    expect(countSpan?.textContent).toBe('500');
    expect(realDislikeBtn.getAttribute(RYD_BUTTON_ATTR)).toBe('true');

    // Scoped style widens ONLY the marked watch dislike button and keeps ratio bar non-blocking
    const styleEl = document.getElementById(RYD_STYLE_ID);
    expect(styleEl?.textContent).toContain(`button[${RYD_BUTTON_ATTR}="true"]`);
    expect(styleEl?.textContent).toContain('width: auto !important');
    expect(styleEl?.textContent).toContain('min-width: 52px !important');
    expect(styleEl?.textContent).toContain('pointer-events: none');

    // Ratio bar injected beneath segmented pill with exact tooltip
    const bar = document.getElementById(RYD_RATIO_BAR_ID);
    expect(bar).not.toBeNull();
    expect(bar?.parentElement).toBe(pill);
    expect(pill.getAttribute(RYD_PILL_ATTR)).toBe('true');
    expect(bar?.title).toBe('9,500 / 500 (95.0% liked)');
    const fill = bar?.querySelector('.ytpp-ryd-ratio-fill') as HTMLElement | null;
    expect(fill?.style.width).toBe('95.00%');

    // Toggling showRatioBar: false removes ratio bar while preserving count
    controller.updateSettings({ enabled: true, showRatioBar: false });
    expect(document.getElementById(RYD_RATIO_BAR_ID)).toBeNull();
    expect(pill.hasAttribute(RYD_PILL_ATTR)).toBe(false);
    expect(realDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`)?.textContent).toBe('500');

    // Toggling enabled: false cleans up count span, button attr, AND style tag (zero footprint)
    controller.updateSettings({ enabled: false, showRatioBar: true });
    expect(realDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();
    expect(realDislikeBtn.hasAttribute(RYD_BUTTON_ATTR)).toBe(false);
    expect(document.getElementById(RYD_RATIO_BAR_ID)).toBeNull();
    expect(document.getElementById(RYD_STYLE_ID)).toBeNull();

    // Re-enabling restores count & ratio bar cleanly
    controller.updateSettings({ enabled: true, showRatioBar: true });
    expect(realDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`)?.textContent).toBe('500');
    expect(document.getElementById(RYD_RATIO_BAR_ID)).not.toBeNull();

    // Destroy cleans up DOM and style tag
    controller.destroy();
    expect(realDislikeBtn.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();
    expect(document.getElementById(RYD_RATIO_BAR_ID)).toBeNull();
    expect(document.getElementById(RYD_STYLE_ID)).toBeNull();
  });

  it('supports legacy #segmented-dislike-button layout and cleans up on navigation away from /watch', async () => {
    const legacyPill = document.createElement('ytd-segmented-like-dislike-button-renderer');
    const segDislike = document.createElement('div');
    segDislike.id = 'segmented-dislike-button';
    const btn = document.createElement('button');
    segDislike.appendChild(btn);
    legacyPill.appendChild(segDislike);
    document.body.appendChild(legacyPill);

    const controller = new RydController({
      settings: { enabled: true, showRatioBar: true },
      transport: {
        fetchVotes: async (id) => makeVoteData({ id, likes: 1000, dislikes: 1200 }),
      },
    });

    await controller.loadVideo('abc12345678');
    expect(btn.querySelector(`.${RYD_COUNT_CLASS}`)?.textContent).toBe('1.2K');
    expect(document.getElementById(RYD_RATIO_BAR_ID)).not.toBeNull();

    // Navigate away from /watch (videoId = null) -> clears injected DOM
    await controller.loadVideo(null);
    expect(btn.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();
    expect(document.getElementById(RYD_RATIO_BAR_ID)).toBeNull();

    controller.destroy();
  });

  it('waits via MutationObserver when the dislike button renders asynchronously after votes arrive', async () => {
    const controller = new RydController({
      settings: { enabled: true, showRatioBar: true },
      transport: {
        fetchVotes: async (id) => makeVoteData({ id, likes: 4000, dislikes: 250 }),
      },
    });

    await controller.loadVideo('asyncVid123');
    // Not in DOM yet
    expect(document.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();

    // Now YouTube mounts watch metadata asynchronously
    const watchMeta = document.createElement('ytd-watch-metadata');
    const pill = document.createElement('yt-segmented-like-dislike-button-view-model');
    const model = document.createElement('dislike-button-view-model');
    const btn = document.createElement('button');
    model.appendChild(btn);
    pill.appendChild(model);
    watchMeta.appendChild(pill);
    document.body.appendChild(watchMeta);

    await vi.waitFor(() => {
      expect(btn.querySelector(`.${RYD_COUNT_CLASS}`)?.textContent).toBe('250');
    });
    expect(document.getElementById(RYD_RATIO_BAR_ID)).not.toBeNull();

    controller.destroy();
  });

  it('maintains strict zero-footprint when disabled (0 styles, 0 DOM nodes, 0 network calls)', async () => {
    const watchMeta = document.createElement('ytd-watch-metadata');
    const pill = document.createElement('yt-segmented-like-dislike-button-view-model');
    const model = document.createElement('dislike-button-view-model');
    const btn = document.createElement('button');
    model.appendChild(btn);
    pill.appendChild(model);
    watchMeta.appendChild(pill);
    document.body.appendChild(watchMeta);

    const fetchVotes = vi.fn<RydTransport['fetchVotes']>(async () => makeVoteData());
    const controller = new RydController({
      settings: { enabled: false, showRatioBar: false },
      transport: { fetchVotes },
    });

    await controller.loadVideo('dQw4w9WgXcQ');

    expect(fetchVotes).not.toHaveBeenCalled();
    expect(document.getElementById(RYD_STYLE_ID)).toBeNull();
    expect(document.querySelector(`.${RYD_COUNT_CLASS}`)).toBeNull();
    expect(document.getElementById(RYD_RATIO_BAR_ID)).toBeNull();
    expect(btn.hasAttribute(RYD_BUTTON_ATTR)).toBe(false);
    expect(pill.hasAttribute(RYD_PILL_ATTR)).toBe(false);

    controller.destroy();
  });
});

describe('Security Policy Audit (src/features/ryd)', () => {
  it('contains ZERO innerHTML, outerHTML, insertAdjacentHTML, eval, or new Function calls', () => {
    const dir = resolve(process.cwd(), 'src/features/ryd');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(0);

    const forbidden = [
      /\.\s*innerHTML\b/,
      /\.\s*outerHTML\b/,
      /\.\s*insertAdjacentHTML\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
    ];

    for (const file of files) {
      const content = readFileSync(join(dir, file), 'utf8');
      for (const pattern of forbidden) {
        expect(content, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
