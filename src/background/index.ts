/**
 * YTPP Background Script (Firefox MV3 Event Page).
 *
 * Non-persistent safe: every piece of durable state lives in `browser.storage.local`
 * or extension-origin IndexedDB (`ytpp_history_db`).
 */

import {
  handleElementsBackgroundMessage,
  isElementsBackgroundMessage,
} from '@features/elements/background-handler';
import { compileElementCss } from '@features/elements/css-engine';
import {
  handleFeedFilterBackgroundMessage,
  isFeedFilterBackgroundMessage,
} from '@features/feed-filters/background-handler';
import { getHistoryDb, type HistoryDatabase } from '@features/history/db';
import { handleHistoryMessage, isHistoryMessage } from '@features/history/background-handler';
import { RydBackgroundHandler } from '@features/ryd/background-handler';
import { generateAnonymousUserId, isValidUserId } from '@features/sponsorblock/api';
import { SponsorBlockBackgroundHandler } from '@features/sponsorblock/background-handler';
import { getActiveYouTubeTab, getBrowser, openExtensionOptions } from '@shared/browser';
import {
  errorResponse,
  isYTPPMessage,
  okResponse,
  sendTabMessage,
  type YTPPMessage,
  type YTPPResponse,
} from '@shared/messages';
import {
  loadCompiledCss,
  loadSettings,
  onSettingsChanged,
  resetSettings,
  saveCompiledCss,
  saveSettings,
  updateSettings,
} from '@shared/storage';
import type { YTPPSettings } from '@shared/types';

export const RETENTION_ALARM_NAME = 'ytpp-history-retention';

const CONTENT_FORWARDED_ACTIONS = new Set<YTPPMessage['type']>([
  'ELEMENTS_START_PICKER',
  'UI_OPEN_COMMAND_PALETTE',
  'UI_CAPTURE_SCREENSHOT',
  'UI_OPEN_SPONSOR_SUBMIT',
  'UI_SET_SPEED',
  'UI_SET_QUALITY',
  'UI_SET_CODEC',
  'UI_SET_PLAYBACK_GUARDS',
  'UI_GET_MEDIA_INFO',
  'UI_TOGGLE_PIP',
  'UI_GET_ACTIVE_VIDEO_STATE',
]);

export interface BackgroundRouterDeps {
  historyDb?: HistoryDatabase;
  sponsorBlock?: SponsorBlockBackgroundHandler;
  ryd?: RydBackgroundHandler;
  openOptions?: (hash?: string) => Promise<void>;
  pauseOtherTabs?: (activeTabId?: number) => Promise<void>;
  forwardToActiveTab?: (msg: YTPPMessage) => Promise<YTPPResponse<unknown>>;
  broadcastToYouTubeTabs?: (msg: YTPPMessage) => Promise<void>;
}

export interface BackgroundRouter {
  ensureBootstrap: () => Promise<YTPPSettings>;
  syncCompiledCss: (settings: YTPPSettings) => Promise<string>;
  handleMessage: (
    rawMsg: unknown,
    sender?: { tab?: { id?: number } },
  ) => Promise<YTPPResponse<unknown>>;
  runRetentionCleanup: () => Promise<void>;
}

async function defaultPauseOtherYouTubeTabs(activeTabId?: number): Promise<void> {
  const api = getBrowser();
  if (!api?.tabs?.query) return;
  try {
    const tabs = await api.tabs.query({ url: 'https://*.youtube.com/*' });
    await Promise.allSettled(
      tabs
        .filter((tab) => typeof tab.id === 'number' && tab.id !== activeTabId)
        .map((tab) => sendTabMessage(tab.id as number, { type: 'TAB_PAUSE_VIDEO' })),
    );
  } catch {
    // Ignore tab query errors when tabs are closing
  }
}

async function defaultForwardToActiveTab(msg: YTPPMessage): Promise<YTPPResponse<unknown>> {
  const tab = await getActiveYouTubeTab();
  if (!tab || typeof tab.id !== 'number') {
    return errorResponse('No active YouTube tab found.');
  }
  return sendTabMessage(tab.id, msg);
}

async function defaultBroadcastToYouTubeTabs(msg: YTPPMessage): Promise<void> {
  const api = getBrowser();
  if (!api?.tabs?.query) return;
  try {
    const tabs = await api.tabs.query({ url: 'https://*.youtube.com/*' });
    await Promise.allSettled(
      tabs
        .filter((tab) => typeof tab.id === 'number')
        .map((tab) => sendTabMessage(tab.id as number, msg)),
    );
  } catch {
    // Ignore tab query errors when tabs are closing
  }
}

