/**
 * YTPP Main Content Script (`run_at: "document_idle"`).
 *
 * Orchestrates all YTPP engines on YouTube with strict zero-footprint OFF mode
 * (when all features are OFF by default in v2.0.0, zero DOM elements, styles,
 * observers, or network requests are created), full SPA navigation support,
 * live `onSettingsChanged` hot-reloading, and clean teardown.
 */

import { createElementInjector, removeElementCss } from '@features/elements/injector';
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
import { createDefaultSettings } from '@shared/defaults';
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

/**
 * When the master extension switch (`settings.enabled`) is OFF, returns a safe
 * all-disabled projection so every controller immediately goes zero-footprint.
 */
function resolveEffectiveSettings(raw: YTPPSettings): YTPPSettings {
  if (raw.enabled) {
    return raw;
  }
  const off = createDefaultSettings();
  return {
    ...off,
    enabled: false,
    uiTheme: raw.uiTheme,
  };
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

async function initContentApp(): Promise<void> {
  if (isKillSwitched() || window.__ytppContentBootstrapped) {
    return;
  }
  window.__ytppContentBootstrapped = true;

  let rawSettings: YTPPSettings = await loadSettings();
  let settings: YTPPSettings = resolveEffectiveSettings(rawSettings);
  const inPrivateWindow = isPrivateBrowsingContext();

  const shouldPauseHistory = (s: YTPPSettings): boolean =>
    !s.enabled ||
    !s.history.enabled ||
    s.history.trackingPaused ||
    (inPrivateWindow && s.history.incognitoPause);

  // ---------------------------------------------------------------------------
  // 1. Element Controller (Injector + Visual Picker) — zero-footprint when OFF
  // ---------------------------------------------------------------------------
  const elementInjector = createElementInjector();
  if (settings.elements.enabled) {
    await elementInjector.applySettings(settings.elements, true);
  } else {
    removeElementCss();
  }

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
        const exists = rawSettings.elements.customRules.some((r) => r.id === res.data.id);
        rawSettings = {
          ...rawSettings,
          elements: {
            ...rawSettings.elements,
            enabled: true,
            customRules: exists
              ? rawSettings.elements.customRules.map((r) => (r.id === res.data.id ? res.data : r))
              : [...rawSettings.elements.customRules, res.data],
          },
        };
        settings = resolveEffectiveSettings(rawSettings);
        await elementInjector.applySettings(settings.elements, false);
      }
    },
    onUndo: async (undoneRule) => {
      const remaining = rawSettings.elements.customRules.filter(
        (r) => r.selector !== undoneRule.selector,
      );
      const res = await sendMessage({
        type: 'SETTINGS_UPDATE',
        patch: { elements: { customRules: remaining } },
      });
      if (res.ok) {
        rawSettings = res.data;
        settings = resolveEffectiveSettings(rawSettings);
        await elementInjector.applySettings(settings.elements, false);
      }
    },
  });
  if (settings.elements.enabled) {
    elementPicker.bindShortcut();
  }

  // ---------------------------------------------------------------------------
  // 2. Session History Tracker & Smart Resume Controller
  // ---------------------------------------------------------------------------
  let activeResumePrompt: ResumePromptController | null = null;
  let currentNavVideoId: string | null = null;
  let lastResumeVideoId: string | null = null;
  let lastLoadedSbVideoId: string | null = null;
  let navGeneration = 0;

  let historyTrackerStarted = false;
  const historyTracker = new WatchTimeTracker({
    enabled: settings.history.enabled,
    paused: shouldPauseHistory(settings),
    trackShorts: !settings.enhancer.redirectShortsToWatch,
    onFlush: async (payload) => {
      if (!settings.enabled || !settings.history.enabled) return;
      await sendMessage({ type: 'HISTORY_RECORD_PROGRESS', payload });
    },
  });
  if (settings.history.enabled) {
    historyTracker.start();
    historyTrackerStarted = true;
  }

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

  let feedFiltersStarted = false;
  const feedFilters = new FeedFilterController({
    settings: settings.feedFilters,
  });
  if (settings.feedFilters.enabled) {
    feedFilters.start();
    feedFiltersStarted = true;
  }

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
          rawSettings.elements.customPresets.find((p) => p.id === presetId);
        if (!preset) return;
        const res = await sendMessage({
          type: 'ELEMENTS_APPLY_PRESET',
          presetId: preset.id,
          enabledRuleIds: [...preset.enabledRuleIds],
          homeGridColumns: preset.homeGridColumns ?? null,
        });
        if (res.ok) {
          rawSettings = res.data;
          settings = resolveEffectiveSettings(rawSettings);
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
  // SPA Video Lifecycle Synchronization (Smart Resume + SponsorBlock + RYD)
  // ---------------------------------------------------------------------------
  async function syncVideoFeatures(forceReeval = false): Promise<void> {
    const url = window.location.href;
    const videoId = extractVideoId(url);
    const isShort = isShortsUrl(url);

    // Same video (e.g., yt-page-data-updated fired mid-load): refresh channel metadata
    // without incrementing navGeneration or aborting an in-flight Smart Resume fetch.
    if (!forceReeval && videoId !== null && videoId === currentNavVideoId) {
      if (settings.sponsorBlock.enabled && lastLoadedSbVideoId === videoId) {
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

    // Load Return YouTube Dislike ONLY when enabled on standard watch pages
    if (!isShort && settings.enhancer.ryd.enabled) {
      void ryd.loadVideo(videoId);
    } else {
      ryd.clear();
    }

    const shouldLoadSponsorBlock = settings.sponsorBlock.enabled;
    const shouldCheckResume = !isShort && settings.history.enabled;

    // Strict zero-footprint: if neither SponsorBlock nor History is enabled, skip waiting/IPC entirely
    if (!shouldLoadSponsorBlock && !shouldCheckResume) {
      historyTracker.setResumeHold(false);
      if (lastLoadedSbVideoId !== null) {
        sponsorBlock.destroy();
        lastLoadedSbVideoId = null;
      }
      return;
    }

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

      // Load SponsorBlock ONLY when enabled
      if (shouldLoadSponsorBlock) {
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
      } else if (lastLoadedSbVideoId !== null) {
        sponsorBlock.destroy();
        lastLoadedSbVideoId = null;
      }

      // Smart Resume Prompt (watch pages only, once per video navigation)
      if (shouldCheckResume && lastResumeVideoId !== videoId) {
        const recordRes = await sendMessage({ type: 'HISTORY_GET_VIDEO', videoId });
        if (gen !== navGeneration) {
          return;
        }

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
    void syncVideoFeatures(false);
  };

  window.addEventListener('yt-navigate-finish', handleNavigation);
  window.addEventListener('yt-page-data-updated', handleNavigation);
  window.addEventListener('popstate', handleNavigation);

  // Initial sync for current page
  void syncVideoFeatures(false);

  // ---------------------------------------------------------------------------
  // Live Settings Hot-Reloading
  // ---------------------------------------------------------------------------
  const unsubscribeSettings = onSettingsChanged((nextRaw) => {
    const prevEffective = settings;
    rawSettings = nextRaw;
    settings = resolveEffectiveSettings(nextRaw);

    // Element Controller + Picker shortcut
    if (settings.elements.enabled) {
      void elementInjector.applySettings(settings.elements, false);
      elementPicker.bindShortcut();
    } else {
      removeElementCss();
      elementPicker.unbindShortcut();
      elementPicker.stop();
    }

    // History Tracker
    historyTracker.setEnabled(settings.history.enabled);
    if (settings.history.enabled && !historyTrackerStarted) {
      historyTracker.start();
      historyTrackerStarted = true;
    }
    historyTracker.setPaused(shouldPauseHistory(settings));
    historyTracker.setTrackShorts(!settings.enhancer.redirectShortsToWatch);

    // SponsorBlock
    sponsorBlock.updateSettings(settings.sponsorBlock);
    if (!settings.sponsorBlock.enabled && lastLoadedSbVideoId !== null) {
      sponsorBlock.destroy();
      lastLoadedSbVideoId = null;
    }

    // Return YouTube Dislike
    ryd.updateSettings(settings.enhancer.ryd);

    // Feed Content Filters
    if (settings.feedFilters.enabled && !feedFiltersStarted) {
      feedFilters.updateSettings(settings.feedFilters);
      feedFilters.start();
      feedFiltersStarted = true;
    } else {
      feedFilters.updateSettings(settings.feedFilters);
    }

    // Power Enhancer Suite
    enhancer.updateFullSettings(settings);

    // Re-evaluate active watch video if SponsorBlock, RYD, or History was just switched ON
    const sbJustEnabled = !prevEffective.sponsorBlock.enabled && settings.sponsorBlock.enabled;
    const rydJustEnabled = !prevEffective.enhancer.ryd.enabled && settings.enhancer.ryd.enabled;
    const histJustEnabled = !prevEffective.history.enabled && settings.history.enabled;
    if (sbJustEnabled || rydJustEnabled || histJustEnabled) {
      void syncVideoFeatures(true);
    }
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
