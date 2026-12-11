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

export function clearChildren(node: Node): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export interface ShadowHostHandle {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  style: HTMLStyleElement;
  destroy: () => void;
}

export function createShadowHost(
  id: string,
  cssText: string,
  parent: Element = document.documentElement,
  mode: ShadowRootMode = 'open',
): ShadowHostHandle {
  const existing = document.getElementById(id);
  if (existing) {
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = id;
  host.setAttribute('data-ytpp-shadow-host', 'true');
  const shadow = host.attachShadow({ mode });

  const style = document.createElement('style');
  style.textContent = cssText;
  shadow.appendChild(style);

  parent.appendChild(host);

  return {
    host,
    shadow,
    style,
    destroy: () => {
      host.remove();
    },
  };
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  if (target.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]')) {
    return true;
  }
  return false;
}

export function sanitizeText(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}
