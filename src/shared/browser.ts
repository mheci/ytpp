/**
 * Firefox-first typed WebExtension API accessor.
 * Uses native Promise-based `browser` API when available, falling back to `chrome`.
 */

export type WebExtBrowser = typeof browser;

interface GlobalWithWebExt {
  browser?: WebExtBrowser;
  chrome?: WebExtBrowser;
}

export function getBrowser(): WebExtBrowser | null {
  const g = globalThis as unknown as GlobalWithWebExt;
  if (typeof g.browser !== 'undefined' && g.browser !== null) {
    return g.browser;
  }
  if (typeof g.chrome !== 'undefined' && g.chrome !== null) {
    return g.chrome;
  }
  return null;
}

export function isExtensionContext(): boolean {
  const api = getBrowser();
  return Boolean(api?.runtime?.id);
}

export async function getActiveYouTubeTab(): Promise<browser.tabs.Tab | null> {
  const api = getBrowser();
  if (!api?.tabs?.query) return null;
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab || typeof tab.id !== 'number') return null;
    if (typeof tab.url === 'string' && /^https:\/\/([^/]*\.)?youtube\.com\//i.test(tab.url)) {
      return tab;
    }
    return null;
  } catch {
    return null;
  }
}

export async function openExtensionOptions(hash?: string): Promise<void> {
  const api = getBrowser();
  if (!api?.runtime?.getURL) return;
  const baseUrl = api.runtime.getURL('options.html');
  const targetUrl = hash ? `${baseUrl}#${hash.replace(/^#/, '')}` : baseUrl;

  if (api.tabs?.query && api.tabs?.update && api.tabs?.create) {
    try {
      const existing = await api.tabs.query({ url: `${baseUrl}*` });
      const first = existing[0];
      if (first && typeof first.id === 'number') {
        await api.tabs.update(first.id, { active: true, url: targetUrl });
        if (typeof first.windowId === 'number' && api.windows?.update) {
          await api.windows.update(first.windowId, { focused: true }).catch(() => undefined);
        }
        return;
      }
      await api.tabs.create({ url: targetUrl });
      return;
    } catch {
      // Fallback below
    }
  }

  if (api.runtime.openOptionsPage) {
    await api.runtime.openOptionsPage();
  }
}
