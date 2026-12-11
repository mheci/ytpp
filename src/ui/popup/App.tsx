import type { JSX } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { createDefaultSettings, DEFAULT_SPONSORBLOCK_STATS } from '@shared/defaults';
import type {
  ActiveVideoState,
  HistoryAnalytics,
  SponsorBlockStats,
  VideoHistoryRecord,
  YTPPSettings,
} from '@shared/types';
import { formatDurationHuman } from '@shared/youtube';
import { ToastBanner, ToggleSwitch, type ToastMessage } from '../components/Controls';
import {
  BrandMark,
  IconExternalLink,
  IconHistory,
  IconLayers,
  IconMoon,
  IconShield,
  IconSliders,
  IconSun,
} from '../components/Icons';
import {
  cycleTheme,
  fetchActiveTabContext,
  fetchHistoryAnalytics,
  fetchSettings,
  fetchSponsorBlockStats,
  fetchUnfinishedVideos,
  formatPageTypeLabel,
  getExtensionVersion,
  openDashboard,
  patchSettings,
  subscribeSettings,
  type ActiveTabContext,
  type SettingsPatch,
} from '../lib/api';
import { applyTheme } from '../lib/theme';
import { ContinueWatchingTab } from './ContinueWatchingTab';
import { ElementsTab } from './ElementsTab';
import { QuickControlsTab } from './QuickControlsTab';
import { SponsorBlockTab } from './SponsorBlockTab';

type PopupTab = 'quick' | 'elements' | 'continue' | 'sponsorblock';

function getTodayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function PopupApp(): JSX.Element {
  const [settings, setSettings] = useState<YTPPSettings>(() => createDefaultSettings());
  const [activeTab, setActiveTab] = useState<PopupTab>('quick');
  const [tabContext, setTabContext] = useState<ActiveTabContext>({
    tabId: null,
    url: '',
    isYouTube: false,
    pageType: 'not_youtube',
    videoState: null,
  });
  const [unfinished, setUnfinished] = useState<VideoHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [analytics, setAnalytics] = useState<HistoryAnalytics | null>(null);
  const [sbStats, setSbStats] = useState<SponsorBlockStats>(() => ({
    ...DEFAULT_SPONSORBLOCK_STATS,
    byCategory: {},
  }));
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const notify = useCallback((kind: ToastMessage['kind'], text: string) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;

    // Independent non-blocking loads so a cold/slow tab IPC never delays popup render
    void (async () => {
      try {
        const loadedSettings = await fetchSettings();
        if (!active) return;
        setSettings(loadedSettings);
        applyTheme(loadedSettings.uiTheme);
      } catch {
        // Keep safe defaults
      }
    })();

    void (async () => {
      try {
        const ctx = await fetchActiveTabContext();
        if (!active) return;
        setTabContext(ctx);
      } catch {
        // Keep idle tab context
      }
    })();

    void (async () => {
      try {
        const stats = await fetchSponsorBlockStats();
        if (!active) return;
        setSbStats(stats);
      } catch {
        // Keep zero stats
      }
    })();

    void (async () => {
      try {
        const histAnalytics = await fetchHistoryAnalytics(7);
        if (!active) return;
        setAnalytics(histAnalytics);
      } catch {
        // Ignore
      }
    })();

    void (async () => {
      try {
        const queue = await fetchUnfinishedVideos(10);
        if (!active) return;
        setUnfinished(queue);
      } catch {
        // Ignore
      } finally {
        if (active) setLoadingHistory(false);
      }
    })();

    const unsub = subscribeSettings((next) => {
      setSettings(next);
      applyTheme(next.uiTheme);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleUpdateSettings = useCallback(async (patch: SettingsPatch) => {
    const next = await patchSettings(patch);
    setSettings(next);
    applyTheme(next.uiTheme);
  }, []);

  const handleReplaceSettings = useCallback((next: YTPPSettings) => {
    setSettings(next);
    applyTheme(next.uiTheme);
  }, []);

  const handleMasterToggle = async (enabled: boolean) => {
    await handleUpdateSettings({ enabled });
    notify('info', enabled ? 'YTPP enabled' : 'YTPP paused globally');
  };

  const handleCycleTheme = async () => {
    const nextTheme = cycleTheme(settings.uiTheme);
    await handleUpdateSettings({ uiTheme: nextTheme });
    notify('info', `Theme: ${nextTheme}`);
  };

  const handleVideoStateChange = (videoState: ActiveVideoState) => {
    setTabContext((prev) => ({ ...prev, videoState }));
  };

  const todayWatchSec =
    analytics?.daily.find((d) => d.date === getTodayKey())?.activeWatchTimeSec ?? 0;

  const shortVersion = `v${getExtensionVersion().split('.').slice(0, 2).join('.')}`;

  return (
    <div class="ytpp-popup">
      <header class="ytpp-popup-header">
        <div class="ytpp-popup-brand">
          <BrandMark size={22} idPrefix="popup-prism" className="ytpp-popup-logo" />
          <div class="ytpp-popup-title-wrap">
            <h1 class="ytpp-popup-title" title={`YTPP — Prism for YouTube v${getExtensionVersion()}`}>
              YTPP
            </h1>
            <span class="ytpp-popup-ver ytpp-mono">{shortVersion}</span>
          </div>
          <span class={`ytpp-badge ${tabContext.isYouTube ? 'ytpp-badge-accent' : ''}`}>
            {formatPageTypeLabel(tabContext.pageType)}
          </span>
        </div>

        <div class="ytpp-popup-actions">
          <ToggleSwitch
            id="ytpp-master-toggle"
            label="Master power switch"
            checked={settings.enabled}
            onChange={(val) => void handleMasterToggle(val)}
            compact
          />

          <button
            type="button"
            class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
            aria-label={`Switch theme (current: ${settings.uiTheme})`}
            title={`Theme: ${settings.uiTheme}`}
            onClick={() => void handleCycleTheme()}
          >
            {settings.uiTheme === 'light' ? <IconSun size={14} /> : <IconMoon size={14} />}
          </button>

          <button
            type="button"
            class="ytpp-btn ytpp-btn-icon-sm"
            aria-label="Open Full Dashboard"
            title="Open Full Dashboard"
            onClick={() => void openDashboard()}
          >
            <IconExternalLink size={13} />
          </button>
        </div>
      </header>

      <nav class="ytpp-popup-tabs" role="tablist" aria-label="YTPP popup sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'quick'}
          class="ytpp-popup-tab"
          onClick={() => setActiveTab('quick')}
        >
          <IconSliders size={14} />
          <span>Quick</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'elements'}
          class="ytpp-popup-tab"
          onClick={() => setActiveTab('elements')}
        >
          <IconLayers size={14} />
          <span>Elements</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'continue'}
          class="ytpp-popup-tab"
          onClick={() => setActiveTab('continue')}
        >
          <IconHistory size={14} />
          <span>Continue</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sponsorblock'}
          class="ytpp-popup-tab"
          onClick={() => setActiveTab('sponsorblock')}
        >
          <IconShield size={14} />
          <span>Sponsor</span>
        </button>
      </nav>

      <main class="ytpp-popup-content">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {activeTab === 'quick' ? (
          <QuickControlsTab
            settings={settings}
            tabContext={tabContext}
            onUpdateSettings={handleUpdateSettings}
            onReplaceSettings={handleReplaceSettings}
            onVideoStateChange={handleVideoStateChange}
            onNotify={notify}
          />
        ) : null}

        {activeTab === 'elements' ? (
          <ElementsTab
            settings={settings}
            pageType={tabContext.pageType}
            onUpdateSettings={handleUpdateSettings}
          />
        ) : null}

        {activeTab === 'continue' ? (
          <ContinueWatchingTab videos={unfinished} loading={loadingHistory} />
        ) : null}

        {activeTab === 'sponsorblock' ? (
          <SponsorBlockTab
            settings={settings}
            stats={sbStats}
            videoState={tabContext.videoState}
            onUpdateSettings={handleUpdateSettings}
            onNotify={notify}
          />
        ) : null}
      </main>

      <footer class="ytpp-mini-stats" aria-label="Live statistics summary">
        <div class="ytpp-mini-stat">
          <span class="ytpp-mini-stat-label">Today</span>
          <span class="ytpp-mini-stat-val ytpp-num">
            {formatDurationHuman(todayWatchSec)}
          </span>
        </div>
        <div class="ytpp-mini-stat">
          <span class="ytpp-mini-stat-label">Unfinished</span>
          <span class="ytpp-mini-stat-val ytpp-num">
            {analytics?.unfinishedVideosCount ?? unfinished.length}
          </span>
        </div>
        <div class="ytpp-mini-stat">
          <span class="ytpp-mini-stat-label">SB Saved</span>
          <span class="ytpp-mini-stat-val ytpp-mini-stat-val-emerald ytpp-num">
            {sbStats.segmentsSkipped} · {formatDurationHuman(sbStats.timeSavedSec)}
          </span>
        </div>
      </footer>
    </div>
  );
}
