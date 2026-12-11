import type { JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { sendMessage } from '@shared/messages';
import type {
  HistorySortBy,
  HistoryStatusFilter,
  VideoBookmark,
  VideoHistoryRecord,
  WatchSessionRecord,
  YTPPSettings,
} from '@shared/types';
import {
  formatDurationHuman,
  formatRelativeTime,
  formatTimestamp,
  getVideoThumbnailUrl,
} from '@shared/youtube';
import { ConfirmButton, ToggleSwitch } from '../components/Controls';
import {
  IconBookmark,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconExternalLink,
  IconPlay,
  IconSearch,
  IconTrash,
  IconUpload,
  IconX,
} from '../components/Icons';
import { buildWatchUrl, downloadTextFile, openWatchAt, type SettingsPatch } from '../lib/api';

interface HistoryViewProps {
  settings: YTPPSettings;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const STATUS_FILTERS: ReadonlyArray<{ id: HistoryStatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unfinished', label: 'Unfinished' },
  { id: 'completed', label: 'Completed' },
  { id: 'bookmarked', label: 'Bookmarked' },
];

export function HistoryView({
  settings,
  onUpdateSettings,
  onNotify,
}: HistoryViewProps): JSX.Element {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<HistoryStatusFilter>('all');
  const [sortBy, setSortBy] = useState<HistorySortBy>('lastWatchedAt');
  const [videos, setVideos] = useState<VideoHistoryRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Record<string, WatchSessionRecord[]>>({});
  const [bookmarks, setBookmarks] = useState<Record<string, VideoBookmark[]>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadVideos = useCallback(async () => {
    setLoading(true);
    const res = await sendMessage({
      type: 'HISTORY_QUERY',
      filter: {
        search: search.trim() || undefined,
        status,
        sortBy,
        sortDir: sortBy === 'title' ? 'asc' : 'desc',
        limit: 100,
      },
    });
    if (res.ok) {
      setVideos(res.data.items);
      setTotal(res.data.total);
    } else {
      setVideos([]);
      setTotal(0);
    }
    setLoading(false);
  }, [search, status, sortBy]);

  useEffect(() => {
    void loadVideos();
  }, [loadVideos]);

  const handleExpand = async (videoId: string) => {
    if (expandedId === videoId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(videoId);
    const [sessRes, bmRes] = await Promise.all([
      sendMessage({ type: 'HISTORY_GET_SESSIONS', videoId }),
      sendMessage({ type: 'HISTORY_GET_BOOKMARKS', videoId }),
    ]);
    setSessions((prev) => ({
      ...prev,
      [videoId]: sessRes.ok ? sessRes.data : [],
    }));
    setBookmarks((prev) => ({
      ...prev,
      [videoId]: bmRes.ok ? bmRes.data : [],
    }));
  };

  const handleToggleVideoBookmark = async (video: VideoHistoryRecord) => {
    const res = await sendMessage({
      type: 'HISTORY_TOGGLE_VIDEO_BOOKMARK',
      videoId: video.videoId,
      bookmarked: !video.bookmarked,
    });
    if (res.ok) {
      setVideos((prev) =>
        prev.map((v) => (v.videoId === video.videoId ? { ...v, bookmarked: !v.bookmarked } : v)),
      );
      onNotify('success', !video.bookmarked ? 'Added to Bookmarked' : 'Removed bookmark');
    } else {
      onNotify('error', res.error);
    }
  };

  const handleDeleteBookmark = async (videoId: string, bookmarkId: number) => {
    const res = await sendMessage({ type: 'HISTORY_DELETE_BOOKMARK', id: bookmarkId });
    if (res.ok) {
      setBookmarks((prev) => ({
        ...prev,
        [videoId]: (prev[videoId] ?? []).filter((b) => b.id !== bookmarkId),
      }));
      onNotify('info', 'Bookmark deleted');
    } else {
      onNotify('error', res.error);
    }
  };

  const handleDeleteVideo = async (videoId: string) => {
    const res = await sendMessage({ type: 'HISTORY_DELETE_VIDEO', videoId });
    if (res.ok) {
      setVideos((prev) => prev.filter((v) => v.videoId !== videoId));
      setTotal((t) => Math.max(0, t - 1));
      if (expandedId === videoId) setExpandedId(null);
      onNotify('info', 'Video removed from history');
    } else {
      onNotify('error', res.error);
    }
  };

  const handleExportJson = async () => {
    const res = await sendMessage({ type: 'HISTORY_EXPORT_JSON' });
    if (res.ok) {
      downloadTextFile(
        `ytpp-history-${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(res.data, null, 2),
        'application/json',
      );
      onNotify('success', 'History exported as JSON');
    } else {
      onNotify('error', res.error);
    }
  };

  const handleExportCsv = async () => {
    const res = await sendMessage({ type: 'HISTORY_EXPORT_CSV' });
    if (res.ok) {
      downloadTextFile(
        `ytpp-history-${new Date().toISOString().slice(0, 10)}.csv`,
        res.data,
        'text/csv;charset=utf-8',
      );
      onNotify('success', 'History exported as CSV');
    } else {
      onNotify('error', res.error);
    }
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const res = await sendMessage({ type: 'HISTORY_IMPORT_JSON', data: parsed });
      if (res.ok) {
        onNotify(
          'success',
          `Imported ${res.data.importedVideos} videos and ${res.data.importedBookmarks} bookmarks`,
        );
        void loadVideos();
      } else {
        onNotify('error', `Import failed: ${res.error}`);
      }
    } catch (err) {
      onNotify('error', `Invalid JSON file: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleClearOlder = async (days?: number) => {
    const olderThanMs = days ? days * 24 * 60 * 60 * 1000 : undefined;
    const res = await sendMessage({ type: 'HISTORY_CLEAR', olderThanMs });
    if (res.ok) {
      onNotify('success', days ? `Cleared history older than ${days} days` : 'All history cleared');
      void loadVideos();
    } else {
      onNotify('error', res.error);
    }
  };

  const h = settings.history;

  return (
    <>
      <section class="ytpp-card ytpp-card-pad" aria-label="History and smart resume settings">
        <div class="ytpp-section-title">
          <span>Tracking &amp; Smart Resume Preferences</span>
          {h.trackingPaused ? (
            <span class="ytpp-badge ytpp-badge-amber">Privacy Pause Active</span>
          ) : (
            <span class="ytpp-badge ytpp-badge-indigo">Local IndexedDB</span>
          )}
        </div>

        <div class="ytpp-grid-2">
          <div>
            <ToggleSwitch
              id="ytpp-hist-enabled"
              label="Enable Watch History Tracking"
              description="Stores watch sessions, progress intervals, and bookmarks locally in IndexedDB."
              checked={h.enabled}
              tone="indigo"
              onChange={(enabled) => void onUpdateSettings({ history: { enabled } })}
            />
            <ToggleSwitch
              id="ytpp-hist-paused"
              label="Pause Tracking (Privacy Mode)"
              description="Temporarily stop recording without losing existing history."
              checked={h.trackingPaused}
              onChange={(trackingPaused) => void onUpdateSettings({ history: { trackingPaused } })}
            />
            <ToggleSwitch
              id="ytpp-hist-incognito"
              label="Auto-Pause in Private Windows"
              description="Do not track watch history in Firefox Private Browsing tabs."
              checked={h.incognitoPause}
              onChange={(incognitoPause) => void onUpdateSettings({ history: { incognitoPause } })}
            />
            <ToggleSwitch
              id="ytpp-hist-prompt"
              label="Show Smart Resume Prompt"
              description="Display a non-blocking overlay offering to resume where you left off."
              checked={h.resumePromptEnabled}
              tone="indigo"
              onChange={(resumePromptEnabled) =>
                void onUpdateSettings({ history: { resumePromptEnabled } })
              }
            />
            <ToggleSwitch
              id="ytpp-hist-auto"
              label="Auto-Resume Without Asking"
              description="Immediately seek to your last saved timestamp when returning to a video."
              checked={h.autoResume}
              onChange={(autoResume) => void onUpdateSettings({ history: { autoResume } })}
            />
            <ToggleSwitch
              id="ytpp-hist-respect-t"
              label="Respect Explicit ?t= URL Timestamp"
              description="Skip smart resume when opening a shared link that already specifies a timestamp."
              checked={h.respectUrlTimestamp}
              onChange={(respectUrlTimestamp) =>
                void onUpdateSettings({ history: { respectUrlTimestamp } })
              }
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div class="ytpp-grid-2">
              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-hist-min-resume">
                  <span>Min Resume Position (s)</span>
                </label>
                <input
                  id="ytpp-hist-min-resume"
                  type="number"
                  min={0}
                  max={600}
                  class="ytpp-input ytpp-num"
                  value={h.minResumeSec}
                  onChange={(e) =>
                    void onUpdateSettings({
                      history: { minResumeSec: Number((e.currentTarget as HTMLInputElement).value) },
                    })
                  }
                />
              </div>

              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-hist-min-rem">
                  <span>Min Remaining (s)</span>
                </label>
                <input
                  id="ytpp-hist-min-rem"
                  type="number"
                  min={0}
                  max={600}
                  class="ytpp-input ytpp-num"
                  value={h.minRemainingSec}
                  onChange={(e) =>
                    void onUpdateSettings({
                      history: {
                        minRemainingSec: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    })
                  }
                />
              </div>
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-hist-completion">
                <span>Completion Threshold</span>
                <span class="ytpp-mono">{Math.round(h.completionThreshold * 100)}%</span>
              </label>
              <input
                id="ytpp-hist-completion"
                type="range"
                class="ytpp-range"
                min={50}
                max={100}
                step={5}
                value={Math.round(h.completionThreshold * 100)}
                onInput={(e) =>
                  void onUpdateSettings({
                    history: {
                      completionThreshold:
                        Number((e.currentTarget as HTMLInputElement).value) / 100,
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-hist-rewind">
                <span>Smart Resume Rewind Buffer</span>
                <span class="ytpp-mono">{h.rewindBufferSec}s</span>
              </label>
              <input
                id="ytpp-hist-rewind"
                type="range"
                class="ytpp-range"
                min={0}
                max={5}
                step={1}
                value={Math.min(5, h.rewindBufferSec)}
                onInput={(e) =>
                  void onUpdateSettings({
                    history: {
                      rewindBufferSec: Number((e.currentTarget as HTMLInputElement).value),
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-grid-2">
              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-hist-dismiss">
                  <span>Auto-Dismiss Prompt (s)</span>
                </label>
                <input
                  id="ytpp-hist-dismiss"
                  type="number"
                  min={0}
                  max={60}
                  class="ytpp-input ytpp-num"
                  value={h.autoDismissSec}
                  onChange={(e) =>
                    void onUpdateSettings({
                      history: {
                        autoDismissSec: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    })
                  }
                />
              </div>

              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-hist-retention">
                  <span>Retention Days (0 = ∞)</span>
                </label>
                <input
                  id="ytpp-hist-retention"
                  type="number"
                  min={0}
                  max={3650}
                  class="ytpp-input ytpp-num"
                  value={h.retentionDays}
                  onChange={(e) =>
                    void onUpdateSettings({
                      history: {
                        retentionDays: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    })
                  }
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Watch history explorer">
        <div class="ytpp-section-title">
          <span>Session History &amp; Bookmarks Explorer ({total})</span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            <button type="button" class="ytpp-btn ytpp-btn-sm" onClick={() => void handleExportJson()}>
              <IconDownload size={12} />
              <span>Export JSON</span>
            </button>
            <button type="button" class="ytpp-btn ytpp-btn-sm" onClick={() => void handleExportCsv()}>
              <IconDownload size={12} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <IconUpload size={12} />
              <span>Import JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              class="ytpp-sr-only"
              aria-label="Import history JSON file"
              onChange={(e) => {
                const file = (e.currentTarget as HTMLInputElement).files?.[0];
                if (file) void handleImportJsonFile(file);
                (e.currentTarget as HTMLInputElement).value = '';
              }}
            />
            <ConfirmButton
              label="Clear >30d"
              confirmLabel="Confirm >30d"
              onConfirm={() => handleClearOlder(30)}
            />
            <ConfirmButton
              label="Clear >90d"
              confirmLabel="Confirm >90d"
              onConfirm={() => handleClearOlder(90)}
            />
            <ConfirmButton
              label="Clear All"
              confirmLabel="Wipe All History?"
              onConfirm={() => handleClearOlder()}
            />
          </div>
        </div>

        <div class="ytpp-toolbar" style={{ marginBottom: '12px' }}>
          <div class="ytpp-search-wrap" style={{ flex: 1, minWidth: '210px' }}>
            <span class="ytpp-search-icon">
              <IconSearch size={14} />
            </span>
            <label class="ytpp-sr-only" htmlFor="ytpp-history-search">
              Search watch history
            </label>
            <input
              id="ytpp-history-search"
              type="search"
              class="ytpp-input ytpp-search-input"
              placeholder="Search videos or channels..."
              value={search}
              onInput={(e) => setSearch((e.currentTarget as HTMLInputElement).value)}
            />
            {search ? (
              <button
                type="button"
                class="ytpp-search-clear"
                aria-label="Clear history search"
                onClick={() => setSearch('')}
              >
                <IconX size={13} />
              </button>
            ) : null}
          </div>

          <div class="ytpp-segmented" role="group" aria-label="Filter watch status">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                class="ytpp-seg-btn"
                aria-pressed={status === f.id}
                onClick={() => setStatus(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <label class="ytpp-sr-only" htmlFor="ytpp-history-sort">
            Sort history by
          </label>
          <select
            id="ytpp-history-sort"
            class="ytpp-select"
            style={{ width: '165px' }}
            value={sortBy}
            onChange={(e) => setSortBy((e.currentTarget as HTMLSelectElement).value as HistorySortBy)}
          >
            <option value="lastWatchedAt">Recently Watched</option>
            <option value="activeWatchTimeSec">Most Watch Time</option>
            <option value="completionRatio">Completion %</option>
            <option value="title">Title (A–Z)</option>
          </select>
        </div>

        {loading ? (
          <div class="ytpp-empty">
            <p class="ytpp-empty-desc">Querying local IndexedDB history...</p>
          </div>
        ) : videos.length === 0 ? (
          <div class="ytpp-empty">
            <p class="ytpp-empty-title">No videos found</p>
            <p class="ytpp-empty-desc">
              Adjust your search/filter or watch a YouTube video with tracking enabled.
            </p>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {videos.map((video) => {
              const isExpanded = expandedId === video.videoId;
              const pct = Math.min(100, Math.round(video.completionRatio * 100));
              const thumb = video.thumbnailUrl || getVideoThumbnailUrl(video.videoId, 'mqdefault');
              const videoSessions = sessions[video.videoId] ?? [];
              const videoBookmarks = bookmarks[video.videoId] ?? [];

              return (
                <article class="ytpp-history-row" key={video.videoId}>
                  <div class="ytpp-history-main">
                    <button
                      type="button"
                      class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                      aria-expanded={isExpanded}
                      aria-label={`Inspect sessions and bookmarks for ${video.title}`}
                      onClick={() => void handleExpand(video.videoId)}
                    >
                      {isExpanded ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
                    </button>

                    <div class="ytpp-cw-thumb-wrap">
                      <img class="ytpp-cw-thumb" src={thumb} alt="" loading="lazy" />
                      <div class="ytpp-cw-bar">
                        <div class="ytpp-cw-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {video.title}
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--ytpp-text-secondary)', display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '2px' }}>
                        <span>{video.channelName}</span>
                        <span class="ytpp-mono">
                          {formatTimestamp(video.lastPositionSec)} / {formatTimestamp(video.durationSec)}
                        </span>
                        <span>Active: {formatDurationHuman(video.activeWatchTimeSec)}</span>
                        <span>{formatRelativeTime(video.lastWatchedAt)}</span>
                      </div>
                    </div>

                    <span class={`ytpp-badge ytpp-num ${video.completed ? 'ytpp-badge-emerald' : 'ytpp-badge-indigo'}`}>
                      {video.completed ? 'Completed' : `${pct}%`}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <button
                        type="button"
                        class="ytpp-btn ytpp-btn-primary ytpp-btn-sm"
                        onClick={() => void openWatchAt(video.videoId, video.lastPositionSec)}
                      >
                        <IconPlay size={11} />
                        <span>Resume</span>
                      </button>

                      <button
                        type="button"
                        class={`ytpp-btn ytpp-btn-icon-sm ${video.bookmarked ? 'ytpp-btn-indigo' : 'ytpp-btn-ghost'}`}
                        aria-pressed={video.bookmarked}
                        aria-label={video.bookmarked ? 'Remove video bookmark' : 'Bookmark video'}
                        onClick={() => void handleToggleVideoBookmark(video)}
                      >
                        <IconBookmark size={13} />
                      </button>

                      <button
                        type="button"
                        class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                        aria-label={`Delete ${video.title} from history`}
                        onClick={() => void handleDeleteVideo(video.videoId)}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </div>

                  {isExpanded ? (
                    <div class="ytpp-history-drawer">
                      <div>
                        <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
                          <span>Watch Sessions ({videoSessions.length})</span>
                        </div>
                        {videoSessions.length === 0 ? (
                          <p class="ytpp-empty-desc">No detailed sessions recorded yet.</p>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            {videoSessions.map((s, idx) => (
                              <div class="ytpp-timeline-item" key={s.id ?? idx}>
                                <span class="ytpp-mono">
                                  {formatTimestamp(s.startPosSec)} → {formatTimestamp(s.endPosSec)}
                                </span>
                                <span style={{ color: 'var(--ytpp-text-secondary)' }}>
                                  {formatDurationHuman(s.activeDurationSec)} @ {s.playbackRate}x
                                </span>
                                <span style={{ color: 'var(--ytpp-text-muted)', fontSize: '11px' }}>
                                  {formatRelativeTime(s.startedAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
                          <span>Timestamped Bookmarks ({videoBookmarks.length})</span>
                        </div>
                        {videoBookmarks.length === 0 ? (
                          <p class="ytpp-empty-desc">No timestamped bookmarks saved for this video.</p>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            {videoBookmarks.map((bm) => (
                              <div class="ytpp-timeline-item" key={bm.id ?? `${bm.timestampSec}-${bm.createdAt}`}>
                                <a
                                  href={buildWatchUrl(bm.videoId, bm.timestampSec)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  class="ytpp-mono"
                                  style={{ color: 'var(--ytpp-accent)', textDecoration: 'none', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                >
                                  <span>{formatTimestamp(bm.timestampSec)}</span>
                                  <IconExternalLink size={11} />
                                </a>
                                <span style={{ flex: 1, marginLeft: '8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {bm.note}
                                </span>
                                {typeof bm.id === 'number' ? (
                                  <button
                                    type="button"
                                    class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                                    aria-label="Delete bookmark"
                                    onClick={() => void handleDeleteBookmark(video.videoId, bm.id!)}
                                  >
                                    <IconTrash size={12} />
                                  </button>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
