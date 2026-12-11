import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeResumeTargetSec,
  hasExplicitUrlTimestamp,
  ResumePromptController,
  shouldShowResumePrompt,
  type ResumeAction,
} from '../../src/features/history/resume-prompt.js';
import type { VideoHistoryRecord } from '../../src/features/history/types.js';

function makeRecord(
  overrides: Partial<VideoHistoryRecord> = {},
): VideoHistoryRecord {
  return {
    videoId: 'res12345678',
    title: 'Systems Architecture Lecture',
    channelName: 'CS OpenCourse',
    channelId: 'UCcs123',
    channelUrl: 'https://www.youtube.com/channel/UCcs123',
    thumbnailUrl: 'https://i.ytimg.com/vi/res12345678/mqdefault.jpg',
    durationSec: 2530, // 42:10
    lastPositionSec: 872, // 14:32
    maxPositionSec: 872,
    activeWatchTimeSec: 750, // 12m 30s
    contentWatchedSec: 872,
    watchedRanges: [[0, 872]],
    completionRatio: 0.3447,
    completed: false,
    watchCount: 1,
    firstWatchedAt: 1_750_000_000_000 - 2 * 86_400_000,
    lastWatchedAt: 1_750_000_000_000 - 2 * 86_400_000,
    bookmarked: false,
    notesCount: 0,
    ...overrides,
  };
}

function makeVideoElement(
  doc: Document,
  initial: { readyState?: number; duration?: number } = {},
): {
  player: HTMLDivElement;
  video: HTMLVideoElement;
  playSpy: ReturnType<typeof vi.fn>;
  setReadyState: (v: number) => void;
  setDuration: (v: number) => void;
} {
  const player = doc.createElement('div');
  player.className = 'html5-video-player';
  const video = doc.createElement('video');
  let currentTime = 0;
  let readyState = initial.readyState ?? 4;
  let duration = initial.duration ?? 2530;
  const playSpy = vi.fn(() => Promise.resolve());

  Object.defineProperties(video, {
    currentTime: {
      get: () => currentTime,
      set: (v: number) => {
        currentTime = v;
      },
      configurable: true,
    },
    readyState: {
      get: () => readyState,
      configurable: true,
    },
    duration: {
      get: () => duration,
      configurable: true,
    },
  });
  video.play = playSpy as unknown as HTMLVideoElement['play'];

  player.appendChild(video);
  doc.body.appendChild(player);
  return {
    player,
    video,
    playSpy,
    setReadyState: (v: number) => {
      readyState = v;
    },
    setDuration: (v: number) => {
      duration = v;
    },
  };
}

