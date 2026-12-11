/**
 * Smart Resume Prompt (Shadow DOM floating card).
 *
 * When returning to an unfinished video, offers a sleek glassmorphic card
 * anchored over the YouTube player to resume from the exact stopped position
 * (with optional 0-5s rewind buffer) or restart from 0:00.
 *
 * Strictly zero innerHTML / outerHTML / insertAdjacentHTML usage.
 */

import { isEditableTarget } from '../../shared/dom.js';
import { extractUrlTimestampSec, formatTimestamp } from '../../shared/youtube.js';
import { formatRelativeTime, formatWatchTime } from './intervals.js';
import {
  DEFAULT_HISTORY_SETTINGS,
  type HistorySettings,
  type VideoHistoryRecord,
} from './types.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HOST_ID = 'ytpp-resume-prompt-host';

export type ResumeAction = 'resume' | 'restart' | 'dismiss' | 'auto-resume';

export interface ResumePromptConfig {
  resumePromptEnabled: boolean;
  minResumeSec: number;
  minRemainingSec: number;
  rewindBufferSec: number;
  autoResume: boolean;
  autoDismissSec: number;
  respectUrlTimestamp: boolean;
}

export const DEFAULT_RESUME_PROMPT_CONFIG: ResumePromptConfig = {
  resumePromptEnabled: DEFAULT_HISTORY_SETTINGS.resumePromptEnabled,
  minResumeSec: DEFAULT_HISTORY_SETTINGS.minResumeSec,
  minRemainingSec: DEFAULT_HISTORY_SETTINGS.minRemainingSec,
  rewindBufferSec: DEFAULT_HISTORY_SETTINGS.rewindBufferSec,
  autoResume: DEFAULT_HISTORY_SETTINGS.autoResume,
  autoDismissSec: DEFAULT_HISTORY_SETTINGS.autoDismissSec,
  respectUrlTimestamp: DEFAULT_HISTORY_SETTINGS.respectUrlTimestamp,
};

export interface ResumePromptOptions {
  record: VideoHistoryRecord;
  video: HTMLVideoElement;
  container?: HTMLElement | null;
  config?: Partial<ResumePromptConfig> & Partial<HistorySettings>;
  url?: string;
  nowMs?: number;
  doc?: Document;
  win?: Window;
  onAction?: (action: ResumeAction, targetSec?: number) => void;
}

/**
 * Checks whether a YouTube URL explicitly requests a non-zero starting timestamp.
 */
export function hasExplicitUrlTimestamp(urlStr: string): boolean {
  if (!urlStr) {
    return false;
  }
  const sec = extractUrlTimestampSec(urlStr);
  return sec !== null && sec > 0;
}

/**
 * Computes the clamped resume target position in seconds, applying 0-5s rewind buffer.
 */
export function computeResumeTargetSec(
  lastPositionSec: number,
  rewindBufferSec: number,
): number {
  const safePos =
    Number.isFinite(lastPositionSec) && lastPositionSec > 0 ? lastPositionSec : 0;
  const safeBuffer = Number.isFinite(rewindBufferSec)
    ? Math.min(5, Math.max(0, rewindBufferSec))
    : 0;
  return Math.max(0, Math.round((safePos - safeBuffer) * 1000) / 1000);
}

/**
 * Pure eligibility predicate deciding whether to trigger resume (prompt or auto-resume).
 */
