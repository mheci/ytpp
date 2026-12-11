import { DEFAULT_RYD_SETTINGS } from '@shared/defaults';
import { sendMessage } from '@shared/messages';
import type { ReturnYouTubeDislikeSettings, RydVoteData } from '@shared/types';
import { isValidVideoId } from '@shared/youtube';

export const RYD_STYLE_ID = 'ytpp-ryd-style';
export const RYD_COUNT_CLASS = 'ytpp-ryd-count';
export const RYD_RATIO_BAR_ID = 'ytpp-ryd-ratio-bar';
export const RYD_BUTTON_ATTR = 'data-ytpp-ryd-btn';
export const RYD_PILL_ATTR = 'data-ytpp-ryd-pill';

const RYD_STYLES = `
button[${RYD_BUTTON_ATTR}="true"] {
  width: auto !important;
  min-width: 52px !important;
  padding-inline: 12px !important;
  gap: 6px !important;
}

.${RYD_COUNT_CLASS} {
  font-size: 14px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  margin-left: 2px;
}

[${RYD_PILL_ATTR}="true"],
yt-segmented-like-dislike-button-view-model:has(#${RYD_RATIO_BAR_ID}),
ytd-segmented-like-dislike-button-renderer:has(#${RYD_RATIO_BAR_ID}),
segmented-like-dislike-button-view-model:has(#${RYD_RATIO_BAR_ID}) {
  position: relative !important;
}

#${RYD_RATIO_BAR_ID} {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: -5px;
  height: 2.5px;
  border-radius: 999px;
  background: rgba(144, 144, 144, 0.35);
  overflow: hidden;
  display: flex;
  pointer-events: none;
}

#${RYD_RATIO_BAR_ID} .ytpp-ryd-ratio-fill {
  height: 100%;
  background: var(--yt-spec-text-primary, #f1f1f1);
  border-radius: 999px;
  transition: width 200ms ease;
}
`;

export interface RydTransport {
  fetchVotes(videoId: string): Promise<RydVoteData | null>;
}

export interface RydControllerOptions {
  readonly settings?: ReturnYouTubeDislikeSettings;
  readonly transport?: RydTransport;
  readonly doc?: Document;
  /** Max time in ms to wait for YouTube's dislike button to appear in the DOM. Default: 8000 */
  readonly domWaitTimeoutMs?: number;
}

/**
 * Formats a non-negative integer count using compact notation (e.g., 1.2K, 45K, 1.3M).
 */
