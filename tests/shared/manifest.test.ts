import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildManifest,
  DEFAULT_GECKO_ID,
  YTPP_HOMEPAGE_URL,
  YTPP_UPDATE_URL,
} from '../../src/manifest.js';

describe('manifest', () => {
  const prevGeckoId = process.env.YTPP_GECKO_ID;
  const prevAmoChannel = process.env.YTPP_AMO_CHANNEL;

  beforeEach(() => {
    delete process.env.YTPP_GECKO_ID;
    delete process.env.YTPP_AMO_CHANNEL;
  });

  afterEach(() => {
    if (prevGeckoId === undefined) delete process.env.YTPP_GECKO_ID;
    else process.env.YTPP_GECKO_ID = prevGeckoId;

    if (prevAmoChannel === undefined) delete process.env.YTPP_AMO_CHANNEL;
    else process.env.YTPP_AMO_CHANNEL = prevAmoChannel;
  });

  it('generates a Firefox-first MV3 manifest with strict CSP, MAIN-world bridge, and privacy metadata', () => {
    const manifest = buildManifest({ version: '2.0.0', amoChannel: 'unlisted' });

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('YTPP — Prism for YouTube');
    expect(manifest.short_name).toBe('YTPP');
    expect(manifest.homepage_url).toBe(YTPP_HOMEPAGE_URL);
    expect(manifest.version).toBe('2.0.0');
    expect(manifest.options_ui).toEqual({ page: 'options.html', open_in_tab: true });
    expect(manifest.browser_specific_settings.gecko.id).toBe(DEFAULT_GECKO_ID);
    expect(manifest.browser_specific_settings.gecko.strict_min_version).toBe('128.0');
    expect(manifest.browser_specific_settings.gecko.update_url).toBe(YTPP_UPDATE_URL);
    expect(manifest.browser_specific_settings.gecko.data_collection_permissions).toEqual({
      required: ['none'],
    });
    expect(manifest.background.scripts).toEqual(['background.js']);
    expect(manifest.content_security_policy.extension_pages).toBe(
      "script-src 'self'; object-src 'none';",
    );
    expect(manifest.permissions).toEqual(['storage', 'tabs', 'alarms', 'unlimitedStorage']);
    expect(manifest.host_permissions).toEqual([
      'https://*.youtube.com/*',
      'https://sponsor.ajay.app/*',
      'https://returnyoutubedislikeapi.com/*',
    ]);

    expect(manifest.content_scripts).toHaveLength(3);
    expect(manifest.content_scripts[0]?.js).toEqual(['main-world-bridge.js']);
    expect(manifest.content_scripts[0]?.run_at).toBe('document_start');
    expect(manifest.content_scripts[0]?.world).toBe('MAIN');
    expect(manifest.content_scripts[1]?.js).toEqual(['early.js']);
    expect(manifest.content_scripts[1]?.run_at).toBe('document_start');
    expect(manifest.content_scripts[2]?.js).toEqual(['content.js']);
    expect(manifest.content_scripts[2]?.run_at).toBe('document_idle');
  });

  it('omits update_url when targeting the listed AMO channel and honors YTPP_GECKO_ID env', () => {
    process.env.YTPP_GECKO_ID = 'env-ytpp@example.org';
    const fromEnv = buildManifest({ amoChannel: 'unlisted' });
    expect(fromEnv.browser_specific_settings.gecko.id).toBe('env-ytpp@example.org');

    const manifest = buildManifest({ geckoId: 'custom-ytpp@example.org', amoChannel: 'listed' });
    expect(manifest.browser_specific_settings.gecko.id).toBe('custom-ytpp@example.org');
    expect(manifest.browser_specific_settings.gecko.update_url).toBeUndefined();
  });
});
