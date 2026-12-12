/**
 * Background message handler for Element Controller mutations
 * (`ELEMENTS_ADD_CUSTOM_RULE`, `ELEMENTS_APPLY_PRESET`).
 */

import { createCustomElementRule } from './css-engine.js';
import {
  errorResponse,
  okResponse,
  type YTPPMessage,
  type YTPPResponse,
} from '@shared/messages';
import { loadSettings, updateSettings } from '@shared/storage';
import type { YTPPSettings } from '@shared/types';

export type ElementsBackgroundMessage = Extract<
  YTPPMessage,
  { type: 'ELEMENTS_ADD_CUSTOM_RULE' | 'ELEMENTS_APPLY_PRESET' }
>;

export interface ElementsBackgroundHandlerDeps {
  syncCompiledCss: (settings: YTPPSettings) => Promise<string>;
}

export function isElementsBackgroundMessage(msg: YTPPMessage): msg is ElementsBackgroundMessage {
  return msg.type === 'ELEMENTS_ADD_CUSTOM_RULE' || msg.type === 'ELEMENTS_APPLY_PRESET';
}

export async function handleElementsBackgroundMessage(
  msg: ElementsBackgroundMessage,
  deps: ElementsBackgroundHandlerDeps,
): Promise<YTPPResponse<unknown>> {
  if (msg.type === 'ELEMENTS_ADD_CUSTOM_RULE') {
    const created = createCustomElementRule(msg.rule.selector, msg.rule.label, {
      cssMode: msg.rule.cssMode,
    });
    if (!created.ok) {
      return errorResponse(created.reason);
    }
    const newRule = { ...created.rule, enabled: msg.rule.enabled };

    const current = await loadSettings();
    const alreadyExists = current.elements.customRules.find(
      (r) => r.selector === newRule.selector && r.cssMode === newRule.cssMode,
    );
    if (alreadyExists) {
      const updatedRules = current.elements.customRules.map((r) =>
        r.id === alreadyExists.id
          ? { ...r, enabled: newRule.enabled, label: newRule.label }
          : r,
      );
      const next = await updateSettings({
        elements: { enabled: true, customRules: updatedRules },
      });
      await deps.syncCompiledCss(next);
      const returnedRule = updatedRules.find((r) => r.id === alreadyExists.id) ?? alreadyExists;
      return okResponse(returnedRule);
    }

    const next = await updateSettings({
      elements: {
        enabled: true,
        customRules: [...current.elements.customRules, newRule],
      },
    });
    await deps.syncCompiledCss(next);
    return okResponse(newRule);
  }

  // ELEMENTS_APPLY_PRESET
  const current = await loadSettings();
  const hasRules =
    msg.enabledRuleIds.length > 0 ||
    (msg.homeGridColumns !== undefined && msg.homeGridColumns !== null);
  const next = await updateSettings({
    elements: {
      enabled: hasRules ? true : current.elements.enabled,
      activePresetId: msg.presetId,
      enabledRuleIds: [...msg.enabledRuleIds],
      homeGridColumns:
        msg.homeGridColumns !== undefined
          ? msg.homeGridColumns
          : current.elements.homeGridColumns,
    },
  });
  await deps.syncCompiledCss(next);
  return okResponse(next);
}
