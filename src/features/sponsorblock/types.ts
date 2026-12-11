/**
 * Re-exports shared SponsorBlock contracts and defines feature-local runtime types.
 */
export type {
  CategorySkipPolicy,
  SponsorActionType,
  SponsorBlockSettings,
  SponsorBlockStats,
  SponsorBlockUserInfo,
  SponsorCategory,
  SponsorSegment,
  SponsorSegmentSubmission,
} from '@shared/types';

import type {
  SponsorActionType,
  SponsorCategory,
  SponsorSegment,
} from '@shared/types';

export const SPONSORBLOCK_CATEGORIES = [
  'sponsor',
  'selfpromo',
  'interaction',
  'intro',
  'outro',
  'preview',
  'filler',
  'music_offtopic',
  'exclusive_access',
  'poi_highlight',
  'chapter',
] as const satisfies readonly SponsorCategory[];

export const SPONSORBLOCK_ACTION_TYPES = [
  'skip',
  'mute',
  'full',
  'poi',
  'chapter',
] as const satisfies readonly SponsorActionType[];

export type SegmentVoteType = 0 | 1 | 20;

export interface HashLookupVideoEntry {
  readonly videoID: string;
  readonly hash: string;
  readonly segments: readonly SponsorSegment[];
}

export interface SponsorBlockChannelRef {
  readonly channelId?: string;
  readonly channelHandle?: string;
  readonly channelName?: string;
}

export interface SkipEventPayload {
  readonly videoId: string;
  readonly segment: SponsorSegment;
  readonly skippedSeconds: number;
  readonly automatic: boolean;
  readonly timestamp: number;
}

export interface MuteEventPayload {
  readonly videoId: string;
  readonly segment: SponsorSegment | null;
  readonly mutedByEngine: boolean;
}

export interface FullVideoLabel {
  readonly UUID: string;
  readonly category: SponsorCategory;
  readonly votes: number;
  readonly locked: number;
}

export interface SponsorBlockOkResult<T> {
  readonly ok: true;
  readonly data: T;
}

export interface SponsorBlockErrorResult {
  readonly ok: false;
  readonly error: string;
  readonly status?: number;
}

export type SponsorBlockResult<T> = SponsorBlockOkResult<T> | SponsorBlockErrorResult;
