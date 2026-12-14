/**
 * Batched DOM Card Scanner & Controller for YouTube Feed Content Filters.
 *
 * Uses a single lightweight stylesheet (`textContent` only) and rAF/throttled
 * MutationObserver passes so scrolling thousands of cards causes zero layout thrash.
 * Strictly zero innerHTML / outerHTML / insertAdjacentHTML / eval usage.
 */

import { DEFAULT_FEED_FILTER_SETTINGS } from '../../shared/defaults.js';
import type { FeedFilterSettings } from '../../shared/types.js';
import { createYouTubeLifecycleHub, type YouTubeLifecycleHub } from '../../shared/youtube.js';
import {
  evaluateFeedCard,
  hasActiveFeedFilters,
  isAutoDubbedCardText,
  parseRelativeAgeDays,
  parseViewCount,
  type FeedCardMeta,
} from './engine.js';

export const FEED_FILTER_STYLE_ID = 'ytpp-feed-filters-style';
export const FEED_FILTER_ATTR = 'data-ytpp-ff';

export const FEED_FILTER_CSS = [
  `[${FEED_FILTER_ATTR}="hide"] { display: none !important; }`,
  `[${FEED_FILTER_ATTR}="dim"] { opacity: 0.38 !important; transition: opacity 0.2s ease; }`,
  `[${FEED_FILTER_ATTR}="dim"]:hover { opacity: 0.92 !important; }`,
].join('\n');

const CARD_SELECTOR = [
  'ytd-rich-item-renderer',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-grid-video-renderer',
  'yt-lockup-view-model',
  'ytd-radio-renderer',
  'ytd-compact-radio-renderer',
].join(', ');

const SCAN_THROTTLE_MS = 120;

