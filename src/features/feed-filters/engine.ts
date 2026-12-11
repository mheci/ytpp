/**
 * Pure Feed Content Filter Evaluator.
 * Zero DOM dependencies, zero eval/innerHTML, ReDoS-safe keyword matching.
 */

import type { BlockedChannelEntry, FeedFilterSettings } from '../../shared/types.js';

export const WATCHED_PROGRESS_THRESHOLD = 85;
const MAX_REGEX_PATTERN_LEN = 120;
const MAX_TITLE_SCAN_LEN = 500;

export interface FeedCardMeta {
  title: string;
  channelName: string;
  channelHandle: string;
  channelId: string;
  viewCount: number | null;
  ageDays: number | null;
  badgeTexts: string[];
  isLive: boolean;
  isPremiere: boolean;
  isMix: boolean;
  isAutoDubbed: boolean;
  watchedPercent: number | null;
}

export type FeedFilterAction = 'show' | 'hide' | 'dim';

export interface FeedFilterDecision {
  action: FeedFilterAction;
  reason: string | null;
}

const AUTO_DUBBED_PHRASES: ReadonlyArray<string> = [
  'auto-dubbed',
  'auto dubbed',
  '자동 더빙',
  '自动配音',
  '自動配音',
  '自動吹替',
  '自動吹き替え',
  'doblado automáticamente',
  'doblaje automático',
  'doublage automatique',
  'doublé automatiquement',
  'automatisch synchronisiert',
  'dublado automaticamente',
  'doppiato automaticamente',
  'автоматический дубляж',
  'ऑटो-डब',
];

const SUFFIX_MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  m: 1_000_000,
  b: 1_000_000_000,
};

/**
 * Parses YouTube view-count strings such as:
 * "1.2K views", "450 views", "3.4M views", "1.1B views", "No views", "12,345 views".
 */
export function parseViewCount(text: string): number | null {
  if (typeof text !== 'string') {
    return null;
  }
  const normalized = text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }

  if (/^no\s+views?$/i.test(normalized)) {
    return 0;
  }

  // Match e.g. "1.2K views", "12,345 views", "450 view", "3.4M watching", "1.1B views"
  const match = normalized.match(
    /^(\d{1,3}(?:[,\s]\d{3})+|\d+(?:\.\d+)?)\s*([kmb])?\s*(?:views?|watching(?:\s+now)?)$/i,
  );
  if (!match || !match[1]) {
    return null;
  }

  const rawNum = match[1].replace(/[,\s]/g, '');
  const base = Number.parseFloat(rawNum);
  if (!Number.isFinite(base) || base < 0) {
    return null;
  }

  const suffix = match[2]?.toLowerCase();
  const mult = suffix ? (SUFFIX_MULTIPLIERS[suffix] ?? 1) : 1;
  return Math.round(base * mult);
}

/**
 * Parses YouTube relative age strings into approximate days:
 * "2 hours ago", "3 days ago", "2 weeks ago", "6 months ago", "2 years ago",
 * "Streamed 4 days ago", "Premiered 12 hours ago".
 */
export function parseRelativeAgeDays(text: string): number | null {
  if (typeof text !== 'string') {
    return null;
  }
  const normalized = text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }

  if (/^(?:just\s+now|moments?\s+ago)$/i.test(normalized)) {
    return 0;
  }

  const match = normalized.match(
    /(?:^(?:streamed|premiered|updated)?\s*)(\d+(?:\.\d+)?)\s+(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\s+ago$/i,
  );
  if (!match || !match[1] || !match[2]) {
    return null;
  }

  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }

  const unit = match[2].toLowerCase();
  if (unit.startsWith('sec')) {
    return value / 86400;
  }
  if (unit.startsWith('min')) {
    return value / 1440;
  }
  if (unit.startsWith('hour') || unit.startsWith('hr')) {
    return value / 24;
  }
  if (unit.startsWith('day')) {
    return value;
  }
  if (unit.startsWith('week')) {
    return value * 7;
  }
  if (unit.startsWith('month')) {
    return value * 30;
  }
  if (unit.startsWith('year')) {
    return value * 365;
  }
  return null;
}

