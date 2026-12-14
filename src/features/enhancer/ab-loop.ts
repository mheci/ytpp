/**
 * A-B Loop Controller for YouTube Player.
 * - Shortcuts: `Alt+[` set A, `Alt+]` set B, `Alt+\` clear loop
 * - Smoothly loops playback between A and B
 * - Injects clean A/B bracket markers into `.ytp-progress-list`
 * - Shows a compact Shadow DOM loop pill with 1-click clear & fine +/-0.5s nudge
 */

import {
  clearChildren as clearNode,
  createShadowOverlay,
  domEl as createEl,
  isEditableEvent,
} from '@shared/dom';
import {
  clamp,
  createYouTubeLifecycleHub,
  extractVideoIdLoose as extractVideoIdFromUrl,
  formatTimestamp as formatDuration,
  getVideoElement as findPrimaryVideo,
  roundToPrecision,
  type YouTubeLifecycleHub,
} from '@shared/youtube';
import { showEnhancerToast } from './toast';

export interface ABLoopState {
  pointA: number | null;
  pointB: number | null;
  active: boolean;
}

export interface LoopMarkerGeometry {
  startPct: number;
  endPct: number | null;
  widthPct: number;
}

export const MIN_LOOP_GAP_SECONDS = 0.25;
export const DEFAULT_NUDGE_SECONDS = 0.5;

/**
 * Create an empty A-B loop state.
 */
export function createABLoopState(): ABLoopState {
  return { pointA: null, pointB: null, active: false };
}

/**
 * Set loop start Point A. If B already exists and A >= B, swaps or clears B cleanly.
 */
export function setLoopPointA(
  state: ABLoopState,
  time: number,
  duration?: number,
): ABLoopState {
  if (!Number.isFinite(time) || time < 0) return state;
  const maxTime = duration && Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
  const pointA = roundToPrecision(clamp(time, 0, maxTime), 2);

  if (state.pointB !== null) {
    if (pointA >= state.pointB - MIN_LOOP_GAP_SECONDS) {
      // Swap so A < B if gap is sufficient, otherwise reset B
      if (pointA - state.pointB >= MIN_LOOP_GAP_SECONDS) {
        return { pointA: state.pointB, pointB: pointA, active: true };
      }
      return { pointA, pointB: null, active: false };
    }
    return { pointA, pointB: state.pointB, active: true };
  }

  return { pointA, pointB: null, active: false };
}

/**
 * Set loop end Point B. If A is unset, defaults A to 0. If B < A, swaps A and B.
 */
export function setLoopPointB(
  state: ABLoopState,
  time: number,
  duration?: number,
): ABLoopState {
  if (!Number.isFinite(time) || time < 0) return state;
  const maxTime = duration && Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
  const pointB = roundToPrecision(clamp(time, 0, maxTime), 2);

  const currentA = state.pointA ?? 0;
  if (Math.abs(pointB - currentA) < MIN_LOOP_GAP_SECONDS) {
    return state;
  }

  if (pointB < currentA) {
    return { pointA: pointB, pointB: currentA, active: true };
  }

  return { pointA: currentA, pointB, active: true };
}

/**
 * Nudge Point A by deltaSeconds while preserving A <= B - MIN_LOOP_GAP_SECONDS.
 */
export function nudgeLoopPointA(
  state: ABLoopState,
  deltaSeconds: number,
  duration: number,
): ABLoopState {
  if (state.pointA === null) return state;
  const maxA =
    state.pointB !== null
      ? Math.max(0, state.pointB - MIN_LOOP_GAP_SECONDS)
      : Number.isFinite(duration) && duration > 0
        ? duration
        : Number.MAX_SAFE_INTEGER;
  const nextA = roundToPrecision(clamp(state.pointA + deltaSeconds, 0, maxA), 2);
  return { ...state, pointA: nextA };
}

/**
 * Nudge Point B by deltaSeconds while preserving B >= A + MIN_LOOP_GAP_SECONDS.
 */
