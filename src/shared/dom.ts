/**
 * Strictly safe DOM creation helpers.
 * ZERO usage of innerHTML, outerHTML, insertAdjacentHTML, eval, or new Function.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export type DomChild = Node | string | number | boolean | null | undefined;

export interface ElementAttributes {
  className?: string;
  id?: string;
  text?: string;
  title?: string;
  role?: string;
  tabIndex?: number;
  type?: string;
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  checked?: boolean;
  href?: string;
  target?: string;
  rel?: string;
  ariaLabel?: string;
  dataset?: Record<string, string>;
  style?: Partial<CSSStyleDeclaration>;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  on?: Partial<{
    [K in keyof HTMLElementEventMap]: (event: HTMLElementEventMap[K]) => void;
  }>;
}

function appendChildSafe(parent: Node, child: DomChild): void {
  if (child === null || child === undefined || typeof child === 'boolean') return;
  if (typeof child === 'string' || typeof child === 'number') {
    parent.appendChild(document.createTextNode(String(child)));
  } else {
    parent.appendChild(child);
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options?: ElementAttributes | null,
  ...children: DomChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  if (options) {
    if (options.id !== undefined) node.id = options.id;
    if (options.className !== undefined) node.className = options.className;
    if (options.text !== undefined) node.textContent = options.text;
    if (options.title !== undefined) node.title = options.title;
    if (options.role !== undefined) node.setAttribute('role', options.role);
    if (options.tabIndex !== undefined) node.tabIndex = options.tabIndex;
    if (options.ariaLabel !== undefined) node.setAttribute('aria-label', options.ariaLabel);

    if (options.type !== undefined) node.setAttribute('type', options.type);
    if (options.placeholder !== undefined) node.setAttribute('placeholder', options.placeholder);
    if (options.href !== undefined) node.setAttribute('href', options.href);
    if (options.target !== undefined) node.setAttribute('target', options.target);
    if (options.rel !== undefined) node.setAttribute('rel', options.rel);

    if (options.value !== undefined && 'value' in node) {
      (node as HTMLInputElement).value = options.value;
    }
    if (options.disabled !== undefined && 'disabled' in node) {
      (node as HTMLButtonElement).disabled = options.disabled;
    }
    if (options.checked !== undefined && 'checked' in node) {
      (node as HTMLInputElement).checked = options.checked;
    }

    if (options.dataset) {
      for (const [k, v] of Object.entries(options.dataset)) {
        node.dataset[k] = v;
      }
    }

    if (options.style) {
      for (const [prop, val] of Object.entries(options.style)) {
        if (val !== undefined) {
          (node.style as unknown as Record<string, unknown>)[prop] = val;
        }
      }
    }

    if (options.attrs) {
      for (const [k, v] of Object.entries(options.attrs)) {
        if (v === null || v === undefined || v === false) continue;
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }

    if (options.on) {
      for (const [evt, handler] of Object.entries(options.on)) {
        if (typeof handler === 'function') {
          node.addEventListener(evt, handler as EventListener);
        }
      }
    }
  }

  for (const child of children) {
    appendChildSafe(node, child);
  }

  return node;
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | null | undefined> | null,
  ...children: Array<SVGElement | null | undefined>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      node.setAttribute(k, String(v));
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

/**
 * Attribute-bag DOM element helper (zero innerHTML). Accepts flat HTML attributes
 * alongside `className` and `textContent`.
 */
export function domEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | number | undefined>,
  children?: Array<Node | string | null | undefined>,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === false) continue;
      if (value === true) {
        node.setAttribute(key, '');
      } else if (key === 'className') {
        node.className = String(value);
      } else if (key === 'textContent') {
        node.textContent = String(value);
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  if (children) {
    for (const child of children) {
      if (child === null || child === undefined) continue;
      if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else {
        node.appendChild(child);
      }
    }
  }
  return node;
}

export function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | undefined>,
  children?: Array<SVGElement | null | undefined>,
): SVGElementTagNameMap[K] {
  return svgEl(tag, attrs, ...(children ?? []));
}

export function isYouTubeDarkTheme(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.hasAttribute('dark')) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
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

