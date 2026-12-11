import { getBrowser } from './browser.js';
import type {
  ActiveMediaStreamInfo,
  ActiveVideoState,
  BlockedChannelEntry,
  CodecPreset,
  CustomElementRule,
  DeepPartial,
  HistoryAnalytics,
  HistoryExportBundle,
  HistoryProgressPayload,
  HistoryQueryFilter,
  HistoryQueryResult,
  PlaybackGuardsSettings,
  RydVoteData,
  SponsorActionType,
  SponsorBlockStats,
  SponsorBlockUserInfo,
  SponsorCategory,
  SponsorSegment,
  SponsorSegmentSubmission,
  VideoBookmark,
  VideoHistoryRecord,
  VideoQualityLevel,
  WatchSessionRecord,
  YTPPSettings,
} from './types.js';

export type YTPPMessage =
  // Settings
  | { type: 'SETTINGS_GET' }
  | { type: 'SETTINGS_UPDATE'; patch: DeepPartial<YTPPSettings> }
  | { type: 'SETTINGS_RESET' }
  // History
  | { type: 'HISTORY_RECORD_PROGRESS'; payload: HistoryProgressPayload }
  | { type: 'HISTORY_GET_VIDEO'; videoId: string }
  | { type: 'HISTORY_GET_UNFINISHED'; limit?: number }
  | { type: 'HISTORY_QUERY'; filter: HistoryQueryFilter }
  | { type: 'HISTORY_GET_SESSIONS'; videoId: string }
  | { type: 'HISTORY_GET_ANALYTICS'; days?: number }
  | {
      type: 'HISTORY_ADD_BOOKMARK';
      videoId: string;
      videoTitle: string;
      timestampSec: number;
      note: string;
    }
  | { type: 'HISTORY_GET_BOOKMARKS'; videoId?: string }
  | { type: 'HISTORY_DELETE_BOOKMARK'; id: number }
  | { type: 'HISTORY_TOGGLE_VIDEO_BOOKMARK'; videoId: string; bookmarked: boolean }
  | { type: 'HISTORY_DELETE_VIDEO'; videoId: string }
  | { type: 'HISTORY_CLEAR'; olderThanMs?: number }
  | { type: 'HISTORY_EXPORT_JSON' }
  | { type: 'HISTORY_EXPORT_CSV' }
  | { type: 'HISTORY_IMPORT_JSON'; data: unknown }
  | { type: 'HISTORY_RECORD_SPONSOR_SKIP'; savedSec: number }
  // SponsorBlock
  | {
      type: 'SB_FETCH_SEGMENTS';
      videoId: string;
      categories?: SponsorCategory[];
      actionTypes?: SponsorActionType[];
      forceRefresh?: boolean;
    }
  | {
      type: 'SB_SUBMIT_SEGMENTS';
      videoId: string;
      segments: SponsorSegmentSubmission[];
      videoDuration: number;
    }
  | {
      type: 'SB_VOTE_SEGMENT';
      uuid: string;
      voteType: 0 | 1 | 20;
      category?: SponsorCategory;
    }
  | { type: 'SB_MARK_VIEWED'; uuid: string }
  | { type: 'SB_GET_USER_INFO' }
  | { type: 'SB_GET_STATS' }
  | { type: 'SB_RECORD_SKIP'; category: SponsorCategory; savedSec: number }
  | { type: 'SB_CLEAR_CACHE' }
  // Element Controller
  | { type: 'ELEMENTS_START_PICKER' }
  | { type: 'ELEMENTS_ADD_CUSTOM_RULE'; rule: Omit<CustomElementRule, 'id' | 'createdAt'> }
  | {
      type: 'ELEMENTS_APPLY_PRESET';
      presetId: string;
      enabledRuleIds: string[];
      homeGridColumns?: number | null;
    }
  // Return YouTube Dislike & Feed Content Filters
  | { type: 'RYD_FETCH_VOTES'; videoId: string }
  | { type: 'FEED_BLOCK_CHANNEL'; channel: BlockedChannelEntry }
  // Tab Coordination & Active Page UI Actions
  | { type: 'TAB_VIDEO_PLAYING'; videoId?: string }
  | { type: 'TAB_PAUSE_VIDEO' }
  | { type: 'UI_OPEN_OPTIONS'; tab?: string }
  | { type: 'UI_OPEN_COMMAND_PALETTE' }
  | { type: 'UI_CAPTURE_SCREENSHOT' }
  | { type: 'UI_OPEN_SPONSOR_SUBMIT' }
  | { type: 'UI_SET_SPEED'; speed: number }
  | { type: 'UI_SET_AUDIO'; boostPercent?: number; nightMode?: boolean; monoDownmix?: boolean }
  | {
      type: 'UI_SET_QUALITY';
      targetQuality: VideoQualityLevel;
      enabled?: boolean;
      channelId?: string | null;
    }
  | {
      type: 'UI_SET_CODEC';
      preset?: CodecPreset;
      enabled?: boolean;
      blockAv1?: boolean;
      blockVp9?: boolean;
      blockH264?: boolean;
      block60fps?: boolean;
      blockHdr?: boolean;
    }
  | { type: 'UI_SET_PLAYBACK_GUARDS'; guards: Partial<PlaybackGuardsSettings> }
  | { type: 'UI_GET_MEDIA_INFO' }
  | { type: 'UI_TOGGLE_PIP' }
  | { type: 'UI_GET_ACTIVE_VIDEO_STATE' };

