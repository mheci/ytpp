import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { CATEGORY_LIST, getCategoryColor, getCategoryPolicy } from '@features/sponsorblock/categories';
import { sendMessage } from '@shared/messages';
import type {
  CategorySkipPolicy,
  SponsorBlockStats,
  SponsorBlockUserInfo,
  SponsorCategory,
  YTPPSettings,
} from '@shared/types';
import { formatDurationHuman } from '@shared/youtube';
import { ToggleSwitch } from '../components/Controls';
import {
  IconCopy,
  IconEye,
  IconLock,
  IconPlus,
  IconRefresh,
  IconShield,
  IconTrash,
} from '../components/Icons';
import type { SettingsPatch } from '../lib/api';

interface SponsorBlockViewProps {
  settings: YTPPSettings;
  stats: SponsorBlockStats;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const POLICIES: ReadonlyArray<{ value: CategorySkipPolicy; label: string }> = [
  { value: 'auto-skip', label: 'Auto-Skip' },
  { value: 'manual-skip', label: 'Manual Skip Prompt' },
  { value: 'show-only', label: 'Show on Seekbar' },
  { value: 'ignore', label: 'Ignore (Off)' },
];

export function SponsorBlockView({
  settings,
  stats,
  onUpdateSettings,
  onNotify,
}: SponsorBlockViewProps): JSX.Element {
  const sb = settings.sponsorBlock;
  const [serverDraft, setServerDraft] = useState(sb.apiBaseUrl);
  const [serverError, setServerError] = useState('');
  const [whitelistInput, setWhitelistInput] = useState('');
  const [showUserId, setShowUserId] = useState(false);
  const [userIdDraft, setUserIdDraft] = useState(sb.userId);
  const [userInfo, setUserInfo] = useState<SponsorBlockUserInfo | null>(null);
  const [loadingUserInfo, setLoadingUserInfo] = useState(false);

  const handleSaveServerUrl = async () => {
    const trimmed = serverDraft.trim().replace(/\/+$/, '');
    if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) {
      setServerError('Server URL must be a valid HTTPS URL (e.g. https://sponsor.ajay.app).');
      return;
    }
    setServerError('');
    await onUpdateSettings({ sponsorBlock: { apiBaseUrl: trimmed } });
    onNotify('success', 'SponsorBlock server URL updated');
  };

  const handlePolicy = async (cat: SponsorCategory, policy: CategorySkipPolicy) => {
    await onUpdateSettings({
      sponsorBlock: {
        categoryPolicies: {
          ...sb.categoryPolicies,
          [cat]: policy,
        },
      },
    });
  };

  const handleColor = async (cat: SponsorCategory, color: string) => {
    await onUpdateSettings({
      sponsorBlock: {
        categoryColors: {
          ...sb.categoryColors,
          [cat]: color,
        },
      },
    });
  };

  const handleAddWhitelist = async () => {
    const clean = whitelistInput.trim();
    if (!clean) return;
    if (sb.whitelistedChannels.includes(clean)) {
      onNotify('info', 'Channel is already whitelisted');
      return;
    }
    await onUpdateSettings({
      sponsorBlock: {
        whitelistedChannels: [...sb.whitelistedChannels, clean],
      },
    });
    setWhitelistInput('');
    onNotify('success', `Whitelisted ${clean}`);
  };

  const handleRemoveWhitelist = async (channel: string) => {
    await onUpdateSettings({
      sponsorBlock: {
        whitelistedChannels: sb.whitelistedChannels.filter((c) => c !== channel),
      },
    });
    onNotify('info', `Removed ${channel} from whitelist`);
  };

  const handleSaveUserId = async () => {
    const clean = userIdDraft.trim();
    if (clean && clean.length < 30) {
      onNotify('error', 'SponsorBlock Private User ID should be at least 30 characters.');
      return;
    }
    await onUpdateSettings({ sponsorBlock: { userId: clean } });
    onNotify('success', 'SponsorBlock Private User ID saved');
  };

  const handleCopyUserId = async () => {
    if (!sb.userId) return;
    try {
      await navigator.clipboard.writeText(sb.userId);
      onNotify('success', 'Private User ID copied to clipboard');
    } catch {
      onNotify('error', 'Clipboard write unavailable');
    }
  };

  const handleFetchUserInfo = async () => {
    setLoadingUserInfo(true);
    const res = await sendMessage({ type: 'SB_GET_USER_INFO' });
    setLoadingUserInfo(false);
    if (res.ok && res.data) {
      setUserInfo(res.data);
      onNotify('success', 'Loaded SponsorBlock community stats');
    } else {
      onNotify('error', res.ok ? 'No community stats found for this User ID' : res.error);
    }
  };

