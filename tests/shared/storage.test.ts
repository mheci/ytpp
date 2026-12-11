import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deepMergeSettings,
  loadCompiledCss,
  loadSettings,
  loadSponsorBlockStats,
  onSettingsChanged,
  resetSettings,
  saveCompiledCss,
  saveSettings,
  saveSponsorBlockStats,
  updateSettings,
} from '../../src/shared/storage.js';
import { createDefaultSettings } from '../../src/shared/defaults.js';

type StorageListener = (
  changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
  areaName: string,
) => void;

function installMockBrowserStorage() {
  const store = new Map<string, unknown>();
  const listeners = new Set<StorageListener>();

  const mockBrowser = {
    storage: {
      local: {
        get: vi.fn(async (key: string) => {
          return store.has(key) ? { [key]: store.get(key) } : {};
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: store.get(k), newValue: v };
            store.set(k, structuredClone(v));
          }
          for (const listener of listeners) {
            listener(changes, 'local');
          }
        }),
      },
      onChanged: {
        addListener: vi.fn((fn: StorageListener) => listeners.add(fn)),
        removeListener: vi.fn((fn: StorageListener) => listeners.delete(fn)),
      },
    },
  };

  (globalThis as unknown as Record<string, unknown>).browser = mockBrowser;
  return { store, listeners, mockBrowser };
}