export function createBackgroundRouter(deps: BackgroundRouterDeps = {}): BackgroundRouter {
  const historyDb = deps.historyDb ?? getHistoryDb();
  const sponsorBlock = deps.sponsorBlock ?? new SponsorBlockBackgroundHandler();
  const ryd = deps.ryd ?? new RydBackgroundHandler();
  const openOptions = deps.openOptions ?? openExtensionOptions;
  const pauseOtherTabs = deps.pauseOtherTabs ?? defaultPauseOtherYouTubeTabs;
  const forwardToActiveTab = deps.forwardToActiveTab ?? defaultForwardToActiveTab;
  const broadcastToYouTubeTabs = deps.broadcastToYouTubeTabs ?? defaultBroadcastToYouTubeTabs;
  let audioUpdateChain: Promise<void> = Promise.resolve();

  async function syncCompiledCss(settings: YTPPSettings): Promise<string> {
    const css =
      settings.enabled && settings.elements.enabled
        ? compileElementCss(settings.elements)
        : '';
    const existing = await loadCompiledCss();
    if (existing !== css) {
      await saveCompiledCss(css);
    }
    return css;
  }

  async function ensureSponsorBlockUserId(settings: YTPPSettings): Promise<YTPPSettings> {
    if (settings.sponsorBlock.userId && isValidUserId(settings.sponsorBlock.userId)) {
      return settings;
    }
    const generated = generateAnonymousUserId();
    const updated: YTPPSettings = {
      ...settings,
      sponsorBlock: {
        ...settings.sponsorBlock,
        userId: generated,
      },
    };
    await saveSettings(updated);
    return updated;
  }

  async function ensureBootstrap(): Promise<YTPPSettings> {
    const loaded = await loadSettings();
    const withUserId = await ensureSponsorBlockUserId(loaded);
    await syncCompiledCss(withUserId);
    return withUserId;
  }

  async function runRetentionCleanup(): Promise<void> {
    const settings = await loadSettings();
    if (settings.history.retentionDays > 0) {
      const olderThanMs = settings.history.retentionDays * 24 * 60 * 60 * 1000;
      await historyDb.clearHistory(olderThanMs);
    }
  }

  async function handleMessage(
    rawMsg: unknown,
    sender?: { tab?: { id?: number } },
  ): Promise<YTPPResponse<unknown>> {
    if (!isYTPPMessage(rawMsg)) {
      return errorResponse('Invalid YTPP message payload.');
    }

    const msg = rawMsg;

    try {
      // 1. Settings management
      if (msg.type === 'SETTINGS_GET') {
        const settings = await ensureBootstrap();
        return okResponse(settings);
      }

      if (msg.type === 'SETTINGS_UPDATE') {
        const next = await updateSettings(msg.patch);
        const withId = await ensureSponsorBlockUserId(next);
        await syncCompiledCss(withId);
        if (msg.patch.enhancer?.audio !== undefined) {
          await broadcastToYouTubeTabs({
            type: 'UI_SET_AUDIO',
            boostPercent: withId.enhancer.audio.boostPercent,
            nightMode: withId.enhancer.audio.nightMode,
            monoDownmix: withId.enhancer.audio.monoDownmix,
            fromBroadcast: true,
          });
        }
        return okResponse(withId);
      }

      if (msg.type === 'SETTINGS_RESET') {
        const fresh = await resetSettings();
        const withId = await ensureSponsorBlockUserId(fresh);
        await syncCompiledCss(withId);
        await broadcastToYouTubeTabs({
          type: 'UI_SET_AUDIO',
          boostPercent: withId.enhancer.audio.boostPercent,
          nightMode: withId.enhancer.audio.nightMode,
          monoDownmix: withId.enhancer.audio.monoDownmix,
          fromBroadcast: true,
        });
        return okResponse(withId);
      }

      // 2. History & Bookmarks
      if (isHistoryMessage(msg)) {
        const settings = await loadSettings();
        const response = await handleHistoryMessage(msg, {
          db: historyDb,
          completionThreshold: settings.history.completionThreshold,
        });
        if (response) return response;
      }

      // 3. SponsorBlock
      if (sponsorBlock.isSponsorBlockMessage(msg)) {
        const response = await sponsorBlock.handleMessage(msg);
        if (msg.type === 'SB_RECORD_SKIP' && response.ok) {
          // Keep History dailyStats unified with SponsorBlock skip telemetry
          await historyDb.recordSponsorSkipStat(msg.savedSec).catch(() => undefined);
        }
        return response;
      }

      // 3b. Return YouTube Dislike (RYD)
      if (ryd.isRydMessage(msg)) {
        return ryd.handleMessage(msg);
      }

      // 4. Element Controller mutations
      if (isElementsBackgroundMessage(msg)) {
        return handleElementsBackgroundMessage(msg, { syncCompiledCss });
      }

      // 4b. Feed Content Filters - Block Channel
      if (isFeedFilterBackgroundMessage(msg)) {
        return handleFeedFilterBackgroundMessage(msg);
      }

      // 5. Cross-tab & UI coordination
      if (msg.type === 'TAB_VIDEO_PLAYING') {
        const settings = await loadSettings();
        if (settings.enhancer.singleActiveVideoTab) {
          await pauseOtherTabs(sender?.tab?.id);
        }
        return okResponse({ ok: true as const });
      }

      if (msg.type === 'UI_SET_AUDIO') {
        const audioPatch: Partial<YTPPSettings['enhancer']['audio']> = {};
        if (msg.boostPercent !== undefined) audioPatch.boostPercent = msg.boostPercent;
        if (msg.nightMode !== undefined) audioPatch.nightMode = msg.nightMode;
        if (msg.monoDownmix !== undefined) audioPatch.monoDownmix = msg.monoDownmix;

        // Serialize audio persistence so rapid slider drags never race or overwrite newer values
        let persistedAudio: YTPPSettings['enhancer']['audio'] | null = null;
        audioUpdateChain = audioUpdateChain
          .catch(() => undefined)
          .then(async () => {
            const next = await updateSettings({ enhancer: { audio: audioPatch } });
            persistedAudio = next.enhancer.audio;
          });
        await audioUpdateChain;

        const effectiveAudio = persistedAudio ?? (await loadSettings()).enhancer.audio;
        await broadcastToYouTubeTabs({
          type: 'UI_SET_AUDIO',
          boostPercent: effectiveAudio.boostPercent,
          nightMode: effectiveAudio.nightMode,
          monoDownmix: effectiveAudio.monoDownmix,
          fromBroadcast: true,
        });
        return okResponse({ ok: true as const });
      }

      if (msg.type === 'UI_OPEN_OPTIONS') {
        await openOptions(msg.tab);
        return okResponse({ ok: true as const });
      }

      if (CONTENT_FORWARDED_ACTIONS.has(msg.type)) {
        return forwardToActiveTab(msg);
      }

      return errorResponse(`Unhandled message type: ${msg.type}`);
    } catch (err) {
      return errorResponse(err);
    }
  }

  return {
    ensureBootstrap,
    syncCompiledCss,
    handleMessage,
    runRetentionCleanup,
  };
}

