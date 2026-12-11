import {
  errorResponse,
  okResponse,
  type YTPPMessage,
  type YTPPMessageResponseMap,
  type YTPPResponse,
} from '@shared/messages';
import { RydApiClient, type RydApiClientOptions, type RydCacheStats } from './api';

export type RydMessage = Extract<YTPPMessage, { type: 'RYD_FETCH_VOTES' }>;

export interface RydBackgroundHandlerOptions {
  readonly apiClient?: RydApiClient;
  readonly apiOptions?: RydApiClientOptions;
}

/**
 * Background-script message handler for Return YouTube Dislike (RYD).
 * Shares the 6-hour 250-entry LRU cache across all YouTube tabs and avoids page CORS/CSP issues.
 */
export class RydBackgroundHandler {
  public readonly api: RydApiClient;

  constructor(options: RydBackgroundHandlerOptions = {}) {
    this.api = options.apiClient ?? new RydApiClient(options.apiOptions);
  }

  isRydMessage(msg: unknown): msg is RydMessage {
    if (!msg || typeof msg !== 'object') return false;
    return (msg as { type?: unknown }).type === 'RYD_FETCH_VOTES';
  }

  clearCache(): void {
    this.api.cache.clear();
  }

  getCacheStats(): RydCacheStats {
    return this.api.cache.getStats();
  }

  async handleMessage(
    message: RydMessage,
  ): Promise<YTPPResponse<YTPPMessageResponseMap['RYD_FETCH_VOTES']>> {
    if (message.type !== 'RYD_FETCH_VOTES') {
      return errorResponse('Unsupported RYD message type.');
    }

    try {
      const data = await this.api.fetchVotes(message.videoId);
      return okResponse(data);
    } catch {
      return okResponse(null);
    }
  }
}
