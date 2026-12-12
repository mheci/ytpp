import { createShadowHost, el, isEditableTarget, type ShadowHostHandle } from '@shared/dom.js';
import { createCustomElementRule, validateCustomSelector } from './css-engine.js';
import type { CustomElementRule } from './types.js';

export const ELEMENT_PICKER_HOST_ID = 'ytpp-element-picker-host';

const YT_CUSTOM_TAG_PREFIXES = ['ytd-', 'ytm-', 'ytp-', 'tp-yt-', 'yt-', 'grid-shelf-', 'reel-', 'segmented-'] as const;

/**
 * Generic Polymer/YouTube IDs repeated across hundreds of components - avoid using bare `#id`
 * unless scoped beneath a distinctive YouTube custom element.
 */
const GENERIC_YT_IDS = new Set([
  'content',
  'contents',
  'container',
  'endpoint',
  'img',
  'text',
  'button',
  'button-shape',
  'icon',
  'label',
  'meta',
  'metadata',
  'details',
  'title',
  'wrapper',
  'items',
  'header',
  'body',
  'footer',
  'overlay',
  'overlays',
  'background',
  'thumbnail',
  'menu',
  'primary',
  'secondary',
  'center',
  'start',
  'end',
  'dismissible',
  'interaction',
  'spinner',
]);

/**
 * Transient or Polymer-scoping classes that make poor selectors.
 */
const IGNORED_CLASS_PATTERNS: readonly RegExp[] = [
  /^style-scope$/,
  /^ytd-/,
  /^ytm-/,
  /^tp-yt-/,
  /^yt-simple-endpoint$/,
  /^(?:active|hover|hovered|focus|focused|selected|opened|open|closed|dragging|hidden|visible|animated|iron-selected)$/,
];

const SAFE_IDENT_RX = /^[a-zA-Z_-][a-zA-Z0-9_-]*$/;
const DYNAMIC_ID_RX = /(?:^id[-_]\d+|\d{5,}|[0-9a-f]{8}-[0-9a-f]{4}-)/i;

const SEMANTIC_ATTRIBUTES = [
  'is-shorts',
  'page-subtype',
  'target-id',
  'section-identifier',
  'overlay-style',
  'tab-title',
  'data-tooltip-target-id',
  'dialog-style',
  'aria-label',
  'role',
] as const;

function isYouTubeCustomTag(tag: string): boolean {
  return YT_CUSTOM_TAG_PREFIXES.some((prefix) => tag.startsWith(prefix));
}

