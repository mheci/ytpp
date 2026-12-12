import { createEl, createStyleSheetElement, createSvgIcon } from '@shared/dom';
import { formatTimestamp } from '@shared/youtube';
import { getCategoryColor, getCategoryMetadata } from './categories';
import type {
  FullVideoLabel,
  SegmentVoteType,
  SponsorBlockSettings,
  SponsorSegment,
} from './types';

const OVERLAY_STYLES = `
:host {
  position: absolute;
  inset: 0;
  pointer-events: none !important;
  z-index: 65;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.ytpp-sb-stack {
  position: absolute;
  right: 16px;
  bottom: 72px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none !important;
  max-width: min(400px, calc(100% - 32px));
}

.ytpp-sb-pill {
  position: relative;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 999px;
  background: #000000;
  border: 1px solid #262626;
  color: #ffffff;
  font-size: 13px;
  line-height: 1.3;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
  pointer-events: auto;
}

.ytpp-sb-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
  background: #d71921;
}

.ytpp-sb-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ytpp-sb-title {
  font-weight: 600;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ytpp-sb-sub {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  color: #8c8c8c;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.ytpp-sb-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: 4px;
}

.ytpp-sb-btn {
  appearance: none;
  border: 1px solid #262626;
  background: #111111;
  color: #ffffff;
  border-radius: 999px;
  padding: 5px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
}

.ytpp-sb-btn:hover {
  background: #1a1a1a;
  border-color: #404040;
}

.ytpp-sb-btn:active {
  transform: scale(0.96);
}

.ytpp-sb-btn--primary {
  background: #ffffff;
  border-color: #ffffff;
  color: #000000;
}

.ytpp-sb-btn--primary:hover {
  background: #e5e5e5;
  border-color: #e5e5e5;
}

.ytpp-sb-btn--icon {
  padding: 5px 7px;
}

.ytpp-sb-btn--voted-up {
  background: #ffffff;
  border-color: #ffffff;
  color: #000000;
}

.ytpp-sb-btn--voted-down {
  background: rgba(215, 25, 33, 0.18);
  border-color: #d71921;
  color: #ffffff;
}

.ytpp-sb-countdown {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  background: #d71921;
  width: 100%;
  transform-origin: left center;
}
`;

const FULL_LABEL_STYLES = `
:host {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-left: 8px;
  vertical-align: middle;
  pointer-events: none !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.ytpp-sb-full-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  background: #000000;
  border: 1px solid #262626;
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
}

.ytpp-sb-full-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
  background: #d71921;
}
`;

export interface SponsorBlockOverlayCallbacks {
  readonly onUnskip?: (uuid: string) => void;
  readonly onVote?: (uuid: string, type: SegmentVoteType) => Promise<boolean> | boolean | void;
  readonly onManualSkip?: (uuid: string) => void;
  readonly onJumpToHighlight?: () => void;
}

export interface SponsorBlockOverlayOptions {
  readonly doc?: Document;
  readonly callbacks?: SponsorBlockOverlayCallbacks;
  readonly noticeDurationMs?: number;
}

/**
 * 100% Shadow DOM player overlay for SponsorBlock:
 * - Skip Notice & Unskip Toast with upvote/downvote & hover-pausing countdown
 * - Manual Skip floating button
 * - Jump to Highlight (POI) floating button
 * - Full-Video Label badge near video title
 */
export class SponsorBlockOverlay {
  private readonly doc: Document;
  private callbacks: SponsorBlockOverlayCallbacks;
  private noticeDurationMs: number;

  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private stackEl: HTMLDivElement | null = null;

  private noticeEl: HTMLDivElement | null = null;
  private manualPromptEl: HTMLDivElement | null = null;
  private highlightPromptEl: HTMLDivElement | null = null;

  private fullLabelHost: HTMLSpanElement | null = null;
  private fullLabelShadow: ShadowRoot | null = null;

  private dismissTimeout: ReturnType<typeof setTimeout> | null = null;
  private countdownRemainingMs = 0;
  private countdownStartedAt = 0;
  private countdownPaused = false;
  private countdownBarEl: HTMLDivElement | null = null;
  private currentSettings?: Pick<
    SponsorBlockSettings,
    'categoryColors' | 'showSkipNotice' | 'skipNoticeDurationSec'
  >;

  constructor(options: SponsorBlockOverlayOptions = {}) {
    this.doc = options.doc ?? document;
    this.callbacks = options.callbacks ?? {};
    this.noticeDurationMs = Math.max(1000, options.noticeDurationMs ?? 4000);
  }

