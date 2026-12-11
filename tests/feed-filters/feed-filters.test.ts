import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FEED_FILTER_SETTINGS } from '../../src/shared/defaults.js';
import type { BlockedChannelEntry, FeedFilterSettings } from '../../src/shared/types.js';
import {
  createFeedFilterController,
  extractFeedCardMeta,
  FEED_FILTER_ATTR,
  FEED_FILTER_STYLE_ID,
} from '../../src/features/feed-filters/controller.js';
import {
  evaluateFeedCard,
  isAutoDubbedCardText,
  isChannelBlocked,
  isSafeRegexPattern,
  matchesBlockedKeyword,
  parseRelativeAgeDays,
  parseViewCount,
  type FeedCardMeta,
} from '../../src/features/feed-filters/engine.js';

function makeMeta(overrides: Partial<FeedCardMeta> = {}): FeedCardMeta {
  return {
    title: 'Building Fast Firefox Extensions',
    channelName: 'Mozilla Devs',
    channelHandle: '@MozillaDevs',
    channelId: 'UCmozilla123',
    viewCount: 50_000,
    ageDays: 5,
    badgeTexts: [],
    isLive: false,
    isPremiere: false,
    isMix: false,
    isAutoDubbed: false,
    watchedPercent: null,
    ...overrides,
  };
}

function makeSettings(
  overrides: Partial<FeedFilterSettings> = {},
): FeedFilterSettings {
  return {
    ...DEFAULT_FEED_FILTER_SETTINGS,
    enabled: true,
    ...overrides,
  };
}

function buildVideoCard(
  doc: Document,
  opts: {
    tag?: string;
    title: string;
    channelName: string;
    channelHref?: string;
    videoHref?: string;
    metaLines?: string[];
    badges?: string[];
    overlayStyle?: 'LIVE' | 'UPCOMING';
    watchedWidth?: string;
  },
): HTMLElement {
  const card = doc.createElement(opts.tag ?? 'ytd-rich-item-renderer');

  const titleLink = doc.createElement('a');
  titleLink.id = 'video-title';
  titleLink.textContent = opts.title;
  titleLink.setAttribute('href', opts.videoHref ?? '/watch?v=dQw4w9WgXcQ');
  card.appendChild(titleLink);

  const channelWrap = doc.createElement('ytd-channel-name');
  const channelLink = doc.createElement('a');
  channelLink.textContent = opts.channelName;
  channelLink.setAttribute('href', opts.channelHref ?? '/@DefaultChannel');
  channelWrap.appendChild(channelLink);
  card.appendChild(channelWrap);

  if (opts.metaLines && opts.metaLines.length > 0) {
    const metaLine = doc.createElement('div');
    metaLine.id = 'metadata-line';
    for (const line of opts.metaLines) {
      const span = doc.createElement('span');
      span.className = 'inline-metadata-item';
      span.textContent = line;
      metaLine.appendChild(span);
    }
    card.appendChild(metaLine);
  }

  if (opts.badges) {
    for (const text of opts.badges) {
      const badge = doc.createElement('badge-shape');
      const inner = doc.createElement('div');
      inner.className = 'yt-badge-shape__text';
      inner.textContent = text;
      badge.appendChild(inner);
      card.appendChild(badge);
    }
  }

  if (opts.overlayStyle) {
    const overlay = doc.createElement('ytd-thumbnail-overlay-time-status-renderer');
    overlay.setAttribute('overlay-style', opts.overlayStyle);
    card.appendChild(overlay);
  }

  if (opts.watchedWidth) {
    const resumeOverlay = doc.createElement('ytd-thumbnail-overlay-resume-playback-renderer');
    const progress = doc.createElement('div');
    progress.id = 'progress';
    progress.style.width = opts.watchedWidth;
    resumeOverlay.appendChild(progress);
    card.appendChild(resumeOverlay);
  }

  return card;
}

