/**
 * YTPP MAIN-World Content Script (`run_at: "document_start"`, `world: "MAIN"`).
 *
 * Boots the Playback Quality & Video Codec Lock bridge synchronously before
 * YouTube's player runtime probes MediaSource/MediaCapabilities.
 */

import { initMainWorldQualityCodecBridge } from '@features/enhancer/main-world-runtime';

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

if (!isKillSwitched()) {
  initMainWorldQualityCodecBridge();
}
