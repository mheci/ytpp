/**
 * YouTube Link Cleaner & Privacy Unwrapper:
 * - Unwraps `/redirect?q=...` external links directly to clean `https://`/`http://` URLs
 *   (strictly rejects `javascript:`, `data:`, `vbscript:`, `file:`, etc.)
 * - Strips tracking query params (`si`, `feature`, `pp`, `utm_*`, `gclid`, `fbclid`) from
 *   `youtube.com` & `youtu.be` links
 * - Cleans copied YouTube URLs on `copy` events when `cleanClipboardCopy` is enabled
 */

export interface LinkCleanerConfig {
  enabled: boolean;
  unwrapRedirects: boolean;
  stripTrackingParams: boolean;
  cleanClipboardCopy: boolean;
}

const TRACKING_PARAMS = new Set([
  'si',
  'feature',
  'pp',
  'gclid',
  'fbclid',
  'igshid',
  'ab_channel',
]);

function isSafeHttpUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isYouTubeHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'youtube.com' ||
    lower.endsWith('.youtube.com') ||
    lower === 'youtu.be'
  );
}

/**
 * Unwrap a YouTube `/redirect?...&q=<target>` URL into a clean `http:`/`https:` destination.
 * Strictly rejects `javascript:`, `data:`, `vbscript:`, or malformed targets by returning `null`.
 */
export function unwrapYouTubeRedirectUrl(urlStr: string): string | null {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return null;

  let parsed: URL;
  try {
    parsed = new URL(urlStr, 'https://www.youtube.com');
  } catch {
    return null;
  }

  if (!isYouTubeHost(parsed.hostname) || parsed.pathname !== '/redirect') {
    return null;
  }

  const target = parsed.searchParams.get('q');
  if (!target) return null;

  const trimmed = target.trim();
  if (!isSafeHttpUrl(trimmed)) {
    return null;
  }

  return trimmed;
}

/**
 * Strip tracking parameters (`si`, `feature`, `pp`, `utm_*`, `gclid`, `fbclid`) from
 * `youtube.com` and `youtu.be` URLs. Returns cleaned URL string, or `null` if unchanged/non-YouTube.
 */
export function stripYouTubeTrackingParams(urlStr: string): string | null {
  if (typeof urlStr !== 'string' || !urlStr.trim()) return null;

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return null;
  }

  if (!isSafeHttpUrl(parsed.toString()) || !isYouTubeHost(parsed.hostname)) {
    return null;
  }

  let changed = false;
  const keys = Array.from(parsed.searchParams.keys());
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) {
      parsed.searchParams.delete(key);
      changed = true;
    }
  }

  return changed ? parsed.toString() : null;
}

/**
 * Apply configured URL cleaning rules (redirect unwrap + tracking param strip).
 * Returns the cleaned URL if changed, or `null` if no change applies.
 */
export function cleanYouTubeUrl(
  urlStr: string,
  options: { unwrapRedirects: boolean; stripTrackingParams: boolean },
): string | null {
  let current = urlStr;
  let changed = false;

  if (options.unwrapRedirects) {
    const unwrapped = unwrapYouTubeRedirectUrl(current);
    if (unwrapped) {
      current = unwrapped;
      changed = true;
    }
  }

  if (options.stripTrackingParams) {
    const stripped = stripYouTubeTrackingParams(current);
    if (stripped) {
      current = stripped;
      changed = true;
    }
  }

  return changed ? current : null;
}

export class LinkCleanerController {
  private config: LinkCleanerConfig;
  private observer: MutationObserver | null = null;
  private scheduledId: number | null = null;
  private usedIdleCallback = false;
  private listening = false;
  private cleanedAnchors = new WeakSet<HTMLAnchorElement>();

  private readonly onClick = (event: MouseEvent): void => {
    if (!this.config.enabled) return;
    if (!this.config.unwrapRedirects && !this.config.stripTrackingParams) return;

    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.<HTMLAnchorElement>('a[href]');
    if (!anchor) return;
    this.cleanAnchor(anchor);
  };

