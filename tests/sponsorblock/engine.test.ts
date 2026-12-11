import { describe, expect, it, vi } from 'vitest';
import { createDefaultSponsorBlockSettings } from '@features/sponsorblock/categories';
import {
  SponsorBlockEngine,
  findActiveSegment,
  isChannelWhitelisted,
} from '@features/sponsorblock/engine';
import type { SponsorSegment } from '@features/sponsorblock/types';

function makeEnabledSettings() {
  return {
    ...createDefaultSponsorBlockSettings(),
    enabled: true,
  };
}

function makeSegment(overrides: Partial<SponsorSegment> = {}): SponsorSegment {
  return {
    UUID: 'seg_default_1234',
    category: 'sponsor',
    actionType: 'skip',
    segment: [10, 30],
    votes: 5,
    locked: 0,
    videoDuration: 180,
    ...overrides,
  };
}

function createMockVideo(initial: { currentTime?: number; duration?: number; muted?: boolean; paused?: boolean } = {}) {
  const video = document.createElement('video');
  let currentTime = initial.currentTime ?? 0;
  let duration = initial.duration ?? 180;
  let muted = initial.muted ?? false;
  let paused = initial.paused ?? false;

  Object.defineProperties(video, {
    currentTime: {
      get: () => currentTime,
      set: (v: number) => {
        currentTime = v;
      },
      configurable: true,
    },
    duration: {
      get: () => duration,
      set: (v: number) => {
        duration = v;
      },
      configurable: true,
    },
    muted: {
      get: () => muted,
      set: (v: boolean) => {
        muted = v;
      },
      configurable: true,
    },
    paused: {
      get: () => paused,
      set: (v: boolean) => {
        paused = v;
      },
      configurable: true,
    },
    ended: {
      get: () => false,
      configurable: true,
    },
  });

  return {
    video,
    setTime(t: number) {
      currentTime = t;
      video.dispatchEvent(new Event('timeupdate'));
    },
    userSeek(t: number) {
      currentTime = t;
      video.dispatchEvent(new Event('seeking'));
      video.dispatchEvent(new Event('timeupdate'));
    },
    setPaused(val: boolean) {
      paused = val;
      video.dispatchEvent(new Event(val ? 'pause' : 'play'));
    },
  };
}

describe('SponsorBlockEngine helpers', () => {
  it('finds active segment using binary search across sorted & overlapping segments', () => {
    const segs = [
      makeSegment({ UUID: 's1_12345678', segment: [10, 20] }),
      makeSegment({ UUID: 's2_12345678', segment: [50, 80] }),
      makeSegment({ UUID: 's3_12345678', segment: [60, 70] }),
      makeSegment({ UUID: 's4_12345678', segment: [100, 120] }),
    ];

    expect(findActiveSegment(segs, 5)).toBeNull();
    expect(findActiveSegment(segs, 10.5)?.UUID).toBe('s1_12345678');
    expect(findActiveSegment(segs, 25)).toBeNull();
    expect(findActiveSegment(segs, 65)?.UUID).toBe('s2_12345678');
    expect(findActiveSegment(segs, 110)?.UUID).toBe('s4_12345678');
    expect(findActiveSegment(segs, 125)).toBeNull();
  });

  it('matches whitelisted channels by ID, handle (with or without @), or name case-insensitively', () => {
    expect(
      isChannelWhitelisted({ channelId: 'UC12345', channelHandle: '@Creator' }, ['uc12345']),
    ).toBe(true);
    expect(
      isChannelWhitelisted({ channelHandle: '@Creator' }, ['creator']),
    ).toBe(true);
    expect(
      isChannelWhitelisted({ channelHandle: 'creator' }, ['@Creator']),
    ).toBe(true);
    expect(
      isChannelWhitelisted({ channelId: 'UC99999', channelHandle: '@Other' }, ['UC12345']),
    ).toBe(false);
  });
});

