/**
 * Smart Video Enhancements - De-Clickbait Title Normalizer & Thumbnail Frame Rewriter.
 * Pure functions + clean reversible DOM observer (restores originals when disabled).
 */

export type ThumbnailFrameVariant = 'hq1' | 'hq2' | 'hq3';

export interface DeClickbaitConfig {
  normalizeTitles: boolean;
  replaceThumbnails: boolean;
  thumbnailFrame?: ThumbnailFrameVariant;
}

/**
 * Common acronyms, technical terms, brands, and abbreviations whose casing should be preserved.
 */
const PRESERVED_ACRONYMS = new Set<string>([
  'AI', 'ML', 'LLM', 'LLMS', 'GPT', 'API', 'APIS', 'SDK', 'CLI', 'GUI', 'UI', 'UX',
  'CPU', 'GPU', 'TPU', 'NPU', 'RAM', 'VRAM', 'SSD', 'HDD', 'NVME', 'BIOS', 'UEFI',
  'FPS', 'HDR', 'SDR', '4K', '8K', '2K', '1080P', '1440P', '720P', '60FPS', '120FPS',
  'HTML', 'CSS', 'JS', 'TS', 'SQL', 'NOSQL', 'JSON', 'XML', 'YAML', 'TOML', 'CSV',
  'HTTP', 'HTTPS', 'URL', 'URI', 'DNS', 'TCP', 'UDP', 'IP', 'VPN', 'SSH', 'TLS', 'SSL',
  'DOM', 'MV3', 'MV2', 'PWA', 'SPA', 'SSR', 'CSR', 'CDN', 'CI', 'CD', 'CICD', 'AWS', 'GCP',
  'OS', 'PC', 'MAC', 'IOS', 'IPADOS', 'MACOS', 'WSL', 'VM', 'VR', 'AR', 'XR',
  'NASA', 'ESA', 'CERN', 'MIT', 'DARPA', 'FBI', 'CIA', 'NSA', 'UN', 'EU', 'UK', 'USA', 'US', 'NYC', 'LA',
  'CEO', 'CTO', 'CFO', 'COO', 'VP', 'HR', 'PR', 'QA', 'PM', 'DIY', 'FAQ', 'ASAP', 'FYI', 'AMA', 'TLDR', 'PSA',
  'TV', 'DVD', 'CD', 'USB', 'HDMI', 'RGB', 'LED', 'OLED', 'LCD', 'AMOLED', 'QLED', 'NFC', 'GPS', '5G', '4G', 'WIFI',
  'RAW', 'PNG', 'JPG', 'JPEG', 'WEBP', 'AVIF', 'GIF', 'SVG', 'PDF', 'MP3', 'MP4', 'MKV', 'FLAC', 'WAV', 'HDR10',
  'RPG', 'MMO', 'MMORPG', 'FPS', 'RTS', 'MOBA', 'DLC', 'NPC', 'PVP', 'PVE', 'GTA', 'CS2', 'LOL', 'DOTA', 'WOW', 'COD',
  'NBA', 'NFL', 'MLB', 'NHL', 'UFC', 'F1', 'FIFA', 'WWE', 'NCAA',
  'AMD', 'IBM', 'HP', 'LG', 'BMW', 'VW', 'EV', 'SUV', 'NASA', 'NOAA', 'WHO', 'CDC',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'XIII', 'XIV', 'XV',
  'VS', 'AM', 'PM', 'BC', 'AD', 'BCE', 'CE', 'OK', 'ID', 'XP', 'IQ', 'EQ',
]);

/**
 * Brand / proper-case overrides when converting from ALL-CAPS.
 */
const PROPER_CASE_MAP: Record<string, string> = {
  YOUTUBE: 'YouTube',
  GITHUB: 'GitHub',
  JAVASCRIPT: 'JavaScript',
  TYPESCRIPT: 'TypeScript',
  CHATGPT: 'ChatGPT',
  OPENAI: 'OpenAI',
  SPACEX: 'SpaceX',
  IPHONE: 'iPhone',
  IPAD: 'iPad',
  IMAC: 'iMac',
  MACBOOK: 'MacBook',
  AIRPODS: 'AirPods',
  PLAYSTATION: 'PlayStation',
  XBOX: 'Xbox',
  NINTENDO: 'Nintendo',
  NVIDIA: 'NVIDIA',
  INTEL: 'Intel',
  APPLE: 'Apple',
  GOOGLE: 'Google',
  MICROSOFT: 'Microsoft',
  LINUX: 'Linux',
  WINDOWS: 'Windows',
  FIREFOX: 'Firefox',
  CHROME: 'Chrome',
  PYTHON: 'Python',
  RUST: 'Rust',
  REACT: 'React',
  DOCKER: 'Docker',
  KUBERNETES: 'Kubernetes',
  MINECRAFT: 'Minecraft',
  FORTNITE: 'Fortnite',
  TESLA: 'Tesla',
};

