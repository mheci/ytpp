/**
 * YTPP Main Content Script (`run_at: "document_idle"`).
 *
 * Orchestrates all 4 YTPP engines on YouTube with full SPA navigation support,
 * live settings hot-reloading, runtime message handling, and zero memory leaks.
 */

import { createElementInjector } from '@features/elements/injector';
import { ElementPicker } from '@features/elements/picker';
import { BUILT_IN_PRESETS } from '@features/elements/presets';
import { createEnhancerSuite } from '@features/enhancer/index';
import { FeedFilterController } from '@features/feed-filters/controller';
import { ResumePromptController } from '@features/history/resume-prompt';
import { WatchTimeTracker } from '@features/history/tracker';
import { RydController } from '@features/ryd/controller';
import {
  SponsorBlockController,
  type SponsorBlockTransport,
} from '@features/sponsorblock/controller';
import { getBrowser } from '@shared/browser';
import {
  errorResponse,
  isYTPPMessage,
  okResponse,
  sendMessage,
  type YTPPMessage,
} from '@shared/messages';
import { loadSettings, onSettingsChanged } from '@shared/storage';
import type { YTPPSettings } from '@shared/types';
import {
  extractVideoId,
  extractWatchMetadata,
  getPlayerElement,
  getVideoElement,
  isShortsUrl,
} from '@shared/youtube';

declare global {
  interface Window {
    __ytppContentBootstrapped?: boolean;
  }
}

function isPrivateBrowsingContext(): boolean {
  const api = getBrowser();
  return Boolean(api?.extension?.inIncognitoContext);
}

function createUnifiedSponsorBlockTransport(): SponsorBlockTransport {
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
      // Background handles SB_RECORD_SKIP and mirrors savedSec into History dailyStats atomically
      await sendMessage({ type: 'SB_RECORD_SKIP', category, savedSec });
    },
  };
}

function findTitleAnchor(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('ytd-watch-metadata h1') ??
    document.querySelector<HTMLElement>('#title h1') ??
    document.querySelector<HTMLElement>('h1.ytd-watch-metadata')
  );
}

function waitForVideoAndPlayer(
  maxWaitMs = 6000,
): Promise<{ video: HTMLVideoElement; player: HTMLElement } | null> {
  const existingVideo = getVideoElement(document);
  const existingPlayer = getPlayerElement(document);
  if (existingVideo && existingPlayer) {
    return Promise.resolve({ video: existingVideo, player: existingPlayer });
  }

  return new Promise((resolve) => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      const video = getVideoElement(document);
      const player = getPlayerElement(document);
      if (video && player) {
        window.clearInterval(timer);
        resolve({ video, player });
        return;
      }
      if (Date.now() - start >= maxWaitMs) {
        window.clearInterval(timer);
        resolve(null);
      }
    }, 150);
  });
}

function isKillSwitched(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get('ytpp');
    if (param === 'off') {
      window.sessionStorage.setItem('ytpp_disabled', '1');
      return true;
    }
    if (param === 'on') {
      window.sessionStorage.removeItem('ytpp_disabled');
      return false;
    }
    return window.sessionStorage.getItem('ytpp_disabled') === '1';
  } catch {
    return false;
  }
}

