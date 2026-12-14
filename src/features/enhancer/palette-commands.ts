/**
 * Spotlight Command Palette catalog builder for the YTPP Power Enhancer suite.
 * Extracted from `EnhancerSuite` so the suite focuses strictly on lifecycle and message dispatch.
 */

import { BUILT_IN_PRESETS } from '@features/elements/presets';
import type {
  CodecPreset,
  EnhancerSettings,
  PlaybackGuardsSettings,
  VideoQualityLevel,
} from '@shared/types';
import { formatTimestamp } from '@shared/youtube';
import type { ABLoopState } from './ab-loop';
import type { AudioEnhancerConfig } from './audio';
import type { PaletteCommand } from './command-palette';

export interface EnhancerPaletteContext {
  settings: EnhancerSettings;
  activePresetId: string;
  currentSpeed: number;
  loopState: ABLoopState;
  audioConfig: AudioEnhancerConfig;
  actions: {
    applyElementPreset: (presetId: string) => void;
    toggleElementPicker: () => void;
    setSpeed: (rate: number) => void;
    applyQualityLock: (params: { targetQuality: VideoQualityLevel; enabled: boolean }) => void;
    applyCodecLock: (params: { preset: CodecPreset; enabled: boolean }) => void;
    applyPlaybackGuards: (patch: Partial<PlaybackGuardsSettings>, toastMsg: string) => void;
    instantReplay: () => void;
    stepFrame: (delta: 1 | -1) => void;
    toggleWheelControls: () => void;
    markLoopA: () => void;
    markLoopB: () => void;
    clearLoop: () => void;
    captureScreenshot: () => Promise<void>;
    openBookmark: () => void;
    applyAudio: (patch: Partial<EnhancerSettings['audio']>, toastMsg: string) => void;
    openSponsorBlockSubmit: () => void;
    togglePip: () => Promise<void>;
    openDashboard: () => void;
  };
}

