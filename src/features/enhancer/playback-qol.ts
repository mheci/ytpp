/**
 * Playback Quality-of-Life (QoL) Suite:
 * - Auto-Confirm "Continue watching?" idle pause dialog (strictly rejects destructive dialogs)
 * - Pause Auto-Rewind (rewinds N seconds when resuming after >= 10s pause)
 * - Auto-Exit Fullscreen on Video End
 * - Auto-Pause on Tab Hide & optional Auto-Resume on Tab Show (only resumes videos WE paused)
 * - Frame Stepper (`Alt+,` / `Alt+.`) & Instant Replay (`Alt+J`)
 */

import { isEditableEvent } from '@shared/dom';
import {
  clamp,
  createYouTubeLifecycleHub,
  formatTimestamp as formatDuration,
  getVideoElement as findPrimaryVideo,
  roundToPrecision,
  type YouTubeLifecycleHub,
} from '@shared/youtube';
import { showEnhancerToast } from './toast';

export interface PlaybackQolConfig {
  autoConfirmContinueWatching: boolean;
  pauseAutoRewindSec: number;
  autoExitFullscreenOnEnd: boolean;
  autoPauseOnTabHide: boolean;
  autoResumeOnTabShow: boolean;
  enableFrameStepper: boolean;
  instantReplaySec: number;
  shortcutsEnabled?: boolean;
}

const CONTINUE_WATCHING_RE =
  /video\s+paused[\s\S]*continue\s+watching|still\s+watching\??|continue\s+watching\?/i;

const DESTRUCTIVE_DIALOG_RE =
  /\b(delete|remove|unsubscribe|block|clear\s+history|erase|sign\s+out|log\s+out|report|discard|cancel\s+membership|permanently)\b/i;

export const PAUSE_REWIND_MIN_IDLE_MS = 10_000;
export const DEFAULT_FRAME_FPS = 30;

/**
 * Pure guard that returns `true` ONLY when dialog text matches YouTube's
 * idle "Video paused. Continue watching?" prompt and contains NO destructive verbs.
 */
export function isContinueWatchingDialogText(text: string | null | undefined): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  if (DESTRUCTIVE_DIALOG_RE.test(text)) return false;
  return CONTINUE_WATCHING_RE.test(text);
}

/**
 * Compute new timestamp for stepping +/- 1 frame cleanly within [0, duration].
 */
export function computeFrameStepTarget(
  currentTimeSec: number,
  durationSec: number,
  direction: 1 | -1,
  fps = DEFAULT_FRAME_FPS,
): number {
  const safeFps = fps > 0 && Number.isFinite(fps) ? fps : DEFAULT_FRAME_FPS;
  const delta = direction * (1 / safeFps);
  const maxTime = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : Number.MAX_SAFE_INTEGER;
  return roundToPrecision(clamp(currentTimeSec + delta, 0, maxTime), 4);
}

/**
 * Compute instant replay jump-back timestamp clamped to >= 0.
 */
export function computeInstantReplayTarget(
  currentTimeSec: number,
  replaySec: number,
): number {
  const safeReplay = clamp(replaySec > 0 ? replaySec : 10, 1, 120);
  return roundToPrecision(Math.max(0, currentTimeSec - safeReplay), 2);
}

export class PlaybackQolController {
  private config: PlaybackQolConfig;
  private video: HTMLVideoElement | null = null;
  private pausedAtMs: number | null = null;
  private pausedByTabHide = false;
  private dialogObserver: MutationObserver | null = null;
  private lastAutoConfirmMs = 0;
  private listening = false;

  private readonly onPause = (): void => {
    if (!this.video || this.video.ended) {
      this.pausedAtMs = null;
      return;
    }
    this.pausedAtMs = Date.now();
  };

  private readonly onPlay = (): void => {
    this.pausedByTabHide = false;
    const video = this.video;
    const pausedAt = this.pausedAtMs;
    this.pausedAtMs = null;

    if (
      video &&
      !video.ended &&
      this.config.pauseAutoRewindSec > 0 &&
      pausedAt !== null &&
      Date.now() - pausedAt >= PAUSE_REWIND_MIN_IDLE_MS
    ) {
      const target = Math.max(0, video.currentTime - this.config.pauseAutoRewindSec);
      video.currentTime = roundToPrecision(target, 2);
    }
  };

  private readonly onSeeking = (): void => {
    // If user manually seeks while paused, cancel pending pause auto-rewind
    if (this.video?.paused) {
      this.pausedAtMs = null;
    }
  };

