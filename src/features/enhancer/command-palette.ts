/**
 * Spotlight Command Palette (`Alt+K` or player button).
 * Crisp Shadow DOM searchable command bar right on YouTube with full keyboard navigation,
 * fuzzy search, dynamic status badges, and zero innerHTML.
 */

import {
  clearNode,
  createEl,
  createShadowOverlay,
  isEditableEvent,
  isYouTubeDarkTheme,
} from './utils';

export type PaletteCategory =
  | 'Presets'
  | 'Speed'
  | 'Player'
  | 'Audio'
  | 'Tools'
  | 'Navigation';

export interface PaletteCommand {
  id: string;
  title: string;
  subtitle?: string;
  category: PaletteCategory;
  keywords?: string[];
  shortcut?: string;
  badge?: string;
  run: () => void | Promise<void>;
}

/**
 * Pure fuzzy scoring algorithm.
 * Returns -1 when `query` is not a subsequence of `target`, or a positive score
 * favoring exact prefix matches, word-boundary matches, and tight consecutive runs.
 */
export function fuzzyScore(query: string, target: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const t = target.toLowerCase();
  if (!t) return -1;

  if (t === q) return 1000;
  if (t.startsWith(q)) return 600 + (100 - Math.min(99, t.length - q.length));

  const substringIdx = t.indexOf(q);
  if (substringIdx !== -1) {
    const prevChar = substringIdx > 0 ? t.charAt(substringIdx - 1) : ' ';
    const atBoundary = prevChar === ' ' || prevChar === '-' || prevChar === '/' || prevChar === ':';
    return (atBoundary ? 420 : 300) - substringIdx;
  }

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let lastMatchIdx = -2;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t.charAt(ti) === q.charAt(qi)) {
      if (ti === lastMatchIdx + 1) {
        consecutive++;
        score += 14 + consecutive * 6;
      } else {
        consecutive = 0;
        score += 10;
      }

      // Bonus for matching at start of string or word boundary
      if (ti === 0) {
        score += 20;
      } else {
        const prev = t.charAt(ti - 1);
        if (prev === ' ' || prev === '-' || prev === '/' || prev === ':') {
          score += 16;
        }
      }

      lastMatchIdx = ti;
      qi++;
    }
  }

  if (qi < q.length) return -1;
  // Slight preference for shorter target strings
  return Math.max(1, score - Math.floor(t.length * 0.25));
}

/**
 * Filter and rank palette commands by fuzzy match against title, category, subtitle, and keywords.
 */
export function filterPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
): PaletteCommand[] {
  const trimmed = query.trim();
  if (!trimmed) return [...commands];

  const scored: Array<{ cmd: PaletteCommand; score: number; index: number }> = [];

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i];
    if (!cmd) continue;

    let best = fuzzyScore(trimmed, cmd.title);
    const catScore = fuzzyScore(trimmed, cmd.category);
    if (catScore > 0) best = Math.max(best, Math.floor(catScore * 0.75));

    if (cmd.subtitle) {
      const subScore = fuzzyScore(trimmed, cmd.subtitle);
      if (subScore > 0) best = Math.max(best, Math.floor(subScore * 0.7));
    }

    if (cmd.keywords) {
      for (const kw of cmd.keywords) {
        const kwScore = fuzzyScore(trimmed, kw);
        if (kwScore > 0) {
          best = Math.max(best, Math.floor(kwScore * 0.85));
        }
      }
    }

    // Combined multi-token query support (e.g. "speed 2x" or "preset zen")
    const combined = `${cmd.category} ${cmd.title} ${cmd.subtitle ?? ''} ${(cmd.keywords ?? []).join(' ')}`;
    const combinedScore = fuzzyScore(trimmed, combined);
    if (combinedScore > 0) {
      best = Math.max(best, Math.floor(combinedScore * 0.65));
    }

    if (best > 0) {
      scored.push({ cmd, score: best, index: i });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((item) => item.cmd);
}

/**
 * Compute next selected index with clean circular wrapping.
 */
export function nextPaletteIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  if (current < 0 || current >= length) return delta >= 0 ? 0 : length - 1;
  return (current + delta + length) % length;
}

const PALETTE_HOST_ID = 'ytpp-command-palette-host';

