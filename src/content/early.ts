/**
 * YTPP Early Content Script (`run_at: "document_start"`).
 * Delegates kill-switch, ambient guard, and cross-world bridge syncing to `@shared/bridge`.
 */

import {
  clearBridgeConfig,
  isKillSwitched,
  publishBridgeConfig,
  removeStyleTag,
  syncAmbientGuardStyle,
  syncStyleTag,
} from '@shared/bridge';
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
    disableAutoplay?: boolean;
    quality?: QualityLockSettings;
    codec?: CodecLockSettings;
    playbackGuards?: PlaybackGuardsSettings;
  };
}

async function bootstrapEarly(): Promise<void> {
  if (isKillSwitched()) return;

  const api = getBrowser();
  if (!api?.storage?.local) return;

  try {
    const data = await api.storage.local.get([COMPILED_CSS_KEY, SETTINGS_KEY]);
    const settings = data[SETTINGS_KEY] as EarlyStoredSettings | undefined;

    if (!settings || settings.enabled === false) {
      removeStyleTag(ELEMENT_STYLE_ID);
      syncAmbientGuardStyle(false);
      clearBridgeConfig();
      return;
    }

    if (settings.enhancer?.redirectShortsToWatch === true && isShortsUrl(window.location.href)) {
      const watchUrl = shortsToWatchUrl(window.location.href);
      if (watchUrl && watchUrl !== window.location.href) {
        window.location.replace(watchUrl);
        return;
      }
    }

    publishBridgeConfig({
      quality: settings.enhancer?.quality,
      codec: settings.enhancer?.codec,
      playbackGuards: settings.enhancer?.playbackGuards,
      disableAutoplay: settings.enhancer?.disableAutoplay,
    });

    const cachedCss = data[COMPILED_CSS_KEY];
    if (
      settings.elements?.enabled === true &&
      typeof cachedCss === 'string' &&
      cachedCss.length > 0
    ) {
      syncStyleTag(ELEMENT_STYLE_ID, 'element-controller', cachedCss);
    } else {
      removeStyleTag(ELEMENT_STYLE_ID);
    }
  } catch {
    // Never block page load if extension storage is temporarily unavailable
  }
}

void bootstrapEarly();
