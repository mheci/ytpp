/**
 * Quick Timestamp Bookmarks popover (`Alt+B` or player button).
 * Captures current video timestamp, opens a compact Shadow DOM popover,
 * and saves the note straight to YTPP's IndexedDB via background message.
 */

import { showEnhancerToast } from './toast';
import {
  clearNode,
  createEl,
  createShadowOverlay,
  extractCurrentChannelName,
  extractCurrentVideoTitle,
  extractVideoIdFromUrl,
  findPrimaryVideo,
  formatDuration,
  isEditableEvent,
  isYouTubeDarkTheme,
} from './utils';

export interface BookmarkDraft {
  videoId: string;
  videoTitle: string;
  channelName: string;
  timestamp: number;
  note: string;
  createdAt: number;
}

export interface BookmarksHooks {
  onSaveBookmark: (draft: BookmarkDraft) => Promise<boolean> | boolean;
}

/**
 * Pure helper to construct a normalized bookmark draft.
 */
export function createBookmarkDraft(params: {
  videoId: string;
  videoTitle: string;
  channelName: string;
  timestamp: number;
  note: string;
  nowMs?: number;
}): BookmarkDraft {
  return {
    videoId: params.videoId.trim(),
    videoTitle: params.videoTitle.trim() || 'Untitled Video',
    channelName: params.channelName.trim() || 'Unknown Channel',
    timestamp: Math.max(0, Math.floor(Number.isFinite(params.timestamp) ? params.timestamp : 0)),
    note: params.note.trim(),
    createdAt: params.nowMs ?? Date.now(),
  };
}

const BOOKMARK_HOST_ID = 'ytpp-bookmark-popover-host';

const BOOKMARK_CSS = `
:host {
  all: initial;
  position: fixed;
  top: 72px;
  right: 16px;
  z-index: 2147483645;
  pointer-events: none !important;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
:host([data-in-player="true"]) {
  position: absolute;
  top: 16px;
  right: 16px;
}
.ytpp-bm-card {
  width: min(344px, calc(100vw - 32px));
  border-radius: 20px;
  padding: 16px;
  background: var(--ytpp-bg, #000000);
  color: var(--ytpp-fg, #ffffff);
  border: 1px solid var(--ytpp-border, #262626);
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.64);
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: auto;
}
.ytpp-bm-card[data-theme="light"] {
  --ytpp-bg: #ffffff;
  --ytpp-fg: #000000;
  --ytpp-muted: #6e6e6e;
  --ytpp-border: #d4d4cf;
  --ytpp-input-bg: #f4f4f2;
  --ytpp-cta-bg: #000000;
  --ytpp-cta-fg: #ffffff;
}
.ytpp-bm-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ytpp-bm-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.14em;
}
.ytpp-bm-time-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: #d71921;
  color: #ffffff;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.ytpp-bm-video-title {
  font-size: 12px;
  color: var(--ytpp-muted, #8c8c8c);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytpp-bm-input {
  width: 100%;
  box-sizing: border-box;
  border-radius: 12px;
  border: 1px solid var(--ytpp-border, #262626);
  background: var(--ytpp-input-bg, #111111);
  color: var(--ytpp-fg, #ffffff);
  font: inherit;
  font-size: 13px;
  padding: 9px 12px;
  outline: none;
}
.ytpp-bm-input:focus {
  border-color: var(--ytpp-fg, #ffffff);
}
.ytpp-bm-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ytpp-bm-hint {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ytpp-muted, #8c8c8c);
}
.ytpp-bm-btn-group {
  display: flex;
  gap: 6px;
}
.ytpp-bm-btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 6px 14px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  cursor: pointer;
}
.ytpp-bm-btn.cancel {
  background: transparent;
  border-color: var(--ytpp-border, #262626);
  color: var(--ytpp-muted, #8c8c8c);
}
.ytpp-bm-btn.cancel:hover {
  color: var(--ytpp-fg, #ffffff);
  border-color: var(--ytpp-fg, #ffffff);
}
.ytpp-bm-btn.save {
  background: var(--ytpp-cta-bg, #ffffff);
  color: var(--ytpp-cta-fg, #000000);
}
.ytpp-bm-btn.save:hover {
  background: #d71921;
  color: #ffffff;
}
.ytpp-bm-close {
  appearance: none;
  border: 1px solid var(--ytpp-border, #262626);
  background: transparent;
  color: var(--ytpp-muted, #8c8c8c);
  cursor: pointer;
  font-size: 14px;
  line-height: 1;
  width: 26px;
  height: 26px;
  border-radius: 999px;
}
.ytpp-bm-close:hover {
  color: var(--ytpp-fg, #ffffff);
  border-color: var(--ytpp-fg, #ffffff);
}
`;

