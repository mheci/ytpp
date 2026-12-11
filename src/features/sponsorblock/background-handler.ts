import { DEFAULT_SPONSORBLOCK_STATS } from '@shared/defaults';
import {
  errorResponse,
  okResponse,
  type YTPPMessage,
  type YTPPMessageResponseMap,
  type YTPPResponse,
} from '@shared/messages';
import {
  loadSettings,
  loadSponsorBlockStats,
  saveSponsorBlockStats,
  updateSettings,
} from '@shared/storage';
import {
  SponsorBlockApiClient,
  generateAnonymousUserId,
  isValidUserId,
  type SponsorBlockApiClientOptions,
} from './api';
import type {
  SponsorBlockSettings,
  SponsorBlockStats,
  SponsorCategory,
} from './types';

export type SponsorBlockMessage = Extract<
  YTPPMessage,
  {
    type:
      | 'SB_FETCH_SEGMENTS'
      | 'SB_SUBMIT_SEGMENTS'
      | 'SB_VOTE_SEGMENT'
      | 'SB_MARK_VIEWED'
      | 'SB_GET_USER_INFO'
      | 'SB_GET_STATS'
      | 'SB_RECORD_SKIP'
      | 'SB_CLEAR_CACHE';
  }
>;

export interface SponsorBlockBackgroundStore {
  getSettings(): Promise<SponsorBlockSettings>;
  saveUserId(userId: string): Promise<void>;
  getStats(): Promise<SponsorBlockStats>;
  saveStats(stats: SponsorBlockStats): Promise<void>;
}

export interface SponsorBlockBackgroundHandlerOptions {
  readonly apiClient?: SponsorBlockApiClient;
  readonly apiOptions?: SponsorBlockApiClientOptions;
  readonly store?: SponsorBlockBackgroundStore;
}

function createExtensionStore(): SponsorBlockBackgroundStore {
  return {
    async getSettings() {
      const settings = await loadSettings();
      return settings.sponsorBlock;
    },
    async saveUserId(userId: string) {
      const current = await loadSettings();
      await updateSettings({
        sponsorBlock: {
          ...current.sponsorBlock,
          userId,
        },
      });
    },
    async getStats() {
      return loadSponsorBlockStats();
    },
    async saveStats(stats: SponsorBlockStats) {
      await saveSponsorBlockStats(stats);
    },
  };
}

const SB_MESSAGE_TYPES = new Set<string>([
  'SB_FETCH_SEGMENTS',
  'SB_SUBMIT_SEGMENTS',
  'SB_VOTE_SEGMENT',
  'SB_MARK_VIEWED',
  'SB_GET_USER_INFO',
  'SB_GET_STATS',
  'SB_RECORD_SKIP',
  'SB_CLEAR_CACHE',
]);

/**
 * Background-script message handler for SponsorBlock.
 * Centralizes all SponsorBlock API fetches in the background context to avoid
 * YouTube CSP/CORS friction, share the LRU+TTL cache across tabs, and persist stats/userID.
 */
export class SponsorBlockBackgroundHandler {
  public readonly api: SponsorBlockApiClient;
  private readonly store: SponsorBlockBackgroundStore;

  constructor(options: SponsorBlockBackgroundHandlerOptions = {}) {
    this.api = options.apiClient ?? new SponsorBlockApiClient(options.apiOptions);
    this.store = options.store ?? createExtensionStore();
  }

  isSponsorBlockMessage(msg: unknown): msg is SponsorBlockMessage {
    if (!msg || typeof msg !== 'object') return false;
    const type = (msg as { type?: unknown }).type;
    return typeof type === 'string' && SB_MESSAGE_TYPES.has(type);
  }

  async syncConfigFromSettings(): Promise<SponsorBlockSettings> {
    const sbSettings = await this.store.getSettings();
    try {
      this.api.setBaseUrl(sbSettings.apiBaseUrl);
    } catch {
      // Keep current valid base URL if persisted setting is malformed.
    }
    this.api.setTrackViews(sbSettings.trackViewCount);
    return sbSettings;
  }

