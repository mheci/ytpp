import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  handleHistoryMessage,
  isHistoryMessage,
} from '../../src/features/history/background-handler.js';
import { HistoryDatabase } from '../../src/features/history/db.js';

describe('handleHistoryMessage', () => {
  let db: HistoryDatabase;

  beforeEach(() => {
    db = new HistoryDatabase({
      dbName: `ytpp_handler_test_${Math.random().toString(36).slice(2)}`,
      indexedDB: new IDBFactory(),
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('returns null for non-history messages', async () => {
    expect(isHistoryMessage({ type: 'SETTINGS_GET' })).toBe(false);
    expect(await handleHistoryMessage({ type: 'SETTINGS_GET' }, db)).toBeNull();
    expect(await handleHistoryMessage(null, db)).toBeNull();
  });

  it('handles full lifecycle of HISTORY_* messages cleanly', async () => {
    const recRes = await handleHistoryMessage(
      {
        type: 'HISTORY_RECORD_PROGRESS',
        payload: {
          videoId: 'msg12345678',
          title: 'Handler Test Video',
          channelName: 'Dev Channel',
          channelId: 'UCdev',
          channelUrl: 'https://www.youtube.com/channel/UCdev',
          thumbnailUrl: 'https://i.ytimg.com/vi/msg12345678/mqdefault.jpg',
          durationSec: 500,
          currentPosSec: 120,
          segmentStartSec: 0,
          segmentEndSec: 120,
          activeDeltaSec: 120,
          playbackRate: 1,
          timestamp: Date.now(),
        },
      },
      db,
    );
    expect(recRes?.ok).toBe(true);

    const getRes = await handleHistoryMessage(
      { type: 'HISTORY_GET_VIDEO', videoId: 'msg12345678' },
      db,
    );
    expect(getRes?.ok).toBe(true);
    if (getRes?.ok) {
      expect((getRes.data as { videoId: string }).videoId).toBe('msg12345678');
    }

    const bmkRes = await handleHistoryMessage(
      {
        type: 'HISTORY_ADD_BOOKMARK',
        videoId: 'msg12345678',
        videoTitle: 'Handler Test Video',
        timestampSec: 65,
        note: 'Important section',
      },
      db,
    );
    expect(bmkRes?.ok).toBe(true);

    const skipRes = await handleHistoryMessage(
      { type: 'HISTORY_RECORD_SPONSOR_SKIP', savedSec: 25 },
      db,
    );
    expect(skipRes).toEqual({ ok: true, data: { ok: true } });

    const analyticsRes = await handleHistoryMessage(
      { type: 'HISTORY_GET_ANALYTICS', days: 7 },
      db,
    );
    expect(analyticsRes?.ok).toBe(true);
    if (analyticsRes?.ok) {
      const data = analyticsRes.data as { totalSegmentsSkipped: number; totalBookmarks: number };
      expect(data.totalSegmentsSkipped).toBe(1);
      expect(data.totalBookmarks).toBe(1);
    }

    const exportRes = await handleHistoryMessage({ type: 'HISTORY_EXPORT_JSON' }, db);
    expect(exportRes?.ok).toBe(true);

    const csvRes = await handleHistoryMessage({ type: 'HISTORY_EXPORT_CSV' }, db);
    expect(csvRes?.ok).toBe(true);
    if (csvRes?.ok) {
      expect(String(csvRes.data)).toContain('msg12345678');
    }

    // Invalid import returns ok: false
    const badImport = await handleHistoryMessage(
      { type: 'HISTORY_IMPORT_JSON', data: { schemaVersion: 999 } },
      db,
    );
    expect(badImport?.ok).toBe(false);

    const clearRes = await handleHistoryMessage({ type: 'HISTORY_CLEAR' }, db);
    expect(clearRes).toEqual({ ok: true, data: { cleared: true } });
  });
});
