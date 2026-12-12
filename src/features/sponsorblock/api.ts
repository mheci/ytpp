import {
  DEFAULT_SPONSORBLOCK_API_URL,
  isSponsorActionType,
  isSponsorCategory,
} from './categories';
import { SponsorBlockCache, type SponsorBlockCacheOptions } from './cache';
import {
  SPONSORBLOCK_ACTION_TYPES,
  SPONSORBLOCK_CATEGORIES,
  type HashLookupVideoEntry,
  type SegmentVoteType,
  type SponsorActionType,
  type SponsorBlockResult,
  type SponsorBlockUserInfo,
  type SponsorCategory,
  type SponsorSegment,
  type SponsorSegmentSubmission,
} from './types';

export const HASH_PREFIX_LENGTH = 4;
export const DEFAULT_REQUEST_TIMEOUT_MS = 8000;
export const ANONYMOUS_USER_ID_LENGTH = 36;

const VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{6,32}$/;
const UUID_PATTERN = /^[a-fA-F0-9_-]{8,128}$/;
const USER_ID_PATTERN = /^[a-zA-Z0-9_-]{30,64}$/;
const HEX_CHARS = 'abcdef0123456789';

export interface SponsorBlockApiClientOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly cache?: SponsorBlockCache;
  readonly cacheOptions?: SponsorBlockCacheOptions;
  readonly timeoutMs?: number;
  readonly trackViews?: boolean;
  readonly userAgent?: string;
}

export interface FetchSegmentsOptions {
  readonly categories?: readonly SponsorCategory[];
  readonly actionTypes?: readonly SponsorActionType[];
  readonly signal?: AbortSignal;
  readonly bypassCache?: boolean;
}

/**
 * Strictly validates that a SponsorBlock server base URL uses HTTPS, has no embedded credentials,
 * and returns a normalized origin + optional base path without trailing slash.
 */