export type YTPPMessageType = YTPPMessage['type'];

export interface YTPPMessageResponseMap {
  SETTINGS_GET: YTPPSettings;
  SETTINGS_UPDATE: YTPPSettings;
  SETTINGS_RESET: YTPPSettings;

  HISTORY_RECORD_PROGRESS: VideoHistoryRecord;
  HISTORY_GET_VIDEO: VideoHistoryRecord | null;
  HISTORY_GET_UNFINISHED: VideoHistoryRecord[];
  HISTORY_QUERY: HistoryQueryResult;
  HISTORY_GET_SESSIONS: WatchSessionRecord[];
  HISTORY_GET_ANALYTICS: HistoryAnalytics;
  HISTORY_ADD_BOOKMARK: VideoBookmark;
  HISTORY_GET_BOOKMARKS: VideoBookmark[];
  HISTORY_DELETE_BOOKMARK: { deleted: boolean };
  HISTORY_TOGGLE_VIDEO_BOOKMARK: VideoHistoryRecord | null;
  HISTORY_DELETE_VIDEO: { deleted: boolean };
  HISTORY_CLEAR: { cleared: boolean };
  HISTORY_EXPORT_JSON: HistoryExportBundle;
  HISTORY_EXPORT_CSV: string;
  HISTORY_IMPORT_JSON: { importedVideos: number; importedBookmarks: number };
  HISTORY_RECORD_SPONSOR_SKIP: { ok: true };

  SB_FETCH_SEGMENTS: SponsorSegment[];
  SB_SUBMIT_SEGMENTS: { submitted: boolean; segments?: SponsorSegment[] };
  SB_VOTE_SEGMENT: { ok: boolean };
  SB_MARK_VIEWED: { ok: boolean };
  SB_GET_USER_INFO: SponsorBlockUserInfo | null;
  SB_GET_STATS: SponsorBlockStats;
  SB_RECORD_SKIP: SponsorBlockStats;
  SB_CLEAR_CACHE: { ok: true };

  ELEMENTS_START_PICKER: { ok: boolean };
  ELEMENTS_ADD_CUSTOM_RULE: CustomElementRule;
  ELEMENTS_APPLY_PRESET: YTPPSettings;

  RYD_FETCH_VOTES: RydVoteData | null;
  FEED_BLOCK_CHANNEL: YTPPSettings;

  TAB_VIDEO_PLAYING: { ok: true };
  TAB_PAUSE_VIDEO: { ok: boolean };
  UI_OPEN_OPTIONS: { ok: true };
  UI_OPEN_COMMAND_PALETTE: { ok: boolean };
  UI_CAPTURE_SCREENSHOT: { ok: boolean };
  UI_OPEN_SPONSOR_SUBMIT: { ok: boolean };
  UI_SET_SPEED: { ok: boolean; speed: number };
  UI_SET_AUDIO: { ok: boolean };
  UI_SET_QUALITY: { ok: boolean; targetQuality: VideoQualityLevel };
  UI_SET_CODEC: { ok: boolean; preset: CodecPreset; reloadRecommended: boolean };
  UI_SET_PLAYBACK_GUARDS: { ok: boolean; guards: PlaybackGuardsSettings };
  UI_GET_MEDIA_INFO: ActiveMediaStreamInfo | null;
  UI_TOGGLE_PIP: { ok: boolean };
  UI_GET_ACTIVE_VIDEO_STATE: ActiveVideoState | null;
}

export type YTPPResponse<T> = { ok: true; data: T } | { ok: false; error: string };

export function okResponse<T>(data: T): YTPPResponse<T> {
  return { ok: true, data };
}

export function errorResponse(error: unknown): YTPPResponse<never> {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  return { ok: false, error: message };
}

export function isYTPPMessage(value: unknown): value is YTPPMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof (value as { type: unknown }).type === 'string'
  );
}

export async function sendMessage<M extends YTPPMessage>(
  msg: M,
): Promise<YTPPResponse<YTPPMessageResponseMap[M['type']]>> {
  const api = getBrowser();
  if (!api?.runtime?.sendMessage) {
    return errorResponse('Extension runtime messaging is unavailable');
  }
  try {
    const res = (await api.runtime.sendMessage(msg)) as
      | YTPPResponse<YTPPMessageResponseMap[M['type']]>
      | undefined;
    if (!res || typeof res !== 'object' || typeof res.ok !== 'boolean') {
      return errorResponse(`Invalid response for ${msg.type}`);
    }
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}

export async function sendTabMessage<M extends YTPPMessage>(
  tabId: number,
  msg: M,
): Promise<YTPPResponse<YTPPMessageResponseMap[M['type']]>> {
  const api = getBrowser();
  if (!api?.tabs?.sendMessage) {
    return errorResponse('Extension tab messaging is unavailable');
  }
  try {
    const res = (await api.tabs.sendMessage(tabId, msg)) as
      | YTPPResponse<YTPPMessageResponseMap[M['type']]>
      | undefined;
    if (!res || typeof res !== 'object' || typeof res.ok !== 'boolean') {
      return errorResponse(`Invalid tab response for ${msg.type}`);
    }
    return res;
  } catch (err) {
    return errorResponse(err);
  }
}
