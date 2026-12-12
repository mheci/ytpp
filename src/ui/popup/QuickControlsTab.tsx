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
  IconExternalLink,
  IconMoon,
  IconPip,
  IconRepeat,
  IconShield,
  IconTerminal,
  IconVolume,
} from '../components/Icons';
import {
  areAllFeaturesOff,
  dispatchTabAction,
  openDashboard,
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
  { value: 'h264', label: 'H.264 / AVC' },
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

/**
 * Formats live stream telemetry without duplicate "HDR" tokens
 * (e.g. strips trailing "HDR" from qualityLabel so HDR appears once as a crisp chip).
 */
function buildTelemetryDisplay(info: ActiveMediaStreamInfo): {
  summary: string;
  showHdrChip: boolean;
} {
  const parts: string[] = [];
  const labelHasHdr = Boolean(info.qualityLabel && /\bHDR\b/i.test(info.qualityLabel));
  const cleanLabel = info.qualityLabel
    ? info.qualityLabel.replace(/\s*\bHDR\b/gi, '').trim()
    : null;

  if (cleanLabel) {
    parts.push(cleanLabel);
  } else if (info.resolution) {
    parts.push(info.fps && info.fps > 30 ? `${info.resolution}@${info.fps}` : info.resolution);
  }
  if (info.videoCodec) parts.push(info.videoCodec);
  if (info.audioCodec) parts.push(info.audioCodec);

  return {
    summary: parts.join(' • '),
    showHdrChip: Boolean(info.isHdr || labelHasHdr),
  };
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
  const allOff = areAllFeaturesOff(settings);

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
    const label = QUICK_QUALITIES.find((q) => q.value === targetQuality)?.label ?? targetQuality;
    if (res.ok && res.data.ok) {
      onReplaceSettings({
        ...settings,
        enhancer: { ...settings.enhancer, quality: nextQuality },
      });
      onNotify('success', enabled ? `Quality locked to ${label}` : 'Quality set to Auto');
    } else {
      await onUpdateSettings({ enhancer: { quality: { enabled, targetQuality } } });
      onNotify('success', enabled ? `Quality lock saved (${label})` : 'Quality set to Auto');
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
          ? `Codec set to ${label} - refresh tab to apply to current video`
          : `Codec set to ${label}`,
      );
    } else {
      await onUpdateSettings({ enhancer: { codec: { preset, ...flags } } });
      onNotify('info', `Codec saved (${label}) - applies on next video or refresh`);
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
    const clamped = Math.max(0, Math.min(300, Math.round(boostPercent)));
    const nextAudio = { ...settings.enhancer.audio, boostPercent: clamped };
    onReplaceSettings({
      ...settings,
      enhancer: { ...settings.enhancer, audio: nextAudio },
    });
    if (video) {
      onVideoStateChange({
        ...video,
        audio: nextAudio,
      });
    }
    await sendMessage({ type: 'UI_SET_AUDIO', boostPercent: clamped });
  };

  const handleNightMode = async () => {
    const nightMode = !settings.enhancer.audio.nightMode;
    const nextAudio = { ...settings.enhancer.audio, nightMode };
    onReplaceSettings({
      ...settings,
      enhancer: { ...settings.enhancer, audio: nextAudio },
    });
    if (video) {
      onVideoStateChange({
        ...video,
        audio: nextAudio,
      });
    }
    const res = await sendMessage({ type: 'UI_SET_AUDIO', nightMode });
    if (res.ok) {
      onNotify('info', nightMode ? 'Night Mode compressor enabled (all tabs)' : 'Night Mode disabled');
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
          enabled: true,
          blockedChannels: [...settings.feedFilters.blockedChannels, entry],
        },
      });
    }
    onNotify('success', `Blocked ${entry.label} from feeds`);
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
          enabled: resolvedIds.length > 0 ? true : settings.elements.enabled,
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
      onNotify('info', 'Element Picker active - click any element on YouTube');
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

  const telemetry = video?.mediaInfo ? buildTelemetryDisplay(video.mediaInfo) : null;

  return (
    <>
      {allOff ? (
        <section class="ytpp-off-callout" aria-label="Default off onboarding">
          <div class="ytpp-off-callout-dots ytpp-dot-matrix" aria-hidden="true" />
          <div style={{ minWidth: 0, position: 'relative' }}>
            <p class="ytpp-off-callout-title">All features are OFF by default</p>
            <p class="ytpp-off-callout-desc">
              Zero footprint on YouTube until you opt in. Toggle modules below or in Dashboard.
            </p>
          </div>
          <button
            type="button"
            class="ytpp-btn ytpp-btn-primary ytpp-btn-sm"
            style={{ position: 'relative' }}
            onClick={() => void openDashboard('overview')}
          >
            <IconExternalLink size={12} />
            <span>Configure</span>
          </button>
        </section>
      ) : null}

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

          {telemetry &&
          (telemetry.summary ||
            telemetry.showHdrChip ||
            video.mediaInfo?.audioTrackOriginalForced ||
            video.mediaInfo?.audioTrackName) ? (
            <div
              class="ytpp-telemetry-bar"
              aria-label="Live stream telemetry"
              title={
                video.mediaInfo?.audioTrackName
                  ? `Audio track: ${video.mediaInfo.audioTrackName}`
                  : undefined
              }
            >
              <span class="ytpp-telemetry-dot" aria-hidden="true" />
              {telemetry.summary ? (
                <span class="ytpp-mono" style={{ color: 'var(--ytpp-text)', fontWeight: 600 }}>
                  {telemetry.summary}
                </span>
              ) : null}
              {telemetry.showHdrChip ? (
                <span class="ytpp-badge ytpp-badge-accent" style={{ padding: '0 5px', fontSize: '9.5px' }}>
                  HDR
                </span>
              ) : null}
              {video.mediaInfo?.audioTrackOriginalForced ? (
                <span
                  class="ytpp-badge ytpp-badge-emerald"
                  style={{ padding: '0 5px', fontSize: '9.5px' }}
                  title={video.mediaInfo.audioTrackName ?? 'Switched back to Original audio'}
                >
                  Original Audio
                </span>
              ) : video.mediaInfo?.audioTrackName ? (
                <span style={{ fontSize: '10.5px', color: 'var(--ytpp-text-muted)' }}>
                  {video.mediaInfo.audioTrackName}
                </span>
              ) : null}
            </div>
          ) : null}

          <div class="ytpp-qc-inline" aria-label="Quality and codec quick lock">
            <div class="ytpp-qc-col">
              <label class="ytpp-qc-label" htmlFor="ytpp-popup-quality">
                Quality Lock
              </label>
              <select
                id="ytpp-popup-quality"
                class="ytpp-select ytpp-select-sm"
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

            <div class="ytpp-qc-col">
              <label class="ytpp-qc-label" htmlFor="ytpp-popup-codec">
                Codec Lock
              </label>
              <select
                id="ytpp-popup-codec"
                class="ytpp-select ytpp-select-sm"
                value={settings.enhancer.codec.enabled ? settings.enhancer.codec.preset : 'auto'}
                onChange={(e) =>
                  void handleCodecChange(
                    (e.currentTarget as HTMLSelectElement).value as CodecPreset,
                  )
                }
              >
                {QUICK_CODECS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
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
              Volume Control (All YouTube Tabs)
            </label>
            <input
              id="ytpp-popup-boost"
              type="range"
              class="ytpp-range"
              min={0}
              max={300}
              step={5}
              value={settings.enhancer.audio.boostPercent}
              onInput={(e) =>
                void handleAudioBoost(Number((e.currentTarget as HTMLInputElement).value))
              }
            />
            <button
              type="button"
              class="ytpp-btn ytpp-btn-ghost ytpp-mono"
              style={{ fontSize: '11.5px', minWidth: '42px', padding: '2px 5px', textAlign: 'right' }}
              title="Click to reset volume to 100%"
              onClick={() => void handleAudioBoost(100)}
            >
              {settings.enhancer.audio.boostPercent}%
            </button>
            <button
              type="button"
              class={`ytpp-btn ytpp-btn-sm ${settings.enhancer.audio.nightMode ? 'ytpp-btn-primary' : ''}`}
              aria-pressed={settings.enhancer.audio.nightMode}
              onClick={() => void handleNightMode()}
              title="Toggle Night Mode audio compressor across all tabs"
            >
              <IconMoon size={12} />
              <span>Night</span>
            </button>
          </div>

          {/* Uniform single-line 3x2 action buttons */}
          <div class="ytpp-quick-grid">
            <button type="button" class="ytpp-quick-action" onClick={() => void handleScreenshot()}>
              <IconCamera size={13} />
              <span>Screenshot</span>
            </button>

            <button
              type="button"
              class={`ytpp-quick-action ${video.abLoop.active ? 'is-active' : ''}`}
              onClick={() => void handleOpenPalette()}
              title={
                video.abLoop.active && video.abLoop.a !== null && video.abLoop.b !== null
                  ? `A-B Loop active: ${formatTimestamp(video.abLoop.a)}–${formatTimestamp(video.abLoop.b)}`
                  : 'Configure A-B Loop in Command Palette'
              }
            >
              <IconRepeat size={13} />
              <span>A-B Loop</span>
            </button>

            <button
              type="button"
              class="ytpp-quick-action"
              disabled={bookmarking}
              onClick={() => void handleBookmark()}
            >
              <IconBookmark size={13} />
              <span>Bookmark</span>
            </button>

            <button type="button" class="ytpp-quick-action" onClick={() => void handleTogglePip()}>
              <IconPip size={13} />
              <span>PiP</span>
            </button>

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
          </div>
        </section>
      ) : (
        <section class="ytpp-card ytpp-card-pad" style={{ padding: '11px 12px' }} aria-label="Global volume control">
          <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
            <span>Volume Control (All Tabs)</span>
            <span class="ytpp-badge ytpp-num">{settings.enhancer.audio.boostPercent}%</span>
          </div>
          <div class="ytpp-audio-row">
            <IconVolume size={14} />
            <label class="ytpp-sr-only" htmlFor="ytpp-popup-global-boost">
              Volume Control (All YouTube Tabs)
            </label>
            <input
              id="ytpp-popup-global-boost"
              type="range"
              class="ytpp-range"
              min={0}
              max={300}
              step={5}
              value={settings.enhancer.audio.boostPercent}
              onInput={(e) =>
                void handleAudioBoost(Number((e.currentTarget as HTMLInputElement).value))
              }
            />
            <button
              type="button"
              class="ytpp-btn ytpp-btn-ghost ytpp-mono"
              style={{ fontSize: '11.5px', minWidth: '42px', padding: '2px 5px', textAlign: 'right' }}
              title="Click to reset volume to 100%"
              onClick={() => void handleAudioBoost(100)}
            >
              {settings.enhancer.audio.boostPercent}%
            </button>
            <button
              type="button"
              class={`ytpp-btn ytpp-btn-sm ${settings.enhancer.audio.nightMode ? 'ytpp-btn-primary' : ''}`}
              aria-pressed={settings.enhancer.audio.nightMode}
              onClick={() => void handleNightMode()}
              title="Toggle Night Mode audio compressor across all tabs"
            >
              <IconMoon size={12} />
              <span>Night</span>
            </button>
          </div>
        </section>
      )}

      <section class="ytpp-card ytpp-card-pad" style={{ padding: '11px 12px' }} aria-label="Playback guards quick toggles">
        <div class="ytpp-section-title" style={{ marginBottom: '8px' }}>
          <span>Playback Guards</span>
          <span class="ytpp-badge ytpp-num">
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

      <section class="ytpp-card ytpp-card-pad" style={{ padding: '11px 12px' }} aria-label="Quick element presets">
        <div class="ytpp-section-title" style={{ marginBottom: '8px' }}>
          <span>Element Presets</span>
          <span class="ytpp-badge ytpp-num">{settings.elements.enabledRuleIds.length} active</span>
        </div>
        <div class="ytpp-preset-chips">
          {allPresets.map((preset) => {
            const isActive =
              settings.elements.enabled && settings.elements.activePresetId === preset.id;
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
          <span>Palette</span>
        </button>
      </div>
    </>
  );
}