export class BookmarksPopoverController {
  private hooks: BookmarksHooks;
  private enabled = true;
  private host: HTMLDivElement | null = null;
  private isOpen = false;
  private listening = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.code !== 'KeyB' && event.key.toLowerCase() !== 'b') return;
    if (isEditableEvent(event)) return;

    event.preventDefault();
    event.stopPropagation();
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  };

  constructor(hooks: BookmarksHooks, enabled = true) {
    this.hooks = hooks;
    this.enabled = enabled;
  }

  public start(): void {
    this.syncListener();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.syncListener();
    if (!enabled) {
      this.close();
    }
  }

  private syncListener(): void {
    if (typeof window === 'undefined') return;
    if (this.enabled && !this.listening) {
      window.addEventListener('keydown', this.onKeyDown, true);
      this.listening = true;
    } else if (!this.enabled && this.listening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.listening = false;
    }
  }

  public open(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const videoId = extractVideoIdFromUrl(window.location.href);
    const video = findPrimaryVideo();
    if (!videoId || !video) {
      showEnhancerToast('Open a YouTube video to add a timestamp bookmark', 'warning');
      return;
    }

    const capturedTime = Math.floor(video.currentTime || 0);
    const videoTitle = extractCurrentVideoTitle();
    const channelName = extractCurrentChannelName();
    const theme = isYouTubeDarkTheme() ? 'dark' : 'light';

    const playerParent = document.getElementById('movie_player') as HTMLElement | null;
    const { host, shadow } = createShadowOverlay(
      BOOKMARK_HOST_ID,
      BOOKMARK_CSS,
      playerParent ?? undefined,
    );
    host.style.pointerEvents = 'none';
    if (playerParent) {
      host.setAttribute('data-in-player', 'true');
    } else {
      host.removeAttribute('data-in-player');
    }
    this.host = host;
    this.isOpen = true;

    let card = shadow.querySelector<HTMLDivElement>('.ytpp-bm-card');
    if (!card) {
      card = createEl('div', { className: 'ytpp-bm-card', role: 'dialog', 'aria-label': 'Add timestamp bookmark' });
      shadow.appendChild(card);
    }
    card.setAttribute('data-theme', theme);
    clearNode(card);

    const closeBtn = createEl('button', {
      className: 'ytpp-bm-close',
      type: 'button',
      'aria-label': 'Close',
      textContent: '×',
    });
    closeBtn.addEventListener('click', () => this.close());

    const header = createEl('div', { className: 'ytpp-bm-header' }, [
      createEl('div', { className: 'ytpp-bm-title-row' }, [
        createEl('span', { textContent: 'Save Bookmark' }),
        createEl('span', { className: 'ytpp-bm-time-badge', textContent: formatDuration(capturedTime) }),
      ]),
      closeBtn,
    ]);

    const videoTitleEl = createEl('div', {
      className: 'ytpp-bm-video-title',
      title: videoTitle,
      textContent: videoTitle || videoId,
    });

    const input = createEl('input', {
      className: 'ytpp-bm-input',
      type: 'text',
      placeholder: 'Add a note (e.g. Great explanation of B-trees)...',
      maxlength: 240,
    });

    const submit = async (): Promise<void> => {
      const draft = createBookmarkDraft({
        videoId,
        videoTitle,
        channelName,
        timestamp: capturedTime,
        note: input.value || `Timestamp ${formatDuration(capturedTime)}`,
      });
      this.close();
      try {
        const ok = await this.hooks.onSaveBookmark(draft);
        if (ok) {
          showEnhancerToast(`Bookmark saved at ${formatDuration(capturedTime)}`, 'success');
        } else {
          showEnhancerToast('Could not save bookmark', 'error');
        }
      } catch {
        showEnhancerToast('Failed to save bookmark', 'error');
      }
    };

    // Prevent YouTube global shortcuts from firing while typing in Shadow DOM input
    const isolateKeyEvent = (e: KeyboardEvent): void => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void submit();
      }
    };
    input.addEventListener('keydown', isolateKeyEvent);
    input.addEventListener('keyup', (e) => e.stopPropagation());
    input.addEventListener('keypress', (e) => e.stopPropagation());

    const cancelBtn = createEl('button', {
      className: 'ytpp-bm-btn cancel',
      type: 'button',
      textContent: 'Cancel',
    });
    cancelBtn.addEventListener('click', () => this.close());

    const saveBtn = createEl('button', {
      className: 'ytpp-bm-btn save',
      type: 'button',
      textContent: 'Save',
    });
    saveBtn.addEventListener('click', () => {
      void submit();
    });

    const actions = createEl('div', { className: 'ytpp-bm-actions' }, [
      createEl('span', { className: 'ytpp-bm-hint', textContent: 'Enter to save • Esc to close' }),
      createEl('div', { className: 'ytpp-bm-btn-group' }, [cancelBtn, saveBtn]),
    ]);

    card.appendChild(header);
    card.appendChild(videoTitleEl);
    card.appendChild(input);
    card.appendChild(actions);

    requestAnimationFrame(() => {
      input.focus();
    });
  }

  public close(): void {
    this.isOpen = false;
    if (this.host) {
      this.host.remove();
      this.host = null;
    } else if (typeof document !== 'undefined') {
      document.getElementById(BOOKMARK_HOST_ID)?.remove();
    }
  }

  public destroy(): void {
    this.close();
    if (typeof window !== 'undefined' && this.listening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.listening = false;
    }
  }
}
