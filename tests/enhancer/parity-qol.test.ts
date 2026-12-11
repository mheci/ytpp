import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  WheelControlsController,
  computeWheelSeek,
  computeWheelSpeed,
  computeWheelVolume,
} from '../../src/features/enhancer/wheel-controls';
import {
  LinkCleanerController,
  cleanYouTubeUrl,
  stripYouTubeTrackingParams,
  unwrapYouTubeRedirectUrl,
} from '../../src/features/enhancer/link-cleaner';
import {
  PlaybackQolController,
  computeFrameStepTarget,
  computeInstantReplayTarget,
  isContinueWatchingDialogText,
} from '../../src/features/enhancer/playback-qol';
import { rewriteChannelLandingUrl } from '../../src/features/enhancer/navigation';

describe('Wheel Controls pure math & DOM delegation', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });
  afterEach(() => {
    document.body.textContent = '';
  });

  it('computes clamped volume, seek, and speed deltas cleanly', () => {
    expect(computeWheelVolume(50, -100, 5)).toBe(55);
    expect(computeWheelVolume(50, 100, 5)).toBe(45);
    expect(computeWheelVolume(98, -100, 5)).toBe(100);
    expect(computeWheelVolume(2, 100, 5)).toBe(0);

    expect(computeWheelSeek(30, 120, -100, 5)).toBe(35);
    expect(computeWheelSeek(30, 120, 100, 5)).toBe(25);
    expect(computeWheelSeek(2, 120, 100, 5)).toBe(0);

    expect(computeWheelSpeed(1.0, -100, 0.1)).toBe(1.1);
    expect(computeWheelSpeed(1.0, 100, 0.25)).toBe(0.75);
  });

  it('adjusts volume on player wheel, seeks on scrubber wheel, adjusts speed on Shift+wheel, and ignores settings menu', () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.volume = 0.5;
    video.currentTime = 40;
    video.playbackRate = 1.0;
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    player.appendChild(video);

    const progress = document.createElement('div');
    progress.className = 'ytp-progress-bar-container';
    player.appendChild(progress);

    const settingsMenu = document.createElement('div');
    settingsMenu.className = 'ytp-settings-menu';
    player.appendChild(settingsMenu);

    document.body.appendChild(player);

    const onSpeedChanged = vi.fn();
    const ctrl = new WheelControlsController(
      {
        enabled: true,
        volumeStep: 10,
        seekStepSec: 5,
        speedStep: 0.25,
        enableVolumeWheel: true,
        enableSeekWheel: true,
        enableShiftSpeedWheel: true,
      },
      { onSpeedChanged },
    );
    ctrl.start();

    // Volume wheel up on video -> 60%
    video.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
    expect(Math.round(video.volume * 100)).toBe(60);

    // Scrubber wheel up -> +5s
    progress.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
    expect(video.currentTime).toBe(45);

    // Shift + wheel up on video -> 1.25x (explicitly define shiftKey for happy-dom WheelEvent)
    const shiftWheel = new WheelEvent('wheel', {
      deltaY: -120,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(shiftWheel, 'shiftKey', { value: true, configurable: true });
    video.dispatchEvent(shiftWheel);
    expect(video.playbackRate).toBe(1.25);
    expect(onSpeedChanged).toHaveBeenCalledWith(1.25);

    // Wheel inside settings menu -> ignored (volume unchanged)
    settingsMenu.dispatchEvent(
      new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }),
    );
    expect(Math.round(video.volume * 100)).toBe(60);

    ctrl.destroy();
  });
});

