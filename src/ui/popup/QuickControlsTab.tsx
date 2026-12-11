import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { getAllPresets, resolvePresetRuleIds } from '@features/elements/presets';
import { sendMessage } from '@shared/messages';
import type {
  ActiveMediaStreamInfo,
  ActiveVideoState,
  CodecPreset,
  PlaybackGuardsSettings,
  VideoQualityLevel,
  YTPPSettings,
} from '@shared/types';
import { formatTimestamp } from '@shared/youtube';
import {
  IconBan,
  IconBookmark,
  IconCamera,
  IconCrosshair,
  IconFlag,
  IconMoon,
  IconPip,
  IconRepeat,
  IconShield,
  IconTerminal,
  IconVolume,
} from '../components/Icons';
import {
  dispatchTabAction,
  setTabCodec,
  setTabPlaybackGuards,
  setTabQuality,
  type ActiveTabContext,
  type SettingsPatch,
} from '../lib/api';

const QUICK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

type GuardToggleKey =
  | 'disableStableVolume'
  | 'disableAmbientMode'
  | 'disableVoiceBoost'
  | 'blockAutoDubbed';

const QUICK_GUARDS: ReadonlyArray<{ key: GuardToggleKey; label: string; title: string }> = [
  {
    key: 'disableStableVolume',
    label: 'No Stable Vol',
    title: 'Block Stable Volume dynamic range compression',
  },
  {
    key: 'disableAmbientMode',
    label: 'No Ambient',
    title: 'Block Ambient Mode cinematic glow & GPU canvas',
  },
  {
    key: 'disableVoiceBoost',
    label: 'No Voice Boost',
    title: 'Block Voice Boost speech filter',
  },
  {
    key: 'blockAutoDubbed',
    label: 'No Auto-Dub',
    title: 'Block Auto-Dubbed AI audio & force Original track',
  },
];

const QUICK_QUALITIES: ReadonlyArray<{ value: VideoQualityLevel; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'highres', label: '8K' },
  { value: 'hd2160', label: '4K' },
  { value: 'hd1440', label: '1440p' },
  { value: 'hd1080', label: '1080p' },
  { value: 'hd720', label: '720p' },
  { value: 'large', label: '480p' },
  { value: 'medium', label: '360p' },
];

const QUICK_CODECS: ReadonlyArray<{ value: CodecPreset; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'h264', label: 'H.264' },
  { value: 'vp9', label: 'VP9' },
  { value: 'av1', label: 'AV1' },
];

function codecFlagsForPreset(preset: CodecPreset): {
  enabled: boolean;
  blockAv1: boolean;
  blockVp9: boolean;
  blockH264: boolean;
} {
  switch (preset) {
    case 'h264':
      return { enabled: true, blockAv1: true, blockVp9: true, blockH264: false };
    case 'vp9':
      return { enabled: true, blockAv1: true, blockVp9: false, blockH264: false };
    case 'av1':
      return { enabled: true, blockAv1: false, blockVp9: true, blockH264: false };
    case 'auto':
    default:
      return { enabled: false, blockAv1: false, blockVp9: false, blockH264: false };
  }
}

function formatTelemetryParts(info: ActiveMediaStreamInfo): string[] {
  const parts: string[] = [];
  if (info.qualityLabel) {
    parts.push(info.qualityLabel);
  } else if (info.resolution) {
    parts.push(info.fps && info.fps > 30 ? `${info.resolution}@${info.fps}` : info.resolution);
  }
  if (info.videoCodec) parts.push(info.videoCodec);
  if (info.audioCodec) parts.push(info.audioCodec);
  return parts;
}

