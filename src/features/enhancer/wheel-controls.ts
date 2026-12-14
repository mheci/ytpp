/**
 * Mouse Wheel Controls for YouTube Player:
 * - Wheel over `#movie_player` / `<video>` -> Volume +/- `volumeStep`%
 * - Wheel over `.ytp-progress-bar-container` -> Seek +/- `seekStepSec`s
 * - `Shift + Wheel` over player -> Speed +/- `speedStep`x
 * - Ignores wheel over scrollable menus/panels (`.ytp-settings-menu`, comments, chat, editable inputs)
 * - Displays a sleek Shadow DOM HUD pill (zero innerHTML)
 */

import {
  createShadowOverlay,
  domEl as createEl,
  isEditableTarget as isEditableElement,
} from '@shared/dom';
import {
  clamp,
  formatTimestamp as formatDuration,
  getVideoElement as findPrimaryVideo,
  roundToPrecision,
} from '@shared/youtube';
import { clampSpeed } from './speed';

export interface WheelControlsConfig {
  enabled: boolean;
  volumeStep: number;
  seekStepSec: number;
  speedStep: number;
  enableVolumeWheel: boolean;
  enableSeekWheel: boolean;
  enableShiftSpeedWheel: boolean;
}

export interface WheelControlsHooks {
  onSpeedChanged?: (speed: number) => void;
}

/**
 * Pure calculation for wheel-adjusted volume (0..100).
 * Wheel up (`deltaY < 0`) increases volume; wheel down (`deltaY > 0`) decreases volume.
 */
export function computeWheelVolume(
  currentVolumePercent: number,
  deltaY: number,
  stepPercent: number,
): number {
  const dir = deltaY < 0 ? 1 : deltaY > 0 ? -1 : 0;
  const safeStep = clamp(stepPercent > 0 ? stepPercent : 5, 1, 25);
  return Math.round(clamp(currentVolumePercent + dir * safeStep, 0, 100));
}

/**
 * Pure calculation for wheel-adjusted seek timestamp in seconds.
 * Wheel up (`deltaY < 0`) seeks forward; wheel down (`deltaY > 0`) seeks backward.
 */
export function computeWheelSeek(
  currentTimeSec: number,
  durationSec: number,
  deltaY: number,
  stepSec: number,
): number {
  const dir = deltaY < 0 ? 1 : deltaY > 0 ? -1 : 0;
  const safeStep = clamp(stepSec > 0 ? stepSec : 5, 1, 60);
  const maxTime = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.MAX_SAFE_INTEGER;
  return roundToPrecision(clamp(currentTimeSec + dir * safeStep, 0, maxTime), 2);
}

/**
 * Pure calculation for Shift+Wheel speed adjustment.
 */
export function computeWheelSpeed(
  currentSpeed: number,
  deltaY: number,
  step: number,
): number {
  const dir = deltaY < 0 ? 1 : deltaY > 0 ? -1 : 0;
  const safeStep = clamp(step > 0 ? step : 0.1, 0.05, 1.0);
  return clampSpeed(currentSpeed + dir * safeStep);
}

const HUD_HOST_ID = 'ytpp-wheel-hud-host';

const HUD_CSS = `
:host {
  all: initial;
  position: fixed;
  top: 72px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483645;
  pointer-events: none !important;
  font-family: Roboto, "YouTube Sans", Arial, sans-serif;
}
:host([data-in-player="true"]) {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
}
.ytpp-wheel-hud {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 18px;
  background: rgba(15, 15, 15, 0.92);
  color: #f1f1f1;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(12px);
  pointer-events: none !important;
}
`;

const IGNORE_SCROLLABLE_SELECTOR =
  '.ytp-settings-menu, .ytp-popup, .ytp-panel, .ytp-contextmenu, ytd-comments, ytd-live-chat-frame, ytd-playlist-panel-renderer';

