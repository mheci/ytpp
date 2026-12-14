/**
 * Lossless Frame Screenshot Capture at native video resolution.
 * Supports PNG or WebP, clipboard copy AND/OR file download, and graceful DRM/tainted-canvas errors.
 */

import {
  extractVideoIdLoose as extractVideoIdFromUrl,
  formatFilenameTimestamp,
  getVideoElement as findPrimaryVideo,
} from '@shared/youtube';
import { showEnhancerToast } from './toast';

export type ScreenshotFormat = 'png' | 'webp';
export type ScreenshotAction = 'both' | 'copy' | 'download';

export interface ScreenshotOptions {
  format?: ScreenshotFormat;
  action?: ScreenshotAction;
  quality?: number; // used for webp (0..1)
  video?: HTMLVideoElement | null;
  videoId?: string | null;
}

export interface ScreenshotResult {
  ok: boolean;
  copied: boolean;
  downloaded: boolean;
  filename?: string;
  width?: number;
  height?: number;
  error?: string;
}

/**
 * Resolve MIME type for requested screenshot format.
 */
export function getScreenshotMimeType(format: ScreenshotFormat): string {
  return format === 'webp' ? 'image/webp' : 'image/png';
}

/**
 * Build clean download filename: `YTPP_<videoId>_<HH-MM-SS>.<ext>`.
 */
export function buildScreenshotFilename(
  videoId: string | null | undefined,
  currentTimeSeconds: number,
  format: ScreenshotFormat = 'png',
): string {
  const safeId = (videoId ?? 'video').replace(/[^a-zA-Z0-9_-]/g, '') || 'video';
  const ts = formatFilenameTimestamp(currentTimeSeconds);
  const ext = format === 'webp' ? 'webp' : 'png';
  return `YTPP_${safeId}_${ts}.${ext}`;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to encode video frame.'));
          }
        },
        mimeType,
        quality,
      );
    } catch (err) {
      reject(err);
    }
  });
}

async function copyBlobToClipboard(blob: Blob, canvas: HTMLCanvasElement): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  try {
    // ClipboardItem reliably accepts image/png across Firefox & Chromium
    const pngBlob =
      blob.type === 'image/png' ? blob : await canvasToBlob(canvas, 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

function triggerBlobDownload(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
    return true;
  } catch {
    URL.revokeObjectURL(objectUrl);
    return false;
  }
}

/**
 * Capture the current video frame at native `videoWidth x videoHeight`.
 */
export async function captureVideoScreenshot(
  options: ScreenshotOptions = {},
): Promise<ScreenshotResult> {
  const video = options.video ?? findPrimaryVideo();
  if (!video) {
    showEnhancerToast('No active video found for screenshot', 'warning');
    return { ok: false, copied: false, downloaded: false, error: 'No video element found' };
  }

  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) {
    showEnhancerToast('Video frame is not ready yet', 'warning');
    return { ok: false, copied: false, downloaded: false, error: 'Video dimensions unavailable' };
  }

  const format: ScreenshotFormat = options.format ?? 'png';
  const action: ScreenshotAction = options.action ?? 'both';
  const mimeType = getScreenshotMimeType(format);
  const videoId =
    options.videoId ??
    (typeof window !== 'undefined' ? extractVideoIdFromUrl(window.location.href) : null);
  const filename = buildScreenshotFilename(videoId, video.currentTime, format);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    showEnhancerToast('Unable to initialize canvas for screenshot', 'error');
    return { ok: false, copied: false, downloaded: false, error: '2D context unavailable' };
  }

  let blob: Blob;
  try {
    ctx.drawImage(video, 0, 0, width, height);
    blob = await canvasToBlob(canvas, mimeType, format === 'webp' ? (options.quality ?? 0.95) : undefined);
  } catch (err) {
    const isSecurity =
      err instanceof DOMException &&
      (err.name === 'SecurityError' || err.message.toLowerCase().includes('tainted'));
    const msg = isSecurity
      ? 'Cannot capture screenshot: video is DRM-protected or cross-origin restricted.'
      : 'Screenshot capture failed on this video frame.';
    showEnhancerToast(msg, 'error');
    return { ok: false, copied: false, downloaded: false, error: msg };
  }

  let copied = false;
  let downloaded = false;

  if (action === 'copy' || action === 'both') {
    copied = await copyBlobToClipboard(blob, canvas);
  }

  if (action === 'download' || action === 'both' || (action === 'copy' && !copied)) {
    downloaded = triggerBlobDownload(blob, filename);
  }

  if (copied && downloaded) {
    showEnhancerToast(`Screenshot copied & saved (${width}×${height})`, 'success');
  } else if (copied) {
    showEnhancerToast(`Screenshot copied to clipboard (${width}×${height})`, 'success');
  } else if (downloaded) {
    const fallbackNote = action === 'copy' ? ' (clipboard blocked, saved file)' : '';
    showEnhancerToast(`Screenshot saved: ${filename}${fallbackNote}`, 'success');
  } else {
    showEnhancerToast('Failed to save or copy screenshot', 'error');
    return { ok: false, copied, downloaded, filename, width, height, error: 'Output failed' };
  }

  return { ok: true, copied, downloaded, filename, width, height };
}