describe('Smart Resume Prompt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.textContent = '';
  });

  describe('eligibility and helpers', () => {
    it('detects explicit URL timestamps (?t=, ?start=, #t=)', () => {
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678&t=120')).toBe(true);
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678&t=2m15s')).toBe(true);
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678&start=45')).toBe(true);
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678#t=30s')).toBe(true);
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678&t=0')).toBe(false);
      expect(hasExplicitUrlTimestamp('https://www.youtube.com/watch?v=res12345678')).toBe(false);
    });

    it('clamps rewind buffer to [0, 5] seconds and target >= 0', () => {
      expect(computeResumeTargetSec(872, 2)).toBe(870);
      expect(computeResumeTargetSec(872, 10)).toBe(867);
      expect(computeResumeTargetSec(872, -3)).toBe(872);
      expect(computeResumeTargetSec(2, 5)).toBe(0);
    });

    it('enforces minResumeSec, minRemainingSec, completed, and ?t= checks', () => {
      const base = makeRecord();
      const plainUrl = 'https://www.youtube.com/watch?v=res12345678';
      const tsUrl = 'https://www.youtube.com/watch?v=res12345678&t=90';

      expect(shouldShowResumePrompt(base, {}, plainUrl)).toBe(true);
      expect(shouldShowResumePrompt(null, {}, plainUrl)).toBe(false);
      expect(shouldShowResumePrompt(makeRecord({ completed: true }), {}, plainUrl)).toBe(false);
      expect(shouldShowResumePrompt(makeRecord({ lastPositionSec: 10 }), { minResumeSec: 15 }, plainUrl)).toBe(false);
      expect(
        shouldShowResumePrompt(
          makeRecord({ durationSec: 100, lastPositionSec: 90 }),
          { minRemainingSec: 15 },
          plainUrl,
        ),
      ).toBe(false);
      expect(shouldShowResumePrompt(base, { respectUrlTimestamp: true }, tsUrl)).toBe(false);
      expect(shouldShowResumePrompt(base, { respectUrlTimestamp: false }, tsUrl)).toBe(true);
      expect(shouldShowResumePrompt(base, { resumePromptEnabled: false }, plainUrl)).toBe(false);
    });
  });

  describe('Shadow DOM UI, interactions, hotkeys, and countdown', () => {
    it('mounts Shadow DOM card with formatted timestamps, relative time, watch time, and progress bar', () => {
      const { player, video } = makeVideoElement(document);
      const record = makeRecord();
      const controller = new ResumePromptController({
        record,
        video,
        container: player,
        config: { rewindBufferSec: 2, autoDismissSec: 12 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        nowMs: 1_750_000_000_000,
      });

      expect(controller.show()).toBe(true);
      expect(controller.isMounted()).toBe(true);

      const host = controller.getHostElement();
      expect(host?.style.pointerEvents).toBe('none');

      const shadow = controller.getShadowRoot();
      expect(shadow).not.toBeNull();
      const styleText = shadow?.querySelector('style')?.textContent ?? '';
      expect(styleText).toContain('pointer-events: none !important');
      expect(styleText).toContain('pointer-events: auto');
      expect(styleText).toContain('max-width: min(360px, calc(100% - 32px))');
      expect(styleText).toContain('#d71921');
      expect(styleText).toContain('border-radius: 20px');
      expect(styleText).toContain('border-radius: 999px');
      expect(shadow?.textContent).toContain('SMART RESUME');
      expect(shadow?.textContent).toContain('14:32 / 42:10');
      expect(shadow?.textContent).toContain('2 days ago');
      expect(shadow?.textContent).toContain('Watched 12m 30s');
      expect(shadow?.textContent).toContain('Resume from 14:30');
      expect(shadow?.textContent).toContain('Start from 0:00');

      const progressBar = shadow?.querySelector('[role="progressbar"]');
      expect(progressBar?.getAttribute('aria-valuenow')).toBe('34');

      controller.destroy();
      expect(controller.isMounted()).toBe(false);
      expect(player.querySelector('#ytpp-resume-prompt-host')).toBeNull();
    });

    it('seeks with rewind buffer on Resume click and restarts at 0 on Restart click', () => {
      const actions: Array<{ action: ResumeAction; targetSec?: number }> = [];
      const { player, video, playSpy } = makeVideoElement(document);

      const ctrl1 = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 120 }),
        video,
        container: player,
        config: { rewindBufferSec: 3, autoDismissSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        onAction: (action, targetSec) => actions.push({ action, targetSec }),
      });
      ctrl1.show();

      const resumeBtn = ctrl1
        .getShadowRoot()
        ?.querySelector<HTMLButtonElement>('[data-action="resume"]');
      resumeBtn?.click();

      expect(video.currentTime).toBe(117);
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(actions[0]).toEqual({ action: 'resume', targetSec: 117 });
      expect(ctrl1.isMounted()).toBe(false);

      // Restart button test
      const ctrl2 = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 120 }),
        video,
        container: player,
        config: { autoDismissSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        onAction: (action, targetSec) => actions.push({ action, targetSec }),
      });
      ctrl2.show();
      const restartBtn = ctrl2
        .getShadowRoot()
        ?.querySelector<HTMLButtonElement>('[data-action="restart"]');
      restartBtn?.click();

      expect(video.currentTime).toBe(0);
      expect(actions[1]).toEqual({ action: 'restart', targetSec: 0 });
      expect(ctrl2.isMounted()).toBe(false);
    });

    it('supports R / S / Esc hotkeys and ignores keys when focused inside editable inputs', () => {
      const { player, video } = makeVideoElement(document);
      const input = document.createElement('input');
      document.body.appendChild(input);

      const ctrl = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 200 }),
        video,
        container: player,
        config: { rewindBufferSec: 0, autoDismissSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
      });
      ctrl.show();

      // Typing 'r' inside an <input> must NOT trigger resume
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      expect(ctrl.isMounted()).toBe(true);
      expect(video.currentTime).toBe(0);

      // Pressing 'r' outside input triggers resume
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      expect(video.currentTime).toBe(200);
      expect(ctrl.isMounted()).toBe(false);

      // Pressing Esc dismisses
      const actions: ResumeAction[] = [];
      const ctrl2 = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 200 }),
        video,
        container: player,
        config: { autoDismissSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        onAction: (action) => actions.push(action),
      });
      ctrl2.show();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(actions).toEqual(['dismiss']);
      expect(ctrl2.isMounted()).toBe(false);
    });

    it('pauses auto-dismiss countdown on hover and dismisses after timeout', () => {
      const actions: ResumeAction[] = [];
      const { player, video } = makeVideoElement(document);
      const ctrl = new ResumePromptController({
        record: makeRecord(),
        video,
        container: player,
        config: { autoDismissSec: 5 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        onAction: (action) => actions.push(action),
      });
      ctrl.show();

      const card = ctrl.getShadowRoot()?.querySelector('.ytpp-card');
      expect(card).not.toBeNull();

      // Advance 2s, then hover for 10s -> must still be mounted!
      vi.advanceTimersByTime(2000);
      card?.dispatchEvent(new MouseEvent('mouseenter'));
      expect(ctrl.isCountdownPaused()).toBe(true);
      vi.advanceTimersByTime(10_000);
      expect(ctrl.isMounted()).toBe(true);

      // Unhover -> remaining ~3s elapses and dismisses cleanly
      card?.dispatchEvent(new MouseEvent('mouseleave'));
      expect(ctrl.isCountdownPaused()).toBe(false);
      vi.advanceTimersByTime(3500);
      expect(ctrl.isMounted()).toBe(false);
      expect(actions).toEqual(['dismiss']);
    });

    it('auto-resumes immediately without mounting UI when autoResume is enabled', () => {
      const actions: Array<{ action: ResumeAction; targetSec?: number }> = [];
      const { player, video, playSpy } = makeVideoElement(document);
      const ctrl = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 300 }),
        video,
        container: player,
        config: { autoResume: true, rewindBufferSec: 2 },
        url: 'https://www.youtube.com/watch?v=res12345678',
        onAction: (action, targetSec) => actions.push({ action, targetSec }),
      });

      expect(ctrl.show()).toBe(true);
      expect(ctrl.isMounted()).toBe(false);
      expect(video.currentTime).toBe(298);
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(actions).toEqual([{ action: 'auto-resume', targetSec: 298 }]);
    });

    it('defers seek until loadedmetadata/canplay when metadata is not yet ready and clamps to duration', () => {
      const { player, video, playSpy, setReadyState, setDuration } = makeVideoElement(
        document,
        { readyState: 0, duration: Number.NaN },
      );

      const ctrl = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 300, durationSec: 2530 }),
        video,
        container: player,
        config: { rewindBufferSec: 2, autoDismissSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
      });

      ctrl.show();
      const resumeBtn = ctrl
        .getShadowRoot()
        ?.querySelector<HTMLButtonElement>('[data-action="resume"]');
      resumeBtn?.click();

      // Card unmounts immediately, seek is deferred until metadata arrives
      expect(ctrl.isMounted()).toBe(false);
      expect(ctrl.hasPendingSeek()).toBe(true);
      expect(video.currentTime).toBe(0);
      expect(playSpy).not.toHaveBeenCalled();

      // Metadata arrives with shorter duration (200s) -> clamps to 199.5s
      setReadyState(1);
      setDuration(200);
      video.dispatchEvent(new Event('loadedmetadata'));

      expect(ctrl.hasPendingSeek()).toBe(false);
      expect(video.currentTime).toBe(199.5);
      expect(playSpy).toHaveBeenCalledTimes(1);

      // Subsequent canplay must NOT seek a second time
      video.currentTime = 205;
      video.dispatchEvent(new Event('canplay'));
      expect(video.currentTime).toBe(205);
      expect(playSpy).toHaveBeenCalledTimes(1);
    });

    it('cancels deferred seek if destroy() is called on SPA navigation before loadedmetadata', () => {
      const { player, video, playSpy, setReadyState, setDuration } = makeVideoElement(
        document,
        { readyState: 0, duration: 0 },
      );

      const ctrl = new ResumePromptController({
        record: makeRecord({ lastPositionSec: 400 }),
        video,
        container: player,
        config: { autoResume: true, rewindBufferSec: 0 },
        url: 'https://www.youtube.com/watch?v=res12345678',
      });

      expect(ctrl.show()).toBe(true);
      expect(ctrl.hasPendingSeek()).toBe(true);
      expect(video.currentTime).toBe(0);

      // User navigates to a different video before metadata loads
      ctrl.destroy();
      expect(ctrl.hasPendingSeek()).toBe(false);

      // Next video finishes loading metadata -> must NOT seek to previous video's 400s!
      setReadyState(4);
      setDuration(1000);
      video.dispatchEvent(new Event('loadedmetadata'));
      video.dispatchEvent(new Event('canplay'));

      expect(video.currentTime).toBe(0);
      expect(playSpy).not.toHaveBeenCalled();
    });

    it('has zero DOM footprint when history.enabled is false', () => {
      const { player, video } = makeVideoElement(document);
      const ctrl = new ResumePromptController({
        record: makeRecord(),
        video,
        container: player,
        config: { enabled: false, resumePromptEnabled: true },
        url: 'https://www.youtube.com/watch?v=res12345678',
      });

      expect(ctrl.show()).toBe(false);
      expect(ctrl.isMounted()).toBe(false);
      expect(player.querySelector('#ytpp-resume-prompt-host')).toBeNull();
    });

    it('renders Nothing (YT) light mode palette when document theme is light', () => {
      document.documentElement.setAttribute('data-ytpp-theme', 'light');
      try {
        const { player, video } = makeVideoElement(document);
        const ctrl = new ResumePromptController({
          record: makeRecord(),
          video,
          container: player,
          config: { autoDismissSec: 0 },
          url: 'https://www.youtube.com/watch?v=res12345678',
        });

        expect(ctrl.show()).toBe(true);
        const styleText = ctrl.getShadowRoot()?.querySelector('style')?.textContent ?? '';
        expect(styleText).toContain('background: #ffffff;');
        expect(styleText).toContain('border: 1px solid #d4d4cf;');
        expect(styleText).toContain('background: #000000;');
        expect(styleText).toContain('background: #d71921;');
        ctrl.destroy();
      } finally {
        document.documentElement.removeAttribute('data-ytpp-theme');
      }
    });
  });
});
