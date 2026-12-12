import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  clearChildren,
  createOverlayHost,
  createShadowHost,
  el,
  isEditableTarget,
  sanitizeText,
  svgEl,
  YTPP_OVERLAY_THEME_CSS,
} from '../../src/shared/dom.js';

describe('shared/dom', () => {
  afterEach(() => {
    clearChildren(document.body);
  });

  it('creates elements safely without parsing HTML strings', () => {
    const onClick = vi.fn();
    const node = el(
      'button',
      {
        id: 'ytpp-btn',
        className: 'primary',
        type: 'button',
        title: 'Click me',
        ariaLabel: 'Action button',
        dataset: { action: 'resume' },
        style: { opacity: '0.9' },
        attrs: { 'data-extra': 'yes', 'data-skip': false, 'data-empty': null },
        on: { click: onClick },
      },
      '<img src=x onerror=alert(1)>',
      null,
      false,
      42,
    );

    expect(node.tagName).toBe('BUTTON');
    expect(node.id).toBe('ytpp-btn');
    expect(node.className).toBe('primary');
    expect(node.getAttribute('aria-label')).toBe('Action button');
    expect(node.dataset.action).toBe('resume');
    expect(node.getAttribute('data-extra')).toBe('yes');
    expect(node.hasAttribute('data-skip')).toBe(false);
    expect(node.querySelector('img')).toBeNull();
    expect(node.textContent).toBe('<img src=x onerror=alert(1)>42');

    node.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('creates SVG elements in the SVG namespace', () => {
    const path = svgEl('path', { d: 'M0 0 L10 10', fill: 'currentColor' });
    const icon = svgEl('svg', { viewBox: '0 0 24 24', width: 20, height: 20 }, path, null);

    expect(icon.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(path.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(icon.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(icon.children.length).toBe(1);
  });

  it('clears children cleanly', () => {
    const box = el('div', null, el('span', { text: 'a' }), el('span', { text: 'b' }));
    expect(box.childNodes.length).toBe(2);
    clearChildren(box);
    expect(box.childNodes.length).toBe(0);
  });

  it('creates, replaces, and destroys Shadow DOM hosts cleanly', () => {
    const first = createShadowHost('ytpp-test-host', '.card { color: red; }', document.body);
    expect(document.getElementById('ytpp-test-host')).toBe(first.host);
    expect(first.shadow.querySelector('style')?.textContent).toBe('.card { color: red; }');

    // Creating again with same ID replaces the old host without duplicates
    const second = createShadowHost('ytpp-test-host', '.card { color: blue; }', document.body);
    expect(document.querySelectorAll('#ytpp-test-host').length).toBe(1);
    expect(second.shadow.querySelector('style')?.textContent).toBe('.card { color: blue; }');

    second.destroy();
    expect(document.getElementById('ytpp-test-host')).toBeNull();
  });

  it('detects editable targets accurately for keyboard shortcut safety', () => {
    const input = el('input', { type: 'text' });
    const textarea = el('textarea');
    const select = el('select');
    const editable = el('div', { attrs: { contenteditable: 'true' } });
    const nested = el('span', { text: 'typing' });
    editable.appendChild(nested);
    const textbox = el('div', { role: 'textbox' });
    const button = el('button', { text: 'ok' });

    document.body.append(input, textarea, select, editable, textbox, button);

    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(editable)).toBe(true);
    expect(isEditableTarget(nested)).toBe(true);
    expect(isEditableTarget(textbox)).toBe(true);
    expect(isEditableTarget(button)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('creates unified overlay hosts with shared theme tokens and pointer-events: none', () => {
    const handle = createOverlayHost({
      id: 'ytpp-unified-ov',
      cssText: '.pill { color: var(--ytpp-ov-text); }',
      parent: document.body,
      reuse: true,
    });
    expect(handle.host.style.pointerEvents).toBe('none');
    expect(handle.style.textContent).toContain('--ytpp-ov-accent: #d71921');
    expect(handle.style.textContent).toContain('.pill { color: var(--ytpp-ov-text); }');
    expect(YTPP_OVERLAY_THEME_CSS).toContain('--ytpp-ov-bg');

    const reused = createOverlayHost({
      id: 'ytpp-unified-ov',
      cssText: '.pill { color: var(--ytpp-ov-text); }',
      parent: document.body,
      reuse: true,
    });
    expect(reused.host).toBe(handle.host);

    handle.setCss('.updated { opacity: 1; }');
    expect(handle.style.textContent).toContain('.updated { opacity: 1; }');
    handle.destroy();
    expect(document.getElementById('ytpp-unified-ov')).toBeNull();
  });

  it('sanitizes whitespace and enforces max length', () => {
    expect(sanitizeText('  Hello\n\t   world  ')).toBe('Hello world');
    expect(sanitizeText('abcdefghij', 5)).toBe('abcde');
    expect(sanitizeText(12345)).toBe('');
    expect(sanitizeText(null)).toBe('');
  });
});
