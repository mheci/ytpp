/**
 * Playback Speed & Per-Channel Speed Memory + Hold-to-Boost controller.
 * - Precision speed control (0.25x to 4.0x, configurable step e.g. 0.1x or 0.25x)
 * - Persistent global default speed & optional per-channel remembered speed
 * - Hold Spacebar (or custom key code) for temporary 2x/custom boost with Shadow DOM speed pill
 * - Shortcuts: `[` down, `]` up, `\` reset to 1.0x - disabled in inputs/contentEditable
 */

import {
  createShadowOverlay,
  domEl as createEl,
  isEditableEvent,
} from '@shared/dom';
import {
  clamp,
  createYouTubeLifecycleHub,
  extractCurrentChannelId,
  getVideoElement as findPrimaryVideo,
  normalizeChannelKey,
  roundToPrecision,
  type YouTubeLifecycleHub,
} from '@shared/youtube';
import { showEnhancerToast } from './toast';

export const MIN_PLAYBACK_SPEED = 0.25;
export const MAX_PLAYBACK_SPEED = 4.0;
export const DEFAULT_HOLD_THRESHOLD_MS = 220;

export interface SpeedConfig {
  enabled: boolean;
  defaultSpeed: number;
  speedStep: number;
  rememberPerChannel: boolean;
  channelSpeeds: Record<string, number>;
  holdBoostEnabled: boolean;
  holdBoostSpeed: number;
  holdBoostKey: string; // KeyboardEvent.code, e.g. 'Space', 'KeyZ', 'ShiftRight'
  shortcutsEnabled: boolean;
}

export interface SpeedPersistenceHooks {
  onSaveChannelSpeed?: (channelKey: string, speed: number) => void;
  onSaveDefaultSpeed?: (speed: number) => void;
  onSpeedChanged?: (speed: number) => void;
}

/**
 * Clamp speed into [0.25, 4.0] and round cleanly.
 */
export function clampSpeed(speed: number): number {
  return roundToPrecision(clamp(speed, MIN_PLAYBACK_SPEED, MAX_PLAYBACK_SPEED), 2);
}

/**
 * Adjust current speed by `direction * step` cleanly within bounds.
 */
export function stepSpeed(currentSpeed: number, direction: 1 | -1, step: number): number {
  const safeStep = clamp(step > 0 ? step : 0.25, 0.05, 1.0);
  return clampSpeed(currentSpeed + direction * safeStep);
}

/**
 * Resolve the target playback speed for the current video given channel memory & global default.
 */
export function resolveTargetSpeed(params: {
  channelId: string | null;
  defaultSpeed: number;
  rememberPerChannel: boolean;
  channelSpeeds: Record<string, number>;
}): number {
  if (params.rememberPerChannel && params.channelId) {
    const key = normalizeChannelKey(params.channelId) ?? params.channelId.toLowerCase();
    const remembered = params.channelSpeeds[key];
    if (typeof remembered === 'number' && Number.isFinite(remembered)) {
      return clampSpeed(remembered);
    }
  }
  return clampSpeed(params.defaultSpeed);
}

const SPEED_PILL_HOST_ID = 'ytpp-speed-boost-pill-host';

const SPEED_PILL_CSS = `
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
.ytpp-boost-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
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
.ytpp-boost-chevron {
  color: #ff0033;
  font-weight: 700;
}
`;

