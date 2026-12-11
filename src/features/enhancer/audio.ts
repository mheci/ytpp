/**
 * Web Audio Booster (100%–300% gain), Night-Mode Dynamics Compressor, and Mono Downmix.
 * Strictly lazy: zero AudioContext created when all effects are off!
 * Tracks connected `<video>` nodes via `WeakMap<HTMLVideoElement, AudioChain>` to prevent double-attach.
 */

import { clamp, findPrimaryVideo } from './utils';

export interface AudioEnhancerConfig {
  gainPercent: number; // 100..300 (100 = normal)
  nightMode: boolean; // DynamicsCompressorNode loud-sound normalizer
  mono: boolean; // Downmix stereo -> mono
}

export const MIN_GAIN_PERCENT = 100;
export const MAX_GAIN_PERCENT = 300;

export const NIGHT_MODE_COMPRESSOR_PARAMS = {
  threshold: -28,
  knee: 24,
  ratio: 10,
  attack: 0.003,
  release: 0.25,
} as const;

/**
 * Clamp volume boost percentage into [100, 300].
 */
export function clampGainPercent(percent: number): number {
  return Math.round(clamp(percent, MIN_GAIN_PERCENT, MAX_GAIN_PERCENT));
}

/**
 * Convert percentage (100..300) into linear GainNode multiplier (1.0..3.0).
 */
export function percentToGain(percent: number): number {
  return clampGainPercent(percent) / 100;
}

/**
 * Returns true if any non-default audio processing is enabled.
 */
export function isAudioEffectActive(config: AudioEnhancerConfig): boolean {
  return clampGainPercent(config.gainPercent) !== 100 || config.nightMode || config.mono;
}

interface AudioChain {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  compressor: DynamicsCompressorNode;
  gainNode: GainNode;
  compressorConnected: boolean;
}

/**
 * Module-level WeakMap guarantees a given `<video>` element is NEVER passed
 * to `createMediaElementSource` twice across controller reloads or re-instantiations.
 */
const attachedChains = new WeakMap<HTMLVideoElement, AudioChain>();

export class AudioEnhancerController {
  private config: AudioEnhancerConfig;
  private video: HTMLVideoElement | null = null;
  private listening = false;

  private readonly onPlay = (): void => {
    this.applyToCurrentVideo();
  };

  private readonly onNavigate = (): void => {
    this.attachVideoListener();
    this.applyToCurrentVideo();
  };

  constructor(config: AudioEnhancerConfig) {
    this.config = {
      gainPercent: clampGainPercent(config.gainPercent),
      nightMode: Boolean(config.nightMode),
      mono: Boolean(config.mono),
    };
  }

  private syncListeners(): void {
    if (typeof window === 'undefined') return;
    const needed = isAudioEffectActive(this.config);
    if (needed && !this.listening) {
      window.addEventListener('yt-navigate-finish', this.onNavigate);
      this.listening = true;
      this.attachVideoListener();
    } else if (!needed && this.listening) {
      window.removeEventListener('yt-navigate-finish', this.onNavigate);
      this.listening = false;
      if (this.video) {
        this.video.removeEventListener('play', this.onPlay);
      }
    }
  }

  public start(): void {
    if (typeof window === 'undefined') return;
    this.syncListeners();
    if (isAudioEffectActive(this.config)) {
      this.applyToCurrentVideo();
    }
  }

  public getConfig(): AudioEnhancerConfig {
    return { ...this.config };
  }

  public updateConfig(next: AudioEnhancerConfig): void {
    this.config = {
      gainPercent: clampGainPercent(next.gainPercent),
      nightMode: Boolean(next.nightMode),
      mono: Boolean(next.mono),
    };
    this.syncListeners();
    this.applyToCurrentVideo();
  }

