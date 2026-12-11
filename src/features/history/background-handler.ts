/**
 * Background message handler for History & Bookmarks operations.
 * Aligned strictly with `src/shared/messages.ts` so `src/background/index.ts`
 * can delegate all `HISTORY_*` actions directly.
 */

import {
  errorResponse,
  okResponse,
  type YTPPMessage,
  type YTPPResponse,
} from '../../shared/messages.js';
import { getHistoryDb, type HistoryDatabase } from './db.js';

export type HistoryMessage = Extract<
  YTPPMessage,
  { type: `HISTORY_${string}` }
>;

export const HISTORY_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'HISTORY_RECORD_PROGRESS',
  'HISTORY_GET_VIDEO',
  'HISTORY_GET_UNFINISHED',
  'HISTORY_QUERY',
  'HISTORY_GET_SESSIONS',
  'HISTORY_GET_ANALYTICS',
  'HISTORY_ADD_BOOKMARK',
  'HISTORY_GET_BOOKMARKS',
  'HISTORY_DELETE_BOOKMARK',
  'HISTORY_TOGGLE_VIDEO_BOOKMARK',
  'HISTORY_DELETE_VIDEO',
  'HISTORY_CLEAR',
  'HISTORY_EXPORT_JSON',
  'HISTORY_EXPORT_CSV',
  'HISTORY_IMPORT_JSON',
  'HISTORY_RECORD_SPONSOR_SKIP',
]);

export function isHistoryMessage(msg: unknown): msg is HistoryMessage {
  if (typeof msg !== 'object' || msg === null) {
    return false;
  }
  const type = (msg as { type?: unknown }).type;
  return typeof type === 'string' && HISTORY_MESSAGE_TYPES.has(type);
}

export interface HistoryHandlerOptions {
  db?: HistoryDatabase;
  completionThreshold?: number;
}

/**
 * Handles any `HISTORY_*` background message and returns a typed `YTPPResponse`.
 * Returns `null` if the message does not belong to the history domain.
 */
export async function handleHistoryMessage(
  msg: unknown,
  options: HistoryHandlerOptions | HistoryDatabase = {},
): Promise<YTPPResponse<unknown> | null> {
  if (!isHistoryMessage(msg)) {
    return null;
  }

  const db =
    options instanceof Object && 'recordProgress' in options
      ? options
      : (options.db ?? getHistoryDb());
  const completionThreshold =
    options instanceof Object && 'completionThreshold' in options
      ? options.completionThreshold
      : undefined;

  try {
    switch (msg.type) {
      case 'HISTORY_RECORD_PROGRESS': {
        const record = await db.recordProgress(msg.payload, completionThreshold);
        return okResponse(record);
      }
      case 'HISTORY_GET_VIDEO': {
        const record = await db.getVideo(msg.videoId);
        return okResponse(record);
      }
      case 'HISTORY_GET_UNFINISHED': {
        const items = await db.getUnfinishedVideos(msg.limit);
        return okResponse(items);
      }
      case 'HISTORY_QUERY': {
        const result = await db.queryVideos(msg.filter);
        return okResponse(result);
      }
      case 'HISTORY_GET_SESSIONS': {
        const sessions = await db.getVideoSessions(msg.videoId);
        return okResponse(sessions);
      }
      case 'HISTORY_GET_ANALYTICS': {
        const analytics = await db.getAnalytics(msg.days);
        return okResponse(analytics);
      }
      case 'HISTORY_ADD_BOOKMARK': {
        const bookmark = await db.addBookmark({
          videoId: msg.videoId,
          videoTitle: msg.videoTitle,
          timestampSec: msg.timestampSec,
          note: msg.note,
        });
        return okResponse(bookmark);
      }
      case 'HISTORY_GET_BOOKMARKS': {
        const bookmarks = await db.getBookmarks(msg.videoId);
        return okResponse(bookmarks);
      }
      case 'HISTORY_DELETE_BOOKMARK': {
        const deleted = await db.deleteBookmark(msg.id);
        return okResponse({ deleted });
      }
      case 'HISTORY_TOGGLE_VIDEO_BOOKMARK': {
        const updated = await db.toggleVideoBookmark(msg.videoId, msg.bookmarked);
        return okResponse(updated);
      }
      case 'HISTORY_DELETE_VIDEO': {
        const deleted = await db.deleteVideo(msg.videoId);
        return okResponse({ deleted });
      }
      case 'HISTORY_CLEAR': {
        await db.clearHistory(msg.olderThanMs);
        return okResponse({ cleared: true });
      }
      case 'HISTORY_EXPORT_JSON': {
        const bundle = await db.exportHistoryBundle();
        return okResponse(bundle);
      }
      case 'HISTORY_EXPORT_CSV': {
        const csv = await db.exportHistoryCsv();
        return okResponse(csv);
      }
      case 'HISTORY_IMPORT_JSON': {
        const result = await db.importHistoryJson(msg.data);
        return okResponse({
          importedVideos: result.importedVideos,
          importedBookmarks: result.importedBookmarks,
        });
      }
      case 'HISTORY_RECORD_SPONSOR_SKIP': {
        await db.recordSponsorSkipStat(msg.savedSec);
        return okResponse({ ok: true as const });
      }
    }
  } catch (err) {
    return errorResponse(err);
  }
}
