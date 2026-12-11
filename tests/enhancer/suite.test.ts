import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDefaultSettings, DEFAULT_ENHANCER_SETTINGS } from '@shared/defaults';
import * as messages from '@shared/messages';
import { EnhancerSuite, YTPP_BRIDGE_STORAGE_KEY } from '../../src/features/enhancer/index';

function createEnabledPlayerControlsSettings() {
  return {
    ...DEFAULT_ENHANCER_SETTINGS,
    abLoopEnabled: true,
    bookmarksEnabled: true,
    commandPaletteEnabled: true,
    playerControls: {
      enabled: true,
      showScreenshot: true,
      showAbLoop: true,
      showBookmark: true,
      showSponsorSubmit: true,
      showCommandPalette: true,
    },
  };
}

describe('EnhancerSuite orchestrator', () => {
  beforeEach(() => {
    document.body.textContent = '';
    window.history.replaceState({}, '', '/watch?v=dQw4w9WgXcQ');
  });

  afterEach(() => {
    document.body.textContent = '';
  });

  it('builds complete Spotlight Command Palette commands including presets, speed, loop, audio, and tools', () => {
    const onApplyElementPreset = vi.fn();
    const onToggleElementPicker = vi.fn();
    const onOpenDashboard = vi.fn();

    const suite = new EnhancerSuite(DEFAULT_ENHANCER_SETTINGS, {
      onApplyElementPreset,
      onToggleElementPicker,
      onOpenDashboard,
    });

    const commands = suite.buildPaletteCommands();
    const ids = new Set(commands.map((c) => c.id));

    expect(ids.has('preset-zen-study')).toBe(true);
    expect(ids.has('preset-clean-focus')).toBe(true);
    expect(ids.has('preset-no-shorts')).toBe(true);
    expect(ids.has('preset-default')).toBe(true);
    expect(ids.has('toggle-element-picker')).toBe(true);
    expect(ids.has('speed-1x')).toBe(true);
    expect(ids.has('speed-1.25x')).toBe(true);
    expect(ids.has('speed-1.5x')).toBe(true);
    expect(ids.has('speed-2x')).toBe(true);
    expect(ids.has('speed-2.5x')).toBe(true);
    expect(ids.has('ab-loop-set-a')).toBe(true);
    expect(ids.has('ab-loop-set-b')).toBe(true);
    expect(ids.has('ab-loop-clear')).toBe(true);
    expect(ids.has('capture-screenshot')).toBe(true);
    expect(ids.has('add-bookmark')).toBe(true);
    expect(ids.has('audio-boost-cycle')).toBe(true);
    expect(ids.has('audio-night-mode')).toBe(true);
    expect(ids.has('sponsorblock-submit')).toBe(true);
    expect(ids.has('toggle-pip')).toBe(true);
    expect(ids.has('open-dashboard')).toBe(true);
    expect(ids.has('quality-4k')).toBe(true);
    expect(ids.has('quality-1440p')).toBe(true);
    expect(ids.has('quality-1080p')).toBe(true);
    expect(ids.has('quality-720p')).toBe(true);
    expect(ids.has('quality-auto')).toBe(true);
    expect(ids.has('codec-auto')).toBe(true);
    expect(ids.has('codec-h264')).toBe(true);
    expect(ids.has('codec-vp9')).toBe(true);
    expect(ids.has('codec-av1')).toBe(true);
    expect(ids.has('guard-stable-volume')).toBe(true);
    expect(ids.has('guard-ambient-mode')).toBe(true);
    expect(ids.has('guard-voice-boost')).toBe(true);
    expect(ids.has('guard-auto-dubbed')).toBe(true);
    expect(ids.has('instant-replay')).toBe(true);
    expect(ids.has('step-frame-forward')).toBe(true);
    expect(ids.has('step-frame-back')).toBe(true);
    expect(ids.has('toggle-wheel-controls')).toBe(true);

    const pickerCmd = commands.find((c) => c.id === 'toggle-element-picker');
    pickerCmd?.run();
    expect(onToggleElementPicker).toHaveBeenCalledTimes(1);

    const dashCmd = commands.find((c) => c.id === 'open-dashboard');
    dashCmd?.run();
    expect(onOpenDashboard).toHaveBeenCalledTimes(1);

    suite.destroy();
  });

  it('maintains strict zero-footprint (0 DOM nodes, 0 style tags, 0 localStorage writes, 0 key hijacks) with v2.0.0 all-OFF defaults', () => {
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      value: {
        get length() {
          return store.size;
        },
        clear: () => store.clear(),
        getItem: (k: string) => store.get(k) ?? null,
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        removeItem: (k: string) => store.delete(k),
        setItem: (k: string, v: string) => store.set(k, String(v)),
      },
      configurable: true,
      writable: true,
    });

    const player = document.createElement('div');
    player.id = 'movie_player';
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.currentTime = 30;
    video.playbackRate = 1.0;
    Object.defineProperty(video, 'duration', { value: 180, configurable: true });
    player.appendChild(video);

    const rightControls = document.createElement('div');
    rightControls.className = 'ytp-right-controls';
    const timeDisplay = document.createElement('div');
    timeDisplay.className = 'ytp-time-display';
    player.append(timeDisplay, rightControls);
    document.body.appendChild(player);

    const suite = new EnhancerSuite(DEFAULT_ENHANCER_SETTINGS);
    suite.start();

    expect(document.querySelector('[data-ytpp-ui]')).toBeNull();
    expect(document.getElementById('ytpp-player-controls-cluster')).toBeNull();
    expect(document.getElementById('ytpp-player-controls-style')).toBeNull();
    expect(document.getElementById('ytpp-ambient-guard')).toBeNull();
    expect(document.querySelector('.ytpp-remaining-time')).toBeNull();
    expect(store.has(YTPP_BRIDGE_STORAGE_KEY)).toBe(false);

    // Shortcuts must NOT fire when disabled
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', altKey: true, cancelable: true }),
    );
    expect(suite.commandPalette.isPaletteOpen()).toBe(false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: ']', cancelable: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', altKey: true, cancelable: true }),
    );
    expect(video.playbackRate).toBe(1.0);
    expect(video.currentTime).toBe(30);

    suite.destroy();
  });

  it('mounts player controls into .ytp-right-controls and cleans up cluster + style on disable/destroy', () => {
    const rightControls = document.createElement('div');
    rightControls.className = 'ytp-right-controls';
    document.body.appendChild(rightControls);

    const suite = new EnhancerSuite(createEnabledPlayerControlsSettings());
    suite.start();

    const cluster = document.getElementById('ytpp-player-controls-cluster');
    expect(cluster).not.toBeNull();
    expect(document.getElementById('ytpp-player-controls-style')).not.toBeNull();
    expect(cluster?.querySelectorAll('button.ytpp-ctrl-btn')).toHaveLength(5);

    // Toggling OFF live removes both cluster AND injected <style>
    suite.updateSettings(DEFAULT_ENHANCER_SETTINGS);
    expect(document.getElementById('ytpp-player-controls-cluster')).toBeNull();
    expect(document.getElementById('ytpp-player-controls-style')).toBeNull();

    suite.destroy();
  });

  it('handles content-script messages for speed, audio, pause, and active video state', async () => {
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.playbackRate = 1.0;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    document.body.appendChild(video);

    const suite = new EnhancerSuite(DEFAULT_ENHANCER_SETTINGS, {
      onSaveDefaultSpeed: vi.fn(),
      onSaveChannelSpeed: vi.fn(),
    });
    suite.start();

    const speedRes = await suite.handleMessage({ type: 'UI_SET_SPEED', speed: 1.75 });
    expect(speedRes).toEqual({ handled: true, data: { ok: true, speed: 1.75 } });
    expect(video.playbackRate).toBe(1.75);

    const stateRes = await suite.handleMessage({ type: 'UI_GET_ACTIVE_VIDEO_STATE' });
    expect(stateRes.handled).toBe(true);
    if (stateRes.handled) {
      const state = stateRes.data as { videoId: string; playbackRate: number } | null;
      expect(state?.videoId).toBe('dQw4w9WgXcQ');
      expect(state?.playbackRate).toBe(1.75);
    }

    const pauseRes = await suite.handleMessage({ type: 'TAB_PAUSE_VIDEO' });
    expect(pauseRes).toEqual({ handled: true, data: { ok: true } });
    expect(pauseSpy).toHaveBeenCalledTimes(1);

    const unhandled = await suite.handleMessage({ type: 'SETTINGS_GET' });
    expect(unhandled).toEqual({ handled: false });

    suite.destroy();
  });

  it('gates SponsorBlock player control button on sponsorSubmitEnabled and updateFullSettings', () => {
    const rightControls = document.createElement('div');
    rightControls.className = 'ytp-right-controls';
    document.body.appendChild(rightControls);

    const suite = new EnhancerSuite(
      createEnabledPlayerControlsSettings(),
      {},
      { sponsorSubmitEnabled: false },
    );
    suite.start();

    expect(
      document.querySelector('#ytpp-player-controls-cluster [data-ytpp-action="sponsorblock"]'),
    ).toBeNull();

    const full = createDefaultSettings();
    full.enhancer = createEnabledPlayerControlsSettings();
    full.sponsorBlock.showSubmitButton = true;
    suite.updateFullSettings(full);
    expect(
      document.querySelector('#ytpp-player-controls-cluster [data-ytpp-action="sponsorblock"]'),
    ).not.toBeNull();

    full.sponsorBlock.showSubmitButton = false;
    suite.updateFullSettings(full);
    expect(
      document.querySelector('#ytpp-player-controls-cluster [data-ytpp-action="sponsorblock"]'),
    ).toBeNull();

    suite.destroy();
  });

  it('persists UI_SET_AUDIO and speed updates using narrow SETTINGS_UPDATE patches', async () => {
    const sendSpy = vi
      .spyOn(messages, 'sendMessage')
      .mockResolvedValue({ ok: true, data: createDefaultSettings() });

    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.playbackRate = 1.0;
    document.body.appendChild(video);

    const suite = new EnhancerSuite(DEFAULT_ENHANCER_SETTINGS);
    suite.start();

    const audioRes = await suite.handleMessage({
      type: 'UI_SET_AUDIO',
      boostPercent: 200,
      nightMode: true,
    });
    expect(audioRes).toEqual({ handled: true, data: { ok: true } });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          audio: {
            boostPercent: 200,
            nightMode: true,
            monoDownmix: false,
          },
        },
      },
    });

    sendSpy.mockClear();
    await suite.handleMessage({ type: 'UI_SET_SPEED', speed: 1.5 });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          speed: { defaultSpeed: 1.5 },
        },
      },
    });

    suite.destroy();
  });

  it('handles UI_SET_QUALITY, UI_SET_CODEC, and UI_GET_MEDIA_INFO with narrow patches and safety guard', async () => {
    const sendSpy = vi
      .spyOn(messages, 'sendMessage')
      .mockResolvedValue({ ok: true, data: createDefaultSettings() });

    const suite = new EnhancerSuite(DEFAULT_ENHANCER_SETTINGS);
    suite.start();

    const qRes = await suite.handleMessage({
      type: 'UI_SET_QUALITY',
      targetQuality: 'hd2160',
      enabled: true,
    });
    expect(qRes).toEqual({ handled: true, data: { ok: true, targetQuality: 'hd2160' } });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          quality: {
            enabled: true,
            targetQuality: 'hd2160',
            channelQualities: {},
          },
        },
      },
    });

    sendSpy.mockClear();
    // Attempt to block all 3 video codecs -> safety guard keeps H.264 unblocked!
    const cRes = await suite.handleMessage({
      type: 'UI_SET_CODEC',
      preset: 'custom',
      enabled: true,
      blockAv1: true,
      blockVp9: true,
      blockH264: true,
      block60fps: true,
      blockHdr: false,
    });
    expect(cRes).toEqual({
      handled: true,
      data: { ok: true, preset: 'custom', reloadRecommended: true },
    });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          codec: {
            enabled: true,
            preset: 'custom',
            blockAv1: true,
            blockVp9: true,
            blockH264: false,
            block60fps: true,
            blockHdr: false,
          },
        },
      },
    });

    const mediaRes = await suite.handleMessage({ type: 'UI_GET_MEDIA_INFO' });
    expect(mediaRes.handled).toBe(true);

    sendSpy.mockClear();
    const guardsRes = await suite.handleMessage({
      type: 'UI_SET_PLAYBACK_GUARDS',
      guards: { disableAmbientMode: false, blockAutoDubbed: true },
    });
    expect(guardsRes).toEqual({
      handled: true,
      data: {
        ok: true,
        guards: {
          disableStableVolume: false,
          disableAmbientMode: false,
          disableVoiceBoost: false,
          blockAutoDubbed: true,
          showGuardToast: true,
        },
      },
    });
    expect(sendSpy).toHaveBeenCalledWith({
      type: 'SETTINGS_UPDATE',
      patch: {
        enhancer: {
          playbackGuards: {
            disableStableVolume: false,
            disableAmbientMode: false,
            disableVoiceBoost: false,
            blockAutoDubbed: true,
            showGuardToast: true,
          },
        },
      },
    });

    suite.destroy();
  });
});
