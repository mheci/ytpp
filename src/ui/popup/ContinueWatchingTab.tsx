import type { JSX } from 'preact';
import type { VideoHistoryRecord } from '@shared/types';
import {
  formatRelativeTime,
  formatTimestamp,
  getVideoThumbnailUrl,
} from '@shared/youtube';
import { IconExternalLink, IconHistory, IconPlay } from '../components/Icons';
import { openDashboard, openWatchAt } from '../lib/api';

interface ContinueWatchingTabProps {
  videos: VideoHistoryRecord[];
  loading: boolean;
}

export function ContinueWatchingTab({
  videos,
  loading,
}: ContinueWatchingTabProps): JSX.Element {
  if (loading) {
    return (
      <div class="ytpp-empty">
        <p class="ytpp-empty-desc">Loading unfinished videos...</p>
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <div class="ytpp-empty">
        <div class="ytpp-empty-icon">
          <IconHistory size={18} />
        </div>
        <p class="ytpp-empty-title">All caught up</p>
        <p class="ytpp-empty-desc">
          Unfinished YouTube videos will appear here so you can resume at the exact second.
        </p>
        <div style={{ marginTop: '12px' }}>
          <button
            type="button"
            class="ytpp-btn ytpp-btn-sm"
            onClick={() => void openDashboard('history')}
          >
            <IconExternalLink size={12} />
            <span>Open History Explorer</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span class="ytpp-section-title" style={{ margin: 0 }}>
          Unfinished Queue ({videos.length})
        </span>
        <button
          type="button"
          class="ytpp-btn ytpp-btn-ghost ytpp-btn-sm"
          onClick={() => void openDashboard('history')}
        >
          <span>View All</span>
          <IconExternalLink size={12} />
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
        {videos.map((video) => {
          const pct = Math.min(
            100,
            Math.max(
              2,
              Math.round(
                video.durationSec > 0
                  ? (video.lastPositionSec / video.durationSec) * 100
                  : video.completionRatio * 100,
              ),
            ),
          );
          const thumb = video.thumbnailUrl || getVideoThumbnailUrl(video.videoId, 'mqdefault');

          return (
            <article class="ytpp-cw-card" key={video.videoId}>
              <div class="ytpp-cw-thumb-wrap">
                <img class="ytpp-cw-thumb" src={thumb} alt="" loading="lazy" />
                <div class="ytpp-cw-bar">
                  <div class="ytpp-cw-bar-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>

              <div class="ytpp-cw-body">
                <h3 class="ytpp-cw-title" title={video.title}>
                  {video.title}
                </h3>
                <div class="ytpp-cw-meta">
                  <span class="ytpp-mono">
                    {formatTimestamp(video.lastPositionSec)} / {formatTimestamp(video.durationSec)}
                  </span>
                  <span>{formatRelativeTime(video.lastWatchedAt)}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '2px' }}>
                  <span style={{ fontSize: '10.5px', color: 'var(--ytpp-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '120px' }}>
                    {video.channelName}
                  </span>
                  <button
                    type="button"
                    class="ytpp-btn ytpp-btn-primary ytpp-btn-sm"
                    onClick={() => void openWatchAt(video.videoId, video.lastPositionSec)}
                  >
                    <IconPlay size={11} />
                    <span>Resume</span>
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
