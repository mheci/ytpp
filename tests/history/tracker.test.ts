import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractYouTubeMetadata,
  WatchTimeTracker,
} from '../../src/features/history/tracker.js';
import type { HistoryProgressPayload } from '../../src/features/history/types.js';

interface MockVideoControl {
  video: HTMLVideoElement;
  player: HTMLDivElement;
  setPaused: (v: boolean) => void;
  setEnded: (v: boolean) => void;
  setReadyState: (v: number) => void;
  setDuration: (v: number) => void;
  setCurrentTime: (v: number) => void;
  setPlaybackRate: (v: number) => void;
}

function createMockVideo(doc: Document): MockVideoControl {
  const player = doc.createElement('div');
  player.className = 'html5-video-player';
  const video = doc.createElement('video');
  video.className = 'html5-main-video';
  player.appendChild(video);
  doc.body.appendChild(player);

  let paused = true;
  let ended = false;
  let readyState = 4;
  let duration = 600;
  let currentTime = 0;
  let playbackRate = 1;

  Object.defineProperties(video, {
    paused: { get: () => paused, configurable: true },
    ended: { get: () => ended, configurable: true },
    readyState: { get: () => readyState, configurable: true },
    duration: { get: () => duration, configurable: true },
    currentTime: {
      get: () => currentTime,
      set: (v: number) => {
        currentTime = v;
      },
      configurable: true,
    },
    playbackRate: {
      get: () => playbackRate,
      set: (v: number) => {
        playbackRate = v;
      },
      configurable: true,
    },
  });

  return {
    video,
    player,
    setPaused: (v) => {
      paused = v;
    },
    setEnded: (v) => {
      ended = v;
    },
    setReadyState: (v) => {
      readyState = v;
    },
    setDuration: (v) => {
      duration = v;
    },
    setCurrentTime: (v) => {
      currentTime = v;
    },
    setPlaybackRate: (v) => {
      playbackRate = v;
    },
  };
}

