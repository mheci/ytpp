import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  SpeedController,
  clampSpeed,
  resolveTargetSpeed,
  stepSpeed,
  type SpeedConfig,
} from '../../src/features/enhancer/speed';
import { isEditableEvent, isEditableTarget as isEditableElement } from '../../src/shared/dom';
import { normalizeChannelKey } from '../../src/shared/youtube';

describe('Speed pure logic', () => {
  it('clamps speed within [0.25, 4.0]', () => {
    expect(clampSpeed(0.1)).toBe(0.25);
    expect(clampSpeed(5.5)).toBe(4.0);
    expect(clampSpeed(1.5)).toBe(1.5);
    expect(clampSpeed(Number.NaN)).toBe(0.25);
  });

  it('steps speed cleanly without IEEE-754 precision drift', () => {
    expect(stepSpeed(1.0, 1, 0.1)).toBe(1.1);
    expect(stepSpeed(1.1, 1, 0.1)).toBe(1.2);
    expect(stepSpeed(1.2, 1, 0.1)).toBe(1.3);
    expect(stepSpeed(1.0, -1, 0.25)).toBe(0.75);
    expect(stepSpeed(0.25, -1, 0.25)).toBe(0.25);
    expect(stepSpeed(4.0, 1, 0.25)).toBe(4.0);
  });

  it('resolves per-channel remembered speed when enabled and falls back to global default', () => {
    const channelSpeeds = {
      '@3blue1brown': 1.25,
      UC1234567890AB: 1.75,
    };

    expect(
      resolveTargetSpeed({
        channelId: '@3Blue1Brown',
        defaultSpeed: 1.0,
        rememberPerChannel: true,
        channelSpeeds,
      }),
    ).toBe(1.25);

    expect(
      resolveTargetSpeed({
        channelId: 'https://www.youtube.com/channel/UC1234567890AB',
        defaultSpeed: 1.0,
        rememberPerChannel: true,
        channelSpeeds,
      }),
    ).toBe(1.75);

    // Disabled per-channel memory falls back to global default
    expect(
      resolveTargetSpeed({
        channelId: '@3Blue1Brown',
        defaultSpeed: 1.5,
        rememberPerChannel: false,
        channelSpeeds,
      }),
    ).toBe(1.5);

    // Unknown channel falls back to global default
    expect(
      resolveTargetSpeed({
        channelId: '@unknownChannel',
        defaultSpeed: 1.2,
        rememberPerChannel: true,
        channelSpeeds,
      }),
    ).toBe(1.2);
  });

  it('normalizes channel URLs, handles, and channel IDs', () => {
    expect(normalizeChannelKey('https://www.youtube.com/@Veritasium/videos')).toBe('@veritasium');
    expect(normalizeChannelKey('/channel/UCBcRF18a7Qf58cCRy5xuWwQ')).toBe(
      'UCBcRF18a7Qf58cCRy5xuWwQ',
    );
    expect(normalizeChannelKey('/c/Fireship')).toBe('c:fireship');
  });
});

describe('Input focus guard for keyboard shortcuts', () => {
  it('detects input, textarea, select, and contentEditable elements', () => {
    const textInput = document.createElement('input');
    textInput.type = 'text';
    expect(isEditableElement(textInput)).toBe(true);

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    expect(isEditableElement(searchInput)).toBe(true);

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    expect(isEditableElement(checkbox)).toBe(false);

    const textarea = document.createElement('textarea');
    expect(isEditableElement(textarea)).toBe(true);

    const ce = document.createElement('div');
    ce.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    ce.appendChild(inner);
    expect(isEditableElement(ce)).toBe(true);
    expect(isEditableElement(inner)).toBe(true);

    const normalDiv = document.createElement('div');
    expect(isEditableElement(normalDiv)).toBe(false);
  });

  it('blocks speed shortcuts when focus is inside an input or contentEditable comment box', () => {
    document.body.textContent = '';
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.playbackRate = 1.0;
    document.body.appendChild(video);

    const input = document.createElement('input');
    input.type = 'text';
    document.body.appendChild(input);

    const config: SpeedConfig = {
      enabled: true,
      defaultSpeed: 1.0,
      speedStep: 0.25,
      rememberPerChannel: false,
      channelSpeeds: {},
      holdBoostEnabled: true,
      holdBoostSpeed: 2.0,
      holdBoostKey: 'Space',
      shortcutsEnabled: true,
    };

    const ctrl = new SpeedController(config);
    ctrl.start();

    // Dispatch `]` targeting the input -> should NOT change video speed
    input.focus();
    const inputEvent = new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true });
    input.dispatchEvent(inputEvent);
    expect(isEditableEvent(inputEvent)).toBe(true);
    expect(video.playbackRate).toBe(1.0);

    // Blur input and dispatch `]` on body -> SHOULD increase speed to 1.25x
    input.blur();
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: ']', bubbles: true, cancelable: true }),
    );
    expect(video.playbackRate).toBe(1.25);

    // Dispatch `\` -> resets to 1.0x
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: '\\', bubbles: true, cancelable: true }),
    );
    expect(video.playbackRate).toBe(1.0);

    ctrl.destroy();
  });
});

describe('Hold-to-boost Spacebar behavior', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.textContent = '';
  });

  it('engages boost after holding Spacebar and restores base speed on keyup', () => {
    const video = document.createElement('video');
    video.className = 'html5-main-video';
    video.playbackRate = 1.25;
    document.body.appendChild(video);

    const ctrl = new SpeedController({
      enabled: true,
      defaultSpeed: 1.25,
      speedStep: 0.25,
      rememberPerChannel: false,
      channelSpeeds: {},
      holdBoostEnabled: true,
      holdBoostSpeed: 2.5,
      holdBoostKey: 'Space',
      shortcutsEnabled: true,
    });
    ctrl.start();

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true }));
    expect(video.playbackRate).toBe(1.25);

    vi.advanceTimersByTime(250);
    expect(video.playbackRate).toBe(2.5);
    expect(document.getElementById('ytpp-speed-boost-pill-host')).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', cancelable: true }));
    expect(video.playbackRate).toBe(1.25);
    expect(document.getElementById('ytpp-speed-boost-pill-host')).toBeNull();

    ctrl.destroy();
  });
});
