/**
 * YTPP v2.2.0 Creative Group A - AV Lab (Features #1–#10):
 *  1. Cinema Dim Lights (`Alt+L` + click-outside restore)
 *  2. Ultrawide 21:9 Crop / Video Zoom
 *  3. Video Mirror (Horizontal Flip)
 *  4. Video Rotation (0 / 90 / 180 / 270 deg with aspect auto-fit)
 *  5. Picture Calibration Filters (Presets + Brightness / Contrast / Saturation)
 *  6. Silence Skipper (Lazy AnalyserNode RMS dB detector, pauses when tab hidden)
 *  7. Audio EQ (3-band BiquadFilterNode) & Stereo Balance (StereoPannerNode)
 *  8. Audio-Only Podcast Mode (YouTube-Native Shadow DOM audio deck)
 *  9. Scroll-Docked Floating Mini-Player (IntersectionObserver - zero scroll jank)
 * 10. Smooth Volume Fade-In (250ms ramp on play)
 *
 * Strictly zero-footprint when all 10 features are OFF. Zero innerHTML/eval.
 */

import {
  clamp,
  createEl,
  createShadowOverlay,
  extractCurrentChannelName,
  extractCurrentVideoTitle,
  findPrimaryVideo,
  formatDuration,
  isEditableEvent,
  roundToPrecision,
} from '../enhancer/utils';
import { showEnhancerToast } from '../enhancer/toast';

export type UltrawideCropMode = 'fit' | '21:9' | '1.25x' | '1.5x';
export type VideoRotationDeg = 0 | 90 | 180 | 270;
export type PictureFilterPreset = 'none' | 'warm-night' | 'vivid' | 'grayscale' | 'high-contrast';
export type AudioEqPreset = 'flat' | 'podcast' | 'bass-boost' | 'treble-clarity' | 'late-night';

export interface AvLabSettings {
  cinemaDimLights: boolean;
  cinemaDimOpacity: number;
  ultrawideCrop: UltrawideCropMode;
  mirrorVideo: boolean;
  rotateVideo: VideoRotationDeg;
  pictureFilterPreset: PictureFilterPreset;
  pictureBrightness: number;
  pictureContrast: number;
  pictureSaturation: number;
  silenceSkipper: boolean;
  silenceSpeed: number;
  silenceThresholdDb: number;
  audioEqPreset: AudioEqPreset;
  stereoBalance: number;
  audioOnlyMode: boolean;
  scrollMiniPlayer: boolean;
  smoothAudioFade: boolean;
}

export const DEFAULT_AV_LAB_SETTINGS: AvLabSettings = {
  cinemaDimLights: false,
  cinemaDimOpacity: 80,
  ultrawideCrop: 'fit',
  mirrorVideo: false,
  rotateVideo: 0,
  pictureFilterPreset: 'none',
  pictureBrightness: 100,
  pictureContrast: 100,
  pictureSaturation: 100,
  silenceSkipper: false,
  silenceSpeed: 2.5,
  silenceThresholdDb: -35,
  audioEqPreset: 'flat',
  stereoBalance: 0,
  audioOnlyMode: false,
  scrollMiniPlayer: false,
  smoothAudioFade: false,
};

export const EQ_PRESET_GAINS: Record<AudioEqPreset, { low: number; mid: number; high: number }> = {
  flat: { low: 0, mid: 0, high: 0 },
  podcast: { low: -3, mid: 4.5, high: 2 },
  'bass-boost': { low: 6.5, mid: 0, high: 0.5 },
  'treble-clarity': { low: -1.5, mid: 1.5, high: 5.5 },
  'late-night': { low: -5, mid: 3, high: -1.5 },
};

/**
 * Returns true if at least one of the 10 AV Lab features is active.
 */