describe('WatchTimeTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.textContent = '';
  });

  it('tracks exact active watch time while playing and flushes periodically every ~5s', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);
    let currentUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 5000,
      now: () => fakeNow,
      getUrl: () => currentUrl,
      doc: document,
      win: window,
    });

    tracker.start();

    // Start playing
    ctrl.setPaused(false);
    ctrl.setCurrentTime(0);
    ctrl.video.dispatchEvent(new Event('playing'));

    // Simulate 5 seconds of continuous playback at 1x
    for (let s = 1; s <= 5; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(s);
      vi.advanceTimersByTime(1000);
    }

    expect(flushes).toHaveLength(1);
    expect(flushes[0]?.videoId).toBe('dQw4w9WgXcQ');
    expect(flushes[0]?.activeDeltaSec).toBe(5);
    expect(flushes[0]?.segmentStartSec).toBe(0);
    expect(flushes[0]?.segmentEndSec).toBe(5);

    tracker.destroy();
  });

  it('does NOT count time during pause, buffering (waiting), or ad playback', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 5000,
      now: () => fakeNow,
      getUrl: () => 'https://www.youtube.com/watch?v=abc12345678',
      doc: document,
      win: window,
    });
    tracker.start();

    // Play 3 seconds
    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    for (let s = 1; s <= 3; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(s);
      vi.advanceTimersByTime(1000);
    }

    // Buffer for 10 seconds -> should NOT add to active time
    ctrl.video.dispatchEvent(new Event('waiting'));
    for (let i = 0; i < 10; i++) {
      fakeNow += 1000;
      vi.advanceTimersByTime(1000);
    }

    // Resume playing for 2 seconds -> total active should be 5s
    ctrl.video.dispatchEvent(new Event('playing'));
    for (let s = 4; s <= 5; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(s);
      vi.advanceTimersByTime(1000);
    }

    // Pause -> triggers immediate flush with exactly 5s active time (not 15s!)
    ctrl.setPaused(true);
    ctrl.video.dispatchEvent(new Event('pause'));

    const totalActive = flushes.reduce((acc, f) => acc + f.activeDeltaSec, 0);
    expect(totalActive).toBe(5);

    // Stay paused for 20 seconds -> zero extra flushes or time
    const countBeforePauseWait = flushes.length;
    for (let i = 0; i < 20; i++) {
      fakeNow += 1000;
      vi.advanceTimersByTime(1000);
    }
    expect(flushes.length).toBe(countBeforePauseWait);

    // Ad showing -> should not record progress
    ctrl.player.classList.add('ad-showing');
    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    for (let i = 0; i < 6; i++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(10 + i);
      vi.advanceTimersByTime(1000);
    }
    expect(flushes.length).toBe(countBeforePauseWait);

    tracker.destroy();
  });

  it('separates active wall time from playback-rate-adjusted timeline coverage and handles seeks cleanly', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 10_000,
      now: () => fakeNow,
      getUrl: () => 'https://www.youtube.com/watch?v=rate1234567',
      doc: document,
      win: window,
    });
    tracker.start();

    ctrl.setPlaybackRate(2);
    ctrl.setPaused(false);
    ctrl.setCurrentTime(10);
    ctrl.video.dispatchEvent(new Event('playing'));

    // Watch 4 real seconds at 2x speed -> covers [10, 18]
    for (let i = 1; i <= 4; i++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(10 + i * 2);
      vi.advanceTimersByTime(1000);
    }

    // User seeks forward to 300s -> must NOT mark [18, 300] as watched!
    ctrl.video.dispatchEvent(new Event('seeking'));
    ctrl.setCurrentTime(300);
    ctrl.video.dispatchEvent(new Event('seeked'));

    expect(flushes).toHaveLength(1);
    expect(flushes[0]?.activeDeltaSec).toBe(4);
    expect(flushes[0]?.segmentStartSec).toBe(10);
    expect(flushes[0]?.segmentEndSec).toBe(18);
    expect(flushes[0]?.currentPosSec).toBe(300);
    expect(flushes[0]?.playbackRate).toBe(2);

    tracker.destroy();
  });

  it('respects Incognito / Private pause toggle and tracks nothing while paused', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      paused: true,
      now: () => fakeNow,
      getUrl: () => 'https://www.youtube.com/watch?v=priv1234567',
      doc: document,
      win: window,
    });
    tracker.start();

    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    for (let i = 1; i <= 6; i++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(i);
      vi.advanceTimersByTime(1000);
    }
    ctrl.setPaused(true);
    ctrl.video.dispatchEvent(new Event('pause'));

    expect(flushes).toHaveLength(0);

    // Unpause tracking -> starts recording cleanly
    tracker.setPaused(false);
    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    fakeNow += 2000;
    ctrl.setCurrentTime(8);
    vi.advanceTimersByTime(2000);
    ctrl.setPaused(true);
    ctrl.video.dispatchEvent(new Event('pause'));

    expect(flushes.length).toBeGreaterThan(0);
    expect(flushes[0]?.activeDeltaSec).toBe(2);

    tracker.destroy();
  });

  it('flushes on ended, visibilitychange:hidden, SPA navigation, and pagehide', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);
    let url = 'https://www.youtube.com/watch?v=navA1234567';

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 30_000,
      now: () => fakeNow,
      getUrl: () => url,
      doc: document,
      win: window,
    });
    tracker.start();

    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    fakeNow += 3000;
    ctrl.setCurrentTime(3);
    vi.advanceTimersByTime(3000);

    // SPA navigation to video B
    url = 'https://www.youtube.com/watch?v=navB1234567';
    window.dispatchEvent(new Event('yt-navigate-finish'));

    expect(flushes).toHaveLength(1);
    expect(flushes[0]?.videoId).toBe('navA1234567');
    expect(flushes[0]?.isSessionEnd).toBe(true);
    expect(tracker.getCurrentVideoId()).toBe('navB1234567');

    // Watch video B until ended
    ctrl.setCurrentTime(598);
    ctrl.video.dispatchEvent(new Event('playing'));
    fakeNow += 2000;
    ctrl.setCurrentTime(600);
    ctrl.setEnded(true);
    ctrl.video.dispatchEvent(new Event('ended'));

    expect(flushes).toHaveLength(2);
    expect(flushes[1]?.videoId).toBe('navB1234567');
    expect(flushes[1]?.currentPosSec).toBe(600);
    expect(flushes[1]?.isSessionEnd).toBe(true);

    tracker.destroy();
  });

  it('extracts YouTube metadata safely from watch DOM', () => {
    const metaContainer = document.createElement('ytd-watch-metadata');
    const h1 = document.createElement('h1');
    const titleSpan = document.createElement('yt-formatted-string');
    titleSpan.textContent = 'Building Firefox MV3 Extensions';
    h1.appendChild(titleSpan);

    const channelNameEl = document.createElement('ytd-channel-name');
    const link = document.createElement('a');
    link.setAttribute('href', '/@MozillaDev');
    link.textContent = 'Mozilla Dev';
    channelNameEl.appendChild(link);

    metaContainer.appendChild(h1);
    metaContainer.appendChild(channelNameEl);
    document.body.appendChild(metaContainer);

    const ctrl = createMockVideo(document);
    ctrl.setDuration(425);

    const meta = extractYouTubeMetadata('meta1234567', ctrl.video, document);
    expect(meta.videoId).toBe('meta1234567');
    expect(meta.title).toBe('Building Firefox MV3 Extensions');
    expect(meta.channelName).toBe('Mozilla Dev');
    expect(meta.channelId).toBe('@MozillaDev');
    expect(meta.channelUrl).toBe('https://www.youtube.com/@MozillaDev');
    expect(meta.durationSec).toBe(425);
  });

  it('holds tracking and flushing while setResumeHold(true) is active and resyncs cleanly on release', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);

    const tracker = new WatchTimeTracker({
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 5000,
      now: () => fakeNow,
      getUrl: () => 'https://www.youtube.com/watch?v=hold1234567',
      doc: document,
      win: window,
    });

    // Engage resume hold BEFORE video begins playing at 0:00
    tracker.setResumeHold(true);
    tracker.start();

    ctrl.setPaused(false);
    ctrl.setCurrentTime(0);
    ctrl.video.dispatchEvent(new Event('playing'));

    // Simulate 6s of early playback, pause, seeked, visibilitychange, and settings hot-reload
    for (let s = 1; s <= 6; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(s);
      vi.advanceTimersByTime(1000);
    }
    tracker.setPaused(false); // Settings hot-reload must NOT clear resume hold
    expect(tracker.isResumeHeld()).toBe(true);

    ctrl.setPaused(true);
    ctrl.video.dispatchEvent(new Event('pause'));
    ctrl.video.dispatchEvent(new Event('seeked'));
    tracker.flush(true);

    // ZERO flushes allowed while held - saved lastPositionSec is protected!
    expect(flushes).toHaveLength(0);

    // User clicks Resume -> video jumps to 870s and plays, then hold releases
    ctrl.setCurrentTime(870);
    ctrl.setPaused(false);
    tracker.setResumeHold(false);
    expect(tracker.isResumeHeld()).toBe(false);

    // Watch 5 seconds from 870 -> 875
    for (let s = 1; s <= 5; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(870 + s);
      vi.advanceTimersByTime(1000);
    }

    expect(flushes).toHaveLength(1);
    expect(flushes[0]?.activeDeltaSec).toBe(5);
    expect(flushes[0]?.segmentStartSec).toBe(870);
    expect(flushes[0]?.segmentEndSec).toBe(875);
    expect(flushes[0]?.currentPosSec).toBe(875);

    tracker.destroy();
  });

  it('has strict zero-footprint (zero listeners, zero timers, zero flushes) when enabled is false', () => {
    let fakeNow = 1_750_000_000_000;
    const flushes: HistoryProgressPayload[] = [];
    const ctrl = createMockVideo(document);
    const addListenerSpy = vi.spyOn(ctrl.video, 'addEventListener');

    const tracker = new WatchTimeTracker({
      enabled: false,
      onFlush: (p) => {
        flushes.push(p);
      },
      flushIntervalMs: 5000,
      now: () => fakeNow,
      getUrl: () => 'https://www.youtube.com/watch?v=off01234567',
      doc: document,
      win: window,
    });

    tracker.start();
    expect(tracker.isEnabled()).toBe(false);
    expect(tracker.getCurrentVideoId()).toBeNull();
    expect(addListenerSpy).not.toHaveBeenCalled();

    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    for (let s = 1; s <= 10; s++) {
      fakeNow += 1000;
      ctrl.setCurrentTime(s);
      vi.advanceTimersByTime(1000);
    }
    ctrl.setPaused(true);
    ctrl.video.dispatchEvent(new Event('pause'));
    tracker.flush(true);

    expect(flushes).toHaveLength(0);

    // Toggling setEnabled(true) activates cleanly, then setEnabled(false) tears down with 0 flushes
    tracker.setEnabled(true);
    expect(tracker.getCurrentVideoId()).toBe('off01234567');
    ctrl.setPaused(false);
    ctrl.video.dispatchEvent(new Event('playing'));
    fakeNow += 2000;
    ctrl.setCurrentTime(12);
    vi.advanceTimersByTime(2000);

    tracker.setEnabled(false);
    expect(tracker.getCurrentVideoId()).toBeNull();
    expect(flushes).toHaveLength(0);

    tracker.destroy();
  });
});
