import { getActiveYouTubeTab, getBrowser, openExtensionOptions } from '@shared/browser';
import { createDefaultSettings, DEFAULT_SPONSORBLOCK_STATS } from '@shared/defaults';
import {
  sendMessage,
  sendTabMessage,
  type YTPPMessage,
  type YTPPMessageResponseMap,
  type YTPPResponse,
} from '@shared/messages';
import {
  areAllFeaturesOff,
  loadSettings,
  loadSponsorBlockStats,
  onSettingsChanged,
  resetSettings,
  updateSettings,
} from '@shared/storage';
import type {
  ActiveMediaStreamInfo,
  ActiveVideoState,
  CodecPreset,
  DeepPartial,
  HistoryAnalytics,
  PageType,
  PlaybackGuardsSettings,
  SponsorBlockStats,
  UITheme,
  VideoHistoryRecord,
  VideoQualityLevel,
  YTPPSettings,
} from '@shared/types';
import { detectPageType } from '@shared/youtube';

export type SettingsPatch<T = YTPPSettings> = {
  [K in keyof T]?: T[K] extends Array<infer U>
    ? Array<U>
    : T[K] extends object
      ? SettingsPatch<T[K]>
      : T[K];
};

export interface ActiveTabContext {
  tabId: number | null;
  url: string;
  isYouTube: boolean;
  pageType: PageType | 'not_youtube';
  videoState: ActiveVideoState | null;
}

export function getIconUrl(size: 16 | 32 | 48 | 96 | 128 = 32): string {
  const api = getBrowser();
  if (api?.runtime?.getURL) {
    try {
      return api.runtime.getURL(`icons/icon-${size}.png`);
    } catch {
      // Fall back to relative path
    }
  }
  return `./icons/icon-${size}.png`;
}

export function getExtensionVersion(): string {
  const api = getBrowser();
  try {
    const manifest = api?.runtime?.getManifest?.();
    if (manifest && typeof manifest.version === 'string') {
      return manifest.version;
    }
  } catch {
    // Ignore
  }
  return '2.2.0';
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, timeoutMs);

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export async function fetchSettings(): Promise<YTPPSettings> {
  const res = await sendMessage({ type: 'SETTINGS_GET' });
  if (res.ok) return res.data;
  try {
    return await loadSettings();
  } catch {
    return createDefaultSettings();
  }
}

export async function patchSettings(patch: SettingsPatch): Promise<YTPPSettings> {
  const typedPatch = patch as unknown as DeepPartial<YTPPSettings>;
  const res = await sendMessage({ type: 'SETTINGS_UPDATE', patch: typedPatch });
  if (res.ok) return res.data;
  return updateSettings(typedPatch);
}

export async function resetAllSettings(): Promise<YTPPSettings> {
  const res = await sendMessage({ type: 'SETTINGS_RESET' });
  if (res.ok) return res.data;
  return resetSettings();
}

export function subscribeSettings(listener: (next: YTPPSettings) => void): () => void {
  return onSettingsChanged((next) => listener(next));
}

export async function fetchSponsorBlockStats(): Promise<SponsorBlockStats> {
  const res = await sendMessage({ type: 'SB_GET_STATS' });
  if (res.ok) return res.data;
  try {
    return await loadSponsorBlockStats();
  } catch {
    return { ...DEFAULT_SPONSORBLOCK_STATS, byCategory: {} };
  }
}

export async function fetchHistoryAnalytics(days = 14): Promise<HistoryAnalytics | null> {
  const res = await sendMessage({ type: 'HISTORY_GET_ANALYTICS', days });
  return res.ok ? res.data : null;
}

export async function fetchUnfinishedVideos(limit = 12): Promise<VideoHistoryRecord[]> {
  const res = await sendMessage({ type: 'HISTORY_GET_UNFINISHED', limit });
  return res.ok ? res.data : [];
}

