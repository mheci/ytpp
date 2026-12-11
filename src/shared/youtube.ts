import { sanitizeText } from './dom.js';
import type { PageType } from './types.js';

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function toUrl(input: string | URL): URL | null {
  if (input instanceof URL) return input;
  try {
    return new URL(input);
  } catch {
    try {
      return new URL(input, 'https://www.youtube.com');
    } catch {
      return null;
    }
  }
}

export function isValidVideoId(id: string | null | undefined): id is string {
  return typeof id === 'string' && VIDEO_ID_REGEX.test(id);
}

/**
 * Extracts a validated 11-character YouTube video ID from standard watch,
 * shorts, embed, live, or youtu.be URLs.
 */
export function extractVideoId(input: string | URL): string | null {
  const url = toUrl(input);
  if (!url) return null;

  const host = url.hostname.toLowerCase();
  const isYtHost =
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com');

  if (!isYtHost) return null;

  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0] ?? null;
    return isValidVideoId(id) ? id : null;
  }

  const vParam = url.searchParams.get('v');
  if (isValidVideoId(vParam)) return vParam;

  const pathMatch = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$)/);
  if (pathMatch && isValidVideoId(pathMatch[1])) {
    return pathMatch[1];
  }

  return null;
}

export function detectPageType(input: string | URL): PageType {
  const url = toUrl(input);
  if (!url) return 'other';
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/') return 'home';
  if (path === '/watch') return 'watch';
  if (path === '/shorts' || path.startsWith('/shorts/')) return 'shorts';
  if (path === '/results') return 'search';
  if (path === '/feed/subscriptions') return 'subscriptions';
  if (path === '/playlist') return 'playlist';
  if (
    path.startsWith('/@') ||
    path.startsWith('/channel/') ||
    path.startsWith('/c/') ||
    path.startsWith('/user/')
  ) {
    return 'channel';
  }
  return 'other';
}

export function isShortsUrl(input: string | URL): boolean {
  const url = toUrl(input);
  if (!url) return false;
  return /^\/shorts\/[a-zA-Z0-9_-]{11}(?:\/|$)/.test(url.pathname);
}

export function shortsToWatchUrl(input: string | URL): string | null {
  if (!isShortsUrl(input)) return null;
  const videoId = extractVideoId(input);
  if (!videoId) return null;
  const url = toUrl(input);
  const next = new URL('https://www.youtube.com/watch');
  next.searchParams.set('v', videoId);
  const t = url?.searchParams.get('t');
  if (t) next.searchParams.set('t', t);
  return next.toString();
}

export function parseTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Plain numeric seconds (with optional trailing "s")
  if (/^\d+(?:\.\d+)?s?$/i.test(trimmed)) {
    const val = Number.parseFloat(trimmed.replace(/s$/i, ''));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  // YouTube h/m/s format: e.g. 1h2m30s, 4m12s, 90s
  const hmsMatch = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/i);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const h = hmsMatch[1] ? Number.parseInt(hmsMatch[1], 10) : 0;
    const m = hmsMatch[2] ? Number.parseInt(hmsMatch[2], 10) : 0;
    const s = hmsMatch[3] ? Number.parseFloat(hmsMatch[3]) : 0;
    const total = h * 3600 + m * 60 + s;
    return Number.isFinite(total) && total >= 0 ? total : null;
  }

  // Colon format: MM:SS or HH:MM:SS (with optional decimals)
  const parts = trimmed.split(':');
  if (parts.length === 2 || parts.length === 3) {
    const nums = parts.map((p) => Number.parseFloat(p));
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (nums.length === 2) {
      const [m, s] = nums;
      return (m ?? 0) * 60 + (s ?? 0);
    }
    const [h, m, s] = nums;
    return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
  }

  return null;
}

export function extractUrlTimestampSec(input: string | URL): number | null {
  const url = toUrl(input);
  if (!url) return null;
  const param = url.searchParams.get('t') ?? url.searchParams.get('start');
  if (param) return parseTimestamp(param);
  const hashMatch = url.hash.match(/t=([^&]+)/);
  if (hashMatch && hashMatch[1]) return parseTimestamp(hashMatch[1]);
  return null;
}

export function formatTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const secStr = secs.toString().padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secStr}`;
  }
  return `${mins}:${secStr}`;
}

export function formatDurationHuman(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const total = Math.round(seconds);
  const days = Math.floor(total / 86400);
  const hrs = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  if (mins > 0) return secs > 0 && mins < 10 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

export function getVideoThumbnailUrl(
  videoId: string,
  quality: 'default' | 'mqdefault' | 'hqdefault' | 'hq2' | 'maxresdefault' = 'mqdefault',
): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${quality}.jpg`;
}

export function getVideoElement(root: ParentNode = document): HTMLVideoElement | null {
  return (
    root.querySelector<HTMLVideoElement>('video.html5-main-video') ??
    root.querySelector<HTMLVideoElement>('#movie_player video') ??
    root.querySelector<HTMLVideoElement>('ytd-player video') ??
    root.querySelector<HTMLVideoElement>('video')
  );
}

export function getPlayerElement(root: ParentNode = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('#movie_player') ??
    root.querySelector<HTMLElement>('.html5-video-player') ??
    root.querySelector<HTMLElement>('ytd-player')
  );
}

export interface WatchPageMetadata {
  title: string;
  channelName: string;
  channelId: string;
  channelUrl: string;
}

export function extractWatchMetadata(doc: Document = document): WatchPageMetadata {
  const titleEl =
    doc.querySelector('ytd-watch-metadata h1 yt-formatted-string') ??
    doc.querySelector('h1.ytd-watch-metadata') ??
    doc.querySelector('h1.title yt-formatted-string') ??
    doc.querySelector('meta[name="title"]');

  let title = '';
  if (titleEl) {
    title =
      titleEl.tagName.toLowerCase() === 'meta'
        ? sanitizeText(titleEl.getAttribute('content') ?? '', 300)
        : sanitizeText(titleEl.textContent ?? '', 300);
  }
  if (!title && doc.title) {
    title = sanitizeText(doc.title.replace(/\s*-\s*YouTube$/i, ''), 300);
  }

  const channelLink =
    doc.querySelector<HTMLAnchorElement>(
      'ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a',
    ) ?? doc.querySelector<HTMLAnchorElement>('#upload-info ytd-channel-name a');

  const channelName = sanitizeText(channelLink?.textContent ?? '', 160);
  const rawHref = channelLink?.getAttribute('href') ?? '';
  const channelUrl = rawHref
    ? rawHref.startsWith('http')
      ? rawHref
      : `https://www.youtube.com${rawHref.startsWith('/') ? '' : '/'}${rawHref}`
    : '';

  let channelId = '';
  const metaChannelId = doc.querySelector('meta[itemprop="channelId"]')?.getAttribute('content');
  if (metaChannelId) {
    channelId = sanitizeText(metaChannelId, 120);
  } else if (rawHref) {
    const cleanPath = rawHref.replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '');
    const idMatch = cleanPath.match(/\/(?:channel|c|user)\/([^/?#]+)/);
    if (idMatch && idMatch[1]) {
      channelId = idMatch[1];
    } else if (cleanPath.startsWith('/@')) {
      channelId = cleanPath.slice(1).split('/')[0] ?? '';
    }
  }
  if (!channelId && channelName) {
    channelId = channelName.toLowerCase().replace(/\s+/g, '-');
  }

  return {
    title: title || 'Untitled Video',
    channelName: channelName || 'Unknown Channel',
    channelId,
    channelUrl,
  };
}
