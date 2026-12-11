import type { JSX } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { createDefaultSettings, DEFAULT_SPONSORBLOCK_STATS } from '@shared/defaults';
import type { SponsorBlockStats, YTPPSettings } from '@shared/types';
import { ThemeSwitcher, ToastBanner, type ToastMessage } from '../components/Controls';
import {
  BrandMark,
  IconBarChart,
  IconDatabase,
  IconFilter,
  IconHistory,
  IconLayers,
  IconShield,
  IconZap,
} from '../components/Icons';
import {
  fetchSettings,
  fetchSponsorBlockStats,
  getExtensionVersion,
  patchSettings,
  subscribeSettings,
  type SettingsPatch,
} from '../lib/api';
import { applyTheme } from '../lib/theme';
import { BackupView } from './BackupView';
import { ElementsView } from './ElementsView';
import { EnhancerView } from './EnhancerView';
import { FeedFiltersView } from './FeedFiltersView';
import { HistoryView } from './HistoryView';
import { OverviewView } from './OverviewView';
import { SponsorBlockView } from './SponsorBlockView';

export type DashboardTab =
  | 'overview'
  | 'history'
  | 'sponsorblock'
  | 'elements'
  | 'filters'
  | 'enhancer'
  | 'backup';

interface NavMeta {
  id: DashboardTab;
  label: string;
  title: string;
  description: string;
  icon: () => JSX.Element;
}

const NAV_ITEMS: readonly NavMeta[] = [
  {
    id: 'overview',
    label: 'Overview',
    title: 'Overview & Watch Analytics',
    description: 'Module power switches, local watch-time analytics, top channels, and continue watching.',
    icon: () => <IconBarChart size={16} />,
  },
  {
    id: 'history',
    label: 'History',
    title: 'Session History & Bookmarks',
    description: 'Search watched videos, inspect playback sessions, manage bookmarks, and tune Smart Resume.',
    icon: () => <IconHistory size={16} />,
  },
  {
    id: 'sponsorblock',
    label: 'SponsorBlock',
    title: 'SponsorBlock Studio',
    description: 'Configure k-anonymous segment skipping across all 11 categories, whitelists, and your User ID.',
    icon: () => <IconShield size={16} />,
  },
  {
    id: 'elements',
    label: 'Elements',
    title: 'Element Controller',
    description: 'Zero-FOUC presets, 176 YouTube UI rules, Home grid columns, and injection-safe custom CSS.',
    icon: () => <IconLayers size={16} />,
  },
  {
    id: 'filters',
    label: 'Feed Filters',
    title: 'Feed Content Filters',
    description: 'Block channels (with snooze), filter title keywords, and hide live, auto-dubbed, or watched cards.',
    icon: () => <IconFilter size={16} />,
  },
  {
    id: 'enhancer',
    label: 'Playback & Guards',
    title: 'Playback & Guards Studio',
    description: 'Quality & codec lock, audio/visual playback guards, speed, audio, RYD, wheel controls, and shortcuts.',
    icon: () => <IconZap size={16} />,
  },
  {
    id: 'backup',
    label: 'Backup & Privacy',
    title: 'Backup, Privacy & About',
    description: 'Full JSON export/import, turn off all features, factory reset, and privacy guarantees.',
    icon: () => <IconDatabase size={16} />,
  },
];

function parseInitialTab(): DashboardTab {
  if (typeof window === 'undefined') return 'overview';
  const hash = window.location.hash.replace(/^#/, '').toLowerCase();
  const valid = NAV_ITEMS.find((item) => item.id === hash);
  return valid ? valid.id : 'overview';
}

export function OptionsApp(): JSX.Element {
  const [activeTab, setActiveTab] = useState<DashboardTab>(parseInitialTab);
  const [settings, setSettings] = useState<YTPPSettings>(() => createDefaultSettings());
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
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    let active = true;
    Promise.all([fetchSettings(), fetchSponsorBlockStats()]).then(([loaded, stats]) => {
      if (!active) return;
      setSettings(loaded);
      applyTheme(loaded.uiTheme);
      setSbStats(stats);
    });
    const unsub = subscribeSettings((next) => {
      setSettings(next);
      applyTheme(next.uiTheme);
    });
    const onHash = () => setActiveTab(parseInitialTab());
    window.addEventListener('hashchange', onHash);
    return () => {
      active = false;
      unsub();
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const navigate = (tab: DashboardTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined' && window.location.hash !== `#${tab}`) {
      try {
        window.history.replaceState(null, '', `#${tab}`);
      } catch {
        // Ignore in restricted environments
      }
    }
  };

  const handleUpdateSettings = useCallback(async (patch: SettingsPatch) => {
    const next = await patchSettings(patch);
    setSettings(next);
    applyTheme(next.uiTheme);
  }, []);

  const handleReplaceSettings = useCallback((next: YTPPSettings) => {
    setSettings(next);
    applyTheme(next.uiTheme);
  }, []);

  const currentMeta = NAV_ITEMS.find((i) => i.id === activeTab) ?? NAV_ITEMS[0]!;

  return (
    <div class="ytpp-shell">
      <aside class="ytpp-sidebar" aria-label="Dashboard navigation">
        <div class="ytpp-sidebar-brand">
          <BrandMark size={32} className="ytpp-sidebar-logo" />
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <h1 class="ytpp-sidebar-name">YTPP</h1>
              <span class="ytpp-nothing-pill">
                <span class="ytpp-red-dot" aria-hidden="true" />
                <span>(YT)</span>
              </span>
            </div>
            <div class="ytpp-sidebar-sub">NOTHING · v{getExtensionVersion()}</div>
          </div>
        </div>

        <nav class="ytpp-nav">
          {NAV_ITEMS.map((item) => {
            const isCurrent = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                class="ytpp-nav-item"
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => navigate(item.id)}
              >
                <span class="ytpp-nav-item-main">
                  {item.icon()}
                  <span>{item.label}</span>
                </span>
                {isCurrent ? <span class="ytpp-red-dot" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </nav>
      </aside>

      <div class="ytpp-main">
        <header class="ytpp-topbar">
          <div>
            <h2 class="ytpp-topbar-title">{currentMeta.title}</h2>
            <p class="ytpp-topbar-desc">{currentMeta.description}</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ThemeSwitcher
              theme={settings.uiTheme}
              onChange={(uiTheme) => void handleUpdateSettings({ uiTheme })}
            />
          </div>
        </header>

        <main class="ytpp-workspace">
          <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

          {activeTab === 'overview' ? (
            <OverviewView
              settings={settings}
              sbStats={sbStats}
              onUpdateSettings={handleUpdateSettings}
              onNavigate={(t) => navigate(t)}
            />
          ) : null}

          {activeTab === 'history' ? (
            <HistoryView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onNotify={notify}
            />
          ) : null}

          {activeTab === 'sponsorblock' ? (
            <SponsorBlockView
              settings={settings}
              stats={sbStats}
              onUpdateSettings={handleUpdateSettings}
              onNotify={notify}
            />
          ) : null}

          {activeTab === 'elements' ? (
            <ElementsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onReplaceSettings={handleReplaceSettings}
              onNotify={notify}
            />
          ) : null}

          {activeTab === 'filters' ? (
            <FeedFiltersView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onNotify={notify}
            />
          ) : null}

          {activeTab === 'enhancer' ? (
            <EnhancerView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onNotify={notify}
            />
          ) : null}

          {activeTab === 'backup' ? (
            <BackupView
              settings={settings}
              sbStats={sbStats}
              onReplaceSettings={handleReplaceSettings}
              onUpdateSettings={handleUpdateSettings}
              onNotify={notify}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