  async ensureUserId(): Promise<string> {
    const sbSettings = await this.store.getSettings();
    if (sbSettings.userId && isValidUserId(sbSettings.userId)) {
      return sbSettings.userId;
    }
    const generated = generateAnonymousUserId();
    await this.store.saveUserId(generated);
    return generated;
  }

  async recordSkip(category: SponsorCategory, savedSec: number): Promise<SponsorBlockStats> {
    const current = await this.store.getStats();
    const safeSaved = Number.isFinite(savedSec) && savedSec > 0 ? savedSec : 0;
    const next: SponsorBlockStats = {
      ...DEFAULT_SPONSORBLOCK_STATS,
      ...current,
      segmentsSkipped: current.segmentsSkipped + 1,
      timeSavedSec: current.timeSavedSec + safeSaved,
      byCategory: {
        ...current.byCategory,
        [category]: (current.byCategory[category] ?? 0) + 1,
      },
    };
    await this.store.saveStats(next);
    return next;
  }

  async handleMessage<M extends SponsorBlockMessage>(
    message: M,
  ): Promise<YTPPResponse<YTPPMessageResponseMap[M['type']]>> {
    try {
      switch (message.type) {
        case 'SB_FETCH_SEGMENTS': {
          await this.syncConfigFromSettings();
          const res = await this.api.getSegments(message.videoId, {
            categories: message.categories,
            actionTypes: message.actionTypes,
            bypassCache: message.forceRefresh,
          });
          if (!res.ok) return errorResponse(res.error);
          return okResponse(res.data) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_SUBMIT_SEGMENTS': {
          await this.syncConfigFromSettings();
          const userId = await this.ensureUserId();
          const res = await this.api.submitSegments(
            message.videoId,
            message.segments,
            userId,
            message.videoDuration,
          );
          if (!res.ok) return errorResponse(res.error);
          const stats = await this.store.getStats();
          await this.store.saveStats({
            ...stats,
            segmentsSubmitted: stats.segmentsSubmitted + message.segments.length,
          });
          return okResponse({ submitted: true, segments: res.data }) as YTPPResponse<
            YTPPMessageResponseMap[M['type']]
          >;
        }

        case 'SB_VOTE_SEGMENT': {
          await this.syncConfigFromSettings();
          const userId = await this.ensureUserId();
          const res = await this.api.voteOnSegment(
            message.uuid,
            userId,
            message.voteType,
            message.category,
          );
          if (!res.ok) return errorResponse(res.error);
          const stats = await this.store.getStats();
          await this.store.saveStats({
            ...stats,
            votesCast: stats.votesCast + 1,
          });
          return okResponse({ ok: true }) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_MARK_VIEWED': {
          const settings = await this.syncConfigFromSettings();
          if (!settings.trackViewCount) {
            return okResponse({ ok: false }) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
          }
          const res = await this.api.markSegmentViewed(message.uuid, { forceEnabled: true });
          if (!res.ok) return errorResponse(res.error);
          return okResponse({ ok: res.data }) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_GET_USER_INFO': {
          await this.syncConfigFromSettings();
          const userId = await this.ensureUserId();
          const res = await this.api.getUserInfo(userId);
          if (!res.ok) return okResponse(null) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
          return okResponse(res.data) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_GET_STATS': {
          const stats = await this.store.getStats();
          return okResponse(stats) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_RECORD_SKIP': {
          const next = await this.recordSkip(message.category, message.savedSec);
          return okResponse(next) as YTPPResponse<YTPPMessageResponseMap[M['type']]>;
        }

        case 'SB_CLEAR_CACHE': {
          this.api.cache.clear();
          return okResponse({ ok: true as const }) as YTPPResponse<
            YTPPMessageResponseMap[M['type']]
          >;
        }

        default:
          return errorResponse('Unsupported SponsorBlock message.');
      }
    } catch (err) {
      return errorResponse(err);
    }
  }
}