export function hasAnyAvLabFeatureEnabled(s: AvLabSettings): boolean {
  return Boolean(
    s.cinemaDimLights ||
      s.ultrawideCrop !== 'fit' ||
      s.mirrorVideo ||
      s.rotateVideo !== 0 ||
      s.pictureFilterPreset !== 'none' ||
      s.pictureBrightness !== 100 ||
      s.pictureContrast !== 100 ||
      s.pictureSaturation !== 100 ||
      s.silenceSkipper ||
      s.audioEqPreset !== 'flat' ||
      s.stereoBalance !== 0 ||
      s.audioOnlyMode ||
      s.scrollMiniPlayer ||
      s.smoothAudioFade,
  );
}

/**
 * Compose GPU CSS `transform` combining ultrawide zoom, horizontal mirror, and rotation.
 */
export function composeVideoTransform(
  settings: Pick<AvLabSettings, 'ultrawideCrop' | 'mirrorVideo' | 'rotateVideo'>,
  aspectRatio = 16 / 9,
): string {
  const parts: string[] = [];

  let scale = 1;
  if (settings.ultrawideCrop === '21:9') {
    scale = 1.333;
  } else if (settings.ultrawideCrop === '1.25x') {
    scale = 1.25;
  } else if (settings.ultrawideCrop === '1.5x') {
    scale = 1.5;
  }

  // Auto-scale 90/270 deg rotations so sideways uploads fit inside the player viewport
  if (settings.rotateVideo === 90 || settings.rotateVideo === 270) {
    const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.5 ? aspectRatio : 16 / 9;
    scale = roundToPrecision(scale / safeAspect, 3);
  }

  if (settings.rotateVideo !== 0) {
    parts.push(`rotate(${settings.rotateVideo}deg)`);
  }
  if (settings.mirrorVideo) {
    parts.push(scale !== 1 ? `scale(${-scale}, ${scale})` : 'scaleX(-1)');
  } else if (scale !== 1) {
    parts.push(`scale(${scale})`);
  }

  return parts.join(' ');
}

/**
 * Compose GPU CSS `filter` string from picture preset + fine brightness/contrast/saturation.
 */
export function composeVideoFilter(
  settings: Pick<
    AvLabSettings,
    'pictureFilterPreset' | 'pictureBrightness' | 'pictureContrast' | 'pictureSaturation'
  >,
): string {
  const parts: string[] = [];

  const brightness = clamp(settings.pictureBrightness, 25, 200);
  const contrast = clamp(settings.pictureContrast, 25, 200);
  const saturation = clamp(settings.pictureSaturation, 0, 250);

  if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
  if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
  if (saturation !== 100) parts.push(`saturate(${saturation}%)`);

  switch (settings.pictureFilterPreset) {
    case 'warm-night':
      parts.push('sepia(24%) brightness(92%) contrast(98%)');
      break;
    case 'vivid':
      parts.push('saturate(132%) contrast(108%)');
      break;
    case 'grayscale':
      parts.push('grayscale(100%)');
      break;
    case 'high-contrast':
      parts.push('contrast(135%) brightness(104%)');
      break;
    case 'none':
    default:
      break;
  }

  return parts.join(' ');
}

/**
 * Compute RMS loudness in decibels (dBFS) from normalized Float32 PCM time-domain samples.
 * Returns -100 for pure silence.
 */
export function computeRmsDb(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-5) return -100;
  return roundToPrecision(20 * Math.log10(rms), 2);
}

interface AvAudioChain {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  panner: StereoPannerNode | null;
  analyser: AnalyserNode;
}

const avAudioChains = new WeakMap<HTMLVideoElement, AvAudioChain>();

const VIDEO_FX_STYLE_ID = 'ytpp-av-video-fx-style';
const DIM_BACKDROP_ID = 'ytpp-av-dim-backdrop';
const AUDIO_DECK_HOST_ID = 'ytpp-av-audio-deck-host';
const MINI_PLAYER_STYLE_ID = 'ytpp-av-mini-player-style';
const MINI_CLOSE_HOST_ID = 'ytpp-av-mini-close-host';