export async function fetchActiveTabContext(): Promise<ActiveTabContext> {
  const TAB_IPC_TIMEOUT_MS = 1200;
  const tab = await withTimeout(getActiveYouTubeTab(), TAB_IPC_TIMEOUT_MS, null);
  if (!tab || typeof tab.id !== 'number') {
    return {
      tabId: null,
      url: '',
      isYouTube: false,
      pageType: 'not_youtube',
      videoState: null,
    };
  }

  const url = typeof tab.url === 'string' ? tab.url : '';
  const isYouTube = /^https:\/\/([^/]*\.)?youtube\.com\//i.test(url);
  if (!isYouTube) {
    return {
      tabId: tab.id,
      url,
      isYouTube: false,
      pageType: 'not_youtube',
      videoState: null,
    };
  }

  const pageType = detectPageType(url);
  let videoState: ActiveVideoState | null = null;
  if (pageType === 'watch' || pageType === 'shorts') {
    const stateRes = await sendTabMessage(
      tab.id,
      { type: 'UI_GET_ACTIVE_VIDEO_STATE' },
      { timeoutMs: TAB_IPC_TIMEOUT_MS },
    );
    if (stateRes.ok) {
      videoState = stateRes.data;
      if (videoState && videoState.mediaInfo === undefined) {
        const mediaRes = await sendTabMessage(
          tab.id,
          { type: 'UI_GET_MEDIA_INFO' },
          { timeoutMs: TAB_IPC_TIMEOUT_MS },
        );
        if (mediaRes.ok && mediaRes.data) {
          videoState = { ...videoState, mediaInfo: mediaRes.data };
        }
      }
    }
  }

  return {
    tabId: tab.id,
    url,
    isYouTube: true,
    pageType,
    videoState,
  };
}

export async function dispatchTabAction<M extends YTPPMessage>(
  tabId: number | null,
  msg: M,
  timeoutMs?: number,
): Promise<YTPPResponse<YTPPMessageResponseMap[M['type']]>> {
  if (tabId === null) {
    return { ok: false, error: 'No active YouTube tab detected.' };
  }
  return sendTabMessage(tabId, msg, timeoutMs ? { timeoutMs } : undefined);
}

export function setTabQuality(
  tabId: number | null,
  params: {
    targetQuality: VideoQualityLevel;
    enabled?: boolean;
    channelId?: string | null;
  },
): Promise<YTPPResponse<{ ok: boolean; targetQuality: VideoQualityLevel }>> {
  return dispatchTabAction(tabId, {
    type: 'UI_SET_QUALITY',
    targetQuality: params.targetQuality,
    enabled: params.enabled,
    channelId: params.channelId,
  });
}

export function setTabCodec(
  tabId: number | null,
  params: {
    preset?: CodecPreset;
    enabled?: boolean;
    blockAv1?: boolean;
    blockVp9?: boolean;
    blockH264?: boolean;
    block60fps?: boolean;
    blockHdr?: boolean;
  },
): Promise<YTPPResponse<{ ok: boolean; preset: CodecPreset; reloadRecommended: boolean }>> {
  return dispatchTabAction(tabId, {
    type: 'UI_SET_CODEC',
    ...params,
  });
}

export function setTabPlaybackGuards(
  tabId: number | null,
  guards: Partial<PlaybackGuardsSettings>,
): Promise<YTPPResponse<{ ok: boolean; guards: PlaybackGuardsSettings }>> {
  return dispatchTabAction(tabId, {
    type: 'UI_SET_PLAYBACK_GUARDS',
    guards,
  });
}

export function fetchTabMediaInfo(
  tabId: number | null,
): Promise<YTPPResponse<ActiveMediaStreamInfo | null>> {
  return dispatchTabAction(tabId, { type: 'UI_GET_MEDIA_INFO' });
}

export function buildWatchUrl(videoId: string, timestampSec?: number): string {
  const cleanId = encodeURIComponent(videoId);
  if (typeof timestampSec === 'number' && Number.isFinite(timestampSec) && timestampSec >= 1) {
    return `https://www.youtube.com/watch?v=${cleanId}&t=${Math.floor(timestampSec)}s`;
  }
  return `https://www.youtube.com/watch?v=${cleanId}`;
}

export async function openWatchAt(videoId: string, timestampSec?: number): Promise<void> {
  const url = buildWatchUrl(videoId, timestampSec);
  const api = getBrowser();
  if (api?.tabs?.create) {
    await api.tabs.create({ url });
    return;
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function openDashboard(tab?: string): Promise<void> {
  const res = await sendMessage({ type: 'UI_OPEN_OPTIONS', tab });
  if (res.ok) return;
  await openExtensionOptions(tab);
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatPageTypeLabel(pageType: PageType | 'not_youtube'): string {
  switch (pageType) {
    case 'watch':
      return 'Watch';
    case 'home':
      return 'Home';
    case 'shorts':
      return 'Shorts';
    case 'search':
      return 'Search';
    case 'channel':
      return 'Channel';
    case 'subscriptions':
      return 'Subscriptions';
    case 'playlist':
      return 'Playlist';
    case 'other':
      return 'YouTube';
    case 'not_youtube':
      return 'Idle';
  }
}

export { areAllFeaturesOff };

export function cycleTheme(current: UITheme): UITheme {
  if (current === 'system') return 'dark';
  if (current === 'dark') return 'light';
  return 'system';
}