describe('SponsorBlockEngine state machine', () => {
  it('auto-skips eligible segments, records time saved, and prevents infinite re-skip after unskip or manual seek back', () => {
    const onSegmentSkipped = vi.fn();
    const onUnskipped = vi.fn();
    const { video, setTime, userSeek } = createMockVideo({ paused: true });

    const engine = new SponsorBlockEngine({
      settings: makeEnabledSettings(),
      callbacks: { onSegmentSkipped, onUnskipped },
    });

    engine.attach(video);
    engine.setVideoSegments('vid_skip_01', [
      makeSegment({ UUID: 'sponsor_111111', segment: [10, 42], category: 'sponsor' }),
    ]);

    setTime(12);
    expect(video.currentTime).toBe(42);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(1);
    expect(onSegmentSkipped.mock.calls[0]?.[0]?.skippedSeconds).toBeCloseTo(30, 1);

    // Clicking unskip seeks back to 10 and must NOT auto-skip again
    expect(engine.unskip('sponsor_111111')).toBe(true);
    expect(video.currentTime).toBe(10);
    expect(onUnskipped).toHaveBeenCalledTimes(1);

    setTime(15);
    expect(video.currentTime).toBe(15);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(1);

    // Switching to a new video resets unskipped set; test manual seek back anti-loop
    engine.setVideoSegments('vid_skip_02', [
      makeSegment({ UUID: 'sponsor_222222', segment: [20, 50], category: 'sponsor' }),
    ]);
    setTime(21);
    expect(video.currentTime).toBe(50);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(2);

    // User manually seeks back inside [20, 50] -> must not bounce back to 50
    userSeek(25);
    expect(video.currentTime).toBe(25);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(2);

    engine.detach();
  });

  it('respects per-category policies (manual-skip, show-only, ignore), minSegmentDurationSec, and minVotes/locked', () => {
    const onManualSkipAvailable = vi.fn();
    const onSegmentSkipped = vi.fn();
    const { video, setTime } = createMockVideo({ paused: true });

    const settings = makeEnabledSettings();
    settings.minSegmentDurationSec = 2;
    settings.minVotes = 0;
    settings.categoryPolicies.intro = 'manual-skip';
    settings.categoryPolicies.filler = 'show-only';
    settings.categoryPolicies.outro = 'ignore';

    const engine = new SponsorBlockEngine({
      settings,
      callbacks: { onManualSkipAvailable, onSegmentSkipped },
    });

    engine.attach(video);
    engine.setVideoSegments('vid_policy_1', [
      // Too short (< 2s) -> filtered out
      makeSegment({ UUID: 'short_111111', segment: [1, 2], category: 'sponsor' }),
      // Negative votes & unlocked -> filtered out
      makeSegment({ UUID: 'downvoted_11', segment: [5, 10], votes: -3, locked: 0 }),
      // Negative votes BUT locked -> kept!
      makeSegment({ UUID: 'locked_11111', segment: [12, 20], votes: -3, locked: 1 }),
      // Manual skip
      makeSegment({ UUID: 'intro_111111', segment: [30, 45], category: 'intro' }),
      // Show only
      makeSegment({ UUID: 'filler_11111', segment: [50, 60], category: 'filler' }),
      // Ignored
      makeSegment({ UUID: 'outro_111111', segment: [70, 90], category: 'outro' }),
    ]);

    const visibleIds = engine.getVisibleSegments().map((s) => s.UUID);
    expect(visibleIds).toEqual(['locked_11111', 'intro_111111', 'filler_11111']);

    // Locked sponsor auto-skips
    setTime(13);
    expect(video.currentTime).toBe(20);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(1);

    // Intro triggers manual skip prompt instead of auto-skipping
    setTime(35);
    expect(video.currentTime).toBe(35);
    expect(onManualSkipAvailable).toHaveBeenLastCalledWith(
      expect.objectContaining({ UUID: 'intro_111111' }),
    );
    expect(engine.skipSegmentManually('intro_111111')).toBe(true);
    expect(video.currentTime).toBe(45);
    expect(onSegmentSkipped).toHaveBeenCalledTimes(2);

    // Filler (show-only) does neither
    setTime(55);
    expect(video.currentTime).toBe(55);

    engine.detach();
  });

  it('auto-mutes on mute segments and restores exact prior video.muted state on exit or video switch', () => {
    const onMuteStateChange = vi.fn();
    const { video, setTime } = createMockVideo({ paused: true, muted: false });

    const engine = new SponsorBlockEngine({
      settings: makeEnabledSettings(),
      callbacks: { onMuteStateChange },
    });

    engine.attach(video);
    engine.setVideoSegments('vid_mute_01', [
      makeSegment({
        UUID: 'mute_1111111',
        category: 'sponsor',
        actionType: 'mute',
        segment: [20, 40],
      }),
    ]);

    // Enter mute segment when initially unmuted
    setTime(25);
    expect(video.muted).toBe(true);
    expect(engine.isMutedByEngine()).toBe(true);

    // Exit mute segment -> restores unmuted (false)
    setTime(45);
    expect(video.muted).toBe(false);
    expect(engine.isMutedByEngine()).toBe(false);

    // Enter mute segment when user had ALREADY muted video -> must restore true on exit!
    video.muted = true;
    setTime(25);
    expect(video.muted).toBe(true);
    setTime(45);
    expect(video.muted).toBe(true);

    // Enter mute segment while unmuted, then switch videos -> must restore unmuted!
    video.muted = false;
    setTime(25);
    expect(video.muted).toBe(true);
    engine.setVideoSegments('vid_mute_02', []);
    expect(video.muted).toBe(false);
    expect(engine.isMutedByEngine()).toBe(false);

    engine.detach();
  });

  it('bypasses skipping and restores mute immediately when channel is whitelisted', () => {
    const { video, setTime } = createMockVideo({ paused: true, muted: false });
    const settings = makeEnabledSettings();
    settings.whitelistedChannels = ['@FavoriteCreator'];

    const engine = new SponsorBlockEngine({ settings });
    engine.attach(video);
    engine.setVideoSegments(
      'vid_wl_01',
      [
        makeSegment({ UUID: 'sp_11111111', segment: [10, 30], actionType: 'skip' }),
        makeSegment({ UUID: 'mt_11111111', segment: [40, 60], actionType: 'mute' }),
      ],
      { channelHandle: '@FavoriteCreator' },
    );

    expect(engine.isWhitelisted()).toBe(true);
    setTime(15);
    expect(video.currentTime).toBe(15);
    setTime(45);
    expect(video.muted).toBe(false);

    // Now switch to non-whitelisted channel -> mute engages, then whitelisting mid-segment restores it
    engine.setChannel({ channelHandle: '@OtherChannel' });
    expect(video.muted).toBe(true);
    engine.setChannel({ channelHandle: '@FavoriteCreator' });
    expect(video.muted).toBe(false);

    engine.detach();
  });

  it('emits full-video labels and supports POI highlight jump', () => {
    const onFullVideoLabelsChange = vi.fn();
    const onHighlightChange = vi.fn();
    const { video } = createMockVideo({ paused: true });

    const engine = new SponsorBlockEngine({
      settings: makeEnabledSettings(),
      callbacks: { onFullVideoLabelsChange, onHighlightChange },
    });

    engine.attach(video);
    engine.setVideoSegments('vid_meta_01', [
      makeSegment({
        UUID: 'full_1111111',
        category: 'exclusive_access',
        actionType: 'full',
        segment: [0, 0],
      }),
      makeSegment({
        UUID: 'poi_11111111',
        category: 'poi_highlight',
        actionType: 'poi',
        segment: [92.5, 92.5],
      }),
    ]);

    expect(engine.getFullVideoLabels()).toHaveLength(1);
    expect(engine.getFullVideoLabels()[0]?.category).toBe('exclusive_access');
    expect(onFullVideoLabelsChange).toHaveBeenCalled();

    expect(engine.getHighlightSegment()?.UUID).toBe('poi_11111111');
    expect(onHighlightChange).toHaveBeenCalled();
    expect(engine.jumpToHighlight()).toBe(true);
    expect(video.currentTime).toBe(92.5);

    engine.detach();
  });

  it('runs polling timer ONLY while playing and active skip/mute segments exist', () => {
    const { video, setPaused } = createMockVideo({ paused: false });
    const engine = new SponsorBlockEngine({ settings: makeEnabledSettings() });

    engine.attach(video);
    // No segments yet -> not polling
    expect(engine.isPolling()).toBe(false);

    // Load skip segment while playing -> starts polling
    engine.setVideoSegments('vid_poll_01', [makeSegment()]);
    expect(engine.isPolling()).toBe(true);

    // Pause -> stops polling
    setPaused(true);
    expect(engine.isPolling()).toBe(false);

    // Resume -> restarts polling
    setPaused(false);
    expect(engine.isPolling()).toBe(true);

    engine.detach();
    expect(engine.isPolling()).toBe(false);
  });
});
