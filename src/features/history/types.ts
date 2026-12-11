/**
 * History domain types aligned with src/shared/types.ts and src/shared/defaults.ts.
 */

export type {
  ChannelAnalytics,
  DailyWatchStat,
  HistoryAnalytics,
  HistoryExportBundle,
  HistoryProgressPayload,
  HistoryQueryFilter,
  HistoryQueryResult,
  HistorySettings,
  HistorySortBy,
  HistoryStatusFilter,
  VideoBookmark,
  VideoHistoryRecord,
  WatchedRange,
  WatchSessionRecord,
} from '../../shared/types.js';

export { DEFAULT_HISTORY_SETTINGS } from '../../shared/defaults.js';

export interface AddBookmarkInput {
  videoId: string;
  videoTitle: string;
  timestampSec: number;
  note: string;
  createdAt?: number;
}

export interface ImportHistoryResult {
  importedVideos: number;
  importedSessions: number;
  importedDailyStats: number;
  importedBookmarks: number;
}

export interface ClearHistoryResult {
  deletedVideos: number;
  deletedSessions: number;
  deletedBookmarks: number;
}
