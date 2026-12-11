import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SPONSORBLOCK_STATS } from '@shared/defaults';
import { SponsorBlockApiClient, generateAnonymousUserId } from '@features/sponsorblock/api';
import {
  SponsorBlockBackgroundHandler,
  type SponsorBlockBackgroundStore,
} from '@features/sponsorblock/background-handler';
import { createDefaultSponsorBlockSettings } from '@features/sponsorblock/categories';
import {
  SponsorBlockController,
  createBackgroundTransport,
  type SponsorBlockTransport,
} from '@features/sponsorblock/controller';
import { SponsorBlockOverlay } from '@features/sponsorblock/overlay';
import {
  ProgressBarRenderer,
  computeSegmentGeometry,
  resolveProgressBarTarget,
} from '@features/sponsorblock/progress-bar';
import { SponsorBlockSubmitUI } from '@features/sponsorblock/submit-ui';
import type {
  SponsorBlockSettings,
  SponsorBlockStats,
  SponsorSegment,
} from '@features/sponsorblock/types';

function makeSegment(overrides: Partial<SponsorSegment> = {}): SponsorSegment {
  return {
    UUID: 'ui_seg_12345678',
    category: 'sponsor',
    actionType: 'skip',
    segment: [30, 75],
    votes: 10,
    locked: 0,
    videoDuration: 300,
    ...overrides,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('ProgressBarRenderer (Shadow DOM)', () => {
  it('calculates segment geometry accurately and resolves single vs multi-chapter YouTube progress bars', () => {
    const geo = computeSegmentGeometry(makeSegment({ segment: [60, 120] }), 240);
    expect(geo).toEqual({
      UUID: 'ui_seg_12345678',
      leftPercent: 25,
      widthPercent: 25,
      isPoi: false,
    });

    const poiGeo = computeSegmentGeometry(
      makeSegment({ category: 'poi_highlight', actionType: 'poi', segment: [120, 120] }),
      240,
    );
    expect(poiGeo?.isPoi).toBe(true);
    expect(poiGeo?.leftPercent).toBe(50);

    // Multi-chapter layout prefers .ytp-chapters-container
    const player = document.createElement('div');
    const chapters = document.createElement('div');
    chapters.className = 'ytp-chapters-container';
    const c1 = document.createElement('div');
    c1.className = 'ytp-progress-list';
    const c2 = document.createElement('div');
    c2.className = 'ytp-progress-list';
    chapters.append(c1, c2);
    player.appendChild(chapters);

    expect(resolveProgressBarTarget(player)).toBe(chapters);
  });

  it('renders color-coded bars, POI markers, non-blocking pointer-events, and passive hover tooltips inside Shadow DOM', () => {
    const progressList = document.createElement('div');
    progressList.className = 'ytp-progress-list';
    vi.spyOn(progressList, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 5,
      width: 1000,
      height: 5,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    document.body.appendChild(progressList);

    const renderer = new ProgressBarRenderer();
    expect(renderer.mount(progressList)).toBe(true);

    const sponsor = makeSegment({ UUID: 'bar_sponsor_1', segment: [30, 75], category: 'sponsor' });
    const muteSeg = makeSegment({
      UUID: 'bar_mute_1111',
      segment: [90, 120],
      category: 'selfpromo',
      actionType: 'mute',
    });
    const poi = makeSegment({
      UUID: 'poi_marker_11',
      segment: [150, 150],
      category: 'poi_highlight',
      actionType: 'poi',
    });

    renderer.render([sponsor, muteSeg, poi], 300, createDefaultSponsorBlockSettings());

    const host = renderer.getHostElement();
    expect(host?.style.pointerEvents).toBe('none');

    const shadow = renderer.getShadowRoot();
    expect(shadow).not.toBeNull();

    // Verify strict non-blocking pointer-events & flush geometry below YouTube's scrubber handle
    const styleText = shadow?.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('pointer-events: none !important');
    expect(styleText).toContain('height: 100%');
    expect(styleText).toContain('border-radius: 0');
    expect(styleText).toContain('z-index: 34');

    const bars = shadow?.querySelectorAll('.ytpp-sb-segment');
    const pois = shadow?.querySelectorAll('.ytpp-sb-poi');
    expect(bars?.length).toBe(2);
    expect(pois?.length).toBe(1);

    // Passive mousemove over progress bar (at 15% = 45s, inside 30..75s) shows tooltip without blocking YouTube
    progressList.dispatchEvent(new MouseEvent('mousemove', { clientX: 150 }));
    const tooltip = shadow?.querySelector('.ytpp-sb-tooltip');
    expect(tooltip?.classList.contains('ytpp-sb-tooltip--visible')).toBe(true);
    expect(tooltip?.textContent).toContain('Sponsor');
    expect(tooltip?.textContent).toContain('0:30');
    expect(tooltip?.textContent).toContain('1:15');

    progressList.dispatchEvent(new MouseEvent('mouseleave'));
    expect(tooltip?.classList.contains('ytpp-sb-tooltip--visible')).toBe(false);

    renderer.unmount();
    expect(progressList.querySelector('[data-ytpp-sb-progress]')).toBeNull();
  });
});

describe('SponsorBlockOverlay (Shadow DOM)', () => {
  it('renders skip notice with unskip, upvote/downvote, and hover-pausing countdown', () => {
    vi.useFakeTimers();

    const player = document.createElement('div');
    document.body.appendChild(player);

    const onUnskip = vi.fn();
    const onVote = vi.fn();
    const overlay = new SponsorBlockOverlay({
      noticeDurationMs: 4000,
      callbacks: { onUnskip, onVote },
    });

    overlay.mount(player);
    overlay.showSkipNotice(makeSegment({ UUID: 'notice_123456', segment: [10, 52] }), 42);

    const shadow = overlay.getShadowRoot();
    const styleText = shadow?.querySelector('style')?.textContent ?? '';
    expect(styleText).toContain('#000000');
    expect(styleText).toContain('#262626');
    expect(styleText).toContain('#d71921');
    expect(styleText).toContain('999px');
    expect(styleText).toContain('pointer-events: none !important');
    expect(styleText).not.toMatch(/gradient/i);

    const pill = shadow?.querySelector('[data-notice-type="skip"]') as HTMLElement | null;
    expect(pill).not.toBeNull();
    expect(pill?.textContent).toContain('Skipped Sponsor (0:42)');

    // Pause countdown on hover
    vi.advanceTimersByTime(2000);
    pill?.dispatchEvent(new MouseEvent('mouseenter'));
    expect(overlay.isCountdownPaused()).toBe(true);

    // Even after 10 seconds hovered, notice stays open
    vi.advanceTimersByTime(10_000);
    expect(shadow?.querySelector('[data-notice-type="skip"]')).not.toBeNull();

    // Upvote button triggers callback
    const upvoteBtn = shadow?.querySelector('[data-action="upvote"]') as HTMLButtonElement;
    upvoteBtn.click();
    expect(onVote).toHaveBeenCalledWith('notice_123456', 1);
    expect(upvoteBtn.classList.contains('ytpp-sb-btn--voted-up')).toBe(true);

    // Unskip triggers callback and closes toast
    const unskipBtn = shadow?.querySelector('[data-action="unskip"]') as HTMLButtonElement;
    unskipBtn.click();
    expect(onUnskip).toHaveBeenCalledWith('notice_123456');
    expect(shadow?.querySelector('[data-notice-type="skip"]')).toBeNull();

    // Test auto-dismiss after mouseleave
    overlay.showSkipNotice(makeSegment({ UUID: 'notice_auto_1' }), 15);
    const pill2 = shadow?.querySelector('[data-notice-type="skip"]') as HTMLElement;
    vi.advanceTimersByTime(1000);
    pill2.dispatchEvent(new MouseEvent('mouseenter'));
    vi.advanceTimersByTime(5000);
    pill2.dispatchEvent(new MouseEvent('mouseleave'));
    expect(overlay.isCountdownPaused()).toBe(false);
    vi.advanceTimersByTime(3500);
    expect(shadow?.querySelector('[data-notice-type="skip"]')).toBeNull();

    overlay.unmount();
  });

  it('renders manual-skip prompt, jump-to-highlight prompt, and full-video label badge', () => {
    const player = document.createElement('div');
    const titleH1 = document.createElement('h1');
    titleH1.textContent = 'Sample Video Title';
    document.body.append(player, titleH1);

    const onManualSkip = vi.fn();
    const onJumpToHighlight = vi.fn();

    const overlay = new SponsorBlockOverlay({
      callbacks: { onManualSkip, onJumpToHighlight },
    });
    overlay.mount(player);

    overlay.setManualSkipSegment(
      makeSegment({ UUID: 'manual_123456', category: 'intro', segment: [0, 18] }),
    );
    const shadow = overlay.getShadowRoot();
    const manualBtn = shadow?.querySelector('[data-action="manual-skip"]') as HTMLButtonElement;
    expect(manualBtn?.textContent).toContain('Skip Intro');
    manualBtn.click();
    expect(onManualSkip).toHaveBeenCalledWith('manual_123456');

    overlay.setHighlightSegment(
      makeSegment({
        UUID: 'hl_12345678',
        category: 'poi_highlight',
        actionType: 'poi',
        segment: [134, 134],
      }),
    );
    const jumpBtn = shadow?.querySelector('[data-action="jump-highlight"]') as HTMLButtonElement;
    expect(jumpBtn?.textContent).toContain('2:14');
    jumpBtn.click();
    expect(onJumpToHighlight).toHaveBeenCalledTimes(1);

    overlay.setFullVideoLabels(
      [{ UUID: 'full_123456', category: 'exclusive_access', votes: 5, locked: 0 }],
      titleH1,
    );
    const labelShadow = overlay.getFullLabelShadowRoot();
    expect(labelShadow?.textContent).toContain('Entire video: Exclusive Access');

    overlay.unmount();
  });
});

describe('SponsorBlockSubmitUI (Shadow DOM Drawer)', () => {
  it('captures current playback times, validates timestamps, previews, and submits segments', async () => {
    let currentTime = 15.5;
    const seekTo = vi.fn((t: number) => {
      currentTime = t;
    });
    const onSubmit = vi.fn(async () => ({ ok: true as const, data: [] }));

    const ui = new SponsorBlockSubmitUI({
      getCurrentTime: () => currentTime,
      getVideoDuration: () => 240,
      seekTo,
      onSubmit,
    });

    ui.open(document.body);
    expect(ui.isOpen()).toBe(true);

    const shadow = ui.getShadowRoot()!;
    const drawerStyles = shadow.querySelector('style')?.textContent ?? '';
    expect(drawerStyles).toContain('#000000');
    expect(drawerStyles).toContain('#111111');
    expect(drawerStyles).toContain('#262626');
    expect(drawerStyles).toContain('#d71921');
    expect(drawerStyles).toContain('border-radius: 20px');
    expect(drawerStyles).toContain('border-radius: 999px');
    expect(drawerStyles).toContain('pointer-events: none !important');
    expect(drawerStyles).not.toMatch(/gradient/i);
    expect(shadow.querySelector('.ytpp-sb-heading-dot')).not.toBeNull();

    const startInput = shadow.querySelector('[data-field="start"]') as HTMLInputElement;
    const endInput = shadow.querySelector('[data-field="end"]') as HTMLInputElement;
    const setEndBtn = shadow.querySelector('[data-action="set-end"]') as HTMLButtonElement;
    const previewBtn = shadow.querySelector('[data-action="preview"]') as HTMLButtonElement;
    const submitBtn = shadow.querySelector('[data-action="submit"]') as HTMLButtonElement;

    expect(startInput.value).toBe('0:15.50');

    // Capture end time from playback clock
    currentTime = 48.25;
    setEndBtn.click();
    expect(endInput.value).toBe('0:48.25');

    // Preview seeks to start - 2s
    previewBtn.click();
    expect(seekTo).toHaveBeenCalledWith(13.5);

    // Submit valid segment
    submitBtn.click();
    await vi.waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit).toHaveBeenCalledWith({
      segment: [15.5, 48.25],
      category: 'sponsor',
      actionType: 'skip',
    });

    // Invalid timestamp shows validation error without submitting
    endInput.value = '0:10';
    submitBtn.click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(shadow.querySelector('.ytpp-sb-status--error')?.textContent).toMatch(
      /greater than start/i,
    );

    ui.close();
    expect(ui.isOpen()).toBe(false);
  });
});

describe('SponsorBlockBackgroundHandler', () => {
  it('handles shared-cache fetches, auto-generates userId, and persists stats across messages', async () => {
    let settings: SponsorBlockSettings = createDefaultSponsorBlockSettings('');
    let stats: SponsorBlockStats = { ...DEFAULT_SPONSORBLOCK_STATS, byCategory: {} };

    const store: SponsorBlockBackgroundStore = {
      async getSettings() {
        return settings;
      },
      async saveUserId(userId: string) {
        settings = { ...settings, userId };
      },
      async getStats() {
        return stats;
      },
      async saveStats(next: SponsorBlockStats) {
        stats = next;
      },
    };

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/skipSegments/')) {
        return new Response(
          JSON.stringify([
            {
              videoID: 'bgTestVid01',
              segments: [makeSegment({ UUID: 'cafebabe12345678' })],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/voteOnSponsorTime') && init?.method === 'POST') {
        return new Response('OK', { status: 200 });
      }
      return new Response('OK', { status: 200 });
    });

    const api = new SponsorBlockApiClient({ fetchImpl: mockFetch });
    const handler = new SponsorBlockBackgroundHandler({ apiClient: api, store });

    expect(handler.isSponsorBlockMessage({ type: 'SB_FETCH_SEGMENTS', videoId: 'bgTestVid01' })).toBe(
      true,
    );
    expect(handler.isSponsorBlockMessage({ type: 'SETTINGS_GET' })).toBe(false);

    // Fetch twice -> second call hits shared background cache
    const res1 = await handler.handleMessage({ type: 'SB_FETCH_SEGMENTS', videoId: 'bgTestVid01' });
    const res2 = await handler.handleMessage({ type: 'SB_FETCH_SEGMENTS', videoId: 'bgTestVid01' });
    expect(res1.ok && res1.data).toHaveLength(1);
    expect(res2.ok && res2.data).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Vote auto-generates anonymous userId and increments votesCast
    const voteRes = await handler.handleMessage({
      type: 'SB_VOTE_SEGMENT',
      uuid: 'cafebabe12345678',
      voteType: 1,
    });
    expect(voteRes).toEqual({ ok: true, data: { ok: true } });
    expect(settings.userId).toHaveLength(36);
    expect(stats.votesCast).toBe(1);

    // Record skip updates stats & category breakdown
    const skipRes = await handler.handleMessage({
      type: 'SB_RECORD_SKIP',
      category: 'sponsor',
      savedSec: 32.5,
    });
    expect(skipRes.ok).toBe(true);
    if (skipRes.ok) {
      expect(skipRes.data.segmentsSkipped).toBe(1);
      expect(skipRes.data.timeSavedSec).toBe(32.5);
      expect(skipRes.data.byCategory.sponsor).toBe(1);
    }

    // Clear cache
    const clearRes = await handler.handleMessage({ type: 'SB_CLEAR_CACHE' });
    expect(clearRes).toEqual({ ok: true, data: { ok: true } });
    expect(api.cache.getStats().size).toBe(0);
    expect(generateAnonymousUserId()).toHaveLength(36);
  });
});

describe('SponsorBlockController', () => {
  it('fetches segments immediately when SponsorBlock is re-enabled on an already open video', async () => {
    const player = document.createElement('div');
    const progressList = document.createElement('div');
    progressList.className = 'ytp-progress-list';
    player.appendChild(progressList);
    document.body.appendChild(player);

    const video = document.createElement('video');
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    Object.defineProperty(video, 'currentTime', { value: 0, writable: true, configurable: true });
    Object.defineProperty(video, 'paused', { value: true, configurable: true });

    const seg = makeSegment({ UUID: 'aabbccdd11223344', segment: [20, 50] });
    const getSegments = vi.fn<SponsorBlockTransport['getSegments']>(async () => ({
      ok: true,
      data: [seg],
    }));

    const transport: SponsorBlockTransport = {
      getSegments,
      submitSegments: vi.fn(async () => ({ ok: true as const, data: [] })),
      voteOnSegment: vi.fn(async () => ({ ok: true as const, data: true as const })),
      markSegmentViewed: vi.fn(async () => ({ ok: true as const, data: true })),
    };

    const disabledSettings = { ...createDefaultSponsorBlockSettings(), enabled: false };
    const controller = new SponsorBlockController({
      settings: disabledSettings,
      transport,
    });

    await controller.loadVideo({
      videoId: 'reEnableVid',
      video,
      playerRoot: player,
    });

    // Strict zero-footprint while disabled: 0 fetches, 0 Shadow DOM hosts, 0 timers
    expect(getSegments).not.toHaveBeenCalled();
    expect(player.querySelector('[data-ytpp-sb-overlay]')).toBeNull();
    expect(player.querySelector('[data-ytpp-sb-progress]')).toBeNull();
    expect(controller.engine.isPolling()).toBe(false);

    // Toggling enabled: true on the already-open video mounts overlays, fetches segments, and renders progress bar
    controller.updateSettings({ ...disabledSettings, enabled: true });
    await vi.waitFor(() => {
      expect(getSegments).toHaveBeenCalledTimes(1);
    });
    expect(controller.engine.getVisibleSegments()).toHaveLength(1);
    expect(
      controller.progressBar.getShadowRoot()?.querySelectorAll('.ytpp-sb-segment').length,
    ).toBe(1);
    expect(controller.overlay.getHostElement()?.style.pointerEvents).toBe('none');

    // Toggling enabled: false live removes all injected Shadow DOM hosts cleanly
    controller.updateSettings({ ...disabledSettings, enabled: false });
    expect(player.querySelector('[data-ytpp-sb-overlay]')).toBeNull();
    expect(player.querySelector('[data-ytpp-sb-progress]')).toBeNull();
    expect(controller.engine.isPolling()).toBe(false);

    controller.destroy();
  });

  it('createBackgroundTransport.recordSkip sends only SB_RECORD_SKIP (no duplicate history skip message)', async () => {
    const sendMessageSpy = vi.fn(async () => ({ ok: true, data: {} }));
    const prevBrowser = (globalThis as Record<string, unknown>).browser;
    (globalThis as Record<string, unknown>).browser = {
      runtime: { sendMessage: sendMessageSpy },
    };

    try {
      const transport = createBackgroundTransport();
      await transport.recordSkip?.('sponsor', 24.5);

      expect(sendMessageSpy).toHaveBeenCalledTimes(1);
      expect(sendMessageSpy).toHaveBeenCalledWith({
        type: 'SB_RECORD_SKIP',
        category: 'sponsor',
        savedSec: 24.5,
      });
    } finally {
      (globalThis as Record<string, unknown>).browser = prevBrowser;
    }
  });
});

describe('Security Policy Audit (src/features/sponsorblock)', () => {
  it('contains ZERO innerHTML, outerHTML, insertAdjacentHTML, eval, or new Function calls', () => {
    const dir = resolve(process.cwd(), 'src/features/sponsorblock');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(0);

    const forbidden = [
      /\.\s*innerHTML\b/,
      /\.\s*outerHTML\b/,
      /\.\s*insertAdjacentHTML\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
    ];

    for (const file of files) {
      const content = readFileSync(join(dir, file), 'utf8');
      for (const pattern of forbidden) {
        expect(content, `${file} must not match ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
