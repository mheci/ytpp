/**
 * Pure Logic Core for YTPP v1.2.0 Playback Guards:
 * - Block Stable Volume (DRC)
 * - Block Ambient Mode (Cinematic Lighting)
 * - Block Voice Boost
 * - Block Auto-Dubbed Videos (Force Original Audio Track)
 *
 * Zero DOM/browser runtime dependencies - safe for MAIN-world and ISOLATED-world bundles.
 */

import type { PlaybackGuardsSettings } from '@shared/types';

export type { PlaybackGuardsSettings };

export const DEFAULT_PLAYBACK_GUARDS_LOCAL: PlaybackGuardsSettings = {
  disableStableVolume: false,
  disableAmbientMode: false,
  disableVoiceBoost: false,
  blockAutoDubbed: false,
  showGuardToast: true,
};

/**
 * Returns true if at least one of the 4 playback guards is enabled.
 */
export function hasAnyPlaybackGuardEnabled(
  guards: PlaybackGuardsSettings | null | undefined,
): boolean {
  if (!guards) return false;
  return Boolean(
    guards.disableStableVolume ||
      guards.disableAmbientMode ||
      guards.disableVoiceBoost ||
      guards.blockAutoDubbed,
  );
}

export const YTPP_GUARD_EVENT = 'ytpp:guard-event';
export const YTPP_AMBIENT_STYLE_ID = 'ytpp-ambient-guard';

export const YT_AMBIENT_GUARD_CSS =
  '#cinematics, #cinematics-container, .ytp-cinematic-lighting { display: none !important; opacity: 0 !important; pointer-events: none !important; }';

export const YT_GUARD_STORAGE_KEYS = {
  stableVolume: 'yt-player-drc',
  ambientMode: 'yt-player-cinematic-lighting',
  voiceBoost: 'yt-player-voice-boost',
  voiceBoostEnabled: 'yt-player-voice-boost-enabled',
  autonav: 'yt-player-autonav',
} as const;

export interface ExtractedAudioTrackMeta {
  id: string;
  name: string;
  languageCode: string;
  isDefault: boolean;
  isAutoDubbed: boolean;
  isOriginal: boolean;
  isDrc: boolean;
  xtags: string;
}

export interface PreferredAudioTrackSelection<T> {
  track: T;
  reason: 'auto-dubbed' | 'drc';
  meta: ExtractedAudioTrackMeta;
}

export interface GuardNotificationPayload {
  kind: 'auto-dubbed-switched' | 'drc-switched';
  fromTrackName: string | null;
  toTrackName: string | null;
}

const AUTO_DUBBED_NAME_RE =
  /auto[- ]?dubbed|자동\s*더빙|自动配音|自動吹替|doblado\s+automáticamente|doublage\s+automatique|automatisch\s+synchronisiert|dublado\s+automaticamente|doppiaggio\s+automatico|автоматический\s+дубляж/i;

const AUTO_DUBBED_TAG_RE = /dubbed-auto|acont=dubbed-auto|auto-dubbed/i;

const ORIGINAL_NAME_RE =
  /\boriginal\b|원본|原声|オリジナル|originale|origineel|оригинал/i;

const ORIGINAL_TAG_RE = /acont=original/i;

const ORIGINAL_ID_SUFFIX_RE = /\.4(?:$|[&;:])/i;

const DRC_TAG_RE = /(?:^|[&:;])drc=1(?:$|[&:;])|acont=drc|\bdrc\b/i;

const MENU_MATCHERS: Record<'stableVolume' | 'ambientMode' | 'voiceBoost', RegExp> = {
  stableVolume: /\bstable\s+volume\b|볼륨\s*일정|稳定音量|安定した音量/i,
  ambientMode: /\bambient\s+mode\b|주변\s*모드|环境光模式|アンビエント\s*モード/i,
  voiceBoost: /\bvoice\s+boost\b|음성\s*증폭|语音增强|ボイス\s*ブースト/i,
};

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Build YouTube's standard `yt-player-*` localStorage envelope `{ data, expiration, creation }`.
 */
export function buildDisabledYtStorageValue(
  data: 'false' | false,
  nowMs: number = Date.now(),
): string {
  return JSON.stringify({
    data,
    expiration: nowMs + THIRTY_DAYS_MS,
    creation: nowMs,
  });
}

/**
 * Write pre-boot `yt-player-*` localStorage flags for all enabled playback guards.
 * Returns the list of storage keys written.
 */
