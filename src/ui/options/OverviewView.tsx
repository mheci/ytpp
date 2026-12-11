import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type {
  HistoryAnalytics,
  SponsorBlockStats,
  VideoHistoryRecord,
} from '@shared/types';
import {
  formatDurationHuman,
  formatRelativeTime,
  formatTimestamp,
  getVideoThumbnailUrl,
} from '@shared/youtube';
import { TopChannelsChart, WatchTimeBarChart } from '../components/Charts';
import {
  IconBarChart,
  IconHistory,
  IconPlay,
  IconShield,
} from '../components/Icons';
import {
  fetchHistoryAnalytics,
  fetchUnfinishedVideos,
  openWatchAt,
} from '../lib/api';

interface OverviewViewProps {
  sbStats: SponsorBlockStats;
  onNavigate: (tab: 'history' | 'sponsorblock' | 'elements') => void;
}

export function OverviewView({ sbStats, onNavigate }: OverviewViewProps): JSX.Element {
  const [rangeDays, setRangeDays] = useState<14 | 30>(14);
  const [analytics, setAnalytics] = useState<HistoryAnalytics | null>(null);
  const [unfinished, setUnfinished] = useState<VideoHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([fetchHistoryAnalytics(rangeDays), fetchUnfinishedVideos(8)]).then(
      ([stats, queue]) => {
        if (!active) return;
        setAnalytics(stats);
        setUnfinished(queue);
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [rangeDays]);

  const totalWatchSec = analytics?.totalActiveWatchTimeSec ?? 0;
  const totalVideos = analytics?.totalVideosWatched ?? 0;
  const completedVideos = analytics?.completedVideosCount ?? 0;
  const unfinishedCount = analytics?.unfinishedVideosCount ?? unfinished.length;
  const segmentsSkipped = Math.max(sbStats.segmentsSkipped, analytics?.totalSegmentsSkipped ?? 0);
  const timeSavedSec = Math.max(sbStats.timeSavedSec, analytics?.totalTimeSavedSec ?? 0);

  return (
    <>
      <section class="ytpp-kpi-grid" aria-label="Key metrics">
        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-label">
            <span>Total Watch Time</span>
            <IconBarChart size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num" style={{ color: 'var(--ytpp-indigo)' }}>
            {formatDurationHuman(totalWatchSec)}
          </div>
          <div class="ytpp-kpi-sub">Active playback time tracked locally</div>
        </div>

        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-label">
            <span>Videos Watched</span>
            <IconHistory size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num">{totalVideos}</div>
          <div class="ytpp-kpi-sub">
            {completedVideos} completed · {analytics?.totalBookmarks ?? 0} bookmarks
          </div>
        </div>

        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-label">
            <span>Unfinished Queue</span>
            <IconPlay size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num" style={{ color: 'var(--ytpp-accent)' }}>
            {unfinishedCount}
          </div>
          <div class="ytpp-kpi-sub">Ready for 1-click smart resume</div>
        </div>

        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-label">
            <span>SponsorBlock Saved</span>
            <IconShield size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num" style={{ color: 'var(--ytpp-emerald)' }}>
            {formatDurationHuman(timeSavedSec)}
          </div>
          <div class="ytpp-kpi-sub">{segmentsSkipped} segments skipped</div>
        </div>
      </section>

      <section class="ytpp-grid-overview">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Daily Watch Time</span>
            <div class="ytpp-segmented" role="group" aria-label="Chart date range">
              <button
                type="button"
                class="ytpp-seg-btn"
                aria-pressed={rangeDays === 14}
                onClick={() => setRangeDays(14)}
              >
                14 Days
              </button>
              <button
                type="button"
                class="ytpp-seg-btn"
                aria-pressed={rangeDays === 30}
                onClick={() => setRangeDays(30)}
              >
                30 Days
              </button>
            </div>
          </div>
          <WatchTimeBarChart daily={analytics?.daily ?? []} days={rangeDays} />
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Top Channels</span>
            <span class="ytpp-badge ytpp-num">{analytics?.topChannels.length ?? 0}</span>
          </div>
          <TopChannelsChart channels={analytics?.topChannels ?? []} />
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Continue watching shelf">
        <div class="ytpp-section-title">
          <span>Continue Watching</span>
          <button
            type="button"
            class="ytpp-btn ytpp-btn-ghost ytpp-btn-sm"
            onClick={() => onNavigate('history')}
          >
            Explore All History
          </button>
        </div>

        {loading ? (
          <p class="ytpp-empty-desc">Loading watch queue...</p>
        ) : unfinished.length === 0 ? (
          <div class="ytpp-empty" style={{ padding: '20px 10px' }}>
            <p class="ytpp-empty-title">No unfinished videos yet</p>
            <p class="ytpp-empty-desc">
              Videos you pause mid-way will show up here with exact timestamps for instant resuming.
            </p>
          </div>
        ) : (
          <div class="ytpp-shelf-grid">
            {unfinished.map((video) => {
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
                <article class="ytpp-card ytpp-shelf-card" key={video.videoId}>
                  <div class="ytpp-shelf-thumb">
                    <img src={thumb} alt="" loading="lazy" />
                    <span class="ytpp-shelf-time ytpp-mono">
                      {formatTimestamp(video.lastPositionSec)} / {formatTimestamp(video.durationSec)}
                    </span>
                    <div class="ytpp-cw-bar">
                      <div class="ytpp-cw-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div class="ytpp-shelf-body">
                    <h3 class="ytpp-shelf-title" title={video.title}>
                      {video.title}
                    </h3>
                    <div style={{ fontSize: '11.5px', color: 'var(--ytpp-text-secondary)' }}>
                      {video.channelName} · {formatRelativeTime(video.lastWatchedAt)}
                    </div>
                    <div class="ytpp-shelf-footer">
                      <span class="ytpp-badge ytpp-num">{pct}% watched</span>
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
        )}
      </section>
    </>
  );
}
