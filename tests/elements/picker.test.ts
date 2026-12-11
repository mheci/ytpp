import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ELEMENT_PICKER_HOST_ID,
  ElementPicker,
  generateSmartSelector,
  validateCustomSelector,
} from '@features/elements/index.js';
import type { CustomElementRule } from '@shared/types.js';

function createMockRect(top = 100, left = 50, width = 300, height = 160): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {
      return this;
    },
  } as DOMRect;
}

describe('generateSmartSelector', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  it('prefers YouTube custom element tags and semantic attributes like [is-shorts]', () => {
    const shelf = document.createElement('ytd-rich-shelf-renderer');
    shelf.setAttribute('is-shorts', '');
    document.body.appendChild(shelf);

    const selector = generateSmartSelector(shelf);
    expect(selector).toBe('ytd-rich-shelf-renderer[is-shorts]');
    expect(validateCustomSelector(selector).valid).toBe(true);
    expect(shelf.matches(selector)).toBe(true);
  });

  it('prefers distinctive IDs and ignores dynamic/UUID IDs', () => {
    const ad = document.createElement('div');
    ad.id = 'masthead-ad';
    document.body.appendChild(ad);
    expect(generateSmartSelector(ad)).toBe('#masthead-ad');

    const dynamic = document.createElement('ytd-reel-shelf-renderer');
    dynamic.id = 'id-99887766';
    document.body.appendChild(dynamic);
    const dynamicSel = generateSmartSelector(dynamic);
    expect(dynamicSel).toBe('ytd-reel-shelf-renderer');
    expect(dynamicSel).not.toContain('99887766');
  });

  it('scopes generic Polymer IDs under their YouTube custom element parent', () => {
    const metadata = document.createElement('ytd-watch-metadata');
    const title = document.createElement('div');
    title.id = 'title';
    metadata.appendChild(title);
    document.body.appendChild(metadata);

    const selector = generateSmartSelector(title);
    expect(selector).toBe('ytd-watch-metadata div#title');
    expect(validateCustomSelector(selector).valid).toBe(true);
    expect(title.matches(selector)).toBe(true);
  });

  it('prefers .ytp-* player classes over generic tag chains', () => {
    const btn = document.createElement('button');
    btn.className = 'ytp-button ytp-miniplayer-button';
    document.body.appendChild(btn);

    const selector = generateSmartSelector(btn);
    expect(selector.startsWith('.ytp-')).toBe(true);
    expect(validateCustomSelector(selector).valid).toBe(true);
    expect(btn.matches(selector)).toBe(true);
  });

  it('uses aria-label when safe and skips unsafe quote characters', () => {
    const shareBtn = document.createElement('button');
    shareBtn.setAttribute('aria-label', 'Share');
    document.body.appendChild(shareBtn);
    expect(generateSmartSelector(shareBtn)).toBe('button[aria-label="Share"]');

    const unsafeBtn = document.createElement('button');
    unsafeBtn.setAttribute('aria-label', 'Bad "label" {inject}');
    document.body.appendChild(unsafeBtn);
    const safeSel = generateSmartSelector(unsafeBtn);
    expect(validateCustomSelector(safeSel).valid).toBe(true);
    expect(safeSel).not.toContain('{');
  });
});

