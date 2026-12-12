/**
 * YTPP MAIN-World Content Script (`run_at: "document_start"`, `world: "MAIN"`).
 *
 * Boots the Playback Quality & Video Codec Lock bridge synchronously before
 * YouTube's player runtime probes MediaSource/MediaCapabilities.
 */

import { initMainWorldQualityCodecBridge } from '@features/enhancer/main-world-runtime';
import { isKillSwitched } from '@shared/bridge';

if (!isKillSwitched()) {
  initMainWorldQualityCodecBridge();
}