export function nudgeLoopPointB(
  state: ABLoopState,
  deltaSeconds: number,
  duration: number,
): ABLoopState {
  if (state.pointB === null) return state;
  const minB = (state.pointA ?? 0) + MIN_LOOP_GAP_SECONDS;
  const maxB = Number.isFinite(duration) && duration > 0 ? duration : Number.MAX_SAFE_INTEGER;
  if (maxB < minB) return state;
  const nextB = roundToPrecision(clamp(state.pointB + deltaSeconds, minB, maxB), 2);
  return { ...state, pointB: nextB };
}

/**
 * Toggle whether a complete A-B loop is actively looping.
 */
export function toggleLoopActive(state: ABLoopState): ABLoopState {
  if (state.pointA === null || state.pointB === null) return state;
  return { ...state, active: !state.active };
}

/**
 * Check whether playback has reached or passed Point B and should jump back to Point A.
 */
export function shouldLoopJump(state: ABLoopState, currentTime: number, epsilon = 0.05): boolean {
  if (!state.active || state.pointA === null || state.pointB === null) return false;
  if (!Number.isFinite(currentTime)) return false;
  return currentTime >= state.pointB - epsilon;
}

/**
 * Compute percentage positions for rendering visual A/B markers on `.ytp-progress-list`.
 */
export function computeLoopMarkerGeometry(
  state: ABLoopState,
  duration: number,
): LoopMarkerGeometry | null {
  if (state.pointA === null || !Number.isFinite(duration) || duration <= 0) {
    return null;
  }
  const startPct = clamp((state.pointA / duration) * 100, 0, 100);
  if (state.pointB === null) {
    return { startPct, endPct: null, widthPct: 0 };
  }
  const endPct = clamp((state.pointB / duration) * 100, startPct, 100);
  return { startPct, endPct, widthPct: Math.max(0, endPct - startPct) };
}

const LOOP_PILL_HOST_ID = 'ytpp-ab-loop-pill-host';
const LOOP_PROGRESS_OVERLAY_CLASS = 'ytpp-ab-loop-progress-overlay';

const LOOP_PILL_CSS = `
:host {
  all: initial;
  position: fixed;
  bottom: 72px;
  left: 16px;
  z-index: 2147483644;
  pointer-events: none !important;
  font-family: Roboto, "YouTube Sans", Arial, sans-serif;
}
:host([data-in-player="true"]) {
  position: absolute;
  bottom: 72px;
  left: 16px;
}
.ytpp-loop-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 18px;
  background: rgba(15, 15, 15, 0.92);
  color: #f1f1f1;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(12px);
  pointer-events: auto;
}
.ytpp-loop-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 18px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  background: #ff0033;
  color: #ffffff;
}
.ytpp-loop-badge.paused {
  background: rgba(255, 255, 255, 0.1);
  color: #aaaaaa;
}
.ytpp-loop-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.ytpp-loop-time {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: #f1f1f1;
  min-width: 36px;
  text-align: center;
}
.ytpp-loop-btn {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(255, 255, 255, 0.08);
  color: #f1f1f1;
  border-radius: 18px;
  padding: 3px 8px;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  line-height: 1.2;
  transition: background 120ms ease, color 120ms ease;
}
.ytpp-loop-btn:hover {
  background: #f1f1f1;
  color: #0f0f0f;
}
.ytpp-loop-btn.clear {
  background: rgba(255, 255, 255, 0.1);
  color: #f1f1f1;
}
.ytpp-loop-btn.clear:hover {
  background: #ff0033;
  border-color: #ff0033;
  color: #ffffff;
}
.ytpp-loop-sep {
  color: #aaaaaa;
}
`;

export interface ABLoopHooks {
  onStateChange?: (state: ABLoopState) => void;
}

export class ABLoopController {
  private state: ABLoopState = createABLoopState();
  private enabled = true;
  private video: HTMLVideoElement | null = null;
  private currentVideoId: string | null = null;
  private pillHost: HTMLDivElement | null = null;
  private progressOverlay: HTMLDivElement | null = null;
  private hooks: ABLoopHooks;
  private listening = false;

  private readonly onTimeUpdate = (): void => {
    if (!this.enabled || !this.video) return;
    if (shouldLoopJump(this.state, this.video.currentTime) && this.state.pointA !== null) {
      this.video.currentTime = this.state.pointA;
    }
  };