describe('ElementPicker Interactive Shadow DOM HUD', () => {
  let picker: ElementPicker | null = null;

  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    picker?.destroy();
    picker = null;
  });

  it('mounts Shadow DOM HUD on start and cleans up completely on Escape or Right-Click', () => {
    const onPick = vi.fn();
    const onStop = vi.fn();
    picker = new ElementPicker({ onPick, onStop, doc: document });

    picker.start();
    expect(picker.isActive()).toBe(true);
    const host = document.getElementById(ELEMENT_PICKER_HOST_ID);
    expect(host).not.toBeNull();
    expect(host!.style.getPropertyValue('pointer-events')).toBe('none');
    expect(host!.shadowRoot).not.toBeNull();
    expect(host!.shadowRoot!.querySelector('.ytpp-picker-hud')).not.toBeNull();
    const shadowStyle = host!.shadowRoot!.querySelector('style')?.textContent ?? '';
    expect(shadowStyle).toContain('pointer-events: none !important;');
    expect(shadowStyle).toContain('#d71921');
    expect(shadowStyle).toContain('rgba(215, 25, 33, 0.12)');
    expect(shadowStyle).toContain('background: #000000;');
    expect(shadowStyle).toContain('border: 1px solid #262626;');
    expect(shadowStyle).toContain('background: #1a1a1a;');
    const buttons = Array.from(host!.shadowRoot!.querySelectorAll('button')).map(
      (b) => b.textContent,
    );
    expect(buttons).toEqual(['Undo', 'Exit']);

    // Escape exits cleanly and leaves zero DOM nodes behind
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(picker.isActive()).toBe(false);
    expect(document.getElementById(ELEMENT_PICKER_HOST_ID)).toBeNull();
    expect(document.querySelectorAll('[data-ytpp-shadow-host]')).toHaveLength(0);
    expect(onStop).toHaveBeenCalledTimes(1);

    // Start again and exit via right-click
    picker.start();
    expect(picker.isActive()).toBe(true);
    document.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(picker.isActive()).toBe(false);
    expect(document.getElementById(ELEMENT_PICKER_HOST_ID)).toBeNull();
    expect(onStop).toHaveBeenCalledTimes(2);
  });

  it('supports hover highlight, Up/Down & wheel parent/child stepping, click-to-hide, and Undo', () => {
    const picked: CustomElementRule[] = [];
    const undone: CustomElementRule[] = [];

    const section = document.createElement('ytd-rich-section-renderer');
    const shelf = document.createElement('ytd-rich-shelf-renderer');
    shelf.setAttribute('is-shorts', '');
    const inner = document.createElement('span');
    inner.textContent = 'Shorts';
    shelf.appendChild(inner);
    section.appendChild(shelf);
    document.body.appendChild(section);

    for (const node of [section, shelf, inner]) {
      vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(createMockRect());
    }
    const elementFromPointSpy = vi.fn().mockReturnValue(inner);
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: elementFromPointSpy,
    });

    picker = new ElementPicker({
      onPick: (rule) => {
        picked.push(rule);
      },
      onUndo: (rule) => {
        undone.push(rule);
      },
      doc: document,
    });

    picker.start();

    // Hover over inner span
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 80, clientY: 120, bubbles: true }));
    expect(picker.getCurrentTarget()).toBe(inner);

    // ArrowUp steps to parent (shelf)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(picker.getCurrentTarget()).toBe(shelf);

    // Wheel up steps to section
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    expect(picker.getCurrentTarget()).toBe(section);

    // ArrowDown steps back down to shelf (exact remembered child!)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(picker.getCurrentTarget()).toBe(shelf);

    // Click hides the highlighted shelf
    document.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(picked).toHaveLength(1);
    expect(picked[0]!.selector).toBe('ytd-rich-shelf-renderer[is-shorts]');
    expect(picked[0]!.cssMode).toBe('hide');
    expect(picker.getPickedRules()).toHaveLength(1);

    // Ctrl+Z undoes last pick
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
    );
    expect(undone).toHaveLength(1);
    expect(undone[0]!.id).toBe(picked[0]!.id);
    expect(picker.getPickedRules()).toHaveLength(0);
  });

  it('toggles via Alt+Shift+E shortcut while ignoring editable inputs', () => {
    picker = new ElementPicker({ onPick: vi.fn(), doc: document });
    picker.bindShortcut();

    // Typing inside an input must not activate picker
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'E', altKey: true, shiftKey: true, bubbles: true }),
    );
    expect(picker.isActive()).toBe(false);

    // Global Alt+Shift+E starts picker
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'E', altKey: true, shiftKey: true, bubbles: true }),
    );
    expect(picker.isActive()).toBe(true);

    // Alt+Shift+E again stops picker
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'E', altKey: true, shiftKey: true, bubbles: true }),
    );
    expect(picker.isActive()).toBe(false);
  });
});