export function buildEnhancerPaletteCommands(ctx: EnhancerPaletteContext): PaletteCommand[] {
  const { settings, activePresetId, currentSpeed, loopState, audioConfig, actions } = ctx;
  const commands: PaletteCommand[] = [];

  // 1. Element Controller Presets
  const featuredPresets = [
    'zen-study',
    'clean-focus',
    'no-shorts',
    'default',
    'minimal-player',
    'theater-cinema',
  ];
  for (const presetId of featuredPresets) {
    const preset = BUILT_IN_PRESETS.find((p) => p.id === presetId);
    if (!preset) continue;
    commands.push({
      id: `preset-${preset.id}`,
      title: `Preset: ${preset.name}`,
      subtitle: preset.description,
      category: 'Presets',
      keywords: ['preset', 'elements', 'hide', 'layout', preset.id, preset.name],
      badge: activePresetId === preset.id ? 'Active' : undefined,
      run: () => actions.applyElementPreset(preset.id),
    });
  }

  // 2. Visual Element Picker
  commands.push({
    id: 'toggle-element-picker',
    title: 'Toggle Visual Element Picker',
    subtitle: 'Click any YouTube UI element to hide it cleanly',
    category: 'Tools',
    keywords: ['picker', 'inspect', 'hide', 'selector', 'block'],
    run: () => actions.toggleElementPicker(),
  });

  // 3. Speed Presets
  for (const rate of [1, 1.25, 1.5, 2, 2.5]) {
    commands.push({
      id: `speed-${rate}x`,
      title: `Playback Speed: ${rate}x`,
      subtitle: rate === 1 ? 'Reset playback speed to normal' : `Set speed to ${rate}x`,
      category: 'Speed',
      keywords: ['speed', 'rate', 'playback', `${rate}x`, rate === 1 ? 'reset' : 'fast'],
      shortcut: rate === 1 ? '\\' : undefined,
      badge: Math.abs(currentSpeed - rate) < 0.02 ? 'Current' : undefined,
      run: () => actions.setSpeed(rate),
    });
  }

  // 3b. Playback Quality Lock presets
  const activeTargetQuality = settings.quality.enabled ? settings.quality.targetQuality : 'auto';
  const qualityPresets: Array<{
    id: string;
    level: VideoQualityLevel;
    title: string;
    subtitle: string;
    keywords: string[];
  }> = [
    {
      id: 'quality-4k',
      level: 'hd2160',
      title: 'Lock Quality: 4K (2160p)',
      subtitle: 'Lock playback to 4K Ultra HD when available',
      keywords: ['quality', '4k', '2160p', 'uhd', 'resolution', 'lock'],
    },
    {
      id: 'quality-1440p',
      level: 'hd1440',
      title: 'Lock Quality: 1440p (2K)',
      subtitle: 'Lock playback to 1440p QHD when available',
      keywords: ['quality', '1440p', '2k', 'qhd', 'resolution', 'lock'],
    },
    {
      id: 'quality-1080p',
      level: 'hd1080',
      title: 'Lock Quality: 1080p (Full HD)',
      subtitle: 'Lock playback to 1080p Full HD',
      keywords: ['quality', '1080p', 'hd', 'fhd', 'resolution', 'lock'],
    },
    {
      id: 'quality-720p',
      level: 'hd720',
      title: 'Lock Quality: 720p (HD)',
      subtitle: 'Lock playback to 720p HD (bandwidth friendly)',
      keywords: ['quality', '720p', 'hd', 'resolution', 'lock'],
    },
    {
      id: 'quality-auto',
      level: 'auto',
      title: 'Quality: Auto (Unlock)',
      subtitle: 'Let YouTube choose video quality automatically',
      keywords: ['quality', 'auto', 'unlock', 'default', 'resolution'],
    },
  ];
  for (const qp of qualityPresets) {
    commands.push({
      id: qp.id,
      title: qp.title,
      subtitle: qp.subtitle,
      category: 'Player',
      keywords: qp.keywords,
      badge: activeTargetQuality === qp.level ? 'Active' : undefined,
      run: () => actions.applyQualityLock({ targetQuality: qp.level, enabled: qp.level !== 'auto' }),
    });
  }

  // 3c. Video Codec Lock presets
  const activeCodecPreset = settings.codec.enabled ? settings.codec.preset : 'auto';
  const codecPresets: Array<{
    id: string;
    preset: CodecPreset;
    title: string;
    subtitle: string;
    keywords: string[];
  }> = [
    {
      id: 'codec-auto',
      preset: 'auto',
      title: 'Codec: Auto (Default)',
      subtitle: 'Allow all video codecs supported by Firefox',
      keywords: ['codec', 'auto', 'default', 'av1', 'vp9', 'h264'],
    },
    {
      id: 'codec-h264',
      preset: 'h264',
      title: 'Codec: Force H.264 / AVC',
      subtitle: 'Block AV1 & VP9 for hardware decode efficiency (reload applies)',
      keywords: ['codec', 'h264', 'avc', 'hardware', 'battery', 'cpu'],
    },
    {
      id: 'codec-vp9',
      preset: 'vp9',
      title: 'Codec: Prefer VP9 (Block AV1)',
      subtitle: 'Block AV1 software decode while keeping 4K VP9 (reload applies)',
      keywords: ['codec', 'vp9', 'av1', 'block'],
    },
    {
      id: 'codec-av1',
      preset: 'av1',
      title: 'Codec: Prefer AV1 (Block VP9)',
      subtitle: 'Prefer modern AV1 streams over VP9 (reload applies)',
      keywords: ['codec', 'av1', 'vp9', 'modern'],
    },
  ];
  for (const cp of codecPresets) {
    commands.push({
      id: cp.id,
      title: cp.title,
      subtitle: cp.subtitle,
      category: 'Player',
      keywords: cp.keywords,
      badge: activeCodecPreset === cp.preset ? 'Active' : undefined,
      run: () =>
        actions.applyCodecLock({
          preset: cp.preset,
          enabled: cp.preset !== 'auto' || settings.codec.block60fps || settings.codec.blockHdr,
        }),
    });
  }

  // 3d. Playback Guards toggles
  const guards = settings.playbackGuards;
  commands.push(
    {
      id: 'guard-stable-volume',
      title: 'Toggle Block Stable Volume',
      subtitle: 'Disable YouTube dynamic volume compression (DRC)',
      category: 'Audio',
      keywords: ['stable', 'volume', 'drc', 'compression', 'guard', 'audio'],
      badge: guards.disableStableVolume ? 'ON' : 'OFF',
      run: () =>
        actions.applyPlaybackGuards(
          { disableStableVolume: !guards.disableStableVolume },
          `Block Stable Volume ${!guards.disableStableVolume ? 'ON' : 'OFF'}`,
        ),
    },
    {
      id: 'guard-ambient-mode',
      title: 'Toggle Block Ambient Mode',
      subtitle: 'Disable cinematic glow & background GPU canvas overhead',
      category: 'Player',
      keywords: ['ambient', 'cinematic', 'glow', 'lighting', 'gpu', 'guard'],
      badge: guards.disableAmbientMode ? 'ON' : 'OFF',
      run: () =>
        actions.applyPlaybackGuards(
          { disableAmbientMode: !guards.disableAmbientMode },
          `Block Ambient Mode ${!guards.disableAmbientMode ? 'ON' : 'OFF'}`,
        ),
    },
    {
      id: 'guard-voice-boost',
      title: 'Toggle Block Voice Boost',
      subtitle: 'Disable YouTube speech/voice boost audio filter',
      category: 'Audio',
      keywords: ['voice', 'boost', 'speech', 'audio', 'guard'],
      badge: guards.disableVoiceBoost ? 'ON' : 'OFF',
      run: () =>
        actions.applyPlaybackGuards(
          { disableVoiceBoost: !guards.disableVoiceBoost },
          `Block Voice Boost ${!guards.disableVoiceBoost ? 'ON' : 'OFF'}`,
        ),
    },
    {
      id: 'guard-auto-dubbed',
      title: 'Toggle Block Auto-Dubbed Audio',
      subtitle: 'Force Original audio track instead of AI auto-dubbed tracks',
      category: 'Audio',
      keywords: ['dubbed', 'auto-dub', 'original', 'audio', 'language', 'track', 'guard'],
      badge: guards.blockAutoDubbed ? 'ON' : 'OFF',
      run: () =>
        actions.applyPlaybackGuards(
          { blockAutoDubbed: !guards.blockAutoDubbed },
          `Block Auto-Dubbed Audio ${!guards.blockAutoDubbed ? 'ON' : 'OFF'}`,
        ),
    },
  );

  // 4. Quick QoL controls
  commands.push(
    {
      id: 'instant-replay',
      title: `Instant Replay (-${settings.playbackQol.instantReplaySec || 10}s)`,
      subtitle: 'Jump back immediately to re-watch the last few seconds',
      category: 'Player',
      keywords: ['replay', 'rewind', 'back', 'jump', 'instant'],
      shortcut: 'Alt+J',
      run: () => actions.instantReplay(),
    },
    {
      id: 'step-frame-forward',
      title: 'Step Frame Forward (+1 frame)',
      subtitle: 'Pause and advance exactly 1 video frame',
      category: 'Player',
      keywords: ['frame', 'step', 'forward', 'next'],
      shortcut: 'Alt+.',
      run: () => actions.stepFrame(1),
    },
    {
      id: 'step-frame-back',
      title: 'Step Frame Backward (-1 frame)',
      subtitle: 'Pause and rewind exactly 1 video frame',
      category: 'Player',
      keywords: ['frame', 'step', 'backward', 'prev'],
      shortcut: 'Alt+,',
      run: () => actions.stepFrame(-1),
    },
    {
      id: 'toggle-wheel-controls',
      title: 'Toggle Mouse-Wheel Player Controls',
      subtitle: 'Scroll player for volume, scrubber for seek, Shift+Scroll for speed',
      category: 'Player',
      keywords: ['wheel', 'scroll', 'mouse', 'volume', 'seek', 'speed'],
      badge: settings.wheelControls.enabled ? 'ON' : 'OFF',
      run: () => actions.toggleWheelControls(),
    },
  );

  // 4b. A-B Loop controls
  commands.push(
    {
      id: 'ab-loop-set-a',
      title: 'A-B Loop: Set Point A',
      subtitle:
        loopState.pointA !== null
          ? `Currently ${formatTimestamp(loopState.pointA)}`
          : 'Mark loop start at current timestamp',
      category: 'Player',
      keywords: ['loop', 'repeat', 'point a', 'ab'],
      shortcut: 'Alt+[',
      run: () => actions.markLoopA(),
    },
    {
      id: 'ab-loop-set-b',
      title: 'A-B Loop: Set Point B',
      subtitle:
        loopState.pointB !== null
          ? `Currently ${formatTimestamp(loopState.pointB)}`
          : 'Mark loop end & start looping',
      category: 'Player',
      keywords: ['loop', 'repeat', 'point b', 'ab'],
      shortcut: 'Alt+]',
      run: () => actions.markLoopB(),
    },
    {
      id: 'ab-loop-clear',
      title: 'A-B Loop: Clear Loop',
      subtitle: loopState.active ? 'Stop and remove active A-B loop' : 'Clear loop markers',
      category: 'Player',
      keywords: ['loop', 'clear', 'stop', 'reset', 'ab'],
      shortcut: 'Alt+\\',
      badge: loopState.active ? 'Active' : undefined,
      run: () => actions.clearLoop(),
    },
  );

  // 5. Screenshot Capture
  commands.push({
    id: 'capture-screenshot',
    title: 'Capture Frame Screenshot',
    subtitle: `Native resolution ${settings.screenshot.format.toUpperCase()} frame`,
    category: 'Tools',
    keywords: ['screenshot', 'capture', 'frame', 'snap', 'png', 'webp', 'image'],
    run: () => actions.captureScreenshot(),
  });

  // 6. Timestamp Bookmark
  commands.push({
    id: 'add-bookmark',
    title: 'Add Timestamp Bookmark',
    subtitle: 'Save current timestamp + note to YTPP history',
    category: 'Tools',
    keywords: ['bookmark', 'note', 'timestamp', 'save', 'marker'],
    shortcut: 'Alt+B',
    run: () => actions.openBookmark(),
  });

  // 7. Audio Booster & Night Mode
  const nextBoost =
    audioConfig.gainPercent >= 200 ? 100 : audioConfig.gainPercent === 100 ? 150 : 200;
  commands.push(
    {
      id: 'audio-boost-cycle',
      title:
        audioConfig.gainPercent > 100
          ? `Cycle Audio Boost (Next: ${nextBoost}%)`
          : 'Enable Audio Boost (150%)',
      subtitle: 'Web Audio GainNode booster (0%-300%)',
      category: 'Audio',
      keywords: ['audio', 'volume', 'boost', 'gain', 'loud'],
      badge: audioConfig.gainPercent > 100 ? `${audioConfig.gainPercent}%` : 'Off',
      run: () => actions.applyAudio({ boostPercent: nextBoost }, `Audio Boost: ${nextBoost}%`),
    },
    {
      id: 'audio-boost-300',
      title: 'Audio Boost: Max 300%',
      subtitle: 'Maximum Web Audio volume amplification',
      category: 'Audio',
      keywords: ['audio', 'volume', 'boost', '300', 'max'],
      run: () => actions.applyAudio({ boostPercent: 300 }, 'Audio Boost: 300%'),
    },
    {
      id: 'audio-night-mode',
      title: 'Toggle Night Mode Compressor',
      subtitle: 'Normalize loud peaks and boost quiet dialogue',
      category: 'Audio',
      keywords: ['night', 'compressor', 'audio', 'normalize', 'quiet', 'loudness'],
      badge: audioConfig.nightMode ? 'ON' : 'OFF',
      run: () =>
        actions.applyAudio(
          { nightMode: !audioConfig.nightMode },
          `Night Mode ${!audioConfig.nightMode ? 'ON' : 'OFF'}`,
        ),
    },
    {
      id: 'audio-mono',
      title: 'Toggle Mono Audio Downmix',
      subtitle: 'Combine left & right channels into mono',
      category: 'Audio',
      keywords: ['mono', 'stereo', 'audio', 'headphones', 'channel'],
      badge: audioConfig.mono ? 'ON' : 'OFF',
      run: () =>
        actions.applyAudio(
          { monoDownmix: !audioConfig.mono },
          `Mono Audio ${!audioConfig.mono ? 'ON' : 'OFF'}`,
        ),
    },
  );

  // 8. SponsorBlock Segment Submitter
  commands.push({
    id: 'sponsorblock-submit',
    title: 'Open SponsorBlock Segment Submitter',
    subtitle: 'Mark and submit a sponsor, intro, or highlight segment',
    category: 'Tools',
    keywords: ['sponsorblock', 'sponsor', 'submit', 'segment', 'skip'],
    run: () => actions.openSponsorBlockSubmit(),
  });

  // 9. Picture-in-Picture
  commands.push({
    id: 'toggle-pip',
    title: 'Toggle Picture-in-Picture (PiP)',
    subtitle: 'Pop video out into a floating window',
    category: 'Player',
    keywords: ['pip', 'picture', 'floating', 'window', 'mini'],
    run: () => actions.togglePip(),
  });

  // 10. Open Full YTPP Dashboard
  commands.push({
    id: 'open-dashboard',
    title: 'Open Full YTPP Dashboard',
    subtitle: 'Analytics, History, SponsorBlock Studio, Elements & Settings',
    category: 'Navigation',
    keywords: ['dashboard', 'options', 'settings', 'analytics', 'history'],
    run: () => actions.openDashboard(),
  });

  return commands;
}