export function applyYtPlayerStorageGuards(
  storage: Pick<Storage, 'setItem'>,
  guards: PlaybackGuardsSettings,
  nowMs: number = Date.now(),
): string[] {
  const written: string[] = [];

  if (guards.disableStableVolume) {
    try {
      storage.setItem(YT_GUARD_STORAGE_KEYS.stableVolume, buildDisabledYtStorageValue('false', nowMs));
      written.push(YT_GUARD_STORAGE_KEYS.stableVolume);
    } catch {
      // Ignore storage write errors
    }
  }

  if (guards.disableAmbientMode) {
    try {
      storage.setItem(YT_GUARD_STORAGE_KEYS.ambientMode, buildDisabledYtStorageValue(false, nowMs));
      written.push(YT_GUARD_STORAGE_KEYS.ambientMode);
    } catch {
      // Ignore storage write errors
    }
  }

  if (guards.disableVoiceBoost) {
    try {
      storage.setItem(YT_GUARD_STORAGE_KEYS.voiceBoost, buildDisabledYtStorageValue('false', nowMs));
      written.push(YT_GUARD_STORAGE_KEYS.voiceBoost);
      storage.setItem(
        YT_GUARD_STORAGE_KEYS.voiceBoostEnabled,
        buildDisabledYtStorageValue(false, nowMs),
      );
      written.push(YT_GUARD_STORAGE_KEYS.voiceBoostEnabled);
    } catch {
      // Ignore storage write errors
    }
  }

  return written;
}

/**
 * Write pre-boot `yt-player-autonav` localStorage flag when `disableAutoplay` is enabled.
 */
export function applyYtAutonavStorageGuard(
  storage: Pick<Storage, 'setItem'>,
  disableAutoplay: boolean,
  nowMs: number = Date.now(),
): boolean {
  if (!disableAutoplay) return false;
  try {
    storage.setItem(YT_GUARD_STORAGE_KEYS.autonav, buildDisabledYtStorageValue('false', nowMs));
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely extract a string from plain string or YouTube formatted `{ simpleText }` / `{ runs }` shapes.
 */
function extractStringValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (typeof obj.simpleText === 'string') return obj.simpleText.trim();
    if (Array.isArray(obj.runs)) {
      const joined = obj.runs
        .map((r) => (r && typeof r === 'object' && typeof (r as Record<string, unknown>).text === 'string' ? (r as Record<string, unknown>).text : ''))
        .join('')
        .trim();
      if (joined) return joined;
    }
  }
  return '';
}

/**
 * Walk own enumerable properties (depth <= 2, cycle-safe) on a YouTube Closure-compiled
 * audio track object to reliably extract `{ id, name, languageCode, isDefault, isAutoDubbed, isOriginal, isDrc, xtags }`.
 */
export function extractTrackMetadata(track: unknown): ExtractedAudioTrackMeta {
  const result: ExtractedAudioTrackMeta = {
    id: '',
    name: '',
    languageCode: '',
    isDefault: false,
    isAutoDubbed: false,
    isOriginal: false,
    isDrc: false,
    xtags: '',
  };

  if (!track || typeof track !== 'object') {
    return result;
  }

  const visited = new WeakSet<object>();
  const queue: Array<{ obj: Record<string, unknown>; depth: number }> = [
    { obj: track as Record<string, unknown>, depth: 0 },
  ];
  visited.add(track as object);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    const { obj, depth } = current;

    // Inspect direct known fields on this node
    if (!result.id) {
      const id = extractStringValue(obj.id) || extractStringValue(obj.audioTrackId);
      if (id) result.id = id;
    }
    if (!result.name) {
      const name =
        extractStringValue(obj.name) ||
        extractStringValue(obj.displayName) ||
        extractStringValue(obj.label);
      if (name) result.name = name;
    }
    if (!result.languageCode) {
      const lang = extractStringValue(obj.languageCode) || extractStringValue(obj.lang);
      if (lang) result.languageCode = lang;
    }
    if (!result.xtags) {
      const xtags = extractStringValue(obj.xtags);
      if (xtags) result.xtags = xtags;
    }
    if (!result.isDefault && obj.isDefault === true) {
      result.isDefault = true;
    }
    if (!result.isAutoDubbed && (obj.isAutoDubbed === true || obj.autoDubbed === true)) {
      result.isAutoDubbed = true;
    }
    if (!result.isOriginal && (obj.isOriginal === true || obj.audioIsOriginal === true)) {
      result.isOriginal = true;
    }
    if (!result.isDrc && (obj.isDrc === true || obj.drc === true)) {
      result.isDrc = true;
    }

    if (depth >= 2) continue;

    let keys: string[];
    try {
      keys = Object.keys(obj);
    } catch {
      continue;
    }

    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      let val: unknown;
      try {
        val = obj[key];
      } catch {
        continue;
      }
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      if (visited.has(val)) continue;
      // Avoid walking DOM elements or window-like objects
      if ('nodeType' in val || 'window' in val) continue;

      visited.add(val);
      queue.push({ obj: val as Record<string, unknown>, depth: depth + 1 });
    }
  }

  return result;
}