  private readonly onEnded = (): void => {
    this.pausedAtMs = null;
    this.pausedByTabHide = false;
    if (
      this.config.autoExitFullscreenOnEnd &&
      typeof document !== 'undefined' &&
      document.fullscreenElement &&
      typeof document.exitFullscreen === 'function'
    ) {
      void document.exitFullscreen().catch(() => {});
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    const video = this.getVideo();
    if (!video) return;

    if (document.hidden) {
      if (this.config.autoPauseOnTabHide && !video.paused && !video.ended) {
        this.pausedByTabHide = true;
        video.pause();
      }
    } else if (this.config.autoResumeOnTabShow && this.pausedByTabHide) {
      this.pausedByTabHide = false;
      if (video.paused && !video.ended) {
        void video.play().catch(() => {});
      }
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isEditableEvent(event)) return;

    const video = this.getVideo();
    if (!video) return;

    // Frame Stepper: Alt+, (back 1 frame) / Alt+. (forward 1 frame)
    if (this.config.enableFrameStepper) {
      if (event.code === 'Comma' || event.key === ',') {
        event.preventDefault();
        this.stepFrame(-1);
        return;
      }
      if (event.code === 'Period' || event.key === '.') {
        event.preventDefault();
        this.stepFrame(1);
        return;
      }
    }

    // Instant Replay: Alt+J (active when shortcuts enabled or frame stepper enabled)
    if (
      this.config.shortcutsEnabled !== false &&
      this.config.instantReplaySec > 0 &&
      (event.code === 'KeyJ' || event.key.toLowerCase() === 'j')
    ) {
      event.preventDefault();
      this.instantReplay();
    }
  };

  private readonly onNavigate = (): void => {
    this.pausedAtMs = null;
    this.pausedByTabHide = false;
    this.attachVideo();
  };

  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  constructor(config: PlaybackQolConfig, lifecycleHub?: YouTubeLifecycleHub) {
    this.config = { ...config };
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  private hasAnyListenerFeature(): boolean {
    return (
      this.config.pauseAutoRewindSec > 0 ||
      this.config.autoExitFullscreenOnEnd ||
      this.config.autoPauseOnTabHide ||
      this.config.enableFrameStepper ||
      (this.config.shortcutsEnabled !== false && this.config.instantReplaySec > 0)
    );
  }

  private syncRuntime(): void {
    const needsListeners = this.hasAnyListenerFeature();
    if (needsListeners && !this.listening && typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown, true);
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.listening = true;
      this.attachVideo();
    } else if (!needsListeners && this.listening) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this.onKeyDown, true);
      }
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
      }
      this.listening = false;
      this.detachVideo();
    }
    this.syncDialogObserver();
  }

  private detachVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('pause', this.onPause);
    this.video.removeEventListener('play', this.onPlay);
    this.video.removeEventListener('seeking', this.onSeeking);
    this.video.removeEventListener('ended', this.onEnded);
    this.video = null;
  }

  public start(): void {
    this.syncRuntime();
  }

  public updateConfig(next: PlaybackQolConfig): void {
    this.config = { ...next };
    this.syncRuntime();
  }

  public stepFrame(direction: 1 | -1, fps = DEFAULT_FRAME_FPS): boolean {
    const video = this.getVideo();
    if (!video) return false;
    if (!video.paused) {
      video.pause();
    }
    const next = computeFrameStepTarget(video.currentTime, video.duration, direction, fps);
    video.currentTime = next;
    showEnhancerToast(
      `Frame ${direction > 0 ? '+1' : '-1'} (${formatDuration(next)})`,
      'info',
      1100,
    );
    return true;
  }

  public instantReplay(): boolean {
    const video = this.getVideo();
    if (!video) return false;
    const sec = this.config.instantReplaySec > 0 ? this.config.instantReplaySec : 10;
    const next = computeInstantReplayTarget(video.currentTime, sec);
    video.currentTime = next;
    showEnhancerToast(`Replayed -${sec}s (${formatDuration(next)})`, 'info', 1400);
    return true;
  }

  public checkContinueWatchingDialog(): boolean {
    if (!this.config.autoConfirmContinueWatching || typeof document === 'undefined') {
      return false;
    }
    const now = Date.now();
    if (now - this.lastAutoConfirmMs < 1500) return false;

    const dialogs = document.querySelectorAll<HTMLElement>(
      'yt-confirm-dialog-renderer, tp-yt-paper-dialog yt-confirm-dialog-renderer',
    );
    for (const dialog of dialogs) {
      const text = dialog.textContent ?? '';
      if (!isContinueWatchingDialogText(text)) continue;

      const confirmBtn =
        dialog.querySelector<HTMLButtonElement>('#confirm-button button') ??
        dialog.querySelector<HTMLButtonElement>('yt-button-renderer#confirm-button button') ??
        dialog.querySelector<HTMLButtonElement>('#confirm-button');
      if (confirmBtn) {
        this.lastAutoConfirmMs = now;
        confirmBtn.click();
        return true;
      }
    }
    return false;
  }

  private syncDialogObserver(): void {
    if (!this.config.autoConfirmContinueWatching) {
      this.stopDialogObserver();
      return;
    }
    if (this.dialogObserver || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const root = document.body ?? document.documentElement;
    if (!root) return;

    this.dialogObserver = new MutationObserver(() => {
      this.checkContinueWatchingDialog();
    });
    this.dialogObserver.observe(root, { childList: true, subtree: true });
    this.checkContinueWatchingDialog();
  }

  private stopDialogObserver(): void {
    if (this.dialogObserver) {
      this.dialogObserver.disconnect();
      this.dialogObserver = null;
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
      this.video.removeEventListener('pause', this.onPause);
      this.video.removeEventListener('play', this.onPlay);
      this.video.removeEventListener('seeking', this.onSeeking);
      this.video.removeEventListener('ended', this.onEnded);
    }

    this.video = found;
    if (this.video) {
      this.video.addEventListener('pause', this.onPause);
      this.video.addEventListener('play', this.onPlay);
      this.video.addEventListener('seeking', this.onSeeking);
      this.video.addEventListener('ended', this.onEnded);
    }
  }

  public destroy(): void {
    this.stopDialogObserver();
    if (this.listening) {
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this.onKeyDown, true);
      }
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
      }
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.detachVideo();
  }
}
