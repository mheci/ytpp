import type { JSX } from 'preact';
import type {
  ChannelDefaultTab,
  CodecPreset,
  QualityFallbackStrategy,
  VideoQualityLevel,
  YTPPSettings,
} from '@shared/types';
import { ToggleSwitch } from '../components/Controls';
import { IconAlertTriangle, IconCpu, IconFilm, IconShield, IconTrash } from '../components/Icons';
import type { SettingsPatch } from '../lib/api';

interface EnhancerViewProps {
  settings: YTPPSettings;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const QUALITY_LEVEL_OPTIONS: ReadonlyArray<{ value: VideoQualityLevel; label: string }> = [
  { value: 'auto', label: 'Auto (YouTube Default)' },
  { value: 'highres', label: '4320p (8K)' },
  { value: 'hd2160', label: '2160p (4K)' },
  { value: 'hd1440', label: '1440p (2K)' },
  { value: 'hd1080', label: '1080p (Full HD)' },
  { value: 'hd720', label: '720p (HD)' },
  { value: 'large', label: '480p' },
  { value: 'medium', label: '360p' },
  { value: 'small', label: '240p' },
  { value: 'tiny', label: '144p' },
];

const CODEC_PRESETS: ReadonlyArray<{ value: CodecPreset; label: string }> = [
  { value: 'auto', label: 'Auto (Default)' },
  { value: 'h264', label: 'Force H.264 / AVC' },
  { value: 'vp9', label: 'Prefer VP9 (Block AV1)' },
  { value: 'av1', label: 'Prefer AV1 (Block VP9)' },
  { value: 'custom', label: 'Custom' },
];

const SHORTCUTS_REFERENCE: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: 'Alt + K', action: 'Open YTPP Command Palette (opt-in)' },
  { keys: 'Hold Space', action: 'Temporary Speed Boost (customizable)' },
  { keys: '[ / ]', action: 'Decrease / Increase Playback Speed' },
  { keys: '\\', action: 'Reset Playback Speed to Default' },
  { keys: 'Alt + [ / ] / \\', action: 'Set A-B Loop Start / End / Clear' },
  { keys: 'Alt + , / .', action: 'Step Video Frame Back / Forward' },
  { keys: 'Alt + J', action: 'Instant Replay (Jump Back)' },
  { keys: 'Alt + B', action: 'Save Timestamped Video Bookmark' },
  { keys: 'Alt + Shift + E', action: 'Launch Visual Element Picker' },
  { keys: 'R / S / Esc', action: 'Smart Resume / Start 0:00 / Dismiss Prompt' },
];

function qualityDisplayLabel(level: VideoQualityLevel): string {
  return QUALITY_LEVEL_OPTIONS.find((q) => q.value === level)?.label ?? level;
}

