/**
 * Crisp Obsidian Precision Shadow DOM toast notifications for YTPP enhancer actions.
 * Pure DOM creation — zero innerHTML, strict pointer-events: none, fullscreen-safe.
 */

import { createEl, createShadowOverlay } from './utils';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

const TOAST_HOST_ID = 'ytpp-enhancer-toast-host';

const TOAST_CSS = `
:host {
  all: initial;
  position: fixed;
  bottom: 72px;
  right: 16px;
  z-index: 2147483646;
  pointer-events: none !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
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
  padding: 9px 13px;
  border-radius: 10px;
  background: rgba(17, 19, 25, 0.94);
  color: #f8fafc;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
  backdrop-filter: blur(12px);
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
  background: #ff2d46;
}
.ytpp-toast[data-tone="success"] .ytpp-toast-dot { background: #10b981; }
.ytpp-toast[data-tone="warning"] .ytpp-toast-dot { background: #f59e0b; }
.ytpp-toast[data-tone="error"] .ytpp-toast-dot { background: #ef4444; }
`;

function resolveToastParent(): { parent: HTMLElement; inPlayer: boolean } | null {
  if (typeof document === 'undefined') return null;
  const fsEl = document.fullscreenElement as HTMLElement | null;
  if (fsEl) {
    return { parent: fsEl, inPlayer: true };
  }
  const body = document.body ?? document.documentElement;
  return body ? { parent: body, inPlayer: false } : null;
}

export function showEnhancerToast(
  message: string,
  tone: ToastTone = 'info',
  durationMs = 2600,
): void {
  const target = resolveToastParent();
  if (!target) return;

  const existing = document.getElementById(TOAST_HOST_ID);
  if (existing && existing.parentElement !== target.parent) {
    existing.remove();
  }

  const { host, shadow } = createShadowOverlay(TOAST_HOST_ID, TOAST_CSS, target.parent);
  host.style.pointerEvents = 'none';
  if (target.inPlayer) {
    host.setAttribute('data-in-player', 'true');
  } else {
    host.removeAttribute('data-in-player');
  }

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
