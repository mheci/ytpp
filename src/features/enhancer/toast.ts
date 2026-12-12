/**
 * Crisp Obsidian Precision Shadow DOM toast notifications for YTPP enhancer actions.
 * Pure DOM creation - zero innerHTML, strict pointer-events: none, fullscreen-safe.
 */

import { createOverlayHost } from '@shared/dom';
import { createEl } from './utils';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export const DEFAULT_ENHANCER_TOAST_MS = 4000;

const TOAST_HOST_ID = 'ytpp-enhancer-toast-host';

const TOAST_CSS = `
:host {
  all: initial;
  position: fixed;
  bottom: 72px;
  right: 16px;
  z-index: 2147483646;
  pointer-events: none !important;
  font-family: var(--ytpp-ov-font-sans);
}
:host([data-in-player="true"]) {
  position: absolute;
  bottom: 72px;
  right: 16px;
}
.ytpp-toast-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none !important;
}
.ytpp-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 340px;
  padding: 9px 14px;
  border-radius: var(--ytpp-ov-radius-pill);
  background: var(--ytpp-ov-bg);
  color: var(--ytpp-ov-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--ytpp-ov-border);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  pointer-events: none !important;
  opacity: 0;
  transform: translateY(6px) scale(0.98);
  transition: opacity 150ms ease, transform 150ms ease;
}
.ytpp-toast.visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}
.ytpp-toast-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--ytpp-ov-accent);
}
.ytpp-toast[data-tone="success"] .ytpp-toast-dot { background: #10b981; }
.ytpp-toast[data-tone="warning"] .ytpp-toast-dot { background: #f59e0b; }
.ytpp-toast[data-tone="error"] .ytpp-toast-dot { background: var(--ytpp-ov-accent); }
`;

export function showEnhancerToast(
  message: string,
  tone: ToastTone = 'info',
  durationMs = DEFAULT_ENHANCER_TOAST_MS,
): void {
  if (typeof document === 'undefined') return;
  const { host, shadow } = createOverlayHost({
    id: TOAST_HOST_ID,
    cssText: TOAST_CSS,
    fullscreenAware: true,
    pointerEvents: 'none',
    reuse: true,
    includeThemeTokens: true,
  });

  let stack = shadow.querySelector<HTMLDivElement>('.ytpp-toast-stack');
  if (!stack) {
    stack = createEl('div', {
      className: 'ytpp-toast-stack',
      role: 'status',
      'aria-live': 'polite',
    });
    shadow.appendChild(stack);
  }

  // Keep stack compact (at most 3 concurrent toasts)
  while (stack.children.length >= 3 && stack.firstChild) {
    stack.removeChild(stack.firstChild);
  }

  const dot = createEl('span', { className: 'ytpp-toast-dot', 'aria-hidden': 'true' });
  const text = createEl('span', { className: 'ytpp-toast-text', textContent: message });
  const toast = createEl('div', { className: 'ytpp-toast', 'data-tone': tone }, [dot, text]);
  stack.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add('visible');
  });

  window.setTimeout(() => {
    toast.classList.remove('visible');
    window.setTimeout(() => {
      toast.remove();
      if (stack && stack.children.length === 0) {
        host.remove();
      }
    }, 180);
  }, durationMs);
}

export function destroyEnhancerToasts(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(TOAST_HOST_ID)?.remove();
}
