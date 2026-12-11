import type { JSX } from 'preact';
import { CATEGORY_LIST, getCategoryColor, getCategoryPolicy } from '@features/sponsorblock/categories';
import type {
  ActiveVideoState,
  CategorySkipPolicy,
  SponsorBlockStats,
  SponsorCategory,
  YTPPSettings,
} from '@shared/types';
import { formatDurationHuman } from '@shared/youtube';
import { ToggleSwitch } from '../components/Controls';
import { IconExternalLink, IconShield } from '../components/Icons';
import { openDashboard, type SettingsPatch } from '../lib/api';

interface SponsorBlockTabProps {
  settings: YTPPSettings;
  stats: SponsorBlockStats;
  videoState: ActiveVideoState | null;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const POLICY_OPTIONS: ReadonlyArray<{ value: CategorySkipPolicy; label: string }> = [
  { value: 'auto-skip', label: 'Auto-Skip' },
  { value: 'manual-skip', label: 'Manual' },
  { value: 'show-only', label: 'Show' },
  { value: 'ignore', label: 'Off' },
];

export function SponsorBlockTab({
  settings,
  stats,
  videoState,
  onUpdateSettings,
  onNotify,
}: SponsorBlockTabProps): JSX.Element {
  const sb = settings.sponsorBlock;
  const isWhitelisted = Boolean(
    videoState?.channelId && sb.whitelistedChannels.includes(videoState.channelId),
  );

  const handlePolicyChange = async (cat: SponsorCategory, policy: CategorySkipPolicy) => {
    await onUpdateSettings({
      sponsorBlock: {
        categoryPolicies: {
          ...sb.categoryPolicies,
          [cat]: policy,
        },
      },
    });
  };

  const handleToggleWhitelist = async () => {
    if (!videoState?.channelId) return;
    const next = isWhitelisted
      ? sb.whitelistedChannels.filter((id) => id !== videoState.channelId)
      : [...sb.whitelistedChannels, videoState.channelId];
    await onUpdateSettings({
      sponsorBlock: { whitelistedChannels: next },
    });
    onNotify(
      'success',
      isWhitelisted
        ? `Removed ${videoState.channelName || videoState.channelId} from whitelist`
        : `Whitelisted ${videoState.channelName || videoState.channelId}`,
    );
  };

  return (
    <>
      <section class="ytpp-card ytpp-card-pad" style={{ padding: '10px 12px' }}>
        <ToggleSwitch
          id="ytpp-popup-sb-master"
          label="SponsorBlock Protection"
          description="Skip sponsors, intros, self-promos & fillers privately"
          checked={sb.enabled}
          tone="emerald"
          onChange={(enabled) => void onUpdateSettings({ sponsorBlock: { enabled } })}
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            marginTop: '8px',
            paddingTop: '8px',
            borderTop: '1px solid var(--ytpp-border)',
            fontSize: '12px',
          }}
        >
          <span>
            <strong class="ytpp-num" style={{ color: 'var(--ytpp-emerald)' }}>
              {stats.segmentsSkipped}
            </strong>{' '}
            skipped ·{' '}
            <strong class="ytpp-num" style={{ color: 'var(--ytpp-emerald)' }}>
              {formatDurationHuman(stats.timeSavedSec)}
            </strong>{' '}
            saved
          </span>
          <button
            type="button"
            class="ytpp-btn ytpp-btn-ghost ytpp-btn-sm"
            onClick={() => void openDashboard('sponsorblock')}
          >
            <span>Studio</span>
            <IconExternalLink size={12} />
          </button>
        </div>

        {videoState?.channelId ? (
          <div style={{ marginTop: '8px' }}>
            <button
              type="button"
              class={`ytpp-btn ytpp-btn-sm ${isWhitelisted ? 'ytpp-btn-emerald' : ''}`}
              style={{ width: '100%' }}
              onClick={() => void handleToggleWhitelist()}
            >
              <IconShield size={13} />
              <span>
                {isWhitelisted
                  ? `Whitelisted: ${videoState.channelName || videoState.channelId}`
                  : `Whitelist ${videoState.channelName || videoState.channelId}`}
              </span>
            </button>
          </div>
        ) : null}
      </section>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
        {CATEGORY_LIST.map((cat) => {
          const policy = getCategoryPolicy(cat.id, sb);
          const color = getCategoryColor(cat.id, sb);
          return (
            <div class="ytpp-sb-row" key={cat.id}>
              <div class="ytpp-sb-cat" title={cat.description}>
                <span class="ytpp-color-dot" style={{ backgroundColor: color }} />
                <span>{cat.shortName}</span>
              </div>
              <label class="ytpp-sr-only" htmlFor={`ytpp-sb-pol-${cat.id}`}>
                {cat.name} skip mode
              </label>
              <select
                id={`ytpp-sb-pol-${cat.id}`}
                class="ytpp-select ytpp-select-sm"
                style={{ width: '112px' }}
                disabled={!sb.enabled}
                value={policy}
                onChange={(e) =>
                  void handlePolicyChange(
                    cat.id,
                    (e.currentTarget as HTMLSelectElement).value as CategorySkipPolicy,
                  )
                }
              >
                {POLICY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </>
  );
}
