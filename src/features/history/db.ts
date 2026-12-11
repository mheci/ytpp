/**
 * IndexedDB Engine for YTPP Watch History (`ytpp_history_db`).
 *
 * Runs in the extension background origin so YouTube site-data clears never
 * wipe user watch history. Supports atomic multi-store transactions, accurate
 * interval-merged progress tracking, analytics, bookmarks, JSON/CSV export,
 * and strictly validated JSON import.
 */

import {
  computeCompletionRatio,
  computeUniqueSeconds,
  mergeIntervals,
  toLocalDateKey,
} from './intervals.js';
import type {
  AddBookmarkInput,
  ChannelAnalytics,
  ClearHistoryResult,
  DailyWatchStat,
  HistoryAnalytics,
  HistoryExportBundle,
  HistoryProgressPayload,
  HistoryQueryFilter,
  HistoryQueryResult,
  ImportHistoryResult,
  VideoBookmark,
  VideoHistoryRecord,
  WatchedRange,
  WatchSessionRecord,
} from './types.js';

export const HISTORY_DB_NAME = 'ytpp_history_db';
export const HISTORY_DB_VERSION = 1;

export const STORE_VIDEOS = 'videos';
export const STORE_SESSIONS = 'sessions';
export const STORE_DAILY_STATS = 'dailyStats';
export const STORE_BOOKMARKS = 'bookmarks';

const DEFAULT_COMPLETION_THRESHOLD = 0.9;
const MAX_IMPORT_BYTES = 50 * 1024 * 1024; // 50 MB safety cap
const EPOCH_MS_THRESHOLD = 1_000_000_000_000; // Sept 2001 in ms
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function roundSec(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clampNonNegative(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return roundSec(value);
}

function sanitizeString(value: unknown, maxLen = 2000): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLen);
}

function parseDateBound(raw: string | undefined, endOfDay: boolean): number | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (DATE_KEY_REGEX.test(trimmed)) {
    const parts = trimmed.split('-').map((p) => Number.parseInt(p, 10));
    const y = parts[0];
    const m = parts[1];
    const d = parts[2];
    if (y !== undefined && m !== undefined && d !== undefined) {
      const date = endOfDay
        ? new Date(y, m - 1, d, 23, 59, 59, 999)
        : new Date(y, m - 1, d, 0, 0, 0, 0);
      const ms = date.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function validateFiniteNumber(
  value: unknown,
  field: string,
  min = 0,
  max = Number.POSITIVE_INFINITY,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid import field "${field}": expected finite number`);
  }
  if (value < min || value > max) {
    throw new Error(
      `Invalid import field "${field}": value ${value} out of range [${min}, ${max}]`,
    );
  }
  return value;
}

function validateRequiredString(
  value: unknown,
  field: string,
  maxLen = 2000,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid import field "${field}": expected non-empty string`);
  }
  return value.trim().slice(0, maxLen);
}

function validateOptionalString(
  value: unknown,
  field: string,
  maxLen = 2000,
): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new Error(`Invalid import field "${field}": expected string`);
  }
  return value.trim().slice(0, maxLen);
}

function validateWatchRanges(value: unknown, durationSec: number): WatchedRange[] {
  if (!Array.isArray(value)) {
    throw new Error('Invalid import field "watchedRanges": expected array');
  }
  const parsed: WatchedRange[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new Error(`Invalid watchedRanges[${i}]: expected [start, end] tuple`);
    }
    const start = validateFiniteNumber(entry[0], `watchedRanges[${i}][0]`, 0);
    const end = validateFiniteNumber(entry[1], `watchedRanges[${i}][1]`, 0);
    if (end < start) {
      throw new Error(`Invalid watchedRanges[${i}]: end (${end}) < start (${start})`);
    }
    if (end > start) {
      parsed.push([start, end]);
    }
  }
  return mergeIntervals(parsed, undefined, durationSec > 0 ? durationSec : undefined);
}