  private readonly onCopy = (event: ClipboardEvent): void => {
    if (!this.config.enabled || !this.config.cleanClipboardCopy) return;
    if (!event.clipboardData) return;

    const selected =
      typeof window !== 'undefined' ? window.getSelection()?.toString().trim() ?? '' : '';
    if (!selected) return;

    const cleaned = cleanYouTubeUrl(selected, {
      unwrapRedirects: this.config.unwrapRedirects,
      stripTrackingParams: this.config.stripTrackingParams,
    });

    if (cleaned) {
      event.clipboardData.setData('text/plain', cleaned);
      event.preventDefault();
    }
  };

  constructor(config: LinkCleanerConfig) {
    this.config = { ...config };
  }

  private syncListeners(): void {
    if (typeof document === 'undefined') return;
    const needed =
      this.config.enabled &&
      (this.config.unwrapRedirects ||
        this.config.stripTrackingParams ||
        this.config.cleanClipboardCopy);
    if (needed && !this.listening) {
      document.addEventListener('click', this.onClick, true);
      document.addEventListener('copy', this.onCopy, true);
      this.listening = true;
    } else if (!needed && this.listening) {
      document.removeEventListener('click', this.onClick, true);
      document.removeEventListener('copy', this.onCopy, true);
      this.listening = false;
    }
  }

  public start(): void {
    this.updateConfig(this.config);
  }

  public updateConfig(next: LinkCleanerConfig): void {
    this.config = { ...next };
    this.syncListeners();
    const shouldScan =
      this.config.enabled && (this.config.unwrapRedirects || this.config.stripTrackingParams);
    if (shouldScan) {
      this.ensureObserver();
      this.scheduleScan();
    } else {
      this.stopObserver();
    }
  }

  public scan(): void {
    if (typeof document === 'undefined' || !this.config.enabled) return;
    if (!this.config.unwrapRedirects && !this.config.stripTrackingParams) return;

    const anchors = document.querySelectorAll<HTMLAnchorElement>(
      'a[href*="/redirect"], a[href*="si="], a[href*="utm_"], a[href*="feature="], a[href*="pp="], a[href*="fbclid="], a[href*="gclid="]',
    );
    for (const anchor of anchors) {
      this.cleanAnchor(anchor);
    }
  }

  private cleanAnchor(anchor: HTMLAnchorElement): void {
    const rawHref = anchor.getAttribute('href');
    if (!rawHref) return;
    if (this.cleanedAnchors.has(anchor) && anchor.dataset.ytppCleanHref === rawHref) return;

    const absoluteHref = anchor.href || rawHref;
    const cleaned = cleanYouTubeUrl(absoluteHref, {
      unwrapRedirects: this.config.unwrapRedirects,
      stripTrackingParams: this.config.stripTrackingParams,
    });
    if (cleaned && cleaned !== absoluteHref) {
      anchor.href = cleaned;
      anchor.dataset.ytppCleanHref = anchor.getAttribute('href') ?? cleaned;
      // Preserve safety attributes on external unwrapped links
      if (anchor.target === '_blank') {
        const rel = anchor.getAttribute('rel') ?? '';
        if (!rel.includes('noopener')) {
          anchor.setAttribute('rel', `${rel} noopener noreferrer`.trim());
        }
      }
    }
    this.cleanedAnchors.add(anchor);
  }

  private ensureObserver(): void {
    if (this.observer || typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const root = document.body ?? document.documentElement;
    if (!root) return;

    this.observer = new MutationObserver(() => {
      this.scheduleScan();
    });
    this.observer.observe(root, { childList: true, subtree: true });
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

  public destroy(): void {
    this.stopObserver();
    if (typeof document !== 'undefined' && this.listening) {
      document.removeEventListener('click', this.onClick, true);
      document.removeEventListener('copy', this.onCopy, true);
      this.listening = false;
    }
  }
}
