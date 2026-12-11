import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  ELEMENT_CATALOG,
  ELEMENT_CATEGORIES,
  searchElementRules,
} from '@features/elements/catalog';
import type {
  ElementCategory,
  ElementPageScope,
  PageType,
  YTPPSettings,
} from '@shared/types';
import { ToggleSwitch } from '../components/Controls';
import { IconSearch, IconTrash, IconX } from '../components/Icons';
import type { SettingsPatch } from '../lib/api';

interface ElementsTabProps {
  settings: YTPPSettings;
  pageType: PageType | 'not_youtube';
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
}

function pageTypeToScope(pageType: PageType | 'not_youtube'): ElementPageScope | null {
  switch (pageType) {
    case 'home':
    case 'watch':
    case 'shorts':
    case 'search':
    case 'channel':
    case 'subscriptions':
      return pageType;
    default:
      return null;
  }
}

export function ElementsTab({
  settings,
  pageType,
  onUpdateSettings,
}: ElementsTabProps): JSX.Element {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ElementCategory | 'all'>('all');
  const [currentPageFirst, setCurrentPageFirst] = useState(true);

  const enabledSet = useMemo(
    () => new Set(settings.elements.enabledRuleIds),
    [settings.elements.enabledRuleIds],
  );

  const activeScope = pageTypeToScope(pageType);

  const filteredRules = useMemo(() => {
    const matches = searchElementRules(query, category === 'all' ? undefined : category);
    if (!currentPageFirst || !activeScope) return matches;
    return [...matches].sort((a, b) => {
      const aMatch = a.pageScopes.includes(activeScope) ? 1 : 0;
      const bMatch = b.pageScopes.includes(activeScope) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return 0;
    });
  }, [query, category, currentPageFirst, activeScope]);

  const toggleRule = async (ruleId: string, enabled: boolean) => {
    const next = new Set(settings.elements.enabledRuleIds);
    if (enabled) next.add(ruleId);
    else next.delete(ruleId);
    await onUpdateSettings({
      elements: {
        enabled: enabled ? true : settings.elements.enabled,
        activePresetId: 'custom',
        enabledRuleIds: Array.from(next),
      },
    });
  };

  const toggleCustomRule = async (id: string, enabled: boolean) => {
    const next = settings.elements.customRules.map((r) =>
      r.id === id ? { ...r, enabled } : r,
    );
    await onUpdateSettings({ elements: { customRules: next } });
  };

  const deleteCustomRule = async (id: string) => {
    const next = settings.elements.customRules.filter((r) => r.id !== id);
    await onUpdateSettings({ elements: { customRules: next } });
  };

  const totalHiddenCount =
    settings.elements.enabledRuleIds.length +
    settings.elements.customRules.filter((r) => r.enabled).length;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
        <div class="ytpp-search-wrap" style={{ flex: 1 }}>
          <span class="ytpp-search-icon">
            <IconSearch size={14} />
          </span>
          <label class="ytpp-sr-only" htmlFor="ytpp-popup-el-search">
            Search element rules
          </label>
          <input
            id="ytpp-popup-el-search"
            type="search"
            class="ytpp-input ytpp-input-sm ytpp-search-input"
            placeholder={`Search ${ELEMENT_CATALOG.length} element rules...`}
            value={query}
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          />
          {query ? (
            <button
              type="button"
              class="ytpp-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery('')}
            >
              <IconX size={13} />
            </button>
          ) : null}
        </div>
        <span class="ytpp-badge ytpp-badge-accent ytpp-num" title="Hidden element rules active">
          {totalHiddenCount} hidden
        </span>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
        <div class="ytpp-pill-strip" role="group" aria-label="Filter by category">
          <button
            type="button"
            class={`ytpp-pill ${category === 'all' ? 'is-active' : ''}`}
            onClick={() => setCategory('all')}
          >
            All ({ELEMENT_CATALOG.length})
          </button>
          {ELEMENT_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              class={`ytpp-pill ${category === cat.id ? 'is-active' : ''}`}
              onClick={() => setCategory(cat.id)}
            >
              {cat.id.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {activeScope ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: 'var(--ytpp-text-secondary)' }}>
          <span>
            Prioritize <strong style={{ color: 'var(--ytpp-text)' }}>{activeScope}</strong> page rules first
          </span>
          <ToggleSwitch
            id="ytpp-popup-page-first"
            label="Current page first"
            checked={currentPageFirst}
            onChange={setCurrentPageFirst}
            compact
          />
        </div>
      ) : null}

      {settings.elements.customRules.length > 0 ? (
        <section class="ytpp-card ytpp-card-pad" style={{ padding: '9px 10px' }}>
          <div class="ytpp-section-title" style={{ marginBottom: '6px' }}>
            <span>Custom Picker Rules</span>
            <span class="ytpp-badge ytpp-num">{settings.elements.customRules.length}</span>
          </div>
          <div class="ytpp-rule-list">
            {settings.elements.customRules.map((rule) => (
              <div class="ytpp-rule-item" key={rule.id}>
                <div class="ytpp-rule-info">
                  <div class="ytpp-rule-name">{rule.label}</div>
                  <div class="ytpp-rule-desc ytpp-mono">{rule.selector}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <ToggleSwitch
                    id={`ytpp-cr-${rule.id}`}
                    label={`Toggle ${rule.label}`}
                    checked={rule.enabled}
                    onChange={(val) => void toggleCustomRule(rule.id, val)}
                    compact
                  />
                  <button
                    type="button"
                    class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                    aria-label={`Delete ${rule.label}`}
                    onClick={() => void deleteCustomRule(rule.id)}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div class="ytpp-rule-list" aria-label="Element rules list">
        {filteredRules.length === 0 ? (
          <div class="ytpp-empty">
            <p class="ytpp-empty-title">No matching rules</p>
            <p class="ytpp-empty-desc">Try another keyword like shorts, comments, ambient, or sidebar.</p>
          </div>
        ) : (
          filteredRules.slice(0, 60).map((rule) => {
            const isOn = enabledSet.has(rule.id);
            const isPageScoped = Boolean(activeScope && rule.pageScopes.includes(activeScope));
            return (
              <div class="ytpp-rule-item" key={rule.id}>
                <div class="ytpp-rule-info">
                  <div class="ytpp-rule-name">
                    <span>{rule.name}</span>
                    {isPageScoped ? (
                      <span class="ytpp-badge ytpp-badge-accent" style={{ padding: '0 5px', fontSize: '9.5px' }}>
                        Page
                      </span>
                    ) : null}
                  </div>
                  <div class="ytpp-rule-desc" title={rule.description}>
                    {rule.description}
                  </div>
                </div>
                <ToggleSwitch
                  id={`ytpp-rule-${rule.id}`}
                  label={rule.name}
                  checked={isOn}
                  onChange={(val) => void toggleRule(rule.id, val)}
                  compact
                />
              </div>
            );
          })
        )}
        {filteredRules.length > 60 ? (
          <div style={{ textAlign: 'center', fontSize: '11px', color: 'var(--ytpp-text-muted)', padding: '6px 0' }}>
            Showing 60 of {filteredRules.length} matches — narrow your search or open Full Dashboard.
          </div>
        ) : null}
      </div>
    </>
  );
}
