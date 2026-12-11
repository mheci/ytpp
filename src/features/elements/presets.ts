import { DEFAULT_ELEMENT_CONTROLLER_SETTINGS } from '@shared/defaults.js';
import { ELEMENT_CATALOG_BY_ID } from './catalog.js';
import type {
  BuiltInPresetId,
  ElementControllerSettings,
  ElementPreset,
} from './types.js';

export const BUILT_IN_PRESETS: readonly ElementPreset[] = [
  {
    id: 'default' satisfies BuiltInPresetId,
    name: 'Default (All Visible)',
    description: 'Standard YouTube interface with all elements visible.',
    builtIn: true,
    enabledRuleIds: [],
    homeGridColumns: null,
  },
  {
    id: 'clean-focus' satisfies BuiltInPresetId,
    name: 'Clean Focus',
    description:
      'Removes Shorts, promo shelves, upsells, end screens, info cards, merch, ambient glow, and nudges.',
    builtIn: true,
    enabledRuleIds: [
      'header_logo_doodle',
      'sidebar_shorts_link',
      'sidebar_more_from_youtube',
      'home_shorts_shelf',
      'home_news_shelf',
      'home_playables_shelf',
      'home_movies_primetime_shelf',
      'home_masthead_promo',
      'home_sponsored_cards',
      'player_ambient_mode',
      'player_endscreen_cards',
      'player_endscreen_videowall',
      'player_info_cards',
      'player_channel_watermark',
      'player_paid_promotion',
      'watch_info_merch_shelf',
      'watch_info_paid_promo_cards',
      'watch_sidebar_shorts_shelf',
      'watch_sidebar_sponsored_ads',
      'watch_sidebar_merch_offers',
      'shorts_nav_tabs',
      'shorts_shelves_global',
      'search_shorts_results',
      'search_promoted_ads',
      'subscriptions_shorts',
      'popups_premium_upsells',
      'popups_mealbar_promos',
      'popups_signin_nudges',
      'popups_survey_cards',
    ],
    homeGridColumns: null,
  },
  {
    id: 'zen-study' satisfies BuiltInPresetId,
    name: 'Zen Study',
    description:
      'Distraction-free mode: hides Home feed, Watch sidebar, Comments, Shorts, End screens, Notifications, and promos.',
    builtIn: true,
    enabledRuleIds: [
      'header_notifications',
      'header_logo_doodle',
      'sidebar_shorts_link',
      'sidebar_explore_section',
      'sidebar_more_from_youtube',
      'home_entire_feed',
      'home_filter_chips',
      'home_shorts_shelf',
      'home_masthead_promo',
      'player_ambient_mode',
      'player_endscreen_cards',
      'player_endscreen_videowall',
      'player_info_cards',
      'player_channel_watermark',
      'player_pause_overlay',
      'player_autoplay_toggle',
      'watch_info_merch_shelf',
      'watch_info_paid_promo_cards',
      'comments_entire_section',
      'watch_sidebar_entire',
      'shorts_nav_tabs',
      'shorts_shelves_global',
      'search_shorts_results',
      'search_people_also_watched',
      'search_for_you_shelf',
      'search_promoted_ads',
      'subscriptions_shorts',
      'popups_premium_upsells',
      'popups_mealbar_promos',
      'popups_signin_nudges',
      'popups_continue_watching',
      'popups_survey_cards',
    ],
    homeGridColumns: null,
  },
  {
    id: 'no-shorts' satisfies BuiltInPresetId,
    name: 'No Shorts',
    description:
      'Eliminates every Shorts tab, shelf, carousel, and search entry across all YouTube pages.',
    builtIn: true,
    enabledRuleIds: [
      'sidebar_shorts_link',
      'home_shorts_shelf',
      'watch_sidebar_shorts_shelf',
      'shorts_nav_tabs',
      'shorts_shelves_global',
      'search_shorts_results',
      'channel_shorts_tab',
      'subscriptions_shorts',
    ],
    homeGridColumns: null,
  },
  {
    id: 'minimal-player' satisfies BuiltInPresetId,
    name: 'Minimal Player',
    description:
      'Strips player clutter: watermarks, end screens, info cards, ambient glow, autoplay, cast, miniplayer, and paid-promo overlay.',
    builtIn: true,
    enabledRuleIds: [
      'player_ambient_mode',
      'player_endscreen_cards',
      'player_endscreen_videowall',
      'player_info_cards',
      'player_channel_watermark',
      'player_autoplay_toggle',
      'player_miniplayer_button',
      'player_cast_button',
      'player_paid_promotion',
      'player_pause_overlay',
      'player_fullscreen_scroll_details',
      'player_top_buttons',
    ],
    homeGridColumns: null,
  },
  {
    id: 'theater-cinema' satisfies BuiltInPresetId,
    name: 'Theater Cinema',
    description:
      'Pure cinema watch experience: hides header clutter, watch sidebar, comments, end screens, ambient glow, and promos.',
    builtIn: true,
    enabledRuleIds: [
      'header_notifications',
      'header_create_button',
      'header_voice_search',
      'header_logo_doodle',
      'header_gradient_border',
      'player_ambient_mode',
      'player_endscreen_cards',
      'player_endscreen_videowall',
      'player_info_cards',
      'player_channel_watermark',
      'player_paid_promotion',
      'player_pause_overlay',
      'player_fullscreen_scroll_details',
      'watch_info_merch_shelf',
      'watch_info_paid_promo_cards',
      'watch_info_clarification_panels',
      'comments_entire_section',
      'watch_sidebar_entire',
      'popups_premium_upsells',
      'popups_mealbar_promos',
      'popups_continue_watching',
    ],
    homeGridColumns: null,
  },
];

