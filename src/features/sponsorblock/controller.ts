import { sendMessage } from '@shared/messages';
import { SponsorBlockApiClient } from './api';
import { createDefaultSponsorBlockSettings } from './categories';
import { SponsorBlockEngine } from './engine';
import { SponsorBlockOverlay } from './overlay';
import { ProgressBarRenderer } from './progress-bar';
import { SponsorBlockSubmitUI } from './submit-ui';
import type {
  SegmentVoteType,
  SkipEventPayload,
  SponsorBlockChannelRef,
  SponsorBlockResult,
  SponsorBlockSettings,
  SponsorCategory,
  SponsorSegment,
  SponsorSegmentSubmission,
} from './types';

export interface SponsorBlockTransport {
  getSegments(
    videoId: string,
    options?: { forceRefresh?: boolean; signal?: AbortSignal },
  ): Promise<SponsorBlockResult<SponsorSegment[]>>;
  submitSegments(
    videoId: string,
    segments: SponsorSegmentSubmission[],
    videoDuration: number,
  ): Promise<SponsorBlockResult<SponsorSegment[]>>;
  voteOnSegment(uuid: string, voteType: SegmentVoteType): Promise<SponsorBlockResult<true>>;
  markSegmentViewed(uuid: string): Promise<SponsorBlockResult<boolean>>;
  recordSkip?(category: SponsorCategory, savedSec: number): Promise<void>;
}

export interface SponsorBlockControllerOptions {
  readonly transport?: SponsorBlockTransport;
  readonly settings?: SponsorBlockSettings;
  readonly doc?: Document;
  readonly onSkipRecorded?: (event: SkipEventPayload) => void;
}

/**
 * Default extension transport using background script messaging (`sendMessage`),
 * avoiding YouTube CORS/CSP friction and sharing the background LRU+TTL cache across tabs.
 */
export function createBackgroundTransport(): SponsorBlockTransport {
  return {
    async getSegments(videoId, options) {
      const res = await sendMessage({
        type: 'SB_FETCH_SEGMENTS',
        videoId,
        forceRefresh: options?.forceRefresh,
      });
      return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
    },
    async submitSegments(videoId, segments, videoDuration) {
      const res = await sendMessage({
        type: 'SB_SUBMIT_SEGMENTS',
        videoId,
        segments,
        videoDuration,
      });
      return res.ok
        ? { ok: true, data: res.data.segments ?? [] }
        : { ok: false, error: res.error };
    },
    async voteOnSegment(uuid, voteType) {
      const res = await sendMessage({
        type: 'SB_VOTE_SEGMENT',
        uuid,
        voteType,
      });
      return res.ok ? { ok: true, data: true } : { ok: false, error: res.error };
    },
    async markSegmentViewed(uuid) {
      const res = await sendMessage({
        type: 'SB_MARK_VIEWED',
        uuid,
      });
      return res.ok ? { ok: true, data: res.data.ok } : { ok: false, error: res.error };
    },
    async recordSkip(category, savedSec) {
      await sendMessage({ type: 'SB_RECORD_SKIP', category, savedSec });
    },
  };
}

/**
 * Direct API client transport (ideal for unit tests or standalone usage).
 */
export function createDirectTransport(
  api: SponsorBlockApiClient,
  getUserId: () => string,
): SponsorBlockTransport {
  return {
    getSegments: (videoId, opts) =>
      api.getSegments(videoId, { bypassCache: opts?.forceRefresh, signal: opts?.signal }),
    submitSegments: (videoId, segments, duration) =>
      api.submitSegments(videoId, segments, getUserId(), duration),
    voteOnSegment: (uuid, voteType) => api.voteOnSegment(uuid, getUserId(), voteType),
    markSegmentViewed: (uuid) => api.markSegmentViewed(uuid),
  };
}

/**
 * High-level content-script orchestrator combining SponsorBlockEngine,
 * ProgressBarRenderer, SponsorBlockOverlay, and SponsorBlockSubmitUI.
 * Maintains strict zero-footprint (0 DOM nodes, 0 styles, 0 timers, 0 API fetches) when disabled.
 */
