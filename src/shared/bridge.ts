/**
 * Unified Cross-World Bridge & Pre-Boot Channel (ISOLATED <-> MAIN world).
 * Zero `browser.*` and zero `@features/*` imports so `main-world-bridge.ts`
 * stays self-contained in Firefox `world: "MAIN"` with clean layering.
 */

import type {
  ActiveMediaStreamInfo,
  CodecLockSettings,
  CodecPreset,
  PlaybackGuardsSettings,
  QualityFallbackStrategy,
  QualityLockSettings,
  VideoQualityLevel,
} from './types';

export const YTPP_KILL_SWITCH_KEY = 'ytpp_disabled';
export const YTPP_BRIDGE_STORAGE_KEY = '__ytpp_qc_cfg_v1__';
export const YTPP_QC_CONFIG_EVENT = 'ytpp:qc-config';
export const YTPP_QC_QUERY_MEDIA_EVENT = 'ytpp:qc-query-media';
export const YTPP_QC_MEDIA_INFO_EVENT = 'ytpp:qc-media-info';
export const YTPP_GUARD_EVENT = 'ytpp:guard-event';
export const YTPP_AMBIENT_STYLE_ID = 'ytpp-ambient-guard';

export const YT_AMBIENT_GUARD_CSS =
  '#cinematics, #cinematics-container, .ytp-cinematic-lighting { display: none !important; opacity: 0 !important; pointer-events: none !important; }';

export const DEFAULT_PLAYBACK_GUARDS_LOCAL: PlaybackGuardsSettings = {
  disableStableVolume: false,
  disableAmbientMode: false,
  disableVoiceBoost: false,
  blockAutoDubbed: false,
  showGuardToast: true,
};

export interface GuardNotificationPayload {
  kind: 'auto-dubbed-switched' | 'drc-switched';
  fromTrackName: string | null;
  toTrackName: string | null;
}

export interface QualityCodecBridgeConfig {
  version: 1;
  quality: QualityLockSettings;
  codec: CodecLockSettings;
  playbackGuards?: PlaybackGuardsSettings;
  disableAutoplay?: boolean;
  resolvedTargetQuality: VideoQualityLevel;
}

const VALID_QUALITY_SET = new Set<string>([
  'auto',
  'highres',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
]);
const VALID_FALLBACK_SET = new Set<string>(['nearest-lower', 'nearest-higher']);
const VALID_CODEC_PRESET_SET = new Set<string>(['auto', 'h264', 'vp9', 'av1', 'custom']);

function normalizeBridgeQuality(raw: string | null | undefined): VideoQualityLevel | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (VALID_QUALITY_SET.has(cleaned)) return cleaned as VideoQualityLevel;
  if (cleaned === '8k' || cleaned === '4320p') return 'highres';
  if (cleaned === '4k' || cleaned === '2160p') return 'hd2160';
  if (cleaned === '1440p' || cleaned === '2k') return 'hd1440';
  if (cleaned === '1080p') return 'hd1080';
  if (cleaned === '720p') return 'hd720';
  if (cleaned === '480p') return 'large';
  if (cleaned === '360p') return 'medium';
  if (cleaned === '240p') return 'small';
  if (cleaned === '144p') return 'tiny';
  return null;
}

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

export function parseBridgePlaybackGuards(raw: unknown): PlaybackGuardsSettings {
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

export interface CrossWorldTransport {
  readKey(key: string): string | null;
  writeKey(key: string, value: string): void;
  removeKey(key: string): void;
  dispatch(eventName: string, detailJson: string): void;
  subscribe(eventName: string, listener: (detailJson: string) => void): () => void;
}

export function createDomCrossWorldTransport(): CrossWorldTransport {
  return {
    readKey(key) {
      try {
        return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
      } catch {
        return null;
      }
    },
    writeKey(key, value) {
      try {
        if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
      } catch {
        // Ignore storage restrictions in sandboxed frames
      }
    },
    removeKey(key) {
      try {
        if (typeof window !== 'undefined' && window.localStorage?.getItem(key) !== null) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage restrictions
      }
    },
    dispatch(eventName, detailJson) {
      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(eventName, { detail: detailJson }));
        }
      } catch {
        // Ignore event restrictions
      }
    },
    subscribe(eventName, listener) {
      if (typeof window === 'undefined') return () => undefined;
      const handler = (ev: Event) => {
        const detail = (ev as CustomEvent<unknown>).detail;
        if (typeof detail === 'string') listener(detail);
      };
      window.addEventListener(eventName, handler);
      return () => window.removeEventListener(eventName, handler);
    },
  };
}

