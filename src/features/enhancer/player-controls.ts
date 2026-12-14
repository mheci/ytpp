/**
 * Player Action Bar Integration (`.ytp-right-controls`).
 * Injects a compact, opt-in YTPP button cluster using pure SVG DOM helpers:
 * - Screenshot Capture
 * - A-B Loop Toggle
 * - Add Timestamp Bookmark
 * - SponsorBlock Submit Segment
 * - Spotlight Command Palette
 *
 * Strict zero-footprint when OFF: injects ZERO `<style>` tags and ZERO DOM nodes.
 */

import { createSvgEl, domEl as createEl } from '@shared/dom';
import { createYouTubeLifecycleHub, type YouTubeLifecycleHub } from '@shared/youtube';

export interface PlayerControlsCallbacks {
  onScreenshot: () => void;
  onABLoop: () => void;
  onBookmark: () => void;
  onSponsorBlockSubmit: () => void;
  onCommandPalette: () => void;
}

export interface PlayerControlsConfig {
  enabled: boolean;
  showScreenshot?: boolean;
  showABLoop?: boolean;
  showBookmark?: boolean;
  showSponsorBlock?: boolean;
  showCommandPalette?: boolean;
}

const CLUSTER_ID = 'ytpp-player-controls-cluster';
const STYLE_ID = 'ytpp-player-controls-style';

const PLAYER_CONTROLS_CSS = `
#${CLUSTER_ID} {
  display: inline-flex;
  align-items: center;
  height: 100%;
  vertical-align: top;
  flex-shrink: 0;
}
#${CLUSTER_ID} .ytpp-ctrl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 100%;
  padding: 0;
  margin: 0;
  border: 0;
  background: transparent;
  color: #ffffff;
  opacity: 0.9;
  cursor: pointer;
  box-sizing: border-box;
  flex-shrink: 0;
  transition: opacity 120ms ease, color 120ms ease;
}
#${CLUSTER_ID} .ytpp-ctrl-btn:hover {
  opacity: 1;
}
#${CLUSTER_ID} .ytpp-ctrl-btn[data-active="true"] {
  color: #ff0033;
  opacity: 1;
}
#${CLUSTER_ID} .ytpp-ctrl-btn svg {
  width: 20px;
  height: 20px;
  display: block;
  pointer-events: none;
}
`;

function createCameraIcon(): SVGSVGElement {
  return createSvgEl(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    [
      createSvgEl('path', { d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }),
      createSvgEl('circle', { cx: '12', cy: '13', r: '4' }),
    ],
  );
}

function createLoopIcon(): SVGSVGElement {
  return createSvgEl(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    [
      createSvgEl('polyline', { points: '17 1 21 5 17 9' }),
      createSvgEl('path', { d: 'M3 11V9a4 4 0 0 1 4-4h14' }),
      createSvgEl('polyline', { points: '7 23 3 19 7 15' }),
      createSvgEl('path', { d: 'M21 13v2a4 4 0 0 1-4 4H3' }),
    ],
  );
}

