/**
 * Unified YTPP Power Enhancer & Creative Features Suite orchestrator.
 * Wires Speed, A-B Loop, Screenshot, Web Audio Booster, Navigation/Shorts Redirect,
 * De-Clickbait, Remaining Time, Quick Bookmarks, Spotlight Command Palette,
 * and Player Action Bar Controls to shared YTPP settings and messages.
 */

import { sendMessage, type YTPPMessage } from '@shared/messages';
import type {
  ActiveMediaStreamInfo,
  ActiveVideoState,
  CodecPreset,
  EnhancerSettings,
  PlaybackGuardsSettings,
  VideoQualityLevel,
  YTPPSettings,
} from '@shared/types';
import { BUILT_IN_PRESETS } from '@features/elements/presets';

import { ABLoopController } from './ab-loop';
import { AudioEnhancerController } from './audio';
import { BookmarksPopoverController, type BookmarkDraft } from './bookmarks';
import { CommandPaletteController, type PaletteCommand } from './command-palette';
import { DeClickbaitController } from './declickbait';
import { LinkCleanerController } from './link-cleaner';
import { NavigationController, togglePictureInPicture } from './navigation';
import { PlaybackQolController } from './playback-qol';
import { PlayerControlsController } from './player-controls';
import { QualityCodecController } from './quality-codec';
import {
  formatQualityLabel,
  resolveCodecBlocks,
} from './quality-codec-core';
import { RemainingTimeController } from './remaining-time';
import { captureVideoScreenshot, type ScreenshotAction } from './screenshot';
import { SpeedController } from './speed';
import { destroyEnhancerToasts, showEnhancerToast } from './toast';
import { WheelControlsController } from './wheel-controls';
import {
  extractCurrentChannelId,
  extractCurrentChannelName,
  extractCurrentVideoTitle,
  extractVideoIdFromUrl,
  findPrimaryVideo,
  formatDuration,
  normalizeChannelKey,
} from './utils';

export interface EnhancerExternalCallbacks {
  onToggleElementPicker?: () => void;
  onApplyElementPreset?: (presetId: string) => void | Promise<void>;
  onOpenSponsorBlockSubmit?: () => void;
  onOpenDashboard?: (tab?: string) => void;
  onSaveBookmark?: (draft: BookmarkDraft) => Promise<boolean> | boolean;
  onNotifyTabPlaying?: (videoId: string | null) => void;
  onSaveChannelSpeed?: (channelKey: string, speed: number) => void;
  onSaveDefaultSpeed?: (speed: number) => void;
  onUpdateAudioSettings?: (patch: Partial<EnhancerSettings['audio']>) => void;
}

export interface EnhancerSuiteExtra {
  activePresetId?: string;
  whitelistedChannels?: string[];
  sponsorSubmitEnabled?: boolean;
}

function resolveScreenshotAction(settings: EnhancerSettings['screenshot']): ScreenshotAction {
  if (settings.copyToClipboard && settings.downloadFile) return 'both';
  if (settings.copyToClipboard) return 'copy';
  return 'download';
}

export class EnhancerSuite {
  private settings: EnhancerSettings;
  private activePresetId = 'default';
  private whitelistedChannels: string[] = [];
  private sponsorSubmitEnabled = true;
  private callbacks: EnhancerExternalCallbacks;
  private started = false;

  public readonly speed: SpeedController;
  public readonly abLoop: ABLoopController;
  public readonly audio: AudioEnhancerController;
  public readonly qualityCodec: QualityCodecController;
  public readonly wheelControls: WheelControlsController;
  public readonly linkCleaner: LinkCleanerController;
  public readonly playbackQol: PlaybackQolController;
  public readonly navigation: NavigationController;
  public readonly declickbait: DeClickbaitController;
  public readonly remainingTime: RemainingTimeController;
  public readonly bookmarks: BookmarksPopoverController;
  public readonly commandPalette: CommandPaletteController;
  public readonly playerControls: PlayerControlsController;