export function validateBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('SponsorBlock base URL must not be empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('SponsorBlock base URL is not a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('SponsorBlock base URL must use HTTPS.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('SponsorBlock base URL must not contain credentials.');
  }

  if (!parsed.hostname) {
    throw new Error('SponsorBlock base URL must include a hostname.');
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

export function isValidVideoId(videoId: string): boolean {
  return typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId);
}

export function isValidSegmentUuid(uuid: string): boolean {
  return typeof uuid === 'string' && UUID_PATTERN.test(uuid);
}

export function isValidUserId(userId: string): boolean {
  return typeof userId === 'string' && USER_ID_PATTERN.test(userId);
}

/**
 * Generates a cryptographically strong 36-character anonymous local userID
 * using crypto.getRandomValues.
 */
export function generateAnonymousUserId(length = ANONYMOUS_USER_ID_LENGTH): string {
  const targetLen = Math.max(30, Math.min(64, Math.floor(length)));
  const bytes = new Uint8Array(targetLen);
  crypto.getRandomValues(bytes);

  let out = '';
  for (let i = 0; i < targetLen; i += 1) {
    const byte = bytes[i] ?? 0;
    out += HEX_CHARS[byte & 0x0f] ?? '0';
  }
  return out;
}

/**
 * Computes full lowercase hex SHA-256 digest of a string using Web Crypto API.
 */
export async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes the k-anonymity SHA-256 prefix (default first 4 hex chars) of a YouTube videoId.
 */
export async function computeVideoIdHashPrefix(
  videoId: string,
  prefixLength = HASH_PREFIX_LENGTH,
): Promise<{ readonly hash: string; readonly prefix: string }> {
  if (!isValidVideoId(videoId)) {
    throw new Error(`Invalid videoId format: "${videoId}"`);
  }
  const safeLen = Math.max(4, Math.min(8, Math.floor(prefixLength)));
  const hash = await sha256Hex(videoId);
  return {
    hash,
    prefix: hash.slice(0, safeLen),
  };
}

/**
 * Runtime-validates and sanitizes a single SponsorBlock segment object from an untrusted API payload.
 */
export function validateSegment(raw: unknown, videoID?: string): SponsorSegment | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const rec = raw as Record<string, unknown>;
  const uuidRaw = typeof rec.UUID === 'string' ? rec.UUID : rec.uuid;
  if (typeof uuidRaw !== 'string' || !isValidSegmentUuid(uuidRaw)) {
    return null;
  }

  if (!isSponsorCategory(rec.category)) {
    return null;
  }

  const actionType = rec.actionType === undefined ? 'skip' : rec.actionType;
  if (!isSponsorActionType(actionType)) {
    return null;
  }

  if (!Array.isArray(rec.segment) || rec.segment.length !== 2) {
    return null;
  }

  const start = Number(rec.segment[0]);
  const end = Number(rec.segment[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < 0) {
    return null;
  }

  if (end < start) {
    return null;
  }

  const votesNum = rec.votes === undefined ? 0 : Number(rec.votes);
  const votes = Number.isFinite(votesNum) ? Math.trunc(votesNum) : 0;

  const locked = rec.locked === 1 || rec.locked === true ? 1 : 0;

  const durationNum = rec.videoDuration === undefined ? 0 : Number(rec.videoDuration);
  const videoDuration = Number.isFinite(durationNum) && durationNum >= 0 ? durationNum : 0;

  const description =
    typeof rec.description === 'string' && rec.description.length > 0
      ? rec.description.slice(0, 200)
      : undefined;

  return {
    UUID: uuidRaw,
    category: rec.category,
    actionType,
    segment: [start, end],
    votes,
    locked,
    videoDuration,
    ...(description !== undefined ? { description } : {}),
    ...(videoID !== undefined ? { videoID } : {}),
  };
}

/**
 * Validates the k-anonymity hash-prefix response array and filters strictly for the exact videoId.
 */
export function parseHashLookupResponse(
  raw: unknown,
  targetVideoId: string,
): SponsorSegment[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const matched: SponsorSegment[] = [];
  const seenUuids = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<HashLookupVideoEntry> & Record<string, unknown>;
    if (entry.videoID !== targetVideoId) continue;
    if (!Array.isArray(entry.segments)) continue;

    for (const rawSeg of entry.segments) {
      const seg = validateSegment(rawSeg, targetVideoId);
      if (seg && !seenUuids.has(seg.UUID)) {
        seenUuids.add(seg.UUID);
        matched.push(seg);
      }
    }
  }

  matched.sort((a, b) => {
    if (a.segment[0] !== b.segment[0]) return a.segment[0] - b.segment[0];
    return a.segment[1] - b.segment[1];
  });

  return matched;
}

export function validateUserInfo(raw: unknown, fallbackUserId = ''): SponsorBlockUserInfo | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const rec = raw as Record<string, unknown>;
  const userID = typeof rec.userID === 'string' ? rec.userID : fallbackUserId;
  const userName = typeof rec.userName === 'string' ? rec.userName.slice(0, 100) : '';

  const safeNum = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  return {
    userID,
    userName,
    minutesSaved: safeNum(rec.minutesSaved),
    segmentCount: Math.max(0, Math.trunc(safeNum(rec.segmentCount))),
    ignoredSegmentCount: Math.max(0, Math.trunc(safeNum(rec.ignoredSegmentCount))),
    viewCount: Math.max(0, Math.trunc(safeNum(rec.viewCount))),
    ignoredViewCount: Math.max(0, Math.trunc(safeNum(rec.ignoredViewCount))),
    warnings: Math.max(0, Math.trunc(safeNum(rec.warnings))),
    reputation: safeNum(rec.reputation),
    vip: Boolean(rec.vip),
  };
}

