import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_ENHANCER_TOAST_MS,
} from '../../src/features/enhancer/toast';
import {
  DEFAULT_PLAYBACK_GUARDS_LOCAL,
  YTPP_AMBIENT_STYLE_ID,
  YTPP_GUARD_EVENT,
  YT_GUARD_STORAGE_KEYS,
  applyYtPlayerStorageGuards,
  buildDisabledYtStorageValue,
  extractTrackMetadata,
  isAutoDubbedTrack,
  isDrcAudioTrack,
  isOriginalAudioTrack,
  matchesGuardMenuItem,
  parsePlaybackGuardsSettings,
  selectPreferredAudioTrack,
} from '../../src/features/enhancer/playback-guards-core';
import {
  YTPP_BRIDGE_STORAGE_KEY,
  serializeBridgeConfig,
  type QualityCodecBridgeConfig,
} from '../../src/features/enhancer/quality-codec-core';
import {
  initMainWorldQualityCodecBridge,
  type YouTubeMoviePlayerLike,
} from '../../src/features/enhancer/main-world-runtime';
import { QualityCodecController } from '../../src/features/enhancer/quality-codec';
import { DEFAULT_CODEC_LOCK_SETTINGS, DEFAULT_QUALITY_LOCK_SETTINGS } from '@shared/defaults';

const ALL_GUARDS_ON = {
  disableStableVolume: true,
  disableAmbientMode: true,
  disableVoiceBoost: true,
  blockAutoDubbed: true,
  showGuardToast: true,
};