  public applyToCurrentVideo(videoOverride?: HTMLVideoElement | null): boolean {
    const video = videoOverride ?? this.getVideo();
    if (!video) return false;

    const existing = attachedChains.get(video);

    // Strictly lazy: do NOT touch AudioContext if all effects are at defaults and no chain exists
    if (!isAudioEffectActive(this.config) && !existing) {
      return false;
    }

    const chain = existing ?? this.createChain(video);
    if (!chain) return false;

    // Handle Firefox AudioContext suspended state cleanly
    if (chain.ctx.state === 'suspended') {
      void chain.ctx.resume().catch(() => {
        // Will resume on next user gesture / play event
      });
    }

    // Rewire compressor dynamically (bypass when nightMode is off)
    if (this.config.nightMode && !chain.compressorConnected) {
      try {
        chain.source.disconnect();
        chain.compressor.disconnect();
        chain.source.connect(chain.compressor);
        chain.compressor.connect(chain.gainNode);
        chain.compressorConnected = true;
      } catch {
        // keep safe graph
      }
    } else if (!this.config.nightMode && chain.compressorConnected) {
      try {
        chain.source.disconnect();
        chain.compressor.disconnect();
        chain.source.connect(chain.gainNode);
        chain.compressorConnected = false;
      } catch {
        // keep safe graph
      }
    }

    // Smooth gain adjustment (add gentle 1.15x makeup when night mode compresses loud peaks at 100%)
    const baseGain = percentToGain(this.config.gainPercent);
    const effectiveGain = this.config.nightMode && baseGain === 1 ? 1.15 : baseGain;
    const now = chain.ctx.currentTime;
    try {
      chain.gainNode.gain.setTargetAtTime(effectiveGain, now, 0.02);
    } catch {
      chain.gainNode.gain.value = effectiveGain;
    }

    // Mono downmix via channelCountMode
    if (this.config.mono) {
      chain.gainNode.channelCount = 1;
      chain.gainNode.channelCountMode = 'explicit';
      chain.gainNode.channelInterpretation = 'speakers';
    } else {
      chain.gainNode.channelCount = 2;
      chain.gainNode.channelCountMode = 'max';
      chain.gainNode.channelInterpretation = 'speakers';
    }

    return true;
  }

  private createChain(video: HTMLVideoElement): AudioChain | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(video);
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = NIGHT_MODE_COMPRESSOR_PARAMS.threshold;
      compressor.knee.value = NIGHT_MODE_COMPRESSOR_PARAMS.knee;
      compressor.ratio.value = NIGHT_MODE_COMPRESSOR_PARAMS.ratio;
      compressor.attack.value = NIGHT_MODE_COMPRESSOR_PARAMS.attack;
      compressor.release.value = NIGHT_MODE_COMPRESSOR_PARAMS.release;

      const gainNode = ctx.createGain();
      gainNode.gain.value = 1;

      source.connect(gainNode);
      gainNode.connect(ctx.destination);

      const chain: AudioChain = {
        ctx,
        source,
        compressor,
        gainNode,
        compressorConnected: false,
      };
      attachedChains.set(video, chain);
      return chain;
    } catch {
      return null;
    }
  }

  private getVideo(): HTMLVideoElement | null {
    if (!this.video || !this.video.isConnected) {
      this.attachVideoListener();
    }
    return this.video;
  }

  private attachVideoListener(): void {
    const found = findPrimaryVideo();
    if (found === this.video) return;

    if (this.video) {
      this.video.removeEventListener('play', this.onPlay);
    }
    this.video = found;
    if (this.video) {
      this.video.addEventListener('play', this.onPlay);
    }
  }

  public destroy(): void {
    if (typeof window !== 'undefined' && this.listening) {
      window.removeEventListener('yt-navigate-finish', this.onNavigate);
      this.listening = false;
    }
    if (this.video) {
      this.video.removeEventListener('play', this.onPlay);
      // Reset to transparent passthrough if a chain was created
      const existing = attachedChains.get(this.video);
      if (existing) {
        existing.gainNode.gain.value = 1;
        existing.gainNode.channelCount = 2;
        existing.gainNode.channelCountMode = 'max';
      }
      this.video = null;
    }
  }
}