/**
 * Contractions with pronoun "I" that should stay capitalized.
 */
const I_CONTRACTIONS: Record<string, string> = {
  I: 'I',
  "I'M": "I'm",
  "I'VE": "I've",
  "I'LL": "I'll",
  "I'D": "I'd",
};

/**
 * Determines whether a title (or substantial portion of it) is clickbait ALL-CAPS shouting.
 */
export function isAllCapsShouting(title: string): boolean {
  const letters = title.match(/[A-Za-z]/g);
  if (!letters || letters.length < 4) return false;

  const upperCount = letters.filter((ch) => ch >= 'A' && ch <= 'Z').length;
  const ratio = upperCount / letters.length;

  // Whole-title shouting
  if (ratio >= 0.65 && letters.length >= 6) return true;

  // Mixed title with multiple shouting non-acronym words (length >= 4)
  const words = title.split(/\s+/);
  let shoutingWords = 0;
  for (const raw of words) {
    const core = raw.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '');
    if (core.length >= 4 && /^[A-Z]+$/.test(core) && !PRESERVED_ACRONYMS.has(core)) {
      shoutingWords++;
    }
  }
  return shoutingWords >= 2;
}

/**
 * Convert a single word from shouting ALL-CAPS while preserving acronyms, brands, and contractions.
 */
function normalizeToken(token: string, isSentenceStart: boolean): string {
  // Split leading/trailing punctuation while keeping internal apostrophes/hyphens
  const match = token.match(/^([^A-Za-z0-9]*)([A-Za-z0-9''-]+)([^A-Za-z0-9]*)$/);
  if (!match) return token;

  const prefix = match[1] ?? '';
  const core = match[2] ?? '';
  const suffix = match[3] ?? '';

  const upperCore = core.toUpperCase();

  // Check pronoun I & contractions
  const iForm = I_CONTRACTIONS[upperCore];
  if (iForm) {
    return `${prefix}${iForm}${suffix}`;
  }

  // Preserve known proper brand casing
  const brand = PROPER_CASE_MAP[upperCore];
  if (brand) {
    return `${prefix}${brand}${suffix}`;
  }

  // Preserve known acronyms & numeric-alpha specs (4K, 60FPS, RTX4090, M4, etc.)
  if (PRESERVED_ACRONYMS.has(upperCore)) {
    return `${prefix}${upperCore}${suffix}`;
  }
  if (/^[A-Z]{1,4}\d+[A-Z0-9]*$/.test(core) || /^\d+[A-Z]{1,4}$/.test(core)) {
    return `${prefix}${upperCore}${suffix}`;
  }

  // Handle hyphenated words cleanly
  if (core.includes('-')) {
    const parts = core.split('-');
    const converted = parts.map((part, idx) => {
      const partUpper = part.toUpperCase();
      if (PRESERVED_ACRONYMS.has(partUpper)) return partUpper;
      if (PROPER_CASE_MAP[partUpper]) return PROPER_CASE_MAP[partUpper];
      const lower = part.toLowerCase();
      if (isSentenceStart && idx === 0 && lower.length > 0) {
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      }
      return lower;
    });
    return `${prefix}${converted.join('-')}${suffix}`;
  }

  const lower = core.toLowerCase();
  if (isSentenceStart && lower.length > 0) {
    return `${prefix}${lower.charAt(0).toUpperCase() + lower.slice(1)}${suffix}`;
  }
  return `${prefix}${lower}${suffix}`;
}

/**
 * Normalize clickbait ALL-CAPS titles to clean Sentence Case while preserving
 * acronyms (API, NASA, AI, 4K, FPS, etc.) and brand names.
 * Leaves already-normal titles untouched (except collapsing excessive `!!!` if shouting).
 */