const AUDIO_DECK_CSS = `
:host {
  all: initial;
  position: absolute;
  inset: 0;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none !important;
  background: #0f0f0f;
  font-family: Roboto, "YouTube Sans", Arial, sans-serif;
}
.ytpp-deck {
  width: min(440px, calc(100% - 48px));
  padding: 20px 22px;
  border-radius: 12px;
  background: rgba(24, 24, 24, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #f1f1f1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);
}
.ytpp-deck-kicker {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #aaaaaa;
}
.ytpp-deck-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #ff0033;
}
.ytpp-deck-title {
  font-size: 15px;
  font-weight: 600;
  color: #f1f1f1;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.ytpp-deck-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  color: #aaaaaa;
  font-variant-numeric: tabular-nums;
}
`;

const MINI_PLAYER_CSS = `
#movie_player.ytpp-scroll-mini-docked {
  position: fixed !important;
  right: 20px !important;
  bottom: 20px !important;
  width: 360px !important;
  height: 202px !important;
  z-index: 2147483000 !important;
  border-radius: 12px !important;
  overflow: hidden !important;
  border: 1px solid rgba(255, 255, 255, 0.14) !important;
  box-shadow: 0 16px 44px rgba(0, 0, 0, 0.65) !important;
  background: #0f0f0f !important;
}
`;

const MINI_CLOSE_CSS = `
:host {
  all: initial;
  position: fixed;
  right: 28px;
  bottom: 190px;
  z-index: 2147483005;
  pointer-events: none !important;
  font-family: Roboto, Arial, sans-serif;
}
.ytpp-mini-close {
  pointer-events: auto;
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(15, 15, 15, 0.92);
  color: #f1f1f1;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.ytpp-mini-close:hover {
  background: #ff0033;
  border-color: #ff0033;
  color: #ffffff;
}
`;