export function shouldShowResumePrompt(
  record: VideoHistoryRecord | null | undefined,
  config: Partial<ResumePromptConfig> & Partial<HistorySettings> = {},
  urlStr?: string,
): boolean {
  const merged: ResumePromptConfig = { ...DEFAULT_RESUME_PROMPT_CONFIG, ...config };
  const isEnabled =
    config.enabled === false ? false : merged.resumePromptEnabled;
  if (!isEnabled || !record) {
    return false;
  }
  if (record.completed) {
    return false;
  }
  if (
    merged.respectUrlTimestamp &&
    urlStr !== undefined &&
    hasExplicitUrlTimestamp(urlStr)
  ) {
    return false;
  }
  if (
    !Number.isFinite(record.lastPositionSec) ||
    record.lastPositionSec < merged.minResumeSec
  ) {
    return false;
  }
  if (record.durationSec > 0) {
    const remainingSec = record.durationSec - record.lastPositionSec;
    if (remainingSec < merged.minRemainingSec) {
      return false;
    }
  }
  return true;
}

function isLightTheme(doc: Document): boolean {
  const html = doc.documentElement;
  if (html.hasAttribute('dark') || doc.body?.hasAttribute('dark')) {
    return false;
  }
  const attr = html.getAttribute('data-ytpp-theme');
  if (attr === 'light') {
    return true;
  }
  return false;
}

function createSvgIcon(
  doc: Document,
  viewBox: string,
  paths: ReadonlyArray<string>,
  size = 16,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function buildStyles(light: boolean): string {
  const bg = light ? '#ffffff' : '#000000';
  const surface = light ? '#f2f2ee' : '#111111';
  const border = light ? '#d4d4cf' : '#262626';
  const textPrimary = light ? '#000000' : '#ffffff';
  const textSecondary = light ? '#5c5c5c' : '#8c8c8c';
  const trackBg = light ? '#e5e5e0' : '#262626';
  const primaryBtnBg = light ? '#000000' : '#ffffff';
  const primaryBtnFg = light ? '#ffffff' : '#000000';
  const primaryBtnHover = light ? '#1f1f1f' : '#e6e6e6';
  const secBtnBg = light ? '#f0f0ec' : '#1a1a1a';
  const secBtnHover = light ? '#e4e4de' : '#262626';
  const kbdBg = light ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.12)';
  const primaryKbdBg = light ? 'rgba(255, 255, 255, 0.18)' : 'rgba(0, 0, 0, 0.12)';

  return `
    :host {
      position: absolute;
      right: 16px;
      bottom: 72px;
      max-width: min(360px, calc(100% - 32px));
      z-index: 2147483640;
      pointer-events: none !important;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, sans-serif;
    }
    .ytpp-card {
      pointer-events: auto;
      width: 344px;
      max-width: 100%;
      box-sizing: border-box;
      background: ${bg};
      color: ${textPrimary};
      border: 1px solid ${border};
      border-radius: 20px;
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.52), 0 2px 10px rgba(0, 0, 0, 0.28);
      overflow: hidden;
      animation: ytpp-slide-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }
    @keyframes ytpp-slide-in {
      from { opacity: 0; transform: translateY(8px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .ytpp-body {
      padding: 15px 16px 15px;
      display: flex;
      flex-direction: column;
      gap: 11px;
      background: linear-gradient(180deg, ${surface} 0%, ${bg} 100%);
    }
    .ytpp-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .ytpp-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .ytpp-indicator-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #d71921;
      flex-shrink: 0;
    }
    .ytpp-title {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10.5px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: ${textPrimary};
      white-space: nowrap;
    }
    .ytpp-rel {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10.5px;
      color: ${textSecondary};
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ytpp-close {
      background: transparent;
      border: 1px solid transparent;
      color: ${textSecondary};
      cursor: pointer;
      width: 26px;
      height: 26px;
      border-radius: 999px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
      padding: 0;
      flex-shrink: 0;
    }
    .ytpp-close:hover,
    .ytpp-close:focus-visible {
      background: ${secBtnHover};
      border-color: ${border};
      color: ${textPrimary};
      outline: none;
    }
    .ytpp-meta-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      color: ${textSecondary};
    }
    .ytpp-timestamp {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 15px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.01em;
      color: ${textPrimary};
    }
    .ytpp-watchtime {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      color: ${textSecondary};
      font-variant-numeric: tabular-nums;
    }
    .ytpp-progress-track {
      width: 100%;
      height: 3px;
      border-radius: 999px;
      background: ${trackBg};
      overflow: hidden;
    }
    .ytpp-progress-fill {
      height: 100%;
      border-radius: 999px;
      background: #d71921;
      transition: width 200ms ease;
    }
    .ytpp-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 2px;
      flex-wrap: wrap;
    }
    .ytpp-btn {
      flex: 1 1 auto;
      height: 34px;
      border-radius: 999px;
      border: 1px solid transparent;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 0 13px;
      transition: transform 100ms ease, background 130ms ease, border-color 130ms ease;
      white-space: nowrap;
      box-sizing: border-box;
    }
    .ytpp-btn:active {
      transform: scale(0.985);
    }
    .ytpp-btn-primary {
      background: ${primaryBtnBg};
      color: ${primaryBtnFg};
    }
    .ytpp-btn-primary:hover,
    .ytpp-btn-primary:focus-visible {
      background: ${primaryBtnHover};
      outline: 2px solid #d71921;
      outline-offset: 2px;
    }
    .ytpp-btn-secondary {
      background: ${secBtnBg};
      border-color: ${border};
      color: ${textPrimary};
      flex: 0 1 auto;
    }
    .ytpp-btn-secondary:hover,
    .ytpp-btn-secondary:focus-visible {
      background: ${secBtnHover};
      outline: 2px solid ${border};
      outline-offset: 1px;
    }
    .ytpp-kbd {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      line-height: 1;
      padding: 2px 5px;
      border-radius: 999px;
      background: ${kbdBg};
      color: inherit;
    }
    .ytpp-btn-primary .ytpp-kbd {
      background: ${primaryKbdBg};
    }
    .ytpp-dismiss-bar-wrap {
      height: 2px;
      width: 100%;
      background: ${trackBg};
    }
    .ytpp-dismiss-bar {
      height: 100%;
      width: 100%;
      background: #d71921;
      transform-origin: left center;
    }
  `;
}

