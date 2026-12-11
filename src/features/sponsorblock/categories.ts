import {
  DEFAULT_CATEGORY_COLORS,
  DEFAULT_CATEGORY_POLICIES,
  DEFAULT_SPONSORBLOCK_SETTINGS,
} from '@shared/defaults';
import {
  SPONSORBLOCK_ACTION_TYPES,
  SPONSORBLOCK_CATEGORIES,
  type CategorySkipPolicy,
  type SponsorActionType,
  type SponsorBlockSettings,
  type SponsorCategory,
} from './types';

export interface CategoryMetadata {
  readonly id: SponsorCategory;
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  readonly defaultColor: string;
  readonly defaultPolicy: CategorySkipPolicy;
  readonly supportedActions: readonly SponsorActionType[];
}

export const CATEGORY_REGISTRY: Readonly<Record<SponsorCategory, CategoryMetadata>> = {
  sponsor: {
    id: 'sponsor',
    name: 'Sponsor',
    shortName: 'Sponsor',
    description: 'Paid promotion, paid referrals, and direct advertisements.',
    defaultColor: DEFAULT_CATEGORY_COLORS.sponsor,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.sponsor,
    supportedActions: ['skip', 'mute', 'full'],
  },
  selfpromo: {
    id: 'selfpromo',
    name: 'Unpaid / Self Promotion',
    shortName: 'Self Promo',
    description: 'Unpaid promotion of the creator’s own merchandise, donations, or other channels.',
    defaultColor: DEFAULT_CATEGORY_COLORS.selfpromo,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.selfpromo,
    supportedActions: ['skip', 'mute', 'full'],
  },
  interaction: {
    id: 'interaction',
    name: 'Interaction Reminder',
    shortName: 'Interaction',
    description: 'Short reminders to like, subscribe, follow, or comment.',
    defaultColor: DEFAULT_CATEGORY_COLORS.interaction,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.interaction,
    supportedActions: ['skip', 'mute'],
  },
  intro: {
    id: 'intro',
    name: 'Intermission / Intro Animation',
    shortName: 'Intro',
    description: 'Intervals without actual content such as pauses, static frames, or repeating intros.',
    defaultColor: DEFAULT_CATEGORY_COLORS.intro,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.intro,
    supportedActions: ['skip', 'mute'],
  },
  outro: {
    id: 'outro',
    name: 'Endcards / Credits',
    shortName: 'Outro',
    description: 'Credits or YouTube endcards at the end of a video.',
    defaultColor: DEFAULT_CATEGORY_COLORS.outro,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.outro,
    supportedActions: ['skip', 'mute'],
  },
  preview: {
    id: 'preview',
    name: 'Preview / Recap / Hook',
    shortName: 'Preview',
    description: 'Collection of clips showing what is coming up or recapping previous videos.',
    defaultColor: DEFAULT_CATEGORY_COLORS.preview,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.preview,
    supportedActions: ['skip', 'mute'],
  },
  filler: {
    id: 'filler',
    name: 'Filler Tangent / Jokes',
    shortName: 'Filler',
    description: 'Tangential scenes added purely for filler or humor not required to understand the content.',
    defaultColor: DEFAULT_CATEGORY_COLORS.filler,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.filler,
    supportedActions: ['skip', 'mute'],
  },
  music_offtopic: {
    id: 'music_offtopic',
    name: 'Music: Non-Music Section',
    shortName: 'Non-Music',
    description: 'Non-music portions of music videos such as intros, outros, or skits.',
    defaultColor: DEFAULT_CATEGORY_COLORS.music_offtopic,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.music_offtopic,
    supportedActions: ['skip'],
  },
  exclusive_access: {
    id: 'exclusive_access',
    name: 'Exclusive Access',
    shortName: 'Exclusive Access',
    description: 'Label when a creator showcases a product, service, or location they received free or subsidized access to.',
    defaultColor: DEFAULT_CATEGORY_COLORS.exclusive_access,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.exclusive_access,
    supportedActions: ['full'],
  },
  poi_highlight: {
    id: 'poi_highlight',
    name: 'Highlight',
    shortName: 'Highlight',
    description: 'A point of interest marking the key moment people are looking for.',
    defaultColor: DEFAULT_CATEGORY_COLORS.poi_highlight,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.poi_highlight,
    supportedActions: ['poi'],
  },
  chapter: {
    id: 'chapter',
    name: 'Chapter',
    shortName: 'Chapter',
    description: 'Community-labeled video chapters.',
    defaultColor: DEFAULT_CATEGORY_COLORS.chapter,
    defaultPolicy: DEFAULT_CATEGORY_POLICIES.chapter,
    supportedActions: ['chapter'],
  },
};

export const CATEGORY_LIST: readonly CategoryMetadata[] = SPONSORBLOCK_CATEGORIES.map(
  (id) => CATEGORY_REGISTRY[id],
);

const CATEGORY_SET = new Set<string>(SPONSORBLOCK_CATEGORIES);
const ACTION_TYPE_SET = new Set<string>(SPONSORBLOCK_ACTION_TYPES);

export function isSponsorCategory(value: unknown): value is SponsorCategory {
  return typeof value === 'string' && CATEGORY_SET.has(value);
}

export function isSponsorActionType(value: unknown): value is SponsorActionType {
  return typeof value === 'string' && ACTION_TYPE_SET.has(value);
}

export function getCategoryMetadata(category: SponsorCategory): CategoryMetadata {
  return CATEGORY_REGISTRY[category];
}

export function isSafeCssColor(color: string): boolean {
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(color.trim());
}

export function getCategoryColor(
  category: SponsorCategory,
  settings?: Pick<SponsorBlockSettings, 'categoryColors'>,
): string {
  const custom = settings?.categoryColors?.[category];
  if (custom && isSafeCssColor(custom)) {
    return custom;
  }
  return CATEGORY_REGISTRY[category].defaultColor;
}

export function getCategoryPolicy(
  category: SponsorCategory,
  settings?: Pick<SponsorBlockSettings, 'categoryPolicies'>,
): CategorySkipPolicy {
  return settings?.categoryPolicies?.[category] ?? CATEGORY_REGISTRY[category].defaultPolicy;
}

export const DEFAULT_SPONSORBLOCK_API_URL = DEFAULT_SPONSORBLOCK_SETTINGS.apiBaseUrl;

export function createDefaultSponsorBlockSettings(userId = ''): SponsorBlockSettings {
  return {
    ...DEFAULT_SPONSORBLOCK_SETTINGS,
    userId,
    categoryPolicies: { ...DEFAULT_CATEGORY_POLICIES },
    categoryColors: { ...DEFAULT_CATEGORY_COLORS },
    whitelistedChannels: [],
  };
}