  mount(playerContainer: HTMLElement): void {
    if (this.host && this.host.parentElement === playerContainer) {
      return;
    }

    this.unmount();

    const host = createEl(
      'div',
      {
        className: 'ytpp-sb-overlay-host',
        attrs: { 'data-ytpp-sb-overlay': 'true' },
        styles: {
          pointerEvents: 'none',
        },
      },
      [],
      this.doc,
    );

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(createStyleSheetElement(OVERLAY_STYLES, this.doc));

    const stack = createEl('div', { className: 'ytpp-sb-stack' }, [], this.doc);
    shadow.appendChild(stack);
    playerContainer.appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.stackEl = stack;
  }

  setCallbacks(callbacks: SponsorBlockOverlayCallbacks): void {
    this.callbacks = callbacks;
  }

  updateSettings(
    settings: Pick<
      SponsorBlockSettings,
      'categoryColors' | 'showSkipNotice' | 'skipNoticeDurationSec'
    >,
  ): void {
    this.currentSettings = settings;
    if (settings.skipNoticeDurationSec >= 1) {
      this.noticeDurationMs = settings.skipNoticeDurationSec * 1000;
    }
  }

  /**
   * Displays the Skip Notice & Unskip Toast with Upvote/Downvote buttons and
   * auto-dismiss countdown that pauses on hover.
   */
  showSkipNotice(segment: SponsorSegment, skippedSeconds?: number): void {
    if (!this.stackEl) return;
    if (this.currentSettings?.showSkipNotice === false) return;

    this.dismissSkipNotice();

    const meta = getCategoryMetadata(segment.category);
    const color = getCategoryColor(segment.category, this.currentSettings);
    const durationSec =
      skippedSeconds ?? Math.max(0, segment.segment[1] - segment.segment[0]);
    const formattedSaved = formatTimestamp(durationSec);

    const dot = createEl(
      'span',
      { className: 'ytpp-sb-dot', styles: { backgroundColor: color } },
      [],
      this.doc,
    );

    const title = createEl(
      'span',
      {
        className: 'ytpp-sb-title',
        text: `Skipped ${meta.shortName} (${formattedSaved})`,
      },
      [],
      this.doc,
    );

    const subtitle = createEl(
      'span',
      {
        className: 'ytpp-sb-sub',
        text: `${formatTimestamp(segment.segment[0])} → ${formatTimestamp(segment.segment[1])}`,
      },
      [],
      this.doc,
    );

    const textCol = createEl('div', { className: 'ytpp-sb-text' }, [title, subtitle], this.doc);

    const unskipBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn',
        type: 'button',
        text: 'Unskip',
        ariaLabel: `Unskip ${meta.name}`,
        dataset: { action: 'unskip' },
      },
      [],
      this.doc,
    );
    unskipBtn.addEventListener('click', () => {
      this.callbacks.onUnskip?.(segment.UUID);
      this.dismissSkipNotice();
    });

    const upvoteIcon = createSvgIcon(
      '0 0 24 24',
      [
        'M7 10v12',
        'M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z',
      ],
      14,
      this.doc,
    );
    const upvoteBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--icon',
        type: 'button',
        title: 'Upvote segment',
        ariaLabel: 'Upvote segment',
        dataset: { action: 'upvote' },
      },
      [upvoteIcon],
      this.doc,
    );

    const downvoteIcon = createSvgIcon(
      '0 0 24 24',
      [
        'M17 14V2',
        'M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z',
      ],
      14,
      this.doc,
    );
    const downvoteBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--icon',
        type: 'button',
        title: 'Downvote segment',
        ariaLabel: 'Downvote segment',
        dataset: { action: 'downvote' },
      },
      [downvoteIcon],
      this.doc,
    );

    upvoteBtn.addEventListener('click', () => {
      upvoteBtn.classList.add('ytpp-sb-btn--voted-up');
      downvoteBtn.classList.remove('ytpp-sb-btn--voted-down');
      void this.callbacks.onVote?.(segment.UUID, 1);
    });

    downvoteBtn.addEventListener('click', () => {
      downvoteBtn.classList.add('ytpp-sb-btn--voted-down');
      upvoteBtn.classList.remove('ytpp-sb-btn--voted-up');
      void this.callbacks.onVote?.(segment.UUID, 0);
    });

    const closeIcon = createSvgIcon('0 0 24 24', ['M18 6 6 18', 'M6 6l12 12'], 13, this.doc);
    const closeBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--icon',
        type: 'button',
        title: 'Dismiss',
        ariaLabel: 'Dismiss skip notice',
        dataset: { action: 'close' },
      },
      [closeIcon],
      this.doc,
    );
    closeBtn.addEventListener('click', () => this.dismissSkipNotice());

    const actions = createEl(
      'div',
      { className: 'ytpp-sb-actions' },
      [unskipBtn, upvoteBtn, downvoteBtn, closeBtn],
      this.doc,
    );

    const countdownBar = createEl('div', { className: 'ytpp-sb-countdown' }, [], this.doc);

    const pill = createEl(
      'div',
      {
        className: 'ytpp-sb-pill',
        attrs: { role: 'status', 'aria-live': 'polite' },
        dataset: { noticeType: 'skip', uuid: segment.UUID },
      },
      [dot, textCol, actions, countdownBar],
      this.doc,
    );

    pill.addEventListener('mouseenter', () => this.pauseCountdown());
    pill.addEventListener('mouseleave', () => this.resumeCountdown());

    this.noticeEl = pill;
    this.countdownBarEl = countdownBar;
    this.stackEl.appendChild(pill);

    this.startCountdown(this.noticeDurationMs);
  }

  dismissSkipNotice(): void {
    this.clearCountdownTimer();
    this.countdownPaused = false;
    this.countdownRemainingMs = 0;
    this.countdownBarEl = null;

    if (this.noticeEl && this.noticeEl.parentNode) {
      this.noticeEl.parentNode.removeChild(this.noticeEl);
    }
    this.noticeEl = null;
  }

  /**
   * Shows or hides the floating manual-skip prompt when inside a manual-skip segment.
   */
  setManualSkipSegment(segment: SponsorSegment | null): void {
    if (this.manualPromptEl && this.manualPromptEl.parentNode) {
      this.manualPromptEl.parentNode.removeChild(this.manualPromptEl);
    }
    this.manualPromptEl = null;

    if (!segment || !this.stackEl) return;

    const meta = getCategoryMetadata(segment.category);
    const color = getCategoryColor(segment.category, this.currentSettings);

    const dot = createEl(
      'span',
      { className: 'ytpp-sb-dot', styles: { backgroundColor: color } },
      [],
      this.doc,
    );

    const skipBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--primary',
        type: 'button',
        text: `Skip ${meta.shortName}`,
        dataset: { action: 'manual-skip', uuid: segment.UUID },
      },
      [],
      this.doc,
    );
    skipBtn.addEventListener('click', () => {
      this.callbacks.onManualSkip?.(segment.UUID);
      this.setManualSkipSegment(null);
    });

    const sub = createEl(
      'span',
      {
        className: 'ytpp-sb-sub',
        text: `to ${formatTimestamp(segment.segment[1])}`,
      },
      [],
      this.doc,
    );

    const pill = createEl(
      'div',
      {
        className: 'ytpp-sb-pill',
        dataset: { noticeType: 'manual-skip', uuid: segment.UUID },
      },
      [dot, skipBtn, sub],
      this.doc,
    );

    this.manualPromptEl = pill;
    this.stackEl.appendChild(pill);
  }

  /**
   * Shows or hides the floating "Jump to Highlight" prompt when a video has a poi_highlight.
   */
  setHighlightSegment(segment: SponsorSegment | null): void {
    if (this.highlightPromptEl && this.highlightPromptEl.parentNode) {
      this.highlightPromptEl.parentNode.removeChild(this.highlightPromptEl);
    }
    this.highlightPromptEl = null;

    if (!segment || !this.stackEl) return;

    const color = getCategoryColor('poi_highlight', this.currentSettings);
    const dot = createEl(
      'span',
      { className: 'ytpp-sb-dot', styles: { backgroundColor: color } },
      [],
      this.doc,
    );

    const jumpBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--primary',
        type: 'button',
        text: `Jump to Highlight (${formatTimestamp(segment.segment[0])})`,
        dataset: { action: 'jump-highlight', uuid: segment.UUID },
      },
      [],
      this.doc,
    );
    jumpBtn.addEventListener('click', () => {
      this.callbacks.onJumpToHighlight?.();
    });

    const closeIcon = createSvgIcon('0 0 24 24', ['M18 6 6 18', 'M6 6l12 12'], 13, this.doc);
    const closeBtn = createEl(
      'button',
      {
        className: 'ytpp-sb-btn ytpp-sb-btn--icon',
        type: 'button',
        title: 'Dismiss highlight prompt',
        ariaLabel: 'Dismiss highlight prompt',
        dataset: { action: 'dismiss-highlight' },
      },
      [closeIcon],
      this.doc,
    );
    closeBtn.addEventListener('click', () => this.setHighlightSegment(null));

    const pill = createEl(
      'div',
      {
        className: 'ytpp-sb-pill',
        dataset: { noticeType: 'highlight', uuid: segment.UUID },
      },
      [dot, jumpBtn, closeBtn],
      this.doc,
    );

    this.highlightPromptEl = pill;
    this.stackEl.appendChild(pill);
  }

  /**
   * Displays subtle full-video label badges (e.g., "Entire video: Sponsor") near the video title.
   */
  setFullVideoLabels(labels: readonly FullVideoLabel[], titleAnchor?: HTMLElement | null): void {
    this.clearFullVideoLabels();

    if (labels.length === 0) return;

    const anchor =
      titleAnchor ??
      this.doc.querySelector<HTMLElement>('ytd-watch-metadata #title h1') ??
      this.doc.querySelector<HTMLElement>('#title h1');

    if (!anchor) return;

    const host = createEl(
      'span',
      {
        className: 'ytpp-sb-full-label-host',
        attrs: { 'data-ytpp-sb-full-labels': 'true' },
        styles: { pointerEvents: 'none' },
      },
      [],
      this.doc,
    );
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(createStyleSheetElement(FULL_LABEL_STYLES, this.doc));

    const seen = new Set<string>();
    for (const label of labels) {
      if (seen.has(label.category)) continue;
      seen.add(label.category);

      const meta = getCategoryMetadata(label.category);
      const color = getCategoryColor(label.category, this.currentSettings);

      const dot = createEl(
        'span',
        { className: 'ytpp-sb-full-dot', styles: { backgroundColor: color } },
        [],
        this.doc,
      );
      const badge = createEl(
        'span',
        {
          className: 'ytpp-sb-full-badge',
          dataset: { category: label.category },
        },
        [dot, `Entire video: ${meta.name}`],
        this.doc,
      );

      shadow.appendChild(badge);
    }

    anchor.appendChild(host);
    this.fullLabelHost = host;
    this.fullLabelShadow = shadow;
  }

  clearFullVideoLabels(): void {
    if (this.fullLabelHost && this.fullLabelHost.parentNode) {
      this.fullLabelHost.parentNode.removeChild(this.fullLabelHost);
    }
    this.fullLabelHost = null;
    this.fullLabelShadow = null;
  }

  isCountdownPaused(): boolean {
    return this.countdownPaused;
  }

  getHostElement(): HTMLDivElement | null {
    return this.host;
  }

  getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  getFullLabelShadowRoot(): ShadowRoot | null {
    return this.fullLabelShadow;
  }

  unmount(): void {
    this.dismissSkipNotice();
    this.setManualSkipSegment(null);
    this.setHighlightSegment(null);
    this.clearFullVideoLabels();

    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
    this.shadow = null;
    this.stackEl = null;
  }

  private startCountdown(durationMs: number): void {
    this.clearCountdownTimer();
    this.countdownRemainingMs = durationMs;
    this.countdownStartedAt = Date.now();
    this.countdownPaused = false;

    if (this.countdownBarEl) {
      this.countdownBarEl.style.transition = `transform ${durationMs}ms linear`;
      this.countdownBarEl.style.transform = 'scaleX(1)';
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (this.countdownBarEl && !this.countdownPaused) {
            this.countdownBarEl.style.transform = 'scaleX(0)';
          }
        });
      }
    }

    this.dismissTimeout = setTimeout(() => {
      this.dismissSkipNotice();
    }, durationMs);
  }

  private pauseCountdown(): void {
    if (this.countdownPaused || this.dismissTimeout === null) return;

    this.clearCountdownTimer();
    const elapsed = Date.now() - this.countdownStartedAt;
    this.countdownRemainingMs = Math.max(250, this.countdownRemainingMs - elapsed);
    this.countdownPaused = true;

    if (this.countdownBarEl) {
      const ratio = Math.max(0, Math.min(1, this.countdownRemainingMs / this.noticeDurationMs));
      this.countdownBarEl.style.transition = 'none';
      this.countdownBarEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
  }

  private resumeCountdown(): void {
    if (!this.countdownPaused || !this.noticeEl) return;

    this.countdownPaused = false;
    this.countdownStartedAt = Date.now();

    if (this.countdownBarEl) {
      this.countdownBarEl.style.transition = `transform ${this.countdownRemainingMs}ms linear`;
      this.countdownBarEl.style.transform = 'scaleX(0)';
    }

    this.dismissTimeout = setTimeout(() => {
      this.dismissSkipNotice();
    }, this.countdownRemainingMs);
  }

  private clearCountdownTimer(): void {
    if (this.dismissTimeout !== null) {
      clearTimeout(this.dismissTimeout);
      this.dismissTimeout = null;
    }
  }
}
