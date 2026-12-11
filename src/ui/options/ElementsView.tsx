import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  ELEMENT_CATALOG,
  ELEMENT_CATEGORIES,
  getRulesByCategory,
  searchElementRules,
} from '@features/elements/catalog';
import { validateCustomSelector } from '@features/elements/css-engine';
import { BUILT_IN_PRESETS, getAllPresets, resolvePresetRuleIds } from '@features/elements/presets';
import { sendMessage } from '@shared/messages';
import type {
  CustomElementRule,
  ElementCategory,
  ElementPreset,
  YTPPSettings,
} from '@shared/types';
import { ToggleSwitch } from '../components/Controls';
import { IconCheck, IconPlus, IconSearch, IconTrash, IconX } from '../components/Icons';
import type { SettingsPatch } from '../lib/api';

interface ElementsViewProps {
  settings: YTPPSettings;
  onUpdateSettings: (patch: SettingsPatch) => Promise<void>;
  onReplaceSettings: (next: YTPPSettings) => void;
  onNotify: (kind: 'info' | 'success' | 'error', text: string) => void;
}

const GRID_OPTIONS: ReadonlyArray<{ value: number | null; label: string }> = [
  { value: null, label: 'Default' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 4, label: '4' },
  { value: 5, label: '5' },
  { value: 6, label: '6' },
];