function normalizeToken(value: string | undefined | null): string {
  if (!value) {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function stripLeadingAt(value: string): string {
  return value.startsWith('@') ? value.slice(1) : value;
}

/**
 * Checks whether a card's channel matches any active (non-expired) blocked channel entry.
 * Supports case-insensitive matching against `@handle`, channel name, or channel ID.
 * Entries with `snoozeUntil <= nowMs` are treated as expired and no longer block.
 */
export function isChannelBlocked(
  channelName: string,
  channelHandle: string,
  blockedChannels: ReadonlyArray<BlockedChannelEntry>,
  nowMs: number = Date.now(),
  channelId = '',
): boolean {
  if (!blockedChannels || blockedChannels.length === 0) {
    return false;
  }

  const normName = normalizeToken(channelName);
  const normHandle = normalizeToken(channelHandle);
  const normHandleBare = stripLeadingAt(normHandle);
  const normId = normalizeToken(channelId);

  if (!normName && !normHandle && !normId) {
    return false;
  }

  for (const entry of blockedChannels) {
    if (!entry || typeof entry.identifier !== 'string') {
      continue;
    }

    // Expired snooze no longer blocks
    if (
      typeof entry.snoozeUntil === 'number' &&
      Number.isFinite(entry.snoozeUntil) &&
      nowMs >= entry.snoozeUntil
    ) {
      continue;
    }

    const target = normalizeToken(entry.identifier);
    if (!target) {
      continue;
    }
    const targetBare = stripLeadingAt(target);

    if (normHandle && (target === normHandle || targetBare === normHandleBare)) {
      return true;
    }
    if (normId && target === normId) {
      return true;
    }
    if (normName && (target === normName || (target.startsWith('@') && targetBare === normName))) {
      return true;
    }

    // Also match optional label when identifier is a channel ID (e.g. UC...)
    if (entry.label) {
      const normLabel = normalizeToken(entry.label);
      if (normLabel && normName && normLabel === normName) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Detects unsafe/catastrophic regex patterns (ReDoS guard).
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_REGEX_PATTERN_LEN) {
    return false;
  }
  // Reject backreferences and lookarounds
  if (/\\[1-9]/.test(pattern) || /\(\?[=!<]/.test(pattern)) {
    return false;
  }
  // Reject repeated quantifiers like ++, **, *+, {1,5}+
  if (/[+*?]\s*[+*?{]|\{\d+,?\d*\}\s*[+*?{]/.test(pattern)) {
    return false;
  }
  // Reject nested quantifiers inside capturing/non-capturing groups, e.g. (a+)+, (a|aa)+, (.*a)+
  let depth = 0;
  const groupHasQuantifierOrAlt: boolean[] = [];
  let escaped = false;
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === ']') {
      inCharClass = false;
      continue;
    }
    if (inCharClass) {
      continue;
    }

    if (ch === '(') {
      depth += 1;
      if (depth > 4) {
        return false;
      }
      groupHasQuantifierOrAlt.push(false);
    } else if (ch === ')') {
      const hadInner = groupHasQuantifierOrAlt.pop() ?? false;
      depth = Math.max(0, depth - 1);
      const next = pattern[i + 1];
      const quantifiedGroup =
        next === '+' || next === '*' || next === '?' || next === '{';
      if (quantifiedGroup && hadInner) {
        return false;
      }
      if (quantifiedGroup && groupHasQuantifierOrAlt.length > 0) {
        groupHasQuantifierOrAlt[groupHasQuantifierOrAlt.length - 1] = true;
      }
    } else if (
      (ch === '+' || ch === '*' || ch === '{' || ch === '|') &&
      groupHasQuantifierOrAlt.length > 0
    ) {
      for (let g = 0; g < groupHasQuantifierOrAlt.length; g++) {
        groupHasQuantifierOrAlt[g] = true;
      }
    }
  }

  return true;
}

/**
 * Matches a video title against blocked keywords.
 * Supports case-insensitive substring matching and ReDoS-guarded `/pattern/i` syntax.
 */
export function matchesBlockedKeyword(
  title: string,
  blockedKeywords: ReadonlyArray<string>,
): boolean {
  if (!title || !blockedKeywords || blockedKeywords.length === 0) {
    return false;
  }

  const boundedTitle = title.slice(0, MAX_TITLE_SCAN_LEN);
  const lowerTitle = boundedTitle.toLowerCase();

  for (const rawKeyword of blockedKeywords) {
    if (typeof rawKeyword !== 'string') {
      continue;
    }
    const keyword = rawKeyword.trim();
    if (!keyword) {
      continue;
    }

    // Optional /pattern/flags syntax
    const regexMatch = keyword.match(/^\/(.+)\/([iu]*)$/);
    if (regexMatch && regexMatch[1]) {
      const pattern = regexMatch[1];
      const flags = regexMatch[2] ?? '';
      if (!isSafeRegexPattern(pattern)) {
        continue;
      }
      try {
        const re = new RegExp(pattern, flags);
        if (re.test(boundedTitle)) {
          return true;
        }
      } catch {
        // Invalid regex safely ignored
      }
      continue;
    }

    if (lowerTitle.includes(keyword.toLowerCase())) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether any badge/metadata text indicates a YouTube Auto-Dubbed card
 * across multiple UI languages.
 */
export function isAutoDubbedCardText(badgeTexts: ReadonlyArray<string>): boolean {
  if (!badgeTexts || badgeTexts.length === 0) {
    return false;
  }

  for (const raw of badgeTexts) {
    if (typeof raw !== 'string') {
      continue;
    }
    const norm = raw.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!norm) {
      continue;
    }
    for (const phrase of AUTO_DUBBED_PHRASES) {
      if (norm.includes(phrase)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Fast-path check indicating whether any feed filter rule is currently active.
 */
export function hasActiveFeedFilters(
  settings: FeedFilterSettings,
  nowMs: number = Date.now(),
): boolean {
  if (!settings.enabled) {
    return false;
  }
  if (
    settings.hideAutoDubbedCards ||
    settings.hideLiveStreams ||
    settings.hidePremieres ||
    settings.hideMixes ||
    settings.hideWatchedCards ||
    settings.dimWatchedCards ||
    settings.minViews > 0 ||
    settings.maxAgeDays > 0
  ) {
    return true;
  }
  if (settings.blockedKeywords.some((k) => typeof k === 'string' && k.trim().length > 0)) {
    return true;
  }
  return settings.blockedChannels.some(
    (c) =>
      typeof c.identifier === 'string' &&
      c.identifier.trim().length > 0 &&
      !(typeof c.snoozeUntil === 'number' && Number.isFinite(c.snoozeUntil) && nowMs >= c.snoozeUntil),
  );
}

/**
 * Evaluates a single feed card against all active `FeedFilterSettings` rules.
 */
export function evaluateFeedCard(
  cardMeta: FeedCardMeta,
  settings: FeedFilterSettings,
  nowMs: number = Date.now(),
): FeedFilterDecision {
  if (!settings.enabled) {
    return { action: 'show', reason: null };
  }

  if (
    isChannelBlocked(
      cardMeta.channelName,
      cardMeta.channelHandle,
      settings.blockedChannels,
      nowMs,
      cardMeta.channelId,
    )
  ) {
    return { action: 'hide', reason: 'blocked-channel' };
  }

  if (matchesBlockedKeyword(cardMeta.title, settings.blockedKeywords)) {
    return { action: 'hide', reason: 'blocked-keyword' };
  }

  if (
    settings.hideAutoDubbedCards &&
    (cardMeta.isAutoDubbed || isAutoDubbedCardText(cardMeta.badgeTexts))
  ) {
    return { action: 'hide', reason: 'auto-dubbed' };
  }

  if (settings.hideLiveStreams && cardMeta.isLive) {
    return { action: 'hide', reason: 'live-stream' };
  }

  if (settings.hidePremieres && cardMeta.isPremiere) {
    return { action: 'hide', reason: 'premiere' };
  }

  if (settings.hideMixes && cardMeta.isMix) {
    return { action: 'hide', reason: 'mix' };
  }

  const isWatched =
    cardMeta.watchedPercent !== null &&
    Number.isFinite(cardMeta.watchedPercent) &&
    cardMeta.watchedPercent >= WATCHED_PROGRESS_THRESHOLD;

  if (settings.hideWatchedCards && isWatched) {
    return { action: 'hide', reason: 'watched' };
  }

  if (
    settings.minViews > 0 &&
    !cardMeta.isLive &&
    cardMeta.viewCount !== null &&
    cardMeta.viewCount < settings.minViews
  ) {
    return { action: 'hide', reason: 'min-views' };
  }

  if (
    settings.maxAgeDays > 0 &&
    cardMeta.ageDays !== null &&
    cardMeta.ageDays > settings.maxAgeDays
  ) {
    return { action: 'hide', reason: 'max-age' };
  }

  if (settings.dimWatchedCards && isWatched) {
    return { action: 'dim', reason: 'watched' };
  }

  return { action: 'show', reason: null };
}