describe('shared/storage', () => {
  const originalBrowser = (globalThis as unknown as Record<string, unknown>).browser;

  beforeEach(() => {
    installMockBrowserStorage();
  });

  afterEach(() => {
    if (originalBrowser === undefined) {
      delete (globalThis as unknown as Record<string, unknown>).browser;
    } else {
      (globalThis as unknown as Record<string, unknown>).browser = originalBrowser;
    }
  });

  it('deep-merges settings and clamps/sanitizes invalid or malicious values', () => {
    const merged = deepMergeSettings({
      uiTheme: 'dark',
      history: {
        completionThreshold: 99,
        minResumeSec: -50,
        rewindBufferSec: 4,
      },
      sponsorBlock: {
        apiBaseUrl: 'http://insecure.example.com',
        categoryPolicies: {
          sponsor: 'manual-skip',
          intro: 'not-a-policy',
        },
        categoryColors: {
          sponsor: '#112233',
          outro: 'javascript:alert(1)',
        },
      },
      enhancer: {
        speed: {
          defaultSpeed: 10,
          channelSpeeds: { '@good': 1.5, '@bad': 99 },
        },
        audio: {
          boostPercent: 999,
          nightMode: true,
        },
      },
      elements: {
        homeGridColumns: 5,
        customRules: [
          { id: 'r1', label: 'Hide banner', selector: '#banner', enabled: true, cssMode: 'hide' },
          { id: '', label: 'Invalid', selector: '', enabled: true },
        ],
      },
    });

    const defaults = createDefaultSettings();
    expect(merged.uiTheme).toBe('dark');
    expect(merged.history.completionThreshold).toBe(1);
    expect(merged.history.minResumeSec).toBe(0);
    expect(merged.history.rewindBufferSec).toBe(4);
    expect(merged.sponsorBlock.apiBaseUrl).toBe(defaults.sponsorBlock.apiBaseUrl);
    expect(merged.sponsorBlock.categoryPolicies.sponsor).toBe('manual-skip');
    expect(merged.sponsorBlock.categoryPolicies.intro).toBe(
      defaults.sponsorBlock.categoryPolicies.intro,
    );
    expect(merged.sponsorBlock.categoryColors.sponsor).toBe('#112233');
    expect(merged.sponsorBlock.categoryColors.outro).toBe(
      defaults.sponsorBlock.categoryColors.outro,
    );
    expect(merged.enhancer.speed.defaultSpeed).toBe(4);
    expect(merged.enhancer.speed.channelSpeeds).toEqual({ '@good': 1.5 });
    expect(merged.enhancer.audio.boostPercent).toBe(300);
    expect(merged.enhancer.audio.nightMode).toBe(true);
    expect(merged.elements.homeGridColumns).toBe(5);
    expect(merged.elements.customRules).toHaveLength(1);
    expect(merged.elements.customRules[0]?.selector).toBe('#banner');
  });

  it('loads, updates, observes, and resets settings in browser.storage.local', async () => {
    const initial = await loadSettings();
    expect(initial.uiTheme).toBe('system');

    const observed = vi.fn();
    const unsub = onSettingsChanged(observed);

    const updated = await updateSettings({
      uiTheme: 'dark',
      enhancer: { redirectShortsToWatch: true },
    });
    expect(updated.uiTheme).toBe('dark');
    expect(updated.enhancer.redirectShortsToWatch).toBe(true);
    expect(updated.history.enabled).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);

    const reloaded = await loadSettings();
    expect(reloaded.uiTheme).toBe('dark');
    expect(reloaded.enhancer.redirectShortsToWatch).toBe(true);

    unsub();
    await saveSettings({ ...reloaded, uiTheme: 'light' });
    expect(observed).toHaveBeenCalledTimes(1);

    const reset = await resetSettings();
    expect(reset.uiTheme).toBe('system');
    expect(reset.enhancer.redirectShortsToWatch).toBe(false);
  });

  it('allows deleting saved channelSpeeds entries without resurrecting old keys', async () => {
    await updateSettings({
      enhancer: {
        speed: {
          channelSpeeds: { '@alpha': 1.5, '@beta': 2 },
        },
      },
    });
    const afterAdd = await loadSettings();
    expect(afterAdd.enhancer.speed.channelSpeeds).toEqual({ '@alpha': 1.5, '@beta': 2 });

    // Unrelated update preserves existing channelSpeeds
    await updateSettings({ uiTheme: 'dark' });
    const afterUnrelated = await loadSettings();
    expect(afterUnrelated.enhancer.speed.channelSpeeds).toEqual({ '@alpha': 1.5, '@beta': 2 });

    // Replacing channelSpeeds with '@alpha' removed actually deletes '@alpha'
    await updateSettings({
      enhancer: {
        speed: {
          channelSpeeds: { '@beta': 2 },
        },
      },
    });
    const afterDelete = await loadSettings();
    expect(afterDelete.enhancer.speed.channelSpeeds).toEqual({ '@beta': 2 });
    expect('@alpha' in afterDelete.enhancer.speed.channelSpeeds).toBe(false);

    // Clearing all channelSpeeds to {} empties the map
    await updateSettings({
      enhancer: {
        speed: {
          channelSpeeds: {},
        },
      },
    });
    const afterClear = await loadSettings();
    expect(afterClear.enhancer.speed.channelSpeeds).toEqual({});
  });

  it('validates Quality & Codec Lock settings, supports channelQualities deletion, and enforces codec safety guard', async () => {
    await updateSettings({
      enhancer: {
        quality: {
          enabled: true,
          targetQuality: 'hd2160',
          fallbackStrategy: 'nearest-higher',
          channelQualities: { '@tech': 'hd1440', '@music': 'hd720' },
        },
        codec: {
          enabled: true,
          preset: 'custom',
          blockAv1: true,
          blockVp9: true,
          blockH264: true, // All 3 blocked -> safety guard must keep H.264 unblocked
          block60fps: true,
          blockHdr: true,
        },
      },
    });

    const saved = await loadSettings();
    expect(saved.enhancer.quality.enabled).toBe(true);
    expect(saved.enhancer.quality.targetQuality).toBe('hd2160');
    expect(saved.enhancer.quality.fallbackStrategy).toBe('nearest-higher');
    expect(saved.enhancer.quality.channelQualities).toEqual({
      '@tech': 'hd1440',
      '@music': 'hd720',
    });
    expect(saved.enhancer.codec.blockAv1).toBe(true);
    expect(saved.enhancer.codec.blockVp9).toBe(true);
    expect(saved.enhancer.codec.blockH264).toBe(false); // Safety guard active!
    expect(saved.enhancer.codec.block60fps).toBe(true);
    expect(saved.enhancer.codec.blockHdr).toBe(true);

    // Deleting a channel quality removes the key cleanly
    await updateSettings({
      enhancer: {
        quality: {
          channelQualities: { '@music': 'hd720' },
        },
      },
    });
    const afterDelete = await loadSettings();
    expect(afterDelete.enhancer.quality.channelQualities).toEqual({ '@music': 'hd720' });
    expect('@tech' in afterDelete.enhancer.quality.channelQualities).toBe(false);
  });

  it('defaults Playback Guards to enabled and merges partial guard updates cleanly', async () => {
    const defaults = await loadSettings();
    expect(defaults.enhancer.playbackGuards).toEqual({
      disableStableVolume: true,
      disableAmbientMode: true,
      disableVoiceBoost: true,
      blockAutoDubbed: true,
      showGuardToast: true,
    });

    await updateSettings({
      enhancer: {
        playbackGuards: {
          disableAmbientMode: false,
          showGuardToast: false,
        },
      },
    });
    const updated = await loadSettings();
    expect(updated.enhancer.playbackGuards).toEqual({
      disableStableVolume: true,
      disableAmbientMode: false,
      disableVoiceBoost: true,
      blockAutoDubbed: true,
      showGuardToast: false,
    });
  });

  it('merges and sanitizes RYD, Wheel Controls, Link Cleaner, Playback QoL, and Feed Filter settings', async () => {
    const initial = await loadSettings();
    expect(initial.enhancer.ryd).toEqual({ enabled: true, showRatioBar: true });
    expect(initial.enhancer.wheelControls.volumeStep).toBe(5);
    expect(initial.enhancer.linkCleaner.stripTrackingParams).toBe(true);
    expect(initial.enhancer.playbackQol.autoConfirmContinueWatching).toBe(true);
    expect(initial.feedFilters.enabled).toBe(true);
    expect(initial.feedFilters.blockedChannels).toEqual([]);

    await updateSettings({
      enhancer: {
        wheelControls: { volumeStep: 99, seekStepSec: 10 },
        playbackQol: { channelDefaultTab: 'videos', pauseAutoRewindSec: 3 },
      },
      feedFilters: {
        blockedChannels: [
          { identifier: '@spam', label: 'Spam Channel', addedAt: 1000, snoozeUntil: null },
          { identifier: '   ', addedAt: 2000 },
        ],
        blockedKeywords: ['  clickbait  ', '', 'reaction'],
        minViews: 5000,
        maxAgeDays: 30,
      },
    });

    const next = await loadSettings();
    expect(next.enhancer.wheelControls.volumeStep).toBe(25); // clamped
    expect(next.enhancer.wheelControls.seekStepSec).toBe(10);
    expect(next.enhancer.playbackQol.channelDefaultTab).toBe('videos');
    expect(next.enhancer.playbackQol.pauseAutoRewindSec).toBe(3);
    expect(next.feedFilters.blockedChannels).toHaveLength(1);
    expect(next.feedFilters.blockedChannels[0]?.identifier).toBe('@spam');
    expect(next.feedFilters.blockedKeywords).toEqual(['clickbait', 'reaction']);
    expect(next.feedFilters.minViews).toBe(5000);
    expect(next.feedFilters.maxAgeDays).toBe(30);
  });

  it('persists compiled CSS and SponsorBlock stats safely', async () => {
    expect(await loadCompiledCss()).toBe('');
    await saveCompiledCss('#shorts { display: none !important; }');
    expect(await loadCompiledCss()).toBe('#shorts { display: none !important; }');

    const emptyStats = await loadSponsorBlockStats();
    expect(emptyStats.segmentsSkipped).toBe(0);

    await saveSponsorBlockStats({
      segmentsSkipped: 12,
      timeSavedSec: 340,
      segmentsSubmitted: 2,
      votesCast: 5,
      byCategory: { sponsor: 10, intro: 2 },
    });

    const stats = await loadSponsorBlockStats();
    expect(stats.segmentsSkipped).toBe(12);
    expect(stats.timeSavedSec).toBe(340);
    expect(stats.byCategory.sponsor).toBe(10);
  });
});
