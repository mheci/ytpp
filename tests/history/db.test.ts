import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HistoryDatabase,
  STORE_BOOKMARKS,
  STORE_DAILY_STATS,
  STORE_SESSIONS,
  STORE_VIDEOS,
} from '../../src/features/history/db.js';
import type { HistoryProgressPayload } from '../../src/features/history/types.js';

function makePayload(
  overrides: Partial<HistoryProgressPayload> = {},
): HistoryProgressPayload {
  return {
    videoId: 'dQw4w9WgXcQ',
    title: 'TypeScript Deep Dive',
    channelName: 'Tech Academy',
    channelId: 'UCtech123',
    channelUrl: 'https://www.youtube.com/channel/UCtech123',
    thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    durationSec: 600,
    currentPosSec: 60,
    segmentStartSec: 0,
    segmentEndSec: 60,
    activeDeltaSec: 60,
    playbackRate: 1,
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('HistoryDatabase (IndexedDB engine)', () => {
  let db: HistoryDatabase;
  let idb: IDBFactory;

  beforeEach(() => {
    idb = new IDBFactory();
    db = new HistoryDatabase({
      dbName: `ytpp_history_test_${Math.random().toString(36).slice(2)}`,
      indexedDB: idb,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('creates all required object stores and indexes on upgrade', async () => {
    const rawDb = await db.open();

    expect(Array.from(rawDb.objectStoreNames).sort()).toEqual([
      STORE_BOOKMARKS,
      STORE_DAILY_STATS,
      STORE_SESSIONS,
      STORE_VIDEOS,
    ]);

    const tx = rawDb.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_DAILY_STATS, STORE_BOOKMARKS],
      'readonly',
    );
    expect(Array.from(tx.objectStore(STORE_VIDEOS).indexNames).sort()).toEqual([
      'byBookmarked',
      'byChannel',
      'byCompleted',
      'byLastWatched',
    ]);
    expect(Array.from(tx.objectStore(STORE_SESSIONS).indexNames).sort()).toEqual([
      'byStartedAt',
      'byVideoId',
    ]);
    expect(Array.from(tx.objectStore(STORE_BOOKMARKS).indexNames).sort()).toEqual([
      'byCreatedAt',
      'byVideoId',
    ]);
  });

  it('records progress, merges overlapping rewind ranges, and marks completion accurately', async () => {
    const session1 = 1_750_000_000_000;
    const rec1 = await db.recordProgress(
      makePayload({
        durationSec: 100,
        currentPosSec: 40,
        segmentStartSec: 0,
        segmentEndSec: 40,
        activeDeltaSec: 40,
        timestamp: session1 + 40_000,
        sessionStartedAt: session1,
      }),
    );

    expect(rec1.activeWatchTimeSec).toBe(40);
    expect(rec1.contentWatchedSec).toBe(40);
    expect(rec1.watchedRanges).toEqual([[0, 40]]);
    expect(rec1.completionRatio).toBe(0.4);
    expect(rec1.completed).toBe(false);
    expect(rec1.watchCount).toBe(1);

    // Rewind to 20s and watch 20 -> 50 (30s more active time, only 10s new unique content)
    const rec2 = await db.recordProgress(
      makePayload({
        durationSec: 100,
        currentPosSec: 50,
        segmentStartSec: 20,
        segmentEndSec: 50,
        activeDeltaSec: 30,
        timestamp: session1 + 70_000,
        sessionStartedAt: session1,
      }),
    );

    expect(rec2.activeWatchTimeSec).toBe(70);
    expect(rec2.contentWatchedSec).toBe(50);
    expect(rec2.watchedRanges).toEqual([[0, 50]]);
    expect(rec2.completionRatio).toBe(0.5);
    expect(rec2.completed).toBe(false);
    expect(rec2.watchCount).toBe(1);

    // New session finishes watching 50 -> 95 (total unique 95/100 >= 0.90 -> completed!)
    const session2 = session1 + 3_600_000;
    const rec3 = await db.recordProgress(
      makePayload({
        durationSec: 100,
        currentPosSec: 95,
        segmentStartSec: 50,
        segmentEndSec: 95,
        activeDeltaSec: 30,
        playbackRate: 1.5,
        timestamp: session2 + 30_000,
        sessionStartedAt: session2,
      }),
    );

    expect(rec3.activeWatchTimeSec).toBe(100);
    expect(rec3.contentWatchedSec).toBe(95);
    expect(rec3.watchedRanges).toEqual([[0, 95]]);
    expect(rec3.completionRatio).toBe(0.95);
    expect(rec3.completed).toBe(true);
    expect(rec3.watchCount).toBe(2);

    const sessions = await db.getVideoSessions('dQw4w9WgXcQ');
    expect(sessions).toHaveLength(2);
    expect(sessions[0]?.startedAt).toBe(session2);
    expect(sessions[0]?.playbackRate).toBe(1.5);
    expect(sessions[1]?.activeDurationSec).toBe(70);
  });

  it('returns unfinished videos ordered by recency and supports rich queryVideos filtering', async () => {
    const baseTime = new Date(2025, 5, 15, 12, 0, 0).getTime();

    await db.recordProgress(
      makePayload({
        videoId: 'vid00000001',
        title: 'Rust Ownership Explained',
        channelName: 'Systems Lab',
        channelId: 'UCsystems',
        durationSec: 600,
        currentPosSec: 120,
        segmentStartSec: 0,
        segmentEndSec: 120,
        activeDeltaSec: 120,
        timestamp: baseTime,
        sessionStartedAt: baseTime,
      }),
    );

    await db.recordProgress(
      makePayload({
        videoId: 'vid00000002',
        title: 'WebExtensions Security',
        channelName: 'Firefox Devs',
        channelId: 'UCfirefox',
        durationSec: 300,
        currentPosSec: 290,
        segmentStartSec: 0,
        segmentEndSec: 290,
        activeDeltaSec: 290,
        timestamp: baseTime + 10_000,
        sessionStartedAt: baseTime + 10_000,
      }),
    );

    await db.recordProgress(
      makePayload({
        videoId: 'vid00000003',
        title: 'Advanced Rust Async',
        channelName: 'Systems Lab',
        channelId: 'UCsystems',
        durationSec: 900,
        currentPosSec: 300,
        segmentStartSec: 0,
        segmentEndSec: 300,
        activeDeltaSec: 200,
        timestamp: baseTime + 20_000,
        sessionStartedAt: baseTime + 20_000,
      }),
    );

    await db.toggleVideoBookmark('vid00000001', true);

    // Unfinished excludes completed vid00000002 and orders newest first
    const unfinished = await db.getUnfinishedVideos();
    expect(unfinished.map((v) => v.videoId)).toEqual(['vid00000003', 'vid00000001']);

    // Search + channel filter
    const rustQuery = await db.queryVideos({
      search: 'rust',
      channelId: 'UCsystems',
      sortBy: 'activeWatchTimeSec',
      sortDir: 'desc',
    });
    expect(rustQuery.total).toBe(2);
    expect(rustQuery.items.map((v) => v.videoId)).toEqual(['vid00000003', 'vid00000001']);

    // Status filters
    const completedQuery = await db.queryVideos({ status: 'completed' });
    expect(completedQuery.items.map((v) => v.videoId)).toEqual(['vid00000002']);

    const bookmarkedQuery = await db.queryVideos({ status: 'bookmarked' });
    expect(bookmarkedQuery.items.map((v) => v.videoId)).toEqual(['vid00000001']);

    // Date bounds + pagination
    const paged = await db.queryVideos({
      fromDate: '2025-06-15',
      toDate: '2025-06-15',
      sortBy: 'title',
      sortDir: 'asc',
      limit: 2,
      offset: 0,
    });
    expect(paged.total).toBe(3);
    expect(paged.items.map((v) => v.videoId)).toEqual(['vid00000003', 'vid00000001']);
  });

  it('manages bookmarks and syncs video bookmarked/notesCount state', async () => {
    await db.recordProgress(makePayload({ videoId: 'bmk12345678', title: 'B-Trees' }));

    const bm1 = await db.addBookmark({
      videoId: 'bmk12345678',
      videoTitle: 'B-Trees',
      timestampSec: 185,
      note: 'Node splitting diagram',
      createdAt: 1000,
    });
    const bm2 = await db.addBookmark({
      videoId: 'bmk12345678',
      videoTitle: 'B-Trees',
      timestampSec: 42,
      note: 'Intro motivation',
      createdAt: 2000,
    });

    expect(bm1.id).toBeTypeOf('number');
    expect(bm2.id).toBeTypeOf('number');

    const videoAfterAdd = await db.getVideo('bmk12345678');
    expect(videoAfterAdd?.bookmarked).toBe(true);
    expect(videoAfterAdd?.notesCount).toBe(2);

    // Per-video bookmarks sorted by timestamp ascending
    const forVideo = await db.getBookmarks('bmk12345678');
    expect(forVideo.map((b) => b.timestampSec)).toEqual([42, 185]);

    // All bookmarks sorted by createdAt descending
    const allBookmarks = await db.getBookmarks();
    expect(allBookmarks.map((b) => b.createdAt)).toEqual([2000, 1000]);

    // Deleting bookmarks updates counts and clears bookmarked when none remain
    expect(await db.deleteBookmark(bm1.id!)).toBe(true);
    expect((await db.getVideo('bmk12345678'))?.notesCount).toBe(1);
    expect((await db.getVideo('bmk12345678'))?.bookmarked).toBe(true);

    expect(await db.deleteBookmark(bm2.id!)).toBe(true);
    expect((await db.getVideo('bmk12345678'))?.notesCount).toBe(0);
    expect((await db.getVideo('bmk12345678'))?.bookmarked).toBe(false);
    expect(await db.deleteBookmark(999999)).toBe(false);
  });

  it('computes analytics including daily stats, top channels, and sponsor skip savings', async () => {
    const now = new Date(2025, 6, 20, 14, 0, 0).getTime();
    const yesterday = now - 24 * 3600_000;

    await db.recordProgress(
      makePayload({
        videoId: 'ana00000001',
        channelId: 'UCalpha',
        channelName: 'Alpha Channel',
        durationSec: 100,
        currentPosSec: 95,
        segmentStartSec: 0,
        segmentEndSec: 95,
        activeDeltaSec: 120,
        timestamp: yesterday,
        sessionStartedAt: yesterday,
      }),
    );

    await db.recordProgress(
      makePayload({
        videoId: 'ana00000002',
        channelId: 'UCbeta',
        channelName: 'Beta Channel',
        durationSec: 500,
        currentPosSec: 50,
        segmentStartSec: 0,
        segmentEndSec: 50,
        activeDeltaSec: 50,
        timestamp: now,
        sessionStartedAt: now,
      }),
    );

    await db.addBookmark({
      videoId: 'ana00000002',
      videoTitle: 'Test',
      timestampSec: 25,
      note: 'Good point',
      createdAt: now,
    });

    await db.recordSponsorSkipStat(34.5, now);
    await db.recordSponsorSkipStat(15.5, now);

    const analytics = await db.getAnalytics(7, now);
    expect(analytics.daily).toHaveLength(7);
    expect(analytics.totalActiveWatchTimeSec).toBe(170);
    expect(analytics.totalVideosWatched).toBe(2);
    expect(analytics.completedVideosCount).toBe(1);
    expect(analytics.unfinishedVideosCount).toBe(1);
    expect(analytics.totalBookmarks).toBe(1);
    expect(analytics.totalSegmentsSkipped).toBe(2);
    expect(analytics.totalTimeSavedSec).toBe(50);
    expect(analytics.topChannels[0]?.channelName).toBe('Alpha Channel');
    expect(analytics.topChannels[0]?.totalWatchTimeSec).toBe(120);
    expect(analytics.topChannels[1]?.channelName).toBe('Beta Channel');
  });

  it('cascades deleteVideo and supports full + partial clearHistory', async () => {
    const now = Date.now();
    const oldTime = now - 40 * 24 * 3600_000;

    await db.recordProgress(
      makePayload({ videoId: 'oldVideo001', timestamp: oldTime, sessionStartedAt: oldTime }),
    );
    await db.addBookmark({
      videoId: 'oldVideo001',
      videoTitle: 'Old',
      timestampSec: 10,
      note: 'Old note',
      createdAt: oldTime,
    });

    await db.recordProgress(
      makePayload({ videoId: 'newVideo001', timestamp: now, sessionStartedAt: now }),
    );
    await db.addBookmark({
      videoId: 'newVideo001',
      videoTitle: 'New',
      timestampSec: 20,
      note: 'New note',
      createdAt: now,
    });

    // Clear items older than 30 days (relative age in ms)
    const partial = await db.clearHistory(30 * 24 * 3600_000);
    expect(partial.deletedVideos).toBe(1);
    expect(await db.getVideo('oldVideo001')).toBeNull();
    expect(await db.getVideo('newVideo001')).not.toBeNull();

    // Cascade deleteVideo removes sessions and bookmarks too
    expect(await db.deleteVideo('newVideo001')).toBe(true);
    expect(await db.getVideo('newVideo001')).toBeNull();
    expect(await db.getVideoSessions('newVideo001')).toEqual([]);
    expect(await db.getBookmarks('newVideo001')).toEqual([]);

    // Full clear
    await db.recordProgress(makePayload({ videoId: 'tmpVideo001' }));
    const full = await db.clearHistory();
    expect(full.deletedVideos).toBe(1);
    expect((await db.queryVideos()).total).toBe(0);
  });

  it('exports CSV with proper RFC 4180 escaping and round-trips JSON export/import', async () => {
    await db.recordProgress(
      makePayload({
        videoId: 'csv00000001',
        title: 'Hello, "World"\nPart 1',
        channelName: 'Quote, Inc.',
        durationSec: 200,
        currentPosSec: 100,
        segmentStartSec: 0,
        segmentEndSec: 100,
        activeDeltaSec: 100,
      }),
    );
    await db.addBookmark({
      videoId: 'csv00000001',
      videoTitle: 'Hello, "World"',
      timestampSec: 55,
      note: 'Key insight',
    });

    const csv = await db.exportHistoryCsv();
    expect(csv).toContain('videoId,title,channelName');
    expect(csv).toContain('"Hello, ""World""\nPart 1"');
    expect(csv).toContain('"Quote, Inc."');

    const jsonStr = await db.exportHistoryJson();

    // Import into a brand new DB
    const db2 = new HistoryDatabase({
      dbName: `ytpp_history_import_${Math.random().toString(36).slice(2)}`,
      indexedDB: idb,
    });
    const res = await db2.importHistoryJson(jsonStr);
    expect(res.importedVideos).toBe(1);
    expect(res.importedBookmarks).toBe(1);
    expect(res.importedSessions).toBe(1);

    const imported = await db2.getVideo('csv00000001');
    expect(imported?.title).toBe('Hello, "World"\nPart 1');
    expect(imported?.watchedRanges).toEqual([[0, 100]]);
    await db2.close();
  });

  it('rejects malformed or corrupted JSON imports without mutating existing data', async () => {
    await db.recordProgress(makePayload({ videoId: 'safe0000001', title: 'Safe Video' }));

    const badPayloads: unknown[] = [
      '',
      '{not valid json',
      '[]',
      JSON.stringify({ schemaVersion: 99, videos: [] }),
      JSON.stringify({ schemaVersion: 1, videos: 'not-an-array' }),
      JSON.stringify({
        schemaVersion: 1,
        videos: [{ videoId: '', durationSec: 100, lastPositionSec: 10, activeWatchTimeSec: 10, firstWatchedAt: 1, lastWatchedAt: 2 }],
      }),
      JSON.stringify({
        schemaVersion: 1,
        videos: [
          {
            videoId: 'bad00000001',
            durationSec: -50,
            lastPositionSec: 10,
            activeWatchTimeSec: 10,
            firstWatchedAt: 1,
            lastWatchedAt: 2,
          },
        ],
      }),
      JSON.stringify({
        schemaVersion: 1,
        videos: [
          {
            videoId: 'bad00000002',
            durationSec: 100,
            lastPositionSec: 10,
            activeWatchTimeSec: 10,
            watchedRanges: [[50, 20]],
            firstWatchedAt: 1,
            lastWatchedAt: 2,
          },
        ],
      }),
      JSON.stringify({
        schemaVersion: 1,
        videos: [],
        dailyStats: [{ date: 'not-a-date', videosWatched: [] }],
      }),
      JSON.stringify({
        schemaVersion: 1,
        videos: [
          {
            videoId: 'bad00000003',
            durationSec: 100,
            lastPositionSec: 10,
            activeWatchTimeSec: 10,
            completed: 'yes',
            firstWatchedAt: 1,
            lastWatchedAt: 2,
          },
        ],
      }),
    ];

    for (const bad of badPayloads) {
      await expect(db.importHistoryJson(bad)).rejects.toThrow();
    }

    // Original record remains completely intact
    const query = await db.queryVideos();
    expect(query.total).toBe(1);
    expect(query.items[0]?.videoId).toBe('safe0000001');
  });
});