describe('Link Cleaner redirect unwrapper, tracking stripper & security guard', () => {
  it('unwraps valid http/https /redirect?q= URLs and strictly rejects javascript:/data: URLs', () => {
    expect(
      unwrapYouTubeRedirectUrl(
        'https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fgithub.com%2Fmheci%2Fytpp',
      ),
    ).toBe('https://github.com/mheci/ytpp');

    expect(
      unwrapYouTubeRedirectUrl(
        'https://www.youtube.com/redirect?q=javascript%3Aalert(1)',
      ),
    ).toBeNull();
    expect(
      unwrapYouTubeRedirectUrl(
        'https://www.youtube.com/redirect?q=data%3Atext%2Fhtml%2C%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      ),
    ).toBeNull();
    expect(
      unwrapYouTubeRedirectUrl('https://www.youtube.com/redirect?q=vbscript%3Amsgbox(1)'),
    ).toBeNull();
  });

  it('strips tracking parameters from youtube.com and youtu.be URLs', () => {
    expect(
      stripYouTubeTrackingParams(
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=secret123&feature=shared&utm_source=twitter&t=42s',
      ),
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s');

    expect(
      stripYouTubeTrackingParams('https://youtu.be/dQw4w9WgXcQ?si=abc123&fbclid=xyz'),
    ).toBe('https://youtu.be/dQw4w9WgXcQ');

    // Clean URL returns null (no-op)
    expect(stripYouTubeTrackingParams('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
  });

  it('scans and cleans DOM anchors safely', () => {
    document.body.textContent = '';
    const redir = document.createElement('a');
    redir.href = 'https://www.youtube.com/redirect?q=https%3A%2F%2Fexample.com%2Fdocs';
    const bad = document.createElement('a');
    bad.href = 'https://www.youtube.com/redirect?q=javascript%3Aalert(1)';
    const tracked = document.createElement('a');
    tracked.href = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=trackme&pp=ygU';
    document.body.append(redir, bad, tracked);

    const ctrl = new LinkCleanerController({
      enabled: true,
      unwrapRedirects: true,
      stripTrackingParams: true,
      cleanClipboardCopy: true,
    });
    ctrl.start();
    ctrl.scan();

    expect(redir.href).toBe('https://example.com/docs');
    expect(bad.href).toContain('/redirect');
    expect(tracked.href).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

    expect(
      cleanYouTubeUrl('https://youtu.be/dQw4w9WgXcQ?si=abc', {
        unwrapRedirects: true,
        stripTrackingParams: true,
      }),
    ).toBe('https://youtu.be/dQw4w9WgXcQ');

    ctrl.destroy();
  });
});

describe('Playback QoL suite (Continue Watching guard, Pause Auto-Rewind, Tab Visibility, Frame Step & Replay)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.textContent = '';
  });

  it('identifies Continue Watching dialogs while strictly rejecting destructive dialogs', () => {
    expect(isContinueWatchingDialogText('Video paused. Continue watching?')).toBe(true);
    expect(isContinueWatchingDialogText('Are you still watching?')).toBe(true);
    expect(isContinueWatchingDialogText('Delete this video permanently? Continue watching?')).toBe(
      false,
    );
    expect(isContinueWatchingDialogText('Unsubscribe from this channel?')).toBe(false);
    expect(isContinueWatchingDialogText('Remove from Watch Later?')).toBe(false);
  });

  it('auto-confirms idle Continue Watching dialog and ignores destructive confirmation dialogs', () => {
    const safeDialog = document.createElement('yt-confirm-dialog-renderer');
    safeDialog.textContent = 'Video paused. Continue watching?';
    const safeBtn = document.createElement('button');
    safeBtn.id = 'confirm-button';
    const safeClick = vi.fn();
    safeBtn.addEventListener('click', safeClick);
    safeDialog.appendChild(safeBtn);

    const dangerDialog = document.createElement('yt-confirm-dialog-renderer');
    dangerDialog.textContent = 'Delete your playlist?';
    const dangerBtn = document.createElement('button');
    dangerBtn.id = 'confirm-button';
    const dangerClick = vi.fn();
    dangerBtn.addEventListener('click', dangerClick);
    dangerDialog.appendChild(dangerBtn);

    document.body.append(dangerDialog, safeDialog);

    const ctrl = new PlaybackQolController({
      autoConfirmContinueWatching: true,
      pauseAutoRewindSec: 3,
      autoExitFullscreenOnEnd: true,
      autoPauseOnTabHide: true,
      autoResumeOnTabShow: true,
      enableFrameStepper: true,
      instantReplaySec: 10,
    });
    ctrl.start();

    expect(safeClick).toHaveBeenCalledTimes(1);
    expect(dangerClick).not.toHaveBeenCalled();

    ctrl.destroy();
  });

  it('handles Pause Auto-Rewind, Frame Stepper, Instant Replay, and Tab Hide/Show safely', () => {
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.currentTime = 50;
    Object.defineProperty(video, 'duration', { value: 200, configurable: true });
    let paused = false;
    Object.defineProperty(video, 'paused', { get: () => paused, configurable: true });
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    });
    const playSpy = vi.spyOn(video, 'play').mockImplementation(() => {
      paused = false;
      video.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    document.body.appendChild(video);

    const ctrl = new PlaybackQolController({
      autoConfirmContinueWatching: false,
      pauseAutoRewindSec: 4,
      autoExitFullscreenOnEnd: false,
      autoPauseOnTabHide: true,
      autoResumeOnTabShow: true,
      enableFrameStepper: true,
      instantReplaySec: 12,
    });
    ctrl.start();

    // Pause >= 10s -> resume rewinds by 4s
    video.pause();
    vi.advanceTimersByTime(12_000);
    void video.play();
    expect(video.currentTime).toBe(46);

    // Alt+J instant replay jumps back 12s
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', altKey: true, cancelable: true }),
    );
    expect(video.currentTime).toBe(34);

    // Frame step pure helpers & Alt+.
    expect(computeFrameStepTarget(10, 100, 1, 30)).toBeCloseTo(10.0333, 3);
    expect(computeInstantReplayTarget(5, 10)).toBe(0);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: '.', code: 'Period', altKey: true, cancelable: true }),
    );
    expect(pauseSpy).toHaveBeenCalled();
    expect(video.currentTime).toBeGreaterThan(34);

    // Tab hide pauses playing video; tab show resumes only because WE paused it
    paused = false;
    playSpy.mockClear();
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(paused).toBe(true);

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(playSpy).toHaveBeenCalledTimes(1);

    ctrl.destroy();
  });
});

describe('Channel Default Landing Tab rewriter', () => {
  it('rewrites channel roots and /featured to configured default tab without hijacking sub-tabs', () => {
    expect(rewriteChannelLandingUrl('https://www.youtube.com/@Veritasium', 'videos')).toBe(
      'https://www.youtube.com/@Veritasium/videos',
    );
    expect(rewriteChannelLandingUrl('https://www.youtube.com/@Veritasium/featured', 'streams')).toBe(
      'https://www.youtube.com/@Veritasium/streams',
    );
    expect(
      rewriteChannelLandingUrl('https://www.youtube.com/channel/UC1234567890AB/', 'playlists'),
    ).toBe('https://www.youtube.com/channel/UC1234567890AB/playlists');

    // Never hijacks already-selected tabs or non-channel pages
    expect(rewriteChannelLandingUrl('https://www.youtube.com/@Veritasium/videos', 'shorts')).toBeNull();
    expect(rewriteChannelLandingUrl('https://www.youtube.com/@Veritasium/about', 'videos')).toBeNull();
    expect(rewriteChannelLandingUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'videos')).toBeNull();
    expect(rewriteChannelLandingUrl('https://www.youtube.com/@Veritasium', 'none')).toBeNull();
  });
});