function validateImportVideo(raw: unknown, index: number): VideoHistoryRecord {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid videos[${index}]: expected object`);
  }

  const videoId = validateRequiredString(raw['videoId'], `videos[${index}].videoId`, 128);
  const title = validateOptionalString(raw['title'], `videos[${index}].title`, 500);
  const channelName = validateOptionalString(
    raw['channelName'],
    `videos[${index}].channelName`,
    300,
  );
  const channelId = validateOptionalString(raw['channelId'], `videos[${index}].channelId`, 128);
  const channelUrl = validateOptionalString(
    raw['channelUrl'],
    `videos[${index}].channelUrl`,
    500,
  );
  const thumbnailUrl = validateOptionalString(
    raw['thumbnailUrl'],
    `videos[${index}].thumbnailUrl`,
    500,
  );

  const durationSec = roundSec(
    validateFiniteNumber(raw['durationSec'], `videos[${index}].durationSec`, 0),
  );
  const lastPositionSec = roundSec(
    validateFiniteNumber(raw['lastPositionSec'], `videos[${index}].lastPositionSec`, 0),
  );
  const maxPositionSec = roundSec(
    validateFiniteNumber(
      raw['maxPositionSec'] ?? lastPositionSec,
      `videos[${index}].maxPositionSec`,
      0,
    ),
  );
  const activeWatchTimeSec = roundSec(
    validateFiniteNumber(
      raw['activeWatchTimeSec'],
      `videos[${index}].activeWatchTimeSec`,
      0,
    ),
  );

  const watchedRanges = validateWatchRanges(raw['watchedRanges'] ?? [], durationSec);
  const contentWatchedSec =
    watchedRanges.length > 0
      ? computeUniqueSeconds(watchedRanges, durationSec > 0 ? durationSec : undefined)
      : roundSec(
          validateFiniteNumber(
            raw['contentWatchedSec'] ?? 0,
            `videos[${index}].contentWatchedSec`,
            0,
          ),
        );

  const completionRatio =
    durationSec > 0
      ? computeCompletionRatio(contentWatchedSec, durationSec)
      : validateFiniteNumber(raw['completionRatio'] ?? 0, `videos[${index}].completionRatio`, 0, 1);

  if (raw['completed'] !== undefined && typeof raw['completed'] !== 'boolean') {
    throw new Error(`Invalid videos[${index}].completed: expected boolean`);
  }
  const completed =
    typeof raw['completed'] === 'boolean'
      ? raw['completed']
      : completionRatio >= DEFAULT_COMPLETION_THRESHOLD;

  const watchCount = Math.max(
    1,
    Math.floor(validateFiniteNumber(raw['watchCount'] ?? 1, `videos[${index}].watchCount`, 0)),
  );
  const firstWatchedAt = validateFiniteNumber(
    raw['firstWatchedAt'],
    `videos[${index}].firstWatchedAt`,
    0,
  );
  const lastWatchedAt = validateFiniteNumber(
    raw['lastWatchedAt'],
    `videos[${index}].lastWatchedAt`,
    0,
  );

  if (raw['bookmarked'] !== undefined && typeof raw['bookmarked'] !== 'boolean') {
    throw new Error(`Invalid videos[${index}].bookmarked: expected boolean`);
  }
  const bookmarked = Boolean(raw['bookmarked']);
  const notesCount = Math.floor(
    validateFiniteNumber(raw['notesCount'] ?? 0, `videos[${index}].notesCount`, 0),
  );

  return {
    videoId,
    title,
    channelName,
    channelId,
    channelUrl,
    thumbnailUrl,
    durationSec,
    lastPositionSec,
    maxPositionSec: Math.max(maxPositionSec, lastPositionSec),
    activeWatchTimeSec,
    contentWatchedSec,
    watchedRanges,
    completionRatio,
    completed,
    watchCount,
    firstWatchedAt,
    lastWatchedAt,
    bookmarked,
    notesCount,
  };
}

function validateImportSession(raw: unknown, index: number): WatchSessionRecord {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid sessions[${index}]: expected object`);
  }
  const videoId = validateRequiredString(raw['videoId'], `sessions[${index}].videoId`, 128);
  const startedAt = validateFiniteNumber(raw['startedAt'], `sessions[${index}].startedAt`, 0);
  const endedAt = validateFiniteNumber(raw['endedAt'], `sessions[${index}].endedAt`, 0);
  const startPosSec = roundSec(
    validateFiniteNumber(raw['startPosSec'], `sessions[${index}].startPosSec`, 0),
  );
  const endPosSec = roundSec(
    validateFiniteNumber(raw['endPosSec'], `sessions[${index}].endPosSec`, 0),
  );
  const activeDurationSec = roundSec(
    validateFiniteNumber(
      raw['activeDurationSec'],
      `sessions[${index}].activeDurationSec`,
      0,
    ),
  );
  const playbackRate = validateFiniteNumber(
    raw['playbackRate'] ?? 1,
    `sessions[${index}].playbackRate`,
    0.05,
    16,
  );

  return {
    videoId,
    startedAt,
    endedAt: Math.max(endedAt, startedAt),
    startPosSec,
    endPosSec,
    activeDurationSec,
    playbackRate,
  };
}

function validateImportDailyStat(raw: unknown, index: number): DailyWatchStat {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid dailyStats[${index}]: expected object`);
  }
  const date = validateRequiredString(raw['date'], `dailyStats[${index}].date`, 10);
  if (!DATE_KEY_REGEX.test(date)) {
    throw new Error(`Invalid dailyStats[${index}].date: expected YYYY-MM-DD`);
  }
  const activeWatchTimeSec = roundSec(
    validateFiniteNumber(
      raw['activeWatchTimeSec'] ?? 0,
      `dailyStats[${index}].activeWatchTimeSec`,
      0,
    ),
  );
  const rawVideos = raw['videosWatched'];
  if (!Array.isArray(rawVideos)) {
    throw new Error(`Invalid dailyStats[${index}].videosWatched: expected array`);
  }
  const videosSet = new Set<string>();
  for (let i = 0; i < rawVideos.length; i++) {
    const vid = validateRequiredString(
      rawVideos[i],
      `dailyStats[${index}].videosWatched[${i}]`,
      128,
    );
    videosSet.add(vid);
  }
  const sessionsCount = Math.floor(
    validateFiniteNumber(
      raw['sessionsCount'] ?? 0,
      `dailyStats[${index}].sessionsCount`,
      0,
    ),
  );
  const segmentsSkipped = Math.floor(
    validateFiniteNumber(
      raw['segmentsSkipped'] ?? 0,
      `dailyStats[${index}].segmentsSkipped`,
      0,
    ),
  );
  const timeSavedSec = roundSec(
    validateFiniteNumber(
      raw['timeSavedSec'] ?? 0,
      `dailyStats[${index}].timeSavedSec`,
      0,
    ),
  );

  return {
    date,
    activeWatchTimeSec,
    videosWatched: Array.from(videosSet),
    sessionsCount,
    segmentsSkipped,
    timeSavedSec,
  };
}

function validateImportBookmark(raw: unknown, index: number): VideoBookmark {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid bookmarks[${index}]: expected object`);
  }
  const videoId = validateRequiredString(raw['videoId'], `bookmarks[${index}].videoId`, 128);
  const videoTitle = validateOptionalString(
    raw['videoTitle'],
    `bookmarks[${index}].videoTitle`,
    500,
  );
  const timestampSec = roundSec(
    validateFiniteNumber(raw['timestampSec'], `bookmarks[${index}].timestampSec`, 0),
  );
  const note = validateOptionalString(raw['note'], `bookmarks[${index}].note`, 5000);
  const createdAt = validateFiniteNumber(
    raw['createdAt'] ?? Date.now(),
    `bookmarks[${index}].createdAt`,
    0,
  );

  return {
    videoId,
    videoTitle,
    timestampSec,
    note,
    createdAt,
  };
}

function csvEscape(value: string | number | boolean): string {
  const str = String(value);
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface HistoryDatabaseOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
}