function isSafeAttrValue(val: string): boolean {
  if (!val || val.length > 80) return false;
  // Disallow quotes, backslashes, control chars, or forbidden CSS sanitizer chars
  return !/["'\\{};<>@\u0000-\u001f\u007f]/.test(val);
}

function isUsableId(id: string): boolean {
  if (!id || !SAFE_IDENT_RX.test(id)) return false;
  if (DYNAMIC_ID_RX.test(id)) return false;
  return true;
}

function isDistinctiveId(id: string): boolean {
  return isUsableId(id) && !GENERIC_YT_IDS.has(id);
}

function getSemanticClasses(element: Element): string[] {
  const classes: string[] = [];
  for (const cls of Array.from(element.classList)) {
    if (!SAFE_IDENT_RX.test(cls)) continue;
    if (IGNORED_CLASS_PATTERNS.some((rx) => rx.test(cls))) continue;
    // Prefer player `.ytp-*` or badge classes first
    classes.push(cls);
  }
  classes.sort((a, b) => {
    const aPriority = a.startsWith('ytp-') ? 0 : 1;
    const bPriority = b.startsWith('ytp-') ? 0 : 1;
    return aPriority - bPriority;
  });
  return classes;
}

function getSemanticAttrClause(element: Element): string | null {
  for (const attr of SEMANTIC_ATTRIBUTES) {
    if (!element.hasAttribute(attr)) continue;
    const val = element.getAttribute(attr);
    if (val === '' || val === null) {
      if (attr === 'is-shorts') {
        return `[${attr}]`;
      }
      continue;
    }
    const trimmed = val.trim();
    if (isSafeAttrValue(trimmed)) {
      return `[${attr}="${trimmed}"]`;
    }
  }
  return null;
}

function buildElementToken(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = element.id?.trim() ?? '';
  const attrClause = getSemanticAttrClause(element);
  const semanticClasses = getSemanticClasses(element);

  if (isYouTubeCustomTag(tag)) {
    if (isDistinctiveId(id)) {
      return `${tag}#${id}`;
    }
    if (attrClause) {
      return `${tag}${attrClause}`;
    }
    if (isUsableId(id)) {
      return `${tag}#${id}`;
    }
    if (semanticClasses.length > 0) {
      return `${tag}.${semanticClasses[0]}`;
    }
    return tag;
  }

  if (isDistinctiveId(id)) {
    return `#${id}`;
  }

  if (semanticClasses.length > 0 && semanticClasses[0]!.startsWith('ytp-')) {
    return `.${semanticClasses[0]}`;
  }

  if (attrClause) {
    return `${tag}${attrClause}`;
  }

  if (isUsableId(id)) {
    return `${tag}#${id}`;
  }

  if (semanticClasses.length > 0) {
    const picked = semanticClasses.slice(0, 2).map((c) => `.${c}`).join('');
    return `${tag}${picked}`;
  }

  return tag;
}

function countMatches(doc: Document, selector: string): number {
  try {
    return doc.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

function isValidCandidate(selector: string, element: Element): boolean {
  const check = validateCustomSelector(selector);
  if (!check.valid) return false;
  try {
    return element.matches(check.sanitized);
  } catch {
    return false;
  }
}

/**
 * Generates a clean, resilient CSS selector for a target YouTube DOM element.
 *
 * Strategy:
 * 1. Prefer YouTube custom element tags (`ytd-*`, `ytm-*`, `ytp-*`), stable IDs, and semantic attributes
 *    (`[is-shorts]`, `[page-subtype]`, `[target-id]`, `[aria-label]`).
 * 2. Scope generic inner elements (`#title`, `button`, `div.foo`) under their nearest YouTube custom
 *    element ancestor instead of generating brittle deep positional `:nth-child` chains.
 * 3. Always validate via `validateCustomSelector` to guarantee injection safety and valid syntax.
 */
export function generateSmartSelector(element: Element): string {
  const doc = element.ownerDocument;
  const tag = element.tagName.toLowerCase();

  if (tag === 'html' || tag === 'body') {
    return tag;
  }

  // 1. Direct token for the element itself
  const selfToken = buildElementToken(element);
  if (isValidCandidate(selfToken, element)) {
    const id = element.id?.trim() ?? '';
    const isStrongSelf =
      isDistinctiveId(id) ||
      (isYouTubeCustomTag(tag) && (Boolean(getSemanticAttrClause(element)) || isUsableId(id))) ||
      selfToken.startsWith('.ytp-');

    if (isStrongSelf) {
      return selfToken;
    }

    // If a YouTube custom element tag has low cardinality or is a clear semantic container, return it
    // unless a distinctive page/section ancestor makes it much more precise.
    const selfCount = doc ? countMatches(doc, selfToken) : 1;
    if (isYouTubeCustomTag(tag) && selfCount > 0 && selfCount <= 1) {
      return selfToken;
    }
  }

  // 2. Walk up ancestors to find a strong YouTube custom element or distinctive ID anchor
  let parent: Element | null = element.parentElement;
  let depth = 0;
  let nearestYtAnchor: string | null = null;
  let pageAnchor: string | null = null;

  while (parent && parent.tagName.toLowerCase() !== 'body' && parent.tagName.toLowerCase() !== 'html' && depth < 8) {
    const pTag = parent.tagName.toLowerCase();
    const pId = parent.id?.trim() ?? '';

    if (
      pTag === 'ytd-browse' ||
      pTag === 'ytd-watch-flexy' ||
      pTag === 'ytd-search' ||
      pTag === 'ytd-shorts' ||
      pTag === 'ytd-masthead'
    ) {
      pageAnchor = buildElementToken(parent);
      break;
    }

    if (!nearestYtAnchor && (isYouTubeCustomTag(pTag) || isDistinctiveId(pId))) {
      nearestYtAnchor = buildElementToken(parent);
    }

    parent = parent.parentElement;
    depth += 1;
  }

  if (nearestYtAnchor) {
    const scoped = `${nearestYtAnchor} ${selfToken}`;
    if (isValidCandidate(scoped, element)) {
      if (pageAnchor && pageAnchor !== nearestYtAnchor) {
        const pageScoped = `${pageAnchor} ${scoped}`;
        const scopedCount = doc ? countMatches(doc, scoped) : 1;
        const pageScopedCount = doc ? countMatches(doc, pageScoped) : 1;
        if (
          isValidCandidate(pageScoped, element) &&
          pageScopedCount > 0 &&
          pageScopedCount < scopedCount
        ) {
          return pageScoped;
        }
      }
      return scoped;
    }
  }

  if (pageAnchor) {
    const scoped = `${pageAnchor} ${selfToken}`;
    if (isValidCandidate(scoped, element)) {
      return scoped;
    }
  }

  if (isValidCandidate(selfToken, element)) {
    return selfToken;
  }

  // 3. Fallback: safe tag + minimal parent > child path (never exceeding 3 levels)
  const chain: string[] = [];
  let cursor: Element | null = element;
  for (let i = 0; i < 3 && cursor && cursor.tagName.toLowerCase() !== 'body'; i += 1) {
    const cTag = cursor.tagName.toLowerCase();
    const classes = getSemanticClasses(cursor);
    if (classes.length > 0) {
      chain.unshift(`${cTag}.${classes[0]}`);
    } else if (cursor.parentElement) {
      const siblings = Array.from(cursor.parentElement.children).filter(
        (child) => child.tagName === cursor!.tagName,
      );
      if (siblings.length > 1) {
        const idx = siblings.indexOf(cursor) + 1;
        chain.unshift(`${cTag}:nth-of-type(${idx})`);
      } else {
        chain.unshift(cTag);
      }
    } else {
      chain.unshift(cTag);
    }
    cursor = cursor.parentElement;
  }

  const fallback = chain.join(' > ') || tag;
  return validateCustomSelector(fallback).valid ? fallback : tag;
}

const PICKER_SHADOW_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  pointer-events: none !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.ytpp-picker-highlight {
  position: fixed;
  box-sizing: border-box;
  border: 2px solid #d71921;
  background: rgba(215, 25, 33, 0.12);
  border-radius: 8px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65), 0 6px 24px rgba(215, 25, 33, 0.18);
  pointer-events: none !important;
  transition: top 55ms ease-out, left 55ms ease-out, width 55ms ease-out, height 55ms ease-out;
  display: none;
}

.ytpp-picker-badge {
  position: fixed;
  box-sizing: border-box;
  max-width: min(420px, calc(100vw - 16px));
  padding: 6px 12px;
  border-radius: 12px;
  background: #000000;
  color: #ffffff;
  border: 1px solid #262626;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
  font-size: 12px;
  line-height: 1.35;
  pointer-events: none !important;
  display: none;
  word-break: break-all;
  font-variant-numeric: tabular-nums;
}

.ytpp-picker-badge-selector {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #ffffff;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.ytpp-picker-badge-meta {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #8c8c8c;
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  margin-top: 2px;
}

.ytpp-picker-hud {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  box-sizing: border-box;
  max-width: calc(100vw - 24px);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px 7px 14px;
  border-radius: 999px;
  background: #000000;
  color: #ffffff;
  border: 1px solid #262626;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.72);
  pointer-events: auto !important;
  font-size: 12px;
  user-select: none;
  white-space: nowrap;
  overflow: hidden;
  z-index: 2147483647;
}

.ytpp-picker-hud.bottom {
  top: auto;
  bottom: 14px;
}

.ytpp-picker-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d71921;
  box-shadow: 0 0 8px rgba(215, 25, 33, 0.75);
  flex-shrink: 0;
}

.ytpp-picker-title {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #ffffff;
  flex-shrink: 0;
}

.ytpp-picker-hints {
  color: #8c8c8c;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.ytpp-picker-status {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #d71921;
  font-size: 11px;
  font-weight: 500;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  flex-shrink: 1;
}

.ytpp-picker-btn {
  appearance: none;
  border: 1px solid #262626;
  background: #1a1a1a;
  color: #ffffff;
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
}

.ytpp-picker-btn:hover:not(:disabled) {
  background: #262626;
  border-color: #3a3a3a;
}

.ytpp-picker-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.ytpp-picker-btn-done {
  background: #ffffff;
  border-color: #ffffff;
  color: #000000;
}

.ytpp-picker-btn-done:hover {
  background: #e5e5e5;
  border-color: #e5e5e5;
}
`;

export interface ElementPickerOptions {
  /** Called whenever the user clicks an element to hide it. */
  onPick: (rule: CustomElementRule) => void | Promise<void>;
  /** Called when the user clicks Undo or presses Ctrl+Z to revert the most recent pick. */
  onUndo?: (rule: CustomElementRule) => void | Promise<void>;
  /** Called when the picker is exited (Esc, Right-click, or Done button). */
  onStop?: () => void;
  /** Whether to stop immediately after picking one element (default: false - allows multi-pick + undo). */
  exitAfterPick?: boolean;
  /** Document to attach to (defaults to global `document`). */
  doc?: Document;
}

/**
 * Interactive Shadow DOM Visual Element Picker for YouTube.
 * Supports hover highlighting, Up/Down or Scroll parent/child traversal, click-to-hide,
 * session undo stack, and Esc / Right-Click cancellation with zero DOM leaks.
 */
export class ElementPicker {
  private readonly options: ElementPickerOptions;
  private readonly doc: Document;
  private active = false;
  private shadowHost: ShadowHostHandle | null = null;
  private highlightBox: HTMLDivElement | null = null;
  private badgeEl: HTMLDivElement | null = null;
  private badgeSelectorEl: HTMLDivElement | null = null;
  private badgeMetaEl: HTMLDivElement | null = null;
  private hudEl: HTMLDivElement | null = null;
  private statusEl: HTMLSpanElement | null = null;
  private undoBtn: HTMLButtonElement | null = null;

  private currentTarget: Element | null = null;
  private childHistory: Element[] = [];
  private pickedStack: CustomElementRule[] = [];

  private shortcutBound = false;

  constructor(options: ElementPickerOptions) {
    this.options = options;
    this.doc = options.doc ?? document;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentTarget(): Element | null {
    return this.currentTarget;
  }

  public getPickedRules(): readonly CustomElementRule[] {
    return this.pickedStack;
  }

  /**
   * Registers the global `Alt+Shift+E` keyboard shortcut to toggle the picker.
   */
  public bindShortcut(): () => void {
    if (!this.shortcutBound) {
      this.doc.addEventListener('keydown', this.handleShortcutKeyDown, true);
      this.shortcutBound = true;
    }
    return () => this.unbindShortcut();
  }

  public unbindShortcut(): void {
    if (this.shortcutBound) {
      this.doc.removeEventListener('keydown', this.handleShortcutKeyDown, true);
      this.shortcutBound = false;
    }
  }

  public toggle(): void {
    if (this.active) {
      this.stop();
    } else {
      this.start();
    }
  }

  public start(): void {
    if (this.active) return;
    this.active = true;
    this.currentTarget = null;
    this.childHistory = [];

    this.mountHud();
    this.attachListeners();
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    this.currentTarget = null;
    this.childHistory = [];

    this.detachListeners();
    this.unmountHud();
    this.options.onStop?.();
  }

  public destroy(): void {
    this.stop();
    this.unbindShortcut();
    this.pickedStack = [];
  }

  /**
   * Steps selection up to the parent element (used by ArrowUp / Scroll Up).
   */
  public stepToParent(): Element | null {
    if (!this.currentTarget) return null;
    const parent = this.currentTarget.parentElement;
    if (!parent || parent === this.doc.documentElement || parent === this.doc.body) {
      return this.currentTarget;
    }
    this.childHistory.push(this.currentTarget);
    this.setTarget(parent);
    return this.currentTarget;
  }

  /**
   * Steps selection back down to a child element (used by ArrowDown / Scroll Down).
   */
  public stepToChild(): Element | null {
    if (!this.currentTarget) return null;
    if (this.childHistory.length > 0) {
      const next = this.childHistory.pop()!;
      if (next.isConnected) {
        this.setTarget(next);
        return this.currentTarget;
      }
    }
    const firstChild = this.currentTarget.firstElementChild;
    if (firstChild && !this.isPickerElement(firstChild)) {
      this.setTarget(firstChild);
    }
    return this.currentTarget;
  }

  /**
   * Reverts the most recently picked element rule in this session.
   */
  public undoLastPick(): CustomElementRule | null {
    const last = this.pickedStack.pop();
    if (!last) return null;
    this.updateUndoButton();
    this.setStatus(`Restored: ${last.label}`);
    void this.options.onUndo?.(last);
    return last;
  }

  /**
   * Programmatically picks the currently highlighted element (or an explicitly provided element).
   */
  public pickElement(target: Element | null = this.currentTarget): CustomElementRule | null {
    if (!target || this.isPickerElement(target)) return null;
    const selector = generateSmartSelector(target);
    const created = createCustomElementRule(selector, selector, { cssMode: 'hide' });
    if (!created.ok) {
      this.setStatus(`Skipped: ${created.reason}`);
      return null;
    }

    this.pickedStack.push(created.rule);
    this.updateUndoButton();
    this.setStatus(`Hidden: ${created.rule.selector}`);
    this.currentTarget = null;
    this.childHistory = [];
    this.hideHighlight();

    void this.options.onPick(created.rule);

    if (this.options.exitAfterPick) {
      this.stop();
    }
    return created.rule;
  }

  private mountHud(): void {
    const mountParent = this.doc.documentElement ?? this.doc.body;
    if (!mountParent) return;

    // Create Shadow Host using safe DOM APIs (zero innerHTML)
    const existing = this.doc.getElementById(ELEMENT_PICKER_HOST_ID);
    if (existing) {
      existing.remove();
    }

    const shadowHost =
      this.doc === document
        ? createShadowHost(ELEMENT_PICKER_HOST_ID, PICKER_SHADOW_CSS, mountParent, 'open')
        : (() => {
            const host = this.doc.createElement('div');
            host.id = ELEMENT_PICKER_HOST_ID;
            host.setAttribute('data-ytpp-shadow-host', 'true');
            const shadow = host.attachShadow({ mode: 'open' });
            const style = this.doc.createElement('style');
            style.textContent = PICKER_SHADOW_CSS;
            shadow.appendChild(style);
            mountParent.appendChild(host);
            return {
              host,
              shadow,
              style,
              setCss: (css: string) => {
                style.textContent = css;
              },
              destroy: () => host.remove(),
            };
          })();

    this.shadowHost = shadowHost;
    const { host, shadow } = shadowHost;
    host.style.setProperty('pointer-events', 'none', 'important');

    this.highlightBox = el('div', { className: 'ytpp-picker-highlight' });
    this.badgeSelectorEl = el('div', { className: 'ytpp-picker-badge-selector' });
    this.badgeMetaEl = el('div', { className: 'ytpp-picker-badge-meta' });
    this.badgeEl = el(
      'div',
      { className: 'ytpp-picker-badge' },
      this.badgeSelectorEl,
      this.badgeMetaEl,
    );

    this.statusEl = el('span', { className: 'ytpp-picker-status' });
    this.undoBtn = el('button', {
      className: 'ytpp-picker-btn',
      type: 'button',
      text: 'Undo',
      disabled: this.pickedStack.length === 0,
      on: {
        click: (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.undoLastPick();
        },
      },
    });

    const exitBtn = el('button', {
      className: 'ytpp-picker-btn ytpp-picker-btn-done',
      type: 'button',
      text: 'Exit',
      on: {
        click: (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.stop();
        },
      },
    });

    this.hudEl = el(
      'div',
      { className: 'ytpp-picker-hud', role: 'dialog', ariaLabel: 'YTPP Element Picker' },
      el('span', { className: 'ytpp-picker-dot' }),
      el('span', { className: 'ytpp-picker-title', text: 'Element Picker' }),
      el('span', {
        className: 'ytpp-picker-hints',
        text: '↑/↓ or Scroll: Parent/Child • Click: Hide • Esc/Right-Click: Exit',
      }),
      this.statusEl,
      this.undoBtn,
      exitBtn,
    );

    shadow.appendChild(this.highlightBox);
    shadow.appendChild(this.badgeEl);
    shadow.appendChild(this.hudEl);
    this.updateUndoButton();
  }

  private unmountHud(): void {
    this.shadowHost?.destroy();
    this.shadowHost = null;
    this.highlightBox = null;
    this.badgeEl = null;
    this.badgeSelectorEl = null;
    this.badgeMetaEl = null;
    this.hudEl = null;
    this.statusEl = null;
    this.undoBtn = null;
  }

  private attachListeners(): void {
    this.doc.addEventListener('mousemove', this.handleMouseMove, true);
    this.doc.addEventListener('click', this.handleClick, true);
    this.doc.addEventListener('contextmenu', this.handleContextMenu, true);
    this.doc.addEventListener('keydown', this.handleActiveKeyDown, true);
    this.doc.addEventListener('wheel', this.handleWheel, { capture: true, passive: false });
    const win = this.doc.defaultView;
    win?.addEventListener('scroll', this.handleViewportChange, true);
    win?.addEventListener('resize', this.handleViewportChange, true);
  }

  private detachListeners(): void {
    this.doc.removeEventListener('mousemove', this.handleMouseMove, true);
    this.doc.removeEventListener('click', this.handleClick, true);
    this.doc.removeEventListener('contextmenu', this.handleContextMenu, true);
    this.doc.removeEventListener('keydown', this.handleActiveKeyDown, true);
    this.doc.removeEventListener('wheel', this.handleWheel, true);
    const win = this.doc.defaultView;
    win?.removeEventListener('scroll', this.handleViewportChange, true);
    win?.removeEventListener('resize', this.handleViewportChange, true);
  }

  private isPickerElement(node: EventTarget | null): boolean {
    if (!node || !(node instanceof Node)) return false;
    const host = this.shadowHost?.host;
    if (!host) return false;
    if (node === host || host.contains(node)) return true;
    const root = node.getRootNode?.();
    if (root === this.shadowHost?.shadow) return true;
    return false;
  }

  private isEventInsidePicker(event: Event): boolean {
    if (this.isPickerElement(event.target)) return true;
    if (typeof event.composedPath === 'function') {
      const path = event.composedPath();
      const host = this.shadowHost?.host;
      if (host && path.includes(host)) return true;
    }
    return false;
  }

  private setTarget(element: Element): void {
    this.currentTarget = element;
    this.renderHighlight(element);
  }

  private hideHighlight(): void {
    if (this.highlightBox) this.highlightBox.style.display = 'none';
    if (this.badgeEl) this.badgeEl.style.display = 'none';
  }

  private renderHighlight(element: Element): void {
    if (!this.highlightBox || !this.badgeEl || !this.badgeSelectorEl || !this.badgeMetaEl) return;

    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      this.hideHighlight();
      return;
    }

    const winHeight = this.doc.defaultView?.innerHeight ?? 800;
    const winWidth = this.doc.defaultView?.innerWidth ?? 1200;

    const clampedTop = Math.max(0, Math.min(winHeight, rect.top));
    const clampedLeft = Math.max(0, Math.min(winWidth, rect.left));
    const clampedWidth = Math.max(0, Math.min(winWidth - clampedLeft, rect.right - clampedLeft));
    const clampedHeight = Math.max(0, Math.min(winHeight - clampedTop, rect.bottom - clampedTop));

    this.highlightBox.style.display = 'block';
    this.highlightBox.style.top = `${clampedTop}px`;
    this.highlightBox.style.left = `${clampedLeft}px`;
    this.highlightBox.style.width = `${clampedWidth}px`;
    this.highlightBox.style.height = `${clampedHeight}px`;

    // Move HUD to bottom if hovering near top of viewport so it doesn't obstruct the target
    if (this.hudEl) {
      if (clampedTop < 76) {
        this.hudEl.classList.add('bottom');
      } else {
        this.hudEl.classList.remove('bottom');
      }
    }

    const selector = generateSmartSelector(element);
    const matchCount = countMatches(this.doc, selector);
    this.badgeSelectorEl.textContent = selector;
    this.badgeMetaEl.textContent = `${element.tagName.toLowerCase()} • ${Math.round(rect.width)}×${Math.round(rect.height)} • ${matchCount} ${matchCount === 1 ? 'match' : 'matches'}`;

    const preferBelow = clampedTop < 68;
    const badgeTop = preferBelow
      ? Math.max(8, Math.min(winHeight - 60, rect.bottom + 8))
      : Math.max(8, Math.min(winHeight - 60, clampedTop - 56));
    const maxBadgeLeft = Math.max(8, winWidth - Math.min(420, winWidth - 16) - 8);
    const badgeLeft = Math.min(Math.max(8, clampedLeft), maxBadgeLeft);

    this.badgeEl.style.display = 'block';
    this.badgeEl.style.top = `${badgeTop}px`;
    this.badgeEl.style.left = `${badgeLeft}px`;
  }

  private updateUndoButton(): void {
    if (!this.undoBtn) return;
    const count = this.pickedStack.length;
    this.undoBtn.disabled = count === 0;
    this.undoBtn.textContent = count > 0 ? `Undo (${count})` : 'Undo';
  }

  private setStatus(message: string): void {
    if (this.statusEl) {
      this.statusEl.textContent = message;
    }
  }

  private readonly handleShortcutKeyDown = (event: KeyboardEvent): void => {
    if (isEditableTarget(event.target)) return;
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'e') {
      event.preventDefault();
      event.stopPropagation();
      this.toggle();
    }
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.isEventInsidePicker(event)) return;

    const hit =
      typeof this.doc.elementFromPoint === 'function'
        ? this.doc.elementFromPoint(event.clientX, event.clientY)
        : (event.target instanceof Element ? event.target : null);

    if (!hit || this.isPickerElement(hit) || hit === this.doc.documentElement || hit === this.doc.body) {
      return;
    }

    if (hit !== this.currentTarget) {
      this.childHistory = [];
      this.setTarget(hit);
    }
  };

  private readonly handleClick = (event: MouseEvent): void => {
    if (!this.active) return;
    if (this.isEventInsidePicker(event)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const target =
      this.currentTarget ??
      (event.target instanceof Element && !this.isPickerElement(event.target)
        ? event.target
        : null);

    this.pickElement(target);
  };

  private readonly handleContextMenu = (event: MouseEvent): void => {
    if (!this.active) return;
    event.preventDefault();
    event.stopPropagation();
    this.stop();
  };

  private readonly handleActiveKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.stop();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      this.stepToParent();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      this.stepToChild();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      this.undoLastPick();
    }
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    if (!this.active) return;
    if (this.isEventInsidePicker(event)) return;

    event.preventDefault();
    event.stopPropagation();
    if (event.deltaY < 0) {
      this.stepToParent();
    } else if (event.deltaY > 0) {
      this.stepToChild();
    }
  };

  private readonly handleViewportChange = (): void => {
    if (!this.active || !this.currentTarget) return;
    if (!this.currentTarget.isConnected) {
      this.hideHighlight();
      return;
    }
    this.renderHighlight(this.currentTarget);
  };
}
