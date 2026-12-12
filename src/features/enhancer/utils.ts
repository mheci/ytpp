/**
 * Shared pure utilities for the YTPP Power Enhancer suite.
 * Delegates DOM, Shadow DOM, and timestamp helpers to @shared/dom and @shared/youtube.
 */

import {
  clearChildren,
  createOverlayHost,
  isEditableEvent as sharedIsEditableEvent,
  isEditableTarget as sharedIsEditableTarget,
  svgEl,
} from '@shared/dom';
import {
  extractCurrentChannelId as sharedExtractCurrentChannelId,
  extractCurrentChannelName as sharedExtractCurrentChannelName,
  extractCurrentVideoTitle as sharedExtractCurrentVideoTitle,
  extractVideoId,
  formatTimestamp,
  getVideoElement,
  normalizeChannelKey as sharedNormalizeChannelKey,
} from '@shared/youtube';

/**
 * Clamp a numeric value into [min, max].
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Round a value cleanly to avoid IEEE-754 floating point drift (e.g. 1.2000000000000002).
 */
export function roundToPrecision(value: number, decimals = 2): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Format seconds as human-readable timestamp (`M:SS` or `H:MM:SS`).
 */
export function formatDuration(totalSeconds: number): string {
  return formatTimestamp(totalSeconds, false);
}

/**
 * Format seconds as `HH-MM-SS` suitable for filenames.
 */
export function formatFilenameTimestamp(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '00-00-00';
  }
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join('-');
}

/**
 * Checks whether an element is an editable text input (input, textarea, select, contentEditable).
 */
export function isEditableElement(target: EventTarget | null): boolean {
  return sharedIsEditableTarget(target);
}

export function isEditableEvent(event: KeyboardEvent): boolean {
  return sharedIsEditableEvent(event);
}

/**
 * Detect whether YouTube is currently in dark theme.
 */
export function isYouTubeDarkTheme(): boolean {
  if (typeof document === 'undefined') return true;
  const html = document.documentElement;
  if (html.hasAttribute('dark')) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
}

/**
 * Retrieve the primary YouTube video element on the page.
 */
export function findPrimaryVideo(): HTMLVideoElement | null {
  if (typeof document === 'undefined') return null;
  return getVideoElement(document);
}

/**
 * Extract current video ID from a YouTube URL (watch, shorts, embed, live).
 */
export function extractVideoIdFromUrl(urlStr: string): string | null {
  return extractVideoId(urlStr, { allowAnyHost: true });
}

/**
 * Extract the current channel identifier (handle or channel ID) from the YouTube watch page DOM.
 */
export function extractCurrentChannelId(): string | null {
  if (typeof document === 'undefined') return null;
  return sharedExtractCurrentChannelId(document);
}

/**
 * Extract the current video title from the watch page DOM.
 */
export function extractCurrentVideoTitle(): string {
  if (typeof document === 'undefined') return '';
  return sharedExtractCurrentVideoTitle(document);
}

/**
 * Extract the current channel display name from the watch page DOM.
 */
export function extractCurrentChannelName(): string {
  if (typeof document === 'undefined') return '';
  return sharedExtractCurrentChannelName(document);
}

/**
 * Normalize a channel URL, handle (`@name`), or `/channel/UC...` path into a stable storage key.
 */
export function normalizeChannelKey(input: string): string | null {
  return sharedNormalizeChannelKey(input);
}

/**
 * Safe DOM element creation helper (never uses innerHTML).
 */
export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | number | undefined>,
  children?: Array<Node | string | null | undefined>,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === false) continue;
      if (value === true) {
        el.setAttribute(key, '');
      } else if (key === 'className') {
        el.className = String(value);
      } else if (key === 'textContent') {
        el.textContent = String(value);
      } else {
        el.setAttribute(key, String(value));
      }
    }
  }
  if (children) {
    for (const child of children) {
      if (child === null || child === undefined) continue;
      if (typeof child === 'string') {
        el.appendChild(document.createTextNode(child));
      } else {
        el.appendChild(child);
      }
    }
  }
  return el;
}

/**
 * Safe SVG element creation helper (never uses innerHTML).
 */
export function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | undefined>,
  children?: Array<SVGElement | null | undefined>,
): SVGElementTagNameMap[K] {
  return svgEl(tag, attrs, ...(children ?? []));
}

export function clearNode(node: Node): void {
  clearChildren(node);
}

export function createShadowOverlay(
  id: string,
  cssText: string,
  parent?: HTMLElement,
): { host: HTMLDivElement; shadow: ShadowRoot } {
  const { host, shadow } = createOverlayHost({
    id,
    cssText,
    parent,
    reuse: true,
    pointerEvents: 'none',
    includeThemeTokens: true,
  });
  return { host, shadow };
}
