import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyCachedCssEarly,
  applyElementCss,
  cacheCompiledCss,
  COMPILED_CSS_STORAGE_KEY,
  createDefaultElementControllerSettings,
  createElementInjector,
  ELEMENT_STYLE_ID,
  removeElementCss,
  type StorageAreaLike,
} from '@features/elements/index.js';

function createMockStorage(initial: Record<string, unknown> = {}): {
  storage: StorageAreaLike;
  data: Record<string, unknown>;
} {
  const data: Record<string, unknown> = { ...initial };
  const storage: StorageAreaLike = {
    async get(keys) {
      if (typeof keys === 'string') {
        return { [keys]: data[keys] };
      }
      if (Array.isArray(keys)) {
        const out: Record<string, unknown> = {};
        for (const key of keys) {
          out[key] = data[key];
        }
        return out;
      }
      return { ...data };
    },
    async set(items) {
      Object.assign(data, items);
    },
  };
  return { storage, data };
}

describe('Zero-FOUC CSS Injector', () => {
  beforeEach(() => {
    removeElementCss(document);
  });

  it('injects a single <style id="ytpp-element-controller"> directly on document.documentElement via textContent', () => {
    const css1 = 'ytd-comments#comments { display: none !important; }';
    const styleEl = applyElementCss(css1, document);

    expect(styleEl).not.toBeNull();
    expect(styleEl!.id).toBe(ELEMENT_STYLE_ID);
    expect(styleEl!.parentElement).toBe(document.documentElement);
    expect(styleEl!.textContent).toBe(css1);

    // Updating reuses the exact same <style> node (never duplicates)
    const css2 = '.ytp-ce-element { display: none !important; }';
    const updated = applyElementCss(css2, document);
    expect(updated).toBe(styleEl);
    expect(document.querySelectorAll(`#${ELEMENT_STYLE_ID}`)).toHaveLength(1);
    expect(updated!.textContent).toBe(css2);

    // Empty CSS removes <style> node completely (zero-footprint)
    const cleared = applyElementCss('', document);
    expect(cleared).toBeNull();
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();

    // Re-inject and test explicit removeElementCss
    applyElementCss(css1, document);
    expect(document.getElementById(ELEMENT_STYLE_ID)).not.toBeNull();
    removeElementCss(document);
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
  });

  it('caches compiled CSS in storage and injects immediately on early document_start boot', async () => {
    const { storage, data } = createMockStorage();
    const css = 'ytd-reel-shelf-renderer { display: none !important; }';

    await cacheCompiledCss(css, storage);
    expect(data[COMPILED_CSS_STORAGE_KEY]).toBe(css);

    const applied = await applyCachedCssEarly(storage, document);
    expect(applied).toBe(true);

    const node = document.getElementById(ELEMENT_STYLE_ID);
    expect(node).not.toBeNull();
    expect(node!.textContent).toBe(css);
  });

  it('returns false on early boot when no cached CSS is stored', async () => {
    const { storage } = createMockStorage();
    const applied = await applyCachedCssEarly(storage, document);
    expect(applied).toBe(false);
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
  });

  it('enforces zero-footprint OFF mode (injects zero <style> nodes when disabled or empty)', async () => {
    const { storage, data } = createMockStorage();
    const injector = createElementInjector({ doc: document, storage });

    const offSettings = {
      ...createDefaultElementControllerSettings(),
      enabled: false,
      enabledRuleIds: ['comments_entire_section', 'home_shorts_shelf'],
      homeGridColumns: 4,
    };

    const compiled = await injector.applySettings(offSettings);
    expect(compiled).toBe('');
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
    expect(data[COMPILED_CSS_STORAGE_KEY]).toBe('');

    // Also removes an already-injected style tag when toggled OFF live
    await injector.applySettings({ ...offSettings, enabled: true });
    expect(document.getElementById(ELEMENT_STYLE_ID)).not.toBeNull();

    await injector.applySettings(offSettings);
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
  });

  it('supports live config updates, cache sync, and temporary master disable toggle', async () => {
    const { storage, data } = createMockStorage();
    const injector = createElementInjector({ doc: document, storage });

    const settings = {
      ...createDefaultElementControllerSettings(),
      enabled: true,
      enabledRuleIds: ['comments_entire_section', 'player_endscreen_cards'],
    };

    const compiled = await injector.applySettings(settings);
    expect(compiled).toContain('ytd-comments#comments');
    expect(compiled).toContain('.ytp-ce-element');
    expect(data[COMPILED_CSS_STORAGE_KEY]).toBe(compiled);
    expect(document.getElementById(ELEMENT_STYLE_ID)?.textContent).toBe(compiled);

    // Temporarily disable removes <style> node from DOM without losing compiled rules
    injector.setTemporarilyDisabled(true);
    expect(injector.isTemporarilyDisabled()).toBe(true);
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
    expect(injector.getCompiledCss()).toBe(compiled);

    // Re-enable restores immediately
    injector.setTemporarilyDisabled(false);
    expect(injector.isTemporarilyDisabled()).toBe(false);
    expect(document.getElementById(ELEMENT_STYLE_ID)?.textContent).toBe(compiled);

    // Destroy cleans up DOM
    injector.destroy();
    expect(document.getElementById(ELEMENT_STYLE_ID)).toBeNull();
  });
});