const PALETTE_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
.ytpp-cp-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.72);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: min(14vh, 110px);
}
.ytpp-cp-modal {
  width: min(560px, calc(100vw - 32px));
  max-height: min(520px, 74vh);
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  overflow: hidden;
  background: #000000;
  color: #ffffff;
  border: 1px solid #262626;
  box-shadow: 0 28px 72px rgba(0, 0, 0, 0.78);
  font-variant-numeric: tabular-nums;
}
.ytpp-cp-modal[data-theme="light"] {
  background: #ffffff;
  color: #000000;
  border-color: #d4d4cf;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.2);
}
.ytpp-cp-search-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid #262626;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-search-bar {
  border-bottom-color: #d4d4cf;
}
.ytpp-cp-brand {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  padding: 4px 10px;
  border-radius: 999px;
  background: #d71921;
  color: #ffffff;
  flex-shrink: 0;
}
.ytpp-cp-input {
  flex: 1;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 14.5px;
  outline: none;
}
.ytpp-cp-input::placeholder {
  color: #8c8c8c;
}
.ytpp-cp-list {
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  scrollbar-width: thin;
}
.ytpp-cp-item {
  appearance: none;
  border: 1px solid transparent;
  width: 100%;
  text-align: left;
  background: transparent;
  color: inherit;
  border-radius: 14px;
  padding: 10px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  transition: background 90ms ease, border-color 90ms ease;
}
.ytpp-cp-item[aria-selected="true"] {
  background: #1a1a1a;
  border-color: #3d3d3d;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-item[aria-selected="true"] {
  background: #e9e9e6;
  border-color: #b8b8b2;
}
.ytpp-cp-item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.ytpp-cp-item-title {
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytpp-cp-item-sub {
  font-size: 11.5px;
  color: #8c8c8c;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytpp-cp-item-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ytpp-cp-cat {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  padding: 3px 8px;
  border-radius: 999px;
  background: #111111;
  border: 1px solid #262626;
  color: #8c8c8c;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-cat {
  background: #f4f4f2;
  border-color: #d4d4cf;
  color: #6e6e6e;
}
.ytpp-cp-badge {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  padding: 3px 8px;
  border-radius: 999px;
  background: #ffffff;
  color: #000000;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-badge {
  background: #000000;
  color: #ffffff;
}
.ytpp-cp-kbd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 999px;
  background: #111111;
  color: #ffffff;
  border: 1px solid #262626;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-kbd {
  background: #f4f4f2;
  color: #000000;
  border-color: #d4d4cf;
}
.ytpp-cp-empty {
  padding: 28px 16px;
  text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.1em;
  color: #8c8c8c;
}
.ytpp-cp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 16px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: #8c8c8c;
  border-top: 1px solid #262626;
}
.ytpp-cp-modal[data-theme="light"] .ytpp-cp-footer {
  border-top-color: #d4d4cf;
}
`;

export class CommandPaletteController {
  private getCommands: () => PaletteCommand[];
  private enabled = true;
  private isOpen = false;
  private listening = false;
  private host: HTMLDivElement | null = null;
  private listEl: HTMLDivElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private filtered: PaletteCommand[] = [];
  private selectedIndex = 0;

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;

    // Alt+K toggles Spotlight Command Palette
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.code === 'KeyK' || event.key.toLowerCase() === 'k')
    ) {
      if (!this.isOpen && isEditableEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      this.toggle();
      return;
    }

    if (this.isOpen && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  };

  constructor(getCommands: () => PaletteCommand[], enabled = true) {
    this.getCommands = getCommands;
    this.enabled = enabled;
  }

  public start(): void {
    this.syncListener();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncListener();
    if (!enabled) this.close();
  }

  private syncListener(): void {
    if (typeof window === 'undefined') return;
    if (this.enabled && !this.listening) {
      window.addEventListener('keydown', this.onGlobalKeyDown, true);
      this.listening = true;
    } else if (!this.enabled && this.listening) {
      window.removeEventListener('keydown', this.onGlobalKeyDown, true);
      this.listening = false;
    }
  }

  public toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  public open(): void {
    if (typeof document === 'undefined') return;
    const { host, shadow } = createShadowOverlay(PALETTE_HOST_ID, PALETTE_CSS);
    this.host = host;
    this.isOpen = true;
    this.selectedIndex = 0;

    // Remove previous backdrop if any
    shadow.querySelector('.ytpp-cp-backdrop')?.remove();

    const theme = isYouTubeDarkTheme() ? 'dark' : 'light';
    const backdrop = createEl('div', { className: 'ytpp-cp-backdrop' });
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) this.close();
    });

    const modal = createEl('div', {
      className: 'ytpp-cp-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'YTPP Spotlight Command Palette',
      'data-theme': theme,
    });

    const input = createEl('input', {
      className: 'ytpp-cp-input',
      type: 'text',
      placeholder: 'Search YTPP commands (speed, loop, screenshot, presets, audio)...',
      'aria-label': 'Search commands',
    });
    this.inputEl = input;

    input.addEventListener('input', () => {
      this.refreshList(input.value);
    });

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.selectedIndex = nextPaletteIndex(this.selectedIndex, 1, this.filtered.length);
        this.renderItems();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.selectedIndex = nextPaletteIndex(this.selectedIndex, -1, this.filtered.length);
        this.renderItems();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.executeSelected();
      }
    });
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('keypress', (e) => e.stopPropagation());

    const searchBar = createEl('div', { className: 'ytpp-cp-search-bar' }, [
      createEl('span', { className: 'ytpp-cp-brand', textContent: 'YTPP' }),
      input,
    ]);

    const list = createEl('div', { className: 'ytpp-cp-list', role: 'listbox' });
    this.listEl = list;

    const footer = createEl('div', { className: 'ytpp-cp-footer' }, [
      createEl('span', { textContent: '↑↓ Navigate • Enter Run • Esc Close' }),
      createEl('span', { textContent: 'Alt+K' }),
    ]);

    modal.appendChild(searchBar);
    modal.appendChild(list);
    modal.appendChild(footer);
    backdrop.appendChild(modal);
    shadow.appendChild(backdrop);

    this.refreshList('');

    requestAnimationFrame(() => {
      input.focus();
    });
  }

  public close(): void {
    this.isOpen = false;
    this.listEl = null;
    this.inputEl = null;
    if (this.host) {
      this.host.remove();
      this.host = null;
    } else if (typeof document !== 'undefined') {
      document.getElementById(PALETTE_HOST_ID)?.remove();
    }
  }

  public isPaletteOpen(): boolean {
    return this.isOpen;
  }

  private refreshList(query: string): void {
    const allCommands = this.getCommands();
    this.filtered = filterPaletteCommands(allCommands, query);
    this.selectedIndex = this.filtered.length > 0 ? 0 : -1;
    this.renderItems();
  }

  private renderItems(): void {
    if (!this.listEl) return;
    clearNode(this.listEl);

    if (this.filtered.length === 0) {
      this.listEl.appendChild(
        createEl('div', {
          className: 'ytpp-cp-empty',
          textContent: 'No matching commands found.',
        }),
      );
      return;
    }

    let activeEl: HTMLButtonElement | null = null;

    this.filtered.forEach((cmd, idx) => {
      const selected = idx === this.selectedIndex;
      const metaNodes: HTMLElement[] = [
        createEl('span', { className: 'ytpp-cp-cat', textContent: cmd.category }),
      ];
      if (cmd.badge) {
        metaNodes.push(createEl('span', { className: 'ytpp-cp-badge', textContent: cmd.badge }));
      }
      if (cmd.shortcut) {
        metaNodes.push(createEl('kbd', { className: 'ytpp-cp-kbd', textContent: cmd.shortcut }));
      }

      const mainNodes: HTMLElement[] = [
        createEl('span', { className: 'ytpp-cp-item-title', textContent: cmd.title }),
      ];
      if (cmd.subtitle) {
        mainNodes.push(
          createEl('span', { className: 'ytpp-cp-item-sub', textContent: cmd.subtitle }),
        );
      }

      const item = createEl(
        'button',
        {
          className: 'ytpp-cp-item',
          type: 'button',
          role: 'option',
          'aria-selected': selected ? 'true' : 'false',
          'data-command-id': cmd.id,
        },
        [
          createEl('div', { className: 'ytpp-cp-item-main' }, mainNodes),
          createEl('div', { className: 'ytpp-cp-item-meta' }, metaNodes),
        ],
      );

      item.addEventListener('mouseenter', () => {
        if (this.selectedIndex !== idx) {
          this.selectedIndex = idx;
          this.updateAriaSelection();
        }
      });

      item.addEventListener('click', () => {
        this.selectedIndex = idx;
        this.executeSelected();
      });

      if (selected) activeEl = item;
      this.listEl?.appendChild(item);
    });

    if (activeEl && typeof (activeEl as HTMLElement).scrollIntoView === 'function') {
      (activeEl as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }

  private updateAriaSelection(): void {
    if (!this.listEl) return;
    const buttons = this.listEl.querySelectorAll<HTMLButtonElement>('.ytpp-cp-item');
    buttons.forEach((btn, idx) => {
      btn.setAttribute('aria-selected', idx === this.selectedIndex ? 'true' : 'false');
    });
  }

  private executeSelected(): void {
    const cmd = this.filtered[this.selectedIndex];
    if (!cmd) return;
    this.close();
    try {
      void cmd.run();
    } catch {
      // Errors handled by command runner
    }
  }

  public destroy(): void {
    this.close();
    if (typeof window !== 'undefined' && this.listening) {
      window.removeEventListener('keydown', this.onGlobalKeyDown, true);
      this.listening = false;
    }
  }
}