export class WheelControlsController {
  private config: WheelControlsConfig;
  private hooks: WheelControlsHooks;
  private hudTimer: number | null = null;
  private hudHost: HTMLDivElement | null = null;
  private listening = false;

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.config.enabled) return;
    // Some platforms/browsers (e.g. Firefox on macOS/Linux) map Shift+Wheel to deltaX
    const primaryDelta =
      event.deltaY !== 0 ? event.deltaY : event.shiftKey ? event.deltaX : 0;
    if (primaryDelta === 0) return;

    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    let inProgressBar = false;
    let inPlayer = false;

    for (const node of path) {
      if (!node || typeof node !== 'object') continue;
      if (isEditableElement(node)) return;

      const el = node as Partial<HTMLElement>;
      if (typeof el.matches === 'function') {
        if (el.matches(IGNORE_SCROLLABLE_SELECTOR)) return;
        if (el.matches('.ytp-progress-bar-container, .ytp-progress-list')) {
          inProgressBar = true;
        }
        if (el.matches('#movie_player, .html5-video-player, video.html5-main-video')) {
          inPlayer = true;
        }
      }
    }

    if (!inProgressBar && !inPlayer) return;

    const video = findPrimaryVideo();
    if (!video) return;

    // 1. Scrubber wheel -> Seek
    if (inProgressBar && this.config.enableSeekWheel && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      const nextTime = computeWheelSeek(
        video.currentTime,
        video.duration,
        primaryDelta,
        this.config.seekStepSec,
      );
      const deltaLabel = primaryDelta < 0 ? `+${this.config.seekStepSec}s` : `-${this.config.seekStepSec}s`;
      video.currentTime = nextTime;
      this.showHud(`Seek ${deltaLabel} (${formatDuration(nextTime)})`);
      return;
    }

    // 2. Shift + Wheel over player -> Playback Speed
    if (
      inPlayer &&
      event.shiftKey &&
      this.config.enableShiftSpeedWheel &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      const nextSpeed = computeWheelSpeed(video.playbackRate, primaryDelta, this.config.speedStep);
      video.playbackRate = nextSpeed;
      this.hooks.onSpeedChanged?.(nextSpeed);
      this.showHud(`Speed ${nextSpeed}x`);
      return;
    }

    // 3. Plain Wheel over player -> Volume
    if (
      inPlayer &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      this.config.enableVolumeWheel
    ) {
      event.preventDefault();
      event.stopPropagation();
      const currentPct = video.muted ? 0 : Math.round(video.volume * 100);
      const nextPct = computeWheelVolume(currentPct, primaryDelta, this.config.volumeStep);
      if (nextPct > 0 && video.muted) {
        video.muted = false;
      }
      video.volume = nextPct / 100;
      this.showHud(`Volume ${nextPct}%`);
    }
  };

  constructor(config: WheelControlsConfig, hooks: WheelControlsHooks = {}) {
    this.config = { ...config };
    this.hooks = hooks;
  }

  private isActive(): boolean {
    return (
      this.config.enabled &&
      (this.config.enableVolumeWheel ||
        this.config.enableSeekWheel ||
        this.config.enableShiftSpeedWheel)
    );
  }

  private syncListener(): void {
    if (typeof document === 'undefined') return;
    const needed = this.isActive();
    if (needed && !this.listening) {
      document.addEventListener('wheel', this.onWheel, { passive: false });
      this.listening = true;
    } else if (!needed && this.listening) {
      document.removeEventListener('wheel', this.onWheel);
      this.listening = false;
    }
  }

  public start(): void {
    this.syncListener();
  }

  public updateConfig(next: WheelControlsConfig): void {
    this.config = { ...next };
    this.syncListener();
    if (!this.isActive()) {
      this.hideHud();
    }
  }

  private showHud(text: string): void {
    if (typeof document === 'undefined') return;
    const playerParent = document.getElementById('movie_player') as HTMLElement | null;
    const { host, shadow } = createShadowOverlay(
      HUD_HOST_ID,
      HUD_CSS,
      playerParent ?? undefined,
    );
    host.style.pointerEvents = 'none';
    if (playerParent) {
      host.setAttribute('data-in-player', 'true');
    } else {
      host.removeAttribute('data-in-player');
    }
    this.hudHost = host;

    let pill = shadow.querySelector<HTMLDivElement>('.ytpp-wheel-hud');
    if (!pill) {
      pill = createEl('div', { className: 'ytpp-wheel-hud', textContent: text });
      shadow.appendChild(pill);
    } else {
      pill.textContent = text;
    }

    if (this.hudTimer !== null) {
      window.clearTimeout(this.hudTimer);
    }
    this.hudTimer = window.setTimeout(() => {
      this.hudTimer = null;
      this.hideHud();
    }, 950);
  }

  private hideHud(): void {
    if (this.hudHost) {
      this.hudHost.remove();
      this.hudHost = null;
    } else if (typeof document !== 'undefined') {
      document.getElementById(HUD_HOST_ID)?.remove();
    }
  }

  public destroy(): void {
    if (typeof document !== 'undefined' && this.listening) {
      document.removeEventListener('wheel', this.onWheel);
      this.listening = false;
    }
    if (this.hudTimer !== null) {
      window.clearTimeout(this.hudTimer);
      this.hudTimer = null;
    }
    this.hideHud();
  }
}