interface QuickControlsTabProps {
  settings: YTPPSettings;
  tabContext: ActiveTabContext;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onReplaceSettings: (next: YTPPSettings) => void;
  onVideoStateChange: (next: ActiveVideoState) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

export function QuickControlsTab({
  settings,
  tabContext,
  onUpdateSettings,
  onReplaceSettings,
  onVideoStateChange,
  onNotify,
}: QuickControlsTabProps): JSX.Element {
  const [bookmarking, setBookmarking] = useState(false);
  const video = tabContext.videoState;
  const allPresets = getAllPresets(settings.elements.customPresets);

  const isWhitelisted = Boolean(
    video &&
      (video.isChannelWhitelisted ||
        (video.channelId && settings.sponsorBlock.whitelistedChannels.includes(video.channelId))),
  );

  const channelBlockKey = video ? video.channelId || video.channelName : '';
  const isChannelBlocked = Boolean(
    channelBlockKey &&
      settings.feedFilters.blockedChannels.some(
        (c) =>
          c.identifier.toLowerCase() === channelBlockKey.toLowerCase() ||
          (video?.channelName &&
            c.identifier.toLowerCase() === video.channelName.toLowerCase()),
      ),
  );

  const handleSpeed = async (speed: number) => {
    if (!video) return;
    onVideoStateChange({ ...video, playbackRate: speed });
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_SET_SPEED', speed });
    if (res.ok) {
      onNotify('success', `Playback speed set to ${speed}x`);
    } else {
      onNotify('error', res.error);
    }
  };

  const handleQualityChange = async (targetQuality: VideoQualityLevel) => {
    const enabled = targetQuality !== 'auto';
    const nextQuality = {
      ...settings.enhancer.quality,
      enabled,
      targetQuality,
    };
    const res = await setTabQuality(tabContext.tabId, { targetQuality, enabled });
    if (res.ok && res.data.ok) {
      onReplaceSettings({
        ...settings,
        enhancer: { ...settings.enhancer, quality: nextQuality },
      });
      const label = QUICK_QUALITIES.find((q) => q.value === targetQuality)?.label ?? targetQuality;
      onNotify('success', enabled ? `Quality locked to ${label}` : 'Quality set to Auto');
    } else {
      await onUpdateSettings({ enhancer: { quality: { enabled, targetQuality } } });
      const label = QUICK_QUALITIES.find((q) => q.value === targetQuality)?.label ?? targetQuality;
      onNotify('success', enabled ? `Default quality lock saved (${label})` : 'Quality set to Auto');
    }
  };

  const handleCodecChange = async (preset: CodecPreset) => {
    const flags = codecFlagsForPreset(preset);
    const nextCodec = {
      ...settings.enhancer.codec,
      preset,
      ...flags,
    };
    const res = await setTabCodec(tabContext.tabId, { preset, ...flags });
    const label = QUICK_CODECS.find((c) => c.value === preset)?.label ?? preset;
    if (res.ok && res.data.ok) {
      onReplaceSettings({
        ...settings,
        enhancer: { ...settings.enhancer, codec: nextCodec },
      });
      onNotify(
        'info',
        res.data.reloadRecommended
          ? `Codec set to ${label} — refresh tab to apply to current video`
          : `Codec set to ${label}`,
      );
    } else {
      await onUpdateSettings({ enhancer: { codec: { preset, ...flags } } });
      onNotify('info', `Codec preference saved (${label}) — applies on next video or refresh`);
    }
  };

  const handleToggleGuard = async (key: GuardToggleKey) => {
    const current = settings.enhancer.playbackGuards;
    const nextVal = !current[key];
    const nextGuards: PlaybackGuardsSettings = { ...current, [key]: nextVal };
    const meta = QUICK_GUARDS.find((g) => g.key === key);
    const label = meta?.label ?? key;

    if (tabContext.isYouTube && tabContext.tabId !== null) {
      const res = await setTabPlaybackGuards(tabContext.tabId, { [key]: nextVal });
      if (res.ok && res.data.ok) {
        onReplaceSettings({
          ...settings,
          enhancer: { ...settings.enhancer, playbackGuards: res.data.guards ?? nextGuards },
        });
        onNotify('success', `${label}: ${nextVal ? 'Blocked' : 'Allowed'}`);
        return;
      }
    }

    await onUpdateSettings({ enhancer: { playbackGuards: { [key]: nextVal } } });
    onNotify('success', `${label}: ${nextVal ? 'Blocked' : 'Allowed'}`);
  };

  const handleAudioBoost = async (boostPercent: number) => {
    if (!video) return;
    onVideoStateChange({
      ...video,
      audio: { ...video.audio, boostPercent },
    });
    await dispatchTabAction(tabContext.tabId, { type: 'UI_SET_AUDIO', boostPercent });
  };

  const handleNightMode = async () => {
    if (!video) return;
    const nightMode = !video.audio.nightMode;
    onVideoStateChange({
      ...video,
      audio: { ...video.audio, nightMode },
    });
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_SET_AUDIO', nightMode });
    if (res.ok) {
      onNotify('info', nightMode ? 'Night Mode compressor enabled' : 'Night Mode disabled');
    }
  };

  const handleScreenshot = async () => {
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_CAPTURE_SCREENSHOT' });
    const captured = res.ok && Boolean((res.data as { ok?: boolean } | null)?.ok);
    if (captured) {
      onNotify('success', 'Frame screenshot captured');
    } else {
      onNotify(
        'error',
        res.ok ? 'Screenshot failed (video may be DRM-protected or not ready)' : res.error,
      );
    }
  };

  const handleBookmark = async () => {
    if (!video || bookmarking) return;
    setBookmarking(true);
    try {
      const res = await sendMessage({
        type: 'HISTORY_ADD_BOOKMARK',
        videoId: video.videoId,
        videoTitle: video.title,
        timestampSec: Math.floor(video.currentTimeSec),
        note: `Saved at ${formatTimestamp(video.currentTimeSec)}`,
      });
      if (res.ok) {
        onNotify('success', `Bookmarked ${formatTimestamp(video.currentTimeSec)}`);
      } else {
        onNotify('error', res.error);
      }
    } finally {
      setBookmarking(false);
    }
  };

  const handleToggleWhitelist = async () => {
    if (!video?.channelId) {
      onNotify('error', 'Channel ID unavailable for this video');
      return;
    }
    const existing = settings.sponsorBlock.whitelistedChannels;
    const nextList = isWhitelisted
      ? existing.filter((id) => id !== video.channelId)
      : [...existing, video.channelId];
    await onUpdateSettings({
      sponsorBlock: { whitelistedChannels: nextList },
    });
    onVideoStateChange({ ...video, isChannelWhitelisted: !isWhitelisted });
    onNotify(
      'success',
      !isWhitelisted
        ? `Whitelisted ${video.channelName || video.channelId} for SponsorBlock`
        : `Removed ${video.channelName || video.channelId} from whitelist`,
    );
  };

  const handleBlockChannel = async () => {
    if (!video || !channelBlockKey) {
      onNotify('error', 'Channel info unavailable for this video');
      return;
    }
    if (isChannelBlocked) {
      await onUpdateSettings({
        feedFilters: {
          blockedChannels: settings.feedFilters.blockedChannels.filter(
            (c) =>
              c.identifier.toLowerCase() !== channelBlockKey.toLowerCase() &&
              (!video.channelName ||
                c.identifier.toLowerCase() !== video.channelName.toLowerCase()),
          ),
        },
      });
      onNotify('info', `Unblocked ${video.channelName || channelBlockKey}`);
      return;
    }
    const entry = {
      identifier: channelBlockKey,
      label: video.channelName || channelBlockKey,
      addedAt: Date.now(),
      snoozeUntil: null,
    };
    const res = await sendMessage({ type: 'FEED_BLOCK_CHANNEL', channel: entry });
    if (res.ok) {
      onReplaceSettings(res.data);
    } else {
      await onUpdateSettings({
        feedFilters: {
          blockedChannels: [...settings.feedFilters.blockedChannels, entry],
        },
      });
    }
    onNotify('success', `Blocked ${entry.label} from feeds`);
  };

  const handleOpenSponsorSubmit = async () => {
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_OPEN_SPONSOR_SUBMIT' });
    const toggled = res.ok && Boolean((res.data as { ok?: boolean } | null)?.ok);
    if (toggled) {
      onNotify('info', 'Toggled SponsorBlock submitter on page');
    } else {
      onNotify(
        'error',
        res.ok ? 'SponsorBlock submitter unavailable on this video' : res.error,
      );
    }
  };

  const handleTogglePip = async () => {
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_TOGGLE_PIP' });
    const ok = res.ok && Boolean((res.data as { ok?: boolean } | null)?.ok);
    if (!ok) {
      onNotify('error', res.ok ? 'Picture-in-Picture unavailable on this video' : res.error);
    }
  };

  const handleApplyPreset = async (presetId: string) => {
    const preset = allPresets.find((p) => p.id === presetId);
    if (!preset) return;
    const resolvedIds = resolvePresetRuleIds(preset);
    const res = await sendMessage({
      type: 'ELEMENTS_APPLY_PRESET',
      presetId: preset.id,
      enabledRuleIds: resolvedIds,
      homeGridColumns: preset.homeGridColumns,
    });
    if (res.ok) {
      onReplaceSettings(res.data);
    } else {
      await onUpdateSettings({
        elements: {
          activePresetId: preset.id,
          enabledRuleIds: resolvedIds,
          homeGridColumns:
            preset.homeGridColumns !== undefined
              ? preset.homeGridColumns
              : settings.elements.homeGridColumns,
        },
      });
    }
    onNotify('success', `Applied "${preset.name}" preset`);
  };

  const handleStartPicker = async () => {
    const res = await dispatchTabAction(tabContext.tabId, { type: 'ELEMENTS_START_PICKER' });
    const started = res.ok && Boolean((res.data as { ok?: boolean } | null)?.ok);
    if (started) {
      onNotify('info', 'Element Picker active — click any element on YouTube');
    } else {
      onNotify(
        'error',
        tabContext.isYouTube
          ? res.ok
            ? 'Element Picker could not start on this page'
            : res.error
          : 'Open a YouTube tab to use the Element Picker',
      );
    }
  };

  const handleOpenPalette = async () => {
    const res = await dispatchTabAction(tabContext.tabId, { type: 'UI_OPEN_COMMAND_PALETTE' });
    const opened = res.ok && Boolean((res.data as { ok?: boolean } | null)?.ok);
    if (opened) {
      onNotify('info', 'Command Palette opened (Alt+K)');
    } else {
      onNotify(
        'error',
        tabContext.isYouTube
          ? res.ok
            ? 'Command Palette unavailable on this page'
            : res.error
          : 'Open a YouTube tab to launch Command Palette',
      );
    }
  };

  return (
    <>
      {video ? (
        <section class="ytpp-card ytpp-video-card" aria-label="Active video controls">
          <div class="ytpp-video-card-head">
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 class="ytpp-video-card-title">{video.title}</h2>
              <div class="ytpp-video-card-sub">
                {video.channelName || 'YouTube'} ·{' '}
                <span class="ytpp-mono">
                  {formatTimestamp(video.currentTimeSec)} / {formatTimestamp(video.durationSec)}
                </span>
              </div>
            </div>
            <span class="ytpp-badge ytpp-badge-accent ytpp-num">{video.playbackRate}x</span>
          </div>

          {video.mediaInfo &&
          (formatTelemetryParts(video.mediaInfo).length > 0 ||
            video.mediaInfo.audioTrackOriginalForced ||
            video.mediaInfo.audioTrackName) ? (
            <div
              class="ytpp-telemetry-bar"
              aria-label="Live stream telemetry"
              title={
                video.mediaInfo.audioTrackName
                  ? `Audio track: ${video.mediaInfo.audioTrackName}`
                  : undefined
              }
            >
              <span class="ytpp-telemetry-dot" aria-hidden="true" />
              {formatTelemetryParts(video.mediaInfo).length > 0 ? (
                <span class="ytpp-mono" style={{ color: 'var(--ytpp-text)', fontWeight: 600 }}>
                  {formatTelemetryParts(video.mediaInfo).join(' • ')}
                </span>
              ) : null}
              {video.mediaInfo.isHdr ? (
                <span class="ytpp-badge ytpp-badge-prism" style={{ padding: '0 5px', fontSize: '9.5px' }}>
                  HDR
                </span>
              ) : null}
              {video.mediaInfo.audioTrackOriginalForced ? (
                <span
                  class="ytpp-badge ytpp-badge-emerald"
                  style={{ padding: '0 5px', fontSize: '9.5px' }}
                  title={video.mediaInfo.audioTrackName ?? 'Switched back to Original audio'}
                >
                  Original Audio
                </span>
              ) : video.mediaInfo.audioTrackName ? (
                <span style={{ fontSize: '10.5px', color: 'var(--ytpp-text-muted)' }}>
                  {video.mediaInfo.audioTrackName}
                </span>
              ) : null}
            </div>
          ) : null}

          <div class="ytpp-qc-inline" aria-label="Quality and codec quick lock">
            <div class="ytpp-qc-row">
              <label class="ytpp-qc-label" htmlFor="ytpp-popup-quality">
                Quality Lock
              </label>
              <select
                id="ytpp-popup-quality"
                class="ytpp-select ytpp-select-sm"
                style={{ width: '120px' }}
                value={settings.enhancer.quality.enabled ? settings.enhancer.quality.targetQuality : 'auto'}
                onChange={(e) =>
                  void handleQualityChange(
                    (e.currentTarget as HTMLSelectElement).value as VideoQualityLevel,
                  )
                }
              >
                {QUICK_QUALITIES.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>

            <div class="ytpp-qc-row">
              <span class="ytpp-qc-label">Codec Lock</span>
              <div class="ytpp-codec-pills" role="group" aria-label="Quick codec preset">
                {QUICK_CODECS.map((c) => {
                  const activePreset = settings.enhancer.codec.enabled
                    ? settings.enhancer.codec.preset
                    : 'auto';
                  const isActive = activePreset === c.value;
                  return (
                    <button
                      key={c.value}
                      type="button"
                      class={`ytpp-codec-pill ${isActive ? 'is-active' : ''}`}
                      aria-pressed={isActive}
                      title="Applies to new videos or after refreshing this tab"
                      onClick={() => void handleCodecChange(c.value)}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <div class="ytpp-section-title" style={{ marginBottom: '5px' }}>
              <span>Playback Speed</span>
            </div>
            <div class="ytpp-speed-pills" role="group" aria-label="Quick playback speed">
              {QUICK_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  class={`ytpp-speed-pill ytpp-num ${
                    Math.abs(video.playbackRate - spd) < 0.01 ? 'is-active' : ''
                  }`}
                  onClick={() => void handleSpeed(spd)}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          <div class="ytpp-audio-row">
            <IconVolume size={14} />
            <label class="ytpp-sr-only" htmlFor="ytpp-popup-boost">
              Audio Boost
            </label>
            <input
              id="ytpp-popup-boost"
              type="range"
              class="ytpp-range"
              min={100}
              max={300}
              step={10}
              value={video.audio.boostPercent}
              onInput={(e) =>
                void handleAudioBoost(Number((e.currentTarget as HTMLInputElement).value))
              }
            />
            <span class="ytpp-mono" style={{ fontSize: '11.5px', minWidth: '38px', textAlign: 'right' }}>
              {video.audio.boostPercent}%
            </span>
            <button
              type="button"
              class={`ytpp-btn ytpp-btn-sm ${video.audio.nightMode ? 'ytpp-btn-indigo' : ''}`}
              aria-pressed={video.audio.nightMode}
              onClick={() => void handleNightMode()}
              title="Toggle Night Mode audio compressor"
            >
              <IconMoon size={12} />
              <span>Night</span>
            </button>
          </div>

          <div class="ytpp-quick-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            <button type="button" class="ytpp-quick-action" onClick={() => void handleScreenshot()}>
              <IconCamera size={13} />
              <span>Shot</span>
            </button>

            <button
              type="button"
              class={`ytpp-quick-action ${video.abLoop.active ? 'is-active' : ''}`}
              onClick={() => void handleOpenPalette()}
              title="A-B Loop status (click to configure in Command Palette)"
            >
              <IconRepeat size={13} />
              <span>
                {video.abLoop.active && video.abLoop.a !== null && video.abLoop.b !== null
                  ? `${formatTimestamp(video.abLoop.a)}–${formatTimestamp(video.abLoop.b)}`
                  : 'A-B'}
              </span>
            </button>

            <button
              type="button"
              class="ytpp-quick-action"
              disabled={bookmarking}
              onClick={() => void handleBookmark()}
            >
              <IconBookmark size={13} />
              <span>Mark</span>
            </button>

            <button type="button" class="ytpp-quick-action" onClick={() => void handleTogglePip()}>
              <IconPip size={13} />
              <span>PiP</span>
            </button>
          </div>

          <div class="ytpp-quick-grid">
            <button
              type="button"
              class={`ytpp-quick-action ${isWhitelisted ? 'is-active' : ''}`}
              aria-pressed={isWhitelisted}
              onClick={() => void handleToggleWhitelist()}
              title="Whitelist channel in SponsorBlock"
            >
              <IconShield size={13} />
              <span>{isWhitelisted ? 'Allowed' : 'Whitelist'}</span>
            </button>

            <button
              type="button"
              class={`ytpp-quick-action ${isChannelBlocked ? 'ytpp-btn-danger' : ''}`}
              aria-pressed={isChannelBlocked}
              onClick={() => void handleBlockChannel()}
              title="Block this channel from YouTube feeds"
            >
              <IconBan size={13} />
              <span>{isChannelBlocked ? 'Blocked' : 'Block Ch'}</span>
            </button>

            <button
              type="button"
              class="ytpp-quick-action"
              onClick={() => void handleOpenSponsorSubmit()}
            >
              <IconFlag size={13} />
              <span>Submit SB</span>
            </button>
          </div>
        </section>
      ) : (
        <section class="ytpp-card ytpp-card-pad" aria-label="YouTube context notice">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <div>
              <strong style={{ fontSize: '12.5px' }}>
                {tabContext.isYouTube ? 'Browsing YouTube' : 'Open YouTube for Live Video Controls'}
              </strong>
              <p class="ytpp-toggle-desc" style={{ margin: '2px 0 0' }}>
                {tabContext.isYouTube
                  ? 'Play a video for speed pills, audio boost, screenshots, bookmarks, and A-B loop.'
                  : 'Presets, Element Controller, History, and SponsorBlock settings stay ready offline.'}
              </p>
            </div>
          </div>
        </section>
      )}

      <section class="ytpp-card ytpp-card-pad" aria-label="Playback guards quick toggles">
        <div class="ytpp-section-title">
          <span>Playback Guards</span>
          <span class="ytpp-badge ytpp-badge-emerald ytpp-num">
            {QUICK_GUARDS.filter((g) => settings.enhancer.playbackGuards[g.key]).length}/4 active
          </span>
        </div>
        <div class="ytpp-guards-grid" role="group" aria-label="Toggle playback guards">
          {QUICK_GUARDS.map((guard) => {
            const active = settings.enhancer.playbackGuards[guard.key];
            return (
              <button
                key={guard.key}
                type="button"
                class={`ytpp-guard-pill ${active ? 'is-active' : ''}`}
                aria-pressed={active}
                title={guard.title}
                onClick={() => void handleToggleGuard(guard.key)}
              >
                <span>{guard.label}</span>
                <span class="ytpp-guard-dot" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Quick element presets">
        <div class="ytpp-section-title">
          <span>Element Presets</span>
          <span class="ytpp-badge ytpp-num">{settings.elements.enabledRuleIds.length} active</span>
        </div>
        <div class="ytpp-preset-chips">
          {allPresets.map((preset) => {
            const isActive = settings.elements.activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                class={`ytpp-preset-chip ${isActive ? 'is-active' : ''}`}
                aria-pressed={isActive}
                onClick={() => void handleApplyPreset(preset.id)}
                title={preset.description}
              >
                <span class="ytpp-preset-chip-name">{preset.name}</span>
                <span class="ytpp-preset-chip-count ytpp-num">{preset.enabledRuleIds.length}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div class="ytpp-cta-row">
        <button
          type="button"
          class="ytpp-btn ytpp-btn-primary"
          onClick={() => void handleStartPicker()}
        >
          <IconCrosshair size={14} />
          <span>Visual Picker</span>
        </button>
        <button
          type="button"
          class="ytpp-btn"
          onClick={() => void handleOpenPalette()}
          title="Open Command Palette (Alt+K)"
        >
          <IconTerminal size={14} />
          <span>Palette (Alt+K)</span>
        </button>
      </div>
    </>
  );
}
