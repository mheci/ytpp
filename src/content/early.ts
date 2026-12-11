/**
 * YTPP Early Content Script (`run_at: "document_start"`).
 *
 * Ultra-lightweight script performing a single `storage.local.get` IPC:
 * 1. Injects cached compiled Element Controller CSS onto `document.documentElement`
 *    before first paint for true zero-FOUC element hiding.
 * 2. Syncs Quality & Codec Lock config into `localStorage` + dispatches `ytpp:qc-config`
 *    so `main-world-bridge.js` receives the freshest settings before YouTube boots.
 * 3. Redirects YouTube Shorts (`/shorts/<id>`) to standard `/watch?v=<id>` immediately
 *    when `enhancer.redirectShortsToWatch` is enabled.
 */

import {
  YTPP_BRIDGE_STORAGE_KEY,
  YTPP_QC_CONFIG_EVENT,
  serializeBridgeConfig,
} from '@features/enhancer/quality-codec-core';
import { getBrowser } from '@shared/browser';
import type { CodecLockSettings, QualityLockSettings } from '@shared/types';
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
  };
}

function injectStyleEarly(css: string): void {
  if (!css) return;
  const existing = document.getElementById(ELEMENT_STYLE_ID) as HTMLStyleElement | null;
  if (existing) {
    if (existing.textContent !== css) {
      existing.textContent = css;
    }
    return;
  }
  const styleEl = document.createElement('style');
  styleEl.id = ELEMENT_STYLE_ID;
  styleEl.setAttribute('data-ytpp', 'element-controller');
  styleEl.textContent = css;
  const target = document.documentElement ?? document.head;
  if (target) {
    target.appendChild(styleEl);
  }
}

function syncEarlyQualityCodecBridge(
  quality: QualityLockSettings | undefined,
  codec: CodecLockSettings | undefined,
): void {
  if (!quality || !codec) return;
  try {
    const serialized = serializeBridgeConfig({
      version: 1,
      quality,
      codec,
      resolvedTargetQuality: quality.targetQuality,
    });
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serialized);
    window.dispatchEvent(new CustomEvent(YTPP_QC_CONFIG_EVENT, { detail: serialized }));
  } catch {
    // Ignore storage/event restrictions in sandboxed frames
  }
}

async function bootstrapEarly(): Promise<void> {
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

    syncEarlyQualityCodecBridge(settings?.enhancer?.quality, settings?.enhancer?.codec);

    const elementsEnabled = settings?.elements?.enabled !== false;
    const cachedCss = data[COMPILED_CSS_KEY];
    if (elementsEnabled && typeof cachedCss === 'string' && cachedCss.length > 0) {
      injectStyleEarly(cachedCss);
    }
  } catch {
    // Never block page load if extension storage is temporarily unavailable
  }
}

void bootstrapEarly();