export function EnhancerView({
  settings,
  onUpdateSettings,
  onNotify,
}: EnhancerViewProps): JSX.Element {
  const enh = settings.enhancer;
  const savedChannelSpeeds = Object.entries(enh.speed.channelSpeeds);
  const savedChannelQualities = Object.entries(enh.quality.channelQualities);

  const blockedCodecCount =
    Number(enh.codec.blockAv1) + Number(enh.codec.blockVp9) + Number(enh.codec.blockH264);
  const disableBlockAv1 = !enh.codec.blockAv1 && blockedCodecCount >= 2;
  const disableBlockVp9 = !enh.codec.blockVp9 && blockedCodecCount >= 2;
  const disableBlockH264 = !enh.codec.blockH264 && blockedCodecCount >= 2;

  const activeGuardsCount = [
    enh.playbackGuards.disableStableVolume,
    enh.playbackGuards.disableAmbientMode,
    enh.playbackGuards.disableVoiceBoost,
    enh.playbackGuards.blockAutoDubbed,
  ].filter(Boolean).length;

  const handleRemoveChannelQuality = async (channelKey: string) => {
    const next = { ...enh.quality.channelQualities };
    delete next[channelKey];
    await onUpdateSettings({
      enhancer: {
        quality: { channelQualities: next },
      },
    });
    onNotify('info', `Cleared quality override for ${channelKey}`);
  };

  const handleSelectCodecPreset = async (preset: CodecPreset) => {
    if (preset === 'auto') {
      await onUpdateSettings({
        enhancer: {
          codec: {
            enabled: false,
            preset: 'auto',
            blockAv1: false,
            blockVp9: false,
            blockH264: false,
          },
        },
      });
      return;
    }
    if (preset === 'h264') {
      await onUpdateSettings({
        enhancer: {
          codec: {
            enabled: true,
            preset: 'h264',
            blockAv1: true,
            blockVp9: true,
            blockH264: false,
          },
        },
      });
      return;
    }
    if (preset === 'vp9') {
      await onUpdateSettings({
        enhancer: {
          codec: {
            enabled: true,
            preset: 'vp9',
            blockAv1: true,
            blockVp9: false,
            blockH264: false,
          },
        },
      });
      return;
    }
    if (preset === 'av1') {
      await onUpdateSettings({
        enhancer: {
          codec: {
            enabled: true,
            preset: 'av1',
            blockAv1: false,
            blockVp9: true,
            blockH264: false,
          },
        },
      });
      return;
    }
    await onUpdateSettings({
      enhancer: {
        codec: {
          enabled: true,
          preset: 'custom',
        },
      },
    });
  };

  const handleToggleCodecBlock = async (
    key: 'blockAv1' | 'blockVp9' | 'blockH264',
    nextVal: boolean,
  ) => {
    const candidate = {
      blockAv1: key === 'blockAv1' ? nextVal : enh.codec.blockAv1,
      blockVp9: key === 'blockVp9' ? nextVal : enh.codec.blockVp9,
      blockH264: key === 'blockH264' ? nextVal : enh.codec.blockH264,
    };
    if (candidate.blockAv1 && candidate.blockVp9 && candidate.blockH264) {
      onNotify(
        'error',
        'Safety Guard: At least one video codec (AV1, VP9, or H.264) must remain unblocked.',
      );
      return;
    }
    await onUpdateSettings({
      enhancer: {
        codec: {
          enabled: true,
          preset: 'custom',
          [key]: nextVal,
        },
      },
    });
  };

  const handleRemoveChannelSpeed = async (channelKey: string) => {
    const next = { ...enh.speed.channelSpeeds };
    delete next[channelKey];
    await onUpdateSettings({
      enhancer: {
        speed: { channelSpeeds: next },
      },
    });
    onNotify('info', `Cleared saved speed for ${channelKey}`);
  };

  return (
    <>
      {/* 1. Quality & Codec Lock */}
      <section class="ytpp-grid-2" aria-label="Playback quality and codec lock studio">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <IconFilm size={14} />
              <span>Playback Quality Lock</span>
            </span>
            <span class={`ytpp-badge ${enh.quality.enabled ? 'ytpp-badge-accent' : ''}`}>
              {enh.quality.enabled ? qualityDisplayLabel(enh.quality.targetQuality) : 'Auto'}
            </span>
          </div>

          <ToggleSwitch
            id="ytpp-ql-enabled"
            label="Enable Playback Quality Lock"
            description="Automatically lock YouTube videos to your preferred resolution on load and SPA nav."
            checked={enh.quality.enabled}
            onChange={(enabled) => void onUpdateSettings({ enhancer: { quality: { enabled } } })}
          />

          <div class="ytpp-grid-2" style={{ margin: '10px 0' }}>
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-ql-target">
                <span>Target Quality</span>
              </label>
              <select
                id="ytpp-ql-target"
                class="ytpp-select"
                value={enh.quality.targetQuality}
                onChange={(e) => {
                  const targetQuality = (e.currentTarget as HTMLSelectElement)
                    .value as VideoQualityLevel;
                  void onUpdateSettings({
                    enhancer: {
                      quality: {
                        targetQuality,
                        enabled: targetQuality !== 'auto' ? true : enh.quality.enabled,
                      },
                    },
                  });
                }}
              >
                {QUALITY_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-ql-fallback">
                <span>Fallback Strategy</span>
              </label>
              <select
                id="ytpp-ql-fallback"
                class="ytpp-select"
                value={enh.quality.fallbackStrategy}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      quality: {
                        fallbackStrategy: (e.currentTarget as HTMLSelectElement)
                          .value as QualityFallbackStrategy,
                      },
                    },
                  })
                }
              >
                <option value="nearest-lower">Nearest Lower</option>
                <option value="nearest-higher">Nearest Higher</option>
              </select>
            </div>
          </div>

          <ToggleSwitch
            id="ytpp-ql-antidowngrade"
            label="Strict Anti-Downgrade Lock"
            description="Lock against YouTube ABR downgrades during playback."
            checked={enh.quality.lockAgainstDowngrade}
            onChange={(lockAgainstDowngrade) =>
              void onUpdateSettings({ enhancer: { quality: { lockAgainstDowngrade } } })
            }
          />
          <ToggleSwitch
            id="ytpp-ql-manual"
            label="Respect Manual Player Override"
            description="Pause lock for the current video if you pick a resolution in YouTube's gear menu."
            checked={enh.quality.respectManualOverride}
            onChange={(respectManualOverride) =>
              void onUpdateSettings({ enhancer: { quality: { respectManualOverride } } })
            }
          />
          <ToggleSwitch
            id="ytpp-ql-paygated"
            label="Skip Paygated-Only Bitrates"
            description="Avoid selecting YouTube Premium-only Enhanced Bitrate tiers."
            checked={enh.quality.skipPaygatedOnly}
            onChange={(skipPaygatedOnly) =>
              void onUpdateSettings({ enhancer: { quality: { skipPaygatedOnly } } })
            }
          />

          {savedChannelQualities.length > 0 ? (
            <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--ytpp-border)' }}>
              <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
                <span>Saved Per-Channel Quality Overrides ({savedChannelQualities.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                {savedChannelQualities.map(([channelKey, level]) => (
                  <div class="ytpp-timeline-item" key={channelKey}>
                    <span class="ytpp-mono">{channelKey}</span>
                    <span class="ytpp-badge ytpp-badge-accent">{qualityDisplayLabel(level)}</span>
                    <button
                      type="button"
                      class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                      aria-label={`Remove quality override for ${channelKey}`}
                      onClick={() => void handleRemoveChannelQuality(channelKey)}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <IconCpu size={14} />
              <span>Video Codec Lock</span>
            </span>
            <span class={`ytpp-badge ${enh.codec.enabled ? 'ytpp-badge-accent' : ''}`}>
              {enh.codec.enabled ? enh.codec.preset.toUpperCase() : 'AUTO'}
            </span>
          </div>

          <ToggleSwitch
            id="ytpp-codec-enabled"
            label="Enable Video Codec Lock"
            description="Control AV1, VP9, H.264, 60fps, and HDR decoding at document_start."
            checked={enh.codec.enabled}
            onChange={(enabled) => void onUpdateSettings({ enhancer: { codec: { enabled } } })}
          />

          <div style={{ margin: '10px 0' }}>
            <div class="ytpp-field-label" style={{ marginBottom: '6px' }}>
              <span>Codec Preset</span>
            </div>
            <div class="ytpp-pill-strip" role="group" aria-label="Video codec presets">
              {CODEC_PRESETS.map((p) => {
                const isActive = enh.codec.preset === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    class={`ytpp-pill ${isActive ? 'is-active' : ''}`}
                    aria-pressed={isActive}
                    onClick={() => void handleSelectCodecPreset(p.value)}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <ToggleSwitch
            id="ytpp-codec-av1"
            label="Block AV1"
            description="Saves CPU/battery on hardware without AV1 decode."
            checked={enh.codec.blockAv1}
            disabled={disableBlockAv1}
            onChange={(val) => void handleToggleCodecBlock('blockAv1', val)}
          />
          <ToggleSwitch
            id="ytpp-codec-vp9"
            label="Block VP9"
            description="Disable VP9/VP8 video streams."
            checked={enh.codec.blockVp9}
            disabled={disableBlockVp9}
            onChange={(val) => void handleToggleCodecBlock('blockVp9', val)}
          />
          <ToggleSwitch
            id="ytpp-codec-h264"
            label="Block H.264 (AVC)"
            description="Prefer modern VP9/AV1 codecs over legacy H.264."
            checked={enh.codec.blockH264}
            disabled={disableBlockH264}
            onChange={(val) => void handleToggleCodecBlock('blockH264', val)}
          />
          <ToggleSwitch
            id="ytpp-codec-60fps"
            label="Block 60fps / HFR (> 30fps)"
            description="Cap high-framerate streams to 30fps for lower GPU usage & bandwidth."
            checked={enh.codec.block60fps}
            onChange={(block60fps) =>
              void onUpdateSettings({
                enhancer: { codec: { enabled: true, block60fps } },
              })
            }
          />
          <ToggleSwitch
            id="ytpp-codec-hdr"
            label="Block HDR"
            description="Force standard SDR color space instead of PQ/HLG 10-bit HDR."
            checked={enh.codec.blockHdr}
            onChange={(blockHdr) =>
              void onUpdateSettings({
                enhancer: { codec: { enabled: true, blockHdr } },
              })
            }
          />

          {blockedCodecCount >= 2 ? (
            <div class="ytpp-safety-notice" role="status" style={{ marginTop: '10px' }}>
              <IconAlertTriangle size={15} />
              <span>
                <strong>Safety Guard Active:</strong> At least one video codec (AV1, VP9, or H.264)
                remains unblocked so YouTube playback can never break.
              </span>
            </div>
          ) : null}

          <p class="ytpp-field-hint" style={{ margin: '10px 0 0' }}>
            Codec changes apply automatically to new videos or after refreshing the current tab.
          </p>
        </div>
      </section>

      {/* 2. Audio & Visual Playback Guards */}
      <section class="ytpp-card ytpp-card-pad" aria-label="Audio and visual playback guards">
        <div class="ytpp-section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <IconShield size={14} />
            <span>Audio &amp; Visual Playback Guards</span>
          </span>
          <span class={`ytpp-badge ytpp-num ${activeGuardsCount > 0 ? 'ytpp-badge-emerald' : ''}`}>
            {activeGuardsCount}/4 Active
          </span>
        </div>

        <div class="ytpp-grid-2">
          <div>
            <ToggleSwitch
              id="ytpp-guard-stable-vol"
              label="Block Stable Volume"
              description="Disables YouTube's dynamic volume compression (yt-player-drc & DRC audio tracks) for unmodified dynamic range."
              checked={enh.playbackGuards.disableStableVolume}
              onChange={(disableStableVolume) =>
                void onUpdateSettings({ enhancer: { playbackGuards: { disableStableVolume } } })
              }
            />
            <ToggleSwitch
              id="ytpp-guard-ambient"
              label="Block Ambient Mode"
              description="Disables YouTube's cinematic glow at both CSS and player engine level to eliminate background GPU canvas overhead."
              checked={enh.playbackGuards.disableAmbientMode}
              onChange={(disableAmbientMode) =>
                void onUpdateSettings({ enhancer: { playbackGuards: { disableAmbientMode } } })
              }
            />
            <ToggleSwitch
              id="ytpp-guard-voice-boost"
              label="Block Voice Boost"
              description="Disables YouTube's speech/voice boost audio filter so dialogue and music remain uncolored."
              checked={enh.playbackGuards.disableVoiceBoost}
              onChange={(disableVoiceBoost) =>
                void onUpdateSettings({ enhancer: { playbackGuards: { disableVoiceBoost } } })
              }
            />
          </div>

          <div>
            <ToggleSwitch
              id="ytpp-guard-autodub"
              label="Block Auto-Dubbed Videos (Force Original Audio)"
              description="Automatically detects AI auto-dubbed tracks and switches playback back to the creator's Original audio track (while respecting manual audio changes in the gear menu)."
              checked={enh.playbackGuards.blockAutoDubbed}
              onChange={(blockAutoDubbed) =>
                void onUpdateSettings({ enhancer: { playbackGuards: { blockAutoDubbed } } })
              }
            />
            <ToggleSwitch
              id="ytpp-guard-toast"
              label="Show Guard Notifications"
              description="Display a subtle on-player toast whenever an Auto-Dubbed track is automatically switched back to Original."
              checked={enh.playbackGuards.showGuardToast}
              onChange={(showGuardToast) =>
                void onUpdateSettings({ enhancer: { playbackGuards: { showGuardToast } } })
              }
            />
          </div>
        </div>
      </section>

      {/* 3. Speed & Audio */}
      <section class="ytpp-grid-2" aria-label="Playback speed and audio studio">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Playback Speed Engine</span>
            <span class={`ytpp-badge ytpp-num ${enh.speed.enabled ? 'ytpp-badge-accent' : ''}`}>
              {enh.speed.enabled ? `${enh.speed.defaultSpeed}x` : 'Off'}
            </span>
          </div>

          <ToggleSwitch
            id="ytpp-enh-speed-enabled"
            label="Enable Custom Playback Speed"
            description="Apply default playback speed, per-channel speed memory, and hold-Space boost."
            checked={enh.speed.enabled}
            onChange={(enabled) =>
              void onUpdateSettings({ enhancer: { speed: { enabled } } })
            }
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', margin: '10px 0' }}>
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-enh-defspeed">
                <span>Default Playback Speed</span>
                <span class="ytpp-mono">{enh.speed.defaultSpeed.toFixed(2)}x</span>
              </label>
              <input
                id="ytpp-enh-defspeed"
                type="range"
                class="ytpp-range"
                min={0.25}
                max={3}
                step={0.05}
                disabled={!enh.speed.enabled}
                value={enh.speed.defaultSpeed}
                onInput={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      speed: { defaultSpeed: Number((e.currentTarget as HTMLInputElement).value) },
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-grid-2">
              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-enh-step">
                  <span>Speed Step</span>
                </label>
                <select
                  id="ytpp-enh-step"
                  class="ytpp-select"
                  disabled={!enh.speed.enabled}
                  value={enh.speed.step}
                  onChange={(e) =>
                    void onUpdateSettings({
                      enhancer: {
                        speed: { step: Number((e.currentTarget as HTMLSelectElement).value) },
                      },
                    })
                  }
                >
                  <option value={0.05}>0.05x</option>
                  <option value={0.1}>0.10x</option>
                  <option value={0.25}>0.25x</option>
                  <option value={0.5}>0.50x</option>
                </select>
              </div>

              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-enh-holdspeed">
                  <span>Hold-Space Boost</span>
                </label>
                <select
                  id="ytpp-enh-holdspeed"
                  class="ytpp-select"
                  disabled={!enh.speed.enabled}
                  value={enh.speed.holdBoostSpeed}
                  onChange={(e) =>
                    void onUpdateSettings({
                      enhancer: {
                        speed: {
                          holdBoostSpeed: Number((e.currentTarget as HTMLSelectElement).value),
                        },
                      },
                    })
                  }
                >
                  <option value={1.5}>1.5x</option>
                  <option value={2}>2.0x</option>
                  <option value={2.5}>2.5x</option>
                  <option value={3}>3.0x</option>
                  <option value={4}>4.0x</option>
                </select>
              </div>
            </div>
          </div>

          <ToggleSwitch
            id="ytpp-enh-holdboost"
            label="Hold-Space Temporary Speed Boost"
            description="Hold Spacebar to temporarily speed up playback; releases back smoothly."
            checked={enh.speed.holdBoostEnabled}
            disabled={!enh.speed.enabled}
            onChange={(holdBoostEnabled) =>
              void onUpdateSettings({ enhancer: { speed: { holdBoostEnabled } } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-chspeed"
            label="Remember Per-Channel Playback Speed"
            description="Automatically restore your preferred speed for each YouTube creator."
            checked={enh.speed.rememberChannelSpeed}
            disabled={!enh.speed.enabled}
            onChange={(rememberChannelSpeed) =>
              void onUpdateSettings({ enhancer: { speed: { rememberChannelSpeed } } })
            }
          />

          {savedChannelSpeeds.length > 0 ? (
            <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--ytpp-border)' }}>
              <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
                <span>Saved Channel Speeds ({savedChannelSpeeds.length})</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                {savedChannelSpeeds.map(([channelKey, rate]) => (
                  <div class="ytpp-timeline-item" key={channelKey}>
                    <span class="ytpp-mono">{channelKey}</span>
                    <span class="ytpp-badge ytpp-num">{rate}x</span>
                    <button
                      type="button"
                      class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                      aria-label={`Remove saved speed for ${channelKey}`}
                      onClick={() => void handleRemoveChannelSpeed(channelKey)}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Web Audio Studio</span>
            <span class="ytpp-badge ytpp-num">{enh.audio.boostPercent}%</span>
          </div>

          <div class="ytpp-field" style={{ marginBottom: '12px' }}>
            <label class="ytpp-field-label" htmlFor="ytpp-enh-boost">
              <span>Global Volume &amp; Boost (All YouTube Tabs)</span>
              <span class="ytpp-mono">{enh.audio.boostPercent}%</span>
            </label>
            <input
              id="ytpp-enh-boost"
              type="range"
              class="ytpp-range"
              min={0}
              max={300}
              step={5}
              value={enh.audio.boostPercent}
              onInput={(e) =>
                void onUpdateSettings({
                  enhancer: {
                    audio: { boostPercent: Number((e.currentTarget as HTMLInputElement).value) },
                  },
                })
              }
            />
            <span class="ytpp-field-hint">
              0%–300% enforced across all open YouTube tabs. 100% bypasses Web Audio graph when Night Mode &amp; Mono are off.
            </span>
          </div>

          <ToggleSwitch
            id="ytpp-enh-night"
            label="Night Mode Dynamic Compressor"
            description="Evens out loud explosions and quiet whispers for late-night viewing."
            checked={enh.audio.nightMode}
            onChange={(nightMode) =>
              void onUpdateSettings({ enhancer: { audio: { nightMode } } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-mono"
            label="Mono Downmix"
            description="Combine left & right stereo channels (great for single-earbud listening)."
            checked={enh.audio.monoDownmix}
            onChange={(monoDownmix) =>
              void onUpdateSettings({ enhancer: { audio: { monoDownmix } } })
            }
          />
        </div>
      </section>

      {/* 4. Return YouTube Dislike & Link Hygiene */}
      <section class="ytpp-grid-2" aria-label="Return YouTube Dislike and Privacy Link Hygiene">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Return YouTube Dislike (RYD)</span>
            <span class={`ytpp-badge ${enh.ryd.enabled ? 'ytpp-badge-emerald' : ''}`}>
              {enh.ryd.enabled ? 'Active' : 'Off'}
            </span>
          </div>
          <ToggleSwitch
            id="ytpp-ryd-enabled"
            label="Restore Dislike Counts"
            description="Displays community dislike estimates via Return YouTube Dislike API (6h local cache)."
            checked={enh.ryd.enabled}
            onChange={(enabled) => void onUpdateSettings({ enhancer: { ryd: { enabled } } })}
          />
          <ToggleSwitch
            id="ytpp-ryd-ratio"
            label="Show Like / Dislike Ratio Bar"
            description="Render a slim sentiment ratio bar cleanly anchored beneath the like/dislike pill."
            checked={enh.ryd.showRatioBar}
            disabled={!enh.ryd.enabled}
            onChange={(showRatioBar) =>
              void onUpdateSettings({ enhancer: { ryd: { showRatioBar } } })
            }
          />
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Privacy Link Hygiene</span>
            <span class={`ytpp-badge ${enh.linkCleaner.enabled ? 'ytpp-badge-emerald' : ''}`}>
              {enh.linkCleaner.enabled ? 'Active' : 'Off'}
            </span>
          </div>
          <ToggleSwitch
            id="ytpp-lc-enabled"
            label="Enable Link Cleaner"
            description="Clean YouTube outbound links and shared URLs automatically."
            checked={enh.linkCleaner.enabled}
            onChange={(enabled) =>
              void onUpdateSettings({ enhancer: { linkCleaner: { enabled } } })
            }
          />
          <ToggleSwitch
            id="ytpp-lc-unwrap"
            label="Unwrap /redirect?q= Links"
            description="Bypass YouTube's outbound redirect tracker directly to destination URLs."
            checked={enh.linkCleaner.unwrapRedirects}
            disabled={!enh.linkCleaner.enabled}
            onChange={(unwrapRedirects) =>
              void onUpdateSettings({ enhancer: { linkCleaner: { unwrapRedirects } } })
            }
          />
          <ToggleSwitch
            id="ytpp-lc-strip"
            label="Strip Tracking Parameters"
            description="Remove ?si=, feature=, pp=, utm_*, gclid, and fbclid parameters."
            checked={enh.linkCleaner.stripTrackingParams}
            disabled={!enh.linkCleaner.enabled}
            onChange={(stripTrackingParams) =>
              void onUpdateSettings({ enhancer: { linkCleaner: { stripTrackingParams } } })
            }
          />
          <ToggleSwitch
            id="ytpp-lc-copy"
            label="Clean Clipboard Copy"
            description="Automatically sanitize YouTube URLs copied to your clipboard."
            checked={enh.linkCleaner.cleanClipboardCopy}
            disabled={!enh.linkCleaner.enabled}
            onChange={(cleanClipboardCopy) =>
              void onUpdateSettings({ enhancer: { linkCleaner: { cleanClipboardCopy } } })
            }
          />
        </div>
      </section>

      {/* 5. Mouse-Wheel Controls & Playback QoL */}
      <section class="ytpp-grid-2" aria-label="Mouse-Wheel Controls and Playback QoL">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Mouse-Wheel Player Controls</span>
            <span class={`ytpp-badge ${enh.wheelControls.enabled ? 'ytpp-badge-emerald' : ''}`}>
              {enh.wheelControls.enabled ? 'Active' : 'Off'}
            </span>
          </div>
          <ToggleSwitch
            id="ytpp-wc-enabled"
            label="Enable Mouse-Wheel Controls"
            description="Scroll over the player or scrubber bar with a non-blocking HUD indicator."
            checked={enh.wheelControls.enabled}
            onChange={(enabled) =>
              void onUpdateSettings({ enhancer: { wheelControls: { enabled } } })
            }
          />
          <ToggleSwitch
            id="ytpp-wc-vol"
            label="Volume Wheel over Player"
            description="Scroll over the video area to adjust volume."
            checked={enh.wheelControls.enableVolumeWheel}
            disabled={!enh.wheelControls.enabled}
            onChange={(enableVolumeWheel) =>
              void onUpdateSettings({ enhancer: { wheelControls: { enableVolumeWheel } } })
            }
          />
          <ToggleSwitch
            id="ytpp-wc-seek"
            label="Scrubber Seek Wheel"
            description="Scroll over the progress bar to seek forwards/backwards."
            checked={enh.wheelControls.enableSeekWheel}
            disabled={!enh.wheelControls.enabled}
            onChange={(enableSeekWheel) =>
              void onUpdateSettings({ enhancer: { wheelControls: { enableSeekWheel } } })
            }
          />
          <ToggleSwitch
            id="ytpp-wc-speed"
            label="Shift + Wheel Speed Control"
            description="Hold Shift while scrolling over the player to nudge playback speed."
            checked={enh.wheelControls.enableShiftSpeedWheel}
            disabled={!enh.wheelControls.enabled}
            onChange={(enableShiftSpeedWheel) =>
              void onUpdateSettings({ enhancer: { wheelControls: { enableShiftSpeedWheel } } })
            }
          />

          <div class="ytpp-grid-3" style={{ marginTop: '10px' }}>
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-wc-volstep">
                <span>Vol Step (%)</span>
              </label>
              <input
                id="ytpp-wc-volstep"
                type="number"
                min={1}
                max={25}
                class="ytpp-input ytpp-input-sm ytpp-num"
                disabled={!enh.wheelControls.enabled}
                value={enh.wheelControls.volumeStep}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      wheelControls: {
                        volumeStep: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-wc-seekstep">
                <span>Seek Step (s)</span>
              </label>
              <input
                id="ytpp-wc-seekstep"
                type="number"
                min={1}
                max={60}
                class="ytpp-input ytpp-input-sm ytpp-num"
                disabled={!enh.wheelControls.enabled}
                value={enh.wheelControls.seekStepSec}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      wheelControls: {
                        seekStepSec: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-wc-spdstep">
                <span>Speed Step</span>
              </label>
              <input
                id="ytpp-wc-spdstep"
                type="number"
                min={0.05}
                max={0.5}
                step={0.05}
                class="ytpp-input ytpp-input-sm ytpp-num"
                disabled={!enh.wheelControls.enabled}
                value={enh.wheelControls.speedStep}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      wheelControls: {
                        speedStep: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    },
                  })
                }
              />
            </div>
          </div>
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Playback Quality-of-Life</span>
          </div>
          <ToggleSwitch
            id="ytpp-qol-continue"
            label='Auto-Confirm "Continue watching?"'
            description="Automatically dismiss idle pause prompts without touching destructive dialogs."
            checked={enh.playbackQol.autoConfirmContinueWatching}
            onChange={(autoConfirmContinueWatching) =>
              void onUpdateSettings({
                enhancer: { playbackQol: { autoConfirmContinueWatching } },
              })
            }
          />
          <ToggleSwitch
            id="ytpp-qol-exitfs"
            label="Auto-Exit Fullscreen on Video End"
            checked={enh.playbackQol.autoExitFullscreenOnEnd}
            onChange={(autoExitFullscreenOnEnd) =>
              void onUpdateSettings({ enhancer: { playbackQol: { autoExitFullscreenOnEnd } } })
            }
          />
          <ToggleSwitch
            id="ytpp-qol-tabpause"
            label="Auto-Pause on Tab Hide"
            description="Pause playback when switching away to another browser tab."
            checked={enh.playbackQol.autoPauseOnTabHide}
            onChange={(autoPauseOnTabHide) =>
              void onUpdateSettings({ enhancer: { playbackQol: { autoPauseOnTabHide } } })
            }
          />
          <ToggleSwitch
            id="ytpp-qol-tabresume"
            label="Auto-Resume on Tab Show"
            description="Resume playback when returning to a tab paused by YTPP."
            checked={enh.playbackQol.autoResumeOnTabShow}
            disabled={!enh.playbackQol.autoPauseOnTabHide}
            onChange={(autoResumeOnTabShow) =>
              void onUpdateSettings({ enhancer: { playbackQol: { autoResumeOnTabShow } } })
            }
          />
          <ToggleSwitch
            id="ytpp-qol-frame"
            label="Frame Stepper (Alt+, / Alt+.)"
            description="Step precisely 1 frame backwards or forwards while watching."
            checked={enh.playbackQol.enableFrameStepper}
            onChange={(enableFrameStepper) =>
              void onUpdateSettings({ enhancer: { playbackQol: { enableFrameStepper } } })
            }
          />

          <div class="ytpp-grid-3" style={{ marginTop: '10px' }}>
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-qol-rewind">
                <span>Pause Rewind</span>
              </label>
              <select
                id="ytpp-qol-rewind"
                class="ytpp-select ytpp-select-sm"
                value={enh.playbackQol.pauseAutoRewindSec}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      playbackQol: {
                        pauseAutoRewindSec: Number((e.currentTarget as HTMLSelectElement).value),
                      },
                    },
                  })
                }
              >
                <option value={0}>Off (0s)</option>
                <option value={2}>2s</option>
                <option value={3}>3s</option>
                <option value={5}>5s</option>
              </select>
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-qol-replay">
                <span>Replay Alt+J (s)</span>
              </label>
              <input
                id="ytpp-qol-replay"
                type="number"
                min={2}
                max={60}
                class="ytpp-input ytpp-input-sm ytpp-num"
                value={enh.playbackQol.instantReplaySec}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      playbackQol: {
                        instantReplaySec: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    },
                  })
                }
              />
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-qol-chtab">
                <span>Channel Tab</span>
              </label>
              <select
                id="ytpp-qol-chtab"
                class="ytpp-select ytpp-select-sm"
                value={enh.playbackQol.channelDefaultTab}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      playbackQol: {
                        channelDefaultTab: (e.currentTarget as HTMLSelectElement)
                          .value as ChannelDefaultTab,
                      },
                    },
                  })
                }
              >
                <option value="none">Default</option>
                <option value="videos">Videos</option>
                <option value="shorts">Shorts</option>
                <option value="streams">Live</option>
                <option value="playlists">Playlists</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Navigation, De-Clickbait & Screenshots */}
      <section class="ytpp-grid-2">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Navigation &amp; Playback Behavior</span>
          </div>
          <ToggleSwitch
            id="ytpp-enh-shorts"
            label="Auto-Redirect Shorts to Normal Player"
            description="Converts /shorts/VIDEO_ID into /watch?v=VIDEO_ID with full scrubber & speed controls."
            checked={enh.redirectShortsToWatch}
            onChange={(redirectShortsToWatch) =>
              void onUpdateSettings({ enhancer: { redirectShortsToWatch } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-theater"
            label="Auto-Theater Mode"
            description="Automatically switch watch pages into wide Theater Mode."
            checked={enh.autoTheaterMode}
            onChange={(autoTheaterMode) =>
              void onUpdateSettings({ enhancer: { autoTheaterMode } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-noautoplay"
            label="Auto-Disable Up-Next Autoplay"
            description="Keep YouTube's autoplay switch turned off automatically."
            checked={enh.disableAutoplay}
            onChange={(disableAutoplay) =>
              void onUpdateSettings({ enhancer: { disableAutoplay } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-singletab"
            label="Single Active YouTube Tab"
            description="Automatically pause other playing YouTube tabs when you start a new video."
            checked={enh.singleActiveVideoTab}
            onChange={(singleActiveVideoTab) =>
              void onUpdateSettings({ enhancer: { singleActiveVideoTab } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-remtime"
            label="Speed-Adjusted Remaining Time"
            description="Display true remaining playback time adjusted for your current speed (e.g. 2x)."
            checked={enh.showRemainingTime}
            onChange={(showRemainingTime) =>
              void onUpdateSettings({ enhancer: { showRemainingTime } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-remtime-always"
            label="Always Show Remaining Time (Even at 1x)"
            checked={enh.alwaysShowRemainingTime}
            disabled={!enh.showRemainingTime}
            onChange={(alwaysShowRemainingTime) =>
              void onUpdateSettings({ enhancer: { alwaysShowRemainingTime } })
            }
          />
        </div>

        <div class="ytpp-card ytpp-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <div class="ytpp-section-title">
              <span>De-Clickbait Studio</span>
            </div>
            <ToggleSwitch
              id="ytpp-enh-titles"
              label="Title Casing Normalizer"
              description="Converts SHOUTING ALL-CAPS titles into calm, readable sentence case."
              checked={enh.declickbait.normalizeTitles}
              onChange={(normalizeTitles) =>
                void onUpdateSettings({ enhancer: { declickbait: { normalizeTitles } } })
              }
            />
            <ToggleSwitch
              id="ytpp-enh-thumbs"
              label="Neutral Thumbnail Frames"
              description="Replaces exaggerated custom thumbnails with authentic video frames (hq2)."
              checked={enh.declickbait.replaceThumbnails}
              onChange={(replaceThumbnails) =>
                void onUpdateSettings({ enhancer: { declickbait: { replaceThumbnails } } })
              }
            />
          </div>

          <div style={{ paddingTop: '12px', borderTop: '1px solid var(--ytpp-border)' }}>
            <div class="ytpp-section-title">
              <span>Screenshot Capture</span>
            </div>
            <div class="ytpp-field" style={{ marginBottom: '8px' }}>
              <label class="ytpp-field-label" htmlFor="ytpp-enh-shotfmt">
                <span>Image Format</span>
              </label>
              <select
                id="ytpp-enh-shotfmt"
                class="ytpp-select"
                value={enh.screenshot.format}
                onChange={(e) =>
                  void onUpdateSettings({
                    enhancer: {
                      screenshot: {
                        format: (e.currentTarget as HTMLSelectElement).value as 'png' | 'webp',
                      },
                    },
                  })
                }
              >
                <option value="png">PNG (Lossless)</option>
                <option value="webp">WebP (Compact)</option>
              </select>
            </div>
            <ToggleSwitch
              id="ytpp-enh-shotclip"
              label="Copy Screenshot to Clipboard"
              checked={enh.screenshot.copyToClipboard}
              onChange={(copyToClipboard) =>
                void onUpdateSettings({ enhancer: { screenshot: { copyToClipboard } } })
              }
            />
            <ToggleSwitch
              id="ytpp-enh-shotdl"
              label="Download Screenshot File"
              checked={enh.screenshot.downloadFile}
              onChange={(downloadFile) =>
                void onUpdateSettings({ enhancer: { screenshot: { downloadFile } } })
              }
            />
          </div>
        </div>
      </section>

      {/* 7. Player Control Bar & Shortcuts */}
      <section class="ytpp-grid-2">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Player Control Bar Buttons</span>
            <span class={`ytpp-badge ${enh.playerControls.enabled ? 'ytpp-badge-emerald' : ''}`}>
              {enh.playerControls.enabled ? 'Active' : 'Off'}
            </span>
          </div>
          <ToggleSwitch
            id="ytpp-btn-enabled"
            label="Inject YTPP Player Control Buttons"
            description="Add opt-in utility buttons neatly aligned in YouTube's bottom player bar."
            checked={enh.playerControls.enabled}
            onChange={(enabled) =>
              void onUpdateSettings({ enhancer: { playerControls: { enabled } } })
            }
          />
          <ToggleSwitch
            id="ytpp-btn-shot"
            label="Screenshot Button"
            checked={enh.playerControls.showScreenshot}
            disabled={!enh.playerControls.enabled}
            onChange={(showScreenshot) =>
              void onUpdateSettings({ enhancer: { playerControls: { showScreenshot } } })
            }
          />
          <ToggleSwitch
            id="ytpp-btn-ab"
            label="A-B Loop Button"
            checked={enh.playerControls.showAbLoop}
            disabled={!enh.playerControls.enabled}
            onChange={(showAbLoop) =>
              void onUpdateSettings({ enhancer: { playerControls: { showAbLoop } } })
            }
          />
          <ToggleSwitch
            id="ytpp-btn-bm"
            label="Timestamp Bookmark Button"
            checked={enh.playerControls.showBookmark}
            disabled={!enh.playerControls.enabled}
            onChange={(showBookmark) =>
              void onUpdateSettings({ enhancer: { playerControls: { showBookmark } } })
            }
          />
          <ToggleSwitch
            id="ytpp-btn-sb"
            label="SponsorBlock Submitter Button"
            checked={enh.playerControls.showSponsorSubmit}
            disabled={!enh.playerControls.enabled}
            onChange={(showSponsorSubmit) =>
              void onUpdateSettings({ enhancer: { playerControls: { showSponsorSubmit } } })
            }
          />
          <ToggleSwitch
            id="ytpp-btn-cmd"
            label="Command Palette Trigger"
            checked={enh.playerControls.showCommandPalette}
            disabled={!enh.playerControls.enabled}
            onChange={(showCommandPalette) =>
              void onUpdateSettings({ enhancer: { playerControls: { showCommandPalette } } })
            }
          />
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Shortcuts &amp; Command Palette</span>
          </div>
          <ToggleSwitch
            id="ytpp-enh-kb"
            label="Enable Keyboard Shortcuts"
            checked={enh.keyboardShortcutsEnabled}
            onChange={(keyboardShortcutsEnabled) =>
              void onUpdateSettings({ enhancer: { keyboardShortcutsEnabled } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-palette"
            label="Enable Command Palette (Alt+K)"
            checked={enh.commandPaletteEnabled}
            onChange={(commandPaletteEnabled) =>
              void onUpdateSettings({ enhancer: { commandPaletteEnabled } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-ab-en"
            label="Enable A-B Section Loop"
            checked={enh.abLoopEnabled}
            onChange={(abLoopEnabled) =>
              void onUpdateSettings({ enhancer: { abLoopEnabled } })
            }
          />
          <ToggleSwitch
            id="ytpp-enh-bm-en"
            label="Enable Timestamp Bookmarks"
            checked={enh.bookmarksEnabled}
            onChange={(bookmarksEnabled) =>
              void onUpdateSettings({ enhancer: { bookmarksEnabled } })
            }
          />

          <div class="ytpp-shortcut-grid" style={{ marginTop: '12px' }}>
            {SHORTCUTS_REFERENCE.map((item) => (
              <div class="ytpp-shortcut-item" key={item.keys}>
                <span>{item.action}</span>
                <kbd class="ytpp-kbd">{item.keys}</kbd>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
