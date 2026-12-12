import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  areAllFeaturesOff,
  createMemoryStorageAdapter,
  createSettingsStore,
  deepMergeSettings,
  loadCompiledCss,
  loadSettings,
  loadSponsorBlockStats,
  onSettingsChanged,
  resetSettings,
  resolveEffectiveSettings,
  saveCompiledCss,
  saveSettings,
  saveSponsorBlockStats,
  updateSettings,
} from '../../src/shared/storage.js';
import { createDefaultSettings, SETTINGS_SCHEMA_VERSION } from '../../src/shared/defaults.js';
import { compileElementCss } from '../../src/features/elements/css-engine.js';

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

  it('v2.0.0 defaults EVERY feature strictly OFF and compiles zero CSS by default', () => {
    const d = createDefaultSettings();
    expect(d.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(d.schemaVersion).toBe(2);
    expect(d.enabled).toBe(true); // Master power ready

    // Every feature module & standalone toggle defaults OFF
    expect(d.history.enabled).toBe(false);
    expect(d.history.autoResume).toBe(false);
    expect(d.sponsorBlock.enabled).toBe(false);
    expect(d.sponsorBlock.showSubmitButton).toBe(false);
    expect(d.sponsorBlock.trackViewCount).toBe(false);
    expect(d.elements.enabled).toBe(false);
    expect(d.elements.activePresetId).toBe('default');
    expect(d.elements.enabledRuleIds).toEqual([]);
    expect(d.elements.customRules).toEqual([]);
    expect(d.elements.homeGridColumns).toBeNull();
    expect(d.feedFilters.enabled).toBe(false);
    expect(d.feedFilters.hideAutoDubbedCards).toBe(false);
    expect(d.feedFilters.hideLiveStreams).toBe(false);
    expect(d.feedFilters.hidePremieres).toBe(false);
    expect(d.feedFilters.hideMixes).toBe(false);
    expect(d.feedFilters.hideWatchedCards).toBe(false);
    expect(d.feedFilters.dimWatchedCards).toBe(false);
    expect(d.feedFilters.minViews).toBe(0);
    expect(d.feedFilters.maxAgeDays).toBe(0);

    // Enhancer features ALL default OFF / neutral
    expect(d.enhancer.speed.enabled).toBe(false);
    expect(d.enhancer.speed.defaultSpeed).toBe(1);
    expect(d.enhancer.speed.rememberChannelSpeed).toBe(false);
    expect(d.enhancer.speed.holdBoostEnabled).toBe(false);
    expect(d.enhancer.audio.boostPercent).toBe(100);
    expect(d.enhancer.audio.nightMode).toBe(false);
    expect(d.enhancer.audio.monoDownmix).toBe(false);
    expect(d.enhancer.quality.enabled).toBe(false);
    expect(d.enhancer.quality.targetQuality).toBe('auto');
    expect(d.enhancer.quality.lockAgainstDowngrade).toBe(false);
    expect(d.enhancer.codec.enabled).toBe(false);
    expect(d.enhancer.codec.preset).toBe('auto');
    expect(d.enhancer.codec.blockAv1).toBe(false);
    expect(d.enhancer.codec.blockVp9).toBe(false);
    expect(d.enhancer.codec.blockH264).toBe(false);
    expect(d.enhancer.codec.block60fps).toBe(false);
    expect(d.enhancer.codec.blockHdr).toBe(false);
    expect(d.enhancer.playbackGuards.disableStableVolume).toBe(false);
    expect(d.enhancer.playbackGuards.disableAmbientMode).toBe(false);
    expect(d.enhancer.playbackGuards.disableVoiceBoost).toBe(false);
    expect(d.enhancer.playbackGuards.blockAutoDubbed).toBe(false);
    expect(d.enhancer.ryd.enabled).toBe(false);
    expect(d.enhancer.ryd.showRatioBar).toBe(false);
    expect(d.enhancer.wheelControls.enabled).toBe(false);
    expect(d.enhancer.linkCleaner.enabled).toBe(false);
    expect(d.enhancer.playbackQol.autoConfirmContinueWatching).toBe(false);
    expect(d.enhancer.playbackQol.pauseAutoRewindSec).toBe(0);
    expect(d.enhancer.playbackQol.autoExitFullscreenOnEnd).toBe(false);
    expect(d.enhancer.playbackQol.autoPauseOnTabHide).toBe(false);
    expect(d.enhancer.playbackQol.autoResumeOnTabShow).toBe(false);
    expect(d.enhancer.playbackQol.channelDefaultTab).toBe('none');
    expect(d.enhancer.playbackQol.enableFrameStepper).toBe(false);
    expect(d.enhancer.declickbait.normalizeTitles).toBe(false);
    expect(d.enhancer.declickbait.replaceThumbnails).toBe(false);
    expect(d.enhancer.playerControls.enabled).toBe(false);
    expect(d.enhancer.playerControls.showScreenshot).toBe(false);
    expect(d.enhancer.playerControls.showAbLoop).toBe(false);
    expect(d.enhancer.playerControls.showBookmark).toBe(false);
    expect(d.enhancer.playerControls.showSponsorSubmit).toBe(false);
    expect(d.enhancer.playerControls.showCommandPalette).toBe(false);
    expect(d.enhancer.redirectShortsToWatch).toBe(false);
    expect(d.enhancer.autoTheaterMode).toBe(false);
    expect(d.enhancer.disableAutoplay).toBe(false);
    expect(d.enhancer.singleActiveVideoTab).toBe(false);
    expect(d.enhancer.showRemainingTime).toBe(false);
    expect(d.enhancer.alwaysShowRemainingTime).toBe(false);
    expect(d.enhancer.keyboardShortcutsEnabled).toBe(false);
    expect(d.enhancer.commandPaletteEnabled).toBe(false);
    expect(d.enhancer.abLoopEnabled).toBe(false);
    expect(d.enhancer.bookmarksEnabled).toBe(false);

    // Zero CSS compiled by default
    expect(compileElementCss(d.elements)).toBe('');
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
          enabled: true,
          defaultSpeed: 10,
          channelSpeeds: { '@good': 1.5, '@bad': 99 },
        },
        audio: {
          boostPercent: 999,
          nightMode: true,
        },
        commandPaletteEnabled: true,
      },
      elements: {
        enabled: true,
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
    expect(merged.enhancer.speed.enabled).toBe(true);
    expect(merged.enhancer.speed.defaultSpeed).toBe(4);
    expect(merged.enhancer.speed.channelSpeeds).toEqual({ '@good': 1.5 });
    expect(merged.enhancer.audio.boostPercent).toBe(300);
    expect(merged.enhancer.audio.nightMode).toBe(true);
    expect(merged.enhancer.commandPaletteEnabled).toBe(true);
    expect(merged.elements.enabled).toBe(true);
    expect(merged.elements.homeGridColumns).toBe(5);
    expect(merged.elements.customRules).toHaveLength(1);
    expect(merged.elements.customRules[0]?.selector).toBe('#banner');
  });

  it('loads, updates, observes, and resets settings in browser.storage.local', async () => {
    const initial = await loadSettings();
    expect(initial.uiTheme).toBe('system');
    expect(initial.history.enabled).toBe(false);

    const observed = vi.fn();
    const unsub = onSettingsChanged(observed);

    const updated = await updateSettings({
      uiTheme: 'dark',
      enhancer: { redirectShortsToWatch: true },
    });
    expect(updated.uiTheme).toBe('dark');
    expect(updated.enhancer.redirectShortsToWatch).toBe(true);
    expect(updated.history.enabled).toBe(false);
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

    await updateSettings({ uiTheme: 'dark' });
    const afterUnrelated = await loadSettings();
    expect(afterUnrelated.enhancer.speed.channelSpeeds).toEqual({ '@alpha': 1.5, '@beta': 2 });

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
          blockH264: true,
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
    expect(saved.enhancer.codec.blockH264).toBe(false);
    expect(saved.enhancer.codec.block60fps).toBe(true);
    expect(saved.enhancer.codec.blockHdr).toBe(true);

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

  it('defaults Playback Guards to OFF and merges partial guard updates cleanly', async () => {
    const defaults = await loadSettings();
    expect(defaults.enhancer.playbackGuards).toEqual({
      disableStableVolume: false,
      disableAmbientMode: false,
      disableVoiceBoost: false,
      blockAutoDubbed: false,
      showGuardToast: true,
    });

    await updateSettings({
      enhancer: {
        playbackGuards: {
          disableStableVolume: true,
          blockAutoDubbed: true,
          showGuardToast: false,
        },
      },
    });
    const updated = await loadSettings();
    expect(updated.enhancer.playbackGuards).toEqual({
      disableStableVolume: true,
      disableAmbientMode: false,
      disableVoiceBoost: false,
      blockAutoDubbed: true,
      showGuardToast: false,
    });
  });

  it('merges and sanitizes RYD, Wheel Controls, Link Cleaner, Playback QoL, and Feed Filter settings', async () => {
    const initial = await loadSettings();
    expect(initial.enhancer.ryd).toEqual({ enabled: false, showRatioBar: false });
    expect(initial.enhancer.wheelControls.enabled).toBe(false);
    expect(initial.enhancer.linkCleaner.enabled).toBe(false);
    expect(initial.enhancer.playbackQol.autoConfirmContinueWatching).toBe(false);
    expect(initial.feedFilters.enabled).toBe(false);
    expect(initial.feedFilters.blockedChannels).toEqual([]);

    await updateSettings({
      enhancer: {
        wheelControls: { enabled: true, volumeStep: 99, seekStepSec: 10 },
        playbackQol: { channelDefaultTab: 'videos', pauseAutoRewindSec: 3 },
      },
      feedFilters: {
        enabled: true,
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
    expect(next.enhancer.wheelControls.enabled).toBe(true);
    expect(next.enhancer.wheelControls.volumeStep).toBe(25);
    expect(next.enhancer.wheelControls.seekStepSec).toBe(10);
    expect(next.enhancer.playbackQol.channelDefaultTab).toBe('videos');
    expect(next.enhancer.playbackQol.pauseAutoRewindSec).toBe(3);
    expect(next.feedFilters.enabled).toBe(true);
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

  it('projects zero-footprint effective settings, detects all-off state, and supports in-memory storage adapter', async () => {
    const defaults = createDefaultSettings();
    expect(areAllFeaturesOff(defaults)).toBe(true);

    const activeAudio = deepMergeSettings({ enhancer: { audio: { boostPercent: 150 } } });
    expect(areAllFeaturesOff(activeAudio)).toBe(false);

    const masterOff = deepMergeSettings({
      enabled: false,
      history: { enabled: true },
      sponsorBlock: { enabled: true },
      enhancer: { audio: { boostPercent: 200 }, speed: { enabled: true } },
    });
    const effective = resolveEffectiveSettings(masterOff);
    expect(effective.enabled).toBe(false);
    expect(effective.history.enabled).toBe(false);
    expect(effective.sponsorBlock.enabled).toBe(false);
    expect(effective.enhancer.speed.enabled).toBe(false);
    expect(effective.enhancer.audio.boostPercent).toBe(100);

    const store = createSettingsStore(createMemoryStorageAdapter());
    const observed = vi.fn();
    const unsub = store.subscribe(observed);
    const updated = await store.update({ uiTheme: 'dark', history: { enabled: true } });
    expect(updated.uiTheme).toBe('dark');
    expect(updated.history.enabled).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);
    unsub();
  });
});