export class ResumePromptController {
  private readonly record: VideoHistoryRecord;
  private readonly video: HTMLVideoElement;
  private readonly container: HTMLElement | null;
  private readonly config: ResumePromptConfig & { enabled?: boolean };
  private readonly url: string;
  private readonly nowMs: number;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly onAction:
    | ((action: ResumeAction, targetSec?: number) => void)
    | undefined;

  private hostEl: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private dismissBarEl: HTMLDivElement | null = null;
  private destroyed = false;
  private actionTaken = false;
  private pendingSeekListener: (() => void) | null = null;

  // Auto-dismiss countdown state
  private remainingMs = 0;
  private totalDismissMs = 0;
  private isHoverPaused = false;
  private countdownTimerId: ReturnType<typeof setInterval> | null = null;
  private lastTickMs = 0;

  private readonly boundKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);

  constructor(options: ResumePromptOptions) {
    this.record = options.record;
    this.video = options.video;
    this.doc = options.doc ?? document;
    this.win = options.win ?? window;
    this.container =
      options.container ??
      this.video.closest<HTMLElement>('.html5-video-player') ??
      this.doc.querySelector<HTMLElement>('#movie_player') ??
      this.doc.body;
    this.config = { ...DEFAULT_RESUME_PROMPT_CONFIG, ...options.config };
    this.url = options.url ?? this.win.location?.href ?? '';
    this.nowMs = options.nowMs ?? Date.now();
    this.onAction = options.onAction;
  }

  /**
   * Evaluates eligibility and either auto-resumes or mounts the Shadow DOM prompt.
   * Returns true if an action (auto-resume or prompt display) was triggered.
   */
  public show(): boolean {
    if (this.destroyed) {
      return false;
    }

    if (!shouldShowResumePrompt(this.record, this.config, this.url)) {
      return false;
    }

    const targetSec = computeResumeTargetSec(
      this.record.lastPositionSec,
      this.config.rewindBufferSec,
    );

    if (this.config.autoResume) {
      this.actionTaken = true;
      this.seekAndPlay(targetSec);
      this.onAction?.('auto-resume', targetSec);
      return true;
    }

    this.mountCard(targetSec);
    return true;
  }

  public getShadowRoot(): ShadowRoot | null {
    return this.shadowRoot;
  }

  public getHostElement(): HTMLDivElement | null {
    return this.hostEl;
  }

  public isMounted(): boolean {
    return this.hostEl !== null && !this.destroyed;
  }

  public isCountdownPaused(): boolean {
    return this.isHoverPaused;
  }

  public hasPendingSeek(): boolean {
    return this.pendingSeekListener !== null;
  }

  public resume(): void {
    if (this.destroyed || this.actionTaken) {
      return;
    }
    this.actionTaken = true;
    const targetSec = computeResumeTargetSec(
      this.record.lastPositionSec,
      this.config.rewindBufferSec,
    );
    this.unmountUi();
    this.seekAndPlay(targetSec);
    this.onAction?.('resume', targetSec);
  }

  public restart(): void {
    if (this.destroyed || this.actionTaken) {
      return;
    }
    this.actionTaken = true;
    this.unmountUi();
    this.seekAndPlay(0);
    this.onAction?.('restart', 0);
  }

  public dismiss(): void {
    if (this.destroyed || this.actionTaken) {
      return;
    }
    this.actionTaken = true;
    this.onAction?.('dismiss');
    this.destroy();
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.cancelPendingSeek();
    this.unmountUi();
  }

  private unmountUi(): void {
    this.win.removeEventListener('keydown', this.boundKeyDown, true);
    if (this.countdownTimerId !== null) {
      clearInterval(this.countdownTimerId);
      this.countdownTimerId = null;
    }
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
    }
    this.shadowRoot = null;
    this.dismissBarEl = null;
  }

  private cancelPendingSeek(): void {
    if (this.pendingSeekListener !== null) {
      this.video.removeEventListener('loadedmetadata', this.pendingSeekListener);
      this.video.removeEventListener('canplay', this.pendingSeekListener);
      this.pendingSeekListener = null;
    }
  }

  private isMetadataReady(): boolean {
    return (
      this.video.readyState >= 1 &&
      Number.isFinite(this.video.duration) &&
      this.video.duration > 0
    );
  }

  private applyClampedSeekAndPlay(targetSec: number): void {
    try {
      const dur = this.video.duration;
      const clamped =
        Number.isFinite(dur) && dur > 0
          ? Math.min(Math.max(0, targetSec), Math.max(0, dur - 0.5))
          : Math.max(0, targetSec);
      this.video.currentTime = clamped;
      const playPromise = this.video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        void playPromise.catch(() => {
          // Ignore autoplay restriction rejections cleanly
        });
      }
    } catch {
      // Ignore media errors cleanly
    }
  }

  private seekAndPlay(targetSec: number): void {
    this.cancelPendingSeek();

    if (this.isMetadataReady()) {
      this.applyClampedSeekAndPlay(targetSec);
      return;
    }

    const onReady = (): void => {
      if (this.destroyed) {
        this.cancelPendingSeek();
        return;
      }
      if (!this.isMetadataReady()) {
        return;
      }
      this.cancelPendingSeek();
      this.applyClampedSeekAndPlay(targetSec);
    };

    this.pendingSeekListener = onReady;
    this.video.addEventListener('loadedmetadata', onReady);
    this.video.addEventListener('canplay', onReady);
  }

  private mountCard(targetSec: number): void {
    if (!this.container) {
      return;
    }

    const stale = this.container.querySelector(`#${HOST_ID}`);
    if (stale) {
      stale.remove();
    }

    const host = this.doc.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('data-ytpp-resume', this.record.videoId);
    host.style.setProperty('pointer-events', 'none', 'important');

    const shadow = host.attachShadow({ mode: 'open' });
    this.hostEl = host;
    this.shadowRoot = shadow;

    const styleEl = this.doc.createElement('style');
    styleEl.textContent = buildStyles(isLightTheme(this.doc));
    shadow.appendChild(styleEl);

    const card = this.doc.createElement('div');
    card.className = 'ytpp-card';
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Resume video playback');

    const body = this.doc.createElement('div');
    body.className = 'ytpp-body';

    // Header
    const header = this.doc.createElement('div');
    header.className = 'ytpp-header';

    const titleWrap = this.doc.createElement('div');
    titleWrap.className = 'ytpp-title-wrap';

    const indicatorDot = this.doc.createElement('span');
    indicatorDot.className = 'ytpp-indicator-dot';
    indicatorDot.setAttribute('aria-hidden', 'true');

    const titleText = this.doc.createElement('span');
    titleText.className = 'ytpp-title';
    titleText.textContent = 'SMART RESUME';

    const relText = this.doc.createElement('span');
    relText.className = 'ytpp-rel';
    relText.textContent = `• ${formatRelativeTime(this.record.lastWatchedAt, this.nowMs)}`;

    titleWrap.appendChild(indicatorDot);
    titleWrap.appendChild(titleText);
    titleWrap.appendChild(relText);

    const closeBtn = this.doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ytpp-close';
    closeBtn.setAttribute('aria-label', 'Dismiss resume prompt');
    closeBtn.setAttribute('title', 'Dismiss (Esc)');
    closeBtn.setAttribute('data-action', 'dismiss');
    closeBtn.appendChild(
      createSvgIcon(
        this.doc,
        '0 0 24 24',
        [
          'M18.3 5.71a1 1 0 0 0-1.41 0L12 10.59 7.11 5.7A1 1 0 0 0 5.7 7.11L10.59 12 5.7 16.89a1 1 0 1 0 1.41 1.41L12 13.41l4.89 4.89a1 1 0 0 0 1.41-1.41L13.41 12l4.89-4.89a1 1 0 0 0 0-1.4z',
        ],
        15,
      ),
    );
    closeBtn.addEventListener('click', () => this.dismiss());

    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    // Metadata row
    const metaRow = this.doc.createElement('div');
    metaRow.className = 'ytpp-meta-row';

    const stoppedLabel = formatTimestamp(this.record.lastPositionSec);
    const durationLabel =
      this.record.durationSec > 0 ? formatTimestamp(this.record.durationSec) : '--:--';

    const timestampEl = this.doc.createElement('span');
    timestampEl.className = 'ytpp-timestamp';
    timestampEl.textContent = `${stoppedLabel} / ${durationLabel}`;

    const watchTimeEl = this.doc.createElement('span');
    watchTimeEl.className = 'ytpp-watchtime';
    watchTimeEl.textContent = `Watched ${formatWatchTime(this.record.activeWatchTimeSec)}`;

    metaRow.appendChild(timestampEl);
    metaRow.appendChild(watchTimeEl);

    // Mini progress bar
    const progressPct =
      this.record.durationSec > 0
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round((this.record.lastPositionSec / this.record.durationSec) * 100),
            ),
          )
        : Math.round(this.record.completionRatio * 100);

    const progressTrack = this.doc.createElement('div');
    progressTrack.className = 'ytpp-progress-track';
    progressTrack.setAttribute('role', 'progressbar');
    progressTrack.setAttribute('aria-valuemin', '0');
    progressTrack.setAttribute('aria-valuemax', '100');
    progressTrack.setAttribute('aria-valuenow', String(progressPct));

    const progressFill = this.doc.createElement('div');
    progressFill.className = 'ytpp-progress-fill';
    progressFill.style.width = `${progressPct}%`;
    progressTrack.appendChild(progressFill);

    // Action buttons
    const actionsRow = this.doc.createElement('div');
    actionsRow.className = 'ytpp-actions';

    const resumeBtn = this.doc.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'ytpp-btn ytpp-btn-primary';
    resumeBtn.setAttribute('data-action', 'resume');
    const resumeLabel = this.doc.createElement('span');
    resumeLabel.textContent = `Resume from ${formatTimestamp(targetSec)}`;
    const resumeKbd = this.doc.createElement('kbd');
    resumeKbd.className = 'ytpp-kbd';
    resumeKbd.textContent = 'R';
    resumeBtn.appendChild(resumeLabel);
    resumeBtn.appendChild(resumeKbd);
    resumeBtn.addEventListener('click', () => this.resume());

    const restartBtn = this.doc.createElement('button');
    restartBtn.type = 'button';
    restartBtn.className = 'ytpp-btn ytpp-btn-secondary';
    restartBtn.setAttribute('data-action', 'restart');
    const restartLabel = this.doc.createElement('span');
    restartLabel.textContent = 'Start from 0:00';
    const restartKbd = this.doc.createElement('kbd');
    restartKbd.className = 'ytpp-kbd';
    restartKbd.textContent = 'S';
    restartBtn.appendChild(restartLabel);
    restartBtn.appendChild(restartKbd);
    restartBtn.addEventListener('click', () => this.restart());

    actionsRow.appendChild(resumeBtn);
    actionsRow.appendChild(restartBtn);

    body.appendChild(header);
    body.appendChild(metaRow);
    body.appendChild(progressTrack);
    body.appendChild(actionsRow);
    card.appendChild(body);

    // Auto-dismiss progress bar
    if (this.config.autoDismissSec > 0) {
      const barWrap = this.doc.createElement('div');
      barWrap.className = 'ytpp-dismiss-bar-wrap';
      const bar = this.doc.createElement('div');
      bar.className = 'ytpp-dismiss-bar';
      barWrap.appendChild(bar);
      card.appendChild(barWrap);
      this.dismissBarEl = bar;
      this.startCountdown(this.config.autoDismissSec * 1000);
    }

    card.addEventListener('mouseenter', () => {
      this.isHoverPaused = true;
    });
    card.addEventListener('mouseleave', () => {
      this.isHoverPaused = false;
      this.lastTickMs = Date.now();
    });
    card.addEventListener('focusin', () => {
      this.isHoverPaused = true;
    });
    card.addEventListener('focusout', () => {
      this.isHoverPaused = false;
      this.lastTickMs = Date.now();
    });

    shadow.appendChild(card);
    this.container.appendChild(host);

    this.win.addEventListener('keydown', this.boundKeyDown, true);
  }

  private startCountdown(durationMs: number): void {
    this.totalDismissMs = durationMs;
    this.remainingMs = durationMs;
    this.lastTickMs = Date.now();

    this.countdownTimerId = setInterval(() => {
      if (this.destroyed) {
        return;
      }
      const now = Date.now();
      const delta = Math.max(0, now - this.lastTickMs);
      this.lastTickMs = now;

      if (this.isHoverPaused) {
        return;
      }

      this.remainingMs = Math.max(0, this.remainingMs - delta);
      const ratio =
        this.totalDismissMs > 0 ? this.remainingMs / this.totalDismissMs : 0;
      if (this.dismissBarEl) {
        this.dismissBarEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }

      if (this.remainingMs <= 0) {
        this.dismiss();
      }
    }, 100);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (this.destroyed || !this.hostEl) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (isEditableTarget(event.target)) {
      return;
    }

    const key = event.key;
    if (key === 'r' || key === 'R') {
      event.preventDefault();
      event.stopPropagation();
      this.resume();
    } else if (key === 's' || key === 'S') {
      event.preventDefault();
      event.stopPropagation();
      this.restart();
    } else if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.dismiss();
    }
  }
}