export class SpeedController {
  private config: SpeedConfig;
  private hooks: SpeedPersistenceHooks;
  private video: HTMLVideoElement | null = null;
  private baseSpeed = 1.0;
  private isBoosting = false;
  private holdTimer: number | null = null;
  private holdKeyActive = false;
  private suppressNextKeyUp = false;
  private pillHost: HTMLDivElement | null = null;
  private channelPollTimer: number | null = null;
  private listening = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.config.enabled) return;
    if (isEditableEvent(event)) return;

    // Hold-to-boost key (default Space)
    if (
      this.config.holdBoostEnabled &&
      event.code === this.config.holdBoostKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      if (event.repeat) {
        if (this.isBoosting || this.holdKeyActive) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
        return;
      }

      const video = this.getVideo();
      if (!video) return;

      this.holdKeyActive = true;
      this.suppressNextKeyUp = false;
      this.clearHoldTimer();

      this.holdTimer = window.setTimeout(() => {
        this.holdTimer = null;
        if (!this.holdKeyActive) return;
        this.engageBoost();
      }, DEFAULT_HOLD_THRESHOLD_MS);
      return;
    }

    // Speed adjustment shortcuts: `[`, `]`, `\` (without modifiers)
    if (!this.config.shortcutsEnabled) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;

    if (event.key === '[') {
      event.preventDefault();
      this.nudgeSpeed(-1);
    } else if (event.key === ']') {
      event.preventDefault();
      this.nudgeSpeed(1);
    } else if (event.key === '\\') {
      event.preventDefault();
      this.setSpeed(1.0, { persist: true, showToast: true });
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code !== this.config.holdBoostKey) return;
    if (!this.holdKeyActive && !this.isBoosting) return;

    const wasBoosting = this.isBoosting || this.suppressNextKeyUp;
    this.releaseBoost();

    if (wasBoosting) {
      // Prevent YouTube's Spacebar keyup handler from pausing playback after boost release
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  private readonly onWindowBlur = (): void => {
    if (this.holdKeyActive || this.isBoosting) {
      this.releaseBoost();
    }
  };

  private readonly onVideoReady = (): void => {
    if (!this.config.enabled || this.isBoosting) return;
    this.applyResolvedSpeedForCurrentPage();
  };

  private readonly onNavigate = (): void => {
    this.releaseBoost();
    this.attachVideo();
    if (this.config.enabled) {
      this.applyResolvedSpeedForCurrentPage();
      // Channel metadata can settle slightly after yt-navigate-finish
      this.scheduleChannelRetry();
    }
  };

  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  constructor(
    config: SpeedConfig,
    hooks: SpeedPersistenceHooks = {},
    lifecycleHub?: YouTubeLifecycleHub,
  ) {
    this.config = {
      ...config,
      channelSpeeds: { ...config.channelSpeeds },
    };
    this.hooks = hooks;
    this.baseSpeed = clampSpeed(config.defaultSpeed);
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  private isAnyFeatureActive(): boolean {
    if (!this.config.enabled) return false;
    return (
      this.config.shortcutsEnabled ||
      this.config.holdBoostEnabled ||
      this.config.rememberPerChannel ||
      Math.abs(clampSpeed(this.config.defaultSpeed) - 1) > 0.005
    );
  }

  private syncListeners(): void {
    if (typeof window === 'undefined') return;
    const needed = this.isAnyFeatureActive();
    if (needed && !this.listening) {
      window.addEventListener('keydown', this.onKeyDown, true);
      window.addEventListener('keyup', this.onKeyUp, true);
      window.addEventListener('blur', this.onWindowBlur);
      document.addEventListener('visibilitychange', this.onWindowBlur);
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      this.listening = true;
    } else if (!needed && this.listening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      window.removeEventListener('keyup', this.onKeyUp, true);
      window.removeEventListener('blur', this.onWindowBlur);
      document.removeEventListener('visibilitychange', this.onWindowBlur);
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
  }

  private detachVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('loadedmetadata', this.onVideoReady);
    this.video.removeEventListener('play', this.onVideoReady);
    this.video = null;
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    this.syncListeners();
    if (this.isAnyFeatureActive()) {
      this.attachVideo();
      this.applyResolvedSpeedForCurrentPage();
      this.scheduleChannelRetry();
    }
  }

  public updateConfig(next: SpeedConfig): void {
    this.config = {
      ...next,
      channelSpeeds: { ...next.channelSpeeds },
    };
    this.syncListeners();
    if (!this.isAnyFeatureActive()) {
      this.releaseBoost();
      if (this.channelPollTimer !== null) {
        window.clearTimeout(this.channelPollTimer);
        this.channelPollTimer = null;
      }
      this.detachVideo();
      return;
    }
    this.attachVideo();
    this.applyResolvedSpeedForCurrentPage();
  }

  public getCurrentSpeed(): number {
    const video = this.getVideo();
    return clampSpeed(video?.playbackRate ?? this.baseSpeed);
  }

  public nudgeSpeed(direction: 1 | -1): number {
    const current = this.isBoosting ? this.baseSpeed : this.getCurrentSpeed();
    const next = stepSpeed(current, direction, this.config.speedStep);
    this.setSpeed(next, { persist: true, showToast: true });
    return next;
  }

  public setSpeed(
    speed: number,
    options: { persist?: boolean; showToast?: boolean } = {},
  ): number {
    const clamped = clampSpeed(speed);
    this.baseSpeed = clamped;

    const video = this.getVideo();
    if (video && !this.isBoosting) {
      video.playbackRate = clamped;
    }

    if (options.persist) {
      const channelId = extractCurrentChannelId();
      if (this.config.rememberPerChannel && channelId) {
        this.config.channelSpeeds[channelId] = clamped;
        this.hooks.onSaveChannelSpeed?.(channelId, clamped);
      } else {
        this.config.defaultSpeed = clamped;
        this.hooks.onSaveDefaultSpeed?.(clamped);
      }
    }

    this.hooks.onSpeedChanged?.(clamped);

    if (options.showToast) {
      const channelId = this.config.rememberPerChannel ? extractCurrentChannelId() : null;
      const suffix = channelId ? ` (${channelId})` : '';
      showEnhancerToast(`Speed ${clamped}x${suffix}`, 'info');
    }

    return clamped;
  }

  public applyResolvedSpeedForCurrentPage(): void {
    const video = this.getVideo();
    if (!video) return;

    const channelId = extractCurrentChannelId();
    const target = resolveTargetSpeed({
      channelId,
      defaultSpeed: this.config.defaultSpeed,
      rememberPerChannel: this.config.rememberPerChannel,
      channelSpeeds: this.config.channelSpeeds,
    });

    this.baseSpeed = target;
    if (!this.isBoosting && Math.abs(video.playbackRate - target) > 0.005) {
      video.playbackRate = target;
      this.hooks.onSpeedChanged?.(target);
    }
  }

  private engageBoost(): void {
    const video = this.getVideo();
    if (!video) return;

    this.baseSpeed = clampSpeed(video.playbackRate);
    const boostTarget = clampSpeed(this.config.holdBoostSpeed);
    this.isBoosting = true;
    this.suppressNextKeyUp = true;
    video.playbackRate = boostTarget;
    this.showBoostPill(boostTarget);
  }

  private releaseBoost(): void {
    this.clearHoldTimer();
    this.holdKeyActive = false;

    if (this.isBoosting) {
      this.isBoosting = false;
      const video = this.getVideo();
      if (video) {
        video.playbackRate = this.baseSpeed;
      }
      this.hideBoostPill();
    }
    this.suppressNextKeyUp = false;
  }

  private showBoostPill(speed: number): void {
    if (typeof document === 'undefined') return;
    const playerParent = document.getElementById('movie_player') as HTMLElement | null;
    const { host, shadow } = createShadowOverlay(
      SPEED_PILL_HOST_ID,
      SPEED_PILL_CSS,
      playerParent ?? undefined,
    );
    host.style.pointerEvents = 'none';
    if (playerParent) {
      host.setAttribute('data-in-player', 'true');
    } else {
      host.removeAttribute('data-in-player');
    }
    this.pillHost = host;

    let pill = shadow.querySelector<HTMLDivElement>('.ytpp-boost-pill');
    if (!pill) {
      pill = createEl('div', { className: 'ytpp-boost-pill' }, [
        createEl('span', { className: 'ytpp-boost-chevron', textContent: '»' }),
        createEl('span', { className: 'ytpp-boost-label', textContent: `${speed}x Boost` }),
      ]);
      shadow.appendChild(pill);
    } else {
      const label = pill.querySelector('.ytpp-boost-label');
      if (label) label.textContent = `${speed}x Boost`;
    }
  }

  private hideBoostPill(): void {
    if (this.pillHost) {
      this.pillHost.remove();
      this.pillHost = null;
    } else if (typeof document !== 'undefined') {
      document.getElementById(SPEED_PILL_HOST_ID)?.remove();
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
      this.video.removeEventListener('loadedmetadata', this.onVideoReady);
      this.video.removeEventListener('play', this.onVideoReady);
    }

    this.video = found;
    if (this.video) {
      this.video.addEventListener('loadedmetadata', this.onVideoReady);
      this.video.addEventListener('play', this.onVideoReady);
    }
  }

  private scheduleChannelRetry(): void {
    if (this.channelPollTimer !== null) {
      window.clearTimeout(this.channelPollTimer);
    }
    this.channelPollTimer = window.setTimeout(() => {
      this.channelPollTimer = null;
      if (this.config.enabled && !this.isBoosting) {
        this.applyResolvedSpeedForCurrentPage();
      }
    }, 800);
  }

  private clearHoldTimer(): void {
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  public destroy(): void {
    this.releaseBoost();
    if (this.channelPollTimer !== null) {
      window.clearTimeout(this.channelPollTimer);
      this.channelPollTimer = null;
    }
    if (this.listening) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this.onKeyDown, true);
        window.removeEventListener('keyup', this.onKeyUp, true);
        window.removeEventListener('blur', this.onWindowBlur);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.onWindowBlur);
      }
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.detachVideo();
  }
}
