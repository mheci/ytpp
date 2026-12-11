/**
 * Shared pure utilities for the YTPP Power Enhancer suite.
 * Zero external dependencies and strictly safe DOM helpers (no innerHTML/eval).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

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
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '0:00';
  }
  const rounded = Math.floor(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    const mm = String(minutes).padStart(2, '0');
    return `${hours}:${mm}:${ss}`;
  }
  return `${minutes}:${ss}`;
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
  if (!target || typeof target !== 'object') return false;
  const node = target as Partial<HTMLElement> & { nodeType?: number; tagName?: string };
  if (node.nodeType !== 1) return false;

  const tag = (node.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    const input = node as HTMLInputElement;
    // Non-text inputs like range/checkbox/button don't consume typing keys, except search/text/etc.
    if (tag === 'INPUT') {
      const nonTextTypes = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'image']);
      if (nonTextTypes.has((input.type ?? '').toLowerCase())) {
        return false;
      }
    }
    return true;
  }

  if (node.isContentEditable) return true;

  if (typeof node.getAttribute === 'function') {
    const ce = node.getAttribute('contenteditable');
    if (ce !== null && ce.toLowerCase() !== 'false') {
      return true;
    }
    const role = node.getAttribute('role');
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox') {
      return true;
    }
  }

  // Check ancestor chain for contentEditable (e.g. YouTube comment box child nodes)
  if (typeof node.closest === 'function') {
    if (node.closest('[contenteditable]:not([contenteditable="false"]), input, textarea, [role="textbox"]')) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether a KeyboardEvent originated inside an editable element,
 * including across Shadow DOM boundaries via composedPath() and document.activeElement.
 */
export function isEditableEvent(event: KeyboardEvent): boolean {
  if (isEditableElement(event.target)) return true;

  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    for (const item of path) {
      if (isEditableElement(item)) {
        return true;
      }
    }
  }

  if (typeof document !== 'undefined') {
    let active: Element | null = document.activeElement;
    while (active) {
      if (isEditableElement(active)) return true;
      active = active.shadowRoot?.activeElement ?? null;
    }
  }

  return false;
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
  const main = document.querySelector<HTMLVideoElement>('video.html5-main-video');
  if (main) return main;
  return document.querySelector<HTMLVideoElement>('video');
}

/**
 * Extract current video ID from a YouTube URL (watch, shorts, embed, live).
 */
export function extractVideoIdFromUrl(urlStr: string): string | null {
  try {
    const url = new URL(urlStr);
    const v = url.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) return v;

    const match = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{6,20})/);
    if (match?.[1]) return match[1];
  } catch {
    return null;
  }
  return null;
}

/**
 * Extract the current channel identifier (handle or channel ID) from the YouTube watch page DOM.
 */
export function extractCurrentChannelId(): string | null {
  if (typeof document === 'undefined') return null;

  const selectors = [
    'ytd-watch-metadata ytd-channel-name a[href]',
    'ytd-video-owner-renderer a.yt-simple-endpoint[href]',
    '#owner #channel-name a[href]',
    'link[itemprop="url"][href*="youtube.com/"]',
  ];

  for (const selector of selectors) {
    const el = document.querySelector<HTMLAnchorElement | HTMLLinkElement>(selector);
    const href = el?.getAttribute('href');
    if (!href) continue;

    const normalized = normalizeChannelKey(href);
    if (normalized) return normalized;
  }

  return null;
}

/**
 * Extract the current video title from the watch page DOM.
 */
export function extractCurrentVideoTitle(): string {
  if (typeof document === 'undefined') return '';
  const el =
    document.querySelector<HTMLElement>('ytd-watch-metadata h1 yt-formatted-string') ??
    document.querySelector<HTMLElement>('h1.ytd-watch-metadata') ??
    document.querySelector<HTMLElement>('#title h1');
  const title = el?.textContent?.trim();
  if (title) return title;
  return document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
}

/**
 * Extract the current channel display name from the watch page DOM.
 */
export function extractCurrentChannelName(): string {
  if (typeof document === 'undefined') return '';
  const el =
    document.querySelector<HTMLElement>('ytd-watch-metadata ytd-channel-name a') ??
    document.querySelector<HTMLElement>('#owner #channel-name a');
  return el?.textContent?.trim() ?? '';
}

/**
 * Normalize a channel URL, handle (`@name`), or `/channel/UC...` path into a stable storage key.
 */
export function normalizeChannelKey(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Handle direct @handle
  if (trimmed.startsWith('@')) {
    return trimmed.toLowerCase();
  }

  // Handle direct UC... channel ID
  if (/^UC[a-zA-Z0-9_-]{10,}$/.test(trimmed)) {
    return trimmed;
  }

  let pathname = trimmed;
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      pathname = new URL(trimmed).pathname;
    }
  } catch {
    // treat as path
  }

  const handleMatch = pathname.match(/\/(@[a-zA-Z0-9_.-]+)/);
  if (handleMatch?.[1]) {
    return handleMatch[1].toLowerCase();
  }

  const channelMatch = pathname.match(/\/channel\/([a-zA-Z0-9_-]+)/);
  if (channelMatch?.[1]) {
    return channelMatch[1];
  }

  const customMatch = pathname.match(/\/(?:c|user)\/([a-zA-Z0-9_.-]+)/);
  if (customMatch?.[1]) {
    return `c:${customMatch[1].toLowerCase()}`;
  }

  return null;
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
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined) continue;
      el.setAttribute(key, String(value));
    }
  }
  if (children) {
    for (const child of children) {
      if (child) el.appendChild(child);
    }
  }
  return el;
}

/**
 * Remove all child nodes safely without innerHTML.
 */
export function clearNode(node: Node): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Create or reuse a closed/open Shadow DOM host element attached to document.documentElement or a parent.
 */
export function createShadowOverlay(
  id: string,
  cssText: string,
  parent?: HTMLElement,
): { host: HTMLDivElement; shadow: ShadowRoot } {
  const existing = document.getElementById(id) as HTMLDivElement | null;
  if (existing?.shadowRoot) {
    return { host: existing, shadow: existing.shadowRoot };
  }
  if (existing) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = id;
  host.setAttribute('data-ytpp-ui', 'true');
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = cssText;
  shadow.appendChild(style);

  const target = parent ?? document.body ?? document.documentElement;
  target.appendChild(host);

  return { host, shadow };
}
