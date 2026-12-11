import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CommandPaletteController,
  filterPaletteCommands,
  fuzzyScore,
  nextPaletteIndex,
  type PaletteCommand,
} from '../../src/features/enhancer/command-palette';

const SAMPLE_COMMANDS: PaletteCommand[] = [
  {
    id: 'preset-zen',
    title: 'Preset: Zen Study',
    subtitle: 'Hide comments, recommendations, and Shorts',
    category: 'Presets',
    keywords: ['focus', 'study', 'minimal'],
    run: () => {},
  },
  {
    id: 'speed-2x',
    title: 'Set Speed: 2x',
    category: 'Speed',
    keywords: ['playback', 'fast', '2.0x'],
    run: () => {},
  },
  {
    id: 'screenshot',
    title: 'Capture Frame Screenshot',
    subtitle: 'Copy & download lossless PNG frame',
    category: 'Tools',
    keywords: ['snap', 'photo', 'png'],
    run: () => {},
  },
  {
    id: 'ab-loop',
    title: 'Set Loop Point A',
    category: 'Player',
    keywords: ['repeat', 'segment'],
    shortcut: 'Alt+[',
    run: () => {},
  },
  {
    id: 'audio-night',
    title: 'Toggle Night Mode Compressor',
    category: 'Audio',
    keywords: ['loudness', 'normalize', 'quiet'],
    run: () => {},
  },
];

describe('Command Palette fuzzy search & index navigation', () => {
  it('scores prefix and exact matches higher than scattered subsequences', () => {
    const exact = fuzzyScore('screenshot', 'screenshot');
    const prefix = fuzzyScore('screen', 'Screenshot Capture');
    const subseq = fuzzyScore('scrn', 'Capture Frame Screenshot');
    const miss = fuzzyScore('zzzz', 'Capture Frame Screenshot');

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(subseq);
    expect(subseq).toBeGreaterThan(0);
    expect(miss).toBe(-1);
  });

  it('filters and ranks commands across title, keywords, and category', () => {
    expect(filterPaletteCommands(SAMPLE_COMMANDS, '')).toHaveLength(SAMPLE_COMMANDS.length);

    const snapMatches = filterPaletteCommands(SAMPLE_COMMANDS, 'snap');
    expect(snapMatches[0]?.id).toBe('screenshot');

    const zenMatches = filterPaletteCommands(SAMPLE_COMMANDS, 'zen');
    expect(zenMatches[0]?.id).toBe('preset-zen');

    const nightMatches = filterPaletteCommands(SAMPLE_COMMANDS, 'loudness');
    expect(nightMatches[0]?.id).toBe('audio-night');

    expect(filterPaletteCommands(SAMPLE_COMMANDS, 'no-such-command-xyz')).toHaveLength(0);
  });

  it('wraps keyboard navigation cleanly across list bounds', () => {
    expect(nextPaletteIndex(0, -1, 5)).toBe(4);
    expect(nextPaletteIndex(4, 1, 5)).toBe(0);
    expect(nextPaletteIndex(1, 1, 5)).toBe(2);
    expect(nextPaletteIndex(0, 1, 0)).toBe(-1);
  });
});

describe('CommandPaletteController keyboard interaction', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    document.body.textContent = '';
  });

  it('opens on Alt+K, navigates with ArrowDown, executes on Enter, and closes on Esc', () => {
    const firstRun = vi.fn();
    const secondRun = vi.fn();

    const commands: PaletteCommand[] = [
      { id: 'cmd-1', title: 'Alpha Command', category: 'Tools', run: firstRun },
      { id: 'cmd-2', title: 'Beta Command', category: 'Tools', run: secondRun },
    ];

    const palette = new CommandPaletteController(() => commands, true);
    palette.start();

    // Open with Alt+K
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', altKey: true, cancelable: true }),
    );
    expect(palette.isPaletteOpen()).toBe(true);

    const host = document.getElementById('ytpp-command-palette-host');
    expect(host?.shadowRoot).not.toBeNull();

    const input = host?.shadowRoot?.querySelector<HTMLInputElement>('.ytpp-cp-input');
    expect(input).not.toBeNull();

    // Navigate down to second item and press Enter
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(secondRun).toHaveBeenCalledTimes(1);
    expect(firstRun).not.toHaveBeenCalled();
    expect(palette.isPaletteOpen()).toBe(false);

    // Re-open and close with Escape
    palette.open();
    expect(palette.isPaletteOpen()).toBe(true);
    const input2 = document
      .getElementById('ytpp-command-palette-host')
      ?.shadowRoot?.querySelector<HTMLInputElement>('.ytpp-cp-input');
    input2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(palette.isPaletteOpen()).toBe(false);

    palette.destroy();
  });
});
