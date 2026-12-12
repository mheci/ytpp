import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_AV_LAB_SETTINGS,
  EQ_PRESET_GAINS,
  composeVideoFilter,
  composeVideoTransform,
  computeRmsDb,
  createAvLabController,
  hasAnyAvLabFeatureEnabled,
} from '../../src/features/creative/av-lab';

describe('AV Lab pure math & filter/transform composition', () => {
  it('reports inactive when all 10 AV Lab settings are at neutral defaults', () => {
    expect(hasAnyAvLabFeatureEnabled(DEFAULT_AV_LAB_SETTINGS)).toBe(false);
    expect(hasAnyAvLabFeatureEnabled({ ...DEFAULT_AV_LAB_SETTINGS, cinemaDimLights: true })).toBe(true);
    expect(hasAnyAvLabFeatureEnabled({ ...DEFAULT_AV_LAB_SETTINGS, ultrawideCrop: '21:9' })).toBe(true);
    expect(hasAnyAvLabFeatureEnabled({ ...DEFAULT_AV_LAB_SETTINGS, audioEqPreset: 'podcast' })).toBe(true);
  });

  it('composes ultrawide zoom, horizontal mirror, and aspect-fitted rotation cleanly', () => {
    expect(composeVideoTransform({ ultrawideCrop: 'fit', mirrorVideo: false, rotateVideo: 0 })).toBe('');
    expect(composeVideoTransform({ ultrawideCrop: '21:9', mirrorVideo: false, rotateVideo: 0 })).toBe(
      'scale(1.333)',
    );
    expect(composeVideoTransform({ ultrawideCrop: '1.25x', mirrorVideo: true, rotateVideo: 0 })).toBe(
      'scale(-1.25, 1.25)',
    );
    expect(composeVideoTransform({ ultrawideCrop: 'fit', mirrorVideo: false, rotateVideo: 90 }, 16 / 9)).toBe(
      'rotate(90deg) scale(0.563)',
    );
  });

  it('composes picture calibration filters cleanly', () => {
    expect(
      composeVideoFilter({
        pictureFilterPreset: 'none',
        pictureBrightness: 100,
        pictureContrast: 100,
        pictureSaturation: 100,
      }),
    ).toBe('');

    const filter = composeVideoFilter({
      pictureFilterPreset: 'warm-night',
      pictureBrightness: 110,
      pictureContrast: 95,
      pictureSaturation: 100,
    });
    expect(filter).toContain('brightness(110%)');
    expect(filter).toContain('contrast(95%)');
    expect(filter).toContain('sepia(24%)');
  });

  it('computes accurate RMS dBFS loudness and exposes 3-band EQ presets', () => {
    expect(computeRmsDb(new Float32Array([0, 0, 0, 0]))).toBe(-100);
    expect(computeRmsDb(new Float32Array([1, -1, 1, -1]))).toBe(0);
    expect(computeRmsDb(new Float32Array([0.1, -0.1, 0.1, -0.1]))).toBeCloseTo(-20, 1);
    expect(EQ_PRESET_GAINS.podcast.mid).toBeGreaterThan(0);
    expect(EQ_PRESET_GAINS['bass-boost'].low).toBeGreaterThan(0);
  });
});

describe('AvLabController DOM lifecycle & zero-footprint OFF mode', () => {
  beforeEach(() => {
    document.body.textContent = '';
    document.head.textContent = '';
  });

  afterEach(() => {
    document.body.textContent = '';
    document.head.textContent = '';
  });

  it('injects ZERO DOM nodes and ZERO style tags when all 10 AV Lab features are OFF', () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    player.appendChild(video);
    document.body.appendChild(player);

    const ctrl = createAvLabController(DEFAULT_AV_LAB_SETTINGS);
    ctrl.start();

    expect(document.getElementById('ytpp-av-video-fx-style')).toBeNull();
    expect(document.getElementById('ytpp-av-dim-backdrop')).toBeNull();
    expect(document.getElementById('ytpp-av-audio-deck-host')).toBeNull();
    expect(document.getElementById('ytpp-av-mini-player-style')).toBeNull();

    ctrl.destroy();
  });

  it('applies Cinema Dim Lights, video FX CSS, Audio-Only deck, and tears down cleanly when disabled', () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    player.appendChild(video);
    document.body.appendChild(player);

    const ctrl = createAvLabController({
      ...DEFAULT_AV_LAB_SETTINGS,
      cinemaDimLights: true,
      cinemaDimOpacity: 85,
      mirrorVideo: true,
      pictureFilterPreset: 'grayscale',
      audioOnlyMode: true,
    });
    ctrl.start();

    expect(document.getElementById('ytpp-av-dim-backdrop')).not.toBeNull();
    const fxStyle = document.getElementById('ytpp-av-video-fx-style');
    expect(fxStyle?.textContent).toContain('scaleX(-1)');
    expect(fxStyle?.textContent).toContain('grayscale(100%)');
    expect(document.getElementById('ytpp-av-audio-deck-host')?.shadowRoot).not.toBeNull();

    // Clicking backdrop restores lights
    document.getElementById('ytpp-av-dim-backdrop')?.click();
    expect(document.getElementById('ytpp-av-dim-backdrop')).toBeNull();

    // Disabling all features removes every injected element & style
    ctrl.updateSettings(DEFAULT_AV_LAB_SETTINGS);
    expect(document.getElementById('ytpp-av-video-fx-style')).toBeNull();
    expect(document.getElementById('ytpp-av-audio-deck-host')).toBeNull();

    ctrl.destroy();
  });

  it('runs smooth volume fade-in on play without throwing', () => {
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.volume = 0.8;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(performance.now() + 300);
      return 1;
    });
    document.body.appendChild(video);

    const ctrl = createAvLabController({ ...DEFAULT_AV_LAB_SETTINGS, smoothAudioFade: true });
    ctrl.start();
    video.dispatchEvent(new Event('play'));

    expect(rafSpy).toHaveBeenCalled();
    expect(video.volume).toBeCloseTo(0.8, 2);

    ctrl.destroy();
  });
});
