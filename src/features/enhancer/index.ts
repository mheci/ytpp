/**
 * Unified YTPP Power Enhancer & Creative Features Suite orchestrator.
 * Wires Speed, A-B Loop, Screenshot, Web Audio Booster, Navigation/Shorts Redirect,
 * De-Clickbait, Remaining Time, Quick Bookmarks, Spotlight Command Palette,
 * and Player Action Bar Controls to shared YTPP settings and messages.
 */

import { sendMessage, type YTPPMessage } from '@shared/messages';
import {
  applyCodecSettingsTransition,
  applyQualitySettingsTransition,
  formatCodecPresetLabel,
} from '@shared/playback-policy';
import { cloneValue } from '@shared/storage';
import {
  createYouTubeLifecycleHub,
  extractCurrentChannelId,
  extractCurrentChannelName,
  extractCurrentVideoTitle,
  extractVideoIdLoose as extractVideoIdFromUrl,
  getVideoElement as findPrimaryVideo,
  type YouTubeLifecycleHub,
} from '@shared/youtube';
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
import { buildEnhancerPaletteCommands } from './palette-commands';
import { PlaybackQolController } from './playback-qol';
import { PlayerControlsController } from './player-controls';
import { QualityCodecController } from './quality-codec';
import { formatQualityLabel } from './quality-codec-core';
import { RemainingTimeController } from './remaining-time';
import { captureVideoScreenshot, type ScreenshotAction } from './screenshot';
import { SpeedController } from './speed';
import { destroyEnhancerToasts, showEnhancerToast } from './toast';
import { WheelControlsController } from './wheel-controls';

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
  lifecycleHub?: YouTubeLifecycleHub;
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
  private readonly lifecycleHub: YouTubeLifecycleHub;
  private readonly ownsLifecycleHub: boolean;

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
    this.ownsLifecycleHub = !extra?.lifecycleHub;
    this.lifecycleHub = extra?.lifecycleHub ?? createYouTubeLifecycleHub();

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
      this.lifecycleHub,
    );

    this.abLoop = new ABLoopController(
      this.settings.abLoopEnabled,
      {
        onStateChange: (loopState) => {
          this.playerControls.setABLoopActive(loopState.pointA !== null || loopState.active);
        },
      },
      this.lifecycleHub,
    );

    this.audio = new AudioEnhancerController(
      {
        gainPercent: this.settings.audio.boostPercent,
        nightMode: this.settings.audio.nightMode,
        mono: this.settings.audio.monoDownmix,
      },
      this.lifecycleHub,
    );

    this.qualityCodec = new QualityCodecController({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
      disableAutoplay: this.settings.disableAutoplay,
      lifecycleHub: this.lifecycleHub,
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

    this.playbackQol = new PlaybackQolController(
      {
        autoConfirmContinueWatching: this.settings.playbackQol.autoConfirmContinueWatching,
        pauseAutoRewindSec: this.settings.playbackQol.pauseAutoRewindSec,
        autoExitFullscreenOnEnd: this.settings.playbackQol.autoExitFullscreenOnEnd,
        autoPauseOnTabHide: this.settings.playbackQol.autoPauseOnTabHide,
        autoResumeOnTabShow: this.settings.playbackQol.autoResumeOnTabShow,
        enableFrameStepper: this.settings.playbackQol.enableFrameStepper,
        instantReplaySec: this.settings.playbackQol.instantReplaySec,
        shortcutsEnabled: this.settings.keyboardShortcutsEnabled,
      },
      this.lifecycleHub,
    );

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
      this.lifecycleHub,
    );

    this.declickbait = new DeClickbaitController({
      normalizeTitles: this.settings.declickbait.normalizeTitles,
      replaceThumbnails: this.settings.declickbait.replaceThumbnails,
    });

    this.remainingTime = new RemainingTimeController(
      {
        enabled: this.settings.showRemainingTime,
        showAtNormalSpeed: this.settings.alwaysShowRemainingTime,
      },
      this.lifecycleHub,
    );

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
      this.lifecycleHub,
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
      disableAutoplay: this.settings.disableAutoplay,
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
        if (!message.fromBroadcast) {
          this.persistAudioSettings(audioPatch);
        }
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
    return buildEnhancerPaletteCommands({
      settings: this.settings,
      activePresetId: this.activePresetId,
      currentSpeed: this.speed.getCurrentSpeed(),
      loopState: this.abLoop.getState(),
      audioConfig: this.audio.getConfig(),
      actions: {
        applyElementPreset: (presetId) => {
          void this.applyElementPreset(presetId);
        },
        toggleElementPicker: () => {
          if (this.callbacks.onToggleElementPicker) {
            this.callbacks.onToggleElementPicker();
          } else {
            void sendMessage({ type: 'ELEMENTS_START_PICKER' });
          }
        },
        setSpeed: (rate) => {
          this.speed.setSpeed(rate, { persist: true, showToast: true });
        },
        applyQualityLock: (params) => {
          this.applyQualityLockUpdate(params);
        },
        applyCodecLock: (params) => {
          this.applyCodecLockUpdate(params);
        },
        applyPlaybackGuards: (patch, toastMsg) => {
          this.applyPlaybackGuardsUpdate(patch, toastMsg);
        },
        instantReplay: () => {
          this.playbackQol.instantReplay();
        },
        stepFrame: (delta) => {
          this.playbackQol.stepFrame(delta);
        },
        toggleWheelControls: () => {
          const next = !this.settings.wheelControls.enabled;
          this.settings.wheelControls = { ...this.settings.wheelControls, enabled: next };
          this.wheelControls.updateConfig({ ...this.settings.wheelControls });
          void sendMessage({
            type: 'SETTINGS_UPDATE',
            patch: { enhancer: { wheelControls: { enabled: next } } },
          });
          showEnhancerToast(`Mouse-Wheel Controls ${next ? 'ON' : 'OFF'}`, 'info', 1600);
        },
        markLoopA: () => this.abLoop.markPointA(),
        markLoopB: () => this.abLoop.markPointB(),
        clearLoop: () => this.abLoop.clear(),
        captureScreenshot: async () => {
          await this.captureScreenshot();
        },
        openBookmark: () => this.bookmarks.open(),
        applyAudio: (patch, toastMsg) => this.applyAudioUpdate(patch, toastMsg),
        openSponsorBlockSubmit: () => this.openSponsorBlockSubmit(),
        togglePip: async () => {
          await togglePictureInPicture();
        },
        openDashboard: () => {
          if (this.callbacks.onOpenDashboard) {
            this.callbacks.onOpenDashboard();
          } else {
            void sendMessage({ type: 'UI_OPEN_OPTIONS' });
          }
        },
      },
    });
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
      disableAutoplay: this.settings.disableAutoplay,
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
    this.settings.quality = applyQualitySettingsTransition(this.settings.quality, params);

    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
      disableAutoplay: this.settings.disableAutoplay,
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
    const { next: nextCodec, changed } = applyCodecSettingsTransition(this.settings.codec, params);

    this.settings.codec = nextCodec;
    this.qualityCodec.updateConfig({
      quality: this.settings.quality,
      codec: this.settings.codec,
      playbackGuards: this.settings.playbackGuards,
      disableAutoplay: this.settings.disableAutoplay,
    });

    void sendMessage({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          codec: { ...this.settings.codec },
        },
      },
    });

    const presetName = formatCodecPresetLabel(nextCodec.preset);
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
      disableAutoplay: this.settings.disableAutoplay,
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
    return cloneValue(s);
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
    if (this.ownsLifecycleHub) {
      this.lifecycleHub.destroy();
    }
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
export * from './wheel-controls';
