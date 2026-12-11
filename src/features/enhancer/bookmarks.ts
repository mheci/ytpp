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
  width: min(340px, calc(100vw - 32px));
  border-radius: 10px;
  padding: 14px;
  background: var(--ytpp-bg, rgba(17, 19, 25, 0.96));
  color: var(--ytpp-fg, #f8fafc);
  border: 1px solid var(--ytpp-border, rgba(255, 255, 255, 0.1));
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: auto;
}
.ytpp-bm-card[data-theme="light"] {
  --ytpp-bg: rgba(255, 255, 255, 0.97);
  --ytpp-fg: #0f172a;
  --ytpp-muted: #64748b;
  --ytpp-border: rgba(15, 23, 42, 0.12);
  --ytpp-input-bg: #eef0f4;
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
  font-size: 13px;
  font-weight: 700;
}
.ytpp-bm-time-badge {
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 45, 70, 0.2);
  color: #ff6b7d;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.ytpp-bm-card[data-theme="light"] .ytpp-bm-time-badge {
  background: rgba(255, 45, 70, 0.12);
  color: #e11d48;
}
.ytpp-bm-video-title {
  font-size: 12px;
  color: var(--ytpp-muted, #94a3b8);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ytpp-bm-input {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--ytpp-border, rgba(255, 255, 255, 0.12));
  background: var(--ytpp-input-bg, rgba(255, 255, 255, 0.06));
  color: var(--ytpp-fg, #f8fafc);
  font: inherit;
  font-size: 13px;
  padding: 8px 10px;
  outline: none;
}
.ytpp-bm-input:focus {
  border-color: #ff2d46;
  box-shadow: 0 0 0 2px rgba(255, 45, 70, 0.25);
}
.ytpp-bm-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.ytpp-bm-hint {
  font-size: 11px;
  color: var(--ytpp-muted, #94a3b8);
}
.ytpp-bm-btn-group {
  display: flex;
  gap: 6px;
}
.ytpp-bm-btn {
  appearance: none;
  border: none;
  border-radius: 8px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.ytpp-bm-btn.cancel {
  background: transparent;
  color: var(--ytpp-muted, #94a3b8);
}
.ytpp-bm-btn.cancel:hover {
  background: rgba(148, 163, 184, 0.14);
}
.ytpp-bm-btn.save {
  background: #ff2d46;
  color: #ffffff;
}
.ytpp-bm-btn.save:hover {
  background: #e11d38;
}
.ytpp-bm-close {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--ytpp-muted, #94a3b8);
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  padding: 2px 4px;
  border-radius: 6px;
}
.ytpp-bm-close:hover {
  background: rgba(148, 163, 184, 0.16);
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