export function normalizeClickbaitTitle(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return trimmed;

  const letters = trimmed.match(/[A-Za-z]/g);
  if (!letters || letters.length < 4) return trimmed;

  const upperCount = letters.filter((ch) => ch >= 'A' && ch <= 'Z').length;
  const wholeTitleShouting = upperCount / letters.length >= 0.65 && letters.length >= 6;

  // Collapse excessive repeated exclamation/question marks when de-clickbaiting
  const cleaned = trimmed.replace(/([!?])\1{2,}/g, '$1');

  const tokens = cleaned.split(/(\s+)/);
  let atSentenceStart = true;

  const result = tokens.map((segment) => {
    if (/^\s+$/.test(segment)) {
      return segment;
    }

    // Separator punctuation resets sentence start
    if (/^[-–\u2014|:/•]+$/.test(segment)) {
      atSentenceStart = true;
      return segment;
    }

    const core = segment.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '');
    const isWordAllCaps =
      core.length >= 2 &&
      /[A-Z]/.test(core) &&
      core === core.toUpperCase() &&
      !PRESERVED_ACRONYMS.has(core);

    let out = segment;
    if (wholeTitleShouting || (isWordAllCaps && core.length >= 4)) {
      out = normalizeToken(segment, atSentenceStart);
    } else if (atSentenceStart && wholeTitleShouting) {
      out = normalizeToken(segment, true);
    }

    // Determine if next word starts a new sentence/clause
    if (/[.!?:]$/.test(segment)) {
      atSentenceStart = true;
    } else if (core.length > 0) {
      atSentenceStart = false;
    }

    return out;
  });

  return result.join('');
}

/**
 * Rewrite custom clickbait YouTube thumbnail URLs (`hqdefault`, `maxresdefault`, `sddefault`, `mqdefault`, `hq720`)
 * to a neutral auto-generated video frame (`hq2.jpg` by default).
 * Returns `null` if the URL is not a replaceable YouTube video thumbnail.
 */
export function rewriteClickbaitThumbnailUrl(
  urlStr: string,
  frame: ThumbnailFrameVariant = 'hq2',
): string | null {
  if (!urlStr) return null;

  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return null;
  }

  // Only target YouTube thumbnail CDNs
  if (!/(?:^|\.)(?:ytimg\.com|youtube\.com)$/i.test(url.hostname)) {
    return null;
  }

  // Match /vi/<videoId>/<variant>.(jpg|webp) or /vi_webp/<videoId>/<variant>.webp
  const match = url.pathname.match(
    /^\/(vi|vi_webp)\/([a-zA-Z0-9_-]{6,20})\/(maxresdefault|sddefault|hqdefault|mqdefault|hq720|default)\.(jpg|webp)$/i,
  );
  if (!match) {
    return null;
  }

  const videoId = match[2];
  if (!videoId) return null;

  return `https://i.ytimg.com/vi/${videoId}/${frame}.jpg`;
}

const TITLE_SELECTORS = [
  '#video-title',
  'a#video-title-link',
  'ytd-watch-metadata h1 yt-formatted-string',
  'ytd-compact-video-renderer #video-title',
  'yt-lockup-metadata-view-model h3 a span',
].join(', ');

const THUMBNAIL_SELECTOR = 'img[src*="ytimg.com/vi"]';

export class DeClickbaitController {
  private config: DeClickbaitConfig;
  private observer: MutationObserver | null = null;
  private scheduledId: number | null = null;
  private usedIdleCallback = false;
  private enabled = false;
  private processedElements = new WeakSet<Element>();

  constructor(config: DeClickbaitConfig) {
    this.config = { ...config };
  }

  public start(): void {
    this.updateConfig(this.config);
  }

  public updateConfig(next: DeClickbaitConfig): void {
    const prevTitles = this.config.normalizeTitles;
    const prevThumbs = this.config.replaceThumbnails;
    this.config = { ...next };

    if (prevTitles && !this.config.normalizeTitles) {
      this.restoreTitles();
    }
    if (prevThumbs && !this.config.replaceThumbnails) {
      this.restoreThumbnails();
    }

    const shouldRun = this.config.normalizeTitles || this.config.replaceThumbnails;
    if (shouldRun) {
      this.enabled = true;
      this.ensureObserver();
      this.scheduleScan();
    } else {
      this.enabled = false;
      this.stopObserver();
    }
  }