export function createMemoryCrossWorldTransport(): CrossWorldTransport {
  const store = new Map<string, string>();
  const listeners = new Map<string, Set<(detailJson: string) => void>>();
  return {
    readKey: (key) => store.get(key) ?? null,
    writeKey: (key, value) => {
      store.set(key, value);
    },
    removeKey: (key) => {
      store.delete(key);
    },
    dispatch: (eventName, detailJson) => {
      const set = listeners.get(eventName);
      if (!set) return;
      for (const fn of Array.from(set)) fn(detailJson);
    },
    subscribe: (eventName, listener) => {
      let set = listeners.get(eventName);
      if (!set) {
        set = new Set();
        listeners.set(eventName, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
  };
}

/**
 * Single authoritative `?ytpp=off` / `?ytpp=on` emergency session kill-switch.
 */
export function isKillSwitched(
  search: string = typeof window !== 'undefined' ? window.location.search : '',
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null =
    typeof window !== 'undefined' ? window.sessionStorage : null,
): boolean {
  try {
    const param = new URLSearchParams(search).get('ytpp');
    if (param === 'off') {
      storage?.setItem(YTPP_KILL_SWITCH_KEY, '1');
      return true;
    }
    if (param === 'on') {
      storage?.removeItem(YTPP_KILL_SWITCH_KEY);
      return false;
    }
    return storage?.getItem(YTPP_KILL_SWITCH_KEY) === '1';
  } catch {
    return false;
  }
}

export function syncStyleTag(id: string, dataAttr: string, css: string): void {
  if (typeof document === 'undefined' || !css) return;
  const existing = document.getElementById(id) as HTMLStyleElement | null;
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const styleEl = document.createElement('style');
  styleEl.id = id;
  styleEl.setAttribute('data-ytpp', dataAttr);
  styleEl.textContent = css;
  const target = document.documentElement ?? document.head;
  target?.appendChild(styleEl);
}

export function removeStyleTag(id: string): void {
  if (typeof document === 'undefined') return;
  document.getElementById(id)?.remove();
}

export function syncAmbientGuardStyle(enabled: boolean): void {
  if (enabled) {
    syncStyleTag(YTPP_AMBIENT_STYLE_ID, 'ambient-guard', YT_AMBIENT_GUARD_CSS);
  } else {
    removeStyleTag(YTPP_AMBIENT_STYLE_ID);
  }
}

/**
 * Single authoritative predicate for whether any MAIN-world bridge feature is active.
 * Shared by early.ts, QualityCodecController, and main-world-runtime.ts so they never drift.
 */
export function hasAnyMainWorldFeatureActive(input: {
  quality?: QualityLockSettings | null;
  codec?: CodecLockSettings | null;
  playbackGuards?: PlaybackGuardsSettings | null;
  disableAutoplay?: boolean;
}): boolean {
  const qualityActive = Boolean(input.quality?.enabled && input.quality.targetQuality !== 'auto');
  const codecActive = Boolean(
    input.codec?.enabled &&
      (input.codec.preset !== 'auto' ||
        input.codec.blockAv1 ||
        input.codec.blockVp9 ||
        input.codec.blockH264 ||
        input.codec.block60fps ||
        input.codec.blockHdr),
  );
  return (
    qualityActive ||
    codecActive ||
    hasAnyPlaybackGuardEnabled(input.playbackGuards) ||
    Boolean(input.disableAutoplay)
  );
}

export function serializeBridgeConfig(config: QualityCodecBridgeConfig): string {
  return JSON.stringify(config);
}

/**
 * Strictly parse & validate a `QualityCodecBridgeConfig` JSON string so a hostile page script
 * cannot poison the MAIN-world bridge with malformed values or prototype keys.
 */
export function parseBridgeConfig(raw: string | null | undefined): QualityCodecBridgeConfig | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 32768) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const rawQuality = obj.quality;
  const rawCodec = obj.codec;
  if (
    !rawQuality ||
    typeof rawQuality !== 'object' ||
    Array.isArray(rawQuality) ||
    !rawCodec ||
    typeof rawCodec !== 'object' ||
    Array.isArray(rawCodec)
  ) {
    return null;
  }

  const q = rawQuality as Record<string, unknown>;
  const c = rawCodec as Record<string, unknown>;

  const targetQuality = normalizeBridgeQuality(
    typeof q.targetQuality === 'string' ? q.targetQuality : null,
  );
  const fallbackStrategy =
    typeof q.fallbackStrategy === 'string' && VALID_FALLBACK_SET.has(q.fallbackStrategy)
      ? (q.fallbackStrategy as QualityFallbackStrategy)
      : null;
  const preset =
    typeof c.preset === 'string' && VALID_CODEC_PRESET_SET.has(c.preset)
      ? (c.preset as CodecPreset)
      : null;

  if (!targetQuality || !fallbackStrategy || !preset) {
    return null;
  }

  const channelQualities: Record<string, VideoQualityLevel> = {};
  if (q.channelQualities && typeof q.channelQualities === 'object' && !Array.isArray(q.channelQualities)) {
    for (const [k, v] of Object.entries(q.channelQualities as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string') {
        const normalized = normalizeBridgeQuality(v);
        if (normalized) channelQualities[k] = normalized;
      }
    }
  }

  const resolvedTargetQuality =
    normalizeBridgeQuality(
      typeof obj.resolvedTargetQuality === 'string' ? obj.resolvedTargetQuality : null,
    ) ?? targetQuality;

  const playbackGuards =
    obj.playbackGuards !== undefined
      ? parseBridgePlaybackGuards(obj.playbackGuards)
      : { ...DEFAULT_PLAYBACK_GUARDS_LOCAL };

  const disableAutoplay = typeof obj.disableAutoplay === 'boolean' ? obj.disableAutoplay : false;

  return {
    version: 1,
    quality: {
      enabled: Boolean(q.enabled),
      targetQuality,
      fallbackStrategy,
      lockAgainstDowngrade: Boolean(q.lockAgainstDowngrade),
      respectManualOverride: Boolean(q.respectManualOverride),
      skipPaygatedOnly: Boolean(q.skipPaygatedOnly),
      channelQualities,
    },
    codec: {
      enabled: Boolean(c.enabled),
      preset,
      blockAv1: Boolean(c.blockAv1),
      blockVp9: Boolean(c.blockVp9),
      blockH264: Boolean(c.blockH264),
      block60fps: Boolean(c.block60fps),
      blockHdr: Boolean(c.blockHdr),
    },
    playbackGuards,
    disableAutoplay,
    resolvedTargetQuality,
  };
}

export function clearBridgeConfig(
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): void {
  transport.removeKey(YTPP_BRIDGE_STORAGE_KEY);
}

export function readBridgeConfig(
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): QualityCodecBridgeConfig | null {
  return parseBridgeConfig(transport.readKey(YTPP_BRIDGE_STORAGE_KEY));
}

export function subscribeBridgeConfig(
  listener: (config: QualityCodecBridgeConfig) => void,
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): () => void {
  return transport.subscribe(YTPP_QC_CONFIG_EVENT, (raw) => {
    const validated = parseBridgeConfig(raw);
    if (validated) listener(validated);
  });
}

export function publishBridgeConfig(
  input: {
    quality?: QualityLockSettings;
    codec?: CodecLockSettings;
    playbackGuards?: PlaybackGuardsSettings;
    disableAutoplay?: boolean;
    resolvedTargetQuality?: QualityLockSettings['targetQuality'];
  },
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
  options?: { notifyWhenInactive?: boolean; syncAmbientCss?: boolean },
): string | null {
  if (options?.syncAmbientCss !== false) {
    syncAmbientGuardStyle(input.playbackGuards?.disableAmbientMode === true);
  }

  const active = hasAnyMainWorldFeatureActive(input);
  if (!active) {
    clearBridgeConfig(transport);
    if (!options?.notifyWhenInactive || !input.quality || !input.codec) {
      return null;
    }
    const inactiveConfig: QualityCodecBridgeConfig = {
      version: 1,
      quality: input.quality,
      codec: input.codec,
      playbackGuards: input.playbackGuards ?? { ...DEFAULT_PLAYBACK_GUARDS_LOCAL },
      disableAutoplay: Boolean(input.disableAutoplay),
      resolvedTargetQuality: input.resolvedTargetQuality ?? input.quality.targetQuality,
    };
    transport.dispatch(YTPP_QC_CONFIG_EVENT, serializeBridgeConfig(inactiveConfig));
    return null;
  }

  if (!input.quality || !input.codec) return null;

  const config: QualityCodecBridgeConfig = {
    version: 1,
    quality: input.quality,
    codec: input.codec,
    playbackGuards: input.playbackGuards ?? { ...DEFAULT_PLAYBACK_GUARDS_LOCAL },
    disableAutoplay: Boolean(input.disableAutoplay),
    resolvedTargetQuality: input.resolvedTargetQuality ?? input.quality.targetQuality,
  };

  const serialized = serializeBridgeConfig(config);
  transport.writeKey(YTPP_BRIDGE_STORAGE_KEY, serialized);
  transport.dispatch(YTPP_QC_CONFIG_EVENT, serialized);
  return serialized;
}

export function emitBridgeGuardNotification(
  payload: GuardNotificationPayload,
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): void {
  transport.dispatch(YTPP_GUARD_EVENT, JSON.stringify(payload));
}

export function subscribeBridgeGuardNotifications(
  listener: (payload: GuardNotificationPayload) => void,
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): () => void {
  return transport.subscribe(YTPP_GUARD_EVENT, (raw) => {
    try {
      const payload = JSON.parse(raw) as GuardNotificationPayload;
      if (payload && typeof payload === 'object' && typeof payload.kind === 'string') {
        listener(payload);
      }
    } catch {
      // Ignore malformed page events
    }
  });
}

let bridgeQuerySeq = 0;

export function queryBridgeMediaInfo(
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
  timeoutMs = 220,
): { promise: Promise<ActiveMediaStreamInfo | null>; cancel: () => void } {
  const reqId = `ytpp_qc_${++bridgeQuerySeq}_${Date.now()}`;
  let cancelFn = (): void => undefined;

  const promise = new Promise<ActiveMediaStreamInfo | null>((resolve) => {
    let settled = false;
    let unsubscribe = (): void => undefined;

    const finish = (info: ActiveMediaStreamInfo | null): void => {
      if (settled) return;
      settled = true;
      unsubscribe();
      globalThis.clearTimeout(timer);
      resolve(info);
    };

    cancelFn = () => finish(null);

    const timer = globalThis.setTimeout(() => finish(null), timeoutMs);

    unsubscribe = transport.subscribe(YTPP_QC_MEDIA_INFO_EVENT, (raw) => {
      try {
        const parsed = JSON.parse(raw) as {
          requestId?: string;
          info?: ActiveMediaStreamInfo;
        };
        if (parsed.requestId && parsed.requestId !== reqId) return;
        if (parsed.info && typeof parsed.info === 'object') {
          finish(parsed.info);
        }
      } catch {
        // Ignore malformed page events
      }
    });

    transport.dispatch(YTPP_QC_QUERY_MEDIA_EVENT, reqId);
  });

  return { promise, cancel: cancelFn };
}

export function subscribeBridgeMediaQueries(
  getInfo: () => ActiveMediaStreamInfo,
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): () => void {
  return transport.subscribe(YTPP_QC_QUERY_MEDIA_EVENT, (requestId) => {
    const info = getInfo();
    transport.dispatch(
      YTPP_QC_MEDIA_INFO_EVENT,
      JSON.stringify({ requestId: requestId || undefined, info }),
    );
  });
}