describe('Playback Guards pure audio track extraction & classification', () => {
  it('extracts Closure-minified nested track metadata safely (cycle-safe, depth <= 2)', () => {
    const closureTrack: Record<string, unknown> = {
      uB: {
        id: 'en.4',
        displayName: 'English (original)',
        isDefault: false,
        xtags: 'acont=original:lang=en',
      },
    };
    // Add circular reference to verify cycle safety
    closureTrack.self = closureTrack;

    const meta = extractTrackMetadata(closureTrack);
    expect(meta.id).toBe('en.4');
    expect(meta.name).toBe('English (original)');
    expect(meta.xtags).toBe('acont=original:lang=en');
    expect(isOriginalAudioTrack(closureTrack)).toBe(true);
    expect(isAutoDubbedTrack(closureTrack)).toBe(false);
    expect(isDrcAudioTrack(closureTrack)).toBe(false);
  });

  it('detects Auto-Dubbed tracks across xtags, flags, and multilingual labels', () => {
    expect(isAutoDubbedTrack({ isAutoDubbed: true, name: 'English' })).toBe(true);
    expect(isAutoDubbedTrack({ g: { xtags: 'acont=dubbed-auto:lang=es' } })).toBe(true);
    expect(isAutoDubbedTrack({ DC: { id: 'es.dubbed-auto' } })).toBe(true);
    expect(isAutoDubbedTrack({ name: 'English (auto-dubbed)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: '한국어 (자동 더빙)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: '日本語 (自動吹替)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: 'Español (doblado automáticamente)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: 'Français (doublage automatique)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: 'Deutsch (automatisch synchronisiert)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: 'Português (dublado automaticamente)' })).toBe(true);
    expect(isAutoDubbedTrack({ name: '中文 (自动配音)' })).toBe(true);

    // Original track must never be misclassified as auto-dubbed
    expect(isAutoDubbedTrack({ id: 'ja.4', name: 'Japanese (original)' })).toBe(false);
    expect(isOriginalAudioTrack({ id: 'ja.4', name: 'Japanese (original)' })).toBe(true);
    expect(isOriginalAudioTrack({ id: 'ko.4' })).toBe(true);
    expect(isOriginalAudioTrack({ name: '日本語 (オリジナル)' })).toBe(true);
  });

  it('selects non-DRC Original track when current track is Auto-Dubbed', () => {
    const autoDub = { uB: { id: 'en.1', name: 'English (auto-dubbed)', xtags: 'acont=dubbed-auto' } };
    const origDrc = { uB: { id: 'ja.4;drc=1', name: 'Japanese (original)', xtags: 'acont=original:drc=1' } };
    const origClean = { uB: { id: 'ja.4', name: 'Japanese (original)', xtags: 'acont=original' } };

    const picked = selectPreferredAudioTrack([autoDub, origDrc, origClean], autoDub, {
      blockAutoDubbed: true,
      disableStableVolume: true,
    });
    expect(picked?.track).toBe(origClean);
    expect(picked?.reason).toBe('auto-dubbed');

    // Already on clean original -> returns null (no-op)
    const noop = selectPreferredAudioTrack([autoDub, origDrc, origClean], origClean, {
      blockAutoDubbed: true,
      disableStableVolume: true,
    });
    expect(noop).toBeNull();
  });

  it('switches off DRC (Stable Volume) audio track to matching non-DRC language track', () => {
    const enDrc = { id: 'en;drc=1', languageCode: 'en', name: 'English', xtags: 'drc=1' };
    const enClean = { id: 'en', languageCode: 'en', name: 'English', xtags: '' };
    const frClean = { id: 'fr', languageCode: 'fr', name: 'French', xtags: '' };

    const picked = selectPreferredAudioTrack([enDrc, frClean, enClean], enDrc, {
      blockAutoDubbed: false,
      disableStableVolume: true,
    });
    expect(picked?.track).toBe(enClean);
    expect(picked?.reason).toBe('drc');
  });

  it('writes valid yt-player-* localStorage envelopes and matches settings menu labels', () => {
    const map = new Map<string, string>();
    const storage = { setItem: (k: string, v: string) => map.set(k, v) };

    const written = applyYtPlayerStorageGuards(storage, ALL_GUARDS_ON, 1_700_000_000_000);
    expect(written).toContain(YT_GUARD_STORAGE_KEYS.stableVolume);
    expect(written).toContain(YT_GUARD_STORAGE_KEYS.ambientMode);
    expect(written).toContain(YT_GUARD_STORAGE_KEYS.voiceBoost);
    expect(written).toContain(YT_GUARD_STORAGE_KEYS.voiceBoostEnabled);

    expect(JSON.parse(map.get(YT_GUARD_STORAGE_KEYS.stableVolume) ?? '{}').data).toBe('false');
    expect(JSON.parse(map.get(YT_GUARD_STORAGE_KEYS.ambientMode) ?? '{}').data).toBe(false);
    expect(JSON.parse(buildDisabledYtStorageValue('false', 1000)).creation).toBe(1000);

    expect(matchesGuardMenuItem('Stable volume', 'stableVolume')).toBe(true);
    expect(matchesGuardMenuItem('Ambient mode', 'ambientMode')).toBe(true);
    expect(matchesGuardMenuItem('Voice boost', 'voiceBoost')).toBe(true);
    expect(matchesGuardMenuItem('Playback speed', 'stableVolume')).toBe(false);

    expect(parsePlaybackGuardsSettings({ disableAmbientMode: true })).toEqual({
      disableStableVolume: false,
      disableAmbientMode: true,
      disableVoiceBoost: false,
      blockAutoDubbed: false,
      showGuardToast: true,
    });
    expect(DEFAULT_PLAYBACK_GUARDS_LOCAL).toEqual({
      disableStableVolume: false,
      disableAmbientMode: false,
      disableVoiceBoost: false,
      blockAutoDubbed: false,
      showGuardToast: true,
    });
  });
});

