export type AmoChannel = 'unlisted' | 'listed';

export interface ManifestBuildOptions {
  version?: string;
  geckoId?: string;
  amoChannel?: string;
}

export interface FirefoxMV3Manifest {
  manifest_version: 3;
  name: string;
  short_name: string;
  version: string;
  description: string;
  homepage_url: string;
  icons: Record<string, string>;
  action: {
    default_title: string;
    default_popup: string;
    default_icon: Record<string, string>;
  };
  options_ui: {
    page: string;
    open_in_tab: boolean;
  };
  background: {
    scripts: string[];
  };
  content_scripts: Array<{
    matches: string[];
    js: string[];
    run_at: 'document_start' | 'document_end' | 'document_idle';
    world?: 'MAIN' | 'ISOLATED';
  }>;
  permissions: string[];
  host_permissions: string[];
  content_security_policy: {
    extension_pages: string;
  };
  browser_specific_settings: {
    gecko: {
      id: string;
      strict_min_version: string;
      update_url?: string;
      data_collection_permissions: {
        required: string[];
      };
    };
  };
}

export const DEFAULT_GECKO_ID = 'ytpp@ytpp.dev';
export const YTPP_HOMEPAGE_URL = 'https://github.com/mheci/ytpp';
export const YTPP_UPDATE_URL = 'https://raw.githubusercontent.com/mheci/ytpp/main/updates.json';

export function buildManifest(options: ManifestBuildOptions = {}): FirefoxMV3Manifest {
  const version = options.version?.trim() || '2.0.1';
  const geckoId =
    options.geckoId?.trim() ||
    (typeof process !== 'undefined' ? process.env.YTPP_GECKO_ID?.trim() : undefined) ||
    DEFAULT_GECKO_ID;

  const rawChannel = (
    options.amoChannel?.trim() ||
    (typeof process !== 'undefined' ? process.env.YTPP_AMO_CHANNEL?.trim() : undefined) ||
    'unlisted'
  ).toLowerCase();

  const gecko: FirefoxMV3Manifest['browser_specific_settings']['gecko'] = {
    id: geckoId,
    strict_min_version: '128.0',
    data_collection_permissions: {
      required: ['none'],
    },
  };

  // Mozilla AMO strictly forbids `update_url` on listed add-ons, while unlisted
  // self-hosted releases use it for automatic Firefox updates.
  if (rawChannel !== 'listed') {
    gecko.update_url = YTPP_UPDATE_URL;
  }

  return {
    manifest_version: 3,
    name: 'YTPP — Prism for YouTube',
    short_name: 'YTPP',
    version,
    description:
      'Privacy-first Firefox MV3 suite for YouTube: Session History & Smart Resume, k-anonymity SponsorBlock, 168-Rule Element Controller, and Playback Quality & Codec Lock.',
    homepage_url: YTPP_HOMEPAGE_URL,
    icons: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '96': 'icons/icon-96.png',
      '128': 'icons/icon-128.png',
    },
    action: {
      default_title: 'YTPP — Prism for YouTube',
      default_popup: 'popup.html',
      default_icon: {
        '16': 'icons/icon-16.png',
        '32': 'icons/icon-32.png',
        '48': 'icons/icon-48.png',
      },
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    background: {
      scripts: ['background.js'],
    },
    content_scripts: [
      {
        matches: ['https://*.youtube.com/*'],
        js: ['main-world-bridge.js'],
        run_at: 'document_start',
        world: 'MAIN',
      },
      {
        matches: ['https://*.youtube.com/*'],
        js: ['early.js'],
        run_at: 'document_start',
      },
      {
        matches: ['https://*.youtube.com/*'],
        js: ['content.js'],
        run_at: 'document_idle',
      },
    ],
    permissions: ['storage', 'tabs', 'alarms', 'unlimitedStorage'],
    host_permissions: [
      'https://*.youtube.com/*',
      'https://sponsor.ajay.app/*',
      'https://returnyoutubedislikeapi.com/*',
    ],
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none';",
    },
    browser_specific_settings: {
      gecko,
    },
  };
}
