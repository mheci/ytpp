import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { deepMergeSettings } from '@shared/storage';
import type { YTPPMessage } from '@shared/messages';
import type {
  ActiveVideoState,
  HistoryAnalytics,
  SponsorBlockStats,
  VideoHistoryRecord,
  YTPPSettings,
} from '@shared/types';
import { PopupApp } from '@ui/popup/App';

async function flushUi(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('PopupApp UI (v2.1.0 Nothing YT)', () => {
  let container: HTMLDivElement;
  let currentSettings: YTPPSettings;
  let tabMessages: YTPPMessage[];
  let runtimeMessages: YTPPMessage[];
  let createdTabs: Array<{ url: string }>;

  const mockVideoState: ActiveVideoState = {
    videoId: 'dQw4w9WgXcQ',
    title: 'Precision Firefox WebExtension Engineering',
    channelName: 'Studio Dev',
    channelId: 'UCstudio123',
    currentTimeSec: 325,
    durationSec: 1200,
    paused: false,
    playbackRate: 1.25,
    muted: false,
    abLoop: { a: null, b: null, active: false },
    audio: { boostPercent: 120, nightMode: false, monoDownmix: false },
    isChannelWhitelisted: false,
    mediaInfo: {
      qualityLabel: '2160p60 HDR',
      qualityLevel: 'hd2160',
      availableQualities: ['hd2160', 'hd1440', 'hd1080', 'hd720'],
      videoCodec: 'VP9',
      audioCodec: 'Opus',
      fps: 60,
      isHdr: true,
      resolution: '3840x2160',
      audioTrackName: 'English (original)',
      audioTrackOriginalForced: true,
    },
  };

  const mockUnfinished: VideoHistoryRecord[] = [
    {
      videoId: 'abc12345678',
      title: 'Deep Dive into IndexedDB Internals',
      channelName: 'Systems Lab',
      channelId: 'UCsyslab',
      channelUrl: 'https://www.youtube.com/@syslab',
      thumbnailUrl: 'https://i.ytimg.com/vi/abc12345678/mqdefault.jpg',
      durationSec: 2530,
      lastPositionSec: 872,
      maxPositionSec: 900,
      activeWatchTimeSec: 840,
      contentWatchedSec: 872,
      watchedRanges: [[0, 872]],
      completionRatio: 0.34,
      completed: false,
      watchCount: 1,
      firstWatchedAt: Date.now() - 86400_000,
      lastWatchedAt: Date.now() - 3600_000,
      bookmarked: false,
      notesCount: 0,
    },
  ];

  const mockAnalytics: HistoryAnalytics = {
    totalActiveWatchTimeSec: 5400,
    totalVideosWatched: 8,
    completedVideosCount: 5,
    unfinishedVideosCount: 3,
    totalBookmarks: 2,
    totalSegmentsSkipped: 14,
    totalTimeSavedSec: 420,
    daily: [],
    topChannels: [],
  };

  const mockSbStats: SponsorBlockStats = {
    segmentsSkipped: 14,
    timeSavedSec: 420,
    segmentsSubmitted: 1,
    votesCast: 3,
    byCategory: { sponsor: 10, intro: 4 },
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    currentSettings = createDefaultSettings();
    tabMessages = [];
    runtimeMessages = [];
    createdTabs = [];

    const mockBrowser = {
      runtime: {
        id: 'ytpp@ytpp.dev',
        getURL: (p: string) => `moz-extension://test/${p}`,
        getManifest: () => ({ version: '2.1.0' }),
        sendMessage: vi.fn(async (msg: YTPPMessage) => {
          runtimeMessages.push(msg);
          switch (msg.type) {
            case 'SETTINGS_GET':
              return { ok: true, data: currentSettings };
            case 'SETTINGS_UPDATE':
              currentSettings = deepMergeSettings(msg.patch, currentSettings);
              return { ok: true, data: currentSettings };
            case 'SB_GET_STATS':
              return { ok: true, data: mockSbStats };
            case 'HISTORY_GET_ANALYTICS':
              return { ok: true, data: mockAnalytics };
            case 'HISTORY_GET_UNFINISHED':
              return { ok: true, data: mockUnfinished };
            case 'HISTORY_ADD_BOOKMARK':
              return {
                ok: true,
                data: {
                  id: 1,
                  videoId: msg.videoId,
                  videoTitle: msg.videoTitle,
                  timestampSec: msg.timestampSec,
                  note: msg.note,
                  createdAt: Date.now(),
                },
              };
            case 'ELEMENTS_APPLY_PRESET':
              currentSettings = deepMergeSettings(
                {
                  elements: {
                    enabled: msg.enabledRuleIds.length > 0,
                    activePresetId: msg.presetId,
                    enabledRuleIds: msg.enabledRuleIds,
                  },
                },
                currentSettings,
              );
              return { ok: true, data: currentSettings };
            case 'FEED_BLOCK_CHANNEL':
              currentSettings = deepMergeSettings(
                {
                  feedFilters: {
                    enabled: true,
                    blockedChannels: [...currentSettings.feedFilters.blockedChannels, msg.channel],
                  },
                },
                currentSettings,
              );
              return { ok: true, data: currentSettings };
            default:
              return { ok: true, data: { ok: true } };
          }
        }),
      },
      tabs: {
        query: vi.fn(async () => [
          { id: 42, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        ]),
        sendMessage: vi.fn(async (_tabId: number, msg: YTPPMessage) => {
          tabMessages.push(msg);
          if (msg.type === 'UI_GET_ACTIVE_VIDEO_STATE') {
            return { ok: true, data: mockVideoState };
          }
          if (msg.type === 'UI_SET_SPEED') {
            return { ok: true, data: { ok: true, speed: msg.speed } };
          }
          if (msg.type === 'UI_SET_QUALITY') {
            return { ok: true, data: { ok: true, targetQuality: msg.targetQuality } };
          }
          if (msg.type === 'UI_SET_CODEC') {
            return {
              ok: true,
              data: { ok: true, preset: msg.preset ?? 'auto', reloadRecommended: true },
            };
          }
          if (msg.type === 'UI_SET_PLAYBACK_GUARDS') {
            currentSettings = deepMergeSettings(
              { enhancer: { playbackGuards: msg.guards } },
              currentSettings,
            );
            return { ok: true, data: { ok: true, guards: currentSettings.enhancer.playbackGuards } };
          }
          return { ok: true, data: { ok: true } };
        }),
        create: vi.fn(async (opts: { url: string }) => {
          createdTabs.push(opts);
          return { id: 99 };
        }),
      },
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    };

    (globalThis as unknown as { browser?: unknown }).browser = mockBrowser;
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    delete (globalThis as unknown as { browser?: unknown }).browser;
  });

  it('renders Quick Controls with v2.0 all-OFF onboarding, deduplicated HDR telemetry, Quality/Codec selects, Guards, and presets', async () => {
    render(<PopupApp />, container);
    await flushUi();

    expect(container.textContent).toContain('YTPP (2.1)');
    expect(container.querySelector('svg[aria-label="YTPP Nothing (YT) Emblem"]')).toBeTruthy();
    expect(container.textContent).toContain('Watch');
    expect(container.textContent).toContain('All features are OFF by default');
    expect(container.querySelector('.ytpp-dot-matrix')).toBeTruthy();
    expect(container.textContent).toContain('Precision Firefox WebExtension Engineering');

    // Deduplicated HDR telemetry: summary has '2160p60 • VP9 • Opus' (not '2160p60 HDR') + single HDR chip
    const telemetryBar = container.querySelector('.ytpp-telemetry-bar');
    const summarySpan = telemetryBar?.querySelector('.ytpp-mono');
    expect(summarySpan?.textContent).toBe('2160p60 • VP9 • Opus');
    expect(telemetryBar?.textContent?.match(/HDR/g)?.length).toBe(1);
    expect(telemetryBar?.textContent).toContain('Original Audio');

    expect(container.textContent).toContain('No Stable Vol');
    expect(container.textContent).toContain('No Ambient');
    expect(container.textContent).toContain('No Voice Boost');
    expect(container.textContent).toContain('No Auto-Dub');
    expect(container.textContent).toContain('Clean Focus');
    expect(container.textContent).toContain('14 · 7m');

    // Under v2.0.0 defaults, Playback Guards start OFF -> clicking No Auto-Dub turns it ON
    const autoDubBtn = Array.from(container.querySelectorAll('.ytpp-guard-pill')).find((b) =>
      b.textContent?.includes('No Auto-Dub'),
    ) as HTMLButtonElement | undefined;
    expect(autoDubBtn).toBeTruthy();
    expect(autoDubBtn!.getAttribute('aria-pressed')).toBe('false');
    autoDubBtn!.click();
    await flushUi();
    expect(
      tabMessages.some(
        (m) => m.type === 'UI_SET_PLAYBACK_GUARDS' && m.guards.blockAutoDubbed === true,
      ),
    ).toBe(true);
    expect(currentSettings.enhancer.playbackGuards.blockAutoDubbed).toBe(true);

    // Click 1-click "Block Ch" button -> sends FEED_BLOCK_CHANNEL
    const blockChBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Block Ch'),
    ) as HTMLButtonElement | undefined;
    expect(blockChBtn).toBeTruthy();
    blockChBtn!.click();
    await flushUi();
    expect(
      runtimeMessages.some(
        (m) => m.type === 'FEED_BLOCK_CHANNEL' && m.channel.identifier === 'UCstudio123',
      ),
    ).toBe(true);
    expect(container.textContent).toContain('Blocked');

    // Change Quality Lock dropdown -> sends UI_SET_QUALITY
    const qualitySelect = container.querySelector('#ytpp-popup-quality') as HTMLSelectElement | null;
    expect(qualitySelect).toBeTruthy();
    qualitySelect!.value = 'hd2160';
    qualitySelect!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(
      tabMessages.some((m) => m.type === 'UI_SET_QUALITY' && m.targetQuality === 'hd2160'),
    ).toBe(true);

    // Change Codec Lock dropdown -> sends UI_SET_CODEC and shows reload hint
    const codecSelect = container.querySelector('#ytpp-popup-codec') as HTMLSelectElement | null;
    expect(codecSelect).toBeTruthy();
    codecSelect!.value = 'h264';
    codecSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(tabMessages.some((m) => m.type === 'UI_SET_CODEC' && m.preset === 'h264')).toBe(true);
    expect(container.textContent).toContain('refresh tab');

    // Click 2x speed pill
    const speedBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '2x',
    );
    expect(speedBtn).toBeTruthy();
    speedBtn!.click();
    await flushUi();
    expect(tabMessages.some((m) => m.type === 'UI_SET_SPEED' && m.speed === 2)).toBe(true);

    // Click Clean Focus preset — must NOT double-write SETTINGS_UPDATE when ELEMENTS_APPLY_PRESET succeeds
    const updatesBefore = runtimeMessages.filter((m) => m.type === 'SETTINGS_UPDATE').length;
    const cleanFocusBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clean Focus'),
    );
    expect(cleanFocusBtn).toBeTruthy();
    cleanFocusBtn!.click();
    await flushUi();
    expect(runtimeMessages.some((m) => m.type === 'ELEMENTS_APPLY_PRESET')).toBe(true);
    expect(runtimeMessages.filter((m) => m.type === 'SETTINGS_UPDATE').length).toBe(updatesBefore);
  });

  it('shows error toast when screenshot capture returns { ok: false }', async () => {
    const api = (globalThis as unknown as { browser: { tabs: { sendMessage: ReturnType<typeof vi.fn> } } }).browser;
    api.tabs.sendMessage.mockImplementation(async (_tabId: number, msg: YTPPMessage) => {
      if (msg.type === 'UI_GET_ACTIVE_VIDEO_STATE') return { ok: true, data: mockVideoState };
      if (msg.type === 'UI_CAPTURE_SCREENSHOT') return { ok: true, data: { ok: false } };
      return { ok: true, data: { ok: true } };
    });

    render(<PopupApp />, container);
    await flushUi();

    const shotBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Screenshot'),
    );
    expect(shotBtn).toBeTruthy();
    shotBtn!.click();
    await flushUi();

    expect(container.querySelector('.ytpp-toast-error')).toBeTruthy();
    expect(container.textContent).toContain('Screenshot failed');
  });

  it('switches to Elements tab, searches 176 rules, and toggles a rule', async () => {
    render(<PopupApp />, container);
    await flushUi();

    const elementsTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Elements'),
    ) as HTMLButtonElement | undefined;
    expect(elementsTab).toBeTruthy();
    elementsTab!.click();
    await flushUi();

    const searchInput = container.querySelector('#ytpp-popup-el-search') as HTMLInputElement | null;
    expect(searchInput).toBeTruthy();
    searchInput!.value = 'ambient';
    searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();

    expect(container.textContent).toContain('Ambient Mode');
    const ruleCheckbox = container.querySelector('#ytpp-rule-player_ambient_mode') as HTMLInputElement | null;
    expect(ruleCheckbox).toBeTruthy();
    ruleCheckbox!.checked = true;
    ruleCheckbox!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();

    expect(currentSettings.elements.enabledRuleIds).toContain('player_ambient_mode');
    expect(currentSettings.elements.enabled).toBe(true);
  });

  it('switches to Continue Watching tab and resumes video at exact timestamp', async () => {
    render(<PopupApp />, container);
    await flushUi();

    const continueTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Continue'),
    ) as HTMLButtonElement | undefined;
    continueTab!.click();
    await flushUi();

    expect(container.textContent).toContain('Deep Dive into IndexedDB Internals');
    expect(container.textContent).toContain('14:32 / 42:10');

    const resumeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Resume'),
    );
    expect(resumeBtn).toBeTruthy();
    resumeBtn!.click();
    await flushUi();

    expect(createdTabs[0]?.url).toBe('https://www.youtube.com/watch?v=abc12345678&t=872s');
  });

  it('switches to SponsorBlock tab, enables SponsorBlock, updates policy and cycles theme', async () => {
    render(<PopupApp />, container);
    await flushUi();

    // Cycle theme from system -> dark -> light
    const themeBtn = container.querySelector('button[aria-label^="Switch theme"]') as HTMLButtonElement | null;
    expect(themeBtn).toBeTruthy();
    themeBtn!.click();
    await flushUi();
    expect(document.documentElement.dataset.theme).toBe('dark');

    themeBtn!.click();
    await flushUi();
    expect(document.documentElement.dataset.theme).toBe('light');

    // Open Sponsor tab
    const sbTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Sponsor'),
    ) as HTMLButtonElement | undefined;
    sbTab!.click();
    await flushUi();

    // SponsorBlock defaults OFF in v2.0.0 -> enable master first
    const sbMaster = container.querySelector('#ytpp-popup-sb-master') as HTMLInputElement | null;
    expect(sbMaster?.checked).toBe(false);
    sbMaster!.checked = true;
    sbMaster!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();

    const introSelect = container.querySelector('#ytpp-sb-pol-intro') as HTMLSelectElement | null;
    expect(introSelect).toBeTruthy();
    introSelect!.value = 'auto-skip';
    introSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();

    expect(currentSettings.sponsorBlock.categoryPolicies.intro).toBe('auto-skip');
  });

  it('prevents Firefox cold-open slim-line collapse via explicit popup frame dimensions and no max-width collapse media query', () => {
    const popupHtml = readFileSync(resolve(process.cwd(), 'src/ui/popup.html'), 'utf8');
    const popupCss = readFileSync(resolve(process.cwd(), 'src/ui/styles/popup.css'), 'utf8');

    expect(popupHtml).toMatch(/<html[^>]*class="[^"]*\bytpp-popup-html\b[^"]*"/);
    expect(popupCss).toMatch(/html\.ytpp-popup-html\s*\{[\s\S]*?width:\s*400px;[\s\S]*?height:\s*560px;/);
    expect(popupCss).toMatch(/body\.ytpp-popup-body\s*\{[\s\S]*?width:\s*400px;[\s\S]*?height:\s*560px;/);
    expect(popupCss).not.toMatch(/@media\s*\(\s*max-width\s*:/i);
    expect(popupCss).not.toMatch(/width:\s*100vw/i);
  });

  it('renders loaded settings immediately even when fetchActiveTabContext never resolves', async () => {
    currentSettings = deepMergeSettings(
      {
        uiTheme: 'dark',
        enhancer: {
          playbackGuards: { blockAutoDubbed: true },
        },
      },
      currentSettings,
    );

    const api = (
      globalThis as unknown as {
        browser: { tabs: { sendMessage: ReturnType<typeof vi.fn> } };
      }
    ).browser;
    api.tabs.sendMessage.mockImplementation(() => new Promise(() => undefined));

    render(<PopupApp />, container);
    await flushUi();

    expect(container.textContent).toContain('YTPP');
    expect(document.documentElement.dataset.theme).toBe('dark');
    const autoDubBtn = Array.from(container.querySelectorAll('.ytpp-guard-pill')).find((b) =>
      b.textContent?.includes('No Auto-Dub'),
    ) as HTMLButtonElement | undefined;
    expect(autoDubBtn?.getAttribute('aria-pressed')).toBe('true');
  });
});