export function formatCompactCount(count: number, locale = 'en-US'): string {
  const safe = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
  try {
    return new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(safe);
  } catch {
    if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
    if (safe >= 1_000) return `${(safe / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(safe);
  }
}

/**
 * Computes exact like percentage in [0, 100] and total vote count.
 */
export function computeLikeRatio(
  likes: number,
  dislikes: number,
): { readonly likePercent: number; readonly total: number } {
  const safeLikes = Number.isFinite(likes) && likes > 0 ? Math.trunc(likes) : 0;
  const safeDislikes = Number.isFinite(dislikes) && dislikes > 0 ? Math.trunc(dislikes) : 0;
  const total = safeLikes + safeDislikes;
  if (total === 0) {
    return { likePercent: 0, total: 0 };
  }
  return {
    likePercent: (safeLikes / total) * 100,
    total,
  };
}

/**
 * Builds the human-readable ratio bar tooltip: e.g. "12,345 / 678 (94.8% liked)".
 */
export function formatRatioTooltip(likes: number, dislikes: number, locale = 'en-US'): string {
  const safeLikes = Number.isFinite(likes) && likes > 0 ? Math.trunc(likes) : 0;
  const safeDislikes = Number.isFinite(dislikes) && dislikes > 0 ? Math.trunc(dislikes) : 0;
  const { likePercent, total } = computeLikeRatio(safeLikes, safeDislikes);

  let likesStr: string;
  let dislikesStr: string;
  try {
    const fmt = new Intl.NumberFormat(locale);
    likesStr = fmt.format(safeLikes);
    dislikesStr = fmt.format(safeDislikes);
  } catch {
    likesStr = String(safeLikes);
    dislikesStr = String(safeDislikes);
  }

  const pct = total > 0 ? likePercent.toFixed(1) : '0.0';
  return `${likesStr} / ${dislikesStr} (${pct}% liked)`;
}

function isIgnoredPlayerOverlayButton(el: Element): boolean {
  return Boolean(
    el.closest('.ytp-fullscreen-quick-actions') ||
      el.closest('.ytp-chrome-controls') ||
      el.closest('ytd-reel-video-renderer'),
  );
}

/**
 * Locates the visible Watch-page Dislike button while strictly ignoring
 * fullscreen player quick-action overlays (`.ytp-fullscreen-quick-actions`) and Shorts.
 */
export function findWatchDislikeButton(doc: Document = document): HTMLButtonElement | null {
  const selectors = [
    'ytd-watch-metadata dislike-button-view-model button',
    'ytd-watch-metadata #segmented-dislike-button button',
    'dislike-button-view-model button',
    '#segmented-dislike-button button',
  ];

  for (const selector of selectors) {
    const candidates = doc.querySelectorAll<HTMLButtonElement>(selector);
    for (const btn of candidates) {
      if (isIgnoredPlayerOverlayButton(btn)) continue;
      if (btn.closest('[hidden]') !== null) continue;
      return btn;
    }
  }

  return null;
}

/**
 * Finds the segmented Like/Dislike pill container for mounting the ratio bar right beneath it.
 */
export function findLikeDislikePillContainer(dislikeBtn: HTMLElement): HTMLElement | null {
  return (
    dislikeBtn.closest<HTMLElement>('yt-segmented-like-dislike-button-view-model') ??
    dislikeBtn.closest<HTMLElement>('ytd-segmented-like-dislike-button-renderer') ??
    dislikeBtn.closest<HTMLElement>('segmented-like-dislike-button-view-model') ??
    dislikeBtn.parentElement
  );
}

export function createRydBackgroundTransport(): RydTransport {
  return {
    async fetchVotes(videoId: string): Promise<RydVoteData | null> {
      const res = await sendMessage({ type: 'RYD_FETCH_VOTES', videoId });
      return res.ok ? res.data : null;
    },
  };
}

/**
 * Watch-page controller for Return YouTube Dislike (RYD).
 * Injects compact dislike counts and an optional Like/Dislike ratio bar using strictly safe DOM APIs.
 * Maintains strict zero-footprint (0 styles, 0 DOM nodes, 0 observers, 0 fetches) when disabled.
 */
export class RydController {
  private readonly doc: Document;
  private readonly transport: RydTransport;
  private readonly domWaitTimeoutMs: number;

  private settings: ReturnYouTubeDislikeSettings;
  private currentVideoId: string | null = null;
  private currentData: RydVoteData | null = null;
  private loadGeneration = 0;

  private domObserver: MutationObserver | null = null;
  private domWaitTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: RydControllerOptions = {}) {
    this.doc = options.doc ?? document;
    this.transport = options.transport ?? createRydBackgroundTransport();
    this.settings = { ...DEFAULT_RYD_SETTINGS, ...options.settings };
    this.domWaitTimeoutMs = Math.max(200, options.domWaitTimeoutMs ?? 8000);
  }

  updateSettings(settings: ReturnYouTubeDislikeSettings): void {
    const wasEnabled = this.settings.enabled;
    this.settings = { ...settings };

    if (!this.settings.enabled) {
      this.stopDomObserver();
      this.clearInjectedDom();
      this.removeStyles();
      return;
    }

    if (!wasEnabled && this.currentVideoId) {
      if (this.currentData && this.currentData.id === this.currentVideoId) {
        this.renderOrWait(this.currentData, this.loadGeneration);
      } else {
        void this.loadVideo(this.currentVideoId);
      }
      return;
    }

    if (this.currentData && this.currentData.id === this.currentVideoId) {
      this.renderOrWait(this.currentData, this.loadGeneration);
    }
  }

  async loadVideo(videoId: string | null): Promise<void> {
    this.loadGeneration += 1;
    const gen = this.loadGeneration;
    this.stopDomObserver();

    if (!videoId || !isValidVideoId(videoId)) {
      this.currentVideoId = null;
      this.currentData = null;
      this.clearInjectedDom();
      this.removeStyles();
      return;
    }

    this.currentVideoId = videoId;
    this.currentData = null;

    if (!this.settings.enabled) {
      this.clearInjectedDom();
      this.removeStyles();
      return;
    }

    this.clearInjectedDom();

    const data = await this.transport.fetchVotes(videoId);
    if (gen !== this.loadGeneration || !this.settings.enabled) {
      return;
    }

    if (!data || data.deleted) {
      return;
    }

    this.currentData = data;
    this.renderOrWait(data, gen);
  }

  clear(): void {
    this.loadGeneration += 1;
    this.currentVideoId = null;
    this.currentData = null;
    this.stopDomObserver();
    this.clearInjectedDom();
  }

  destroy(): void {
    this.clear();
    this.removeStyles();
  }

  private renderOrWait(data: RydVoteData, gen: number): void {
    if (this.tryRender(data)) {
      this.stopDomObserver();
      return;
    }

    this.stopDomObserver();

    if (typeof MutationObserver === 'undefined' || !this.doc.body) {
      return;
    }

    const observer = new MutationObserver(() => {
      if (gen !== this.loadGeneration || !this.settings.enabled) {
        this.stopDomObserver();
        return;
      }
      if (this.tryRender(data)) {
        this.stopDomObserver();
      }
    });

    observer.observe(this.doc.body, { childList: true, subtree: true });
    this.domObserver = observer;

    this.domWaitTimer = setTimeout(() => {
      this.stopDomObserver();
    }, this.domWaitTimeoutMs);
  }

  private tryRender(data: RydVoteData): boolean {
    const dislikeBtn = findWatchDislikeButton(this.doc);
    if (!dislikeBtn) {
      return false;
    }

    this.ensureStyles();

    // Mark button so scoped CSS expands icon-only button width without clipping the count
    dislikeBtn.setAttribute(RYD_BUTTON_ATTR, 'true');

    // Inject or update dislike count span cleanly inside the Dislike button
    const formatted = formatCompactCount(data.dislikes);
    const tooltip = formatRatioTooltip(data.likes, data.dislikes);
    let countSpan = dislikeBtn.querySelector<HTMLSpanElement>(`.${RYD_COUNT_CLASS}`);
    if (!countSpan) {
      countSpan = this.doc.createElement('span');
      countSpan.className = RYD_COUNT_CLASS;
      countSpan.setAttribute('data-ytpp-ryd', 'count');
      dislikeBtn.appendChild(countSpan);
    }
    countSpan.textContent = formatted;
    countSpan.title = tooltip;

    // Inject or remove the Like/Dislike ratio bar
    const existingBar = this.doc.getElementById(RYD_RATIO_BAR_ID);
    if (!this.settings.showRatioBar) {
      if (existingBar && existingBar.parentNode) {
        existingBar.parentNode.removeChild(existingBar);
      }
      this.clearPillAttrs();
      return true;
    }

    const pillContainer = findLikeDislikePillContainer(dislikeBtn);
    if (!pillContainer) {
      return true;
    }

    this.clearPillAttrs();
    pillContainer.setAttribute(RYD_PILL_ATTR, 'true');

    const { likePercent } = computeLikeRatio(data.likes, data.dislikes);

    let bar = existingBar;
    let fill: HTMLDivElement | null = null;

    if (bar && bar.parentElement === pillContainer) {
      fill = bar.querySelector<HTMLDivElement>('.ytpp-ryd-ratio-fill');
    } else {
      if (bar && bar.parentNode) {
        bar.parentNode.removeChild(bar);
      }
      bar = this.doc.createElement('div');
      bar.id = RYD_RATIO_BAR_ID;
      bar.setAttribute('role', 'meter');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');

      fill = this.doc.createElement('div');
      fill.className = 'ytpp-ryd-ratio-fill';
      bar.appendChild(fill);

      pillContainer.appendChild(bar);
    }

    bar.title = tooltip;
    bar.setAttribute('aria-label', tooltip);
    bar.setAttribute('aria-valuenow', likePercent.toFixed(1));
    if (fill) {
      fill.style.width = `${Math.max(0, Math.min(100, likePercent)).toFixed(2)}%`;
    }

    return true;
  }

  private ensureStyles(): void {
    if (this.doc.getElementById(RYD_STYLE_ID)) return;
    const style = this.doc.createElement('style');
    style.id = RYD_STYLE_ID;
    style.textContent = RYD_STYLES;
    (this.doc.head ?? this.doc.documentElement).appendChild(style);
  }

  private removeStyles(): void {
    const style = this.doc.getElementById(RYD_STYLE_ID);
    if (style && style.parentNode) {
      style.parentNode.removeChild(style);
    }
  }

  private clearPillAttrs(): void {
    const markedPills = this.doc.querySelectorAll(`[${RYD_PILL_ATTR}]`);
    for (const node of markedPills) {
      node.removeAttribute(RYD_PILL_ATTR);
    }
  }

  private clearInjectedDom(): void {
    const counts = this.doc.querySelectorAll(`.${RYD_COUNT_CLASS}`);
    for (const node of counts) {
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
    }

    const markedBtns = this.doc.querySelectorAll(`[${RYD_BUTTON_ATTR}]`);
    for (const node of markedBtns) {
      node.removeAttribute(RYD_BUTTON_ATTR);
    }

    this.clearPillAttrs();

    const bar = this.doc.getElementById(RYD_RATIO_BAR_ID);
    if (bar && bar.parentNode) {
      bar.parentNode.removeChild(bar);
    }
  }

  private stopDomObserver(): void {
    if (this.domObserver) {
      this.domObserver.disconnect();
      this.domObserver = null;
    }
    if (this.domWaitTimer !== null) {
      clearTimeout(this.domWaitTimer);
      this.domWaitTimer = null;
    }
  }
}
