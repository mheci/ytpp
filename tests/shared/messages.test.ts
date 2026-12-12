import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryMessageTransport,
  createMessageClient,
  errorResponse,
  isYTPPMessage,
  okResponse,
  sendMessage,
  sendTabMessage,
} from '../../src/shared/messages.js';

describe('shared/messages', () => {
  const originalBrowser = (globalThis as unknown as Record<string, unknown>).browser;

  afterEach(() => {
    if (originalBrowser === undefined) {
      delete (globalThis as unknown as Record<string, unknown>).browser;
    } else {
      (globalThis as unknown as Record<string, unknown>).browser = originalBrowser;
    }
  });

  it('builds typed ok and error envelopes and validates messages', () => {
    expect(okResponse({ count: 3 })).toEqual({ ok: true, data: { count: 3 } });
    expect(errorResponse(new Error('boom'))).toEqual({ ok: false, error: 'boom' });
    expect(errorResponse('raw error')).toEqual({ ok: false, error: 'raw error' });

    expect(isYTPPMessage({ type: 'SETTINGS_GET' })).toBe(true);
    expect(isYTPPMessage({ type: 123 })).toBe(false);
    expect(isYTPPMessage(null)).toBe(false);
  });

  it('returns error response gracefully when extension runtime is unavailable', async () => {
    delete (globalThis as unknown as Record<string, unknown>).browser;
    const res = await sendMessage({ type: 'SETTINGS_GET' });
    expect(res.ok).toBe(false);

    const tabRes = await sendTabMessage(1, { type: 'TAB_PAUSE_VIDEO' });
    expect(tabRes.ok).toBe(false);
  });

  it('sends runtime and tab messages through browser API and validates response shape', async () => {
    const sendRuntimeMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse({ segmentsSkipped: 4, timeSavedSec: 120, segmentsSubmitted: 0, votesCast: 0, byCategory: {} }))
      .mockResolvedValueOnce('corrupt-payload')
      .mockRejectedValueOnce(new Error('disconnected'));

    const sendTabMock = vi.fn().mockResolvedValueOnce(okResponse({ ok: true }));

    (globalThis as unknown as Record<string, unknown>).browser = {
      runtime: { sendMessage: sendRuntimeMock },
      tabs: { sendMessage: sendTabMock },
    };

    const good = await sendMessage({ type: 'SB_GET_STATS' });
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data.segmentsSkipped).toBe(4);
    }

    const badShape = await sendMessage({ type: 'SB_GET_STATS' });
    expect(badShape.ok).toBe(false);

    const thrown = await sendMessage({ type: 'SB_GET_STATS' });
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) {
      expect(thrown.error).toContain('disconnected');
    }

    const tabOk = await sendTabMessage(42, { type: 'TAB_PAUSE_VIDEO' });
    expect(tabOk).toEqual({ ok: true, data: { ok: true } });
    expect(sendTabMock).toHaveBeenCalledWith(42, { type: 'TAB_PAUSE_VIDEO' });
  });

  it('supports injectable in-memory message transport and timeoutMs option', async () => {
    const client = createMessageClient(
      createMemoryMessageTransport({
        onRuntime: (msg) => {
          if (msg.type === 'UI_OPEN_OPTIONS') return okResponse({ ok: true });
          return new Promise(() => {}); // intentionally hangs for timeout test
        },
        onTab: (_tabId, msg) => {
          if (msg.type === 'TAB_PAUSE_VIDEO') return okResponse({ ok: true });
          return errorResponse('unsupported');
        },
      }),
    );

    expect(await client.sendMessage({ type: 'UI_OPEN_OPTIONS' })).toEqual({
      ok: true,
      data: { ok: true },
    });
    expect(await client.sendTabMessage(7, { type: 'TAB_PAUSE_VIDEO' })).toEqual({
      ok: true,
      data: { ok: true },
    });

    const timedOut = await client.sendMessage({ type: 'SETTINGS_GET' }, { timeoutMs: 25 });
    expect(timedOut.ok).toBe(false);
    if (!timedOut.ok) {
      expect(timedOut.error).toContain('timed out');
    }
  });
});
