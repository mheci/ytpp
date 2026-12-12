import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSettings } from '@shared/defaults';
import { deepMergeSettings } from '@shared/storage';
import type { YTPPMessage } from '@shared/messages';
import type {
  HistoryAnalytics,
  SponsorBlockStats,
  VideoBookmark,
  VideoHistoryRecord,
  WatchSessionRecord,
  YTPPSettings,
} from '@shared/types';
import { OptionsApp } from '@ui/options/App';

async function flushUi(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
  }
}

describe('OptionsApp Dashboard UI (v2.2.0 Nothing YT)', () => {
  let container: HTMLDivElement;
  let currentSettings: YTPPSettings;

  const sampleVideo: VideoHistoryRecord = {
    videoId: 'vid98765432',
    title: 'Building Zero-FOUC Firefox Extensions',
    channelName: 'Mozilla Crafts',
    channelId: 'UCmozcrafts',
    channelUrl: 'https://www.youtube.com/@mozcrafts',
    thumbnailUrl: 'https://i.ytimg.com/vi/vid98765432/mqdefault.jpg',
    durationSec: 1800,
    lastPositionSec: 600,
    maxPositionSec: 620,
    activeWatchTimeSec: 590,
    contentWatchedSec: 600,
    watchedRanges: [[0, 600]],
    completionRatio: 0.33,
    completed: false,
    watchCount: 2,
    firstWatchedAt: Date.now() - 172800_000,
    lastWatchedAt: Date.now() - 1800_000,
    bookmarked: true,
    notesCount: 1,
  };

  const sampleSessions: WatchSessionRecord[] = [
    {
      id: 10,
      videoId: 'vid98765432',
      startedAt: Date.now() - 3600_000,
      endedAt: Date.now() - 3000_000,
      startPosSec: 0,
      endPosSec: 600,
      activeDurationSec: 590,
      playbackRate: 1.5,
    },
  ];

  const sampleBookmarks: VideoBookmark[] = [
    {
      id: 5,
      videoId: 'vid98765432',
      videoTitle: sampleVideo.title,
      timestampSec: 425,
      note: 'Great CSP explanation',
      createdAt: Date.now() - 3200_000,
    },
  ];

  const sampleAnalytics: HistoryAnalytics = {
    totalActiveWatchTimeSec: 12600,
    totalVideosWatched: 15,
    completedVideosCount: 10,
    unfinishedVideosCount: 5,
    totalBookmarks: 4,
    totalSegmentsSkipped: 32,
    totalTimeSavedSec: 940,
    daily: [
      {
        date: new Date().toISOString().slice(0, 10),
        activeWatchTimeSec: 2400,
        videosWatched: ['vid98765432'],
        sessionsCount: 2,
        segmentsSkipped: 4,
        timeSavedSec: 110,
      },
    ],
    topChannels: [
      {
        channelId: 'UCmozcrafts',
        channelName: 'Mozilla Crafts',
        channelUrl: 'https://www.youtube.com/@mozcrafts',
        totalWatchTimeSec: 4800,
        videoCount: 4,
        completedCount: 3,
      },
    ],
  };

  const sampleSbStats: SponsorBlockStats = {
    segmentsSkipped: 32,
    timeSavedSec: 940,
    segmentsSubmitted: 2,
    votesCast: 7,
    byCategory: { sponsor: 20, selfpromo: 12 },
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    window.location.hash = '';
    currentSettings = createDefaultSettings();

    const mockBrowser = {
      runtime: {
        id: 'ytpp@ytpp.dev',
        getURL: (p: string) => `moz-extension://test/${p}`,
        getManifest: () => ({ version: '2.2.0' }),
        sendMessage: vi.fn(async (msg: YTPPMessage) => {
          switch (msg.type) {
            case 'SETTINGS_GET':
              return { ok: true, data: currentSettings };
            case 'SETTINGS_UPDATE':
              currentSettings = deepMergeSettings(msg.patch, currentSettings);
              return { ok: true, data: currentSettings };
            case 'SETTINGS_RESET':
              currentSettings = createDefaultSettings();
              return { ok: true, data: currentSettings };
            case 'SB_GET_STATS':
              return { ok: true, data: sampleSbStats };
            case 'HISTORY_GET_ANALYTICS':
              return { ok: true, data: sampleAnalytics };
            case 'HISTORY_GET_UNFINISHED':
              return { ok: true, data: [sampleVideo] };
            case 'HISTORY_QUERY':
              return { ok: true, data: { items: [sampleVideo], total: 1 } };
            case 'HISTORY_GET_SESSIONS':
              return { ok: true, data: sampleSessions };
            case 'HISTORY_GET_BOOKMARKS':
              return { ok: true, data: sampleBookmarks };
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
            default:
              return { ok: true, data: { ok: true } };
          }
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

  function clickNav(labelFragment: string): void {
    const btn = Array.from(container.querySelectorAll('.ytpp-nav-item')).find((el) =>
      el.textContent?.includes(labelFragment),
    ) as HTMLButtonElement | undefined;
    expect(btn).toBeTruthy();
    btn!.click();
  }

  it('renders 7 sidebar views, single Theme Switcher, Overview KPIs, Module Power Grid, and SVG charts', async () => {
    render(<OptionsApp />, container);
    await flushUi();

    // Exactly 7 focused sidebar views and ONLY ONE Theme Switcher (zero duplicate in sidebar!)
    expect(container.querySelectorAll('.ytpp-nav-item').length).toBe(7);
    expect(container.querySelectorAll('[aria-label="Color theme"]').length).toBe(1);

    expect(container.textContent).toContain('Overview & Watch Analytics');
    expect(container.textContent).toContain('Module Power Grid');
    expect(container.textContent).toContain('0/8 enabled');
    expect(container.textContent).toContain('3h 30m');
    expect(container.textContent).toContain('Mozilla Crafts');
    expect(container.querySelector('svg.ytpp-chart-svg')).toBeTruthy();
    expect(container.querySelectorAll('rect.ytpp-chart-bar').length).toBe(14);

    // Enable Watch History directly from the Module Power Grid
    const powerHist = container.querySelector('#power-history') as HTMLInputElement | null;
    expect(powerHist?.checked).toBe(false);
    powerHist!.checked = true;
    powerHist!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(currentSettings.history.enabled).toBe(true);
    expect(container.textContent).toContain('1/8 enabled');

    // Switch chart to 30 Days
    const thirtyBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '30 Days',
    );
    thirtyBtn!.click();
    await flushUi();
    expect(container.querySelectorAll('rect.ytpp-chart-bar').length).toBe(30);

    // Theme switcher
    const lightBtn = Array.from(container.querySelectorAll('.ytpp-seg-btn')).find(
      (b) => b.textContent?.trim() === 'Light',
    ) as HTMLButtonElement | undefined;
    lightBtn!.click();
    await flushUi();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('renders History Explorer and expands video sessions and timestamped bookmarks', async () => {
    render(<OptionsApp />, container);
    await flushUi();

    clickNav('History');
    await flushUi();

    expect(container.textContent).toContain('Building Zero-FOUC Firefox Extensions');
    const expandBtn = container.querySelector(
      'button[aria-label^="Inspect sessions"]',
    ) as HTMLButtonElement | null;
    expect(expandBtn).toBeTruthy();
    expandBtn!.click();
    await flushUi();

    expect(container.textContent).toContain('Watch Sessions (1)');
    expect(container.textContent).toContain('Great CSP explanation');
    const jumpLink = container.querySelector('a[href*="t=425s"]');
    expect(jumpLink).toBeTruthy();
  });

  it('validates HTTPS on SponsorBlock custom server URL and renders all 11 categories', async () => {
    render(<OptionsApp />, container);
    await flushUi();

    clickNav('SponsorBlock');
    await flushUi();

    expect(container.textContent).toContain('k-Anonymity SHA-256 Prefix');
    expect(container.querySelectorAll('.ytpp-sb-matrix-row').length).toBe(11);

    const serverInput = container.querySelector('#ytpp-sb-server') as HTMLInputElement;
    serverInput.value = 'http://insecure.example.com';
    serverInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    const saveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Save',
    );
    saveBtn!.click();
    await flushUi();

    expect(container.textContent).toContain('must be a valid HTTPS URL');
  });

  it('renders Elements 6-preset grid, searches 176 rules, validates CSS, and renders dedicated Feed Filters view', async () => {
    render(<OptionsApp />, container);
    await flushUi();

    clickNav('Elements');
    await flushUi();

    expect(container.querySelectorAll('.ytpp-preset-card').length).toBe(6);
    expect(container.textContent).toContain('Clean Focus');
    expect(container.textContent).toContain('Theater Cinema');

    // Search catalog
    const searchInput = container.querySelector('#ytpp-el-studio-search') as HTMLInputElement;
    searchInput.value = 'shorts';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    expect(container.querySelectorAll('.ytpp-rule-card').length).toBeGreaterThan(3);

    // Live CSS injection rejection
    const selectorInput = container.querySelector('#ytpp-custom-selector') as HTMLInputElement;
    selectorInput.value = 'div { background: url(https://evil.test); }';
    selectorInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    expect(container.textContent).toContain('Blocked:');

    // Valid CSS selector accepted
    selectorInput.value = 'ytd-merch-shelf-renderer';
    selectorInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    expect(container.textContent).toContain('Valid selector:');

    // Switch to dedicated Feed Filters view
    clickNav('Feed Filters');
    await flushUi();

    expect(container.textContent).toContain('Feed Content Filters');
    const chInput = container.querySelector('#ytpp-ff-channel-input') as HTMLInputElement;
    chInput.value = '@spamchannel';
    chInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    const blockBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Block',
    );
    expect(blockBtn).toBeTruthy();
    blockBtn!.click();
    await flushUi();
    expect(
      currentSettings.feedFilters.blockedChannels.some((c) => c.identifier === '@spamchannel'),
    ).toBe(true);

    const kwInput = container.querySelector('#ytpp-ff-kw-input') as HTMLInputElement;
    kwInput.value = '/clickbait/i';
    kwInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flushUi();
    const addKwBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Add',
    );
    expect(addKwBtn).toBeTruthy();
    addKwBtn!.click();
    await flushUi();
    expect(currentSettings.feedFilters.blockedKeywords).toContain('/clickbait/i');
    expect(container.querySelector('.ytpp-kw-chip')?.textContent).toContain('/clickbait/i');

    const hideLiveToggle = container.querySelector('#ytpp-ff-live') as HTMLInputElement;
    hideLiveToggle.checked = true;
    hideLiveToggle.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(currentSettings.feedFilters.hideLiveStreams).toBe(true);
  });

  it('renders Playback & Guards with Quality/Codec safety guard, v2.0 defaults OFF, and Backup Turn Off All Features', async () => {
    currentSettings = deepMergeSettings(
      {
        enhancer: {
          quality: {
            enabled: true,
            targetQuality: 'hd2160',
            channelQualities: { UCmozcrafts: 'hd1080' },
          },
        },
      },
      currentSettings,
    );

    render(<OptionsApp />, container);
    await flushUi();

    expect(container.textContent).toContain('(YT)');
    expect(container.textContent).toContain('NOTHING');
    expect(container.querySelector('svg[aria-label="YTPP Nothing (YT) Emblem"]')).toBeTruthy();

    clickNav('Playback & Guards');
    await flushUi();
    expect(container.textContent).toContain('Playback Quality Lock');
    expect(container.textContent).toContain('Video Codec Lock');
    expect(container.textContent).toContain('Audio & Visual Playback Guards');
    expect(container.textContent).toContain('Block Stable Volume');
    expect(container.textContent).toContain('Block Ambient Mode');
    expect(container.textContent).toContain('Block Voice Boost');
    expect(container.textContent).toContain('Block Auto-Dubbed Videos (Force Original Audio)');
    expect(container.textContent).toContain('Show Guard Notifications');
    expect(container.textContent).toContain('Saved Per-Channel Quality Overrides (1)');
    expect(container.textContent).toContain('UCmozcrafts');

    // Under v2.0.0 defaults, all 4 Playback Guards start OFF -> toggling ON works
    const stableVolToggle = container.querySelector('#ytpp-guard-stable-vol') as HTMLInputElement | null;
    expect(stableVolToggle?.checked).toBe(false);
    stableVolToggle!.checked = true;
    stableVolToggle!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(currentSettings.enhancer.playbackGuards.disableStableVolume).toBe(true);

    // Toggle RYD ON and Channel Default Tab -> videos
    const rydToggle = container.querySelector('#ytpp-ryd-enabled') as HTMLInputElement;
    expect(rydToggle.checked).toBe(false);
    rydToggle.checked = true;
    rydToggle.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(currentSettings.enhancer.ryd.enabled).toBe(true);

    const chTabSelect = container.querySelector('#ytpp-qol-chtab') as HTMLSelectElement;
    chTabSelect.value = 'videos';
    chTabSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await flushUi();
    expect(currentSettings.enhancer.playbackQol.channelDefaultTab).toBe('videos');

    // Apply "Force H.264 / AVC" preset -> blocks AV1 + VP9 -> H.264 switch MUST be disabled by Safety Guard!
    const forceH264Btn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Force H.264'),
    );
    expect(forceH264Btn).toBeTruthy();
    forceH264Btn!.click();
    await flushUi();

    expect(currentSettings.enhancer.codec.blockAv1).toBe(true);
    expect(currentSettings.enhancer.codec.blockVp9).toBe(true);
    expect(currentSettings.enhancer.codec.blockH264).toBe(false);
    const h264Switch = container.querySelector('#ytpp-codec-h264') as HTMLInputElement | null;
    expect(h264Switch?.disabled).toBe(true);
    expect(container.textContent).toContain('Safety Guard Active');

    // Verify Backup & Privacy v2.2.0 Nothing (YT) + Turn Off All Features button
    clickNav('Backup & Privacy');
    await flushUi();
    expect(container.textContent).toContain('YTPP - Nothing (YT)');
    expect(container.textContent).toContain('v2.2.0');
    expect(container.querySelector('a[href="https://github.com/mheci/ytpp"]')).toBeTruthy();
    expect(container.textContent).toContain('Turn Off All Features');

    const turnOffBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Turn Off All Features',
    );
    turnOffBtn!.click();
    await flushUi();
    const confirmOffBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Confirm Turn Off All',
    );
    confirmOffBtn!.click();
    await flushUi();

    expect(currentSettings.enhancer.ryd.enabled).toBe(false);
    expect(currentSettings.enhancer.codec.enabled).toBe(false);
    expect(currentSettings.enhancer.playbackGuards.disableStableVolume).toBe(false);
  });
});
