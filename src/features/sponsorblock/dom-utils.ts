/**
 * Safe DOM & Shadow DOM helpers for SponsorBlock UI.
 * Constructs all nodes via standard DOM APIs only (textContent, createElement, createElementNS).
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface ElementOptions {
  readonly className?: string;
  readonly id?: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly styles?: Readonly<Partial<CSSStyleDeclaration>>;
  readonly dataset?: Readonly<Record<string, string>>;
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly type?: string;
  readonly disabled?: boolean;
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  children: readonly (Node | string)[] = [],
  doc: Document = document,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);

  if (options.className) el.className = options.className;
  if (options.id) el.id = options.id;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.title) el.title = options.title;
  if (options.ariaLabel) el.setAttribute('aria-label', options.ariaLabel);

  if (options.type && (el instanceof HTMLButtonElement || el instanceof HTMLInputElement)) {
    el.type = options.type;
  }
  if (options.disabled !== undefined && 'disabled' in el) {
    (el as HTMLButtonElement | HTMLInputElement).disabled = options.disabled;
  }

  if (options.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      el.setAttribute(k, v);
    }
  }

  if (options.dataset) {
    for (const [k, v] of Object.entries(options.dataset)) {
      el.dataset[k] = v;
    }
  }

  if (options.styles) {
    for (const [k, v] of Object.entries(options.styles)) {
      if (v !== undefined) {
        (el.style as unknown as Record<string, string>)[k] = String(v);
      }
    }
  }

  for (const child of children) {
    if (typeof child === 'string') {
      el.appendChild(doc.createTextNode(child));
    } else {
      el.appendChild(child);
    }
  }

  return el;
}

export function createSvgIcon(
  viewBox: string,
  paths: readonly string[],
  size = 16,
  doc: Document = document,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const d of paths) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }

  return svg;
}

export function createStyleSheetElement(cssText: string, doc: Document = document): HTMLStyleElement {
  const style = doc.createElement('style');
  style.textContent = cssText;
  return style;
}

export function clearChildren(node: Node): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Formats seconds into M:SS or H:MM:SS (with optional milliseconds).
 */
export function formatTimestamp(seconds: number, includeMillis = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return includeMillis ? '0:00.00' : '0:00';
  }

  const totalWhole = Math.floor(seconds);
  const hours = Math.floor(totalWhole / 3600);
  const minutes = Math.floor((totalWhole % 3600) / 60);
  const secs = totalWhole % 60;

  const paddedSecs = String(secs).padStart(2, '0');
  const base =
    hours > 0
      ? `${hours}:${String(minutes).padStart(2, '0')}:${paddedSecs}`
      : `${minutes}:${paddedSecs}`;

  if (!includeMillis) {
    return base;
  }

  const hundredths = Math.floor((seconds - totalWhole) * 100);
  return `${base}.${String(hundredths).padStart(2, '0')}`;
}

/**
 * Parses a timestamp string ("90.5", "1:30", "1:30.25", "1:02:03.5") into seconds.
 * Returns null if invalid.
 */
export function parseTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Plain numeric seconds
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) {
    return null;
  }

  const secondsPart = parts[parts.length - 1];
  if (secondsPart === undefined || !/^\d{1,2}(?:\.\d+)?$/.test(secondsPart)) {
    return null;
  }

  const secs = Number(secondsPart);
  if (!Number.isFinite(secs) || secs < 0 || secs >= 60) {
    return null;
  }

  if (parts.length === 2) {
    const minsPart = parts[0];
    if (minsPart === undefined || !/^\d+$/.test(minsPart)) return null;
    const mins = Number(minsPart);
    return mins * 60 + secs;
  }

  const hoursPart = parts[0];
  const minsPart = parts[1];
  if (
    hoursPart === undefined ||
    minsPart === undefined ||
    !/^\d+$/.test(hoursPart) ||
    !/^\d{1,2}$/.test(minsPart)
  ) {
    return null;
  }
  const hours = Number(hoursPart);
  const mins = Number(minsPart);
  if (mins >= 60) return null;

  return hours * 3600 + mins * 60 + secs;
}
