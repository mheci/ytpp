import { describe, expect, it, afterEach } from 'vitest';
import {
  detectPageType,
  extractUrlTimestampSec,
  extractVideoId,
  extractWatchMetadata,
  formatDurationHuman,
  formatRelativeTime,
  formatTimestamp,
  getPlayerElement,
  getVideoElement,
  getVideoThumbnailUrl,
  isShortsUrl,
  isValidVideoId,
  parseTimestamp,
  shortsToWatchUrl,
} from '../../src/shared/youtube.js';
import { clearChildren, el } from '../../src/shared/dom.js';

describe('shared/youtube', () => {
  afterEach(() => {
    clearChildren(document.body);
  });

  it('validates and extracts video IDs across all YouTube URL shapes', () => {
    expect(isValidVideoId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidVideoId('short')).toBe(false);
    expect(isValidVideoId('dQw4w9WgXcQ!')).toBe(false);

    expect(extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://m.youtube.com/watch?v=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(extractVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(extractVideoId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(extractVideoId('https://www.youtube.com/watch?v=invalid')).toBeNull();
  });

  it('detects YouTube page types accurately', () => {
    expect(detectPageType('https://www.youtube.com/')).toBe('home');
    expect(detectPageType('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('watch');
    expect(detectPageType('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('shorts');
    expect(detectPageType('https://www.youtube.com/results?search_query=rust')).toBe('search');
    expect(detectPageType('https://www.youtube.com/feed/subscriptions')).toBe('subscriptions');
    expect(detectPageType('https://www.youtube.com/playlist?list=PL123')).toBe('playlist');
    expect(detectPageType('https://www.youtube.com/@veritasium')).toBe('channel');
    expect(detectPageType('https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA')).toBe('channel');
    expect(detectPageType('https://www.youtube.com/account')).toBe('other');
  });

  it('detects Shorts URLs and rewrites them to standard watch URLs', () => {
    expect(isShortsUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(true);
    expect(isShortsUrl('https://www.youtube.com/shorts/')).toBe(false);
    expect(isShortsUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);

    expect(shortsToWatchUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    expect(shortsToWatchUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ?t=12')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12',
    );
    expect(shortsToWatchUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });

  it('parses and formats timestamps and human durations', () => {
    expect(parseTimestamp('90')).toBe(90);
    expect(parseTimestamp('90s')).toBe(90);
    expect(parseTimestamp('1m30s')).toBe(90);
    expect(parseTimestamp('1h2m3s')).toBe(3723);
    expect(parseTimestamp('14:32')).toBe(872);
    expect(parseTimestamp('1:02:03')).toBe(3723);
    expect(parseTimestamp('not-a-time')).toBeNull();

    expect(extractUrlTimestampSec('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=2m15s')).toBe(135);
    expect(extractUrlTimestampSec('https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=45s')).toBe(45);
    expect(extractUrlTimestampSec('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();

    expect(formatTimestamp(0)).toBe('0:00');
    expect(formatTimestamp(65)).toBe('1:05');
    expect(formatTimestamp(3661)).toBe('1:01:01');
    expect(formatTimestamp(-5)).toBe('0:00');

    expect(formatDurationHuman(0)).toBe('0s');
    expect(formatDurationHuman(42)).toBe('42s');
    expect(formatDurationHuman(125)).toBe('2m 5s');
    expect(formatDurationHuman(3660)).toBe('1h 1m');
    expect(formatDurationHuman(90000)).toBe('1d 1h');

    const now = 1_700_000_000_000;
    expect(formatRelativeTime(now - 10_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago');
    expect(formatRelativeTime(now - 3 * 3600_000, now)).toBe('3h ago');
    expect(formatRelativeTime(now - 26 * 3600_000, now)).toBe('yesterday');
    expect(formatRelativeTime(now - 5 * 86400_000, now)).toBe('5d ago');
  });

  it('finds player/video DOM elements and extracts watch metadata', () => {
    const player = el('div', { id: 'movie_player', className: 'html5-video-player' });
    const video = el('video', { className: 'html5-main-video' });
    player.appendChild(video);

    const metaWrap = el('div');
    const watchMeta = document.createElement('ytd-watch-metadata');
    const h1 = el('h1');
    const titleNode = document.createElement('yt-formatted-string');
    titleNode.textContent = '  Understanding IndexedDB Internals  ';
    h1.appendChild(titleNode);
    const channelWrap = document.createElement('ytd-channel-name');
    const channelLink = el('a', { href: '/@devtools', text: 'DevTools Lab' });
    channelWrap.appendChild(channelLink);
    watchMeta.append(h1, channelWrap);
    metaWrap.append(player, watchMeta);
    document.body.appendChild(metaWrap);

    expect(getVideoElement(document)).toBe(video);
    expect(getPlayerElement(document)).toBe(player);

    const meta = extractWatchMetadata(document);
    expect(meta.title).toBe('Understanding IndexedDB Internals');
    expect(meta.channelName).toBe('DevTools Lab');
    expect(meta.channelId).toBe('@devtools');
    expect(meta.channelUrl).toBe('https://www.youtube.com/@devtools');

    expect(getVideoThumbnailUrl('dQw4w9WgXcQ', 'hq2')).toBe(
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg',
    );
  });
});