export class HistoryDatabase {
  private readonly dbName: string;
  private readonly idbFactory: IDBFactory | undefined;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: HistoryDatabaseOptions = {}) {
    this.dbName = options.dbName ?? HISTORY_DB_NAME;
    this.idbFactory = options.indexedDB;
  }

  private getFactory(): IDBFactory {
    const factory = this.idbFactory ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error('IndexedDB is not available in this environment');
    }
    return factory;
  }

  /**
   * Opens (or returns cached) IDBDatabase connection with versioned schema migration.
   */
  public open(): Promise<IDBDatabase> {
    if (this.dbPromise !== null) {
      return this.dbPromise;
    }

    const factory = this.getFactory();

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(this.dbName, HISTORY_DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = request.result;
        const oldVersion = event.oldVersion;

        if (oldVersion < 1) {
          if (!db.objectStoreNames.contains(STORE_VIDEOS)) {
            const videosStore = db.createObjectStore(STORE_VIDEOS, {
              keyPath: 'videoId',
            });
            videosStore.createIndex('byLastWatched', 'lastWatchedAt', { unique: false });
            videosStore.createIndex('byChannel', 'channelId', { unique: false });
            videosStore.createIndex('byCompleted', 'completed', { unique: false });
            videosStore.createIndex('byBookmarked', 'bookmarked', { unique: false });
          }

          if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
            const sessionsStore = db.createObjectStore(STORE_SESSIONS, {
              keyPath: 'id',
              autoIncrement: true,
            });
            sessionsStore.createIndex('byVideoId', 'videoId', { unique: false });
            sessionsStore.createIndex('byStartedAt', 'startedAt', { unique: false });
          }

          if (!db.objectStoreNames.contains(STORE_DAILY_STATS)) {
            db.createObjectStore(STORE_DAILY_STATS, { keyPath: 'date' });
          }

          if (!db.objectStoreNames.contains(STORE_BOOKMARKS)) {
            const bookmarksStore = db.createObjectStore(STORE_BOOKMARKS, {
              keyPath: 'id',
              autoIncrement: true,
            });
            bookmarksStore.createIndex('byVideoId', 'videoId', { unique: false });
            bookmarksStore.createIndex('byCreatedAt', 'createdAt', { unique: false });
          }
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        db.onclose = () => {
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error ?? new Error('Failed to open ytpp_history_db'));
      };

      request.onblocked = () => {
        this.dbPromise = null;
        reject(new Error('Opening ytpp_history_db was blocked by another connection'));
      };
    });

    return this.dbPromise;
  }

  public async close(): Promise<void> {
    if (this.dbPromise !== null) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  /**
   * Atomically records playback progress across `videos`, `sessions`, and `dailyStats`.
   */
  public async recordProgress(
    payload: HistoryProgressPayload,
    completionThreshold = DEFAULT_COMPLETION_THRESHOLD,
  ): Promise<VideoHistoryRecord> {
    const videoId = sanitizeString(payload.videoId, 128);
    if (videoId.length === 0) {
      throw new Error('recordProgress requires a non-empty videoId');
    }

    const now =
      Number.isFinite(payload.timestamp) && payload.timestamp > 0
        ? payload.timestamp
        : Date.now();
    const durationSec = clampNonNegative(payload.durationSec);
    const positionSec = clampNonNegative(payload.currentPosSec);
    const segStart = clampNonNegative(payload.segmentStartSec);
    const segEnd = clampNonNegative(payload.segmentEndSec);
    const activeDeltaSec = clampNonNegative(payload.activeDeltaSec);
    const playbackRate =
      Number.isFinite(payload.playbackRate) && payload.playbackRate > 0
        ? Math.round(payload.playbackRate * 100) / 100
        : 1;
    const threshold =
      Number.isFinite(completionThreshold) &&
      completionThreshold > 0 &&
      completionThreshold <= 1
        ? completionThreshold
        : DEFAULT_COMPLETION_THRESHOLD;

    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_DAILY_STATS],
      'readwrite',
    );
    const videosStore = tx.objectStore(STORE_VIDEOS);
    const sessionsStore = tx.objectStore(STORE_SESSIONS);
    const dailyStore = tx.objectStore(STORE_DAILY_STATS);

    const existing = (await requestToPromise(videosStore.get(videoId))) as
      | VideoHistoryRecord
      | undefined;

    const effectiveDuration =
      durationSec > 0 ? durationSec : (existing?.durationSec ?? 0);
    const clampedPos =
      effectiveDuration > 0 ? Math.min(positionSec, effectiveDuration) : positionSec;

    const newRange: WatchedRange | null = segEnd > segStart ? [segStart, segEnd] : null;
    const mergedRanges = mergeIntervals(
      existing?.watchedRanges ?? [],
      newRange,
      effectiveDuration > 0 ? effectiveDuration : undefined,
    );
    const contentWatchedSec = computeUniqueSeconds(
      mergedRanges,
      effectiveDuration > 0 ? effectiveDuration : undefined,
    );
    const completionRatio = computeCompletionRatio(contentWatchedSec, effectiveDuration);
    const completed = completionRatio >= threshold;

    let highestRangeEnd = 0;
    for (const range of mergedRanges) {
      if (range[1] > highestRangeEnd) {
        highestRangeEnd = range[1];
      }
    }

    // Resolve session first so we know whether this is a brand new session
    let createdNewSession = false;
    const sessionStartedAt = payload.sessionStartedAt;
    const existingSessions = (await requestToPromise(
      sessionsStore.index('byVideoId').getAll(videoId),
    )) as WatchSessionRecord[];

    let targetSession: WatchSessionRecord | undefined;
    if (sessionStartedAt !== undefined && Number.isFinite(sessionStartedAt)) {
      targetSession = existingSessions.find((s) => s.startedAt === sessionStartedAt);
    } else if (existingSessions.length > 0) {
      existingSessions.sort((a, b) => b.endedAt - a.endedAt);
      const latest = existingSessions[0];
      if (latest !== undefined && Math.abs(now - latest.endedAt) <= 5 * 60 * 1000) {
        targetSession = latest;
      }
    }

    if (targetSession !== undefined) {
      const updatedSession: WatchSessionRecord = {
        ...targetSession,
        endedAt: Math.max(targetSession.endedAt, now),
        endPosSec: roundSec(clampedPos),
        activeDurationSec: roundSec(targetSession.activeDurationSec + activeDeltaSec),
        playbackRate,
      };
      sessionsStore.put(updatedSession);
    } else if (activeDeltaSec > 0 || newRange !== null || existing === undefined) {
      createdNewSession = true;
      const newSession: WatchSessionRecord = {
        videoId,
        startedAt:
          sessionStartedAt !== undefined && Number.isFinite(sessionStartedAt)
            ? sessionStartedAt
            : now,
        endedAt: now,
        startPosSec: newRange ? newRange[0] : roundSec(clampedPos),
        endPosSec: roundSec(clampedPos),
        activeDurationSec: activeDeltaSec,
        playbackRate,
      };
      sessionsStore.add(newSession);
    }

    const title = sanitizeString(payload.title, 500) || existing?.title || '';
    const channelName =
      sanitizeString(payload.channelName, 300) || existing?.channelName || '';
    const channelId = sanitizeString(payload.channelId, 128) || existing?.channelId || '';
    const channelUrl =
      sanitizeString(payload.channelUrl, 500) || existing?.channelUrl || '';
    const thumbnailUrl =
      sanitizeString(payload.thumbnailUrl, 500) ||
      existing?.thumbnailUrl ||
      `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;

    const incrementWatchCount = existing === undefined || createdNewSession;

    const updatedVideo: VideoHistoryRecord = {
      videoId,
      title,
      channelName,
      channelId,
      channelUrl,
      thumbnailUrl,
      durationSec: effectiveDuration,
      lastPositionSec: roundSec(clampedPos),
      maxPositionSec: roundSec(
        Math.max(existing?.maxPositionSec ?? 0, clampedPos, highestRangeEnd),
      ),
      activeWatchTimeSec: roundSec((existing?.activeWatchTimeSec ?? 0) + activeDeltaSec),
      contentWatchedSec,
      watchedRanges: mergedRanges,
      completionRatio,
      completed,
      watchCount: (existing?.watchCount ?? 0) + (incrementWatchCount ? 1 : 0),
      firstWatchedAt: existing?.firstWatchedAt ?? now,
      lastWatchedAt: Math.max(existing?.lastWatchedAt ?? 0, now),
      bookmarked: existing?.bookmarked ?? false,
      notesCount: existing?.notesCount ?? 0,
    };

    videosStore.put(updatedVideo);

    // Update dailyStats
    const dateKey = toLocalDateKey(now);
    const existingDay = (await requestToPromise(dailyStore.get(dateKey))) as
      | DailyWatchStat
      | undefined;

    const watchedVideos = existingDay ? [...existingDay.videosWatched] : [];
    if (!watchedVideos.includes(videoId)) {
      watchedVideos.push(videoId);
    }

    const updatedDay: DailyWatchStat = {
      date: dateKey,
      activeWatchTimeSec: roundSec(
        (existingDay?.activeWatchTimeSec ?? 0) + activeDeltaSec,
      ),
      videosWatched: watchedVideos,
      sessionsCount: (existingDay?.sessionsCount ?? 0) + (createdNewSession ? 1 : 0),
      segmentsSkipped: existingDay?.segmentsSkipped ?? 0,
      timeSavedSec: existingDay?.timeSavedSec ?? 0,
    };
    dailyStore.put(updatedDay);

    await transactionDone(tx);
    return updatedVideo;
  }

  public async getVideo(videoId: string): Promise<VideoHistoryRecord | null> {
    const cleanId = sanitizeString(videoId, 128);
    if (cleanId.length === 0) {
      return null;
    }
    const db = await this.open();
    const tx = db.transaction(STORE_VIDEOS, 'readonly');
    const result = (await requestToPromise(
      tx.objectStore(STORE_VIDEOS).get(cleanId),
    )) as VideoHistoryRecord | undefined;
    return result ?? null;
  }

  /**
   * Returns unfinished videos ordered by most recently watched.
   */
  public async getUnfinishedVideos(limit = 50): Promise<VideoHistoryRecord[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_VIDEOS, 'readonly');
    const all = (await requestToPromise(
      tx.objectStore(STORE_VIDEOS).getAll(),
    )) as VideoHistoryRecord[];

    const unfinished = all
      .filter((v) => !v.completed && (v.lastPositionSec > 0 || v.activeWatchTimeSec > 0))
      .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);

    if (limit <= 0) {
      return [];
    }
    return unfinished.slice(0, limit);
  }

  /**
   * Queries videos with search, status, channel, date range, sorting, and pagination.
   */
  public async queryVideos(
    filter: HistoryQueryFilter = {},
  ): Promise<HistoryQueryResult> {
    const db = await this.open();
    const tx = db.transaction(STORE_VIDEOS, 'readonly');
    const store = tx.objectStore(STORE_VIDEOS);

    let records: VideoHistoryRecord[];
    if (filter.channelId && filter.channelId.trim().length > 0) {
      records = (await requestToPromise(
        store.index('byChannel').getAll(filter.channelId.trim()),
      )) as VideoHistoryRecord[];
    } else {
      records = (await requestToPromise(store.getAll())) as VideoHistoryRecord[];
    }

    const searchLower = filter.search?.trim().toLowerCase() ?? '';
    const status = filter.status ?? 'all';
    const fromMs = parseDateBound(filter.fromDate, false);
    const toMs = parseDateBound(filter.toDate, true);

    const filtered = records.filter((video) => {
      if (status === 'unfinished' && video.completed) {
        return false;
      }
      if (status === 'completed' && !video.completed) {
        return false;
      }
      if (status === 'bookmarked' && !video.bookmarked) {
        return false;
      }
      if (fromMs !== null && video.lastWatchedAt < fromMs) {
        return false;
      }
      if (toMs !== null && video.lastWatchedAt > toMs) {
        return false;
      }
      if (searchLower.length > 0) {
        const matchTitle = video.title.toLowerCase().includes(searchLower);
        const matchChannel = video.channelName.toLowerCase().includes(searchLower);
        const matchId = video.videoId.toLowerCase().includes(searchLower);
        if (!matchTitle && !matchChannel && !matchId) {
          return false;
        }
      }
      return true;
    });

    const sortBy = filter.sortBy ?? 'lastWatchedAt';
    const sortDir = filter.sortDir ?? 'desc';
    const dir = sortDir === 'asc' ? 1 : -1;

    filtered.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'title':
          cmp = a.title.localeCompare(b.title);
          break;
        case 'activeWatchTimeSec':
          cmp = a.activeWatchTimeSec - b.activeWatchTimeSec;
          break;
        case 'completionRatio':
          cmp = a.completionRatio - b.completionRatio;
          break;
        case 'lastWatchedAt':
        default:
          cmp = a.lastWatchedAt - b.lastWatchedAt;
          break;
      }
      return cmp * dir;
    });

    const total = filtered.length;
    const offset = Math.max(0, Math.floor(filter.offset ?? 0));
    const limit =
      filter.limit !== undefined ? Math.max(0, Math.floor(filter.limit)) : 50;

    return {
      items: filtered.slice(offset, offset + limit),
      total,
    };
  }

  public async getVideoSessions(videoId: string): Promise<WatchSessionRecord[]> {
    const cleanId = sanitizeString(videoId, 128);
    if (cleanId.length === 0) {
      return [];
    }
    const db = await this.open();
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const sessions = (await requestToPromise(
      tx.objectStore(STORE_SESSIONS).index('byVideoId').getAll(cleanId),
    )) as WatchSessionRecord[];
    return sessions.sort((a, b) => b.startedAt - a.startedAt);
  }

  /**
   * Computes daily totals, top channels, watch time, bookmarks, and completion statistics.
   */
  public async getAnalytics(days = 30, nowMs: number = Date.now()): Promise<HistoryAnalytics> {
    const safeDays = Math.max(1, Math.min(3650, Math.floor(days)));
    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_DAILY_STATS, STORE_BOOKMARKS],
      'readonly',
    );

    const [videos, dailyRecords, totalBookmarks] = await Promise.all([
      requestToPromise(tx.objectStore(STORE_VIDEOS).getAll()) as Promise<
        VideoHistoryRecord[]
      >,
      requestToPromise(tx.objectStore(STORE_DAILY_STATS).getAll()) as Promise<
        DailyWatchStat[]
      >,
      requestToPromise(tx.objectStore(STORE_BOOKMARKS).count()),
    ]);

    const dailyMap = new Map<string, DailyWatchStat>();
    for (const rec of dailyRecords) {
      dailyMap.set(rec.date, rec);
    }

    const daily: DailyWatchStat[] = [];
    const oneDayMs = 24 * 60 * 60 * 1000;
    for (let i = safeDays - 1; i >= 0; i--) {
      const dateKey = toLocalDateKey(nowMs - i * oneDayMs);
      const existing = dailyMap.get(dateKey);
      daily.push(
        existing ?? {
          date: dateKey,
          activeWatchTimeSec: 0,
          videosWatched: [],
          sessionsCount: 0,
          segmentsSkipped: 0,
          timeSavedSec: 0,
        },
      );
    }

    let totalActiveWatchTimeSec = 0;
    let completedVideosCount = 0;
    let unfinishedVideosCount = 0;

    const channelMap = new Map<string, ChannelAnalytics>();

    for (const v of videos) {
      totalActiveWatchTimeSec += v.activeWatchTimeSec;
      if (v.completed) {
        completedVideosCount += 1;
      } else {
        unfinishedVideosCount += 1;
      }

      const key = v.channelId || v.channelName || 'unknown';
      const existingChannel = channelMap.get(key);
      if (existingChannel) {
        existingChannel.totalWatchTimeSec = roundSec(
          existingChannel.totalWatchTimeSec + v.activeWatchTimeSec,
        );
        existingChannel.videoCount += 1;
        if (v.completed) {
          existingChannel.completedCount += 1;
        }
        if (!existingChannel.channelName && v.channelName) {
          existingChannel.channelName = v.channelName;
        }
        if (!existingChannel.channelUrl && v.channelUrl) {
          existingChannel.channelUrl = v.channelUrl;
        }
      } else {
        channelMap.set(key, {
          channelId: v.channelId,
          channelName: v.channelName || 'Unknown Channel',
          channelUrl: v.channelUrl,
          totalWatchTimeSec: roundSec(v.activeWatchTimeSec),
          videoCount: 1,
          completedCount: v.completed ? 1 : 0,
        });
      }
    }

    const topChannels = Array.from(channelMap.values())
      .sort((a, b) => b.totalWatchTimeSec - a.totalWatchTimeSec)
      .slice(0, 10);

    let totalSegmentsSkipped = 0;
    let totalTimeSavedSec = 0;
    for (const d of dailyRecords) {
      totalSegmentsSkipped += d.segmentsSkipped;
      totalTimeSavedSec += d.timeSavedSec;
    }

    return {
      totalActiveWatchTimeSec: roundSec(totalActiveWatchTimeSec),
      totalVideosWatched: videos.length,
      completedVideosCount,
      unfinishedVideosCount,
      totalBookmarks,
      totalSegmentsSkipped,
      totalTimeSavedSec: roundSec(totalTimeSavedSec),
      daily,
      topChannels,
    };
  }

  public async addBookmark(input: AddBookmarkInput): Promise<VideoBookmark> {
    const videoId = sanitizeString(input.videoId, 128);
    if (videoId.length === 0) {
      throw new Error('addBookmark requires a non-empty videoId');
    }
    const timestampSec = clampNonNegative(input.timestampSec);
    const createdAt =
      input.createdAt !== undefined && Number.isFinite(input.createdAt)
        ? input.createdAt
        : Date.now();

    const record: VideoBookmark = {
      videoId,
      videoTitle: sanitizeString(input.videoTitle, 500),
      timestampSec,
      note: sanitizeString(input.note, 5000),
      createdAt,
    };

    const db = await this.open();
    const tx = db.transaction([STORE_BOOKMARKS, STORE_VIDEOS], 'readwrite');
    const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);
    const videosStore = tx.objectStore(STORE_VIDEOS);

    const newId = (await requestToPromise(bookmarksStore.add(record))) as number;
    const video = (await requestToPromise(videosStore.get(videoId))) as
      | VideoHistoryRecord
      | undefined;

    if (video !== undefined) {
      video.bookmarked = true;
      video.notesCount = (video.notesCount ?? 0) + 1;
      videosStore.put(video);
    }

    await transactionDone(tx);
    return { ...record, id: newId };
  }

  public async getBookmarks(videoId?: string): Promise<VideoBookmark[]> {
    const db = await this.open();
    const tx = db.transaction(STORE_BOOKMARKS, 'readonly');
    const store = tx.objectStore(STORE_BOOKMARKS);

    if (videoId !== undefined && videoId.trim().length > 0) {
      const items = (await requestToPromise(
        store.index('byVideoId').getAll(videoId.trim()),
      )) as VideoBookmark[];
      return items.sort((a, b) => a.timestampSec - b.timestampSec);
    }

    const all = (await requestToPromise(store.getAll())) as VideoBookmark[];
    return all.sort((a, b) => b.createdAt - a.createdAt);
  }

  public async deleteBookmark(id: number): Promise<boolean> {
    if (!Number.isFinite(id)) {
      return false;
    }
    const db = await this.open();
    const tx = db.transaction([STORE_BOOKMARKS, STORE_VIDEOS], 'readwrite');
    const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);
    const videosStore = tx.objectStore(STORE_VIDEOS);

    const existing = (await requestToPromise(bookmarksStore.get(id))) as
      | VideoBookmark
      | undefined;
    if (existing === undefined) {
      return false;
    }

    bookmarksStore.delete(id);

    const remaining = (await requestToPromise(
      bookmarksStore.index('byVideoId').getAll(existing.videoId),
    )) as VideoBookmark[];

    const video = (await requestToPromise(videosStore.get(existing.videoId))) as
      | VideoHistoryRecord
      | undefined;
    if (video !== undefined) {
      video.notesCount = remaining.length;
      if (remaining.length === 0) {
        video.bookmarked = false;
      }
      videosStore.put(video);
    }

    await transactionDone(tx);
    return true;
  }

  public async toggleVideoBookmark(
    videoId: string,
    bookmarked: boolean,
  ): Promise<VideoHistoryRecord | null> {
    const cleanId = sanitizeString(videoId, 128);
    if (cleanId.length === 0) {
      return null;
    }
    const db = await this.open();
    const tx = db.transaction(STORE_VIDEOS, 'readwrite');
    const store = tx.objectStore(STORE_VIDEOS);
    const existing = (await requestToPromise(store.get(cleanId))) as
      | VideoHistoryRecord
      | undefined;
    if (existing === undefined) {
      return null;
    }
    existing.bookmarked = Boolean(bookmarked);
    store.put(existing);
    await transactionDone(tx);
    return existing;
  }

  /**
   * Deletes a video and all its associated sessions and bookmarks.
   */
  public async deleteVideo(videoId: string): Promise<boolean> {
    const cleanId = sanitizeString(videoId, 128);
    if (cleanId.length === 0) {
      return false;
    }

    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_BOOKMARKS],
      'readwrite',
    );
    const videosStore = tx.objectStore(STORE_VIDEOS);
    const sessionsStore = tx.objectStore(STORE_SESSIONS);
    const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);

    const existing = (await requestToPromise(videosStore.get(cleanId))) as
      | VideoHistoryRecord
      | undefined;
    if (existing === undefined) {
      return false;
    }

    videosStore.delete(cleanId);

    const sessionKeys = await requestToPromise(
      sessionsStore.index('byVideoId').getAllKeys(cleanId),
    );
    for (const key of sessionKeys) {
      sessionsStore.delete(key);
    }

    const bookmarkKeys = await requestToPromise(
      bookmarksStore.index('byVideoId').getAllKeys(cleanId),
    );
    for (const key of bookmarkKeys) {
      bookmarksStore.delete(key);
    }

    await transactionDone(tx);
    return true;
  }

  /**
   * Clears all history if `olderThanMs` is omitted, or deletes entries older than
   * the threshold. Accepts either a relative age in ms (e.g. `30 * 86400_000`) or
   * an absolute epoch timestamp in ms (e.g. `Date.now() - 30 * 86400_000`).
   */
  public async clearHistory(olderThanMs?: number): Promise<ClearHistoryResult> {
    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_DAILY_STATS, STORE_BOOKMARKS],
      'readwrite',
    );
    const videosStore = tx.objectStore(STORE_VIDEOS);
    const sessionsStore = tx.objectStore(STORE_SESSIONS);
    const dailyStore = tx.objectStore(STORE_DAILY_STATS);
    const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);

    if (olderThanMs === undefined) {
      const [vCount, sCount, bCount] = await Promise.all([
        requestToPromise(videosStore.count()),
        requestToPromise(sessionsStore.count()),
        requestToPromise(bookmarksStore.count()),
      ]);
      videosStore.clear();
      sessionsStore.clear();
      dailyStore.clear();
      bookmarksStore.clear();
      await transactionDone(tx);
      return {
        deletedVideos: vCount,
        deletedSessions: sCount,
        deletedBookmarks: bCount,
      };
    }

    if (!Number.isFinite(olderThanMs) || olderThanMs < 0) {
      throw new Error('clearHistory: olderThanMs must be a non-negative finite number');
    }

    const cutoffMs =
      olderThanMs < EPOCH_MS_THRESHOLD ? Date.now() - olderThanMs : olderThanMs;
    const cutoffDateKey = toLocalDateKey(cutoffMs);

    const [videos, sessions, bookmarks, dailyStats] = await Promise.all([
      requestToPromise(videosStore.getAll()) as Promise<VideoHistoryRecord[]>,
      requestToPromise(sessionsStore.getAll()) as Promise<WatchSessionRecord[]>,
      requestToPromise(bookmarksStore.getAll()) as Promise<VideoBookmark[]>,
      requestToPromise(dailyStore.getAll()) as Promise<DailyWatchStat[]>,
    ]);

    let deletedVideos = 0;
    let deletedSessions = 0;
    let deletedBookmarks = 0;

    for (const v of videos) {
      if (v.lastWatchedAt < cutoffMs) {
        videosStore.delete(v.videoId);
        deletedVideos += 1;
      }
    }

    for (const s of sessions) {
      if (s.endedAt < cutoffMs && s.id !== undefined) {
        sessionsStore.delete(s.id);
        deletedSessions += 1;
      }
    }

    for (const b of bookmarks) {
      if (b.createdAt < cutoffMs && b.id !== undefined) {
        bookmarksStore.delete(b.id);
        deletedBookmarks += 1;
      }
    }

    for (const d of dailyStats) {
      if (d.date < cutoffDateKey) {
        dailyStore.delete(d.date);
      }
    }

    await transactionDone(tx);
    return { deletedVideos, deletedSessions, deletedBookmarks };
  }

  public async exportHistoryBundle(): Promise<HistoryExportBundle> {
    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_DAILY_STATS, STORE_BOOKMARKS],
      'readonly',
    );

    const [videos, sessions, dailyStats, bookmarks] = await Promise.all([
      requestToPromise(tx.objectStore(STORE_VIDEOS).getAll()) as Promise<
        VideoHistoryRecord[]
      >,
      requestToPromise(tx.objectStore(STORE_SESSIONS).getAll()) as Promise<
        WatchSessionRecord[]
      >,
      requestToPromise(tx.objectStore(STORE_DAILY_STATS).getAll()) as Promise<
        DailyWatchStat[]
      >,
      requestToPromise(tx.objectStore(STORE_BOOKMARKS).getAll()) as Promise<
        VideoBookmark[]
      >,
    ]);

    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      videos,
      sessions,
      dailyStats,
      bookmarks,
    };
  }

  public async exportHistoryJson(): Promise<string> {
    const bundle = await this.exportHistoryBundle();
    return JSON.stringify(bundle, null, 2);
  }

  public async exportHistoryCsv(): Promise<string> {
    const db = await this.open();
    const tx = db.transaction(STORE_VIDEOS, 'readonly');
    const videos = (await requestToPromise(
      tx.objectStore(STORE_VIDEOS).getAll(),
    )) as VideoHistoryRecord[];

    videos.sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);

    const headers = [
      'videoId',
      'title',
      'channelName',
      'channelId',
      'durationSec',
      'lastPositionSec',
      'activeWatchTimeSec',
      'contentWatchedSec',
      'completionRatio',
      'completed',
      'watchCount',
      'firstWatchedAt',
      'lastWatchedAt',
      'bookmarked',
      'notesCount',
    ];

    const lines: string[] = [headers.join(',')];
    for (const v of videos) {
      lines.push(
        [
          csvEscape(v.videoId),
          csvEscape(v.title),
          csvEscape(v.channelName),
          csvEscape(v.channelId),
          csvEscape(v.durationSec),
          csvEscape(v.lastPositionSec),
          csvEscape(v.activeWatchTimeSec),
          csvEscape(v.contentWatchedSec),
          csvEscape(v.completionRatio),
          csvEscape(v.completed),
          csvEscape(v.watchCount),
          csvEscape(v.firstWatchedAt),
          csvEscape(v.lastWatchedAt),
          csvEscape(v.bookmarked),
          csvEscape(v.notesCount),
        ].join(','),
      );
    }

    return lines.join('\n');
  }

  /**
   * Validates and imports a YTPP history export bundle (JSON string or parsed object)
   * atomically. Rejects malformed or corrupted payloads before mutating any DB state.
   */
  public async importHistoryJson(raw: unknown): Promise<ImportHistoryResult> {
    let parsed: unknown;

    if (typeof raw === 'string') {
      if (raw.length === 0 || raw.length > MAX_IMPORT_BYTES) {
        throw new Error('Import failed: payload is empty or exceeds size limit');
      }
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch {
        throw new Error('Import failed: invalid JSON syntax');
      }
    } else if (isPlainObject(raw)) {
      parsed = raw;
    } else {
      throw new Error('Import failed: expected JSON string or export bundle object');
    }

    if (!isPlainObject(parsed)) {
      throw new Error('Import failed: root JSON value must be an object');
    }

    if (parsed['schemaVersion'] !== 1) {
      throw new Error(
        `Import failed: unsupported schemaVersion "${String(parsed['schemaVersion'])}"`,
      );
    }

    if (!Array.isArray(parsed['videos'])) {
      throw new Error('Import failed: "videos" must be an array');
    }

    const rawSessions = parsed['sessions'] ?? [];
    const rawDailyStats = parsed['dailyStats'] ?? [];
    const rawBookmarks = parsed['bookmarks'] ?? [];

    if (!Array.isArray(rawSessions)) {
      throw new Error('Import failed: "sessions" must be an array');
    }
    if (!Array.isArray(rawDailyStats)) {
      throw new Error('Import failed: "dailyStats" must be an array');
    }
    if (!Array.isArray(rawBookmarks)) {
      throw new Error('Import failed: "bookmarks" must be an array');
    }

    const validatedVideos = parsed['videos'].map((v, i) => validateImportVideo(v, i));
    const validatedSessions = rawSessions.map((s, i) => validateImportSession(s, i));
    const validatedDailyStats = rawDailyStats.map((d, i) =>
      validateImportDailyStat(d, i),
    );
    const validatedBookmarks = rawBookmarks.map((b, i) => validateImportBookmark(b, i));

    const db = await this.open();
    const tx = db.transaction(
      [STORE_VIDEOS, STORE_SESSIONS, STORE_DAILY_STATS, STORE_BOOKMARKS],
      'readwrite',
    );
    const videosStore = tx.objectStore(STORE_VIDEOS);
    const sessionsStore = tx.objectStore(STORE_SESSIONS);
    const dailyStore = tx.objectStore(STORE_DAILY_STATS);
    const bookmarksStore = tx.objectStore(STORE_BOOKMARKS);

    for (const incoming of validatedVideos) {
      const existing = (await requestToPromise(videosStore.get(incoming.videoId))) as
        | VideoHistoryRecord
        | undefined;
      if (existing === undefined) {
        videosStore.put(incoming);
      } else {
        const durationSec = Math.max(existing.durationSec, incoming.durationSec);
        const mergedRanges = mergeIntervals(
          [...existing.watchedRanges, ...incoming.watchedRanges],
          undefined,
          durationSec > 0 ? durationSec : undefined,
        );
        const contentWatchedSec = computeUniqueSeconds(
          mergedRanges,
          durationSec > 0 ? durationSec : undefined,
        );
        const completionRatio = computeCompletionRatio(contentWatchedSec, durationSec);
        const useIncomingPos = incoming.lastWatchedAt >= existing.lastWatchedAt;

        const merged: VideoHistoryRecord = {
          videoId: existing.videoId,
          title: incoming.title || existing.title,
          channelName: incoming.channelName || existing.channelName,
          channelId: incoming.channelId || existing.channelId,
          channelUrl: incoming.channelUrl || existing.channelUrl,
          thumbnailUrl: incoming.thumbnailUrl || existing.thumbnailUrl,
          durationSec,
          lastPositionSec: useIncomingPos
            ? incoming.lastPositionSec
            : existing.lastPositionSec,
          maxPositionSec: Math.max(existing.maxPositionSec, incoming.maxPositionSec),
          activeWatchTimeSec: Math.max(
            existing.activeWatchTimeSec,
            incoming.activeWatchTimeSec,
          ),
          contentWatchedSec,
          watchedRanges: mergedRanges,
          completionRatio,
          completed:
            existing.completed ||
            incoming.completed ||
            completionRatio >= DEFAULT_COMPLETION_THRESHOLD,
          watchCount: Math.max(existing.watchCount, incoming.watchCount),
          firstWatchedAt: Math.min(existing.firstWatchedAt, incoming.firstWatchedAt),
          lastWatchedAt: Math.max(existing.lastWatchedAt, incoming.lastWatchedAt),
          bookmarked: existing.bookmarked || incoming.bookmarked,
          notesCount: Math.max(existing.notesCount, incoming.notesCount),
        };
        videosStore.put(merged);
      }
    }

    for (const session of validatedSessions) {
      sessionsStore.add(session);
    }

    for (const stat of validatedDailyStats) {
      const existing = (await requestToPromise(dailyStore.get(stat.date))) as
        | DailyWatchStat
        | undefined;
      if (existing === undefined) {
        dailyStore.put(stat);
      } else {
        const videoSet = new Set([...existing.videosWatched, ...stat.videosWatched]);
        dailyStore.put({
          date: stat.date,
          activeWatchTimeSec: Math.max(
            existing.activeWatchTimeSec,
            stat.activeWatchTimeSec,
          ),
          videosWatched: Array.from(videoSet),
          sessionsCount: Math.max(existing.sessionsCount, stat.sessionsCount),
          segmentsSkipped: Math.max(existing.segmentsSkipped, stat.segmentsSkipped),
          timeSavedSec: Math.max(existing.timeSavedSec, stat.timeSavedSec),
        });
      }
    }

    for (const bookmark of validatedBookmarks) {
      bookmarksStore.add(bookmark);
    }

    await transactionDone(tx);

    return {
      importedVideos: validatedVideos.length,
      importedSessions: validatedSessions.length,
      importedDailyStats: validatedDailyStats.length,
      importedBookmarks: validatedBookmarks.length,
    };
  }

  /**
   * Records a SponsorBlock skip event into `dailyStats` for today's local date.
   */
  public async recordSponsorSkipStat(
    savedSec: number,
    timestampMs: number = Date.now(),
  ): Promise<DailyWatchStat> {
    const safeSaved = clampNonNegative(savedSec);
    const dateKey = toLocalDateKey(timestampMs);

    const db = await this.open();
    const tx = db.transaction(STORE_DAILY_STATS, 'readwrite');
    const dailyStore = tx.objectStore(STORE_DAILY_STATS);

    const existing = (await requestToPromise(dailyStore.get(dateKey))) as
      | DailyWatchStat
      | undefined;

    const updated: DailyWatchStat = {
      date: dateKey,
      activeWatchTimeSec: existing?.activeWatchTimeSec ?? 0,
      videosWatched: existing ? [...existing.videosWatched] : [],
      sessionsCount: existing?.sessionsCount ?? 0,
      segmentsSkipped: (existing?.segmentsSkipped ?? 0) + 1,
      timeSavedSec: roundSec((existing?.timeSavedSec ?? 0) + safeSaved),
    };

    dailyStore.put(updated);
    await transactionDone(tx);
    return updated;
  }
}

// Default singleton instance for extension background usage
const defaultDb = new HistoryDatabase();

export function getHistoryDb(): HistoryDatabase {
  return defaultDb;
}

export const recordProgress = (
  payload: HistoryProgressPayload,
  completionThreshold?: number,
) => defaultDb.recordProgress(payload, completionThreshold);
export const getVideo = (videoId: string) => defaultDb.getVideo(videoId);
export const getUnfinishedVideos = (limit?: number) =>
  defaultDb.getUnfinishedVideos(limit);
export const queryVideos = (filter?: HistoryQueryFilter) =>
  defaultDb.queryVideos(filter);
export const getVideoSessions = (videoId: string) =>
  defaultDb.getVideoSessions(videoId);
export const getAnalytics = (days?: number, nowMs?: number) =>
  defaultDb.getAnalytics(days, nowMs);
export const addBookmark = (input: AddBookmarkInput) =>
  defaultDb.addBookmark(input);
export const getBookmarks = (videoId?: string) => defaultDb.getBookmarks(videoId);
export const deleteBookmark = (id: number) => defaultDb.deleteBookmark(id);
export const toggleVideoBookmark = (videoId: string, bookmarked: boolean) =>
  defaultDb.toggleVideoBookmark(videoId, bookmarked);
export const deleteVideo = (videoId: string) => defaultDb.deleteVideo(videoId);
export const clearHistory = (olderThanMs?: number) =>
  defaultDb.clearHistory(olderThanMs);
export const exportHistoryBundle = () => defaultDb.exportHistoryBundle();
export const exportHistoryJson = () => defaultDb.exportHistoryJson();
export const exportHistoryCsv = () => defaultDb.exportHistoryCsv();
export const importHistoryJson = (raw: unknown) => defaultDb.importHistoryJson(raw);
export const recordSponsorSkipStat = (savedSec: number, timestampMs?: number) =>
  defaultDb.recordSponsorSkipStat(savedSec, timestampMs);
