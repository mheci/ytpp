/**
 * YTPP Background Script (Firefox MV3 Event Page).
 *
 * Non-persistent safe: every piece of durable state lives in `browser.storage.local`
 * or extension-origin IndexedDB (`ytpp_history_db`).
 */

import { compileElementCss, createCustomElementRule } from '@features/elements/css-engine';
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
  'UI_SET_AUDIO',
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

export function createBackgroundRouter(deps: BackgroundRouterDeps = {}): BackgroundRouter {
  const historyDb = deps.historyDb ?? getHistoryDb();
  const sponsorBlock = deps.sponsorBlock ?? new SponsorBlockBackgroundHandler();
  const ryd = deps.ryd ?? new RydBackgroundHandler();
  const openOptions = deps.openOptions ?? openExtensionOptions;
  const pauseOtherTabs = deps.pauseOtherTabs ?? defaultPauseOtherYouTubeTabs;
  const forwardToActiveTab = deps.forwardToActiveTab ?? defaultForwardToActiveTab;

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
        return okResponse(withId);
      }

      if (msg.type === 'SETTINGS_RESET') {
        const fresh = await resetSettings();
        const withId = await ensureSponsorBlockUserId(fresh);
        await syncCompiledCss(withId);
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
      if (msg.type === 'ELEMENTS_ADD_CUSTOM_RULE') {
        const created = createCustomElementRule(msg.rule.selector, msg.rule.label, {
          cssMode: msg.rule.cssMode,
        });
        if (!created.ok) {
          return errorResponse(created.reason);
        }
        const newRule = { ...created.rule, enabled: msg.rule.enabled };

        const current = await loadSettings();
        const alreadyExists = current.elements.customRules.find(
          (r) => r.selector === newRule.selector && r.cssMode === newRule.cssMode,
        );
        if (alreadyExists) {
          const updatedRules = current.elements.customRules.map((r) =>
            r.id === alreadyExists.id
              ? { ...r, enabled: newRule.enabled, label: newRule.label }
              : r,
          );
          const next = await updateSettings({
            elements: { enabled: true, customRules: updatedRules },
          });
          await syncCompiledCss(next);
          const returnedRule =
            updatedRules.find((r) => r.id === alreadyExists.id) ?? alreadyExists;
          return okResponse(returnedRule);
        }

        const next = await updateSettings({
          elements: {
            enabled: true,
            customRules: [...current.elements.customRules, newRule],
          },
        });
        await syncCompiledCss(next);
        return okResponse(newRule);
      }

      if (msg.type === 'ELEMENTS_APPLY_PRESET') {
        const current = await loadSettings();
        const hasRules =
          msg.enabledRuleIds.length > 0 ||
          (msg.homeGridColumns !== undefined && msg.homeGridColumns !== null);
        const next = await updateSettings({
          elements: {
            enabled: hasRules ? true : current.elements.enabled,
            activePresetId: msg.presetId,
            enabledRuleIds: [...msg.enabledRuleIds],
            homeGridColumns:
              msg.homeGridColumns !== undefined
                ? msg.homeGridColumns
                : current.elements.homeGridColumns,
          },
        });
        await syncCompiledCss(next);
        return okResponse(next);
      }

      // 4b. Feed Content Filters — Block Channel
      if (msg.type === 'FEED_BLOCK_CHANNEL') {
        const identifier = msg.channel.identifier.trim();
        if (!identifier) {
          return errorResponse('Channel identifier cannot be empty.');
        }
        const current = await loadSettings();
        const norm = identifier.toLowerCase();
        const existingIdx = current.feedFilters.blockedChannels.findIndex(
          (entry) => entry.identifier.toLowerCase() === norm,
        );
        const entry = {
          identifier,
          ...(msg.channel.label?.trim() ? { label: msg.channel.label.trim() } : {}),
          addedAt:
            typeof msg.channel.addedAt === 'number' && Number.isFinite(msg.channel.addedAt)
              ? msg.channel.addedAt
              : Date.now(),
          snoozeUntil: msg.channel.snoozeUntil ?? null,
        };
        const nextList =
          existingIdx >= 0
            ? current.feedFilters.blockedChannels.map((c, idx) => (idx === existingIdx ? entry : c))
            : [...current.feedFilters.blockedChannels, entry];
        const next = await updateSettings({
          feedFilters: {
            enabled: true,
            blockedChannels: nextList,
          },
        });
        return okResponse(next);
      }

      // 5. Cross-tab & UI coordination
      if (msg.type === 'TAB_VIDEO_PLAYING') {
        const settings = await loadSettings();
        if (settings.enhancer.singleActiveVideoTab) {
          await pauseOtherTabs(sender?.tab?.id);
        }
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