  public destroy(): void {
    this.enabled = false;
    this.stopObserver();
    this.restoreTitles();
    this.restoreThumbnails();
  }

  private ensureObserver(): void {
    if (this.observer || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const root = document.body ?? document.documentElement;
    if (!root) return;

    this.observer = new MutationObserver(() => {
      if (this.enabled) {
        this.scheduleScan();
      }
    });
    this.observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });
  }

  private stopObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.scheduledId !== null) {
      if (this.usedIdleCallback && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(this.scheduledId);
      } else {
        window.clearTimeout(this.scheduledId);
      }
      this.scheduledId = null;
    }
  }

  private scheduleScan(): void {
    if (this.scheduledId !== null) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const run = (): void => {
      this.scheduledId = null;
      if (typeof document !== 'undefined' && document.hidden) return;
      this.scan();
    };
    if (typeof requestIdleCallback === 'function') {
      this.usedIdleCallback = true;
      this.scheduledId = requestIdleCallback(run, { timeout: 300 });
    } else if (typeof window !== 'undefined') {
      this.usedIdleCallback = false;
      this.scheduledId = window.setTimeout(run, 50);
    } else {
      this.scan();
    }
  }

  public scan(): void {
    if (typeof document === 'undefined' || !this.enabled) return;

    if (this.config.normalizeTitles) {
      const elements = document.querySelectorAll<HTMLElement>(TITLE_SELECTORS);
      for (const el of elements) {
        this.processTitleElement(el);
      }
    }

    if (this.config.replaceThumbnails) {
      const images = document.querySelectorAll<HTMLImageElement>(THUMBNAIL_SELECTOR);
      for (const img of images) {
        this.processThumbnailImage(img);
      }
    }
  }

  private processTitleElement(el: HTMLElement): void {
    // Only touch leaf-like text containers to avoid destroying child badges
    if (el.children.length > 0) return;
    const current = el.textContent?.trim();
    if (!current) return;

    // Detect if YouTube recycled the DOM element with a new title
    if (el.dataset.ytppNormalizedTitle && el.dataset.ytppNormalizedTitle !== current) {
      delete el.dataset.ytppOrigTitle;
      delete el.dataset.ytppNormalizedTitle;
    }

    if (el.dataset.ytppOrigTitle) {
      this.processedElements.add(el);
      return;
    }

    const normalized = normalizeClickbaitTitle(current);
    if (normalized !== current) {
      el.dataset.ytppOrigTitle = current;
      el.dataset.ytppNormalizedTitle = normalized;
      el.textContent = normalized;
    }
    this.processedElements.add(el);
  }

  private processThumbnailImage(img: HTMLImageElement): void {
    const src = img.getAttribute('src');
    if (!src) return;
    if (this.processedElements.has(img) && img.dataset.ytppRewrittenSrc === src) return;

    const frame = this.config.thumbnailFrame ?? 'hq2';
    const rewritten = rewriteClickbaitThumbnailUrl(src, frame);
    if (!rewritten || rewritten === src) {
      this.processedElements.add(img);
      return;
    }

    if (!img.dataset.ytppOrigSrc) {
      img.dataset.ytppOrigSrc = src;
    }
    img.dataset.ytppRewrittenSrc = rewritten;
    img.src = rewritten;
    this.processedElements.add(img);
  }

  private restoreTitles(): void {
    if (typeof document === 'undefined') return;
    const els = document.querySelectorAll<HTMLElement>('[data-ytpp-orig-title]');
    for (const el of els) {
      const orig = el.dataset.ytppOrigTitle;
      if (orig !== undefined) {
        el.textContent = orig;
      }
      delete el.dataset.ytppOrigTitle;
      delete el.dataset.ytppNormalizedTitle;
    }
  }

  private restoreThumbnails(): void {
    if (typeof document === 'undefined') return;
    const imgs = document.querySelectorAll<HTMLImageElement>('img[data-ytpp-orig-src]');
    for (const img of imgs) {
      const orig = img.dataset.ytppOrigSrc;
      if (orig) {
        img.src = orig;
      }
      delete img.dataset.ytppOrigSrc;
    }
  }
}