export class AvLabController {
  private settings: AvLabSettings;
  private started = false;
  private video: HTMLVideoElement | null = null;
  private dimTempOverride: boolean | null = null;
  private silenceTimer: number | null = null;
  private silenceStartMs: number | null = null;
  private silenceSpeeding = false;
  private savedPreSilenceRate = 1;
  private pcmBuffer: Float32Array<ArrayBuffer> | null = null;
  private miniObserver: IntersectionObserver | null = null;
  private miniDismissedForScroll = false;
  private fadeRafId: number | null = null;
  private keyListening = false;
  private visListening = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.code !== 'KeyL' && event.key.toLowerCase() !== 'l') return;
    if (isEditableEvent(event)) return;
    event.preventDefault();
    const currentlyDimmed = this.dimTempOverride ?? this.settings.cinemaDimLights;
    this.dimTempOverride = !currentlyDimmed;
    this.syncCinemaDimLights();
    showEnhancerToast(this.dimTempOverride ? 'Cinema lights dimmed' : 'Cinema lights restored', 'info');
  };

  private readonly onPlay = (): void => {
    if (this.settings.smoothAudioFade) {
      this.runVolumeFadeIn();
    }
    if (this.needsWebAudio()) {
      this.syncWebAudio();
    }
    this.syncSilenceLoop();
  };

  private readonly onPause = (): void => {
    this.cancelVolumeFade();
    this.restoreSilenceSpeed();
    this.stopSilenceLoop();
  };

  private readonly onTimeUpdate = (): void => {
    if (this.settings.audioOnlyMode) {
      this.updateAudioDeckTime();
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.stopSilenceLoop();
    } else if (this.settings.silenceSkipper) {
      this.syncSilenceLoop();
    }
  };

  constructor(initialSettings: Partial<AvLabSettings> = {}) {
    this.settings = { ...DEFAULT_AV_LAB_SETTINGS, ...initialSettings };
  }

  public start(): void {
    this.started = true;
    this.applyAll();
  }

  public updateSettings(next: Partial<AvLabSettings>): void {
    const prevDim = this.settings.cinemaDimLights;
    this.settings = { ...this.settings, ...next };
    if (this.settings.cinemaDimLights !== prevDim) {
      this.dimTempOverride = null;
    }
    if (this.started) {
      this.applyAll();
    }
  }

  public onNavigate(): void {
    if (!this.started || !hasAnyAvLabFeatureEnabled(this.settings)) return;
    this.miniDismissedForScroll = false;
    this.undockMiniPlayer();
    this.attachVideo();
    this.applyAll();
  }

  private needsWebAudio(): boolean {
    return (
      this.settings.silenceSkipper ||
      this.settings.audioEqPreset !== 'flat' ||
      this.settings.stereoBalance !== 0
    );
  }

  private applyAll(): void {
    if (!hasAnyAvLabFeatureEnabled(this.settings)) {
      this.teardownActiveEffects();
      return;
    }

    this.syncKeyAndVisibilityListeners();
    this.attachVideo();
    this.syncVideoFxStyle();
    this.syncCinemaDimLights();
    this.syncWebAudio();
    this.syncSilenceLoop();
    this.syncAudioDeck();
    this.syncScrollMiniPlayer();
  }

  private teardownActiveEffects(): void {
    this.detachKeyAndVisibilityListeners();
    this.detachVideo();
    this.removeVideoFxStyle();
    this.removeCinemaDimLights();
    this.restoreSilenceSpeed();
    this.stopSilenceLoop();
    this.resetWebAudioIfAttached();
    this.removeAudioDeck();
    this.stopScrollMiniPlayer();
    this.cancelVolumeFade();
  }

  private syncKeyAndVisibilityListeners(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (this.settings.cinemaDimLights && !this.keyListening) {
      window.addEventListener('keydown', this.onKeyDown, true);
      this.keyListening = true;
    } else if (!this.settings.cinemaDimLights && this.keyListening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.keyListening = false;
    }

    if (this.settings.silenceSkipper && !this.visListening) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      this.visListening = true;
    } else if (!this.settings.silenceSkipper && this.visListening) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visListening = false;
    }
  }

  private detachKeyAndVisibilityListeners(): void {
    if (typeof window !== 'undefined' && this.keyListening) {
      window.removeEventListener('keydown', this.onKeyDown, true);
      this.keyListening = false;
    }
    if (typeof document !== 'undefined' && this.visListening) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.visListening = false;
    }
  }

  private attachVideo(): void {
    const found = findPrimaryVideo();
    if (found === this.video) return;
    this.detachVideo();
    this.video = found;
    if (this.video) {
      this.video.addEventListener('play', this.onPlay, { passive: true });
      this.video.addEventListener('pause', this.onPause, { passive: true });
      this.video.addEventListener('timeupdate', this.onTimeUpdate, { passive: true });
    }
  }

  private detachVideo(): void {
    if (!this.video) return;
    this.video.removeEventListener('play', this.onPlay);
    this.video.removeEventListener('pause', this.onPause);
    this.video.removeEventListener('timeupdate', this.onTimeUpdate);
    this.video = null;
  }

  // ---- Features #2, #3, #4, #5, #8 (Visual CSS) ----
  private syncVideoFxStyle(): void {
    if (typeof document === 'undefined') return;
    const aspect =
      this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0
        ? this.video.videoWidth / this.video.videoHeight
        : 16 / 9;

    const transform = composeVideoTransform(this.settings, aspect);
    const filter = composeVideoFilter(this.settings);
    const rules: string[] = [];

    if (transform) {
      rules.push(`transform: ${transform} !important; transform-origin: center center !important;`);
    }
    if (filter) {
      rules.push(`filter: ${filter} !important;`);
    }
    if (this.settings.audioOnlyMode) {
      rules.push('opacity: 0 !important; visibility: hidden !important;');
    }

    if (rules.length === 0) {
      this.removeVideoFxStyle();
      return;
    }

    let style = document.getElementById(VIDEO_FX_STYLE_ID) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement('style');
      style.id = VIDEO_FX_STYLE_ID;
      (document.head ?? document.documentElement)?.appendChild(style);
    }
    style.textContent = `video.html5-main-video { ${rules.join(' ')} }`;
  }

  private removeVideoFxStyle(): void {
    if (typeof document === 'undefined') return;
    document.getElementById(VIDEO_FX_STYLE_ID)?.remove();
  }

  // ---- Feature #1: Cinema Dim Lights ----
  private syncCinemaDimLights(): void {
    if (typeof document === 'undefined') return;
    const active = this.dimTempOverride ?? this.settings.cinemaDimLights;
    if (!active) {
      this.removeCinemaDimLights();
      return;
    }

    const opacity = clamp(this.settings.cinemaDimOpacity, 40, 95) / 100;
    let backdrop = document.getElementById(DIM_BACKDROP_ID) as HTMLDivElement | null;
    if (!backdrop) {
      backdrop = createEl('div', {
        id: DIM_BACKDROP_ID,
        'data-ytpp-ui': 'true',
      });
      backdrop.style.position = 'fixed';
      backdrop.style.inset = '0';
      backdrop.style.zIndex = '2010';
      backdrop.style.cursor = 'pointer';
      backdrop.style.transition = 'opacity 180ms ease';
      backdrop.addEventListener('click', () => {
        this.dimTempOverride = false;
        this.removeCinemaDimLights();
      });
      document.body?.appendChild(backdrop);
    }
    backdrop.style.background = `rgba(0, 0, 0, ${opacity})`;

    const playerContainer =
      document.querySelector<HTMLElement>('#player-container-outer') ??
      document.getElementById('movie_player');
    if (playerContainer) {
      playerContainer.style.position = playerContainer.style.position || 'relative';
      playerContainer.style.zIndex = '2011';
    }
  }

  private removeCinemaDimLights(): void {
    if (typeof document === 'undefined') return;
    document.getElementById(DIM_BACKDROP_ID)?.remove();
    const playerContainer =
      document.querySelector<HTMLElement>('#player-container-outer') ??
      document.getElementById('movie_player');
    if (playerContainer && playerContainer.style.zIndex === '2011') {
      playerContainer.style.zIndex = '';
    }
  }

  // ---- Features #6 & #7: Web Audio EQ, Stereo Balance & Silence Skipper ----
  private ensureAudioChain(video: HTMLVideoElement): AvAudioChain | null {
    const existing = avAudioChains.get(video);
    if (existing) return existing;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(video);

      const low = ctx.createBiquadFilter();
      low.type = 'lowshelf';
      low.frequency.value = 120;

      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1200;
      mid.Q.value = 1.0;

      const high = ctx.createBiquadFilter();
      high.type = 'highshelf';
      high.frequency.value = 6500;

      const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;

      source.connect(low);
      low.connect(mid);
      mid.connect(high);
      if (panner) {
        high.connect(panner);
        panner.connect(analyser);
      } else {
        high.connect(analyser);
      }
      analyser.connect(ctx.destination);

      const chain: AvAudioChain = { ctx, source, low, mid, high, panner, analyser };
      avAudioChains.set(video, chain);
      return chain;
    } catch {
      return null;
    }
  }

  private syncWebAudio(): void {
    if (!this.video) return;
    if (!this.needsWebAudio()) {
      this.resetWebAudioIfAttached();
      return;
    }
    const chain = this.ensureAudioChain(this.video);
    if (!chain) return;

    if (chain.ctx.state === 'suspended') {
      void chain.ctx.resume().catch(() => {});
    }

    const gains = EQ_PRESET_GAINS[this.settings.audioEqPreset] ?? EQ_PRESET_GAINS.flat;
    chain.low.gain.value = gains.low;
    chain.mid.gain.value = gains.mid;
    chain.high.gain.value = gains.high;

    if (chain.panner) {
      chain.panner.pan.value = clamp(this.settings.stereoBalance, -100, 100) / 100;
    }
  }

  private resetWebAudioIfAttached(): void {
    if (!this.video) return;
    const chain = avAudioChains.get(this.video);
    if (!chain) return;
    chain.low.gain.value = 0;
    chain.mid.gain.value = 0;
    chain.high.gain.value = 0;
    if (chain.panner) chain.panner.pan.value = 0;
  }

  private syncSilenceLoop(): void {
    if (!this.settings.silenceSkipper || !this.video || this.video.paused) {
      this.restoreSilenceSpeed();
      this.stopSilenceLoop();
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      this.stopSilenceLoop();
      return;
    }
    if (this.silenceTimer !== null) return;

    this.silenceTimer = window.setInterval(() => {
      if (!this.video || this.video.paused || document.hidden) {
        this.restoreSilenceSpeed();
        this.stopSilenceLoop();
        return;
      }
      const chain = avAudioChains.get(this.video);
      if (!chain) return;

      if (!this.pcmBuffer || this.pcmBuffer.length !== chain.analyser.fftSize) {
        this.pcmBuffer = new Float32Array(new ArrayBuffer(chain.analyser.fftSize * 4));
      }
      chain.analyser.getFloatTimeDomainData(this.pcmBuffer);
      const db = computeRmsDb(this.pcmBuffer);
      const threshold = clamp(this.settings.silenceThresholdDb, -60, -15);
      const now = Date.now();

      if (db < threshold) {
        if (this.silenceStartMs === null) {
          this.silenceStartMs = now;
        } else if (!this.silenceSpeeding && now - this.silenceStartMs >= 300) {
          this.savedPreSilenceRate = this.video.playbackRate;
          this.silenceSpeeding = true;
          this.video.playbackRate = clamp(this.settings.silenceSpeed, 1.25, 4.0);
        }
      } else {
        this.silenceStartMs = null;
        this.restoreSilenceSpeed();
      }
    }, 120);
  }

  private restoreSilenceSpeed(): void {
    this.silenceStartMs = null;
    if (this.silenceSpeeding && this.video) {
      this.video.playbackRate = this.savedPreSilenceRate;
    }
    this.silenceSpeeding = false;
  }

  private stopSilenceLoop(): void {
    if (this.silenceTimer !== null) {
      window.clearInterval(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  // ---- Feature #8: Audio-Only Podcast Deck ----
  private syncAudioDeck(): void {
    if (typeof document === 'undefined') return;
    if (!this.settings.audioOnlyMode) {
      this.removeAudioDeck();
      return;
    }
    const player = document.getElementById('movie_player');
    if (!player) return;

    const { host, shadow } = createShadowOverlay(AUDIO_DECK_HOST_ID, AUDIO_DECK_CSS, player);
    host.style.pointerEvents = 'none';

    let deck = shadow.querySelector<HTMLDivElement>('.ytpp-deck');
    if (!deck) {
      deck = createEl('div', { className: 'ytpp-deck' }, [
        createEl('div', { className: 'ytpp-deck-kicker' }, [
          createEl('span', { className: 'ytpp-deck-dot', 'aria-hidden': 'true' }),
          createEl('span', { textContent: 'Audio-Only Mode' }),
        ]),
        createEl('div', { className: 'ytpp-deck-title' }),
        createEl('div', { className: 'ytpp-deck-meta' }, [
          createEl('span', { className: 'ytpp-deck-channel' }),
          createEl('span', { className: 'ytpp-deck-time' }),
        ]),
      ]);
      shadow.appendChild(deck);
    }

    const titleEl = deck.querySelector('.ytpp-deck-title');
    const chEl = deck.querySelector('.ytpp-deck-channel');
    if (titleEl) titleEl.textContent = extractCurrentVideoTitle() || 'YouTube Audio';
    if (chEl) chEl.textContent = extractCurrentChannelName() || 'Podcast Deck';
    this.updateAudioDeckTime();
  }

  private updateAudioDeckTime(): void {
    if (typeof document === 'undefined' || !this.video) return;
    const host = document.getElementById(AUDIO_DECK_HOST_ID);
    const timeEl = host?.shadowRoot?.querySelector('.ytpp-deck-time');
    if (!timeEl) return;
    const cur = formatDuration(this.video.currentTime);
    const dur = Number.isFinite(this.video.duration) ? formatDuration(this.video.duration) : '--:--';
    timeEl.textContent = `${cur} / ${dur}`;
  }

  private removeAudioDeck(): void {
    if (typeof document === 'undefined') return;
    document.getElementById(AUDIO_DECK_HOST_ID)?.remove();
  }

  // ---- Feature #9: Scroll-Docked Floating Mini-Player ----
  private syncScrollMiniPlayer(): void {
    if (typeof document === 'undefined' || typeof IntersectionObserver === 'undefined') return;
    if (!this.settings.scrollMiniPlayer) {
      this.stopScrollMiniPlayer();
      return;
    }

    const anchor =
      document.querySelector<HTMLElement>('#player-container-outer') ??
      document.querySelector<HTMLElement>('#player-container');
    if (!anchor) return;

    if (!document.getElementById(MINI_PLAYER_STYLE_ID)) {
      const style = document.createElement('style');
      style.id = MINI_PLAYER_STYLE_ID;
      style.textContent = MINI_PLAYER_CSS;
      (document.head ?? document.documentElement)?.appendChild(style);
    }

    if (this.miniObserver) return;
    this.miniObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          this.miniDismissedForScroll = false;
          this.undockMiniPlayer();
        } else if (!this.miniDismissedForScroll && this.video && !this.video.ended) {
          this.dockMiniPlayer();
        }
      },
      { threshold: 0.15 },
    );
    this.miniObserver.observe(anchor);
  }

  private dockMiniPlayer(): void {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) return;
    const player = document.getElementById('movie_player');
    if (!player) return;
    player.classList.add('ytpp-scroll-mini-docked');

    const { host, shadow } = createShadowOverlay(MINI_CLOSE_HOST_ID, MINI_CLOSE_CSS);
    host.style.pointerEvents = 'none';
    if (!shadow.querySelector('.ytpp-mini-close')) {
      const btn = createEl('button', {
        className: 'ytpp-mini-close',
        type: 'button',
        title: 'Undock mini-player',
        'aria-label': 'Undock mini-player',
        textContent: '×',
      });
      btn.addEventListener('click', () => {
        this.miniDismissedForScroll = true;
        this.undockMiniPlayer();
      });
      shadow.appendChild(btn);
    }
  }

  private undockMiniPlayer(): void {
    if (typeof document === 'undefined') return;
    document.getElementById('movie_player')?.classList.remove('ytpp-scroll-mini-docked');
    document.getElementById(MINI_CLOSE_HOST_ID)?.remove();
  }

  private stopScrollMiniPlayer(): void {
    if (this.miniObserver) {
      this.miniObserver.disconnect();
      this.miniObserver = null;
    }
    this.undockMiniPlayer();
    if (typeof document !== 'undefined') {
      document.getElementById(MINI_PLAYER_STYLE_ID)?.remove();
    }
  }

  // ---- Feature #10: Smooth Volume Fade-In ----
  private runVolumeFadeIn(): void {
    const video = this.video;
    if (!video || video.muted || video.volume <= 0.02) return;
    this.cancelVolumeFade();

    const targetVol = video.volume;
    const durationMs = 250;
    const startMs = performance.now();
    video.volume = 0;

    const step = (now: number): void => {
      if (!this.video || this.video.paused) {
        if (this.video) this.video.volume = targetVol;
        this.fadeRafId = null;
        return;
      }
      const progress = clamp((now - startMs) / durationMs, 0, 1);
      this.video.volume = roundToPrecision(targetVol * progress, 3);
      if (progress < 1) {
        this.fadeRafId = requestAnimationFrame(step);
      } else {
        this.video.volume = targetVol;
        this.fadeRafId = null;
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      this.fadeRafId = requestAnimationFrame(step);
    } else {
      video.volume = targetVol;
    }
  }

  private cancelVolumeFade(): void {
    if (this.fadeRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.fadeRafId);
      this.fadeRafId = null;
    }
  }

  public destroy(): void {
    this.started = false;
    this.dimTempOverride = null;
    this.teardownActiveEffects();
  }
}

export function createAvLabController(initialSettings?: Partial<AvLabSettings>): AvLabController {
  return new AvLabController(initialSettings);
}