  return (
    <>
      <section class="ytpp-card ytpp-card-pad">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span class="ytpp-badge ytpp-badge-emerald">
              <IconLock size={11} />
              <span>k-Anonymity SHA-256 Prefix (4 chars)</span>
            </span>
            <span class="ytpp-badge ytpp-num">
              {stats.segmentsSkipped} Skips · {formatDurationHuman(stats.timeSavedSec)} Saved
            </span>
          </div>
        </div>
        <p class="ytpp-toggle-desc" style={{ margin: '0 0 12px' }}>
          YTPP never sends your full YouTube video ID to SponsorBlock servers. It computes a SHA-256 hash
          locally and queries only the first 4 hex characters, filtering matching segments on-device.
        </p>

        <div class="ytpp-grid-2">
          <div>
            <ToggleSwitch
              id="ytpp-sb-enabled"
              label="Enable SponsorBlock"
              description="Automatically skip or highlight community-submitted sponsor segments."
              checked={sb.enabled}
              onChange={(enabled) => void onUpdateSettings({ sponsorBlock: { enabled } })}
            />
            <ToggleSwitch
              id="ytpp-sb-bar"
              label="Show Segments on Progress Bar"
              description="Color-code sponsor, intro, and highlight segments on the YouTube scrubber."
              checked={sb.showProgressBarSegments}
              onChange={(showProgressBarSegments) =>
                void onUpdateSettings({ sponsorBlock: { showProgressBarSegments } })
              }
            />
            <ToggleSwitch
              id="ytpp-sb-notice"
              label="Show Skip Notice with Unskip & Vote"
              description="Display a floating toast with Unskip, Upvote, and Downvote buttons."
              checked={sb.showSkipNotice}
              onChange={(showSkipNotice) =>
                void onUpdateSettings({ sponsorBlock: { showSkipNotice } })
              }
            />
            <ToggleSwitch
              id="ytpp-sb-submit"
              label="Show Segment Submitter Button"
              description="Add a quick segment submission trigger to the YouTube player controls."
              checked={sb.showSubmitButton}
              onChange={(showSubmitButton) =>
                void onUpdateSettings({ sponsorBlock: { showSubmitButton } })
              }
            />
            <ToggleSwitch
              id="ytpp-sb-viewcount"
              label="Send Anonymous Skip View Ping"
              description="Optionally notify SponsorBlock when a segment is skipped (off by default for privacy)."
              checked={sb.trackViewCount}
              onChange={(trackViewCount) =>
                void onUpdateSettings({ sponsorBlock: { trackViewCount } })
              }
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-sb-server">
                <span>SponsorBlock Server URL (HTTPS only)</span>
              </label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  id="ytpp-sb-server"
                  type="url"
                  class="ytpp-input ytpp-mono"
                  value={serverDraft}
                  onInput={(e) => {
                    setServerDraft((e.currentTarget as HTMLInputElement).value);
                    setServerError('');
                  }}
                />
                <button type="button" class="ytpp-btn" onClick={() => void handleSaveServerUrl()}>
                  Save
                </button>
              </div>
              {serverError ? <span class="ytpp-field-error">{serverError}</span> : null}
            </div>

            <div class="ytpp-grid-2">
              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-sb-mindur">
                  <span>Min Duration (s)</span>
                </label>
                <input
                  id="ytpp-sb-mindur"
                  type="number"
                  min={0}
                  max={30}
                  step={0.5}
                  class="ytpp-input ytpp-num"
                  value={sb.minSegmentDurationSec}
                  onChange={(e) =>
                    void onUpdateSettings({
                      sponsorBlock: {
                        minSegmentDurationSec: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    })
                  }
                />
              </div>

              <div class="ytpp-field">
                <label class="ytpp-field-label" htmlFor="ytpp-sb-minvotes">
                  <span>Min Votes Threshold</span>
                </label>
                <input
                  id="ytpp-sb-minvotes"
                  type="number"
                  min={-10}
                  max={100}
                  class="ytpp-input ytpp-num"
                  value={sb.minVotes}
                  onChange={(e) =>
                    void onUpdateSettings({
                      sponsorBlock: {
                        minVotes: Number((e.currentTarget as HTMLInputElement).value),
                      },
                    })
                  }
                />
              </div>
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-sb-timeout">
                <span>Skip Notice &amp; Unskip Timeout</span>
                <span class="ytpp-mono">{sb.skipNoticeDurationSec}s</span>
              </label>
              <input
                id="ytpp-sb-timeout"
                type="range"
                class="ytpp-range"
                min={1}
                max={20}
                value={sb.skipNoticeDurationSec}
                onInput={(e) =>
                  void onUpdateSettings({
                    sponsorBlock: {
                      skipNoticeDurationSec: Number((e.currentTarget as HTMLInputElement).value),
                    },
                  })
                }
              />
            </div>
          </div>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="SponsorBlock categories matrix">
        <div class="ytpp-section-title">
          <span>Category Skip Policies ({CATEGORY_LIST.length} Categories)</span>
        </div>
        <div class="ytpp-sb-matrix">
          {CATEGORY_LIST.map((cat) => {
            const policy = getCategoryPolicy(cat.id, sb);
            const color = getCategoryColor(cat.id, sb);
            return (
              <div class="ytpp-sb-matrix-row" key={cat.id}>
                <input
                  type="color"
                  class="ytpp-color-input"
                  aria-label={`${cat.name} color`}
                  value={color}
                  onChange={(e) =>
                    void handleColor(cat.id, (e.currentTarget as HTMLInputElement).value)
                  }
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '13px' }}>{cat.name}</div>
                  <div class="ytpp-toggle-desc">{cat.description}</div>
                </div>
                <select
                  aria-label={`${cat.name} policy`}
                  class="ytpp-select"
                  value={policy}
                  disabled={!sb.enabled}
                  onChange={(e) =>
                    void handlePolicy(
                      cat.id,
                      (e.currentTarget as HTMLSelectElement).value as CategorySkipPolicy,
                    )
                  }
                >
                  {POLICIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </section>

      <section class="ytpp-grid-2">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Whitelisted Channels ({sb.whitelistedChannels.length})</span>
          </div>
          <p class="ytpp-toggle-desc" style={{ margin: '0 0 10px' }}>
            SponsorBlock skips are disabled on whitelisted channels (add Channel ID or @handle).
          </p>
          <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
            <label class="ytpp-sr-only" htmlFor="ytpp-sb-wl-input">
              Add channel ID or handle to whitelist
            </label>
            <input
              id="ytpp-sb-wl-input"
              type="text"
              class="ytpp-input"
              placeholder="UC... or @channelhandle"
              value={whitelistInput}
              onInput={(e) => setWhitelistInput((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddWhitelist();
              }}
            />
            <button type="button" class="ytpp-btn ytpp-btn-primary" onClick={() => void handleAddWhitelist()}>
              <IconPlus size={14} />
              <span>Add</span>
            </button>
          </div>

          {sb.whitelistedChannels.length === 0 ? (
            <p class="ytpp-empty-desc">No whitelisted channels.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              {sb.whitelistedChannels.map((channel) => (
                <div class="ytpp-timeline-item" key={channel}>
                  <span class="ytpp-mono">{channel}</span>
                  <button
                    type="button"
                    class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                    aria-label={`Remove ${channel} from whitelist`}
                    onClick={() => void handleRemoveWhitelist(channel)}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Private User ID &amp; Community Stats</span>
            <IconShield size={14} />
          </div>
          <p class="ytpp-toggle-desc" style={{ margin: '0 0 10px' }}>
            Used only when submitting or voting on SponsorBlock segments. Keep your Private User ID
            secret - import an existing SponsorBlock ID if you already have one.
          </p>

          <div class="ytpp-field" style={{ marginBottom: '10px' }}>
            <label class="ytpp-field-label" htmlFor="ytpp-sb-userid">
              <span>Private User ID</span>
            </label>
            <div style={{ display: 'flex', gap: '6px' }}>
              {showUserId ? (
                <input
                  id="ytpp-sb-userid"
                  type="text"
                  class="ytpp-input ytpp-mono"
                  placeholder="Auto-generated on first vote/submit"
                  value={userIdDraft}
                  onInput={(e) => setUserIdDraft((e.currentTarget as HTMLInputElement).value)}
                />
              ) : (
                <input
                  id="ytpp-sb-userid"
                  type="password"
                  class="ytpp-input ytpp-mono"
                  placeholder="Auto-generated on first vote/submit"
                  value={userIdDraft}
                  onInput={(e) => setUserIdDraft((e.currentTarget as HTMLInputElement).value)}
                />
              )}
              <button
                type="button"
                class="ytpp-btn ytpp-btn-icon"
                aria-label={showUserId ? 'Hide Private User ID' : 'Reveal Private User ID'}
                onClick={() => setShowUserId((v) => !v)}
              >
                <IconEye size={14} />
              </button>
              <button
                type="button"
                class="ytpp-btn ytpp-btn-icon"
                aria-label="Copy Private User ID"
                disabled={!sb.userId}
                onClick={() => void handleCopyUserId()}
              >
                <IconCopy size={14} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" class="ytpp-btn ytpp-btn-sm" onClick={() => void handleSaveUserId()}>
              Save / Import User ID
            </button>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-primary ytpp-btn-sm"
              disabled={loadingUserInfo}
              onClick={() => void handleFetchUserInfo()}
            >
              <IconRefresh size={12} />
              <span>{loadingUserInfo ? 'Fetching...' : 'Fetch Community Stats'}</span>
            </button>
          </div>

          {userInfo ? (
            <div class="ytpp-chart-tooltip" style={{ marginTop: '12px' }}>
              <span>
                User: <strong>{userInfo.userName || 'Anonymous'}</strong>
                {userInfo.vip ? ' (VIP)' : ''}
              </span>
              <span>
                Submitted: <strong class="ytpp-num">{userInfo.segmentCount}</strong>
              </span>
              <span>
                Saved Others:{' '}
                <strong class="ytpp-num">{Math.round(userInfo.minutesSaved)}m</strong>
              </span>
              <span>
                Reputation: <strong class="ytpp-num">{userInfo.reputation.toFixed(1)}</strong>
              </span>
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}