export class SponsorBlockController {
  private readonly doc: Document;
  private readonly transport: SponsorBlockTransport;
  private readonly onSkipRecorded?: (event: SkipEventPayload) => void;

  public readonly engine: SponsorBlockEngine;
  public readonly progressBar: ProgressBarRenderer;
  public readonly overlay: SponsorBlockOverlay;
  public readonly submitUI: SponsorBlockSubmitUI;

  private settings: SponsorBlockSettings;
  private currentVideo: HTMLVideoElement | null = null;
  private videoListenersAttached = false;
  private currentVideoId = '';
  private currentPlayerRoot: HTMLElement | null = null;
  private currentTitleAnchor: HTMLElement | null = null;
  private currentChannel: SponsorBlockChannelRef | null = null;
  private activeFetchController: AbortController | null = null;
  private readonly boundOnDurationChange: () => void;

  constructor(options: SponsorBlockControllerOptions = {}) {
    this.doc = options.doc ?? document;
    this.settings = options.settings ?? createDefaultSponsorBlockSettings();
    this.onSkipRecorded = options.onSkipRecorded;
    this.transport = options.transport ?? createBackgroundTransport();

    this.progressBar = new ProgressBarRenderer({
      doc: this.doc,
    });

    this.overlay = new SponsorBlockOverlay({
      doc: this.doc,
      noticeDurationMs: this.settings.skipNoticeDurationSec * 1000,
      callbacks: {
        onUnskip: (uuid) => {
          this.engine.unskip(uuid);
        },
        onVote: async (uuid, voteType) => {
          const res = await this.transport.voteOnSegment(uuid, voteType);
          return res.ok;
        },
        onManualSkip: (uuid) => {
          this.engine.skipSegmentManually(uuid);
        },
        onJumpToHighlight: () => {
          this.engine.jumpToHighlight();
        },
      },
    });

    this.engine = new SponsorBlockEngine({
      settings: this.settings,
      callbacks: {
        onSegmentSkipped: (event) => {
          this.overlay.showSkipNotice(event.segment, event.skippedSeconds);
          this.onSkipRecorded?.(event);
          void this.transport.recordSkip?.(event.segment.category, event.skippedSeconds);
          if (this.settings.trackViewCount) {
            void this.transport.markSegmentViewed(event.segment.UUID);
          }
        },
        onManualSkipAvailable: (segment) => {
          this.overlay.setManualSkipSegment(segment);
        },
        onFullVideoLabelsChange: (labels) => {
          this.overlay.setFullVideoLabels(labels, this.currentTitleAnchor);
        },
        onHighlightChange: (highlight) => {
          this.overlay.setHighlightSegment(highlight);
        },
      },
    });

    this.submitUI = new SponsorBlockSubmitUI({
      doc: this.doc,
      getCurrentTime: () => this.currentVideo?.currentTime ?? 0,
      getVideoDuration: () => this.currentVideo?.duration ?? 0,
      seekTo: (time) => {
        if (this.currentVideo) {
          this.currentVideo.currentTime = Math.max(0, time);
        }
      },
      onSubmit: async (segment) => {
        if (!this.currentVideoId) {
          return { ok: false, error: 'No active YouTube video detected.' };
        }
        const duration = this.currentVideo?.duration ?? 0;
        const result = await this.transport.submitSegments(
          this.currentVideoId,
          [segment],
          Number.isFinite(duration) ? duration : 0,
        );
        if (result.ok) {
          void this.refreshSegments(true);
        }
        return result;
      },
    });

    this.boundOnDurationChange = () => this.renderProgressBar();
  }

  updateSettings(settings: SponsorBlockSettings): void {
    const wasEnabled = this.settings.enabled;
    this.settings = settings;
    this.engine.updateSettings(settings);
    this.overlay.updateSettings(settings);

    if (!settings.enabled) {
      this.teardownActiveRuntime();
      return;
    }

    if (!wasEnabled && this.currentVideoId && this.currentVideo && this.currentPlayerRoot) {
      this.activateRuntime();
      void this.refreshSegments(false);
      return;
    }

    this.renderProgressBar();
  }