function asMeta(trackOrMeta: unknown): ExtractedAudioTrackMeta {
  if (
    trackOrMeta &&
    typeof trackOrMeta === 'object' &&
    'xtags' in trackOrMeta &&
    'isAutoDubbed' in trackOrMeta &&
    'isDrc' in trackOrMeta &&
    typeof (trackOrMeta as ExtractedAudioTrackMeta).id === 'string'
  ) {
    return trackOrMeta as ExtractedAudioTrackMeta;
  }
  return extractTrackMetadata(trackOrMeta);
}

/**
 * Returns true if the audio track is an AI/Auto-Dubbed track.
 */
export function isAutoDubbedTrack(trackOrMeta: unknown): boolean {
  const meta = asMeta(trackOrMeta);
  if (meta.isAutoDubbed) return true;
  if (meta.xtags && AUTO_DUBBED_TAG_RE.test(meta.xtags)) return true;
  if (meta.id && AUTO_DUBBED_TAG_RE.test(meta.id)) return true;
  if (meta.name && AUTO_DUBBED_NAME_RE.test(meta.name)) return true;
  return false;
}

/**
 * Returns true if the audio track is explicitly marked as the Original audio track (and NOT auto-dubbed).
 */
export function isOriginalAudioTrack(trackOrMeta: unknown): boolean {
  const meta = asMeta(trackOrMeta);
  if (isAutoDubbedTrack(meta)) return false;
  if (meta.isOriginal) return true;
  if (meta.xtags && ORIGINAL_TAG_RE.test(meta.xtags)) return true;
  if (meta.id && (ORIGINAL_TAG_RE.test(meta.id) || ORIGINAL_ID_SUFFIX_RE.test(meta.id))) {
    return true;
  }
  if (meta.name && ORIGINAL_NAME_RE.test(meta.name)) return true;
  return false;
}

/**
 * Returns true if the audio track is a Dynamic Range Compression (Stable Volume / DRC) track.
 */
export function isDrcAudioTrack(trackOrMeta: unknown): boolean {
  const meta = asMeta(trackOrMeta);
  if (meta.isDrc) return true;
  if (meta.xtags && DRC_TAG_RE.test(meta.xtags)) return true;
  if (meta.id && DRC_TAG_RE.test(meta.id)) return true;
  return false;
}

function extractBaseLanguageKey(meta: ExtractedAudioTrackMeta): string {
  if (meta.languageCode) {
    return meta.languageCode.toLowerCase().split(/[-_]/)[0] ?? meta.languageCode.toLowerCase();
  }
  if (meta.id) {
    const m = meta.id.match(/^([a-z]{2,3})(?:[-_.;&]|$)/i);
    if (m?.[1]) return m[1].toLowerCase();
  }
  if (meta.name) {
    return meta.name
      .toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .trim();
  }
  return '';
}

function isSameTrack(
  aTrack: unknown,
  aMeta: ExtractedAudioTrackMeta,
  bTrack: unknown,
  bMeta: ExtractedAudioTrackMeta,
): boolean {
  if (aTrack === bTrack) return true;
  if (aMeta.id && bMeta.id && aMeta.id === bMeta.id) return true;
  if (!aMeta.id && !bMeta.id && aMeta.name && bMeta.name && aMeta.name === bMeta.name) return true;
  return false;
}

/**
 * Choose a better audio track when Auto-Dubbed blocking or Stable Volume (DRC) blocking is enabled.
 * Returns `null` when no switch is needed.
 */