export function validateSubmissionInput(
  input: SponsorSegmentSubmission,
  videoDuration: number,
): string | null {
  if (!isSponsorCategory(input.category)) {
    return 'Invalid segment category.';
  }
  if (!isSponsorActionType(input.actionType)) {
    return 'Invalid segment action type.';
  }

  if (input.actionType === 'full') {
    return null;
  }

  const [startTime, endTime] = input.segment;

  if (!Number.isFinite(startTime) || startTime < 0) {
    return 'Start time must be a non-negative number.';
  }

  if (input.actionType === 'poi') {
    if (videoDuration > 0 && startTime > videoDuration + 1) {
      return 'Highlight timestamp exceeds video duration.';
    }
    return null;
  }

  if (!Number.isFinite(endTime) || endTime <= startTime) {
    return 'End time must be greater than start time.';
  }

  if (endTime - startTime < 0.25) {
    return 'Segment must be at least 0.25 seconds long.';
  }

  if (videoDuration > 0 && endTime > videoDuration + 1) {
    return 'End time exceeds video duration.';
  }

  return null;
}

export class SponsorBlockApiClient {
  private baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  public readonly cache: SponsorBlockCache;
  private readonly timeoutMs: number;
  private trackViews: boolean;
  private readonly userAgent: string;

  constructor(options: SponsorBlockApiClientOptions = {}) {
    this.baseUrl = validateBaseUrl(options.baseUrl ?? DEFAULT_SPONSORBLOCK_API_URL);
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.cache = options.cache ?? new SponsorBlockCache(options.cacheOptions);
    this.timeoutMs = Math.max(500, options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    this.trackViews = options.trackViews ?? false;
    this.userAgent = options.userAgent ?? 'YTPP-Firefox-MV3/1.0';
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBaseUrl(url: string): void {
    const validated = validateBaseUrl(url);
    if (validated !== this.baseUrl) {
      this.baseUrl = validated;
      this.cache.clear();
    }
  }

  setTrackViews(enabled: boolean): void {
    this.trackViews = enabled;
  }

  /**
   * Privacy-preserving k-anonymity lookup.
   * Sends ONLY the first 4 hex chars of SHA-256(videoId) to GET /api/skipSegments/{hashPrefix}.
   * Plaintext videoId NEVER appears in the request URL, headers, or body.
   */
  async getSegments(
    videoId: string,
    options: FetchSegmentsOptions = {},
  ): Promise<SponsorBlockResult<SponsorSegment[]>> {
    if (!isValidVideoId(videoId)) {
      return { ok: false, error: 'Invalid YouTube video ID.' };
    }

    const categories = (
      options.categories && options.categories.length > 0
        ? options.categories
        : SPONSORBLOCK_CATEGORIES
    ).filter(isSponsorCategory);

    const actionTypes = (
      options.actionTypes && options.actionTypes.length > 0
        ? options.actionTypes
        : SPONSORBLOCK_ACTION_TYPES
    ).filter(isSponsorActionType);

    const sortedCats = [...new Set(categories)].sort();
    const sortedActions = [...new Set(actionTypes)].sort();
    const cacheKey = `${videoId}:${sortedCats.join(',')}:${sortedActions.join(',')}`;

    if (options.bypassCache) {
      this.cache.invalidate(cacheKey);
    }

    try {
      const segments = await this.cache.getOrFetch(cacheKey, async () => {
        const { prefix } = await computeVideoIdHashPrefix(videoId, HASH_PREFIX_LENGTH);

        const params = new URLSearchParams();
        params.set('categories', JSON.stringify(sortedCats));
        params.set('actionTypes', JSON.stringify(sortedActions));
        params.set('service', 'YouTube');

        const url = `${this.baseUrl}/api/skipSegments/${prefix}?${params.toString()}`;
        const response = await this.fetchWithTimeout(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'X-Ext-User-Agent': this.userAgent,
          },
          signal: options.signal,
        });

        if (response.status === 404) {
          // 404 means no segments exist for any video with this hash prefix - cache briefly.
          return { segments: [], negative: true };
        }

        if (!response.ok) {
          throw new HttpStatusError(
            `SponsorBlock API returned HTTP ${response.status}`,
            response.status,
          );
        }

        const payload: unknown = await response.json();
        const filtered = parseHashLookupResponse(payload, videoId);
        return { segments: filtered, negative: filtered.length === 0 };
      });

      return { ok: true, data: segments };
    } catch (err) {
      return this.formatError(err);
    }
  }