function createBookmarkIcon(): SVGSVGElement {
  return createSvgEl(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    [
      createSvgEl('path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }),
    ],
  );
}

function createSponsorIcon(): SVGSVGElement {
  return createSvgEl(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    [
      createSvgEl('path', { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }),
      createSvgEl('line', { x1: '12', y1: '8', x2: '12', y2: '12' }),
      createSvgEl('line', { x1: '12', y1: '16', x2: '12.01', y2: '16' }),
    ],
  );
}

function createCommandIcon(): SVGSVGElement {
  return createSvgEl(
    'svg',
    { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    [
      createSvgEl('path', { d: 'M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z' }),
    ],
  );
}

export class PlayerControlsController {
  private config: PlayerControlsConfig;
  private callbacks: PlayerControlsCallbacks;
  private clusterEl: HTMLDivElement | null = null;
  private abLoopBtn: HTMLButtonElement | null = null;
  private abLoopActive = false;
  private retryTimer: number | null = null;
  private listening = false;
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;
  private unsubscribeNav: (() => void) | null = null;

  private readonly onNavigate = (): void => {
    if (this.hasActiveButtons()) {
      this.mount();
      this.scheduleRetryMount();
    }
  };

  constructor(
    config: PlayerControlsConfig,
    callbacks: PlayerControlsCallbacks,
    lifecycleHub?: YouTubeLifecycleHub,
  ) {
    this.config = { ...config };
    this.callbacks = callbacks;
    this.ownsLifecycleHub = !lifecycleHub;
    this.lifecycleHub = lifecycleHub ?? createYouTubeLifecycleHub();
  }

  private hasActiveButtons(): boolean {
    if (!this.config.enabled) return false;
    return (
      this.config.showScreenshot !== false ||
      this.config.showABLoop !== false ||
      this.config.showBookmark !== false ||
      this.config.showSponsorBlock !== false ||
      this.config.showCommandPalette !== false
    );
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    this.syncListeners();
    if (this.hasActiveButtons()) {
      this.mount();
      this.scheduleRetryMount();
    }
  }

  public updateConfig(next: PlayerControlsConfig): void {
    this.config = { ...next };
    this.syncListeners();
    if (!this.hasActiveButtons()) {
      this.clearRetryTimer();
      this.unmount();
      this.removeStyles();
      return;
    }
    this.unmount();
    this.mount();
  }

  public setABLoopActive(active: boolean): void {
    this.abLoopActive = active;
    if (this.abLoopBtn) {
      this.abLoopBtn.setAttribute('data-active', active ? 'true' : 'false');
    }
  }

  public mount(): boolean {
    if (typeof document === 'undefined' || !this.hasActiveButtons()) return false;

    const rightControls = document.querySelector<HTMLElement>('.ytp-right-controls');
    if (!rightControls) return false;

    if (this.clusterEl && this.clusterEl.isConnected && this.clusterEl.parentElement === rightControls) {
      return true;
    }

    document.getElementById(CLUSTER_ID)?.remove();
    this.ensureStyles();

    const cluster = createEl('div', {
      id: CLUSTER_ID,
      className: 'ytpp-player-controls',
      'data-ytpp-controls': 'true',
    });

    if (this.config.showScreenshot !== false) {
      cluster.appendChild(
        this.makeButton(
          'screenshot',
          'YTPP: Capture Frame Screenshot',
          createCameraIcon(),
          this.callbacks.onScreenshot,
        ),
      );
    }

    if (this.config.showABLoop !== false) {
      const btn = this.makeButton(
        'ab-loop',
        'YTPP: Set / Clear A-B Loop (Alt+[ / Alt+])',
        createLoopIcon(),
        this.callbacks.onABLoop,
      );
      btn.setAttribute('data-active', this.abLoopActive ? 'true' : 'false');
      this.abLoopBtn = btn;
      cluster.appendChild(btn);
    }

    if (this.config.showBookmark !== false) {
      cluster.appendChild(
        this.makeButton(
          'bookmark',
          'YTPP: Add Timestamp Bookmark (Alt+B)',
          createBookmarkIcon(),
          this.callbacks.onBookmark,
        ),
      );
    }

    if (this.config.showSponsorBlock !== false) {
      cluster.appendChild(
        this.makeButton(
          'sponsorblock',
          'YTPP: Submit SponsorBlock Segment',
          createSponsorIcon(),
          this.callbacks.onSponsorBlockSubmit,
        ),
      );
    }

    if (this.config.showCommandPalette !== false) {
      cluster.appendChild(
        this.makeButton(
          'palette',
          'YTPP: Spotlight Command Palette (Alt+K)',
          createCommandIcon(),
          this.callbacks.onCommandPalette,
        ),
      );
    }

    if (cluster.children.length === 0) {
      this.removeStyles();
      return false;
    }

    rightControls.insertBefore(cluster, rightControls.firstChild);
    this.clusterEl = cluster;
    return true;
  }

  private makeButton(
    actionId: string,
    title: string,
    icon: SVGSVGElement,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = createEl(
      'button',
      {
        className: 'ytp-button ytpp-ctrl-btn',
        type: 'button',
        title,
        'aria-label': title,
        'data-ytpp-action': actionId,
      },
      [icon],
    );
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private ensureStyles(): void {
    if (typeof document === 'undefined') return;
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = PLAYER_CONTROLS_CSS;
    (document.head ?? document.documentElement).appendChild(style);
  }

  private removeStyles(): void {
    if (typeof document === 'undefined') return;
    document.getElementById(STYLE_ID)?.remove();
  }

  private syncListeners(): void {
    const needed = this.hasActiveButtons();
    if (needed && !this.listening) {
      this.unsubscribeNav = this.lifecycleHub.subscribe(() => this.onNavigate());
      this.listening = true;
    } else if (!needed && this.listening) {
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
  }

  private scheduleRetryMount(): void {
    this.clearRetryTimer();
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.hasActiveButtons()) {
        this.mount();
      }
    }, 900);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  public unmount(): void {
    if (this.clusterEl) {
      this.clusterEl.remove();
      this.clusterEl = null;
    }
    this.abLoopBtn = null;
    if (typeof document !== 'undefined') {
      document.getElementById(CLUSTER_ID)?.remove();
    }
  }

  public destroy(): void {
    this.clearRetryTimer();
    if (this.listening) {
      this.unsubscribeNav?.();
      this.unsubscribeNav = null;
      this.listening = false;
    }
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
    this.unmount();
    this.removeStyles();
  }
}