export function ElementsView({
  settings,
  onUpdateSettings,
  onReplaceSettings,
  onNotify,
}: ElementsViewProps): JSX.Element {
  const el = settings.elements;
  const [selectedCategory, setSelectedCategory] = useState<ElementCategory | 'all'>('all');
  const [query, setQuery] = useState('');

  // Custom preset form
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');

  // Custom selector form
  const [customLabel, setCustomLabel] = useState('');
  const [customSelector, setCustomSelector] = useState('');
  const [customMode, setCustomMode] = useState<'hide' | 'blur' | 'dim'>('hide');

  const enabledSet = useMemo(() => new Set(el.enabledRuleIds), [el.enabledRuleIds]);
  const allPresets = useMemo(() => getAllPresets(el.customPresets), [el.customPresets]);

  const visibleRules = useMemo(
    () => searchElementRules(query, selectedCategory === 'all' ? undefined : selectedCategory),
    [query, selectedCategory],
  );

  const selectorValidation = useMemo(() => {
    if (!customSelector.trim()) return null;
    return validateCustomSelector(customSelector);
  }, [customSelector]);

  const handleApplyPreset = async (preset: ElementPreset) => {
    const resolvedIds = resolvePresetRuleIds(preset);
    const res = await sendMessage({
      type: 'ELEMENTS_APPLY_PRESET',
      presetId: preset.id,
      enabledRuleIds: resolvedIds,
      homeGridColumns: preset.homeGridColumns,
    });
    if (res.ok) {
      onReplaceSettings(res.data);
    } else {
      await onUpdateSettings({
        elements: {
          enabled: resolvedIds.length > 0 ? true : el.enabled,
          activePresetId: preset.id,
          enabledRuleIds: resolvedIds,
          homeGridColumns:
            preset.homeGridColumns !== undefined ? preset.homeGridColumns : el.homeGridColumns,
        },
      });
    }
    onNotify('success', `Applied "${preset.name}" preset (${resolvedIds.length} rules)`);
  };

  const handleSaveCustomPreset = async () => {
    const trimmed = presetName.trim();
    if (!trimmed) {
      onNotify('error', 'Enter a name for your custom preset');
      return;
    }
    const slug = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const newPreset: ElementPreset = {
      id: `user-${slug || 'preset'}-${Date.now().toString(36)}`,
      name: trimmed,
      description: presetDesc.trim() || `Custom preset with ${el.enabledRuleIds.length} hidden rules.`,
      builtIn: false,
      enabledRuleIds: [...el.enabledRuleIds],
      homeGridColumns: el.homeGridColumns,
    };
    await onUpdateSettings({
      elements: {
        activePresetId: newPreset.id,
        customPresets: [...el.customPresets, newPreset],
      },
    });
    setPresetName('');
    setPresetDesc('');
    onNotify('success', `Saved custom preset "${newPreset.name}"`);
  };

  const handleDeleteCustomPreset = async (presetId: string) => {
    await onUpdateSettings({
      elements: {
        activePresetId: el.activePresetId === presetId ? 'custom' : el.activePresetId,
        customPresets: el.customPresets.filter((p) => p.id !== presetId),
      },
    });
    onNotify('info', 'Custom preset deleted');
  };

  const handleToggleRule = async (ruleId: string, enabled: boolean) => {
    const next = new Set(el.enabledRuleIds);
    if (enabled) next.add(ruleId);
    else next.delete(ruleId);
    await onUpdateSettings({
      elements: {
        enabled: enabled ? true : el.enabled,
        activePresetId: 'custom',
        enabledRuleIds: Array.from(next),
      },
    });
  };

  const handleBulkCategory = async (enableAll: boolean) => {
    const targetRules =
      selectedCategory === 'all' ? visibleRules : getRulesByCategory(selectedCategory);
    const next = new Set(el.enabledRuleIds);
    for (const rule of targetRules) {
      if (enableAll) next.add(rule.id);
      else next.delete(rule.id);
    }
    await onUpdateSettings({
      elements: {
        enabled: enableAll ? true : el.enabled,
        activePresetId: 'custom',
        enabledRuleIds: Array.from(next),
      },
    });
    onNotify('info', `${enableAll ? 'Enabled' : 'Disabled'} ${targetRules.length} rules`);
  };

  const handleAddCustomRule = async () => {
    const check = validateCustomSelector(customSelector);
    if (!check.valid) {
      onNotify('error', check.reason ?? 'Invalid CSS selector');
      return;
    }
    const newRule: CustomElementRule = {
      id: `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label: customLabel.trim() || check.sanitized,
      selector: check.sanitized,
      enabled: true,
      cssMode: customMode,
      createdAt: Date.now(),
    };
    await onUpdateSettings({
      elements: {
        enabled: true,
        customRules: [...el.customRules, newRule],
      },
    });
    setCustomLabel('');
    setCustomSelector('');
    onNotify('success', `Added custom rule "${newRule.label}"`);
  };

  const handleToggleCustomRule = async (id: string, enabled: boolean) => {
    await onUpdateSettings({
      elements: {
        customRules: el.customRules.map((r) => (r.id === id ? { ...r, enabled } : r)),
      },
    });
  };

  const handleDeleteCustomRule = async (id: string) => {
    await onUpdateSettings({
      elements: {
        customRules: el.customRules.filter((r) => r.id !== id),
      },
    });
    onNotify('info', 'Custom rule removed');
  };

  return (
    <>
      <section class="ytpp-card ytpp-card-pad">
        <div class="ytpp-grid-2" style={{ alignItems: 'center' }}>
          <ToggleSwitch
            id="ytpp-el-master"
            label="Enable Zero-FOUC Element Controller"
            description="Pre-compiles and injects CSS at document_start so hidden YouTube clutter never flashes."
            checked={el.enabled}
            onChange={(enabled) => void onUpdateSettings({ elements: { enabled } })}
          />

          <div class="ytpp-field">
            <span class="ytpp-field-label">Home Feed Grid Columns Override</span>
            <div class="ytpp-segmented" role="group" aria-label="Home feed grid columns">
              {GRID_OPTIONS.map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  class="ytpp-seg-btn"
                  aria-pressed={el.homeGridColumns === opt.value}
                  onClick={() =>
                    void onUpdateSettings({
                      elements: {
                        enabled: opt.value !== null ? true : el.enabled,
                        homeGridColumns: opt.value,
                      },
                    })
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Visual element presets">
        <div class="ytpp-section-title">
          <span>
            Presets ({BUILT_IN_PRESETS.length} Built-in · {el.customPresets.length} Custom)
          </span>
          <span class="ytpp-badge ytpp-badge-accent ytpp-num">
            {el.enabledRuleIds.length} / {ELEMENT_CATALOG.length} active
          </span>
        </div>

        <div class="ytpp-preset-grid">
          {allPresets.map((preset) => {
            const isActive = el.enabled && el.activePresetId === preset.id;
            return (
              <div key={preset.id} class={`ytpp-preset-card ${isActive ? 'is-active' : ''}`}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                  <strong style={{ fontSize: '13px' }}>{preset.name}</strong>
                  <span class="ytpp-badge ytpp-num">{preset.enabledRuleIds.length}</span>
                </div>
                <p class="ytpp-toggle-desc" style={{ margin: 0, flex: 1 }}>
                  {preset.description}
                </p>
                <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                  <button
                    type="button"
                    class={`ytpp-btn ytpp-btn-sm ${isActive ? 'ytpp-btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => void handleApplyPreset(preset)}
                  >
                    {isActive ? <IconCheck size={12} /> : null}
                    <span>{isActive ? 'Active' : 'Apply'}</span>
                  </button>
                  {!preset.builtIn ? (
                    <button
                      type="button"
                      class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                      aria-label={`Delete preset ${preset.name}`}
                      onClick={() => void handleDeleteCustomPreset(preset.id)}
                    >
                      <IconTrash size={13} />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        <div
          style={{
            marginTop: '14px',
            paddingTop: '12px',
            borderTop: '1px solid var(--ytpp-border)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            alignItems: 'center',
          }}
        >
          <label class="ytpp-sr-only" htmlFor="ytpp-new-preset-name">
            New custom preset name
          </label>
          <input
            id="ytpp-new-preset-name"
            type="text"
            class="ytpp-input"
            style={{ width: '200px' }}
            placeholder="Custom preset name..."
            value={presetName}
            onInput={(e) => setPresetName((e.currentTarget as HTMLInputElement).value)}
          />
          <label class="ytpp-sr-only" htmlFor="ytpp-new-preset-desc">
            Custom preset description
          </label>
          <input
            id="ytpp-new-preset-desc"
            type="text"
            class="ytpp-input"
            style={{ flex: 1, minWidth: '180px' }}
            placeholder="Short description (optional)"
            value={presetDesc}
            onInput={(e) => setPresetDesc((e.currentTarget as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="ytpp-btn ytpp-btn-primary"
            onClick={() => void handleSaveCustomPreset()}
          >
            <IconPlus size={14} />
            <span>Save Current as Preset</span>
          </button>
        </div>
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="YouTube element catalog">
        <div class="ytpp-section-title">
          <span>Element Rules Catalog ({ELEMENT_CATALOG.length} Rules)</span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-sm"
              onClick={() => void handleBulkCategory(true)}
            >
              Hide All in View
            </button>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-sm"
              onClick={() => void handleBulkCategory(false)}
            >
              Show All in View
            </button>
          </div>
        </div>

        <div class="ytpp-toolbar" style={{ marginBottom: '12px' }}>
          <div class="ytpp-search-wrap" style={{ flex: 1, minWidth: '220px' }}>
            <span class="ytpp-search-icon">
              <IconSearch size={14} />
            </span>
            <label class="ytpp-sr-only" htmlFor="ytpp-el-studio-search">
              Search element catalog
            </label>
            <input
              id="ytpp-el-studio-search"
              type="search"
              class="ytpp-input ytpp-search-input"
              placeholder="Filter by name, tag, or page scope (e.g. shorts, ambient, endscreen)..."
              value={query}
              onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            />
            {query ? (
              <button
                type="button"
                class="ytpp-search-clear"
                aria-label="Clear rule search"
                onClick={() => setQuery('')}
              >
                <IconX size={13} />
              </button>
            ) : null}
          </div>
        </div>

        <div class="ytpp-pill-strip" role="tablist" aria-label="Element categories" style={{ marginBottom: '12px' }}>
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'all'}
            class={`ytpp-pill ${selectedCategory === 'all' ? 'is-active' : ''}`}
            onClick={() => setSelectedCategory('all')}
          >
            All ({ELEMENT_CATALOG.length})
          </button>
          {ELEMENT_CATEGORIES.map((cat) => {
            const catRules = getRulesByCategory(cat.id);
            const activeInCat = catRules.filter((r) => enabledSet.has(r.id)).length;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={selectedCategory === cat.id}
                class={`ytpp-pill ${selectedCategory === cat.id ? 'is-active' : ''}`}
                onClick={() => setSelectedCategory(cat.id)}
              >
                {cat.label} ({activeInCat}/{catRules.length})
              </button>
            );
          })}
        </div>

        {visibleRules.length === 0 ? (
          <div class="ytpp-empty">
            <p class="ytpp-empty-title">No rules match "{query}"</p>
            <p class="ytpp-empty-desc">Try searching by category or clear the search filter.</p>
          </div>
        ) : (
          <div class="ytpp-rules-grid">
            {visibleRules.map((rule) => {
              const isOn = enabledSet.has(rule.id);
              return (
                <div key={rule.id} class={`ytpp-rule-card ${isOn ? 'is-enabled' : ''}`}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: '12.5px' }}>{rule.name}</div>
                    <div class="ytpp-toggle-desc">{rule.description}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                      {rule.pageScopes.map((scope) => (
                        <span key={scope} class="ytpp-badge" style={{ fontSize: '10px', padding: '1px 6px' }}>
                          {scope}
                        </span>
                      ))}
                    </div>
                  </div>
                  <ToggleSwitch
                    id={`ytpp-studio-rule-${rule.id}`}
                    label={rule.name}
                    checked={isOn}
                    disabled={!el.enabled}
                    onChange={(val) => void handleToggleRule(rule.id, val)}
                    compact
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section class="ytpp-card ytpp-card-pad" aria-label="Custom CSS selector rule builder">
        <div class="ytpp-section-title">
          <span>Custom CSS Selector Rules ({el.customRules.length})</span>
          <span class="ytpp-badge ytpp-badge-emerald">Injection-Safe Validator</span>
        </div>

        <div class="ytpp-grid-3" style={{ alignItems: 'end', marginBottom: '10px' }}>
          <div class="ytpp-field">
            <label class="ytpp-field-label" htmlFor="ytpp-custom-label">
              Rule Label
            </label>
            <input
              id="ytpp-custom-label"
              type="text"
              class="ytpp-input"
              placeholder="e.g. Hide Merch Shelf"
              value={customLabel}
              onInput={(e) => setCustomLabel((e.currentTarget as HTMLInputElement).value)}
            />
          </div>

          <div class="ytpp-field">
            <label class="ytpp-field-label" htmlFor="ytpp-custom-selector">
              CSS Selector
            </label>
            <input
              id="ytpp-custom-selector"
              type="text"
              class="ytpp-input ytpp-mono"
              placeholder="ytd-merch-shelf-renderer"
              value={customSelector}
              onInput={(e) => setCustomSelector((e.currentTarget as HTMLInputElement).value)}
            />
          </div>

          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <label class="ytpp-sr-only" htmlFor="ytpp-custom-mode">
              CSS mode
            </label>
            <select
              id="ytpp-custom-mode"
              class="ytpp-select"
              style={{ width: '100px' }}
              value={customMode}
              onChange={(e) =>
                setCustomMode((e.currentTarget as HTMLSelectElement).value as 'hide' | 'blur' | 'dim')
              }
            >
              <option value="hide">Hide</option>
              <option value="blur">Blur</option>
              <option value="dim">Dim</option>
            </select>
            <button
              type="button"
              class="ytpp-btn ytpp-btn-primary"
              disabled={!selectorValidation?.valid}
              onClick={() => void handleAddCustomRule()}
            >
              <IconPlus size={14} />
              <span>Add Rule</span>
            </button>
          </div>
        </div>

        {selectorValidation ? (
          selectorValidation.valid ? (
            <div style={{ fontSize: '11.5px', color: 'var(--ytpp-emerald)', marginBottom: '10px' }}>
              Valid selector: <code class="ytpp-mono">{selectorValidation.sanitized}</code>
            </div>
          ) : (
            <div class="ytpp-field-error" style={{ marginBottom: '10px' }}>
              Blocked: {selectorValidation.reason}
            </div>
          )
        ) : null}

        {el.customRules.length === 0 ? (
          <p class="ytpp-empty-desc">
            No custom rules yet. Add one above or use the Visual Element Picker on any YouTube page.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {el.customRules.map((rule) => (
              <div class="ytpp-timeline-item" key={rule.id}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>{rule.label}</strong>
                  <div class="ytpp-mono" style={{ fontSize: '11px', color: 'var(--ytpp-text-secondary)' }}>
                    {rule.selector}
                  </div>
                </div>
                <span class="ytpp-badge">{rule.cssMode}</span>
                <ToggleSwitch
                  id={`ytpp-studio-cr-${rule.id}`}
                  label={`Toggle ${rule.label}`}
                  checked={rule.enabled}
                  onChange={(val) => void handleToggleCustomRule(rule.id, val)}
                  compact
                />
                <button
                  type="button"
                  class="ytpp-btn ytpp-btn-ghost ytpp-btn-icon-sm"
                  aria-label={`Delete ${rule.label}`}
                  onClick={() => void handleDeleteCustomRule(rule.id)}
                >
                  <IconTrash size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
