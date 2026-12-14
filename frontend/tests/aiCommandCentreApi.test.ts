import test from 'node:test';
import assert from 'node:assert/strict';

import { FlaskApiError, lifegridFlaskApi } from '../src/services/lifegridApi.ts';
import type { ApiConfig } from '../src/types/lifegrid.ts';

test('AI Command Centre API client calls admin endpoints and surfaces HTTP 403 errors', async () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalFetch = globalThis.fetch;

  const calls: { url: string; method?: string; body?: string }[] = [];
  let mode: 'ok_analyze' | 'ok_sim' | 'forbidden' = 'ok_analyze';

  (globalThis as Record<string, unknown>).window = {
    setTimeout: (cb: () => void, ms?: number) => globalThis.setTimeout(cb, ms),
    clearTimeout: (id?: number) => globalThis.clearTimeout(id),
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (mode === 'forbidden') {
      return new Response(
        JSON.stringify({ message: 'AI Command Centre access is restricted to authorized administrators.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (mode === 'ok_sim') {
      return new Response(
        JSON.stringify({
          simulatedAt: new Date().toISOString(),
          mutatedDatabase: false,
          scopeDistrict: 'Mysuru',
          affectedPopulationInScope: 60,
          scenarios: [],
          comparisonSummary: {
            recommendedScenarioId: null,
            recommendedScenarioName: null,
            reasons: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        generatedAt: new Date().toISOString(),
        scope: { district: 'Mysuru', incidentId: null },
        provider: 'deterministic_engine',
        advisoryOnly: true,
        requiresHumanApproval: true,
        emergencyAnalysis: {
          summary: 'Verified brief',
          totals: {
            openIncidents: 0,
            criticalIncidents: 0,
            highIncidents: 0,
            pendingVerification: 0,
            unassignedIncidents: 0,
            totalAffectedPeople: 0,
            availableVolunteers: 0,
            totalVolunteers: 0,
            openResourceRequests: 0,
            supplyHubsCount: 0,
            deficitHubsCount: 0,
          },
          rankedIncidents: [],
          unavailableData: [],
        },
        stockRecommendations: [],
        volunteerMatches: [],
        responsePlan: { headline: '', rationale: '', steps: [], unavailableData: [] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const config: ApiConfig = {
    baseUrl: 'http://localhost:5000/api/v1',
    mode: 'live_flask',
    timeoutMs: 8000,
  };

  try {
    const analyzed = await lifegridFlaskApi.ai.commandCentreAnalyze(config, { district: 'Mysuru' });
    assert.equal(analyzed.requiresHumanApproval, true);
    assert.equal(calls[0].url, 'http://localhost:5000/api/v1/ai/command-centre/analyze');
    assert.equal(calls[0].method, 'POST');

    mode = 'ok_sim';
    const simulated = await lifegridFlaskApi.ai.commandCentreSimulate(config, {
      district: 'Mysuru',
      scenarios: [{ name: 'Scenario A', allocations: [] }],
    });
    assert.equal(simulated.mutatedDatabase, false);
    assert.equal(calls[1].url, 'http://localhost:5000/api/v1/ai/command-centre/simulate');

    mode = 'forbidden';
    await assert.rejects(
      () => lifegridFlaskApi.ai.commandCentreAnalyze(config, {}),
      (err: unknown) => err instanceof FlaskApiError && err.status === 403
    );
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    globalThis.fetch = originalFetch;
  }
});
