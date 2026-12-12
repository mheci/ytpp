/**
 * Unified Cross-World Bridge & Pre-Boot Channel (ISOLATED <-> MAIN world).
 * Zero `browser.*` imports so `main-world-bridge.ts` stays self-contained in Firefox `world: "MAIN"`.
 */

import {
  YT_AMBIENT_GUARD_CSS,
  YTPP_AMBIENT_STYLE_ID,
} from '@features/enhancer/playback-guards-core';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  serializeBridgeConfig,
  type QualityCodecBridgeConfig,
} from '@features/enhancer/quality-codec-core';
import type { CodecLockSettings, PlaybackGuardsSettings, QualityLockSettings } from './types';

export const YTPP_KILL_SWITCH_KEY = 'ytpp_disabled';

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
        if (typeof window !== 'undefined') window.localStorage.removeItem(key);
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
      for (const fn of set) fn(detailJson);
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
 * Single source of truth for whether the MAIN-world bridge needs any persisted config.
 * Includes `disableAutoplay` so early.ts and idle controllers never drift.
 */
export function hasAnyMainWorldFeatureActive(input: {
  quality?: QualityLockSettings;
  codec?: CodecLockSettings;
  playbackGuards?: PlaybackGuardsSettings;
  disableAutoplay?: boolean;
}): boolean {
  return Boolean(
    input.quality?.enabled ||
      input.codec?.enabled ||
      input.playbackGuards?.disableStableVolume ||
      input.playbackGuards?.disableAmbientMode ||
      input.playbackGuards?.disableVoiceBoost ||
      input.playbackGuards?.blockAutoDubbed ||
      input.disableAutoplay,
  );
}

export function clearBridgeConfig(
  transport: CrossWorldTransport = createDomCrossWorldTransport(),
): void {
  transport.removeKey(YTPP_BRIDGE_STORAGE_KEY);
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
): string | null {
  syncAmbientGuardStyle(input.playbackGuards?.disableAmbientMode === true);

  if (!hasAnyMainWorldFeatureActive(input)) {
    clearBridgeConfig(transport);
    return null;
  }

  if (!input.quality || !input.codec) return null;

  const config: QualityCodecBridgeConfig = {
    version: 1,
    quality: input.quality,
    codec: input.codec,
    playbackGuards: input.playbackGuards ?? {
      disableStableVolume: false,
      disableAmbientMode: false,
      disableVoiceBoost: false,
      blockAutoDubbed: false,
      showGuardToast: true,
    },
    disableAutoplay: Boolean(input.disableAutoplay),
    resolvedTargetQuality: input.resolvedTargetQuality ?? input.quality.targetQuality,
  };

  const serialized = serializeBridgeConfig(config);
  transport.writeKey(YTPP_BRIDGE_STORAGE_KEY, serialized);
  transport.dispatch(YTPP_QC_CONFIG_EVENT, serialized);
  return serialized;
}