function cleanText(node: Element | null | undefined): string {
  return node?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function parseChannelFromHref(href: string): { handle: string; channelId: string } {
  const trimmed = href.trim();
  if (!trimmed) {
    return { handle: '', channelId: '' };
  }
  const handleMatch = trimmed.match(/\/(@[^/?#]+)/);
  if (handleMatch && handleMatch[1]) {
    return { handle: handleMatch[1], channelId: '' };
  }
  const idMatch = trimmed.match(/\/channel\/([^/?#]+)/);
  if (idMatch && idMatch[1]) {
    return { handle: '', channelId: idMatch[1] };
  }
  return { handle: '', channelId: '' };
}

function parseWatchedProgressPercent(card: Element): number | null {
  const bar = card.querySelector<HTMLElement>(
    'ytd-thumbnail-overlay-resume-playback-renderer #progress, #progress.ytd-thumbnail-overlay-resume-playback-renderer, .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment, .yt-thumbnail-overlay-progress-bar-view-model__progress-bar-fill',
  );
  if (!bar) {
    return null;
  }
  const rawWidth = bar.style.width || bar.getAttribute('style') || '';
  const match = rawWidth.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match || !match[1]) {
    return null;
  }
  const pct = Number.parseFloat(match[1]);
  return Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : null;
}

/**
 * Safely extracts structured metadata from a YouTube feed video card element.
 */
export function extractFeedCardMeta(card: Element): FeedCardMeta {
  // 1. Title
  const titleEl =
    card.querySelector('#video-title') ??
    card.querySelector('a#video-title-link') ??
    card.querySelector('h3 a.yt-lockup-metadata-view-model-wiz__title') ??
    card.querySelector('.yt-lockup-metadata-view-model__title') ??
    card.querySelector('h3');

  const title =
    cleanText(titleEl) ||
    titleEl?.getAttribute('title')?.trim() ||
    titleEl?.getAttribute('aria-label')?.trim() ||
    '';

  // 2. Channel name, handle, and ID
  const channelLink =
    card.querySelector<HTMLAnchorElement>('ytd-channel-name a[href]') ??
    card.querySelector<HTMLAnchorElement>('a[href*="/@"], a[href*="/channel/"]');

  const channelNameEl =
    channelLink ??
    card.querySelector('ytd-channel-name #text') ??
    card.querySelector('ytd-channel-name') ??
    card.querySelector('.yt-content-metadata-view-model-wiz__metadata-row span') ??
    card.querySelector('.yt-content-metadata-view-model__metadata-row span');

  const channelName = cleanText(channelNameEl);
  const href = channelLink?.getAttribute('href') ?? '';
  const { handle: channelHandle, channelId } = parseChannelFromHref(href);

  // 3. Metadata lines (views, age, watching)
  const metaNodes = card.querySelectorAll(
    '#metadata-line span, .inline-metadata-item, .yt-content-metadata-view-model-wiz__metadata-text, .yt-content-metadata-view-model__metadata-text',
  );

  let viewCount: number | null = null;
  let ageDays: number | null = null;
  let metaIndicatesLive = false;
  let metaIndicatesPremiere = false;
  const badgeTexts: string[] = [];

  for (const node of metaNodes) {
    const text = cleanText(node);
    if (!text) {
      continue;
    }
    badgeTexts.push(text);

    if (viewCount === null) {
      const parsedViews = parseViewCount(text);
      if (parsedViews !== null) {
        viewCount = parsedViews;
      }
    }
    if (ageDays === null) {
      const parsedAge = parseRelativeAgeDays(text);
      if (parsedAge !== null) {
        ageDays = parsedAge;
      }
    }
    if (/\bwatching(?:\s+now)?$/i.test(text)) {
      metaIndicatesLive = true;
    }
    if (/\b(?:premiere|premieres|premiering|scheduled\s+for)\b/i.test(text)) {
      metaIndicatesPremiere = true;
    }
  }

  // 4. Badges & overlays
  const badgeNodes = card.querySelectorAll(
    'ytd-badge-supported-renderer, badge-shape, .yt-badge-shape__text, .badge-style-type-live-now, .badge-style-type-live-now-alternate, ytd-thumbnail-overlay-time-status-renderer',
  );
  for (const badge of badgeNodes) {
    const text = cleanText(badge);
    if (text) {
      badgeTexts.push(text);
    }
  }

  const hasLiveOverlay =
    card.querySelector(
      '[overlay-style="LIVE"], .badge-style-type-live-now, .badge-style-type-live-now-alternate',
    ) !== null;
  const hasLiveBadgeText = badgeTexts.some((t) => /^live(?:\s+now)?$/i.test(t));
  const isLive = hasLiveOverlay || hasLiveBadgeText || metaIndicatesLive;

  const hasUpcomingOverlay = card.querySelector('[overlay-style="UPCOMING"]') !== null;
  const hasPremiereBadgeText = badgeTexts.some((t) =>
    /^(?:premiere|premieres|premiering|upcoming)$/i.test(t),
  );
  const isPremiere = hasUpcomingOverlay || hasPremiereBadgeText || metaIndicatesPremiere;

  // 5. Mix / Radio detection
  const tagName = card.tagName.toLowerCase();
  let isMix =
    tagName === 'ytd-radio-renderer' || tagName === 'ytd-compact-radio-renderer';
  if (!isMix) {
    const links = card.querySelectorAll<HTMLAnchorElement>('a[href]');
    for (const link of links) {
      const linkHref = link.getAttribute('href') ?? '';
      if (
        linkHref.includes('start_radio=1') ||
        /[?&]list=RD/i.test(linkHref)
      ) {
        isMix = true;
        break;
      }
    }
  }
  if (!isMix) {
    isMix = badgeTexts.some((t) => /^mix$/i.test(t));
  }

  // 6. Auto-dubbed detection
  const isAutoDubbed = isAutoDubbedCardText(badgeTexts);

  // 7. Watched progress bar
  const watchedPercent = parseWatchedProgressPercent(card);

  return {
    title,
    channelName,
    channelHandle,
    channelId,
    viewCount,
    ageDays,
    badgeTexts,
    isLive,
    isPremiere,
    isMix,
    isAutoDubbed,
    watchedPercent,
  };
}

export interface FeedFilterControllerOptions {
  settings?: FeedFilterSettings;
  doc?: Document;
  win?: Window;
  now?: () => number;
  lifecycleHub?: YouTubeLifecycleHub;
}

export class FeedFilterController {
  private settings: FeedFilterSettings;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly now: () => number;
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  private started = false;
  private destroyed = false;
  private navListenersAttached = false;
  private observer: MutationObserver | null = null;
  private rafId: number | null = null;
  private idleId: number | null = null;
  private throttleTimerId: ReturnType<typeof setTimeout> | null = null;
  private lastScanMs = 0;
  private dirtyWhileHidden = false;
  private settingsSignature = '';
  private cardMemo = new WeakMap<Element, string>();
  private evaluationCount = 0;

  private readonly boundHandleNav = () => this.scheduleScan();
  private readonly boundHandleVisibility = () => {
    if (!this.doc.hidden && this.dirtyWhileHidden) {
      this.dirtyWhileHidden = false;
      this.scheduleScan();
    }
  };

  constructor(options: FeedFilterControllerOptions = {}) {
    this.settings = options.settings ?? { ...DEFAULT_FEED_FILTER_SETTINGS };
    this.doc = options.doc ?? document;
    this.win = options.win ?? window;
    this.now = options.now ?? (() => Date.now());
    this.ownsLifecycleHub = !options.lifecycleHub;
    this.lifecycleHub =
      options.lifecycleHub ??
      createYouTubeLifecycleHub({ targetWindow: this.win, doc: this.doc });
    this.settingsSignature = this.computeSettingsSignature(this.settings);
  }

  public isObserving(): boolean {
    return this.observer !== null;
  }

  /** Number of full card evaluations performed (excludes WeakMap cache hits). */
  public getEvaluationCount(): number {
    return this.evaluationCount;
  }

  public start(): void {
    if (this.destroyed || this.started) {
      return;
    }
    this.started = true;

    // Strict zero-footprint when OFF or no filters are active:
    // inject ZERO <style>, attach ZERO MutationObserver, touch ZERO DOM nodes.
    if (!hasActiveFeedFilters(this.settings, this.now())) {
      return;
    }

    this.activateRuntime();
  }

  public updateSettings(next: FeedFilterSettings): void {
    this.settings = next;
    this.settingsSignature = this.computeSettingsSignature(next);
    if (this.destroyed || !this.started) {
      return;
    }
    if (!hasActiveFeedFilters(this.settings, this.now())) {
      this.deactivateRuntime();
      return;
    }
    this.activateRuntime();
  }

  public getSettings(): FeedFilterSettings {
    return this.settings;
  }

  /**
   * Immediately scans all video cards in the document and updates `data-ytpp-ff`.
   * Memoizes evaluated cards via WeakMap so unchanged cards are skipped in O(1).
   */
  public scanNow(): { scanned: number; hidden: number; dimmed: number } {
    if (this.destroyed) {
      return { scanned: 0, hidden: 0, dimmed: 0 };
    }

    this.cancelScheduledScan();
    const nowMs = this.now();
    this.lastScanMs = nowMs;

    if (!hasActiveFeedFilters(this.settings, nowMs)) {
      this.deactivateRuntime();
      return { scanned: 0, hidden: 0, dimmed: 0 };
    }

    this.ensureStyle();

    const candidates = this.doc.querySelectorAll(CARD_SELECTOR);
    let scanned = 0;
    let hidden = 0;
    let dimmed = 0;

    for (const card of candidates) {
      // Avoid double-evaluating inner yt-lockup-view-model wrapped by ytd-rich-item-renderer
      if (
        card.tagName.toLowerCase() === 'yt-lockup-view-model' &&
        card.parentElement?.closest('ytd-rich-item-renderer') !== null
      ) {
        if (card.hasAttribute(FEED_FILTER_ATTR)) {
          card.removeAttribute(FEED_FILTER_ATTR);
        }
        continue;
      }

      scanned += 1;
      const sig = this.buildCardSignature(card);
      if (this.cardMemo.get(card) === sig) {
        const cachedAttr = card.getAttribute(FEED_FILTER_ATTR);
        if (cachedAttr === 'hide') {
          hidden += 1;
        } else if (cachedAttr === 'dim') {
          dimmed += 1;
        }
        continue;
      }

      this.evaluationCount += 1;
      const meta = extractFeedCardMeta(card);
      const decision = evaluateFeedCard(meta, this.settings, nowMs);
      this.cardMemo.set(card, sig);

      const currentAttr = card.getAttribute(FEED_FILTER_ATTR);

      if (decision.action === 'show') {
        if (currentAttr !== null) {
          card.removeAttribute(FEED_FILTER_ATTR);
        }
      } else {
        if (currentAttr !== decision.action) {
          card.setAttribute(FEED_FILTER_ATTR, decision.action);
        }
        if (decision.action === 'hide') {
          hidden += 1;
        } else if (decision.action === 'dim') {
          dimmed += 1;
        }
      }
    }

    return { scanned, hidden, dimmed };
  }

  public scheduleScan(): void {
    if (
      this.destroyed ||
      !hasActiveFeedFilters(this.settings, this.now()) ||
      this.rafId !== null ||
      this.idleId !== null ||
      this.throttleTimerId !== null
    ) {
      return;
    }

    if (this.doc.hidden) {
      this.dirtyWhileHidden = true;
      return;
    }

    const elapsed = this.now() - this.lastScanMs;
    const winWithIdle = this.win as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };

    const runBatched = () => {
      this.throttleTimerId = null;
      if (this.destroyed || this.doc.hidden) {
        if (this.doc.hidden) {
          this.dirtyWhileHidden = true;
        }
        return;
      }
      if (typeof winWithIdle.requestIdleCallback === 'function') {
        this.idleId = winWithIdle.requestIdleCallback(
          () => {
            this.idleId = null;
            this.scanNow();
          },
          { timeout: 200 },
        );
      } else if (typeof this.win.requestAnimationFrame === 'function') {
        this.rafId = this.win.requestAnimationFrame(() => {
          this.rafId = null;
          this.scanNow();
        });
      } else {
        this.scanNow();
      }
    };

    if (elapsed >= SCAN_THROTTLE_MS) {
      runBatched();
    } else {
      this.throttleTimerId = setTimeout(runBatched, SCAN_THROTTLE_MS - elapsed);
    }
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.started = false;
    this.deactivateRuntime();
  }

  private computeSettingsSignature(s: FeedFilterSettings): string {
    return JSON.stringify([
      s.enabled,
      s.hideAutoDubbedCards,
      s.hideLiveStreams,
      s.hidePremieres,
      s.hideMixes,
      s.hideWatchedCards,
      s.dimWatchedCards,
      s.minViews,
      s.maxAgeDays,
      s.blockedKeywords,
      s.blockedChannels.map((c) => `${c.identifier}:${c.snoozeUntil ?? ''}`),
    ]);
  }

  private buildCardSignature(card: Element): string {
    const titleText =
      card.querySelector('#video-title, a#video-title-link, h3')?.textContent?.trim() ?? '';
    const chText =
      card.querySelector('ytd-channel-name, a[href*="/@"], a[href*="/channel/"]')?.textContent?.trim() ?? '';
    const metaText =
      card.querySelector('#metadata-line')?.textContent?.trim() ?? '';
    const progressEl = card.querySelector<HTMLElement>(
      'ytd-thumbnail-overlay-resume-playback-renderer #progress, .ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment',
    );
    const progressW = progressEl?.style.width ?? '';
    const badgeCount = card.querySelectorAll(
      'ytd-badge-supported-renderer, badge-shape, [overlay-style]',
    ).length;
    return `${this.settingsSignature}|${titleText}|${chText}|${metaText}|${progressW}|${badgeCount}`;
  }

  private activateRuntime(): void {
    this.ensureStyle();

    if (!this.observer && typeof MutationObserver !== 'undefined') {
      const target = this.doc.body ?? this.doc.documentElement;
      if (target) {
        this.observer = new MutationObserver((mutations) => {
          if (!hasActiveFeedFilters(this.settings, this.now())) {
            this.deactivateRuntime();
            return;
          }
          if (this.doc.hidden) {
            this.dirtyWhileHidden = true;
            return;
          }
          for (const m of mutations) {
            if (m.addedNodes.length > 0) {
              this.scheduleScan();
              return;
            }
          }
        });
        this.observer.observe(target, { childList: true, subtree: true });
      }
    }

    if (!this.navListenersAttached) {
      this.navListenersAttached = true;
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.boundHandleNav());
      this.doc.addEventListener('visibilitychange', this.boundHandleVisibility);
    }

    this.scanNow();
  }

  private deactivateRuntime(): void {
    this.cancelScheduledScan();
    this.dirtyWhileHidden = false;
    this.cardMemo = new WeakMap<Element, string>();

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (this.navListenersAttached) {
      this.navListenersAttached = false;
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.doc.removeEventListener('visibilitychange', this.boundHandleVisibility);
    }
    if (this.destroyed && this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }

    this.clearAllCardAttributes();

    const styleEl = this.doc.getElementById(FEED_FILTER_STYLE_ID);
    if (styleEl) {
      styleEl.remove();
    }
  }

  private ensureStyle(): void {
    let styleEl = this.doc.getElementById(FEED_FILTER_STYLE_ID);
    if (!styleEl) {
      styleEl = this.doc.createElement('style');
      styleEl.id = FEED_FILTER_STYLE_ID;
      styleEl.textContent = FEED_FILTER_CSS;
      (this.doc.head ?? this.doc.documentElement).appendChild(styleEl);
    } else if (styleEl.textContent !== FEED_FILTER_CSS) {
      styleEl.textContent = FEED_FILTER_CSS;
    }
  }

  private clearAllCardAttributes(): void {
    const marked = this.doc.querySelectorAll(`[${FEED_FILTER_ATTR}]`);
    for (const node of marked) {
      node.removeAttribute(FEED_FILTER_ATTR);
    }
  }

  private cancelScheduledScan(): void {
    const winWithIdle = this.win as Window & {
      cancelIdleCallback?: (id: number) => void;
    };
    if (this.idleId !== null && typeof winWithIdle.cancelIdleCallback === 'function') {
      winWithIdle.cancelIdleCallback(this.idleId);
      this.idleId = null;
    }
    if (this.rafId !== null && typeof this.win.cancelAnimationFrame === 'function') {
      this.win.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.throttleTimerId !== null) {
      clearTimeout(this.throttleTimerId);
      this.throttleTimerId = null;
    }
  }
}

export function createFeedFilterController(
  options?: FeedFilterControllerOptions,
): FeedFilterController {
  return new FeedFilterController(options);
}