  private readonly onDurationChange = (): void => {
    this.renderProgressMarkers();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isEditableEvent(event)) return;

    if (event.code === 'BracketLeft' || event.key === '[') {
      event.preventDefault();
      this.markPointA();
    } else if (event.code === 'BracketRight' || event.key === ']') {
      event.preventDefault();
      this.markPointB();
    } else if (event.code === 'Backslash' || event.key === '\\') {
      event.preventDefault();
      this.clear();
    }
  };

  private readonly onNavigate = (): void => {
    const nextVideoId =
      typeof window !== 'undefined' ? extractVideoIdFromUrl(window.location.href) : null;
    if (nextVideoId !== this.currentVideoId) {
      this.currentVideoId = nextVideoId;
      this.clear({ silent: true });
    }
    this.attachVideo();
  };

  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  constructor(enabled = true, hooks: ABLoopHooks = {}, lifecycleHub?: YouTubeLifecycleHub) {
    this.enabled = enabled;
    this.hooks = hooks;
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    this.currentVideoId = extractVideoIdFromUrl(window.location.href);
    this.syncListeners();
    if (this.enabled) {
      this.attachVideo();
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncListeners();
    if (!enabled) {
      this.detachVideo();
      this.clear({ silent: true });
    } else {
      this.attachVideo();
    }
  }

  private syncListeners(): void {
    if (typeof window === 'undefined') return;
    if (this.enabled && !this.listening) {
      window.addEventListener('keydown', this.onKeyDown, true);
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      this.listening = true;
    } else if (!this.enabled && this.listening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
  }

  private detachVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('timeupdate', this.onTimeUpdate);
    this.video.removeEventListener('durationchange', this.onDurationChange);
    this.video = null;
  }

  public getState(): ABLoopState {
    return { ...this.state };
  }

  /**
   * Cycle action for player button: Unset -> Set A -> Set B -> Clear.
   */
  public cyclePoint(): void {
    if (this.state.pointA === null) {
      this.markPointA();
    } else if (this.state.pointB === null) {
      this.markPointB();
    } else {
      this.clear();
    }
  }

  public markPointA(): void {
    const video = this.getVideo();
    if (!video) return;
    this.state = setLoopPointA(this.state, video.currentTime, video.duration);
    this.onStateMutated();
    if (this.state.pointA !== null) {
      showEnhancerToast(`Loop A set at ${formatDuration(this.state.pointA)}`, 'info');
    }
  }

  public markPointB(): void {
    const video = this.getVideo();
    if (!video) return;
    const prev = this.state;
    this.state = setLoopPointB(this.state, video.currentTime, video.duration);
    if (this.state === prev) {
      showEnhancerToast('Point B must be at least 0.25s from Point A', 'warning');
      return;
    }
    this.onStateMutated();
    if (this.state.pointA !== null && this.state.pointB !== null) {
      video.currentTime = this.state.pointA;
      showEnhancerToast(
        `Loop active: ${formatDuration(this.state.pointA)} – ${formatDuration(this.state.pointB)}`,
        'success',
      );
    }
  }

  public nudgeA(deltaSeconds: number): void {
    const video = this.getVideo();
    const duration = video?.duration ?? Number.MAX_SAFE_INTEGER;
    this.state = nudgeLoopPointA(this.state, deltaSeconds, duration);
    this.onStateMutated();
  }

  public nudgeB(deltaSeconds: number): void {
    const video = this.getVideo();
    const duration = video?.duration ?? Number.MAX_SAFE_INTEGER;
    this.state = nudgeLoopPointB(this.state, deltaSeconds, duration);
    this.onStateMutated();
  }

  public togglePause(): void {
    this.state = toggleLoopActive(this.state);
    this.onStateMutated();
  }

  public clear(options: { silent?: boolean } = {}): void {
    const hadLoop = this.state.pointA !== null || this.state.pointB !== null;
    this.state = createABLoopState();
    this.onStateMutated();
    if (hadLoop && !options.silent) {
      showEnhancerToast('A-B Loop cleared', 'info');
    }
  }

  private onStateMutated(): void {
    this.renderProgressMarkers();
    this.renderPill();
    this.hooks.onStateChange?.({ ...this.state });
  }

  private renderProgressMarkers(): void {
    if (typeof document === 'undefined') return;
    this.removeProgressMarkers();

    const video = this.getVideo();
    if (!video) return;

    const geom = computeLoopMarkerGeometry(this.state, video.duration);
    if (!geom) return;

    const progressList = document.querySelector<HTMLElement>('.ytp-progress-list');
    if (!progressList) return;

    const overlay = createEl('div', {
      className: LOOP_PROGRESS_OVERLAY_CLASS,
      'data-ytpp-ab-loop': 'true',
    });
    overlay.style.position = 'absolute';
    overlay.style.inset = '0';
    overlay.style.pointerEvents = 'none';
    overlay.style.zIndex = '35';

    // Highlight range between A and B
    if (geom.endPct !== null && geom.widthPct > 0) {
      const range = createEl('div', { className: 'ytpp-ab-loop-range' });
      range.style.position = 'absolute';
      range.style.top = '0';
      range.style.bottom = '0';
      range.style.left = `${geom.startPct}%`;
      range.style.width = `${geom.widthPct}%`;
      range.style.pointerEvents = 'none';
      range.style.background = this.state.active
        ? 'rgba(255, 0, 51, 0.42)'
        : 'rgba(170, 170, 170, 0.36)';
      overlay.appendChild(range);
    }

    // Marker A bracket
    const markerA = createEl('div', { className: 'ytpp-ab-marker-a' });
    markerA.style.position = 'absolute';
    markerA.style.top = '-3px';
    markerA.style.bottom = '-3px';
    markerA.style.left = `${geom.startPct}%`;
    markerA.style.width = '3px';
    markerA.style.background = '#ff0033';
    markerA.style.borderRadius = '2px';
    markerA.style.pointerEvents = 'none';
    markerA.style.transform = 'translateX(-1.5px)';
    overlay.appendChild(markerA);

    // Marker B bracket
    if (geom.endPct !== null) {
      const markerB = createEl('div', { className: 'ytpp-ab-marker-b' });
      markerB.style.position = 'absolute';
      markerB.style.top = '-3px';
      markerB.style.bottom = '-3px';
      markerB.style.left = `${geom.endPct}%`;
      markerB.style.width = '3px';
      markerB.style.background = '#ff0033';
      markerB.style.borderRadius = '2px';
      markerB.style.pointerEvents = 'none';
      markerB.style.transform = 'translateX(-1.5px)';
      overlay.appendChild(markerB);
    }

    progressList.appendChild(overlay);
    this.progressOverlay = overlay;
  }

  private removeProgressMarkers(): void {
    if (this.progressOverlay) {
      this.progressOverlay.remove();
      this.progressOverlay = null;
    } else if (typeof document !== 'undefined') {
      document.querySelector(`.${LOOP_PROGRESS_OVERLAY_CLASS}`)?.remove();
    }
  }

  private renderPill(): void {
    if (typeof document === 'undefined') return;
    if (this.state.pointA === null && this.state.pointB === null) {
      this.removePill();
      return;
    }

    const playerParent = document.getElementById('movie_player') as HTMLElement | null;
    const { host, shadow } = createShadowOverlay(
      LOOP_PILL_HOST_ID,
      LOOP_PILL_CSS,
      playerParent ?? undefined,
    );
    host.style.pointerEvents = 'none';
    if (playerParent) {
      host.setAttribute('data-in-player', 'true');
    } else {
      host.removeAttribute('data-in-player');
    }
    this.pillHost = host;

    let container = shadow.querySelector<HTMLDivElement>('.ytpp-loop-pill');
    if (!container) {
      container = createEl('div', { className: 'ytpp-loop-pill' });
      shadow.appendChild(container);
    }
    clearNode(container);

    const badge = createEl('span', {
      className: `ytpp-loop-badge${this.state.active ? '' : ' paused'}`,
      textContent: this.state.pointB === null ? 'LOOP A' : this.state.active ? 'A-B ON' : 'PAUSED',
    });
    container.appendChild(badge);

    // Point A controls
    const aMinus = createEl('button', {
      className: 'ytpp-loop-btn',
      type: 'button',
      title: 'Nudge A -0.5s',
      textContent: '-0.5',
    });
    aMinus.addEventListener('click', () => this.nudgeA(-DEFAULT_NUDGE_SECONDS));

    const aTime = createEl('span', {
      className: 'ytpp-loop-time',
      textContent: this.state.pointA !== null ? formatDuration(this.state.pointA) : '--:--',
    });

    const aPlus = createEl('button', {
      className: 'ytpp-loop-btn',
      type: 'button',
      title: 'Nudge A +0.5s',
      textContent: '+0.5',
    });
    aPlus.addEventListener('click', () => this.nudgeA(DEFAULT_NUDGE_SECONDS));

    container.appendChild(createEl('div', { className: 'ytpp-loop-group' }, [aMinus, aTime, aPlus]));
    container.appendChild(createEl('span', { className: 'ytpp-loop-sep', textContent: '→' }));

    // Point B controls (or quick Set B button)
    if (this.state.pointB !== null) {
      const bMinus = createEl('button', {
        className: 'ytpp-loop-btn',
        type: 'button',
        title: 'Nudge B -0.5s',
        textContent: '-0.5',
      });
      bMinus.addEventListener('click', () => this.nudgeB(-DEFAULT_NUDGE_SECONDS));

      const bTime = createEl('span', {
        className: 'ytpp-loop-time',
        textContent: formatDuration(this.state.pointB),
      });

      const bPlus = createEl('button', {
        className: 'ytpp-loop-btn',
        type: 'button',
        title: 'Nudge B +0.5s',
        textContent: '+0.5',
      });
      bPlus.addEventListener('click', () => this.nudgeB(DEFAULT_NUDGE_SECONDS));

      container.appendChild(createEl('div', { className: 'ytpp-loop-group' }, [bMinus, bTime, bPlus]));

      const toggleBtn = createEl('button', {
        className: 'ytpp-loop-btn',
        type: 'button',
        title: this.state.active ? 'Pause loop' : 'Resume loop',
        textContent: this.state.active ? 'Pause' : 'Resume',
      });
      toggleBtn.addEventListener('click', () => this.togglePause());
      container.appendChild(toggleBtn);
    } else {
      const setBBtn = createEl('button', {
        className: 'ytpp-loop-btn',
        type: 'button',
        title: 'Set Loop Point B (Alt+])',
        textContent: 'Set B',
      });
      setBBtn.addEventListener('click', () => this.markPointB());
      container.appendChild(setBBtn);
    }

    const clearBtn = createEl('button', {
      className: 'ytpp-loop-btn clear',
      type: 'button',
      title: 'Clear A-B Loop (Alt+\\)',
      textContent: 'Clear',
    });
    clearBtn.addEventListener('click', () => this.clear());
    container.appendChild(clearBtn);
  }

  private removePill(): void {
    if (this.pillHost) {
      this.pillHost.remove();
      this.pillHost = null;
    } else if (typeof document !== 'undefined') {
      document.getElementById(LOOP_PILL_HOST_ID)?.remove();
    }
  }

  private getVideo(): HTMLVideoElement | null {
    if (!this.video || !this.video.isConnected) {
      this.attachVideo();
    }
    return this.video;
  }

  private attachVideo(): void {
    const found = findPrimaryVideo();
    if (found === this.video) return;

    if (this.video) {
      this.video.removeEventListener('timeupdate', this.onTimeUpdate);
      this.video.removeEventListener('durationchange', this.onDurationChange);
    }

    this.video = found;
    if (this.video) {
      this.video.addEventListener('timeupdate', this.onTimeUpdate);
      this.video.addEventListener('durationchange', this.onDurationChange);
    }
  }

  public destroy(): void {
    if (this.listening) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this.onKeyDown, true);
      }
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.detachVideo();
    this.removeProgressMarkers();
    this.removePill();
  }
}
