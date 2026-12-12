/**
 * Background message handler for Feed Content Filters mutations
 * (`FEED_BLOCK_CHANNEL`).
 */

import {
  errorResponse,
  okResponse,
  type YTPPMessage,
  type YTPPResponse,
} from '@shared/messages';
import { loadSettings, updateSettings } from '@shared/storage';

export type FeedFilterBackgroundMessage = Extract<YTPPMessage, { type: 'FEED_BLOCK_CHANNEL' }>;

export function isFeedFilterBackgroundMessage(
  msg: YTPPMessage,
): msg is FeedFilterBackgroundMessage {
  return msg.type === 'FEED_BLOCK_CHANNEL';
}

export async function handleFeedFilterBackgroundMessage(
  msg: FeedFilterBackgroundMessage,
): Promise<YTPPResponse<unknown>> {
  const identifier = msg.channel.identifier.trim();
  if (!identifier) {
    return errorResponse('Channel identifier cannot be empty.');
  }

  const current = await loadSettings();
  const norm = identifier.toLowerCase();
  const existingIdx = current.feedFilters.blockedChannels.findIndex(
    (entry) => entry.identifier.toLowerCase() === norm,
  );
  const entry = {
    identifier,
    ...(msg.channel.label?.trim() ? { label: msg.channel.label.trim() } : {}),
    addedAt:
      typeof msg.channel.addedAt === 'number' && Number.isFinite(msg.channel.addedAt)
        ? msg.channel.addedAt
        : Date.now(),
    snoozeUntil: msg.channel.snoozeUntil ?? null,
  };
  const nextList =
    existingIdx >= 0
      ? current.feedFilters.blockedChannels.map((c, idx) => (idx === existingIdx ? entry : c))
      : [...current.feedFilters.blockedChannels, entry];
  const next = await updateSettings({
    feedFilters: {
      enabled: true,
      blockedChannels: nextList,
    },
  });
  return okResponse(next);
}
