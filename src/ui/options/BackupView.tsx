import type { JSX } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { ELEMENT_CATALOG } from '@features/elements/catalog';
import { SETTINGS_SCHEMA_VERSION } from '@shared/defaults';
import { sendMessage } from '@shared/messages';
import { deepMergeSettings } from '@shared/storage';
import type {
  SponsorBlockStats,
  YTPPFullExportBundle,
  YTPPSettings,
} from '@shared/types';
import { ConfirmButton, ThemeSwitcher } from '../components/Controls';
import {
  BrandMark,
  IconDatabase,
  IconDownload,
  IconExternalLink,
  IconLock,
  IconRefresh,
  IconShield,
  IconUpload,
} from '../components/Icons';
import {
  downloadTextFile,
  getExtensionVersion,
  resetAllSettings,
  type SettingsPatch,
} from '../lib/api';

interface BackupViewProps {
  settings: YTPPSettings;
  sbStats: SponsorBlockStats;
  onReplaceSettings: (next: YTPPSettings) => void;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

export function BackupView({
  settings,
  sbStats,
  onReplaceSettings,
  onUpdateSettings,
  onNotify,
}: BackupViewProps): JSX.Element {
  const [includeHistory, setIncludeHistory] = useState(true);
  const [importError, setImportError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const version = getExtensionVersion();

  const handleExportAll = async () => {
    const bundle: YTPPFullExportBundle = {
      app: 'YTPP',
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      exportedAt: Date.now(),
      settings,
      sponsorBlockStats: sbStats,
    };

    if (includeHistory) {
      const histRes = await sendMessage({ type: 'HISTORY_EXPORT_JSON' });
      if (histRes.ok) {
        bundle.history = histRes.data;
      }
    }

    downloadTextFile(
      `ytpp-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(bundle, null, 2),
      'application/json',
    );
    onNotify('success', 'Full YTPP backup exported');
  };

  const handleImportFile = async (file: File) => {
    setImportError('');
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null) {
        setImportError('Backup file must contain a JSON object.');
        return;
      }
      const obj = parsed as Record<string, unknown>;
      const rawSettings =
        obj.app === 'YTPP' && typeof obj.settings === 'object' && obj.settings !== null
          ? obj.settings
          : obj;

      const validated = deepMergeSettings(rawSettings);
      await onUpdateSettings(validated);
      onReplaceSettings(validated);

      let historyNote = '';
      if (obj.history && typeof obj.history === 'object') {
        const histRes = await sendMessage({ type: 'HISTORY_IMPORT_JSON', data: obj.history });
        if (histRes.ok) {
          historyNote = ` + ${histRes.data.importedVideos} history videos`;
        }
      }

      onNotify('success', `Settings, presets & rules imported${historyNote}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setImportError(`Import failed: ${msg}`);
      onNotify('error', `Import failed: ${msg}`);
    }
  };

  const handleResetDefaults = async () => {
    const fresh = await resetAllSettings();
    onReplaceSettings(fresh);
    onNotify('success', 'All settings reset to factory defaults');
  };

  const handleTurnOffAllFeatures = async () => {
    await onUpdateSettings({
      history: { enabled: false },
      sponsorBlock: { enabled: false, showSubmitButton: false },
      elements: { enabled: false },
      feedFilters: { enabled: false },
      enhancer: {
        speed: { enabled: false, rememberChannelSpeed: false, holdBoostEnabled: false },
        audio: { boostPercent: 100, nightMode: false, monoDownmix: false },
        quality: { enabled: false, targetQuality: 'auto', lockAgainstDowngrade: false },
        codec: {
          enabled: false,
          preset: 'auto',
          blockAv1: false,
          blockVp9: false,
          blockH264: false,
          block60fps: false,
          blockHdr: false,
        },
        playbackGuards: {
          disableStableVolume: false,
          disableAmbientMode: false,
          disableVoiceBoost: false,
          blockAutoDubbed: false,
        },
        ryd: { enabled: false, showRatioBar: false },
        wheelControls: { enabled: false },
        linkCleaner: { enabled: false },
        playbackQol: {
          autoConfirmContinueWatching: false,
          pauseAutoRewindSec: 0,
          autoExitFullscreenOnEnd: false,
          autoPauseOnTabHide: false,
          autoResumeOnTabShow: false,
          channelDefaultTab: 'none',
          enableFrameStepper: false,
        },
        declickbait: { normalizeTitles: false, replaceThumbnails: false },
        playerControls: {
          enabled: false,
          showScreenshot: false,
          showAbLoop: false,
          showBookmark: false,
          showSponsorSubmit: false,
          showCommandPalette: false,
        },
        redirectShortsToWatch: false,
        autoTheaterMode: false,
        disableAutoplay: false,
        singleActiveVideoTab: false,
        showRemainingTime: false,
        alwaysShowRemainingTime: false,
        keyboardShortcutsEnabled: false,
        commandPaletteEnabled: false,
        abLoopEnabled: false,
        bookmarksEnabled: false,
      },
    });
    onNotify('success', 'All features turned OFF (zero-footprint mode)');
  };

  const handleClearSbCache = async () => {
    const res = await sendMessage({ type: 'SB_CLEAR_CACHE' });
    if (res.ok) onNotify('success', 'SponsorBlock segment cache cleared');
    else onNotify('error', res.error);
  };

  return (
    <>
      <section class="ytpp-card ytpp-card-pad" aria-label="Appearance and backup controls">
        <div class="ytpp-section-title">
          <span>Full Configuration Backup &amp; Restore</span>
        </div>

        <p class="ytpp-toggle-desc" style={{ margin: '0 0 12px' }}>
          Export or restore your complete YTPP profile including all settings, custom presets, custom
          CSS selector rules, SponsorBlock preferences, and optionally your local IndexedDB watch history.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeHistory}
              onChange={(e) => setIncludeHistory((e.currentTarget as HTMLInputElement).checked)}
            />
            <span>Include Watch History &amp; Bookmarks in Export</span>
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            class="ytpp-btn ytpp-btn-primary"
            onClick={() => void handleExportAll()}
          >
            <IconDownload size={14} />
            <span>Export Full Backup (JSON)</span>
          </button>

          <button
            type="button"
            class="ytpp-btn"
            onClick={() => fileRef.current?.click()}
          >
            <IconUpload size={14} />
            <span>Import Backup (JSON)</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            class="ytpp-sr-only"
            aria-label="Import YTPP settings backup JSON"
            onChange={(e) => {
              const file = (e.currentTarget as HTMLInputElement).files?.[0];
              if (file) void handleImportFile(file);
              (e.currentTarget as HTMLInputElement).value = '';
            }}
          />

          <button type="button" class="ytpp-btn" onClick={() => void handleClearSbCache()}>
            <IconRefresh size={14} />
            <span>Clear SponsorBlock Cache</span>
          </button>

          <ConfirmButton
            label="Turn Off All Features"
            confirmLabel="Confirm Turn Off All"
            className="ytpp-btn ytpp-btn-sm"
            onConfirm={handleTurnOffAllFeatures}
          />

          <ConfirmButton
            label="Reset All Settings to Defaults"
            confirmLabel="Confirm Factory Reset"
            onConfirm={handleResetDefaults}
          />
        </div>

        {importError ? (
          <div class="ytpp-field-error" style={{ marginTop: '8px' }}>
            {importError}
          </div>
        ) : null}
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Appearance preference">
        <div class="ytpp-section-title">
          <span>Interface Theme</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
          <span class="ytpp-toggle-desc">
            Choose System adaptive, Studio Dark, or Clean Light mode across Popup and Dashboard.
          </span>
          <ThemeSwitcher
            theme={settings.uiTheme}
            onChange={(uiTheme) => void onUpdateSettings({ uiTheme })}
          />
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Privacy and security manifesto">
        <div class="ytpp-section-title">
          <span>Privacy &amp; Security Manifesto</span>
          <span class="ytpp-badge ytpp-badge-emerald">Zero Telemetry</span>
        </div>

        <div class="ytpp-manifesto-grid">
          <div class="ytpp-manifesto-item">
            <IconShield size={18} />
            <div>
              <strong style={{ fontSize: '13px' }}>Zero Analytics or Tracking</strong>
              <p class="ytpp-toggle-desc" style={{ margin: '3px 0 0' }}>
                Declares <code>data_collection_permissions: none</code> in Firefox MV3 manifest. Zero
                telemetry endpoints, zero external font/CDN requests, 100% self-contained offline UI.
              </p>
            </div>
          </div>

          <div class="ytpp-manifesto-item">
            <IconDatabase size={18} />
            <div>
              <strong style={{ fontSize: '13px' }}>Local-Only IndexedDB History</strong>
              <p class="ytpp-toggle-desc" style={{ margin: '3px 0 0' }}>
                Watch sessions, smart resume timestamps, and bookmarks stay exclusively in your local
                extension origin — immune to YouTube site-data clears and never synced to third-party servers.
              </p>
            </div>
          </div>

          <div class="ytpp-manifesto-item">
            <IconLock size={18} />
            <div>
              <strong style={{ fontSize: '13px' }}>k-Anonymity SponsorBlock Lookups</strong>
              <p class="ytpp-toggle-desc" style={{ margin: '3px 0 0' }}>
                Only a 4-character SHA-256 hash prefix is sent to SponsorBlock (HTTPS-only), so servers
                never learn which specific YouTube video you are watching.
              </p>
            </div>
          </div>

          <div class="ytpp-manifesto-item">
            <IconShield size={18} />
            <div>
              <strong style={{ fontSize: '13px' }}>Strict MV3 CSP &amp; Zero innerHTML</strong>
              <p class="ytpp-toggle-desc" style={{ margin: '3px 0 0' }}>
                Enforces <code>script-src &apos;self&apos;; object-src &apos;none&apos;</code>, Preact
                escaped JSX, Shadow DOM isolation for page overlays, and injection-safe CSS selector validation.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad ytpp-nothing-hero-card" aria-label="About YTPP Nothing (YT)">
        <div class="ytpp-nothing-hero-dots ytpp-dot-matrix" aria-hidden="true" />
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '10px', position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <BrandMark size={40} />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                <strong class="ytpp-mono" style={{ fontSize: '15px', letterSpacing: '0.04em' }}>
                  YTPP — Nothing (YT)
                </strong>
                <span class="ytpp-nothing-pill">
                  <span class="ytpp-red-dot" aria-hidden="true" />
                  <span>v{version}</span>
                </span>
              </div>
              <div class="ytpp-toggle-desc" style={{ marginTop: '2px' }}>
                Precision Control for YouTube on Firefox MV3 (Gecko 128+ Desktop &amp; Android)
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <a
              href="https://github.com/mheci/ytpp"
              target="_blank"
              rel="noopener noreferrer"
              class="ytpp-btn ytpp-btn-sm"
            >
              <span>GitHub Repository</span>
              <IconExternalLink size={12} />
            </a>
            <a
              href="https://github.com/mheci/ytpp/releases"
              target="_blank"
              rel="noopener noreferrer"
              class="ytpp-btn ytpp-btn-sm"
            >
              <span>Releases &amp; Auto-Updates</span>
              <IconExternalLink size={12} />
            </a>
          </div>
        </div>

        <p class="ytpp-toggle-desc" style={{ margin: 0, position: 'relative' }}>
          AMO-signed Firefox MV3 WebExtension with zero telemetry, local IndexedDB session history &amp;
          smart resume, k-anonymous SponsorBlock, {ELEMENT_CATALOG.length}-rule zero-FOUC Element Controller,
          Playback Quality &amp; Codec Lock, Audio &amp; Visual Playback Guards, and automatic signed Firefox
          updates via GitHub Releases.
        </p>
      </section>
    </>
  );
}