export function selectPreferredAudioTrack<T>(
  tracks: readonly T[],
  currentTrack: T | null | undefined,
  options: { blockAutoDubbed: boolean; disableStableVolume: boolean },
): PreferredAudioTrackSelection<T> | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  if (!options.blockAutoDubbed && !options.disableStableVolume) return null;

  const entries = tracks.map((track) => ({
    track,
    meta: extractTrackMetadata(track),
  }));

  const currentMeta = currentTrack ? extractTrackMetadata(currentTrack) : null;
  const currentIsAutoDubbed = currentMeta ? isAutoDubbedTrack(currentMeta) : false;
  const currentIsOriginal = currentMeta ? isOriginalAudioTrack(currentMeta) : false;
  const currentIsDrc = currentMeta ? isDrcAudioTrack(currentMeta) : false;

  // 1. Auto-Dubbed guard: force Original audio track
  if (options.blockAutoDubbed) {
    const explicitOriginals = entries.filter((e) => isOriginalAudioTrack(e.meta));
    const shouldSwitchToOriginal =
      currentIsAutoDubbed || (explicitOriginals.length > 0 && !currentIsOriginal);

    if (shouldSwitchToOriginal) {
      let candidates = explicitOriginals;
      // If current track is explicitly auto-dubbed but no track has an explicit "original" marker,
      // fall back to non-auto-dubbed tracks
      if (candidates.length === 0 && currentIsAutoDubbed) {
        candidates = entries.filter((e) => !isAutoDubbedTrack(e.meta));
      }

      if (candidates.length > 0) {
        // Prefer non-DRC track when disableStableVolume is also enabled
        const chosen =
          (options.disableStableVolume
            ? candidates.find((e) => !isDrcAudioTrack(e.meta))
            : undefined) ?? candidates[0];

        if (
          chosen &&
          (!currentMeta || !isSameTrack(chosen.track, chosen.meta, currentTrack, currentMeta))
        ) {
          return {
            track: chosen.track,
            reason: 'auto-dubbed',
            meta: chosen.meta,
          };
        }
      }
    }
  }

  // 2. Stable Volume guard: avoid DRC audio track if a matching non-DRC track exists
  if (options.disableStableVolume && currentMeta && currentIsDrc) {
    const currentLang = extractBaseLanguageKey(currentMeta);
    const nonDrcCandidates = entries.filter(
      (e) =>
        !isDrcAudioTrack(e.meta) &&
        (!options.blockAutoDubbed || !isAutoDubbedTrack(e.meta)) &&
        !isSameTrack(e.track, e.meta, currentTrack, currentMeta),
    );

    const sameLangMatch = currentLang
      ? nonDrcCandidates.find((e) => extractBaseLanguageKey(e.meta) === currentLang)
      : undefined;
    const originalMatch = nonDrcCandidates.find((e) => isOriginalAudioTrack(e.meta));
    const chosen = sameLangMatch ?? originalMatch;

    if (chosen) {
      return {
        track: chosen.track,
        reason: 'drc',
        meta: chosen.meta,
      };
    }
  }

  return null;
}

/**
 * Check if a YouTube `.ytp-menuitem` label/aria text corresponds to one of the 3 player toggle guards.
 */
export function matchesGuardMenuItem(
  text: string | null | undefined,
  guard: 'stableVolume' | 'ambientMode' | 'voiceBoost',
): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  return MENU_MATCHERS[guard].test(text);
}

/**
 * Check whether a YouTube user-preference getter value already indicates "disabled" (0 / "0" / false / null / undefined).
 */
export function isDisabledUserPrefValue(value: unknown): boolean {
  return (
    value === 0 ||
    value === '0' ||
    value === false ||
    value === 'false' ||
    value === null ||
    value === undefined
  );
}

/**
 * Validate and normalize an untrusted `PlaybackGuardsSettings` object (for MAIN-world bridge safety).
 */
export function parsePlaybackGuardsSettings(raw: unknown): PlaybackGuardsSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PLAYBACK_GUARDS_LOCAL };
  }
  const obj = raw as Record<string, unknown>;
  return {
    disableStableVolume:
      typeof obj.disableStableVolume === 'boolean'
        ? obj.disableStableVolume
        : DEFAULT_PLAYBACK_GUARDS_LOCAL.disableStableVolume,
    disableAmbientMode:
      typeof obj.disableAmbientMode === 'boolean'
        ? obj.disableAmbientMode
        : DEFAULT_PLAYBACK_GUARDS_LOCAL.disableAmbientMode,
    disableVoiceBoost:
      typeof obj.disableVoiceBoost === 'boolean'
        ? obj.disableVoiceBoost
        : DEFAULT_PLAYBACK_GUARDS_LOCAL.disableVoiceBoost,
    blockAutoDubbed:
      typeof obj.blockAutoDubbed === 'boolean'
        ? obj.blockAutoDubbed
        : DEFAULT_PLAYBACK_GUARDS_LOCAL.blockAutoDubbed,
    showGuardToast:
      typeof obj.showGuardToast === 'boolean'
        ? obj.showGuardToast
        : DEFAULT_PLAYBACK_GUARDS_LOCAL.showGuardToast,
  };
}