async function initContentApp(): Promise<void> {
  if (isKillSwitched() || window.__ytppContentBootstrapped) {
    return;
  }
  window.__ytppContentBootstrapped = true;

  let settings: YTPPSettings = await loadSettings();
  const inPrivateWindow = isPrivateBrowsingContext();

  const shouldPauseHistory = (s: YTPPSettings): boolean =>
    !s.history.enabled || s.history.trackingPaused || (inPrivateWindow && s.history.incognitoPause);

  // ---------------------------------------------------------------------------
  // 1. Element Controller (Injector + Visual Picker)
  // ---------------------------------------------------------------------------
  const elementInjector = createElementInjector();
  await elementInjector.applySettings(settings.elements, true);

  const elementPicker = new ElementPicker({
    onPick: async (rule) => {
      const res = await sendMessage({
        type: 'ELEMENTS_ADD_CUSTOM_RULE',
        rule: {
          label: rule.label,
          selector: rule.selector,
          enabled: rule.enabled,
          cssMode: rule.cssMode,
        },
      });
      if (res.ok) {
        const exists = settings.elements.customRules.some((r) => r.id === res.data.id);
        settings = {
          ...settings,
          elements: {
            ...settings.elements,
            customRules: exists
              ? settings.elements.customRules.map((r) => (r.id === res.data.id ? res.data : r))
              : [...settings.elements.customRules, res.data],
          },
        };
        await elementInjector.applySettings(settings.elements, false);
      }
    },
    onUndo: async (undoneRule) => {
      const remaining = settings.elements.customRules.filter(
        (r) => r.selector !== undoneRule.selector,
      );
      const res = await sendMessage({
        type: 'SETTINGS_UPDATE',
        patch: { elements: { customRules: remaining } },
      });
      if (res.ok) {
        settings = res.data;
        await elementInjector.applySettings(settings.elements, false);
      }
    },
  });
  elementPicker.bindShortcut();

  // ---------------------------------------------------------------------------
  // 2. Session History Tracker & Smart Resume Controller
  // ---------------------------------------------------------------------------
  let activeResumePrompt: ResumePromptController | null = null;
  let currentNavVideoId: string | null = null;
  let lastResumeVideoId: string | null = null;
  let lastLoadedSbVideoId: string | null = null;
  let navGeneration = 0;

  const historyTracker = new WatchTimeTracker({
    paused: shouldPauseHistory(settings),
    trackShorts: !settings.enhancer.redirectShortsToWatch,
    onFlush: async (payload) => {
      await sendMessage({ type: 'HISTORY_RECORD_PROGRESS', payload });
    },
  });
  historyTracker.start();

  // ---------------------------------------------------------------------------
  // 3. SponsorBlock, Return YouTube Dislike & Feed Content Filters
  // ---------------------------------------------------------------------------
  const sponsorBlock = new SponsorBlockController({
    settings: settings.sponsorBlock,
    transport: createUnifiedSponsorBlockTransport(),
  });

  const ryd = new RydController({
    settings: settings.enhancer.ryd,
  });

  const feedFilters = new FeedFilterController({
    settings: settings.feedFilters,
  });
  feedFilters.start();

  // ---------------------------------------------------------------------------
  // 4. Power Enhancer Suite
  // ---------------------------------------------------------------------------
  const enhancer = createEnhancerSuite(
    settings.enhancer,
    {
      onToggleElementPicker: () => {
        elementPicker.toggle();
      },
      onApplyElementPreset: async (presetId) => {
        const preset =
          BUILT_IN_PRESETS.find((p) => p.id === presetId) ??
          settings.elements.customPresets.find((p) => p.id === presetId);
        if (!preset) return;
        const res = await sendMessage({
          type: 'ELEMENTS_APPLY_PRESET',
          presetId: preset.id,
          enabledRuleIds: [...preset.enabledRuleIds],
          homeGridColumns: preset.homeGridColumns ?? null,
        });
        if (res.ok) {
          settings = res.data;
          await elementInjector.applySettings(settings.elements, false);
        }
      },
      onOpenSponsorBlockSubmit: () => {
        sponsorBlock.toggleSubmitDrawer();
      },
      onOpenDashboard: (tab) => {
        void sendMessage({ type: 'UI_OPEN_OPTIONS', tab });
      },
    },
    {
      activePresetId: settings.elements.activePresetId,
      whitelistedChannels: settings.sponsorBlock.whitelistedChannels,
      sponsorSubmitEnabled: settings.sponsorBlock.showSubmitButton,
    },
  );
  enhancer.start();

  // ---------------------------------------------------------------------------
  // SPA Video Lifecycle Synchronization (Smart Resume + SponsorBlock)
  // ---------------------------------------------------------------------------
  async function syncVideoFeatures(): Promise<void> {
    const url = window.location.href;
    const videoId = extractVideoId(url);
    const isShort = isShortsUrl(url);

    // Same video (e.g., yt-page-data-updated fired mid-load): refresh channel metadata
    // without incrementing navGeneration or aborting an in-flight Smart Resume fetch.
    if (videoId !== null && videoId === currentNavVideoId) {
      if (lastLoadedSbVideoId === videoId) {
        const meta = extractWatchMetadata(document);
        sponsorBlock.setChannel({
          channelId: meta.channelId || undefined,
          channelName: meta.channelName || undefined,
          channelHandle: meta.channelId.startsWith('@') ? meta.channelId : undefined,
        });
      }
      return;
    }

    currentNavVideoId = videoId;
    const gen = ++navGeneration;

    // Tear down any previous video's resume prompt immediately on navigation
    activeResumePrompt?.destroy();
    activeResumePrompt = null;

    if (!videoId || (isShort && settings.enhancer.redirectShortsToWatch)) {
      historyTracker.setResumeHold(false);
      lastResumeVideoId = null;
      ryd.clear();
      if (lastLoadedSbVideoId !== null) {
        sponsorBlock.destroy();
        lastLoadedSbVideoId = null;
      }
      return;
    }

    // Load Return YouTube Dislike on standard watch pages (non-blocking)
    if (!isShort) {
      void ryd.loadVideo(videoId);
    } else {
      ryd.clear();
    }

    // Hold WatchTimeTracker BEFORE any async wait/IPC so YouTube's initial 0:00
    // playback cannot overwrite saved lastPositionSec before Smart Resume runs.
    const shouldCheckResume = !isShort && settings.history.enabled;
    historyTracker.setResumeHold(shouldCheckResume);

    try {
      const media = await waitForVideoAndPlayer();
      if (gen !== navGeneration) {
        return;
      }
      if (!media) {
        historyTracker.setResumeHold(false);
        return;
      }

      const { video, player } = media;
      const meta = extractWatchMetadata(document);
      const channelRef = {
        channelId: meta.channelId || undefined,
        channelName: meta.channelName || undefined,
        channelHandle: meta.channelId.startsWith('@') ? meta.channelId : undefined,
      };

      // Load SponsorBlock for this video
      if (lastLoadedSbVideoId !== videoId) {
        lastLoadedSbVideoId = videoId;
        void sponsorBlock.loadVideo({
          videoId,
          video,
          playerRoot: player,
          channel: channelRef,
          titleAnchor: findTitleAnchor(),
        });
      } else {
        sponsorBlock.setChannel(channelRef);
      }

      // Smart Resume Prompt (watch pages only, once per video navigation)
      if (shouldCheckResume && lastResumeVideoId !== videoId) {
        const recordRes = await sendMessage({ type: 'HISTORY_GET_VIDEO', videoId });
        if (gen !== navGeneration) {
          return;
        }

        // Mark evaluated ONLY after verifying navigation generation is still current
        lastResumeVideoId = videoId;

        if (recordRes.ok && recordRes.data) {
          const prompt = new ResumePromptController({
            record: recordRes.data,
            video,
            container: player,
            config: settings.history,
            url: window.location.href,
            onAction: () => {
              if (activeResumePrompt === prompt) {
                activeResumePrompt = null;
              }
              historyTracker.setResumeHold(false);
            },
          });
          activeResumePrompt = prompt;
          const triggered = prompt.show();
          if (!triggered) {
            activeResumePrompt = null;
            historyTracker.setResumeHold(false);
          }
        } else {
          historyTracker.setResumeHold(false);
        }
      } else {
        historyTracker.setResumeHold(false);
      }
    } catch {
      if (gen === navGeneration) {
        historyTracker.setResumeHold(false);
      }
    }
  }

  const handleNavigation = (): void => {
    void syncVideoFeatures();
  };

  window.addEventListener('yt-navigate-finish', handleNavigation);
  window.addEventListener('yt-page-data-updated', handleNavigation);
  window.addEventListener('popstate', handleNavigation);

  // Initial sync for current page
  void syncVideoFeatures();

  // ---------------------------------------------------------------------------
  // Live Settings Hot-Reloading
  // ---------------------------------------------------------------------------
  const unsubscribeSettings = onSettingsChanged((next) => {
    settings = next;
    void elementInjector.applySettings(next.elements, false);
    historyTracker.setPaused(shouldPauseHistory(next));
    historyTracker.setTrackShorts(!next.enhancer.redirectShortsToWatch);
    sponsorBlock.updateSettings(next.sponsorBlock);
    ryd.updateSettings(next.enhancer.ryd);
    feedFilters.updateSettings(next.feedFilters);
    enhancer.updateFullSettings(next);
  });

  // ---------------------------------------------------------------------------
  // Runtime Message Listener (Popup & Background -> Content Script)
  // ---------------------------------------------------------------------------
  const api = getBrowser();
  const handleRuntimeMessage = (rawMsg: unknown): Promise<unknown> | undefined => {
    if (!isYTPPMessage(rawMsg)) {
      return undefined;
    }

    const msg = rawMsg as YTPPMessage;

    if (msg.type === 'ELEMENTS_START_PICKER') {
      elementPicker.toggle();
      return Promise.resolve(okResponse({ ok: true }));
    }

    if (msg.type === 'UI_OPEN_SPONSOR_SUBMIT') {
      const opened = sponsorBlock.toggleSubmitDrawer();
      return Promise.resolve(okResponse({ ok: opened }));
    }

    return (async () => {
      try {
        const handled = await enhancer.handleMessage(msg);
        if (handled.handled) {
          return okResponse(handled.data);
        }
        return undefined;
      } catch (err) {
        return errorResponse(err);
      }
    })();
  };

  api?.runtime?.onMessage?.addListener(handleRuntimeMessage);

  // Clean up on permanent page unload
  window.addEventListener(
    'pagehide',
    () => {
      window.removeEventListener('yt-navigate-finish', handleNavigation);
      window.removeEventListener('yt-page-data-updated', handleNavigation);
      window.removeEventListener('popstate', handleNavigation);
      unsubscribeSettings();
      activeResumePrompt?.destroy();
      elementPicker.destroy();
      sponsorBlock.destroy();
      ryd.destroy();
      feedFilters.destroy();
      historyTracker.destroy();
      enhancer.destroy();
    },
    { once: true },
  );
}

void initContentApp();
