import { clearChildren, createEl, createStyleSheetElement } from '@shared/dom';
import { formatTimestamp } from '@shared/youtube';
import { getCategoryColor, getCategoryMetadata } from './categories';
import type { SponsorBlockSettings, SponsorSegment } from './types';

const PROGRESS_BAR_STYLES = `
:host {
  position: absolute;
  inset: 0;
  pointer-events: none !important;
  z-index: 34;
  overflow: visible;
  display: block;
}

.ytpp-sb-track {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  height: 100%;
  pointer-events: none !important;
}

.ytpp-sb-segment {
  position: absolute;
  top: 0;
  bottom: 0;
  height: 100%;
  min-width: 2px;
  border-radius: 0;
  opacity: 0.85;
  pointer-events: none !important;
  box-sizing: border-box;
}

.ytpp-sb-segment--mute {
  background-image: repeating-linear-gradient(
    -45deg,
    rgba(0, 0, 0, 0.28) 0px,
    rgba(0, 0, 0, 0.28) 3px,
    transparent 3px,
    transparent 6px
  );
}

.ytpp-sb-poi {
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  transform: translate(-50%, -50%) rotate(45deg);
  border-radius: 2px;
  border: 1.5px solid #ffffff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
  pointer-events: none !important;
  z-index: 2;
}

.ytpp-sb-tooltip {
  position: absolute;
  bottom: calc(100% + 10px);
  transform: translateX(-50%);
  background: rgba(17, 19, 25, 0.94);
  color: #f8fafc;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  padding: 5px 8px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 11.5px;
  line-height: 1.3;
  white-space: nowrap;
  pointer-events: none !important;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  display: none;
  align-items: center;
  gap: 6px;
  z-index: 5;
}

.ytpp-sb-tooltip--visible {
  display: inline-flex;
}

.ytpp-sb-tooltip-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.ytpp-sb-tooltip-title {
  font-weight: 600;
}

.ytpp-sb-tooltip-time {
  color: #cbd5e1;
  font-variant-numeric: tabular-nums;
}
`;

export interface ProgressBarRendererOptions {
  readonly doc?: Document;
  readonly onSegmentClick?: (segment: SponsorSegment) => void;
}

export interface RenderedSegmentGeometry {
  readonly UUID: string;
  readonly leftPercent: number;
  readonly widthPercent: number;
  readonly isPoi: boolean;
}

interface RenderedEntry {
  readonly segment: SponsorSegment;
  readonly geo: RenderedSegmentGeometry;
  readonly color: string;
}

/**
 * Pure geometry calculator for placing segments on a 0..100% timeline.
 */
export function computeSegmentGeometry(
  segment: SponsorSegment,
  duration: number,
): RenderedSegmentGeometry | null {
  if (!Number.isFinite(duration) || duration <= 0) {
    return null;
  }

  if (segment.actionType === 'full') {
    return null;
  }

  const [rawStart, rawEnd] = segment.segment;
  const clampedStart = Math.max(0, Math.min(duration, rawStart));

  if (segment.actionType === 'poi' || segment.category === 'poi_highlight') {
    return {
      UUID: segment.UUID,
      leftPercent: (clampedStart / duration) * 100,
      widthPercent: 0,
      isPoi: true,
    };
  }

  const clampedEnd = Math.max(clampedStart, Math.min(duration, rawEnd));
  if (clampedEnd <= clampedStart) {
    return null;
  }

  return {
    UUID: segment.UUID,
    leftPercent: (clampedStart / duration) * 100,
    widthPercent: ((clampedEnd - clampedStart) / duration) * 100,
    isPoi: false,
  };
}

/**
 * Resolves the optimal mount target for the SponsorBlock progress overlay.
 * Handles both standard `.ytp-progress-list` and multi-chapter `.ytp-chapters-container` layouts.
 */
export function resolveProgressBarTarget(root: ParentNode): HTMLElement | null {
  const chaptersContainer = root.querySelector<HTMLElement>('.ytp-chapters-container');
  if (chaptersContainer) {
    const chapterLists = chaptersContainer.querySelectorAll('.ytp-progress-list');
    if (chapterLists.length > 1) {
      return chaptersContainer;
    }
    const singleList = chapterLists[0];
    if (singleList instanceof HTMLElement) {
      return singleList;
    }
    return chaptersContainer;
  }

  const progressList = root.querySelector<HTMLElement>('.ytp-progress-list');
  if (progressList) {
    return progressList;
  }

  return root.querySelector<HTMLElement>('.ytp-progress-bar');
}

