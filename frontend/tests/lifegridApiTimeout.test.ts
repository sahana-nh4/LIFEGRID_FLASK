import test from 'node:test';
import assert from 'node:assert/strict';

import { FlaskApiError, lifegridFlaskApi } from '../src/services/lifegridApi.ts';
import type { ApiConfig } from '../src/types/lifegrid.ts';

function withMockedBrowserRuntime(
  run: (controls: {
    timeouts: number[];
    clearedTimers: number[];
    setFetchMock: (fn: typeof fetch) => void;
    triggerNextTimeout: () => void;
  }) => Promise<void>
) {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalFetch = globalThis.fetch;

  const timeouts: number[] = [];
  const clearedTimers: number[] = [];
  const callbacks = new Map<number, () => void>();
  let nextTimerId = 1;
  let fetchImpl: typeof fetch = async () =>
    new Response(JSON.stringify({ ok: true }), { status: 200 });

  const mockWindow = {
    setTimeout(cb: () => void, ms?: number) {
      const id = nextTimerId++;
      timeouts.push(Number(ms ?? 0));
      callbacks.set(id, cb);
      return id;
    },
    clearTimeout(id?: number) {
      if (typeof id === 'number') {
        clearedTimers.push(id);
        callbacks.delete(id);
      }
    },
  };

  (globalThis as Record<string, unknown>).window = mockWindow;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    fetchImpl(input, init)) as typeof fetch;

  return run({
    timeouts,
    clearedTimers,
    setFetchMock: (fn) => {
      fetchImpl = fn;
    },
    triggerNextTimeout: () => {
      const first = callbacks.entries().next().value as [number, () => void] | undefined;
      if (first) {
        callbacks.delete(first[0]);
        first[1]();
      }
    },
  }).finally(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    globalThis.fetch = originalFetch;
  });
}

test('analyzeImage uses at least 30000ms timeout without altering other endpoints', async () => {
  await withMockedBrowserRuntime(async ({ timeouts, clearedTimers, setFetchMock }) => {
    setFetchMock(async () =>
      new Response(
        JSON.stringify({
          predictedCategory: 'flood_waterlogging',
          predictedSeverity: 'high',
          confidence: 90,
          recommendedAgency: 'SDRF',
          notes: 'Advisory',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const lowConfig: ApiConfig = {
      baseUrl: 'http://localhost:5000/api/v1',
      mode: 'live_flask',
      timeoutMs: 8000,
    };

    await lifegridFlaskApi.ai.classifyIncident(lowConfig, { text: 'Flooded road near Hebbal' });
    await lifegridFlaskApi.ai.analyzeImage(lowConfig, new FormData());

    const highConfig: ApiConfig = {
      ...lowConfig,
      timeoutMs: 45000,
    };
    await lifegridFlaskApi.ai.analyzeImage(highConfig, new FormData());

    assert.deepEqual(timeouts, [8000, 30000, 45000]);
    assert.equal(clearedTimers.length, 3);
  });
});

test('timeout error message and AbortController reflect effective timeout and clear timer', async () => {
  await withMockedBrowserRuntime(async ({ clearedTimers, setFetchMock, triggerNextTimeout }) => {
    setFetchMock((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        queueMicrotask(() => triggerNextTimeout());
      });
    });

    const config: ApiConfig = {
      baseUrl: 'http://localhost:5000/api/v1',
      mode: 'live_flask',
      timeoutMs: 8000,
    };

    await assert.rejects(
      () => lifegridFlaskApi.ai.analyzeImage(config, new FormData()),
      (err: unknown) => {
        assert.ok(err instanceof FlaskApiError);
        assert.match(err.message, /Request timed out after 30000ms/);
        assert.equal(err.endpoint, '/ai/analyze-image');
        return true;
      }
    );

    await assert.rejects(
      () => lifegridFlaskApi.ai.classifyIncident(config, { text: 'Power outage in Indiranagar' }),
      (err: unknown) => {
        assert.ok(err instanceof FlaskApiError);
        assert.match(err.message, /Request timed out after 8000ms/);
        assert.equal(err.endpoint, '/ai/classify');
        return true;
      }
    );

    assert.equal(clearedTimers.length, 2);
  });
});