describe('Feed Content Filters Engine', () => {
  describe('parseViewCount', () => {
    it('parses standard YouTube view formats accurately', () => {
      expect(parseViewCount('1.2K views')).toBe(1200);
      expect(parseViewCount('450 views')).toBe(450);
      expect(parseViewCount('3.4M views')).toBe(3_400_000);
      expect(parseViewCount('1.1B views')).toBe(1_100_000_000);
      expect(parseViewCount('No views')).toBe(0);
      expect(parseViewCount('12,345 views')).toBe(12_345);
      expect(parseViewCount('1 view')).toBe(1);
      expect(parseViewCount('2.5K watching')).toBe(2500);
    });

    it('returns null for non-view strings', () => {
      expect(parseViewCount('3 days ago')).toBeNull();
      expect(parseViewCount('14:32')).toBeNull();
      expect(parseViewCount('')).toBeNull();
    });
  });

  describe('parseRelativeAgeDays', () => {
    it('parses relative age strings including Streamed/Premiered prefixes', () => {
      expect(parseRelativeAgeDays('Just now')).toBe(0);
      expect(parseRelativeAgeDays('2 hours ago')).toBeCloseTo(2 / 24, 5);
      expect(parseRelativeAgeDays('3 days ago')).toBe(3);
      expect(parseRelativeAgeDays('2 weeks ago')).toBe(14);
      expect(parseRelativeAgeDays('6 months ago')).toBe(180);
      expect(parseRelativeAgeDays('2 years ago')).toBe(730);
      expect(parseRelativeAgeDays('Streamed 4 days ago')).toBe(4);
      expect(parseRelativeAgeDays('Premiered 12 hours ago')).toBeCloseTo(0.5, 5);
    });

    it('returns null for non-age strings', () => {
      expect(parseRelativeAgeDays('1.2K views')).toBeNull();
      expect(parseRelativeAgeDays('LIVE')).toBeNull();
      expect(parseRelativeAgeDays('')).toBeNull();
    });
  });

  describe('isChannelBlocked', () => {
    const now = 1_750_000_000_000;
    const entries: BlockedChannelEntry[] = [
      { identifier: '@SpamCreator', addedAt: now - 10_000 },
      { identifier: 'Clickbait Daily', addedAt: now - 10_000 },
      { identifier: 'UCblocked999', label: 'Labeled Channel', addedAt: now - 10_000 },
      {
        identifier: '@ActiveSnooze',
        addedAt: now - 10_000,
        snoozeUntil: now + 86_400_000,
      },
      {
        identifier: '@ExpiredSnooze',
        addedAt: now - 100_000,
        snoozeUntil: now - 1000,
      },
    ];

    it('matches @handle, channel name, channelId, and label case-insensitively', () => {
      expect(isChannelBlocked('Anything', '@spamcreator', entries, now)).toBe(true);
      expect(isChannelBlocked('clickbait daily', '@other', entries, now)).toBe(true);
      expect(isChannelBlocked('Other', '@other', entries, now, 'ucblocked999')).toBe(true);
      expect(isChannelBlocked('Labeled Channel', '@handle', entries, now)).toBe(true);
      expect(isChannelBlocked('Clean Channel', '@clean', entries, now)).toBe(false);
    });

    it('respects snoozeUntil expiry so expired snoozes no longer block', () => {
      expect(isChannelBlocked('Snoozed', '@ActiveSnooze', entries, now)).toBe(true);
      expect(isChannelBlocked('Expired', '@ExpiredSnooze', entries, now)).toBe(false);
    });
  });

  describe('matchesBlockedKeyword & ReDoS guard', () => {
    it('matches plain case-insensitive keywords and safe /pattern/i regexes', () => {
      expect(matchesBlockedKeyword('TOP 10 SPOILERS Explained', ['spoilers'])).toBe(true);
      expect(matchesBlockedKeyword('Episode 42 Review', ['/^episode\\s+\\d+/i'])).toBe(true);
      expect(matchesBlockedKeyword('Clean Science Video', ['drama', '/^leak:/i'])).toBe(false);
    });

    it('rejects catastrophic nested-quantifier or oversized regex patterns safely', () => {
      expect(isSafeRegexPattern('(a+)+$')).toBe(false);
      expect(isSafeRegexPattern('(a|aa)+')).toBe(false);
      expect(isSafeRegexPattern('(.*a){10}')).toBe(false);
      expect(isSafeRegexPattern('a'.repeat(150))).toBe(false);
      expect(isSafeRegexPattern('^trailer\\b')).toBe(true);

      // Unsafe regex must not hang or throw
      expect(matchesBlockedKeyword('aaaaaaaaaaaaaaaaaaaaaaaaaaaa!', ['/(a+)+$/i'])).toBe(false);
      expect(matchesBlockedKeyword('test', ['/[invalid/i'])).toBe(false);
    });
  });

  describe('isAutoDubbedCardText', () => {
    it('detects auto-dubbed badge text across supported languages', () => {
      const multilingual = [
        'Auto-dubbed',
        '자동 더빙',
        '自动配音',
        '自動吹替',
        'Doblado automáticamente',
        'Doublage automatique',
        'Automatisch synchronisiert',
        'Dublado automaticamente',
      ];

      for (const phrase of multilingual) {
        expect(isAutoDubbedCardText([phrase])).toBe(true);
      }
      expect(isAutoDubbedCardText(['4K', 'CC', 'New'])).toBe(false);
    });
  });

  describe('evaluateFeedCard', () => {
    it('returns show when master switch is disabled', () => {
      const res = evaluateFeedCard(
        makeMeta({ isLive: true, isMix: true, watchedPercent: 100 }),
        makeSettings({
          enabled: false,
          hideLiveStreams: true,
          hideMixes: true,
          hideWatchedCards: true,
        }),
      );
      expect(res).toEqual({ action: 'show', reason: null });
    });

    it('evaluates all hide and dim rules accurately', () => {
      expect(
        evaluateFeedCard(
          makeMeta({ badgeTexts: ['Auto-dubbed'] }),
          makeSettings({ hideAutoDubbedCards: true }),
        ),
      ).toEqual({ action: 'hide', reason: 'auto-dubbed' });

      expect(
        evaluateFeedCard(
          makeMeta({ isLive: true }),
          makeSettings({ hideLiveStreams: true }),
        ),
      ).toEqual({ action: 'hide', reason: 'live-stream' });

      expect(
        evaluateFeedCard(
          makeMeta({ isPremiere: true }),
          makeSettings({ hidePremieres: true }),
        ),
      ).toEqual({ action: 'hide', reason: 'premiere' });

      expect(
        evaluateFeedCard(
          makeMeta({ isMix: true }),
          makeSettings({ hideMixes: true }),
        ),
      ).toEqual({ action: 'hide', reason: 'mix' });

      expect(
        evaluateFeedCard(
          makeMeta({ watchedPercent: 90 }),
          makeSettings({ hideWatchedCards: true }),
        ),
      ).toEqual({ action: 'hide', reason: 'watched' });

      expect(
        evaluateFeedCard(
          makeMeta({ watchedPercent: 90 }),
          makeSettings({ dimWatchedCards: true }),
        ),
      ).toEqual({ action: 'dim', reason: 'watched' });

      expect(
        evaluateFeedCard(
          makeMeta({ watchedPercent: 40 }),
          makeSettings({ dimWatchedCards: true }),
        ),
      ).toEqual({ action: 'show', reason: null });

      expect(
        evaluateFeedCard(
          makeMeta({ viewCount: 250 }),
          makeSettings({ minViews: 1000 }),
        ),
      ).toEqual({ action: 'hide', reason: 'min-views' });

      expect(
        evaluateFeedCard(
          makeMeta({ ageDays: 400 }),
          makeSettings({ maxAgeDays: 90 }),
        ),
      ).toEqual({ action: 'hide', reason: 'max-age' });
    });
  });
});

