import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBackgroundRouter } from '../../src/background/index.js';
import { HistoryDatabase } from '../../src/features/history/db.js';
import { RydApiClient } from '../../src/features/ryd/api.js';
import { RydBackgroundHandler } from '../../src/features/ryd/background-handler.js';
import { SponsorBlockBackgroundHandler } from '../../src/features/sponsorblock/background-handler.js';
import { getActiveYouTubeTab } from '../../src/shared/browser.js';
import { loadCompiledCss, loadSettings } from '../../src/shared/storage.js';
import type { YTPPSettings } from '../../src/shared/types.js';

function installMockStorage() {
  const store = new Map<string, unknown>();
  const mockBrowser = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => (store.has(key) ? { [key]: store.get(key) } : {})),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) {
            store.set(k, structuredClone(v));
          }
        }),
      },
      onChanged: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
    },
  };
  (globalThis as unknown as Record<string, unknown>).browser = mockBrowser;
  return { store, mockBrowser };
}

describe('integration/background-wiring', () => {
  const originalBrowser = (globalThis as unknown as Record<string, unknown>).browser;
  let db: HistoryDatabase;
  let dbName: string;

  beforeEach(() => {
    installMockStorage();
    dbName = `ytpp_wiring_test_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    db = new HistoryDatabase({ dbName });
  });

  afterEach(async () => {
    db.close();
    if (originalBrowser === undefined) {
      delete (globalThis as unknown as Record<string, unknown>).browser;
    } else {
      (globalThis as unknown as Record<string, unknown>).browser = originalBrowser;
    }
  });

  it('bootstraps settings with anonymous SponsorBlock userId and routes SETTINGS_* + compiled CSS', async () => {
    const router = createBackgroundRouter({ historyDb: db });

    const getRes = await router.handleMessage({ type: 'SETTINGS_GET' });
    expect(getRes.ok).toBe(true);
    if (!getRes.ok) return;
    const settings = getRes.data as YTPPSettings;
    expect(settings.sponsorBlock.userId.length).toBeGreaterThanOrEqual(30);
    // v2.0.0: zero CSS compiled when all features default OFF
    expect(await loadCompiledCss()).toBe('');

    const applyRes = await router.handleMessage({
      type: 'ELEMENTS_APPLY_PRESET',
      presetId: 'no-shorts',
      enabledRuleIds: ['shorts_shelves_global', 'sidebar_shorts_link'],
      homeGridColumns: 4,
    });
    expect(applyRes.ok).toBe(true);

    const compiledCss = await loadCompiledCss();
    expect(compiledCss).toContain('display: none !important');
    expect(compiledCss).toContain('--ytd-rich-grid-items-per-row: 4');

    // Master switch OFF clears cached compiled CSS immediately
    await router.handleMessage({
      type: 'SETTINGS_UPDATE',
      patch: { enabled: false },
    });
    expect(await loadCompiledCss()).toBe('');

    const resetRes = await router.handleMessage({ type: 'SETTINGS_RESET' });
    expect(resetRes.ok).toBe(true);
    const afterReset = await loadSettings();
    expect(afterReset.enabled).toBe(true);
    expect(afterReset.elements.enabled).toBe(false);
    expect(afterReset.elements.activePresetId).toBe('default');
    expect(afterReset.sponsorBlock.userId.length).toBeGreaterThanOrEqual(30);
    expect(await loadCompiledCss()).toBe('');
  });

  it('validates and persists custom element rules and blocks CSS injection', async () => {
    const router = createBackgroundRouter({ historyDb: db });

    const bad = await router.handleMessage({
      type: 'ELEMENTS_ADD_CUSTOM_RULE',
      rule: {
        label: 'Malicious',
        selector: 'body { background: url(https://evil.example/leak) }',
        enabled: true,
        cssMode: 'hide',
      },
    });
    expect(bad.ok).toBe(false);

    const good = await router.handleMessage({
      type: 'ELEMENTS_ADD_CUSTOM_RULE',
      rule: {
        label: 'Hide Merch Shelf',
        selector: 'ytd-merch-shelf-renderer',
        enabled: true,
        cssMode: 'hide',
      },
    });
    expect(good.ok).toBe(true);

    const compiledCss = await loadCompiledCss();
    expect(compiledCss).toContain('ytd-merch-shelf-renderer');
  });

  it('routes HISTORY_* and mirrors SB_RECORD_SKIP into History dailyStats atomically', async () => {
    const sbHandler = new SponsorBlockBackgroundHandler();
    const router = createBackgroundRouter({ historyDb: db, sponsorBlock: sbHandler });

    const progressRes = await router.handleMessage({
      type: 'HISTORY_RECORD_PROGRESS',
      payload: {
        videoId: 'dQw4w9WgXcQ',
        title: 'Test Video',
        channelName: 'Test Channel',
        channelId: '@test',
        channelUrl: 'https://www.youtube.com/@test',
        thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
        durationSec: 300,
        currentPosSec: 90,
        segmentStartSec: 60,
        segmentEndSec: 90,
        activeDeltaSec: 30,
        playbackRate: 1,
        timestamp: Date.now(),
      },
    });
    expect(progressRes.ok).toBe(true);

    const skipRes = await router.handleMessage({
      type: 'SB_RECORD_SKIP',
      category: 'sponsor',
      savedSec: 42,
    });
    expect(skipRes.ok).toBe(true);

    const sbStats = await router.handleMessage({ type: 'SB_GET_STATS' });
    expect(sbStats.ok).toBe(true);
    if (sbStats.ok) {
      expect((sbStats.data as { segmentsSkipped: number }).segmentsSkipped).toBe(1);
      expect((sbStats.data as { timeSavedSec: number }).timeSavedSec).toBe(42);
    }

    const analyticsRes = await router.handleMessage({ type: 'HISTORY_GET_ANALYTICS', days: 7 });
    expect(analyticsRes.ok).toBe(true);
    if (analyticsRes.ok) {
      const analytics = analyticsRes.data as {
        totalSegmentsSkipped: number;
        totalTimeSavedSec: number;
        totalVideosWatched: number;
      };
      expect(analytics.totalVideosWatched).toBe(1);
      expect(analytics.totalSegmentsSkipped).toBe(1);
      expect(analytics.totalTimeSavedSec).toBe(42);
    }
  });

  it('pauses other YouTube tabs on TAB_VIDEO_PLAYING only when singleActiveVideoTab is enabled', async () => {
    const pauseOtherTabs = vi.fn(async () => undefined);
    const openOptions = vi.fn(async () => undefined);
    const router = createBackgroundRouter({
      historyDb: db,
      pauseOtherTabs,
      openOptions,
    });

    // Disabled by default
    await router.handleMessage({ type: 'TAB_VIDEO_PLAYING', videoId: 'dQw4w9WgXcQ' }, { tab: { id: 7 } });
    expect(pauseOtherTabs).not.toHaveBeenCalled();

    // Enable singleActiveVideoTab
    await router.handleMessage({
      type: 'SETTINGS_UPDATE',
      patch: { enhancer: { singleActiveVideoTab: true } },
    });

    await router.handleMessage({ type: 'TAB_VIDEO_PLAYING', videoId: 'dQw4w9WgXcQ' }, { tab: { id: 7 } });
    expect(pauseOtherTabs).toHaveBeenCalledTimes(1);
    expect(pauseOtherTabs).toHaveBeenCalledWith(7);

    await router.handleMessage({ type: 'UI_OPEN_OPTIONS', tab: 'history' });
    expect(openOptions).toHaveBeenCalledWith('history');
  });

  it('getActiveYouTubeTab returns YouTube tabs and rejects non-YouTube tabs', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ id: 10, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }])
      .mockResolvedValueOnce([{ id: 11, url: 'https://example.com/' }])
      .mockResolvedValueOnce([{ id: 12, url: 'https://evil-youtube.com/watch?v=dQw4w9WgXcQ' }]);

    (globalThis as unknown as Record<string, unknown>).browser = {
      tabs: { query },
    };

    const ytTab = await getActiveYouTubeTab();
    expect(ytTab?.id).toBe(10);

    const nonYtTab = await getActiveYouTubeTab();
    expect(nonYtTab).toBeNull();

    const spoofedTab = await getActiveYouTubeTab();
    expect(spoofedTab).toBeNull();
  });

  it('forwards UI_SET_QUALITY, UI_SET_CODEC, and UI_GET_MEDIA_INFO to the active YouTube tab', async () => {
    const forwardToActiveTab = vi.fn(async () => ({ ok: true as const, data: { ok: true } }));
    const router = createBackgroundRouter({
      historyDb: db,
      forwardToActiveTab,
    });

    await router.handleMessage({ type: 'UI_SET_QUALITY', targetQuality: 'hd2160', enabled: true });
    await router.handleMessage({ type: 'UI_SET_CODEC', preset: 'vp9', enabled: true });
    await router.handleMessage({
      type: 'UI_SET_PLAYBACK_GUARDS',
      guards: { disableStableVolume: false, blockAutoDubbed: true },
    });
    await router.handleMessage({ type: 'UI_GET_MEDIA_INFO' });

    expect(forwardToActiveTab).toHaveBeenCalledTimes(4);
    expect(forwardToActiveTab).toHaveBeenNthCalledWith(1, {
      type: 'UI_SET_QUALITY',
      targetQuality: 'hd2160',
      enabled: true,
    });
    expect(forwardToActiveTab).toHaveBeenNthCalledWith(2, {
      type: 'UI_SET_CODEC',
      preset: 'vp9',
      enabled: true,
    });
    expect(forwardToActiveTab).toHaveBeenNthCalledWith(3, {
      type: 'UI_SET_PLAYBACK_GUARDS',
      guards: { disableStableVolume: false, blockAutoDubbed: true },
    });
    expect(forwardToActiveTab).toHaveBeenNthCalledWith(4, { type: 'UI_GET_MEDIA_INFO' });
  });

  it('routes RYD_FETCH_VOTES and persists/deduplicates FEED_BLOCK_CHANNEL', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: 'dQw4w9WgXcQ',
        likes: 15000,
        dislikes: 320,
        rating: 4.9,
        viewCount: 1000000,
        deleted: false,
      }),
    }));
    const rydHandler = new RydBackgroundHandler({
      apiClient: new RydApiClient({ fetchImpl: mockFetch as unknown as typeof fetch }),
    });
    const router = createBackgroundRouter({ historyDb: db, ryd: rydHandler });

    const rydRes = await router.handleMessage({
      type: 'RYD_FETCH_VOTES',
      videoId: 'dQw4w9WgXcQ',
    });
    expect(rydRes.ok).toBe(true);
    if (rydRes.ok) {
      const voteData = rydRes.data as { likes: number; dislikes: number };
      expect(voteData.likes).toBe(15000);
      expect(voteData.dislikes).toBe(320);
    }

    const block1 = await router.handleMessage({
      type: 'FEED_BLOCK_CHANNEL',
      channel: { identifier: '@SpamChannel', label: 'Spam Channel', addedAt: 1000, snoozeUntil: null },
    });
    expect(block1.ok).toBe(true);

    // Case-insensitive deduplication updates existing entry instead of duplicating
    const block2 = await router.handleMessage({
      type: 'FEED_BLOCK_CHANNEL',
      channel: { identifier: '@spamchannel', label: 'Spam Channel', addedAt: 2000, snoozeUntil: 9999999999999 },
    });
    expect(block2.ok).toBe(true);
    const saved = await loadSettings();
    expect(saved.feedFilters.blockedChannels).toHaveLength(1);
    expect(saved.feedFilters.blockedChannels[0]?.snoozeUntil).toBe(9999999999999);
  });

  it('persists UI_SET_AUDIO across 0%–300% and broadcasts to all open YouTube tabs', async () => {
    const broadcasts: unknown[] = [];
    const router = createBackgroundRouter({
      historyDb: db,
      broadcastToYouTubeTabs: async (msg) => {
        broadcasts.push(msg);
      },
    });

    const res = await router.handleMessage({
      type: 'UI_SET_AUDIO',
      boostPercent: 40,
      nightMode: true,
    });
    expect(res.ok).toBe(true);

    const saved = await loadSettings();
    expect(saved.enhancer.audio.boostPercent).toBe(40);
    expect(saved.enhancer.audio.nightMode).toBe(true);

    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toEqual({
      type: 'UI_SET_AUDIO',
      boostPercent: 40,
      nightMode: true,
      monoDownmix: false,
      fromBroadcast: true,
    });
  });
});
