import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import type { BlockedChannelEntry, YTPPSettings } from '@shared/types';
import { ToggleSwitch } from '../components/Controls';
import { IconFilter, IconPlus, IconTrash, IconX } from '../components/Icons';
import type { SettingsPatch } from '../lib/api';

interface FeedFiltersViewProps {
  settings: YTPPSettings;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

export function FeedFiltersView({
  settings,
  onUpdateSettings,
  onNotify,
}: FeedFiltersViewProps): JSX.Element {
  const ff = settings.feedFilters;
  const [blockChannelInput, setBlockChannelInput] = useState('');
  const [blockChannelSnooze, setBlockChannelSnooze] = useState<'permanent' | '7d' | '30d'>(
    'permanent',
  );
  const [keywordInput, setKeywordInput] = useState('');

  const handleAddBlockedChannel = async () => {
    const clean = blockChannelInput.trim();
    if (!clean) return;
    if (ff.blockedChannels.some((c) => c.identifier.toLowerCase() === clean.toLowerCase())) {
      onNotify('info', `${clean} is already blocked`);
      return;
    }
    const now = Date.now();
    const snoozeUntil =
      blockChannelSnooze === '7d'
        ? now + 7 * 24 * 60 * 60 * 1000
        : blockChannelSnooze === '30d'
          ? now + 30 * 24 * 60 * 60 * 1000
          : null;
    const entry: BlockedChannelEntry = {
      identifier: clean,
      label: clean,
      addedAt: now,
      snoozeUntil,
    };
    await onUpdateSettings({
      feedFilters: {
        enabled: true,
        blockedChannels: [...ff.blockedChannels, entry],
      },
    });
    setBlockChannelInput('');
    onNotify(
      'success',
      snoozeUntil ? `Snoozed ${clean} (${blockChannelSnooze})` : `Blocked channel ${clean}`,
    );
  };

  const handleRemoveBlockedChannel = async (identifier: string) => {
    await onUpdateSettings({
      feedFilters: {
        blockedChannels: ff.blockedChannels.filter((c) => c.identifier !== identifier),
      },
    });
    onNotify('info', `Unblocked ${identifier}`);
  };

  const handleAddKeyword = async () => {
    const clean = keywordInput.trim();
    if (!clean) return;
    if (ff.blockedKeywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
      onNotify('info', `Keyword "${clean}" already exists`);
      return;
    }
    await onUpdateSettings({
      feedFilters: {
        enabled: true,
        blockedKeywords: [...ff.blockedKeywords, clean],
      },
    });
    setKeywordInput('');
    onNotify('success', `Added blocked keyword "${clean}"`);
  };

  const handleRemoveKeyword = async (kw: string) => {
    await onUpdateSettings({
      feedFilters: {
        blockedKeywords: ff.blockedKeywords.filter((k) => k !== kw),
      },
    });
    onNotify('info', `Removed keyword "${kw}"`);
  };

  return (
    <>
      <section class="ytpp-card ytpp-card-pad" aria-label="Feed content filters master">
        <div class="ytpp-section-title">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <IconFilter size={14} />
            <span>Feed Content Filters</span>
          </span>
          <span class={`ytpp-badge ytpp-num ${ff.enabled ? 'ytpp-badge-emerald' : ''}`}>
            {ff.enabled ? 'Active' : 'Off'} · {ff.blockedChannels.length} channels ·{' '}
            {ff.blockedKeywords.length} keywords
          </span>
        </div>

        <ToggleSwitch
          id="ytpp-ff-enabled"
          label="Enable Feed Content Filters"
          description="Filter YouTube home, search, subscription, and sidebar cards locally with zero DOM footprint when disabled."
          checked={ff.enabled}
          onChange={(enabled) => void onUpdateSettings({ feedFilters: { enabled } })}
        />
      </section>

      <section class="ytpp-grid-2" aria-label="Channel blocker and keyword filters">
        <div class="ytpp-card ytpp-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div class="ytpp-section-title" style={{ marginBottom: 0 }}>
            <span>Blocked Channels ({ff.blockedChannels.length})</span>
          </div>

          <div style={{ display: 'flex', gap: '6px' }}>
            <label class="ytpp-sr-only" htmlFor="ytpp-ff-channel-input">
              Channel handle or name to block
            </label>
            <input
              id="ytpp-ff-channel-input"
              type="text"
              class="ytpp-input ytpp-input-sm"
              placeholder="@handle or Channel Name"
              value={blockChannelInput}
              onInput={(e) => setBlockChannelInput((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddBlockedChannel();
              }}
            />
            <select
              aria-label="Block duration"
              class="ytpp-select ytpp-select-sm"
              style={{ width: '115px', flexShrink: 0 }}
              value={blockChannelSnooze}
              onChange={(e) =>
                setBlockChannelSnooze(
                  (e.currentTarget as HTMLSelectElement).value as 'permanent' | '7d' | '30d',
                )
              }
            >
              <option value="permanent">Permanent</option>
              <option value="7d">7d Snooze</option>
              <option value="30d">30d Snooze</option>
            </select>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-sm ytpp-btn-primary"
              onClick={() => void handleAddBlockedChannel()}
            >
              <IconPlus size={13} />
              <span>Block</span>
            </button>
          </div>

          {ff.blockedChannels.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              {ff.blockedChannels.map((ch) => (
                <div class="ytpp-timeline-item" key={ch.identifier}>
                  <span class="ytpp-mono">{ch.label || ch.identifier}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {ch.snoozeUntil ? (
                      <span class="ytpp-badge ytpp-badge-amber" style={{ fontSize: '10px' }}>
                        Snoozed
                      </span>
                    ) : null}
                    <button
                      type="button"
                      class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                      aria-label={`Unblock ${ch.label || ch.identifier}`}
                      onClick={() => void handleRemoveBlockedChannel(ch.identifier)}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p class="ytpp-field-hint" style={{ margin: 0 }}>
              No blocked channels yet. Add an @handle above or use the 1-click Block button in the Popup.
            </p>
          )}
        </div>

        <div class="ytpp-card ytpp-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div class="ytpp-section-title" style={{ marginBottom: 0 }}>
            <span>Blocked Title Keywords ({ff.blockedKeywords.length})</span>
          </div>

          <div style={{ display: 'flex', gap: '6px' }}>
            <label class="ytpp-sr-only" htmlFor="ytpp-ff-kw-input">
              Title keyword or regex to block
            </label>
            <input
              id="ytpp-ff-kw-input"
              type="text"
              class="ytpp-input ytpp-input-sm ytpp-mono"
              placeholder="Keyword or /pattern/i"
              value={keywordInput}
              onInput={(e) => setKeywordInput((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAddKeyword();
              }}
            />
            <button
              type="button"
              class="ytpp-btn ytpp-btn-sm ytpp-btn-primary"
              onClick={() => void handleAddKeyword()}
            >
              <IconPlus size={13} />
              <span>Add</span>
            </button>
          </div>

          {ff.blockedKeywords.length > 0 ? (
            <div class="ytpp-pill-strip">
              {ff.blockedKeywords.map((kw) => (
                <span class="ytpp-kw-chip" key={kw}>
                  <span>{kw}</span>
                  <button
                    type="button"
                    class="ytpp-btn ytpp-btn-ghost"
                    style={{ padding: '0 2px', height: '16px' }}
                    aria-label={`Remove keyword ${kw}`}
                    onClick={() => void handleRemoveKeyword(kw)}
                  >
                    <IconX size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p class="ytpp-field-hint" style={{ margin: 0 }}>
              Matches video titles case-insensitively. Wrap in /pattern/i for safe regular expressions.
            </p>
          )}
        </div>
      </section>

      <section class="ytpp-grid-2" aria-label="Content type toggles and numeric thresholds">
        <div class="ytpp-card ytpp-card-pad">
          <div class="ytpp-section-title">
            <span>Card Type Filters</span>
          </div>
          <ToggleSwitch
            id="ytpp-ff-autodub"
            label="Hide Auto-Dubbed Cards"
            description="Hide feed video cards badged as AI Auto-Dubbed."
            checked={ff.hideAutoDubbedCards}
            disabled={!ff.enabled}
            onChange={(hideAutoDubbedCards) =>
              void onUpdateSettings({ feedFilters: { hideAutoDubbedCards } })
            }
          />
          <ToggleSwitch
            id="ytpp-ff-live"
            label="Hide Live Streams"
            checked={ff.hideLiveStreams}
            disabled={!ff.enabled}
            onChange={(hideLiveStreams) =>
              void onUpdateSettings({ feedFilters: { hideLiveStreams } })
            }
          />
          <ToggleSwitch
            id="ytpp-ff-premieres"
            label="Hide Premieres & Upcoming"
            checked={ff.hidePremieres}
            disabled={!ff.enabled}
            onChange={(hidePremieres) =>
              void onUpdateSettings({ feedFilters: { hidePremieres } })
            }
          />
          <ToggleSwitch
            id="ytpp-ff-mixes"
            label="Hide Mixes & Radio Playlists"
            checked={ff.hideMixes}
            disabled={!ff.enabled}
            onChange={(hideMixes) => void onUpdateSettings({ feedFilters: { hideMixes } })}
          />
        </div>

        <div class="ytpp-card ytpp-card-pad" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div class="ytpp-section-title" style={{ marginBottom: 0 }}>
            <span>Watched State &amp; Thresholds</span>
          </div>
          <div>
            <ToggleSwitch
              id="ytpp-ff-hidewatched"
              label="Hide Watched Cards"
              description="Hide videos with >= 85% watched progress bar."
              checked={ff.hideWatchedCards}
              disabled={!ff.enabled}
              onChange={(hideWatchedCards) =>
                void onUpdateSettings({ feedFilters: { hideWatchedCards } })
              }
            />
            <ToggleSwitch
              id="ytpp-ff-dimwatched"
              label="Dim Watched Cards"
              description="Fade already-watched videos until hovered."
              checked={ff.dimWatchedCards}
              disabled={!ff.enabled}
              onChange={(dimWatchedCards) =>
                void onUpdateSettings({ feedFilters: { dimWatchedCards } })
              }
            />
          </div>

          <div class="ytpp-grid-2">
            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-ff-minviews">
                <span>Min Views (0 = off)</span>
              </label>
              <input
                id="ytpp-ff-minviews"
                type="number"
                min={0}
                step={1000}
                class="ytpp-input ytpp-num"
                disabled={!ff.enabled}
                value={ff.minViews}
                onChange={(e) =>
                  void onUpdateSettings({
                    feedFilters: { minViews: Number((e.currentTarget as HTMLInputElement).value) },
                  })
                }
              />
            </div>

            <div class="ytpp-field">
              <label class="ytpp-field-label" htmlFor="ytpp-ff-maxage">
                <span>Max Age Days (0 = off)</span>
              </label>
              <input
                id="ytpp-ff-maxage"
                type="number"
                min={0}
                max={3650}
                class="ytpp-input ytpp-num"
                disabled={!ff.enabled}
                value={ff.maxAgeDays}
                onChange={(e) =>
                  void onUpdateSettings({
                    feedFilters: {
                      maxAgeDays: Number((e.currentTarget as HTMLInputElement).value),
                    },
                  })
                }
              />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
