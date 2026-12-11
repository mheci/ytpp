/**
 * YTPP Early Content Script (`run_at: "document_start"`).
 *
 * Ultra-lightweight script performing a single `storage.local.get` IPC:
 * 1. Injects cached compiled Element Controller CSS onto `document.documentElement`
 *    before first paint for true zero-FOUC element hiding.
 * 2. Syncs Quality, Codec Lock & Playback Guards config into `localStorage` + dispatches
 *    `ytpp:qc-config` so `main-world-bridge.js` receives the freshest settings before YouTube boots,
 *    and immediately applies `#ytpp-ambient-guard` when Ambient Mode blocking is enabled.
 * 3. Redirects YouTube Shorts (`/shorts/<id>`) to standard `/watch?v=<id>` immediately
 *    when `enhancer.redirectShortsToWatch` is enabled.
 */

import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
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
  elements?: { enabled?: boolean };
  enhancer?: {
    redirectShortsToWatch?: boolean;
    quality?: QualityLockSettings;
    codec?: CodecLockSettings;
    playbackGuards?: PlaybackGuardsSettings;
  };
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

function syncEarlyBridge(
  quality: QualityLockSettings | undefined,
  codec: CodecLockSettings | undefined,
  playbackGuards: PlaybackGuardsSettings | undefined,
): void {
  const guards = playbackGuards ?? DEFAULT_PLAYBACK_GUARDS_LOCAL;

  // Immediate zero-FOUC Ambient Mode suppression before YouTube paints
  if (guards.disableAmbientMode) {
    injectOrUpdateStyle(YTPP_AMBIENT_STYLE_ID, 'ambient-guard', YT_AMBIENT_GUARD_CSS);
  } else {
    removeStyle(YTPP_AMBIENT_STYLE_ID);
  }

  if (!quality || !codec) return;
  try {
    const serialized = serializeBridgeConfig({
      version: 1,
      quality,
      codec,
      playbackGuards: guards,
      resolvedTargetQuality: quality.targetQuality,
    });
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serialized);
    window.dispatchEvent(new CustomEvent(YTPP_QC_CONFIG_EVENT, { detail: serialized }));
  } catch {
    // Ignore storage/event restrictions in sandboxed frames
  }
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

async function bootstrapEarly(): Promise<void> {
  if (isKillSwitched()) return;

  const api = getBrowser();
  if (!api?.storage?.local) return;

  try {
    const data = await api.storage.local.get([COMPILED_CSS_KEY, SETTINGS_KEY]);
    const settings = data[SETTINGS_KEY] as EarlyStoredSettings | undefined;

    if (settings?.enhancer?.redirectShortsToWatch === true && isShortsUrl(window.location.href)) {
      const watchUrl = shortsToWatchUrl(window.location.href);
      if (watchUrl && watchUrl !== window.location.href) {
        window.location.replace(watchUrl);
        return;
      }
    }

    syncEarlyBridge(
      settings?.enhancer?.quality,
      settings?.enhancer?.codec,
      settings?.enhancer?.playbackGuards,
    );

    const elementsEnabled = settings?.elements?.enabled !== false;
    const cachedCss = data[COMPILED_CSS_KEY];
    if (elementsEnabled && typeof cachedCss === 'string' && cachedCss.length > 0) {
      injectOrUpdateStyle(ELEMENT_STYLE_ID, 'element-controller', cachedCss);
    }
  } catch {
    // Never block page load if extension storage is temporarily unavailable
  }
}

void bootstrapEarly();