  constructor(
    initialSettings: EnhancerSettings,
    callbacks: EnhancerExternalCallbacks = {},
    extra?: EnhancerSuiteExtra,
  ) {
    this.settings = this.cloneSettings(initialSettings);
    this.callbacks = callbacks;
    if (extra?.activePresetId) this.activePresetId = extra.activePresetId;
    if (extra?.whitelistedChannels) this.whitelistedChannels = [...extra.whitelistedChannels];
    if (extra?.sponsorSubmitEnabled !== undefined) {
      this.sponsorSubmitEnabled = extra.sponsorSubmitEnabled;
    }

    this.speed = new SpeedController(
      {
        enabled: this.settings.speed.enabled,
        defaultSpeed: this.settings.speed.defaultSpeed,
        speedStep: this.settings.speed.step,
        rememberPerChannel: this.settings.speed.rememberChannelSpeed,
        channelSpeeds: this.settings.speed.channelSpeeds,
        holdBoostEnabled: this.settings.speed.holdBoostEnabled,
        holdBoostSpeed: this.settings.speed.holdBoostSpeed,
        holdBoostKey: this.settings.speed.holdBoostKey,
        shortcutsEnabled: this.settings.keyboardShortcutsEnabled,
      },
      {
        onSaveChannelSpeed: (channelKey, speed) => {
          this.settings.speed.channelSpeeds[channelKey] = speed;
          if (this.callbacks.onSaveChannelSpeed) {
            this.callbacks.onSaveChannelSpeed(channelKey, speed);
          } else {
            void sendMessage({
              type: 'SETTINGS_UPDATE',
              patch: {
                enhancer: {
                  speed: {
                    channelSpeeds: { ...this.settings.speed.channelSpeeds },
                  },
                },
              },
            });
          }
        },
        onSaveDefaultSpeed: (speed) => {
          this.settings.speed.defaultSpeed = speed;
          if (this.callbacks.onSaveDefaultSpeed) {
            this.callbacks.onSaveDefaultSpeed(speed);
          } else {
            void sendMessage({
              type: 'SETTINGS_UPDATE',
              patch: {
                enhancer: {
                  speed: { defaultSpeed: speed },
                },
              },
            });
          }
        },
        onSpeedChanged: () => {
          this.remainingTime.render();
        },
      },
    );

    this.abLoop = new ABLoopController(this.settings.abLoopEnabled, {
      onStateChange: (loopState) => {
        this.playerControls.setABLoopActive(loopState.pointA !== null || loopState.active);
      },
    });

    this.audio = new AudioEnhancerController({
      gainPercent: this.settings.audio.boostPercent,
      nightMode: this.settings.audio.nightMode,
      mono: this.settings.audio.monoDownmix,
    });

    this.qualityCodec = new QualityCodecController({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    this.wheelControls = new WheelControlsController(
      { ...this.settings.wheelControls },
      {
        onSpeedChanged: (speed) => {
          this.speed.setSpeed(speed, { persist: true, showToast: false });
        },
      },
    );

    this.linkCleaner = new LinkCleanerController({ ...this.settings.linkCleaner });

    this.playbackQol = new PlaybackQolController({
      autoConfirmContinueWatching: this.settings.playbackQol.autoConfirmContinueWatching,
      pauseAutoRewindSec: this.settings.playbackQol.pauseAutoRewindSec,
      autoExitFullscreenOnEnd: this.settings.playbackQol.autoExitFullscreenOnEnd,
      autoPauseOnTabHide: this.settings.playbackQol.autoPauseOnTabHide,
      autoResumeOnTabShow: this.settings.playbackQol.autoResumeOnTabShow,
      enableFrameStepper: this.settings.playbackQol.enableFrameStepper,
      instantReplaySec: this.settings.playbackQol.instantReplaySec,
      shortcutsEnabled: this.settings.keyboardShortcutsEnabled,
    });

    this.navigation = new NavigationController(
      {
        redirectShortsToWatch: this.settings.redirectShortsToWatch,
        autoTheaterMode: this.settings.autoTheaterMode,
        autoDisableAutoplay: this.settings.disableAutoplay,
        singleActiveVideoTab: this.settings.singleActiveVideoTab,
        channelDefaultTab: this.settings.playbackQol.channelDefaultTab,
      },
      {
        onNotifyTabPlaying: (videoId) => {
          if (this.callbacks.onNotifyTabPlaying) {
            this.callbacks.onNotifyTabPlaying(videoId);
          } else {
            void sendMessage({
              type: 'TAB_VIDEO_PLAYING',
              videoId: videoId ?? undefined,
            });
          }
        },
      },
    );

    this.declickbait = new DeClickbaitController({
      normalizeTitles: this.settings.declickbait.normalizeTitles,
      replaceThumbnails: this.settings.declickbait.replaceThumbnails,
    });

    this.remainingTime = new RemainingTimeController({
      enabled: this.settings.showRemainingTime,
      showAtNormalSpeed: this.settings.alwaysShowRemainingTime,
    });

    this.bookmarks = new BookmarksPopoverController(
      {
        onSaveBookmark: async (draft) => {
          if (this.callbacks.onSaveBookmark) {
            return Boolean(await this.callbacks.onSaveBookmark(draft));
          }
          const res = await sendMessage({
            type: 'HISTORY_ADD_BOOKMARK',
            videoId: draft.videoId,
            videoTitle: draft.videoTitle,
            timestampSec: draft.timestamp,
            note: draft.note,
          });
          return res.ok;
        },
      },
      this.settings.bookmarksEnabled,
    );

    this.commandPalette = new CommandPaletteController(
      () => this.buildPaletteCommands(),
      this.settings.commandPaletteEnabled,
    );

    this.playerControls = new PlayerControlsController(
      {
        enabled: this.hasAnyPlayerControlEnabled(this.settings.playerControls),
        showScreenshot: this.settings.playerControls.showScreenshot,
        showABLoop: this.settings.playerControls.showAbLoop && this.settings.abLoopEnabled,
        showBookmark: this.settings.playerControls.showBookmark && this.settings.bookmarksEnabled,
        showSponsorBlock:
          this.settings.playerControls.showSponsorSubmit && this.sponsorSubmitEnabled,
        showCommandPalette:
          this.settings.playerControls.showCommandPalette && this.settings.commandPaletteEnabled,
      },
      {
        onScreenshot: () => {
          void this.captureScreenshot();
        },
        onABLoop: () => {
          this.abLoop.cyclePoint();
        },
        onBookmark: () => {
          this.bookmarks.open();
        },
        onSponsorBlockSubmit: () => {
          this.openSponsorBlockSubmit();
        },
        onCommandPalette: () => {
          this.commandPalette.toggle();
        },
      },
    );
  }

  public start(): void {
    if (this.started) return;
    this.started = true;

    // Navigation first so Shorts redirect happens ASAP
    this.navigation.start();
    this.speed.start();
    this.abLoop.start();
    this.audio.start();
    this.qualityCodec.start();
    this.wheelControls.start();
    this.linkCleaner.start();
    this.playbackQol.start();
    this.declickbait.start();
    this.remainingTime.start();
    this.bookmarks.start();
    this.commandPalette.start();
    this.playerControls.start();
  }

  public updateFullSettings(full: YTPPSettings): void {
    this.activePresetId = full.elements.activePresetId;
    this.whitelistedChannels = [...full.sponsorBlock.whitelistedChannels];
    this.sponsorSubmitEnabled = full.sponsorBlock.showSubmitButton;
    this.updateSettings(full.enhancer);
  }

  public updateSettings(next: EnhancerSettings): void {
    this.settings = this.cloneSettings(next);

    this.speed.updateConfig({
      enabled: this.settings.speed.enabled,
      defaultSpeed: this.settings.speed.defaultSpeed,
      speedStep: this.settings.speed.step,
      rememberPerChannel: this.settings.speed.rememberChannelSpeed,
      channelSpeeds: this.settings.speed.channelSpeeds,
      holdBoostEnabled: this.settings.speed.holdBoostEnabled,
      holdBoostSpeed: this.settings.speed.holdBoostSpeed,
      holdBoostKey: this.settings.speed.holdBoostKey,
      shortcutsEnabled: this.settings.keyboardShortcutsEnabled,
    });

    this.abLoop.setEnabled(this.settings.abLoopEnabled);

    this.audio.updateConfig({
      gainPercent: this.settings.audio.boostPercent,
      nightMode: this.settings.audio.nightMode,
      mono: this.settings.audio.monoDownmix,
    });

    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    this.wheelControls.updateConfig({ ...this.settings.wheelControls });
    this.linkCleaner.updateConfig({ ...this.settings.linkCleaner });
    this.playbackQol.updateConfig({
      autoConfirmContinueWatching: this.settings.playbackQol.autoConfirmContinueWatching,
      pauseAutoRewindSec: this.settings.playbackQol.pauseAutoRewindSec,
      autoExitFullscreenOnEnd: this.settings.playbackQol.autoExitFullscreenOnEnd,
      autoPauseOnTabHide: this.settings.playbackQol.autoPauseOnTabHide,
      autoResumeOnTabShow: this.settings.playbackQol.autoResumeOnTabShow,
      enableFrameStepper: this.settings.playbackQol.enableFrameStepper,
      instantReplaySec: this.settings.playbackQol.instantReplaySec,
      shortcutsEnabled: this.settings.keyboardShortcutsEnabled,
    });

    this.navigation.updateConfig({
      redirectShortsToWatch: this.settings.redirectShortsToWatch,
      autoTheaterMode: this.settings.autoTheaterMode,
      autoDisableAutoplay: this.settings.disableAutoplay,
      singleActiveVideoTab: this.settings.singleActiveVideoTab,
      channelDefaultTab: this.settings.playbackQol.channelDefaultTab,
    });

    this.declickbait.updateConfig({
      normalizeTitles: this.settings.declickbait.normalizeTitles,
      replaceThumbnails: this.settings.declickbait.replaceThumbnails,
    });

    this.remainingTime.updateConfig({
      enabled: this.settings.showRemainingTime,
      showAtNormalSpeed: this.settings.alwaysShowRemainingTime,
    });

    this.bookmarks.setEnabled(this.settings.bookmarksEnabled);
    this.commandPalette.setEnabled(this.settings.commandPaletteEnabled);

    this.playerControls.updateConfig({
      enabled: this.hasAnyPlayerControlEnabled(this.settings.playerControls),
      showScreenshot: this.settings.playerControls.showScreenshot,
      showABLoop: this.settings.playerControls.showAbLoop && this.settings.abLoopEnabled,
      showBookmark: this.settings.playerControls.showBookmark && this.settings.bookmarksEnabled,
      showSponsorBlock:
        this.settings.playerControls.showSponsorSubmit && this.sponsorSubmitEnabled,
      showCommandPalette:
        this.settings.playerControls.showCommandPalette && this.settings.commandPaletteEnabled,
    });
  }

  public async captureScreenshot(): Promise<boolean> {
    const res = await captureVideoScreenshot({
      format: this.settings.screenshot.format,
      action: resolveScreenshotAction(this.settings.screenshot),
    });
    return res.ok;
  }

  public getActiveVideoState(mediaInfoOverride?: ActiveMediaStreamInfo | null): ActiveVideoState | null {
    if (typeof window === 'undefined') return null;
    const videoId = extractVideoIdFromUrl(window.location.href);
    const video = findPrimaryVideo();
    if (!videoId || !video) return null;

    const channelId = extractCurrentChannelId() ?? '';
    const loop = this.abLoop.getState();
    const audioCfg = this.audio.getConfig();
    const mediaInfo =
      mediaInfoOverride !== undefined ? mediaInfoOverride : this.qualityCodec.getCachedMediaInfo();

    return {
      videoId,
      title: extractCurrentVideoTitle(),
      channelName: extractCurrentChannelName(),
      channelId,
      currentTimeSec: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      durationSec: Number.isFinite(video.duration) ? video.duration : 0,
      paused: video.paused,
      playbackRate: video.playbackRate,
      muted: video.muted,
      abLoop: {
        a: loop.pointA,
        b: loop.pointB,
        active: loop.active,
      },
      audio: {
        boostPercent: audioCfg.gainPercent,
        nightMode: audioCfg.nightMode,
        monoDownmix: audioCfg.mono,
      },
      isChannelWhitelisted: Boolean(channelId && this.whitelistedChannels.includes(channelId)),
      mediaInfo,
    };
  }

  /**
   * Handle content-script messages targeting the enhancer suite.
   * Returns `{ handled: true, data }` if handled, or `{ handled: false }` if not for enhancer.
   */
  public async handleMessage(
    message: YTPPMessage,
  ): Promise<{ handled: true; data: unknown } | { handled: false }> {
    switch (message.type) {
      case 'TAB_PAUSE_VIDEO':
        this.navigation.pauseFromRemoteTab();
        return { handled: true, data: { ok: true } };

      case 'UI_OPEN_COMMAND_PALETTE':
        this.commandPalette.open();
        return { handled: true, data: { ok: true } };

      case 'UI_CAPTURE_SCREENSHOT': {
        const ok = await this.captureScreenshot();
        return { handled: true, data: { ok } };
      }

      case 'UI_SET_SPEED': {
        const applied = this.speed.setSpeed(message.speed, { persist: true, showToast: true });
        return { handled: true, data: { ok: true, speed: applied } };
      }

      case 'UI_SET_AUDIO': {
        const current = this.audio.getConfig();
        const next = {
          gainPercent: message.boostPercent ?? current.gainPercent,
          nightMode: message.nightMode ?? current.nightMode,
          mono: message.monoDownmix ?? current.mono,
        };
        const audioPatch: Partial<EnhancerSettings['audio']> = {};
        if (message.boostPercent !== undefined) audioPatch.boostPercent = next.gainPercent;
        if (message.nightMode !== undefined) audioPatch.nightMode = next.nightMode;
        if (message.monoDownmix !== undefined) audioPatch.monoDownmix = next.mono;

        this.audio.updateConfig(next);
        this.settings.audio = {
          boostPercent: next.gainPercent,
          nightMode: next.nightMode,
          monoDownmix: next.mono,
        };
        this.persistAudioSettings(audioPatch);
        return { handled: true, data: { ok: true } };
      }

      case 'UI_SET_QUALITY': {
        const applied = this.applyQualityLockUpdate({
          targetQuality: message.targetQuality,
          enabled: message.enabled,
          channelId: message.channelId,
        });
        return { handled: true, data: { ok: true, targetQuality: applied } };
      }

      case 'UI_SET_CODEC': {
        const result = this.applyCodecLockUpdate({
          preset: message.preset,
          enabled: message.enabled,
          blockAv1: message.blockAv1,
          blockVp9: message.blockVp9,
          blockH264: message.blockH264,
          block60fps: message.block60fps,
          blockHdr: message.blockHdr,
        });
        return { handled: true, data: { ok: true, ...result } };
      }

      case 'UI_SET_PLAYBACK_GUARDS': {
        const guards = this.applyPlaybackGuardsUpdate(message.guards);
        return { handled: true, data: { ok: true, guards } };
      }

      case 'UI_GET_MEDIA_INFO': {
        const info = await this.qualityCodec.queryMediaInfo(220);
        return { handled: true, data: info };
      }

      case 'UI_TOGGLE_PIP': {
        const ok = await togglePictureInPicture();
        return { handled: true, data: { ok } };
      }

      case 'UI_GET_ACTIVE_VIDEO_STATE': {
        const info = await this.qualityCodec.queryMediaInfo(180);
        return { handled: true, data: this.getActiveVideoState(info) };
      }

      default:
        return { handled: false };
    }
  }

  public buildPaletteCommands(): PaletteCommand[] {
    const currentSpeed = this.speed.getCurrentSpeed();
    const loopState = this.abLoop.getState();
    const audioCfg = this.audio.getConfig();

    const commands: PaletteCommand[] = [];

    // 1. Element Controller Presets
    const featuredPresets = ['zen-study', 'clean-focus', 'no-shorts', 'default', 'minimal-player', 'theater-cinema'];
    for (const presetId of featuredPresets) {
      const preset = BUILT_IN_PRESETS.find((p) => p.id === presetId);
      if (!preset) continue;
      commands.push({
        id: `preset-${preset.id}`,
        title: `Preset: ${preset.name}`,
        subtitle: preset.description,
        category: 'Presets',
        keywords: ['preset', 'elements', 'hide', 'layout', preset.id, preset.name],
        badge: this.activePresetId === preset.id ? 'Active' : undefined,
        run: () => this.applyElementPreset(preset.id),
      });
    }

    // 2. Visual Element Picker
    commands.push({
      id: 'toggle-element-picker',
      title: 'Toggle Visual Element Picker',
      subtitle: 'Click any YouTube UI element to hide it cleanly',
      category: 'Tools',
      keywords: ['picker', 'inspect', 'hide', 'selector', 'block'],
      run: () => {
        if (this.callbacks.onToggleElementPicker) {
          this.callbacks.onToggleElementPicker();
        } else {
          void sendMessage({ type: 'ELEMENTS_START_PICKER' });
        }
      },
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
        run: () => {
          this.speed.setSpeed(rate, { persist: true, showToast: true });
        },
      });
    }

    // 3b. Playback Quality Lock presets
    const activeTargetQuality = this.settings.quality.enabled
      ? this.settings.quality.targetQuality
      : 'auto';
    const qualityPresets: Array<{ id: string; level: VideoQualityLevel; title: string; subtitle: string; keywords: string[] }> = [
      { id: 'quality-4k', level: 'hd2160', title: 'Lock Quality: 4K (2160p)', subtitle: 'Lock playback to 4K Ultra HD when available', keywords: ['quality', '4k', '2160p', 'uhd', 'resolution', 'lock'] },
      { id: 'quality-1440p', level: 'hd1440', title: 'Lock Quality: 1440p (2K)', subtitle: 'Lock playback to 1440p QHD when available', keywords: ['quality', '1440p', '2k', 'qhd', 'resolution', 'lock'] },
      { id: 'quality-1080p', level: 'hd1080', title: 'Lock Quality: 1080p (Full HD)', subtitle: 'Lock playback to 1080p Full HD', keywords: ['quality', '1080p', 'hd', 'fhd', 'resolution', 'lock'] },
      { id: 'quality-720p', level: 'hd720', title: 'Lock Quality: 720p (HD)', subtitle: 'Lock playback to 720p HD (bandwidth friendly)', keywords: ['quality', '720p', 'hd', 'resolution', 'lock'] },
      { id: 'quality-auto', level: 'auto', title: 'Quality: Auto (Unlock)', subtitle: 'Let YouTube choose video quality automatically', keywords: ['quality', 'auto', 'unlock', 'default', 'resolution'] },
    ];
    for (const qp of qualityPresets) {
      commands.push({
        id: qp.id,
        title: qp.title,
        subtitle: qp.subtitle,
        category: 'Player',
        keywords: qp.keywords,
        badge: activeTargetQuality === qp.level ? 'Active' : undefined,
        run: () => {
          this.applyQualityLockUpdate({
            targetQuality: qp.level,
            enabled: qp.level !== 'auto',
          });
        },
      });
    }

    // 3c. Video Codec Lock presets
    const activeCodecPreset = this.settings.codec.enabled ? this.settings.codec.preset : 'auto';
    const codecPresets: Array<{ id: string; preset: CodecPreset; title: string; subtitle: string; keywords: string[] }> = [
      { id: 'codec-auto', preset: 'auto', title: 'Codec: Auto (Default)', subtitle: 'Allow all video codecs supported by Firefox', keywords: ['codec', 'auto', 'default', 'av1', 'vp9', 'h264'] },
      { id: 'codec-h264', preset: 'h264', title: 'Codec: Force H.264 / AVC', subtitle: 'Block AV1 & VP9 for hardware decode efficiency (reload applies)', keywords: ['codec', 'h264', 'avc', 'hardware', 'battery', 'cpu'] },
      { id: 'codec-vp9', preset: 'vp9', title: 'Codec: Prefer VP9 (Block AV1)', subtitle: 'Block AV1 software decode while keeping 4K VP9 (reload applies)', keywords: ['codec', 'vp9', 'av1', 'block'] },
      { id: 'codec-av1', preset: 'av1', title: 'Codec: Prefer AV1 (Block VP9)', subtitle: 'Prefer modern AV1 streams over VP9 (reload applies)', keywords: ['codec', 'av1', 'vp9', 'modern'] },
    ];
    for (const cp of codecPresets) {
      commands.push({
        id: cp.id,
        title: cp.title,
        subtitle: cp.subtitle,
        category: 'Player',
        keywords: cp.keywords,
        badge: activeCodecPreset === cp.preset ? 'Active' : undefined,
        run: () => {
          this.applyCodecLockUpdate({
            preset: cp.preset,
            enabled: cp.preset !== 'auto' || this.settings.codec.block60fps || this.settings.codec.blockHdr,
          });
        },
      });
    }

    // 3d. Playback Guards toggles (Stable Volume, Ambient Mode, Voice Boost, Auto-Dubbed)
    const guards = this.settings.playbackGuards;
    commands.push(
      {
        id: 'guard-stable-volume',
        title: 'Toggle Block Stable Volume',
        subtitle: 'Disable YouTube dynamic volume compression (DRC)',
        category: 'Audio',
        keywords: ['stable', 'volume', 'drc', 'compression', 'guard', 'audio'],
        badge: guards.disableStableVolume ? 'ON' : 'OFF',
        run: () => {
          this.applyPlaybackGuardsUpdate(
            { disableStableVolume: !this.settings.playbackGuards.disableStableVolume },
            `Block Stable Volume ${!this.settings.playbackGuards.disableStableVolume ? 'ON' : 'OFF'}`,
          );
        },
      },
      {
        id: 'guard-ambient-mode',
        title: 'Toggle Block Ambient Mode',
        subtitle: 'Disable cinematic glow & background GPU canvas overhead',
        category: 'Player',
        keywords: ['ambient', 'cinematic', 'glow', 'lighting', 'gpu', 'guard'],
        badge: guards.disableAmbientMode ? 'ON' : 'OFF',
        run: () => {
          this.applyPlaybackGuardsUpdate(
            { disableAmbientMode: !this.settings.playbackGuards.disableAmbientMode },
            `Block Ambient Mode ${!this.settings.playbackGuards.disableAmbientMode ? 'ON' : 'OFF'}`,
          );
        },
      },
      {
        id: 'guard-voice-boost',
        title: 'Toggle Block Voice Boost',
        subtitle: 'Disable YouTube speech/voice boost audio filter',
        category: 'Audio',
        keywords: ['voice', 'boost', 'speech', 'audio', 'guard'],
        badge: guards.disableVoiceBoost ? 'ON' : 'OFF',
        run: () => {
          this.applyPlaybackGuardsUpdate(
            { disableVoiceBoost: !this.settings.playbackGuards.disableVoiceBoost },
            `Block Voice Boost ${!this.settings.playbackGuards.disableVoiceBoost ? 'ON' : 'OFF'}`,
          );
        },
      },
      {
        id: 'guard-auto-dubbed',
        title: 'Toggle Block Auto-Dubbed Audio',
        subtitle: 'Force Original audio track instead of AI auto-dubbed tracks',
        category: 'Audio',
        keywords: ['dubbed', 'auto-dub', 'original', 'audio', 'language', 'track', 'guard'],
        badge: guards.blockAutoDubbed ? 'ON' : 'OFF',
        run: () => {
          this.applyPlaybackGuardsUpdate(
            { blockAutoDubbed: !this.settings.playbackGuards.blockAutoDubbed },
            `Block Auto-Dubbed Audio ${!this.settings.playbackGuards.blockAutoDubbed ? 'ON' : 'OFF'}`,
          );
        },
      },
    );

    // 4. A-B Loop & Quick QoL controls
    commands.push(
      {
        id: 'instant-replay',
        title: `Instant Replay (-${this.settings.playbackQol.instantReplaySec || 10}s)`,
        subtitle: 'Jump back immediately to re-watch the last few seconds',
        category: 'Player',
        keywords: ['replay', 'rewind', 'back', 'jump', 'instant'],
        shortcut: 'Alt+J',
        run: () => {
          this.playbackQol.instantReplay();
        },
      },
      {
        id: 'step-frame-forward',
        title: 'Step Frame Forward (+1 frame)',
        subtitle: 'Pause and advance exactly 1 video frame',
        category: 'Player',
        keywords: ['frame', 'step', 'forward', 'next'],
        shortcut: 'Alt+.',
        run: () => {
          this.playbackQol.stepFrame(1);
        },
      },
      {
        id: 'step-frame-back',
        title: 'Step Frame Backward (-1 frame)',
        subtitle: 'Pause and rewind exactly 1 video frame',
        category: 'Player',
        keywords: ['frame', 'step', 'backward', 'prev'],
        shortcut: 'Alt+,',
        run: () => {
          this.playbackQol.stepFrame(-1);
        },
      },
      {
        id: 'toggle-wheel-controls',
        title: 'Toggle Mouse-Wheel Player Controls',
        subtitle: 'Scroll player for volume, scrubber for seek, Shift+Scroll for speed',
        category: 'Player',
        keywords: ['wheel', 'scroll', 'mouse', 'volume', 'seek', 'speed'],
        badge: this.settings.wheelControls.enabled ? 'ON' : 'OFF',
        run: () => {
          const next = !this.settings.wheelControls.enabled;
          this.settings.wheelControls = { ...this.settings.wheelControls, enabled: next };
          this.wheelControls.updateConfig({ ...this.settings.wheelControls });
          void sendMessage({
            type: 'SETTINGS_UPDATE',
            patch: { enhancer: { wheelControls: { enabled: next } } },
          });
          showEnhancerToast(`Mouse-Wheel Controls ${next ? 'ON' : 'OFF'}`, 'info', 1600);
        },
      },
    );

    // 4b. A-B Loop controls
    commands.push(
      {
        id: 'ab-loop-set-a',
        title: 'A-B Loop: Set Point A',
        subtitle:
          loopState.pointA !== null
            ? `Currently ${formatDuration(loopState.pointA)}`
            : 'Mark loop start at current timestamp',
        category: 'Player',
        keywords: ['loop', 'repeat', 'point a', 'ab'],
        shortcut: 'Alt+[',
        run: () => this.abLoop.markPointA(),
      },
      {
        id: 'ab-loop-set-b',
        title: 'A-B Loop: Set Point B',
        subtitle:
          loopState.pointB !== null
            ? `Currently ${formatDuration(loopState.pointB)}`
            : 'Mark loop end & start looping',
        category: 'Player',
        keywords: ['loop', 'repeat', 'point b', 'ab'],
        shortcut: 'Alt+]',
        run: () => this.abLoop.markPointB(),
      },
      {
        id: 'ab-loop-clear',
        title: 'A-B Loop: Clear Loop',
        subtitle: loopState.active ? 'Stop and remove active A-B loop' : 'Clear loop markers',
        category: 'Player',
        keywords: ['loop', 'clear', 'stop', 'reset', 'ab'],
        shortcut: 'Alt+\\',
        badge: loopState.active ? 'Active' : undefined,
        run: () => this.abLoop.clear(),
      },
    );

    // 5. Screenshot Capture
    commands.push({
      id: 'capture-screenshot',
      title: 'Capture Frame Screenshot',
      subtitle: `Native resolution ${this.settings.screenshot.format.toUpperCase()} frame`,
      category: 'Tools',
      keywords: ['screenshot', 'capture', 'frame', 'snap', 'png', 'webp', 'image'],
      run: async () => {
        await this.captureScreenshot();
      },
    });

    // 6. Timestamp Bookmark
    commands.push({
      id: 'add-bookmark',
      title: 'Add Timestamp Bookmark',
      subtitle: 'Save current timestamp + note to YTPP history',
      category: 'Tools',
      keywords: ['bookmark', 'note', 'timestamp', 'save', 'marker'],
      shortcut: 'Alt+B',
      run: () => this.bookmarks.open(),
    });

    // 7. Audio Booster & Night Mode
    const nextBoost = audioCfg.gainPercent >= 200 ? 100 : audioCfg.gainPercent === 100 ? 150 : 200;
    commands.push(
      {
        id: 'audio-boost-cycle',
        title:
          audioCfg.gainPercent > 100
            ? `Cycle Audio Boost (Next: ${nextBoost}%)`
            : 'Enable Audio Boost (150%)',
        subtitle: 'Web Audio GainNode booster (100%–300%)',
        category: 'Audio',
        keywords: ['audio', 'volume', 'boost', 'gain', 'loud'],
        badge: audioCfg.gainPercent > 100 ? `${audioCfg.gainPercent}%` : 'Off',
        run: () => this.applyAudioUpdate({ boostPercent: nextBoost }, `Audio Boost: ${nextBoost}%`),
      },
      {
        id: 'audio-boost-300',
        title: 'Audio Boost: Max 300%',
        subtitle: 'Maximum Web Audio volume amplification',
        category: 'Audio',
        keywords: ['audio', 'volume', 'boost', '300', 'max'],
        run: () => this.applyAudioUpdate({ boostPercent: 300 }, 'Audio Boost: 300%'),
      },
      {
        id: 'audio-night-mode',
        title: 'Toggle Night Mode Compressor',
        subtitle: 'Normalize loud peaks and boost quiet dialogue',
        category: 'Audio',
        keywords: ['night', 'compressor', 'audio', 'normalize', 'quiet', 'loudness'],
        badge: audioCfg.nightMode ? 'ON' : 'OFF',
        run: () =>
          this.applyAudioUpdate(
            { nightMode: !audioCfg.nightMode },
            `Night Mode ${!audioCfg.nightMode ? 'ON' : 'OFF'}`,
          ),
      },
      {
        id: 'audio-mono',
        title: 'Toggle Mono Audio Downmix',
        subtitle: 'Combine left & right channels into mono',
        category: 'Audio',
        keywords: ['mono', 'stereo', 'audio', 'headphones', 'channel'],
        badge: audioCfg.mono ? 'ON' : 'OFF',
        run: () =>
          this.applyAudioUpdate(
            { monoDownmix: !audioCfg.mono },
            `Mono Audio ${!audioCfg.mono ? 'ON' : 'OFF'}`,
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
      run: () => this.openSponsorBlockSubmit(),
    });

    // 9. Picture-in-Picture
    commands.push({
      id: 'toggle-pip',
      title: 'Toggle Picture-in-Picture (PiP)',
      subtitle: 'Pop video out into a floating window',
      category: 'Player',
      keywords: ['pip', 'picture', 'floating', 'window', 'mini'],
      run: async () => {
        await togglePictureInPicture();
      },
    });

    // 10. Open Full YTPP Dashboard
    commands.push({
      id: 'open-dashboard',
      title: 'Open Full YTPP Dashboard',
      subtitle: 'Analytics, History, SponsorBlock Studio, Elements & Settings',
      category: 'Navigation',
      keywords: ['dashboard', 'options', 'settings', 'analytics', 'history'],
      run: () => {
        if (this.callbacks.onOpenDashboard) {
          this.callbacks.onOpenDashboard();
        } else {
          void sendMessage({ type: 'UI_OPEN_OPTIONS' });
        }
      },
    });

    return commands;
  }

  private async applyElementPreset(presetId: string): Promise<void> {
    const preset = BUILT_IN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;

    this.activePresetId = preset.id;
    if (this.callbacks.onApplyElementPreset) {
      await this.callbacks.onApplyElementPreset(preset.id);
    } else {
      await sendMessage({
        type: 'ELEMENTS_APPLY_PRESET',
        presetId: preset.id,
        enabledRuleIds: [...preset.enabledRuleIds],
        homeGridColumns: preset.homeGridColumns ?? null,
      });
    }
    showEnhancerToast(`Preset applied: ${preset.name}`, 'success', 1800);
  }

  private applyAudioUpdate(
    patch: Partial<EnhancerSettings['audio']>,
    toastMsg: string,
  ): void {
    this.settings.audio = { ...this.settings.audio, ...patch };
    this.audio.updateConfig({
      gainPercent: this.settings.audio.boostPercent,
      nightMode: this.settings.audio.nightMode,
      mono: this.settings.audio.monoDownmix,
    });

    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    this.persistAudioSettings(patch);
    showEnhancerToast(toastMsg, 'info', 1600);
  }

  private persistAudioSettings(patch: Partial<EnhancerSettings['audio']>): void {
    if (this.callbacks.onUpdateAudioSettings) {
      this.callbacks.onUpdateAudioSettings(patch);
    } else {
      void sendMessage({
        type: 'SETTINGS_UPDATE',
        patch: {
          enhancer: {
            audio: { ...this.settings.audio },
          },
        },
      });
    }
  }

  private applyQualityLockUpdate(params: {
    targetQuality: VideoQualityLevel;
    enabled?: boolean;
    channelId?: string | null;
  }): VideoQualityLevel {
    const nextEnabled =
      params.enabled !== undefined ? params.enabled : params.targetQuality !== 'auto';

    if (params.channelId) {
      const key = normalizeChannelKey(params.channelId) ?? params.channelId.toLowerCase();
      const nextMap = { ...this.settings.quality.channelQualities };
      if (params.targetQuality === 'auto') {
        delete nextMap[key];
      } else {
        nextMap[key] = params.targetQuality;
      }
      this.settings.quality = {
        ...this.settings.quality,
        enabled: nextEnabled || this.settings.quality.enabled,
        channelQualities: nextMap,
      };
    } else {
      this.settings.quality = {
        ...this.settings.quality,
        enabled: nextEnabled,
        targetQuality: params.targetQuality,
      };
    }

    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    void sendMessage({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          quality: {
            enabled: this.settings.quality.enabled,
            targetQuality: this.settings.quality.targetQuality,
            channelQualities: { ...this.settings.quality.channelQualities },
          },
        },
      },
    });

    const label = formatQualityLabel(params.targetQuality);
    showEnhancerToast(
      params.targetQuality === 'auto' || !this.settings.quality.enabled
        ? 'Quality Lock: Auto'
        : `Quality locked: ${label}`,
      'info',
      1700,
    );

    return params.targetQuality;
  }