  setChannel(channel: SponsorBlockChannelRef | null): void {
    this.currentChannel = channel;
    if (this.settings.enabled) {
      this.engine.setChannel(channel);
    }
  }

  async loadVideo(params: {
    readonly videoId: string;
    readonly video: HTMLVideoElement;
    readonly playerRoot: HTMLElement;
    readonly channel?: SponsorBlockChannelRef | null;
    readonly titleAnchor?: HTMLElement | null;
  }): Promise<void> {
    this.abortInFlightFetch();
    this.detachVideoListeners();

    this.currentVideoId = params.videoId;
    this.currentVideo = params.video;
    this.currentPlayerRoot = params.playerRoot;
    this.currentTitleAnchor = params.titleAnchor ?? null;
    this.currentChannel = params.channel ?? null;

    if (!this.settings.enabled) {
      this.teardownActiveRuntime();
      return;
    }

    this.activateRuntime();
    await this.refreshSegments(false);
  }

  async refreshSegments(forceRefresh = false): Promise<void> {
    if (!this.currentVideoId || !this.settings.enabled) return;

    this.abortInFlightFetch();
    const controller = new AbortController();
    this.activeFetchController = controller;
    const requestedVideoId = this.currentVideoId;

    const result = await this.transport.getSegments(requestedVideoId, {
      forceRefresh,
      signal: controller.signal,
    });

    if (
      controller.signal.aborted ||
      requestedVideoId !== this.currentVideoId ||
      !this.settings.enabled
    ) {
      return;
    }

    if (result.ok) {
      this.engine.setVideoSegments(requestedVideoId, result.data, this.currentChannel);
      this.renderProgressBar();
    }
  }

  toggleSubmitDrawer(): boolean {
    return this.submitUI.toggle(this.currentPlayerRoot ?? undefined);
  }

  destroy(): void {
    this.teardownActiveRuntime();
    this.currentVideo = null;
    this.currentVideoId = '';
    this.currentPlayerRoot = null;
    this.currentTitleAnchor = null;
    this.currentChannel = null;
  }

  private activateRuntime(): void {
    if (!this.currentVideo || !this.currentPlayerRoot) return;

    this.attachVideoListeners(this.currentVideo);
    this.engine.attach(this.currentVideo);
    this.engine.setVideoSegments(this.currentVideoId, [], this.currentChannel);

    this.overlay.mount(this.currentPlayerRoot);
    this.overlay.updateSettings(this.settings);
    this.progressBar.mount(this.currentPlayerRoot);
    this.progressBar.clear();
  }

  private teardownActiveRuntime(): void {
    this.abortInFlightFetch();
    this.detachVideoListeners();
    this.engine.detach();
    this.progressBar.unmount();
    this.overlay.unmount();
    this.submitUI.close();
  }

  private attachVideoListeners(video: HTMLVideoElement): void {
    if (this.videoListenersAttached && this.currentVideo === video) return;
    video.addEventListener('durationchange', this.boundOnDurationChange);
    video.addEventListener('loadedmetadata', this.boundOnDurationChange);
    this.videoListenersAttached = true;
  }

  private detachVideoListeners(): void {
    if (this.currentVideo && this.videoListenersAttached) {
      this.currentVideo.removeEventListener('durationchange', this.boundOnDurationChange);
      this.currentVideo.removeEventListener('loadedmetadata', this.boundOnDurationChange);
    }
    this.videoListenersAttached = false;
  }

  private renderProgressBar(): void {
    if (!this.currentVideo || !this.settings.enabled) return;
    const duration = this.currentVideo.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;

    const visible = this.engine.getVisibleSegments();
    this.progressBar.render(visible, duration, this.settings);
  }

  private abortInFlightFetch(): void {
    if (this.activeFetchController) {
      this.activeFetchController.abort();
      this.activeFetchController = null;
    }
  }
}
