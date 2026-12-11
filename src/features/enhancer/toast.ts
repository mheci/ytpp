/**
 * Crisp Shadow DOM toast notifications for YTPP enhancer actions.
 * Uses pure DOM creation — zero innerHTML.
 */

import { createEl, createShadowOverlay } from './utils';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

const TOAST_HOST_ID = 'ytpp-enhancer-toast-host';

const TOAST_CSS = `
:host {
  all: initial;
  position: fixed;
  bottom: 24px;
  right: 24px;
  z-index: 2147483646;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
.ytpp-toast-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.ytpp-toast {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 360px;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(20, 20, 24, 0.94);
  color: #f8fafc;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36), 0 0 0 1px rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(10px);
  opacity: 0;
  transform: translateY(8px) scale(0.98);
  transition: opacity 160ms ease, transform 160ms ease;
}
.ytpp-toast.visible {
  opacity: 1;
  transform: translateY(0) scale(1);
}
.ytpp-toast-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #60a5fa;
}
.ytpp-toast[data-tone="success"] .ytpp-toast-dot { background: #34d399; }
.ytpp-toast[data-tone="warning"] .ytpp-toast-dot { background: #fbbf24; }
.ytpp-toast[data-tone="error"] .ytpp-toast-dot { background: #f87171; }
`;

export function showEnhancerToast(
  message: string,
  tone: ToastTone = 'info',
  durationMs = 2600,
): void {
  if (typeof document === 'undefined') return;

  const { shadow } = createShadowOverlay(TOAST_HOST_ID, TOAST_CSS);
  let stack = shadow.querySelector<HTMLDivElement>('.ytpp-toast-stack');
  if (!stack) {
    stack = createEl('div', { className: 'ytpp-toast-stack', role: 'status', 'aria-live': 'polite' });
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

  // Trigger CSS entrance transition
  requestAnimationFrame(() => {
    toast.classList.add('visible');
  });

  window.setTimeout(() => {
    toast.classList.remove('visible');
    window.setTimeout(() => {
      toast.remove();
    }, 200);
  }, durationMs);
}

export function destroyEnhancerToasts(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(TOAST_HOST_ID)?.remove();
}