describe('FeedFilterController (DOM Scanner)', () => {
  beforeEach(() => {
    document.head.textContent = '';
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.head.textContent = '';
    document.body.textContent = '';
  });

  it('hides, dims, and unhides YouTube feed cards on start, settings toggle, and destroy', () => {
    const blockedCard = buildVideoCard(document, {
      title: 'Clickbait Video',
      channelName: 'Blocked Guy',
      channelHref: '/@BlockedGuy',
      metaLines: ['10K views', '1 day ago'],
    });
    const mixCard = buildVideoCard(document, {
      tag: 'ytd-compact-video-renderer',
      title: 'Mix - Lo-fi Beats',
      channelName: 'YouTube',
      videoHref: '/watch?v=abc12345678&list=RDabc12345678&start_radio=1',
    });
    const watchedCard = buildVideoCard(document, {
      title: 'Already Watched Lecture',
      channelName: 'Good Uni',
      channelHref: '/@GoodUni',
      metaLines: ['250K views', '2 weeks ago'],
      watchedWidth: '92%',
    });
    const cleanCard = buildVideoCard(document, {
      title: 'Clean Technical Talk',
      channelName: 'Good Uni',
      channelHref: '/@GoodUni',
      metaLines: ['80K views', '3 days ago'],
    });
    const autoDubCard = buildVideoCard(document, {
      title: 'Dubbed Documentary',
      channelName: 'World Docs',
      channelHref: '/@WorldDocs',
      badges: ['Auto-dubbed'],
      metaLines: ['1.2M views', '5 days ago'],
    });

    document.body.append(blockedCard, mixCard, watchedCard, cleanCard, autoDubCard);

    const controller = createFeedFilterController({
      settings: makeSettings({
        blockedChannels: [{ identifier: '@BlockedGuy', addedAt: Date.now() }],
        hideMixes: true,
        hideAutoDubbedCards: true,
        dimWatchedCards: true,
      }),
    });

    controller.start();

    expect(document.getElementById(FEED_FILTER_STYLE_ID)).not.toBeNull();
    expect(blockedCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(mixCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(autoDubCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(watchedCard.getAttribute(FEED_FILTER_ATTR)).toBe('dim');
    expect(cleanCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();

    // Toggling hideWatchedCards upgrades dimmed card to hidden
    controller.updateSettings(
      makeSettings({
        blockedChannels: [{ identifier: '@BlockedGuy', addedAt: Date.now() }],
        hideWatchedCards: true,
      }),
    );
    expect(watchedCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(mixCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();
    expect(autoDubCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();

    // Disabling master switch unhides everything and removes style & observer cleanly
    controller.updateSettings(makeSettings({ enabled: false, hideWatchedCards: true }));
    expect(blockedCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();
    expect(watchedCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();
    expect(document.getElementById(FEED_FILTER_STYLE_ID)).toBeNull();
    expect(controller.isObserving()).toBe(false);

    // Re-enable and then destroy removes style and attributes
    controller.updateSettings(makeSettings({ hideWatchedCards: true }));
    expect(watchedCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(document.getElementById(FEED_FILTER_STYLE_ID)).not.toBeNull();
    expect(controller.isObserving()).toBe(true);

    controller.destroy();
    expect(watchedCard.getAttribute(FEED_FILTER_ATTR)).toBeNull();
    expect(document.getElementById(FEED_FILTER_STYLE_ID)).toBeNull();
    expect(controller.isObserving()).toBe(false);
  });

  it('has strict zero-footprint when OFF or when no feed filters are active', () => {
    const card = buildVideoCard(document, {
      title: 'Live Stream Video',
      channelName: 'Streamer',
      channelHref: '/@Streamer',
      overlayStyle: 'LIVE',
      metaLines: ['1.2K watching'],
    });
    document.body.appendChild(card);

    // Case 1: master enabled === false even with rules toggled on
    const offController = createFeedFilterController({
      settings: makeSettings({ enabled: false, hideLiveStreams: true }),
    });
    offController.start();
    expect(document.getElementById(FEED_FILTER_STYLE_ID)).toBeNull();
    expect(offController.isObserving()).toBe(false);
    expect(card.hasAttribute(FEED_FILTER_ATTR)).toBe(false);
    offController.destroy();

    // Case 2: enabled === true but zero active filters (all toggles off, empty lists)
    const idleController = createFeedFilterController({
      settings: makeSettings({ enabled: true }),
    });
    idleController.start();
    expect(document.getElementById(FEED_FILTER_STYLE_ID)).toBeNull();
    expect(idleController.isObserving()).toBe(false);
    expect(card.hasAttribute(FEED_FILTER_ATTR)).toBe(false);
    idleController.destroy();
  });

  it('extracts live/premiere overlays and skips inner yt-lockup-view-model wrapped by ytd-rich-item-renderer', () => {
    const outer = document.createElement('ytd-rich-item-renderer');
    const inner = buildVideoCard(document, {
      tag: 'yt-lockup-view-model',
      title: 'Live Coding Stream',
      channelName: 'Dev Stream',
      channelHref: '/@DevStream',
      overlayStyle: 'LIVE',
      metaLines: ['1.5K watching'],
    });
    outer.appendChild(inner);
    document.body.appendChild(outer);

    const meta = extractFeedCardMeta(outer);
    expect(meta.isLive).toBe(true);
    expect(meta.viewCount).toBe(1500);

    const controller = createFeedFilterController({
      settings: makeSettings({ hideLiveStreams: true }),
    });
    controller.start();

    expect(outer.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    expect(inner.getAttribute(FEED_FILTER_ATTR)).toBeNull();
    controller.destroy();
  });

  it('batches MutationObserver scans when new cards are appended dynamically', async () => {
    const controller = createFeedFilterController({
      settings: makeSettings({ blockedKeywords: ['spoilers'] }),
    });
    controller.start();

    const dynamicCard = buildVideoCard(document, {
      title: 'Ending SPOILERS Breakdown',
      channelName: 'Movies',
      channelHref: '/@Movies',
      metaLines: ['10K views', '1 day ago'],
    });
    document.body.appendChild(dynamicCard);

    await new Promise((r) => setTimeout(r, 220));

    expect(dynamicCard.getAttribute(FEED_FILTER_ATTR)).toBe('hide');
    controller.destroy();
  });

  it('has zero innerHTML, outerHTML, insertAdjacentHTML, eval, or new Function in source files', () => {
    const files = ['engine.ts', 'controller.ts', 'index.ts'];
    const forbidden = /\b(innerHTML|outerHTML|insertAdjacentHTML|eval\s*\(|new\s+Function)\b/;
    for (const file of files) {
      const content = readFileSync(
        resolve(process.cwd(), 'src/features/feed-filters', file),
        'utf8',
      );
      // Strip block/line comments before checking code
      const stripped = content
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      expect(forbidden.test(stripped), `Forbidden sink found in ${file}`).toBe(false);
    }
  });
});