export const BUILT_IN_PRESETS_BY_ID: ReadonlyMap<string, ElementPreset> = new Map(
  BUILT_IN_PRESETS.map((preset) => [preset.id, preset]),
);

export function getAllPresets(customPresets: readonly ElementPreset[] = []): ElementPreset[] {
  return [...BUILT_IN_PRESETS, ...customPresets];
}

export function findPresetById(
  presetId: string,
  customPresets: readonly ElementPreset[] = [],
): ElementPreset | undefined {
  return (
    BUILT_IN_PRESETS_BY_ID.get(presetId) ??
    customPresets.find((preset) => preset.id === presetId)
  );
}

/**
 * Resolves a preset's rule IDs to only valid catalog rule IDs (deduplicated).
 */
export function resolvePresetRuleIds(preset: ElementPreset): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const ruleId of preset.enabledRuleIds) {
    if (!seen.has(ruleId) && ELEMENT_CATALOG_BY_ID.has(ruleId)) {
      seen.add(ruleId);
      valid.push(ruleId);
    }
  }
  return valid;
}

/**
 * Applies a preset to an existing ElementControllerSettings without losing custom rules or saved custom presets.
 */
export function applyPresetToSettings(
  settings: ElementControllerSettings,
  presetId: string,
): ElementControllerSettings {
  const preset = findPresetById(presetId, settings.customPresets);
  if (!preset) {
    return settings;
  }

  return {
    ...settings,
    activePresetId: preset.id,
    enabledRuleIds: resolvePresetRuleIds(preset),
    homeGridColumns:
      preset.homeGridColumns !== undefined ? preset.homeGridColumns : settings.homeGridColumns,
  };
}

/**
 * Creates a new user-defined custom preset from the currently enabled rule IDs.
 */
export function createCustomPreset(
  name: string,
  description: string,
  enabledRuleIds: readonly string[],
  homeGridColumns: number | null = null,
  existingId?: string,
): ElementPreset {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error('Preset name cannot be empty.');
  }

  const seen = new Set<string>();
  const validRuleIds: string[] = [];
  for (const ruleId of enabledRuleIds) {
    if (!seen.has(ruleId) && ELEMENT_CATALOG_BY_ID.has(ruleId)) {
      seen.add(ruleId);
      validRuleIds.push(ruleId);
    }
  }

  const slug = trimmedName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);

  const id = existingId || `user-${slug || 'preset'}-${Date.now().toString(36)}`;

  return {
    id,
    name: trimmedName,
    description: description.trim() || `Custom preset with ${validRuleIds.length} rules.`,
    builtIn: false,
    enabledRuleIds: validRuleIds,
    homeGridColumns,
  };
}

export function createDefaultElementControllerSettings(): ElementControllerSettings {
  return {
    ...DEFAULT_ELEMENT_CONTROLLER_SETTINGS,
    enabledRuleIds: [],
    customRules: [],
    customPresets: [],
  };
}
