/**
 * YTPP Early Content Script (`run_at: "document_start"`).
 *
 * Ultra-lightweight, strict zero-footprint script performing a single `storage.local.get` IPC:
 * - When all features are OFF (v2.0.0 default) or master switch is OFF: injects ZERO `<style>`
 *   tags, writes ZERO `localStorage` keys (clearing any stale bridge key), and returns cleanly.
 * - When enabled: injects cached Element Controller CSS before first paint, syncs Quality/Codec/
 *   Playback Guards config into `localStorage` + `ytpp:qc-config`, applies `#ytpp-ambient-guard`
 *   if Ambient Mode blocking is enabled, and redirects Shorts if enabled.
 */

import {
  YT_AMBIENT_GUARD_CSS,
  YTPP_AMBIENT_STYLE_ID,
} from '@features/enhancer/playback-guards-core';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  serializeBridgeConfig,
} from '@features/enhancer/quality-codec-core';
import { getBrowser } from '@shared/browser';
import type { CodecLockSettings, PlaybackGuardsSettings, QualityLockSettings } from '@shared/types';
import { isShortsUrl, shortsToWatchUrl } from '@shared/youtube';

const ELEMENT_STYLE_ID = 'ytpp-element-controller';
const COMPILED_CSS_KEY = 'ytpp_compiled_css';
const SETTINGS_KEY = 'ytpp_settings';

interface EarlyStoredSettings {
  enabled?: boolean;
  elements?: { enabled?: boolean };
  enhancer?: {
    redirectShortsToWatch?: boolean;
    quality?: QualityLockSettings;
    codec?: CodecLockSettings;
    playbackGuards?: PlaybackGuardsSettings;
  };
}

function isKillSwitched(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get('ytpp');
    if (param === 'off') {
      window.sessionStorage.setItem('ytpp_disabled', '1');
      return true;
    }
    if (param === 'on') {
      window.sessionStorage.removeItem('ytpp_disabled');
      return false;
    }
    return window.sessionStorage.getItem('ytpp_disabled') === '1';
  } catch {
    return false;
  }
}

function injectOrUpdateStyle(id: string, dataAttr: string, css: string): void {
  if (!css) return;
  const existing = document.getElementById(id) as HTMLStyleElement | null;
  if (existing) {
    if (existing.textContent !== css) {
      existing.textContent = css;
    }
    return;
  }
  const styleEl = document.createElement('style');
  styleEl.id = id;
  styleEl.setAttribute('data-ytpp', dataAttr);
  styleEl.textContent = css;
  const target = document.documentElement ?? document.head;
  if (target) {
    target.appendChild(styleEl);
  }
}

function removeStyle(id: string): void {
  const existing = document.getElementById(id);
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
}

function hasAnyMainWorldFeatureActive(
  quality: QualityLockSettings | undefined,
  codec: CodecLockSettings | undefined,
  guards: PlaybackGuardsSettings | undefined,
): boolean {
  return Boolean(
    quality?.enabled ||
      codec?.enabled ||
      guards?.disableStableVolume ||
      guards?.disableAmbientMode ||
      guards?.disableVoiceBoost ||
      guards?.blockAutoDubbed,
  );
}

function syncEarlyBridge(
  quality: QualityLockSettings | undefined,
  codec: CodecLockSettings | undefined,
  guards: PlaybackGuardsSettings | undefined,
): void {
  if (guards?.disableAmbientMode === true) {
    injectOrUpdateStyle(YTPP_AMBIENT_STYLE_ID, 'ambient-guard', YT_AMBIENT_GUARD_CSS);
  } else {
    removeStyle(YTPP_AMBIENT_STYLE_ID);
  }

  if (!hasAnyMainWorldFeatureActive(quality, codec, guards)) {
    try {
      window.localStorage.removeItem(YTPP_BRIDGE_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
    return;
  }

  if (!quality || !codec) return;
  try {
    const serialized = serializeBridgeConfig({
      version: 1,
      quality,
      codec,
      playbackGuards: guards ?? {
        disableStableVolume: false,
        disableAmbientMode: false,
        disableVoiceBoost: false,
        blockAutoDubbed: false,
        showGuardToast: true,
      },
      resolvedTargetQuality: quality.targetQuality,
    });
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serialized);
    window.dispatchEvent(new CustomEvent(YTPP_QC_CONFIG_EVENT, { detail: serialized }));
  } catch {
    // Ignore storage/event restrictions in sandboxed frames
  }
}

async function bootstrapEarly(): Promise<void> {
  if (isKillSwitched()) return;

  const api = getBrowser();
  if (!api?.storage?.local) return;

  try {
    const data = await api.storage.local.get([COMPILED_CSS_KEY, SETTINGS_KEY]);
    const settings = data[SETTINGS_KEY] as EarlyStoredSettings | undefined;

    // Master switch OFF or fresh v2.0.0 install with no settings saved yet -> strict zero footprint
    if (!settings || settings.enabled === false) {
      removeStyle(ELEMENT_STYLE_ID);
      removeStyle(YTPP_AMBIENT_STYLE_ID);
      try {
        window.localStorage.removeItem(YTPP_BRIDGE_STORAGE_KEY);
      } catch {
        // Ignore storage restrictions
      }
      return;
    }

    if (settings.enhancer?.redirectShortsToWatch === true && isShortsUrl(window.location.href)) {
      const watchUrl = shortsToWatchUrl(window.location.href);
      if (watchUrl && watchUrl !== window.location.href) {
        window.location.replace(watchUrl);
        return;
      }
    }

    syncEarlyBridge(
      settings.enhancer?.quality,
      settings.enhancer?.codec,
      settings.enhancer?.playbackGuards,
    );

    const cachedCss = data[COMPILED_CSS_KEY];
    if (
      settings.elements?.enabled === true &&
      typeof cachedCss === 'string' &&
      cachedCss.length > 0
    ) {
      injectOrUpdateStyle(ELEMENT_STYLE_ID, 'element-controller', cachedCss);
    } else {
      removeStyle(ELEMENT_STYLE_ID);
    }
  } catch {
    // Never block page load if extension storage is temporarily unavailable
  }
}

void bootstrapEarly();