function registerBackgroundRuntime(): void {
  const api = getBrowser();
  if (!api?.runtime?.id || !api.runtime.onMessage) {
    return;
  }

  const router = createBackgroundRouter();

  // Bootstrap settings, anonymous SponsorBlock userID, compiled CSS, and daily retention alarm
  const scheduleRetentionAlarm = (): void => {
    if (!api.alarms?.create) return;
    try {
      api.alarms.create(RETENTION_ALARM_NAME, { periodInMinutes: 60 * 24 });
    } catch {
      // Ignore if alarms API is unavailable in restricted contexts
    }
  };

  api.runtime.onInstalled?.addListener(() => {
    void router.ensureBootstrap();
    scheduleRetentionAlarm();
  });

  api.runtime.onStartup?.addListener(() => {
    void router.ensureBootstrap();
    scheduleRetentionAlarm();
  });

  api.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name === RETENTION_ALARM_NAME) {
      void router.runRetentionCleanup();
    }
  });

  // Keep zero-FOUC compiled CSS synced even when UI writes directly to browser.storage.local
  onSettingsChanged((next) => {
    void router.syncCompiledCss(next);
  });

  // Firefox MV3 Promise-returning runtime message listener
  api.runtime.onMessage.addListener((message: unknown, sender: browser.runtime.MessageSender) => {
    if (!isYTPPMessage(message)) {
      return undefined;
    }
    return router.handleMessage(message, sender);
  });

  void router.ensureBootstrap();
  scheduleRetentionAlarm();
}

registerBackgroundRuntime();
