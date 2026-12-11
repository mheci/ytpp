import { describe, expect, it } from 'vitest';
import {
  applyPresetToSettings,
  BUILT_IN_PRESETS,
  BUILT_IN_PRESETS_BY_ID,
  createCustomPreset,
  createDefaultElementControllerSettings,
  ELEMENT_CATALOG,
  ELEMENT_CATALOG_BY_ID,
  ELEMENT_CATEGORIES,
  findPresetById,
  getAllPresets,
  getRulesByCategory,
  resolvePresetRuleIds,
  searchElementRules,
  validateCustomSelector,
} from '@features/elements/index.js';
import type { ElementCategory } from '@shared/types.js';

const EXPECTED_CATEGORIES: readonly ElementCategory[] = [
  'header',
  'sidebar',
  'home',
  'player',
  'watch_info',
  'comments',
  'watch_sidebar',
  'shorts',
  'search',
  'channel',
  'subscriptions',
  'popups',
];

describe('Element Controller Catalog Integrity', () => {
  it('contains at least 120 well-researched YouTube element rules', () => {
    expect(ELEMENT_CATALOG.length).toBeGreaterThanOrEqual(120);
  });

  it('covers every required category with metadata and at least one rule each', () => {
    const metaIds = ELEMENT_CATEGORIES.map((c) => c.id);
    for (const cat of EXPECTED_CATEGORIES) {
      expect(metaIds).toContain(cat);
      const rules = getRulesByCategory(cat);
      expect(rules.length).toBeGreaterThan(0);
    }
    expect(new Set(metaIds).size).toBe(EXPECTED_CATEGORIES.length);
  });

  it('has unique IDs and valid required metadata for every rule', () => {
    const ids = new Set<string>();
    for (const rule of ELEMENT_CATALOG) {
      expect(ids.has(rule.id)).toBe(false);
      ids.add(rule.id);

      expect(rule.id).toMatch(/^[a-z0-9_]+$/);
      expect(rule.name.trim().length).toBeGreaterThan(2);
      expect(rule.description.trim().length).toBeGreaterThan(8);
      expect(EXPECTED_CATEGORIES).toContain(rule.category);
      expect(rule.pageScopes.length).toBeGreaterThan(0);
      expect(rule.selectors.length).toBeGreaterThan(0);
      expect(['hide', 'blur', 'dim', 'custom']).toContain(rule.cssMode);
      expect(rule.defaultEnabled).toBe(false);
      expect(rule.tags.length).toBeGreaterThan(0);

      if (rule.cssMode === 'custom') {
        expect(rule.customDeclaration?.trim().length).toBeGreaterThan(0);
      }
    }

    expect(ELEMENT_CATALOG_BY_ID.size).toBe(ELEMENT_CATALOG.length);
  });

  it('uses only valid, safe CSS selectors across every catalog rule and companion rule', () => {
    const failures: string[] = [];

    for (const rule of ELEMENT_CATALOG) {
      for (const selector of rule.selectors) {
        const res = validateCustomSelector(selector);
        if (!res.valid) {
          failures.push(`${rule.id}: "${selector}" -> ${res.reason}`);
        }
      }

      if (rule.companionRules) {
        for (const companion of rule.companionRules) {
          for (const selector of companion.selectors) {
            const res = validateCustomSelector(selector);
            if (!res.valid) {
              failures.push(`${rule.id} (companion): "${selector}" -> ${res.reason}`);
            }
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('supports fast multi-term and category-filtered searching', () => {
    const shortsRules = searchElementRules('shorts');
    expect(shortsRules.length).toBeGreaterThanOrEqual(5);
    expect(shortsRules.some((r) => r.id === 'shorts_shelves_global')).toBe(true);

    const blurThumbnails = searchElementRules('thumbnail blur', 'home');
    expect(blurThumbnails.map((r) => r.id)).toContain('home_thumbnails_blur');

    const empty = searchElementRules('', 'popups');
    expect(empty.length).toBe(getRulesByCategory('popups').length);
  });
});

describe('Built-in and Custom Element Presets', () => {
  it('includes all 6 required built-in presets', () => {
    const requiredIds = [
      'default',
      'clean-focus',
      'zen-study',
      'no-shorts',
      'minimal-player',
      'theater-cinema',
    ];
    for (const id of requiredIds) {
      expect(BUILT_IN_PRESETS_BY_ID.has(id)).toBe(true);
    }
    expect(BUILT_IN_PRESETS.length).toBe(6);
  });

  it('references only valid catalog rule IDs in every built-in preset', () => {
    for (const preset of BUILT_IN_PRESETS) {
      expect(preset.builtIn).toBe(true);
      const uniqueIds = new Set(preset.enabledRuleIds);
      expect(uniqueIds.size).toBe(preset.enabledRuleIds.length);

      for (const ruleId of preset.enabledRuleIds) {
        expect(ELEMENT_CATALOG_BY_ID.has(ruleId)).toBe(true);
      }
    }

    // Default preset has 0 rules enabled; non-default presets enable rules
    expect(BUILT_IN_PRESETS_BY_ID.get('default')!.enabledRuleIds).toEqual([]);
    for (const preset of BUILT_IN_PRESETS) {
      if (preset.id !== 'default') {
        expect(preset.enabledRuleIds.length).toBeGreaterThan(0);
      }
    }
  });

  it('applies presets cleanly without clobbering custom rules or custom presets', () => {
    const base = createDefaultElementControllerSettings();
    base.customRules.push({
      id: 'c1',
      label: 'My Banner',
      selector: '#promo-banner',
      enabled: true,
      cssMode: 'hide',
      createdAt: 1000,
    });

    const userPreset = createCustomPreset(
      'My Study Setup',
      'Custom study mode',
      ['comments_entire_section', 'nonexistent_rule_id', 'comments_entire_section'],
      4,
    );
    expect(userPreset.builtIn).toBe(false);
    expect(userPreset.enabledRuleIds).toEqual(['comments_entire_section']);
    expect(userPreset.homeGridColumns).toBe(4);

    base.customPresets.push(userPreset);

    const appliedBuiltIn = applyPresetToSettings(base, 'zen-study');
    expect(appliedBuiltIn.activePresetId).toBe('zen-study');
    expect(appliedBuiltIn.enabledRuleIds).toContain('home_entire_feed');
    expect(appliedBuiltIn.enabledRuleIds).toContain('watch_sidebar_entire');
    expect(appliedBuiltIn.enabledRuleIds).toContain('comments_entire_section');
    expect(appliedBuiltIn.customRules).toHaveLength(1);
    expect(appliedBuiltIn.customPresets).toHaveLength(1);

    const appliedCustom = applyPresetToSettings(appliedBuiltIn, userPreset.id);
    expect(appliedCustom.activePresetId).toBe(userPreset.id);
    expect(appliedCustom.enabledRuleIds).toEqual(['comments_entire_section']);
    expect(appliedCustom.homeGridColumns).toBe(4);

    expect(getAllPresets(base.customPresets)).toHaveLength(7);
    expect(findPresetById(userPreset.id, base.customPresets)?.name).toBe('My Study Setup');
    expect(resolvePresetRuleIds({ ...userPreset, enabledRuleIds: ['home_shorts_shelf', 'fake'] })).toEqual([
      'home_shorts_shelf',
    ]);
  });
});