  private applyCodecLockUpdate(params: {
    preset?: CodecPreset;
    enabled?: boolean;
    blockAv1?: boolean;
    blockVp9?: boolean;
    blockH264?: boolean;
    block60fps?: boolean;
    blockHdr?: boolean;
  }): { preset: CodecPreset; reloadRecommended: boolean } {
    const prev = this.settings.codec;
    const nextPreset = params.preset ?? prev.preset;
    const next60 = params.block60fps ?? prev.block60fps;
    const nextHdr = params.blockHdr ?? prev.blockHdr;

    let nextBlockAv1 = params.blockAv1 ?? prev.blockAv1;
    let nextBlockVp9 = params.blockVp9 ?? prev.blockVp9;
    let nextBlockH264 = params.blockH264 ?? prev.blockH264;

    if (params.preset !== undefined && params.preset !== 'custom') {
      if (params.preset === 'auto') {
        nextBlockAv1 = false;
        nextBlockVp9 = false;
        nextBlockH264 = false;
      } else if (params.preset === 'h264') {
        nextBlockAv1 = true;
        nextBlockVp9 = true;
        nextBlockH264 = false;
      } else if (params.preset === 'vp9') {
        nextBlockAv1 = true;
        nextBlockVp9 = false;
        nextBlockH264 = false;
      } else if (params.preset === 'av1') {
        nextBlockAv1 = false;
        nextBlockVp9 = true;
        nextBlockH264 = false;
      }
    }

    const nextEnabled =
      params.enabled !== undefined
        ? params.enabled
        : nextPreset !== 'auto' || nextBlockAv1 || nextBlockVp9 || nextBlockH264 || next60 || nextHdr;

    // Enforce all-3-codec safety guard
    const safe = resolveCodecBlocks({
      enabled: nextEnabled,
      preset: nextPreset,
      blockAv1: nextBlockAv1,
      blockVp9: nextBlockVp9,
      blockH264: nextBlockH264,
      block60fps: next60,
      blockHdr: nextHdr,
    });

    const nextCodec: EnhancerSettings['codec'] = {
      enabled: nextEnabled,
      preset: nextPreset,
      blockAv1: safe.blockAv1,
      blockVp9: safe.blockVp9,
      blockH264: safe.blockH264,
      block60fps: next60,
      blockHdr: nextHdr,
    };

    const changed =
      prev.enabled !== nextCodec.enabled ||
      prev.preset !== nextCodec.preset ||
      prev.blockAv1 !== nextCodec.blockAv1 ||
      prev.blockVp9 !== nextCodec.blockVp9 ||
      prev.blockH264 !== nextCodec.blockH264 ||
      prev.block60fps !== nextCodec.block60fps ||
      prev.blockHdr !== nextCodec.blockHdr;

    this.settings.codec = nextCodec;
    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    void sendMessage({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          codec: { ...this.settings.codec },
        },
      },
    });

    const presetName =
      nextCodec.preset === 'h264'
        ? 'Force H.264'
        : nextCodec.preset === 'vp9'
          ? 'Prefer VP9'
          : nextCodec.preset === 'av1'
            ? 'Prefer AV1'
            : nextCodec.preset === 'custom'
              ? 'Custom'
              : 'Auto';

    showEnhancerToast(
      changed
        ? `Codec: ${presetName} (applies to next video or reload)`
        : `Codec: ${presetName}`,
      'info',
      2400,
    );

    return { preset: nextCodec.preset, reloadRecommended: changed };
  }

  private applyPlaybackGuardsUpdate(
    patch: Partial<PlaybackGuardsSettings>,
    toastMsg?: string,
  ): PlaybackGuardsSettings {
    this.settings.playbackGuards = {
      ...this.settings.playbackGuards,
      ...patch,
    };

    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
    });

    void sendMessage({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          playbackGuards: { ...this.settings.playbackGuards },
        },
      },
    });

    if (toastMsg) {
      showEnhancerToast(toastMsg, 'info', 1800);
    }

    return { ...this.settings.playbackGuards };
  }

  private openSponsorBlockSubmit(): void {
    if (this.callbacks.onOpenSponsorBlockSubmit) {
      this.callbacks.onOpenSponsorBlockSubmit();
    } else {
      window.dispatchEvent(new CustomEvent('ytpp:open-sponsorblock-submit'));
    }
  }

  private hasAnyPlayerControlEnabled(controls: EnhancerSettings['playerControls']): boolean {
    if (!controls.enabled) return false;
    return (
      controls.showScreenshot ||
      (controls.showAbLoop && this.settings.abLoopEnabled) ||
      (controls.showBookmark && this.settings.bookmarksEnabled) ||
      (controls.showSponsorSubmit && this.sponsorSubmitEnabled) ||
      (controls.showCommandPalette && this.settings.commandPaletteEnabled)
    );
  }

  private cloneSettings(s: EnhancerSettings): EnhancerSettings {
    return {
      ...s,
      speed: { ...s.speed, channelSpeeds: { ...s.speed.channelSpeeds } },
      audio: { ...s.audio },
      quality: { ...s.quality, channelQualities: { ...s.quality.channelQualities } },
      codec: { ...s.codec },
      playbackGuards: { ...s.playbackGuards },
      ryd: { ...s.ryd },
      wheelControls: { ...s.wheelControls },
      linkCleaner: { ...s.linkCleaner },
      playbackQol: { ...s.playbackQol },
      declickbait: { ...s.declickbait },
      screenshot: { ...s.screenshot },
      playerControls: { ...s.playerControls },
    };
  }

  public destroy(): void {
    this.started = false;
    this.speed.destroy();
    this.abLoop.destroy();
    this.audio.destroy();
    this.qualityCodec.destroy();
    this.wheelControls.destroy();
    this.linkCleaner.destroy();
    this.playbackQol.destroy();
    this.navigation.destroy();
    this.declickbait.destroy();
    this.remainingTime.destroy();
    this.bookmarks.destroy();
    this.commandPalette.destroy();
    this.playerControls.destroy();
    destroyEnhancerToasts();
  }
}

export function createEnhancerSuite(
  settings: EnhancerSettings,
  callbacks?: EnhancerExternalCallbacks,
  extra?: EnhancerSuiteExtra,
): EnhancerSuite {
  return new EnhancerSuite(settings, callbacks, extra);
}

// Re-export modules for direct consumption & testing
export * from './ab-loop';
export * from './audio';
export * from './bookmarks';
export * from './command-palette';
export * from './declickbait';
export * from './link-cleaner';
export * from './navigation';
export * from './playback-guards-core';
export * from './playback-qol';
export * from './player-controls';
export * from './quality-codec';
export * from './quality-codec-core';
export * from './remaining-time';
export * from './screenshot';
export * from './speed';
export * from './toast';
export * from './utils';
export * from './wheel-controls';