describe('MAIN-world & ISOLATED-world Playback Guards enforcement', () => {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };

  beforeEach(() => {
    document.body.textContent = '';
    document.getElementById(YTPP_AMBIENT_STYLE_ID)?.remove();
    store.clear();
    Object.defineProperty(window, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    document.body.textContent = '';
    document.getElementById(YTPP_AMBIENT_STYLE_ID)?.remove();
    store.clear();
  });

  it('enforces all 4 guards on #movie_player, injects ambient CSS, emits guard toast, and respects manual audio override', async () => {
    const autoDubTrack = { uB: { id: 'en.1', name: 'English (auto-dubbed)', xtags: 'acont=dubbed-auto' } };
    const originalTrack = { uB: { id: 'ja.4', name: 'Japanese (original)', xtags: 'acont=original' } };
    let activeTrack: unknown = autoDubTrack;

    const setDrcAudioEnabled = vi.fn();
    const setCinematicLightingEnabled = vi.fn();
    const setVoiceBoostEnabled = vi.fn();
    const setOption = vi.fn();
    const setAudioEffect = vi.fn();
    const setAudioTrack = vi.fn((t: unknown) => {
      activeTrack = t;
    });

    const player = document.createElement('div') as unknown as YouTubeMoviePlayerLike;
    player.id = 'movie_player';
    player.getVideoData = () => ({ video_id: 'abc12345678' });
    player.setDrcAudioEnabled = setDrcAudioEnabled;
    player.setCinematicLightingEnabled = setCinematicLightingEnabled;
    player.setVoiceBoostEnabled = setVoiceBoostEnabled;
    player.setOption = setOption;
    player.setAudioEffect = setAudioEffect;
    player.getAudioTrack = () => activeTrack;
    player.getAvailableAudioTracks = () => [autoDubTrack, originalTrack];
    player.setAudioTrack = setAudioTrack;
    document.body.appendChild(player);

    // Pre-seed bridge config with all 4 guards ON
    const cfg: QualityCodecBridgeConfig = {
      version: 1,
      quality: { ...DEFAULT_QUALITY_LOCK_SETTINGS },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...ALL_GUARDS_ON },
      resolvedTargetQuality: 'auto',
    };
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serializeBridgeConfig(cfg));

    const guardEvents: string[] = [];
    const onGuard = (e: Event) => {
      guardEvents.push(String((e as CustomEvent<unknown>).detail));
    };
    window.addEventListener(YTPP_GUARD_EVENT, onGuard);

    // Start ISOLATED controller too so it listens for guard toast events
    const isoCtrl = new QualityCodecController({
      quality: { ...DEFAULT_QUALITY_LOCK_SETTINGS },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...ALL_GUARDS_ON },
    });
    isoCtrl.start();

    const bridge = initMainWorldQualityCodecBridge({ forceReinit: true });

    // 1. Pre-boot localStorage + Ambient Mode CSS injected
    expect(store.get(YT_GUARD_STORAGE_KEYS.stableVolume)).toBeTruthy();
    expect(store.get(YT_GUARD_STORAGE_KEYS.ambientMode)).toBeTruthy();
    expect(store.get(YT_GUARD_STORAGE_KEYS.voiceBoost)).toBeTruthy();
    expect(document.getElementById(YTPP_AMBIENT_STYLE_ID)).not.toBeNull();

    // 2. Player API methods invoked for Stable Volume, Ambient Mode, Voice Boost
    expect(setDrcAudioEnabled).toHaveBeenCalledWith(false);
    expect(setOption).toHaveBeenCalledWith('drc', 'enabled', false);
    expect(setCinematicLightingEnabled).toHaveBeenCalledWith(false);
    expect(setVoiceBoostEnabled).toHaveBeenCalledWith(false);
    expect(setOption).toHaveBeenCalledWith('audio', 'voiceBoost', false);
    expect(setAudioEffect).toHaveBeenCalledWith('none');

    // 3. Auto-Dubbed track switched to Original + guard event & toast emitted
    expect(setAudioTrack).toHaveBeenCalledWith(originalTrack);
    expect(activeTrack).toBe(originalTrack);
    expect(guardEvents.length).toBe(1);
    expect(JSON.parse(guardEvents[0] ?? '{}')).toMatchObject({
      kind: 'auto-dubbed-switched',
      toTrackName: 'Japanese (original)',
    });
    expect(document.getElementById('ytpp-enhancer-toast-host')).not.toBeNull();

    // 4. Live media telemetry reflects forced original track & active guards
    const mediaInfo = await isoCtrl.queryMediaInfo(200);
    expect(mediaInfo?.audioTrackName).toBe('Japanese (original)');
    expect(mediaInfo?.audioTrackOriginalForced).toBe(true);
    expect(mediaInfo?.stableVolumeDisabled).toBe(true);
    expect(mediaInfo?.ambientModeDisabled).toBe(true);
    expect(mediaInfo?.voiceBoostDisabled).toBe(true);

    // 5. Respect manual audio selection inside `.ytp-settings-menu`
    const settingsMenu = document.createElement('div');
    settingsMenu.className = 'ytp-settings-menu';
    const titleEl = document.createElement('div');
    titleEl.className = 'ytp-panel-title';
    titleEl.textContent = 'Audio track';
    const trackItem = document.createElement('div');
    trackItem.className = 'ytp-menuitem';
    trackItem.setAttribute('role', 'menuitemradio');
    trackItem.textContent = 'English (auto-dubbed)';
    settingsMenu.appendChild(titleEl);
    settingsMenu.appendChild(trackItem);
    document.body.appendChild(settingsMenu);

    setAudioTrack.mockClear();
    trackItem.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    activeTrack = autoDubTrack;
    bridge.enforceGuardsNow();
    expect(setAudioTrack).not.toHaveBeenCalled();

    // 6. Disabling Ambient Mode guard removes `#ytpp-ambient-guard` style cleanly
    isoCtrl.updateConfig({
      quality: { ...DEFAULT_QUALITY_LOCK_SETTINGS },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...ALL_GUARDS_ON, disableAmbientMode: false },
    });
    expect(document.getElementById(YTPP_AMBIENT_STYLE_ID)).toBeNull();

    window.removeEventListener(YTPP_GUARD_EVENT, onGuard);
    isoCtrl.destroy();
    bridge.destroy();
  });

  it('hardens #movie_player with setDrcUserPreference(0), setVoiceBoostUserPreference(0), updateCinematicSettings no-op, ambient-mode-enabled MutationObserver, audioIsOriginal, and setAudioTrackById fallback', async () => {
    const drcCalls: Array<number | boolean> = [];
    const voiceCalls: Array<number | boolean> = [];
    const cinematicCalls: unknown[][] = [];
    let drcPref: unknown = 1;
    let voicePref: unknown = 1;

    const autoDub = { uB: { id: 'es.1', name: 'Spanish (auto-dubbed)', isAutoDubbed: true } };
    const origTrack = { g: { id: 'en.orig', name: 'English', audioIsOriginal: true } };
    let currentTrack: unknown = autoDub;

    const setAudioTrackById = vi.fn((id: string) => {
      if (id === 'en.orig') currentTrack = origTrack;
    });

    const player = document.createElement('div') as unknown as YouTubeMoviePlayerLike;
    player.id = 'movie_player';
    player.getVideoData = () => ({ video_id: 'hardened1234' });
    player.getDrcUserPreference = () => drcPref;
    player.setDrcUserPreference = (pref: number | boolean) => {
      drcCalls.push(pref);
      drcPref = pref;
    };
    player.getVoiceBoostUserPreference = () => voicePref;
    player.setVoiceBoostUserPreference = (pref: number | boolean) => {
      voiceCalls.push(pref);
      voicePref = pref;
    };
    player.updateCinematicSettings = (...args: unknown[]) => {
      cinematicCalls.push(args);
      return 'applied';
    };
    player.getAudioTrack = () => currentTrack;
    player.getAvailableAudioTracks = () => [autoDub, origTrack];
    // Omit setAudioTrack to verify setAudioTrackById fallback!
    player.setAudioTrackById = setAudioTrackById;
    document.body.appendChild(player);

    const watchFlexy = document.createElement('ytd-watch-flexy');
    watchFlexy.setAttribute('ambient-mode-enabled', '');
    document.body.appendChild(watchFlexy);

    const cfg: QualityCodecBridgeConfig = {
      version: 1,
      quality: { ...DEFAULT_QUALITY_LOCK_SETTINGS },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...ALL_GUARDS_ON },
      resolvedTargetQuality: 'auto',
    };
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serializeBridgeConfig(cfg));

    const bridge = initMainWorldQualityCodecBridge({ forceReinit: true });

    // 1. Initial enforcement called setDrcUserPreference(0) & setVoiceBoostUserPreference(0)
    expect(drcPref).toBe(0);
    expect(voicePref).toBe(0);

    // 2. Subsequent YouTube calls trying to re-enable DRC/VoiceBoost are coerced to 0!
    player.setDrcUserPreference?.(1);
    player.setVoiceBoostUserPreference?.(1);
    expect(drcCalls[drcCalls.length - 1]).toBe(0);
    expect(voiceCalls[voiceCalls.length - 1]).toBe(0);

    // 3. updateCinematicSettings is no-op while disableAmbientMode is true
    expect(player.updateCinematicSettings?.({ enabled: true })).toBeUndefined();
    expect(cinematicCalls).toHaveLength(0);

    // 4. ambient-mode-enabled attribute stripped immediately AND re-stripped by MutationObserver
    expect(watchFlexy.hasAttribute('ambient-mode-enabled')).toBe(false);
    watchFlexy.setAttribute('ambient-mode-enabled', '');
    await new Promise((r) => setTimeout(r, 10));
    expect(watchFlexy.hasAttribute('ambient-mode-enabled')).toBe(false);

    // 5. audioIsOriginal detected & setAudioTrackById fallback invoked
    expect(setAudioTrackById).toHaveBeenCalledWith('en.orig');
    expect(currentTrack).toBe(origTrack);

    bridge.destroy();
  });

  it('stays completely dormant (0 style tags, 0 localStorage writes, 0 player calls) when no bridge config or all guards OFF', () => {
    const setDrcUserPreference = vi.fn();
    const player = document.createElement('div') as unknown as YouTubeMoviePlayerLike;
    player.id = 'movie_player';
    player.setDrcUserPreference = setDrcUserPreference;
    document.body.appendChild(player);

    const bridge = initMainWorldQualityCodecBridge({ forceReinit: true });

    expect(document.getElementById(YTPP_AMBIENT_STYLE_ID)).toBeNull();
    expect(store.size).toBe(0);
    expect(setDrcUserPreference).not.toHaveBeenCalled();

    bridge.destroy();
  });

  it('hardens disableAutoplay in MAIN-world (yt-player-autonav + setAutonav(false) + setAutonavState(1)) and defaults toast timeout to 4000ms', () => {
    expect(DEFAULT_ENHANCER_TOAST_MS).toBe(4000);

    const setAutonav = vi.fn();
    const setAutonavState = vi.fn();
    const player = document.createElement('div') as unknown as YouTubeMoviePlayerLike;
    player.id = 'movie_player';
    player.setAutonav = setAutonav;
    player.setAutonavState = setAutonavState;
    document.body.appendChild(player);

    const cfg: QualityCodecBridgeConfig = {
      version: 1,
      quality: { ...DEFAULT_QUALITY_LOCK_SETTINGS },
      codec: { ...DEFAULT_CODEC_LOCK_SETTINGS },
      playbackGuards: { ...DEFAULT_PLAYBACK_GUARDS_LOCAL },
      disableAutoplay: true,
      resolvedTargetQuality: 'auto',
    };
    window.localStorage.setItem(YTPP_BRIDGE_STORAGE_KEY, serializeBridgeConfig(cfg));

    const bridge = initMainWorldQualityCodecBridge({ forceReinit: true });

    expect(store.get(YT_GUARD_STORAGE_KEYS.autonav)).toBeTruthy();
    expect(setAutonav).toHaveBeenCalledWith(false);
    expect(setAutonavState).toHaveBeenCalledWith(1);

    bridge.destroy();
  });
});
