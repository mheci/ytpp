import { describe, expect, it } from 'vitest';
import {
  applyPresetToSettings,
  BUILT_IN_PRESETS,
  BUILT_IN_PRESETS_BY_ID,
  compileElementCss,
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

  it('includes v1.2 auto-dubbed rules and keeps player_ambient_mode intact', () => {
    const homeAutoDubbed = ELEMENT_CATALOG_BY_ID.get('home_auto_dubbed_videos');
    expect(homeAutoDubbed).toBeDefined();
    expect(homeAutoDubbed!.category).toBe('home');
    expect(homeAutoDubbed!.pageScopes).toEqual(['home', 'search', 'subscriptions']);
    expect(homeAutoDubbed!.cssMode).toBe('hide');
    expect(homeAutoDubbed!.selectors.some((s) => s.includes('Auto-dubbed'))).toBe(true);

    const watchAutoDubbed = ELEMENT_CATALOG_BY_ID.get('watch_auto_dubbed_badge');
    expect(watchAutoDubbed).toBeDefined();
    expect(watchAutoDubbed!.category).toBe('watch_info');
    expect(watchAutoDubbed!.pageScopes).toEqual(['watch']);
    expect(watchAutoDubbed!.cssMode).toBe('hide');
    expect(watchAutoDubbed!.selectors).toContain('#auto-dubbed-badge');

    const ambient = ELEMENT_CATALOG_BY_ID.get('player_ambient_mode');
    expect(ambient).toBeDefined();
    expect(ambient!.category).toBe('player');

    const dubbedMatches = searchElementRules('auto-dubbed');
    expect(dubbedMatches.map((r) => r.id)).toContain('home_auto_dubbed_videos');
    expect(dubbedMatches.map((r) => r.id)).toContain('watch_auto_dubbed_badge');

    const compiled = compileElementCss({
      ...createDefaultElementControllerSettings(),
      enabled: true,
      enabledRuleIds: ['home_auto_dubbed_videos', 'watch_auto_dubbed_badge'],
    });
    expect(compiled).toContain('ytd-rich-item-renderer:has([aria-label*="Auto-dubbed" i])');
    expect(compiled).toContain('#auto-dubbed-badge');
  });

  it('includes v1.2 YourTube parity polish rules with valid custom declarations and CSS compilation', () => {
    const expectedIds = [
      'header_static_non_sticky',
      'home_unclamp_titles',
      'player_gradient_vignette',
      'player_double_tap_overlay',
      'watch_ai_ask_button',
      'watch_ai_summaries_shelf',
    ] as const;

    for (const id of expectedIds) {
      expect(ELEMENT_CATALOG_BY_ID.has(id)).toBe(true);
    }

    const staticHeader = ELEMENT_CATALOG_BY_ID.get('header_static_non_sticky')!;
    expect(staticHeader.category).toBe('header');
    expect(staticHeader.pageScopes).toEqual(['global']);
    expect(staticHeader.cssMode).toBe('custom');

    const unclampTitles = ELEMENT_CATALOG_BY_ID.get('home_unclamp_titles')!;
    expect(unclampTitles.category).toBe('home');
    expect(unclampTitles.pageScopes).toEqual(['home', 'search', 'subscriptions', 'channel', 'watch']);
    expect(unclampTitles.cssMode).toBe('custom');

    const vignette = ELEMENT_CATALOG_BY_ID.get('player_gradient_vignette')!;
    expect(vignette.category).toBe('player');
    expect(vignette.selectors).toEqual(['.ytp-gradient-top', '.ytp-gradient-bottom']);

    const doubleTap = ELEMENT_CATALOG_BY_ID.get('player_double_tap_overlay')!;
    expect(doubleTap.category).toBe('player');
    expect(doubleTap.selectors).toEqual(['.ytp-doubletap-ui-legacy', '.ytp-doubletap-ui']);

    const aiAsk = ELEMENT_CATALOG_BY_ID.get('watch_ai_ask_button')!;
    expect(aiAsk.category).toBe('watch_info');
    expect(aiAsk.pageScopes).toEqual(['watch']);

    const aiSummaries = ELEMENT_CATALOG_BY_ID.get('watch_ai_summaries_shelf')!;
    expect(aiSummaries.category).toBe('watch_info');
    expect(aiSummaries.pageScopes).toEqual(['watch']);

    const compiled = compileElementCss({
      ...createDefaultElementControllerSettings(),
      enabled: true,
      enabledRuleIds: [...expectedIds],
    });
    expect(compiled).toContain('#masthead-container.ytd-app');
    expect(compiled).toContain('position: absolute !important;');
    expect(compiled).toContain('-webkit-line-clamp: unset !important;');
    expect(compiled).toContain('.ytp-gradient-top');
    expect(compiled).toContain('.ytp-doubletap-ui');
    expect(compiled).toContain('ytd-watch-metadata #actions button[aria-label="Ask"]');
    expect(compiled).toContain('ytd-video-summary-renderer');
  });

  it('guards against overly broad or layout-breaking selectors across audited rules', () => {
    const aiAsk = ELEMENT_CATALOG_BY_ID.get('watch_ai_ask_button')!;
    expect(aiAsk.selectors.every((s) => s.startsWith('ytd-watch-metadata'))).toBe(true);
    expect(aiAsk.selectors.some((s) => s.includes('[aria-label*="Ask"'))).toBe(false);

    const aiSummaries = ELEMENT_CATALOG_BY_ID.get('watch_ai_summaries_shelf')!;
    // Must never use substring `*="AI"` which matches unrelated words like "Detail" or "Main"
    expect(aiSummaries.selectors.some((s) => s.includes('[aria-label*="AI"'))).toBe(false);

    const channelStats = ELEMENT_CATALOG_BY_ID.get('channel_handle_stats')!;
    expect(
      channelStats.selectors.some(
        (s) => s.includes('yt-content-metadata-view-model') && !s.includes('yt-page-header-view-model'),
      ),
    ).toBe(false);

    const createBtn = ELEMENT_CATALOG_BY_ID.get('header_create_button')!;
    expect(createBtn.selectors.some((s) => s.includes(':first-of-type'))).toBe(false);

    const watchSidebar = ELEMENT_CATALOG_BY_ID.get('watch_sidebar_entire')!;
    expect(watchSidebar.companionRules?.some((r) => r.declaration.includes('padding-right: 0'))).toBe(
      true,
    );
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