  /**
   * Submits one or more segments to POST /api/skipSegments.
   */
  async submitSegments(
    videoId: string,
    segments: readonly SponsorSegmentSubmission[],
    userId: string,
    videoDuration: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<SponsorBlockResult<SponsorSegment[]>> {
    if (!isValidVideoId(videoId)) {
      return { ok: false, error: 'Invalid YouTube video ID.' };
    }
    if (!isValidUserId(userId)) {
      return {
        ok: false,
        error: 'Invalid SponsorBlock user ID (must be 30-64 alphanumeric chars).',
      };
    }
    if (!Array.isArray(segments) || segments.length === 0) {
      return { ok: false, error: 'At least one segment is required.' };
    }

    const normalizedSegments = [];
    for (const seg of segments) {
      const validationError = validateSubmissionInput(seg, videoDuration);
      if (validationError) {
        return { ok: false, error: validationError };
      }

      const start = seg.actionType === 'full' ? 0 : seg.segment[0];
      const end =
        seg.actionType === 'full'
          ? 0
          : seg.actionType === 'poi'
            ? seg.segment[0]
            : seg.segment[1];

      normalizedSegments.push({
        segment: [Number(start.toFixed(3)), Number(end.toFixed(3))],
        category: seg.category,
        actionType: seg.actionType,
        ...(seg.description ? { description: seg.description.slice(0, 200) } : {}),
      });
    }

    try {
      const url = `${this.baseUrl}/api/skipSegments`;
      const response = await this.fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Ext-User-Agent': this.userAgent,
        },
        body: JSON.stringify({
          videoID: videoId,
          userID: userId,
          service: 'YouTube',
          videoDuration: Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : 0,
          userAgent: this.userAgent,
          segments: normalizedSegments,
        }),
        signal: options.signal,
      });

      if (!response.ok) {
        const message = await this.readErrorBody(response);
        return {
          ok: false,
          error: message || `Failed to submit segment (HTTP ${response.status}).`,
          status: response.status,
        };
      }

      // Invalidate cached entries for this video so newly submitted segments appear immediately.
      this.cache.invalidateByVideoId(videoId);

      let parsed: SponsorSegment[] = [];
      try {
        const json: unknown = await response.json();
        if (Array.isArray(json)) {
          parsed = json
            .map((item) => validateSegment(item, videoId))
            .filter((item): item is SponsorSegment => item !== null);
        }
      } catch {
        // Some servers return plain text "OK" on 200.
      }