/**
 * Shadow DOM progress bar segment renderer for YouTube's player timeline.
 * All overlay elements enforce `pointer-events: none !important` so YouTube's native
 * scrub bar hover thumbnails and click/drag seeking work with zero interference.
 */
export class ProgressBarRenderer {
  private readonly doc: Document;

  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private trackEl: HTMLDivElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private tooltipDotEl: HTMLSpanElement | null = null;
  private tooltipTitleEl: HTMLSpanElement | null = null;
  private tooltipTimeEl: HTMLSpanElement | null = null;

  private mountTarget: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private renderedEntries: RenderedEntry[] = [];
  private lastSegments: readonly SponsorSegment[] = [];
  private lastDuration = 0;
  private lastSettings?: Pick<SponsorBlockSettings, 'categoryColors' | 'showProgressBarSegments'>;

  private readonly boundOnTargetMouseMove: (event: MouseEvent) => void;
  private readonly boundOnTargetMouseLeave: () => void;

  constructor(options: ProgressBarRendererOptions = {}) {
    this.doc = options.doc ?? document;
    this.boundOnTargetMouseMove = (event) => this.handlePassiveHover(event);
    this.boundOnTargetMouseLeave = () => this.hideTooltip();
  }

  mount(targetOrPlayerRoot: HTMLElement): boolean {
    const resolved =
      targetOrPlayerRoot.classList.contains('ytp-progress-list') ||
      targetOrPlayerRoot.classList.contains('ytp-chapters-container') ||
      targetOrPlayerRoot.classList.contains('ytp-progress-bar')
        ? targetOrPlayerRoot
        : resolveProgressBarTarget(targetOrPlayerRoot);

    if (!resolved) {
      return false;
    }

    if (this.mountTarget === resolved && this.host && this.host.isConnected) {
      return true;
    }

    this.unmount();
    this.mountTarget = resolved;

    const host = createEl(
      'div',
      {
        className: 'ytpp-sb-progress-host',
        attrs: { 'data-ytpp-sb-progress': 'true' },
        styles: {
          pointerEvents: 'none',
        },
      },
      [],
      this.doc,
    );

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(createStyleSheetElement(PROGRESS_BAR_STYLES, this.doc));

    const track = createEl('div', { className: 'ytpp-sb-track' }, [], this.doc);
    const tooltipDot = createEl('span', { className: 'ytpp-sb-tooltip-dot' }, [], this.doc);
    const tooltipTitle = createEl('span', { className: 'ytpp-sb-tooltip-title' }, [], this.doc);
    const tooltipTime = createEl('span', { className: 'ytpp-sb-tooltip-time' }, [], this.doc);
    const tooltip = createEl(
      'div',
      { className: 'ytpp-sb-tooltip', attrs: { role: 'tooltip' } },
      [tooltipDot, tooltipTitle, tooltipTime],
      this.doc,
    );

    shadow.appendChild(track);
    shadow.appendChild(tooltip);
    resolved.appendChild(host);

    resolved.addEventListener('mousemove', this.boundOnTargetMouseMove, { passive: true });
    resolved.addEventListener('mouseleave', this.boundOnTargetMouseLeave, { passive: true });

    this.host = host;
    this.shadow = shadow;
    this.trackEl = track;
    this.tooltipEl = tooltip;
    this.tooltipDotEl = tooltipDot;
    this.tooltipTitleEl = tooltipTitle;
    this.tooltipTimeEl = tooltipTime;

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.lastDuration > 0 && this.lastSegments.length > 0) {
          this.render(this.lastSegments, this.lastDuration, this.lastSettings);
        }
      });
      this.resizeObserver.observe(resolved);
    }

    return true;
  }

  render(
    segments: readonly SponsorSegment[],
    duration: number,
    settings?: Pick<SponsorBlockSettings, 'categoryColors' | 'showProgressBarSegments'>,
  ): void {
    this.lastSegments = segments;
    this.lastDuration = duration;
    this.lastSettings = settings;
    this.renderedEntries = [];

    if (!this.trackEl) return;

    clearChildren(this.trackEl);
    this.hideTooltip();

    if (settings && settings.showProgressBarSegments === false) {
      return;
    }

    if (!Number.isFinite(duration) || duration <= 0 || segments.length === 0) {
      return;
    }

    for (const seg of segments) {
      const geo = computeSegmentGeometry(seg, duration);
      if (!geo) continue;

      const color = getCategoryColor(seg.category, settings);
      const meta = getCategoryMetadata(seg.category);
      this.renderedEntries.push({ segment: seg, geo, color });

      if (geo.isPoi) {
        const marker = createEl(
          'div',
          {
            className: 'ytpp-sb-poi',
            dataset: { uuid: seg.UUID, category: seg.category },
            styles: {
              left: `${geo.leftPercent.toFixed(4)}%`,
              backgroundColor: color,
            },
            ariaLabel: `${meta.name} at ${formatTimestamp(seg.segment[0])}`,
          },
          [],
          this.doc,
        );
        this.trackEl.appendChild(marker);
      } else {
        const className =
          seg.actionType === 'mute'
            ? 'ytpp-sb-segment ytpp-sb-segment--mute'
            : 'ytpp-sb-segment';

        const bar = createEl(
          'div',
          {
            className,
            dataset: {
              uuid: seg.UUID,
              category: seg.category,
              actionType: seg.actionType,
            },
            styles: {
              left: `${geo.leftPercent.toFixed(4)}%`,
              width: `${geo.widthPercent.toFixed(4)}%`,
              backgroundColor: color,
            },
            ariaLabel: `${meta.name} (${formatTimestamp(seg.segment[0])} - ${formatTimestamp(seg.segment[1])})`,
          },
          [],
          this.doc,
        );
        this.trackEl.appendChild(bar);
      }
    }
  }

  clear(): void {
    this.lastSegments = [];
    this.renderedEntries = [];
    if (this.trackEl) {
      clearChildren(this.trackEl);
    }
    this.hideTooltip();
  }

  getHostElement(): HTMLDivElement | null {
    return this.host;
  }

  getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  getMountTarget(): HTMLElement | null {
    return this.mountTarget;
  }

  unmount(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.mountTarget) {
      this.mountTarget.removeEventListener('mousemove', this.boundOnTargetMouseMove);
      this.mountTarget.removeEventListener('mouseleave', this.boundOnTargetMouseLeave);
    }
    if (this.host && this.host.parentNode) {
      this.host.parentNode.removeChild(this.host);
    }
    this.host = null;
    this.shadow = null;
    this.trackEl = null;
    this.tooltipEl = null;
    this.tooltipDotEl = null;
    this.tooltipTitleEl = null;
    this.tooltipTimeEl = null;
    this.mountTarget = null;
    this.renderedEntries = [];
  }

  private handlePassiveHover(event: MouseEvent): void {
    if (!this.mountTarget || this.renderedEntries.length === 0) {
      this.hideTooltip();
      return;
    }

    const rect = this.mountTarget.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      this.hideTooltip();
      return;
    }

    const percent = ((event.clientX - rect.left) / rect.width) * 100;
    if (percent < 0 || percent > 100) {
      this.hideTooltip();
      return;
    }

    for (const entry of this.renderedEntries) {
      if (entry.geo.isPoi) {
        if (Math.abs(percent - entry.geo.leftPercent) <= 1.2) {
          this.showTooltip(entry.segment, entry.color, entry.geo.leftPercent);
          return;
        }
      } else if (
        percent >= entry.geo.leftPercent &&
        percent <= entry.geo.leftPercent + entry.geo.widthPercent
      ) {
        const center = entry.geo.leftPercent + entry.geo.widthPercent / 2;
        this.showTooltip(entry.segment, entry.color, center);
        return;
      }
    }

    this.hideTooltip();
  }

  private showTooltip(segment: SponsorSegment, color: string, anchorPercent: number): void {
    if (!this.tooltipEl || !this.tooltipDotEl || !this.tooltipTitleEl || !this.tooltipTimeEl) {
      return;
    }

    const meta = getCategoryMetadata(segment.category);
    const suffix = segment.actionType === 'mute' ? ' (Mute)' : '';
    const title = segment.description
      ? `${meta.shortName}: ${segment.description}`
      : `${meta.name}${suffix}`;
    const timeLabel =
      segment.actionType === 'poi' || segment.category === 'poi_highlight'
        ? formatTimestamp(segment.segment[0])
        : `${formatTimestamp(segment.segment[0])} – ${formatTimestamp(segment.segment[1])}`;

    this.tooltipDotEl.style.backgroundColor = color;
    this.tooltipTitleEl.textContent = title;
    this.tooltipTimeEl.textContent = timeLabel;

    const clampedAnchor = Math.max(8, Math.min(92, anchorPercent));
    this.tooltipEl.style.left = `${clampedAnchor.toFixed(2)}%`;
    this.tooltipEl.classList.add('ytpp-sb-tooltip--visible');
  }

  private hideTooltip(): void {
    if (this.tooltipEl) {
      this.tooltipEl.classList.remove('ytpp-sb-tooltip--visible');
    }
  }
}
