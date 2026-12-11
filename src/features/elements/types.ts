/**
 * Element Controller types aligned directly with `@shared/types`.
 */

import type {
  CustomElementRule,
  ElementCategory,
  ElementControllerSettings,
  ElementCssMode,
  ElementPageScope,
  ElementPreset,
  ElementRule,
} from '@shared/types.js';

export type {
  CustomElementRule,
  ElementCategory,
  ElementControllerSettings,
  ElementCssMode,
  ElementPageScope,
  ElementPreset,
  ElementRule,
};

export interface CompanionCssRule {
  readonly selectors: readonly string[];
  readonly declaration: string;
}

export interface ElementRuleDefinition extends ElementRule {
  readonly companionRules?: readonly CompanionCssRule[];
}

export interface ElementCategoryMeta {
  readonly id: ElementCategory;
  readonly label: string;
  readonly description: string;
}

export type BuiltInPresetId =
  | 'default'
  | 'clean-focus'
  | 'zen-study'
  | 'no-shorts'
  | 'minimal-player'
  | 'theater-cinema';

export type HomeGridColumns = 3 | 4 | 5 | 6;

export interface SelectorValidationResult {
  valid: boolean;
  sanitized: string;
  reason?: string;
}

export interface StorageAreaLike {
  get(keys?: string | string[] | Record<string, unknown> | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove?(keys: string | string[]): Promise<void>;
}
