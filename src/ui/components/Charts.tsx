import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { ChannelAnalytics, DailyWatchStat } from '@shared/types';
import { formatDurationHuman } from '@shared/youtube';

interface WatchTimeBarChartProps {
  daily: DailyWatchStat[];
  days: 14 | 30;
}

function buildDateSeries(daily: DailyWatchStat[], days: 14 | 30): DailyWatchStat[] {
  const byDate = new Map<string, DailyWatchStat>();
  for (const item of daily) {
    byDate.set(item.date, item);
  }
  const out: DailyWatchStat[] = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const key = `${yyyy}-${mm}-${dd}`;
    out.push(
      byDate.get(key) ?? {
        date: key,
        activeWatchTimeSec: 0,
        videosWatched: [],
        sessionsCount: 0,
        segmentsSkipped: 0,
        timeSavedSec: 0,
      },
    );
  }
  return out;
}

export function WatchTimeBarChart({ daily, days }: WatchTimeBarChartProps): JSX.Element {
  const series = buildDateSeries(daily, days);
  const [activeIndex, setActiveIndex] = useState<number>(series.length - 1);

  const maxSec = Math.max(60, ...series.map((d) => d.activeWatchTimeSec));
  const width = 620;
  const height = 190;
  const padLeft = 42;
  const padRight = 10;
  const padTop = 14;
  const padBottom = 28;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;
  const step = innerW / series.length;
  const barW = Math.max(6, Math.min(26, step * 0.68));

  const yTicks = [0, 0.5, 1];
  const selected = series[Math.min(activeIndex, series.length - 1)] ?? series[0];

  return (
    <div class="ytpp-chart-wrap">
      <svg
        class="ytpp-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Daily YouTube watch time over the last ${days} days`}
      >
        {yTicks.map((ratio) => {
          const y = padTop + innerH * (1 - ratio);
          const secVal = Math.round(maxSec * ratio);
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="var(--ytpp-border)"
                stroke-dasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                text-anchor="end"
                fill="var(--ytpp-text-muted)"
                font-family="var(--ytpp-font-mono)"
                font-size="9.5"
              >
                {ratio === 0 ? '0m' : formatDurationHuman(secVal)}
              </text>
            </g>
          );
        })}

        {series.map((entry, idx) => {
          const ratio = Math.min(1, entry.activeWatchTimeSec / maxSec);
          const barH = entry.activeWatchTimeSec > 0 ? Math.max(4, innerH * ratio) : 2;
          const x = padLeft + idx * step + (step - barW) / 2;
          const y = padTop + innerH - barH;
          const isSelected = idx === activeIndex;
          const showLabel =
            days === 14
              ? idx % 2 === 0 || idx === series.length - 1
              : idx % 5 === 0 || idx === series.length - 1;
          const shortDate = entry.date.slice(5);

          return (
            <g key={entry.date}>
              <rect
                class="ytpp-chart-bar"
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={Math.min(999, barW / 2)}
                fill={
                  entry.activeWatchTimeSec === 0
                    ? 'var(--ytpp-surface-elevated)'
                    : isSelected
                      ? 'var(--ytpp-accent)'
                      : 'var(--ytpp-text)'
                }
                opacity={
                  entry.activeWatchTimeSec === 0
                    ? 0.55
                    : isSelected
                      ? 1
                      : 0.24
                }
                tabIndex={0}
                role="button"
                aria-label={`${entry.date}: ${formatDurationHuman(entry.activeWatchTimeSec)}, ${entry.videosWatched.length} videos`}
                onMouseEnter={() => setActiveIndex(idx)}
                onFocus={() => setActiveIndex(idx)}
                onClick={() => setActiveIndex(idx)}
              />
              {showLabel ? (
                <text
                  x={x + barW / 2}
                  y={height - 8}
                  text-anchor="middle"
                  fill={isSelected ? 'var(--ytpp-text)' : 'var(--ytpp-text-muted)'}
                  font-family="var(--ytpp-font-mono)"
                  font-size="9.5"
                >
                  {shortDate}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {selected ? (
        <div class="ytpp-chart-tooltip">
          <strong class="ytpp-mono">{selected.date}</strong>
          <span>
            Watch time: <strong class="ytpp-num">{formatDurationHuman(selected.activeWatchTimeSec)}</strong>
          </span>
          <span>
            Videos: <strong class="ytpp-num">{selected.videosWatched.length}</strong>
          </span>
          <span>
            SB Saved:{' '}
            <strong class="ytpp-num" style={{ color: 'var(--ytpp-accent)' }}>
              {formatDurationHuman(selected.timeSavedSec)}
            </strong>
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function TopChannelsChart({ channels }: { channels: ChannelAnalytics[] }): JSX.Element {
  if (channels.length === 0) {
    return (
      <div class="ytpp-empty" style={{ padding: '20px 10px' }}>
        <p class="ytpp-empty-desc">Watch a few videos to see your top channels breakdown.</p>
      </div>
    );
  }

  const maxWatch = Math.max(1, ...channels.map((c) => c.totalWatchTimeSec));

  return (
    <div>
      {channels.slice(0, 8).map((channel) => {
        const pct = Math.max(4, Math.round((channel.totalWatchTimeSec / maxWatch) * 100));
        return (
          <div class="ytpp-channel-row" key={channel.channelId || channel.channelName}>
            <div class="ytpp-channel-head">
              <span class="ytpp-channel-name">{channel.channelName || 'Unknown Channel'}</span>
              <span class="ytpp-num" style={{ color: 'var(--ytpp-text-secondary)', fontSize: '11.5px' }}>
                {formatDurationHuman(channel.totalWatchTimeSec)} · {channel.videoCount} vid
                {channel.videoCount === 1 ? '' : 's'}
              </span>
            </div>
            <div class="ytpp-progress">
              <div class="ytpp-progress-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
