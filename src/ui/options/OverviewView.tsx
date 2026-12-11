import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type {
  HistoryAnalytics,
  SponsorBlockStats,
  VideoHistoryRecord,
  YTPPSettings,
} from '@shared/types';
import {
  formatDurationHuman,
  formatRelativeTime,
  formatTimestamp,
  getVideoThumbnailUrl,
} from '@shared/youtube';
import { TopChannelsChart, WatchTimeBarChart } from '../components/Charts';
import { ToggleSwitch } from '../components/Controls';
import { IconBarChart, IconHistory, IconPlay, IconShield } from '../components/Icons';
import {
  fetchHistoryAnalytics,
  fetchUnfinishedVideos,
  openWatchAt,
  type SettingsPatch,
} from '../lib/api';
import type { DashboardTab } from './App';

interface OverviewViewProps {
  settings: YTPPSettings;
  sbStats: SponsorBlockStats;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNavigate: (tab: DashboardTab) => void;
}

export function OverviewView({
  settings,
  sbStats,
  onUpdateSettings,
  onNavigate,
}: OverviewViewProps): JSX.Element {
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

  const g = settings.enhancer.playbackGuards;
  const anyGuardOn =
    g.disableStableVolume || g.disableAmbientMode || g.disableVoiceBoost || g.blockAutoDubbed;

  const powerModules: ReadonlyArray<{
    id: string;
    name: string;
    desc: string;
    checked: boolean;
    tab: DashboardTab;
    onToggle: (val: boolean) => Promise<void>;
  }> = [
    {
      id: 'power-history',
      name: 'Watch History',
      desc: 'Local session tracking & Smart Resume',
      checked: settings.history.enabled,
      tab: 'history',
      onToggle: (enabled) => onUpdateSettings({ history: { enabled } }),
    },
    {
      id: 'power-sb',
      name: 'SponsorBlock',
      desc: 'k-anonymous segment skipping',
      checked: settings.sponsorBlock.enabled,
      tab: 'sponsorblock',
      onToggle: (enabled) => onUpdateSettings({ sponsorBlock: { enabled } }),
    },
    {
      id: 'power-elements',
      name: 'Element Controller',
      desc: 'Zero-FOUC presets & 176 UI rules',
      checked: settings.elements.enabled,
      tab: 'elements',
      onToggle: (enabled) => onUpdateSettings({ elements: { enabled } }),
    },
    {
      id: 'power-filters',
      name: 'Feed Filters',
      desc: 'Channel, keyword & card filters',
      checked: settings.feedFilters.enabled,
      tab: 'filters',
      onToggle: (enabled) => onUpdateSettings({ feedFilters: { enabled } }),
    },
    {
      id: 'power-quality',
      name: 'Quality Lock',
      desc: 'Lock preferred resolution against ABR',
      checked: settings.enhancer.quality.enabled,
      tab: 'enhancer',
      onToggle: (enabled) =>
        onUpdateSettings({
          enhancer: {
            quality: {
              enabled,
              targetQuality:
                enabled && settings.enhancer.quality.targetQuality === 'auto'
                  ? 'hd1080'
                  : settings.enhancer.quality.targetQuality,
            },
          },
        }),
    },
    {
      id: 'power-codec',
      name: 'Codec Lock',
      desc: 'Control AV1, VP9, H.264, 60fps & HDR',
      checked: settings.enhancer.codec.enabled,
      tab: 'enhancer',
      onToggle: (enabled) => onUpdateSettings({ enhancer: { codec: { enabled } } }),
    },
    {
      id: 'power-guards',
      name: 'Playback Guards',
      desc: 'Block Stable Vol, Ambient, Voice & Dubs',
      checked: anyGuardOn,
      tab: 'enhancer',
      onToggle: (val) =>
        onUpdateSettings({
          enhancer: {
            playbackGuards: {
              disableStableVolume: val,
              disableAmbientMode: val,
              disableVoiceBoost: val,
              blockAutoDubbed: val,
            },
          },
        }),
    },
    {
      id: 'power-ryd',
      name: 'Return Dislike',
      desc: 'Restore dislikes & like/dislike bar',
      checked: settings.enhancer.ryd.enabled,
      tab: 'enhancer',
      onToggle: (enabled) =>
        onUpdateSettings({
          enhancer: { ryd: { enabled, showRatioBar: enabled } },
        }),
    },
  ];

  const activeModuleCount = powerModules.filter((m) => m.checked).length;

  return (
    <>
      <section class="ytpp-kpi-grid" aria-label="Key metrics">
        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-dots ytpp-dot-matrix" aria-hidden="true" />
          <div class="ytpp-kpi-label">
            <span>Total Watch Time</span>
            <IconBarChart size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num">{formatDurationHuman(totalWatchSec)}</div>
          <div class="ytpp-kpi-sub">Active playback tracked locally</div>
        </div>

        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-dots ytpp-dot-matrix" aria-hidden="true" />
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
          <div class="ytpp-kpi-dots ytpp-dot-matrix" aria-hidden="true" />
          <div class="ytpp-kpi-label">
            <span>Unfinished Queue</span>
            <IconPlay size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num">{unfinishedCount}</div>
          <div class="ytpp-kpi-sub">Ready for 1-click smart resume</div>
        </div>

        <div class="ytpp-card ytpp-kpi-card">
          <div class="ytpp-kpi-dots ytpp-dot-matrix" aria-hidden="true" />
          <div class="ytpp-kpi-label">
            <span>SponsorBlock Saved</span>
            <IconShield size={14} />
          </div>
          <div class="ytpp-kpi-value ytpp-num" style={{ color: 'var(--ytpp-accent)' }}>
            {formatDurationHuman(timeSavedSec)}
          </div>
          <div class="ytpp-kpi-sub">{segmentsSkipped} segments skipped</div>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Module power grid">
        <div class="ytpp-section-title">
          <span>Module Power Grid</span>
          <span class={`ytpp-badge ytpp-num ${activeModuleCount > 0 ? 'ytpp-badge-emerald' : ''}`}>
            {activeModuleCount}/{powerModules.length} enabled
          </span>
        </div>

        <div class="ytpp-power-grid">
          {powerModules.map((mod) => (
            <div key={mod.id} class={`ytpp-power-tile ${mod.checked ? 'is-on' : ''}`}>
              <div class="ytpp-power-tile-head">
                <button
                  type="button"
                  class="ytpp-btn ytpp-btn-ghost"
                  style={{ padding: 0, fontWeight: 600, fontSize: '12.5px', color: 'var(--ytpp-text)' }}
                  onClick={() => onNavigate(mod.tab)}
                >
                  {mod.name}
                </button>
                <ToggleSwitch
                  id={mod.id}
                  label={mod.name}
                  checked={mod.checked}
                  onChange={(val) => void mod.onToggle(val)}
                  compact
                />
              </div>
              <p class="ytpp-power-tile-desc">{mod.desc}</p>
            </div>
          ))}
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
              Enable Watch History above to track progress and resume paused videos at the exact second.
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
