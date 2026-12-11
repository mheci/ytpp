import { YTPP_COMPILED_CSS_KEY } from '@shared/storage.js';
import { compileElementCss } from './css-engine.js';
import type { ElementControllerSettings, StorageAreaLike } from './types.js';

export const ELEMENT_STYLE_ID = 'ytpp-element-controller';
export const COMPILED_CSS_STORAGE_KEY = YTPP_COMPILED_CSS_KEY;

interface BrowserStorageGlobal {
  browser?: { storage?: { local?: StorageAreaLike } };
  chrome?: { storage?: { local?: StorageAreaLike } };
}

function getDefaultStorageArea(): StorageAreaLike | null {
  const g = globalThis as unknown as BrowserStorageGlobal;
  if (g.browser?.storage?.local) {
    return g.browser.storage.local;
  }
  if (g.chrome?.storage?.local) {
    return g.chrome.storage.local;
  }
  return null;
}

/**
 * Safely finds or creates `<style id="ytpp-element-controller">` directly on `document.documentElement`
 * (works at `document_start` before `<head>` or `<body>` exists) and updates `.textContent` ONLY.
 */
export function applyElementCss(
  css: string,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): HTMLStyleElement | null {
  if (!doc) {
    return null;
  }

  const trimmed = css.trim();
  let styleEl = doc.getElementById(ELEMENT_STYLE_ID) as HTMLStyleElement | null;

  if (!trimmed) {
    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
    return null;
  }

  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.id = ELEMENT_STYLE_ID;
    styleEl.setAttribute('data-ytpp', 'element-controller');
    const mountTarget = doc.documentElement ?? doc.head;
    if (!mountTarget) {
      return null;
    }
    mountTarget.appendChild(styleEl);
  }

  if (styleEl.textContent !== trimmed) {
    styleEl.textContent = trimmed;
  }

  return styleEl;
}

/**
 * Removes the injected `<style id="ytpp-element-controller">` element from the document.
 */
export function removeElementCss(
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (!doc) {
    return;
  }
  const existing = doc.getElementById(ELEMENT_STYLE_ID);
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }
}

/**
 * Persists the compiled CSS string into `browser.storage.local` under `YTPP_COMPILED_CSS_KEY`
 * so `early.ts` can inject it immediately at `document_start` before first paint (zero-FOUC).
 */
export async function cacheCompiledCss(
  css: string,
  storage: StorageAreaLike | null = getDefaultStorageArea(),
): Promise<void> {
  if (!storage) {
    return;
  }
  await storage.set({ [COMPILED_CSS_STORAGE_KEY]: css });
}

/**
 * Reads cached compiled CSS from `browser.storage.local` and applies it immediately.
 * Designed to be called at `document_start` in `src/content/early.ts` for zero-FOUC.
 */
export async function applyCachedCssEarly(
  storage: StorageAreaLike | null = getDefaultStorageArea(),
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): Promise<boolean> {
  if (!storage || !doc) {
    return false;
  }

  try {
    const result = await storage.get(COMPILED_CSS_STORAGE_KEY);
    const cached = result[COMPILED_CSS_STORAGE_KEY];
    if (typeof cached === 'string' && cached.length > 0) {
      applyElementCss(cached, doc);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface ElementInjectorController {
  /** Recompiles CSS from settings, applies immediately to DOM, and updates storage cache. */
  applySettings(settings: ElementControllerSettings, persistCache?: boolean): Promise<string>;
  /** Temporarily disables or re-enables the stylesheet in-memory without mutating saved rules. */
  setTemporarilyDisabled(disabled: boolean): void;
  /** Returns whether the temporary master bypass is currently active. */
  isTemporarilyDisabled(): boolean;
  /** Returns the last compiled CSS string (even if temporarily disabled). */
  getCompiledCss(): string;
  /** Cleans up the injected style node. */
  destroy(): void;
}

/**
 * Creates a live Element Controller injector that handles instant settings updates,
 * zero-FOUC cache writes, and a master temporary-disable toggle.
 */
export function createElementInjector(options?: {
  doc?: Document;
  storage?: StorageAreaLike | null;
}): ElementInjectorController {
  const doc = options?.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const storage = options?.storage !== undefined ? options.storage : getDefaultStorageArea();

  let currentCss = '';
  let tempDisabled = false;

  return {
    async applySettings(
      settings: ElementControllerSettings,
      persistCache = true,
    ): Promise<string> {
      currentCss = compileElementCss(settings);
      applyElementCss(tempDisabled ? '' : currentCss, doc);
      if (persistCache && storage) {
        await cacheCompiledCss(currentCss, storage);
      }
      return currentCss;
    },

    setTemporarilyDisabled(disabled: boolean): void {
      tempDisabled = disabled;
      applyElementCss(tempDisabled ? '' : currentCss, doc);
    },

    isTemporarilyDisabled(): boolean {
      return tempDisabled;
    },

    getCompiledCss(): string {
      return currentCss;
    },

    destroy(): void {
      currentCss = '';
      tempDisabled = false;
      removeElementCss(doc);
    },
  };
}