      return { ok: true, data: parsed };
    } catch (err) {
      return this.formatError(err);
    }
  }

  /**
   * Votes on an existing segment via POST /api/voteOnSponsorTime.
   * type: 0 = downvote, 1 = upvote, 20 = undo vote.
   */
  async voteOnSegment(
    uuid: string,
    userId: string,
    type: SegmentVoteType,
    category?: SponsorCategory,
    options: { signal?: AbortSignal } = {},
  ): Promise<SponsorBlockResult<true>> {
    if (!isValidSegmentUuid(uuid)) {
      return { ok: false, error: 'Invalid segment UUID.' };
    }
    if (!isValidUserId(userId)) {
      return { ok: false, error: 'Invalid SponsorBlock user ID.' };
    }
    if (type !== 0 && type !== 1 && type !== 20) {
      return { ok: false, error: 'Vote type must be 0 (downvote), 1 (upvote), or 20 (undo).' };
    }
    if (category !== undefined && !isSponsorCategory(category)) {
      return { ok: false, error: 'Invalid category.' };
    }

    const params = new URLSearchParams();
    params.set('UUID', uuid);
    params.set('userID', userId);
    if (category) {
      params.set('category', category);
    } else {
      params.set('type', String(type));
    }

    try {
      const url = `${this.baseUrl}/api/voteOnSponsorTime?${params.toString()}`;
      const response = await this.fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'X-Ext-User-Agent': this.userAgent,
        },
        signal: options.signal,
      });

      if (!response.ok) {
        const message = await this.readErrorBody(response);
        return {
          ok: false,
          error: message || `Vote failed (HTTP ${response.status}).`,
          status: response.status,
        };
      }

      return { ok: true, data: true };
    } catch (err) {
      return this.formatError(err);
    }
  }

  /**
   * Marks a segment as viewed via POST /api/viewedVideoSponsorTime.
   * Respects privacy setting: no-ops and returns ok:true, data:false when trackViews is disabled.
   */
  async markSegmentViewed(
    uuid: string,
    options: { forceEnabled?: boolean; signal?: AbortSignal } = {},
  ): Promise<SponsorBlockResult<boolean>> {
    const enabled = options.forceEnabled ?? this.trackViews;
    if (!enabled) {
      return { ok: true, data: false };
    }

    if (!isValidSegmentUuid(uuid)) {
      return { ok: false, error: 'Invalid segment UUID.' };
    }

    try {
      const params = new URLSearchParams({ UUID: uuid });
      const url = `${this.baseUrl}/api/viewedVideoSponsorTime?${params.toString()}`;
      const response = await this.fetchWithTimeout(url, {
        method: 'POST',
        headers: {
          'X-Ext-User-Agent': this.userAgent,
        },
        signal: options.signal,
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `Failed to record segment view (HTTP ${response.status}).`,
          status: response.status,
        };
      }

      return { ok: true, data: true };
    } catch (err) {
      return this.formatError(err);
    }
  }

  /**
   * Fetches user statistics via GET /api/userInfo using hashed publicUserID.
   */
  async getUserInfo(
    userId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<SponsorBlockResult<SponsorBlockUserInfo>> {
    if (!isValidUserId(userId)) {
      return { ok: false, error: 'Invalid SponsorBlock user ID.' };
    }

    try {
      const publicId = await sha256Hex(userId);
      const params = new URLSearchParams({ publicUserID: publicId });
      const url = `${this.baseUrl}/api/userInfo?${params.toString()}`;
      const response = await this.fetchWithTimeout(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Ext-User-Agent': this.userAgent,
        },
        signal: options.signal,
      });

      if (!response.ok) {
        return {
          ok: false,
          error: `Failed to fetch user info (HTTP ${response.status}).`,
          status: response.status,
        };
      }

      const payload: unknown = await response.json();
      const validated = validateUserInfo(payload, publicId);
      if (!validated) {
        return { ok: false, error: 'Malformed userInfo response from SponsorBlock.' };
      }

      return { ok: true, data: validated };
    } catch (err) {
      return this.formatError(err);
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const externalSignal = init.signal;

    const onExternalAbort = (): void => {
      controller.abort(externalSignal?.reason);
    };

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      controller.abort(new Error('Request timed out'));
    }, this.timeoutMs);

    try {
      return await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  private async readErrorBody(response: Response): Promise<string> {
    try {
      const text = await response.text();
      return text.trim().slice(0, 240);
    } catch {
      return '';
    }
  }

  private formatError(err: unknown): { ok: false; error: string; status?: number } {
    if (err instanceof HttpStatusError) {
      return { ok: false, error: err.message, status: err.status };
    }
    if (err instanceof Error) {
      if (err.name === 'AbortError') {
        return { ok: false, error: 'Request aborted or timed out.' };
      }
      return { ok: false, error: err.message || 'Network request failed.' };
    }
    return { ok: false, error: 'Unexpected SponsorBlock API error.' };
  }
}

class HttpStatusError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}