export interface CreateElOptions {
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
  options: CreateElOptions = {},
  children: readonly (Node | string)[] = [],
  doc: Document = document,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.id) node.id = options.id;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.title) node.title = options.title;
  if (options.ariaLabel) node.setAttribute('aria-label', options.ariaLabel);
  if (options.type && (node instanceof HTMLButtonElement || node instanceof HTMLInputElement)) {
    node.type = options.type;
  }
  if (options.disabled !== undefined && 'disabled' in node) {
    (node as HTMLButtonElement | HTMLInputElement).disabled = options.disabled;
  }
  if (options.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      node.setAttribute(k, v);
    }
  }
  if (options.dataset) {
    for (const [k, v] of Object.entries(options.dataset)) {
      node.dataset[k] = v;
    }
  }
  if (options.styles) {
    for (const [k, v] of Object.entries(options.styles)) {
      if (v !== undefined) {
        (node.style as unknown as Record<string, string>)[k] = String(v);
      }
    }
  }
  for (const child of children) {
    node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return node;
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
 * Single source of truth for YTPP Shadow DOM overlay theme tokens.
 * Updating tokens here updates every in-page overlay with zero per-file drift.
 */
export const YTPP_OVERLAY_THEME_CSS = `
:host {
  --ytpp-ov-bg: #000000;
  --ytpp-ov-surface: #111111;
  --ytpp-ov-surface-hover: #1a1a1a;
  --ytpp-ov-border: #262626;
  --ytpp-ov-text: #ffffff;
  --ytpp-ov-muted: #8c8c8c;
  --ytpp-ov-accent: #d71921;
  --ytpp-ov-cta-bg: #ffffff;
  --ytpp-ov-cta-fg: #000000;
  --ytpp-ov-radius-card: 20px;
  --ytpp-ov-radius-pill: 999px;
  --ytpp-ov-font-sans: Roboto, "YouTube Sans", system-ui, -apple-system, sans-serif;
  --ytpp-ov-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
`;

export interface ShadowHostHandle {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  style: HTMLStyleElement;
  setCss: (cssText: string) => void;
  destroy: () => void;
}

export interface OverlayHostOptions {
  id: string;
  cssText: string;
  parent?: Element | null;
  fullscreenAware?: boolean;
  pointerEvents?: 'none' | 'auto';
  reuse?: boolean;
  includeThemeTokens?: boolean;
  mode?: ShadowRootMode;
}

export function getOverlayMountTarget(
  fallback?: Element | null,
  fullscreenAware = true,
): { parent: Element; inFullscreen: boolean } | null {
  if (typeof document === 'undefined') return null;
  if (fullscreenAware && document.fullscreenElement) {
    return { parent: document.fullscreenElement, inFullscreen: true };
  }
  const parent = fallback ?? document.body ?? document.documentElement;
  return parent ? { parent, inFullscreen: false } : null;
}

export function createOverlayHost(options: OverlayHostOptions): ShadowHostHandle {
  const {
    id,
    cssText,
    parent,
    fullscreenAware = false,
    pointerEvents = 'none',
    reuse = false,
    includeThemeTokens = true,
    mode = 'open',
  } = options;

  const resolved = getOverlayMountTarget(parent, fullscreenAware);
  const mountParent = resolved?.parent ?? document.documentElement;
  const fullCss = includeThemeTokens ? `${YTPP_OVERLAY_THEME_CSS}\n${cssText}` : cssText;

  const existing = document.getElementById(id) as HTMLDivElement | null;
  if (reuse && existing?.shadowRoot && existing.parentElement === mountParent) {
    const existingStyle =
      existing.shadowRoot.querySelector('style') ?? createStyleSheetElement(fullCss);
    if (!existingStyle.parentNode) {
      existing.shadowRoot.prepend(existingStyle);
    }
    return {
      host: existing,
      shadow: existing.shadowRoot,
      style: existingStyle,
      setCss: (nextCss: string) => {
        existingStyle.textContent = includeThemeTokens
          ? `${YTPP_OVERLAY_THEME_CSS}\n${nextCss}`
          : nextCss;
      },
      destroy: () => {
        existing.remove();
      },
    };
  }
  if (existing) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = id;
  host.setAttribute('data-ytpp-shadow-host', 'true');
  host.setAttribute('data-ytpp-ui', 'true');
  if (pointerEvents === 'none') {
    host.style.pointerEvents = 'none';
  }
  if (resolved?.inFullscreen) {
    host.setAttribute('data-in-player', 'true');
  }
  const shadow = host.attachShadow({ mode });

  const style = createStyleSheetElement(fullCss);
  shadow.appendChild(style);
  mountParent.appendChild(host);

  return {
    host,
    shadow,
    style,
    setCss: (nextCss: string) => {
      style.textContent = includeThemeTokens
        ? `${YTPP_OVERLAY_THEME_CSS}\n${nextCss}`
        : nextCss;
    },
    destroy: () => {
      host.remove();
    },
  };
}

export function createShadowHost(
  id: string,
  cssText: string,
  parent: Element = document.documentElement,
  mode: ShadowRootMode = 'open',
): ShadowHostHandle {
  return createOverlayHost({
    id,
    cssText,
    parent,
    mode,
    pointerEvents: 'auto',
    includeThemeTokens: false,
  });
}

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'radio',
  'range',
  'submit',
  'reset',
  'file',
  'image',
]);

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const node = target as Partial<HTMLElement> & { nodeType?: number; tagName?: string };
  if (node.nodeType !== 1) return false;
  const tag = (node.tagName ?? '').toLowerCase();
  if (tag === 'input') {
    const inputType = ((node as HTMLInputElement).type ?? '').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (tag === 'textarea' || tag === 'select') return true;
  if (node.isContentEditable) return true;
  if (typeof node.getAttribute === 'function') {
    const ce = node.getAttribute('contenteditable');
    if (ce !== null && ce.toLowerCase() !== 'false') return true;
    const role = node.getAttribute('role');
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
  }
  if (
    typeof node.closest === 'function' &&
    node.closest('[contenteditable]:not([contenteditable="false"]), input, textarea, [role="textbox"]')
  ) {
    return true;
  }
  return false;
}

export function isEditableEvent(event: KeyboardEvent): boolean {
  if (isEditableTarget(event.target)) return true;
  if (typeof event.composedPath === 'function') {
    for (const item of event.composedPath()) {
      if (isEditableTarget(item)) return true;
    }
  }
  if (typeof document !== 'undefined') {
    let active: Element | null = document.activeElement;
    while (active) {
      if (isEditableTarget(active)) return true;
      active = active.shadowRoot?.activeElement ?? null;
    }
  }
  return false;
}

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}
