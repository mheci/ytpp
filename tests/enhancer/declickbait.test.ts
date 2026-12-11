import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  DeClickbaitController,
  isAllCapsShouting,
  normalizeClickbaitTitle,
  rewriteClickbaitThumbnailUrl,
} from '../../src/features/enhancer/declickbait';

describe('De-Clickbait title normalizer', () => {
  it('converts shouting ALL-CAPS titles to clean Sentence Case', () => {
    expect(normalizeClickbaitTitle('THIS CHANGED EVERYTHING FOREVER!!!')).toBe(
      'This changed everything forever!',
    );
    expect(normalizeClickbaitTitle('STOP DOING THIS MISTAKE RIGHT NOW')).toBe(
      'Stop doing this mistake right now',
    );
  });

  it('preserves common technical acronyms and specs (API, NASA, AI, 4K, FPS)', () => {
    expect(normalizeClickbaitTitle('HOW NASA USES AI AND 4K CAMERAS AT 60FPS')).toBe(
      'How NASA uses AI and 4K cameras at 60FPS',
    );
    expect(normalizeClickbaitTitle('BUILDING A FAST REST API WITH TYPESCRIPT')).toBe(
      'Building a fast rest API with TypeScript',
    );
  });

  it('preserves brand names, pronoun I, and contractions', () => {
    expect(normalizeClickbaitTitle("WHY I'M SWITCHING FROM CHROME TO FIREFOX ON LINUX")).toBe(
      "Why I'm switching from Chrome to Firefox on Linux",
    );
    expect(normalizeClickbaitTitle('TESTING THE NEW IPHONE AND MACBOOK PRO')).toBe(
      'Testing the new iPhone and MacBook pro',
    );
  });

  it('resets capitalization after sentence delimiters and separators', () => {
    expect(normalizeClickbaitTitle('WE TESTED IT! HERE IS THE TRUTH: AMAZING RESULTS')).toBe(
      'We tested it! Here is the truth: Amazing results',
    );
    expect(normalizeClickbaitTitle('PART II - THE FINAL SHOWDOWN')).toBe(
      'Part II - The final showdown',
    );
  });

  it('normalizes shouting words inside mixed titles while leaving normal words alone', () => {
    expect(normalizeClickbaitTitle('How to build a UNBELIEVABLE fast web app')).toBe(
      'How to build a unbelievable fast web app',
    );
    expect(normalizeClickbaitTitle('Learn Rust in 30 Minutes')).toBe(
      'Learn Rust in 30 Minutes',
    );
  });

  it('detects all-caps shouting accurately', () => {
    expect(isAllCapsShouting('INSANE REVEAL YOU MUST SEE')).toBe(true);
    expect(isAllCapsShouting('Regular Title About API Design')).toBe(false);
    expect(isAllCapsShouting('4K AI')).toBe(false);
  });
});

describe('De-Clickbait thumbnail rewriter', () => {
  it('rewrites custom YouTube thumbnails to neutral video frame hq2.jpg', () => {
    expect(
      rewriteClickbaitThumbnailUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'),
    ).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg');

    expect(
      rewriteClickbaitThumbnailUrl(
        'https://i.ytimg.com/vi_webp/abcDEF_1234/hqdefault.webp?sqp=123',
      ),
    ).toBe('https://i.ytimg.com/vi/abcDEF_1234/hq2.jpg');

    expect(
      rewriteClickbaitThumbnailUrl('https://i9.ytimg.com/vi/xyz98765432/hq720.jpg', 'hq3'),
    ).toBe('https://i.ytimg.com/vi/xyz98765432/hq3.jpg');
  });

  it('returns null for already-neutral frames and non-YouTube URLs', () => {
    expect(
      rewriteClickbaitThumbnailUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg'),
    ).toBeNull();
    expect(
      rewriteClickbaitThumbnailUrl('https://yt3.ggpht.com/avatar-image=s88'),
    ).toBeNull();
    expect(rewriteClickbaitThumbnailUrl('not-a-valid-url')).toBeNull();
  });
});

describe('DeClickbaitController DOM integration', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    document.body.textContent = '';
  });

  it('normalizes titles & thumbnails and restores originals when disabled', () => {
    const title = document.createElement('span');
    title.id = 'video-title';
    title.textContent = 'INSANE NASA AI BREAKTHROUGH IN 4K!!!';

    const img = document.createElement('img');
    img.src = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg';

    document.body.appendChild(title);
    document.body.appendChild(img);

    const ctrl = new DeClickbaitController({
      normalizeTitles: true,
      replaceThumbnails: true,
    });
    ctrl.start();
    ctrl.scan();

    expect(title.textContent).toBe('Insane NASA AI breakthrough in 4K!');
    expect(img.src).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hq2.jpg');

    // Disable and confirm full restoration
    ctrl.updateConfig({ normalizeTitles: false, replaceThumbnails: false });
    expect(title.textContent).toBe('INSANE NASA AI BREAKTHROUGH IN 4K!!!');
    expect(img.src).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg');

    ctrl.destroy();
  });
});
