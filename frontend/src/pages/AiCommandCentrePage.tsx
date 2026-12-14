import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Cpu,
  FlaskConical,
  HelpCircle,
  Loader2,
  MapPin,
  Package,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { WorkspaceShell } from '../components/WorkspaceShell';
import { AlertBanner, SeverityText, formatCategoryLabel } from '../components/SharedUi';
import { lifegridFlaskApi } from '../services/lifegridApi';
import {
  AiCommandAnalysisResponse,
  AiCommandStockRecommendation,
  AiCommandVolunteerMatch,
  AiSimulationResponse,
  AiSimulationScenarioInput,
  Incident,
  SupplyHub,
  VolunteerUnit,
} from '../types/lifegrid';

type CommandTab = 'analysis' | 'stock' | 'volunteers' | 'plan' | 'simulator';

function buildClientDemoPreview(
  districtScope: string,
  incidentIdFilter: string,
  incidents: Incident[],
  hubs: SupplyHub[],
  volunteers: VolunteerUnit[]
): AiCommandAnalysisResponse {
  const normDistrict = districtScope === 'ALL' ? null : districtScope;
  const openIncidents = incidents.filter(
    (inc) =>
      inc.status !== 'resolved' &&
      (!normDistrict || inc.district === normDistrict) &&
      (!incidentIdFilter || inc.id === incidentIdFilter)
  );
  const scopedVols = volunteers.filter((v) => !normDistrict || v.district === normDistrict);
  const availVols = scopedVols.filter((v) => v.availability === 'available');
  const scopedHubs = hubs.filter((h) => !normDistrict || h.district === normDistrict);

  const ranked = openIncidents
    .map((inc) => {
      const sevMap: Record<string, number> = { critical: 40, high: 28, moderate: 16, low: 8 };
      const sevPts = sevMap[inc.severity] ?? 12;
      const popPts = Math.min(30, Math.round((inc.affectedPeople || 0) * 0.5));
      const unassignedPts = inc.assignedVolunteerId ? 0 : 15;
      return {
        incidentId: inc.id,
        referenceCode: inc.referenceCode,
        title: inc.title,
        district: inc.district,
        ward: inc.ward,
        address: inc.address,
        category: inc.category,
        severity: inc.severity,
        status: inc.status,
        verificationStatus: inc.verificationStatus ?? 'pending',
        affectedPeople: inc.affectedPeople,
        assignedVolunteerId: inc.assignedVolunteerId ?? null,
        assignedUnitName: inc.assignedUnitName ?? null,
        priorityScore: Math.min(100, sevPts + popPts + unassignedPts + 6),
        locationPrecision: inc.locationSource === 'district_centroid' ? 'approximate' : inc.locationSource || 'manual',
        reasons: [
          `Severity '${inc.severity}' contributes +${sevPts} points.`,
          `${inc.affectedPeople} affected citizen(s) recorded (+${popPts} points).`,
          inc.assignedVolunteerId ? `Assigned to ${inc.assignedUnitName || inc.assignedVolunteerId}.` : 'Unassigned (+15 dispatch gap).',
        ],
        dataUsed: {
          latitude: inc.latitude,
          longitude: inc.longitude,
          locationSource: inc.locationSource || 'manual',
          reportedAt: inc.reportedAt,
        },
      };
    })
    .sort((a, b) => b.priorityScore - a.priorityScore);

  const unavailableData: string[] = [];
  if (ranked.length === 0) unavailableData.push('No active incidents found in current scope.');
  if (availVols.length === 0) unavailableData.push('No available volunteers found in current scope.');
  if (scopedHubs.length === 0) unavailableData.push('No supply hubs found in current scope.');

  return {
    generatedAt: new Date().toISOString(),
    scope: {
      district: normDistrict || 'All Active Districts',
      incidentId: incidentIdFilter || null,
    },
    provider: 'deterministic_engine',
    advisoryOnly: true,
    requiresHumanApproval: true,
    emergencyAnalysis: {
      summary: `Demo Mode client preview across ${normDistrict || 'All Active Districts'}: ${ranked.length} active incident(s), ${availVols.length}/${scopedVols.length} available volunteer(s), ${scopedHubs.length} supply hub(s). Switch to Live Flask API Mode for database & Gemini AI execution.`,
      totals: {
        openIncidents: ranked.length,
        criticalIncidents: ranked.filter((i) => i.severity === 'critical').length,
        highIncidents: ranked.filter((i) => i.severity === 'high').length,
        pendingVerification: ranked.filter((i) => i.verificationStatus === 'pending').length,
        unassignedIncidents: ranked.filter((i) => !i.assignedVolunteerId).length,
        totalAffectedPeople: ranked.reduce((s, i) => s + (i.affectedPeople || 0), 0),
        availableVolunteers: availVols.length,
        totalVolunteers: scopedVols.length,
        openResourceRequests: 0,
        supplyHubsCount: scopedHubs.length,
        deficitHubsCount: scopedHubs.filter((h) => h.readinessStatus !== 'nominal').length,
      },
      rankedIncidents: ranked,
      unavailableData,
    },
    stockRecommendations: [],
    volunteerMatches: [],
    responsePlan: {
      headline: `Demo Preview Plan (${normDistrict || 'All Active Districts'})`,
      rationale: 'Connect Live Flask Mode to compute full depot stock matching, volunteer optimization, and Gemini-assisted command briefs from MySQL.',
      steps: [
        {
          priority: 1,
          phase: 'monitoring',
          title: 'Connect Live Flask Backend for Full AI Command Centre',
          action: 'Ensure Flask backend is active in Live Mode to run database-backed analysis and non-mutating What-if Simulations.',
          targetRef: normDistrict || 'All Districts',
          reasons: ['Demo mode never simulates fake Gemini outputs.'],
          requiresHumanApproval: true,
        },
      ],
      unavailableData,
    },
  };
}

export const AiCommandCentrePage: React.FC = () => {
  const {
    user,
    apiConfig,
    incidents,
    supplyHubs,
    volunteers,
    assignVolunteerToIncident,
    allocateHubSupply,
    refreshWorkspaceData,
    navigate,
  } = useApp();

  const [activeTab, setActiveTab] = useState<CommandTab>('analysis');
  const [districtScope, setDistrictScope] = useState<string>('ALL');
  const [incidentFocusId, setIncidentFocusId] = useState<string>('');
  const [analysis, setAnalysis] = useState<AiCommandAnalysisResponse | null>(null);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  // Admin approval & confirmation state
  const [pendingStockApproval, setPendingStockApproval] =
    useState<AiCommandStockRecommendation | null>(null);
  const [pendingVolunteerApproval, setPendingVolunteerApproval] =
    useState<AiCommandVolunteerMatch | null>(null);
  const [executingApproval, setExecutingApproval] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [approvedIds, setApprovedIds] = useState<Record<string, boolean>>({});

  // What-if Simulator state
  const [scenarios, setScenarios] = useState<AiSimulationScenarioInput[]>([
    { id: 'scen-a', name: 'Scenario A · Recommended Plan', allocations: [] },
    { id: 'scen-b', name: 'Scenario B · 50% Conservative Reserve', allocations: [] },
  ]);
  const [simResult, setSimResult] = useState<AiSimulationResponse | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const availableDistricts = useMemo(() => {
    const set = new Set<string>();
    incidents.forEach((i) => i.district && set.add(i.district));
    supplyHubs.forEach((h) => h.district && set.add(h.district));
    volunteers.forEach((v) => v.district && set.add(v.district));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [incidents, supplyHubs, volunteers]);

  const openIncidentsList = useMemo(
    () =>
      incidents.filter(
        (i) => i.status !== 'resolved' && (districtScope === 'ALL' || i.district === districtScope)
      ),
    [incidents, districtScope]
  );

  const runAnalysis = useCallback(async () => {
    setAnalysisError(null);
    if (apiConfig.mode !== 'live_flask') {
      setAnalysis(
        buildClientDemoPreview(districtScope, incidentFocusId, incidents, supplyHubs, volunteers)
      );
      return;
    }

    setLoadingAnalysis(true);
    try {
      const res = await lifegridFlaskApi.ai.commandCentreAnalyze(apiConfig, {
        district: districtScope === 'ALL' ? null : districtScope,
        incidentId: incidentFocusId || null,
      });
      setAnalysis(res);
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Failed to run AI Command Centre analysis.'
      );
    } finally {
      setLoadingAnalysis(false);
    }
  }, [apiConfig, districtScope, incidentFocusId, incidents, supplyHubs, volunteers]);

  useEffect(() => {
    if (user?.role === 'admin') {
      void runAnalysis();
    }
  }, [user?.role, runAnalysis]);

  const seedSimulatorFromLiveData = () => {
    const recs = analysis?.stockRecommendations || [];
    if (recs.length > 0) {
      const scenAAllocs = recs.slice(0, 4).map((r) => ({
        hubId: r.hubId,
        sku: r.sku,
        quantity: r.recommendedQuantity,
        targetDistrict: r.targetDistrict,
        incidentId: r.targetIncidentId || undefined,
      }));
      const scenBAllocs = recs.slice(0, 4).map((r) => ({
        hubId: r.hubId,
        sku: r.sku,
        quantity: Math.max(1, Math.round(r.recommendedQuantity * 0.5)),
        targetDistrict: r.targetDistrict,
        incidentId: r.targetIncidentId || undefined,
      }));
      setScenarios([
        { id: 'scen-a', name: 'Scenario A · AI Recommended Quantities', allocations: scenAAllocs },
        { id: 'scen-b', name: 'Scenario B · 50% Conservative Reserve', allocations: scenBAllocs },
      ]);
      setSimError(null);
      return;
    }

    const firstHubWithStock = supplyHubs.find((h) => h.items.some((i) => i.quantityAvailable > 0));
    const firstItem = firstHubWithStock?.items.find((i) => i.quantityAvailable > 0);
    if (firstHubWithStock && firstItem) {
      const baseQty = Math.max(1, Math.min(firstItem.quantityAvailable, 25));
      setScenarios([
        {
          id: 'scen-a',
          name: 'Scenario A · Standard Dispatch',
          allocations: [
            {
              hubId: firstHubWithStock.id,
              sku: firstItem.sku,
              quantity: baseQty,
              targetDistrict: firstHubWithStock.district,
            },
          ],
        },
        {
          id: 'scen-b',
          name: 'Scenario B · Surge Dispatch (2x)',
          allocations: [
            {
              hubId: firstHubWithStock.id,
              sku: firstItem.sku,
              quantity: baseQty * 2,
              targetDistrict: firstHubWithStock.district,
            },
          ],
        },
      ]);
      setSimError(null);
      return;
    }

    setSimError('No supply depots with available inventory exist in the database to pre-fill.');
  };

  const handleConfirmStockApproval = async () => {
    if (!pendingStockApproval) return;
    setExecutingApproval(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await allocateHubSupply(
        pendingStockApproval.hubId,
        pendingStockApproval.sku,
        pendingStockApproval.recommendedQuantity,
        pendingStockApproval.targetDistrict,
        {
          deliveryLocation: pendingStockApproval.targetAddress,
          notes: `Approved by Admin from AI Command Centre (${pendingStockApproval.targetIncidentRef || pendingStockApproval.sku}).`,
        }
      );
      setApprovedIds((prev) => ({ ...prev, [pendingStockApproval.id]: true }));
      setActionNotice(
        `Approved and allocated ${pendingStockApproval.recommendedQuantity} ${pendingStockApproval.unit} of ${pendingStockApproval.itemName} from ${pendingStockApproval.hubName} to ${pendingStockApproval.targetDistrict}.`
      );
      setPendingStockApproval(null);
      if (apiConfig.mode === 'live_flask') {
        await refreshWorkspaceData();
      }
      await runAnalysis();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Stock allocation approval failed.');
    } finally {
      setExecutingApproval(false);
    }
  };

  const handleConfirmVolunteerApproval = async () => {
    if (!pendingVolunteerApproval) return;
    setExecutingApproval(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await assignVolunteerToIncident(
        pendingVolunteerApproval.volunteerId,
        pendingVolunteerApproval.incidentId
      );
      setApprovedIds((prev) => ({ ...prev, [pendingVolunteerApproval.id]: true }));
      setActionNotice(
        `Approved and dispatched ${pendingVolunteerApproval.volunteerName} (${pendingVolunteerApproval.callSign}) to ${pendingVolunteerApproval.referenceCode}.`
      );
      setPendingVolunteerApproval(null);
      if (apiConfig.mode === 'live_flask') {
        await refreshWorkspaceData();
      }
      await runAnalysis();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Volunteer dispatch approval failed.');
    } finally {
      setExecutingApproval(false);
    }
  };

  const handleAddAllocationLine = (scenarioIdx: number) => {
    const fallbackHub = supplyHubs[0];
    const fallbackItem = fallbackHub?.items[0];
    if (!fallbackHub || !fallbackItem) {
      setSimError('Create a supply hub and stock item first before adding simulation lines.');
      return;
    }
    setScenarios((prev) =>
      prev.map((s, idx) =>
        idx !== scenarioIdx
          ? s
          : {
              ...s,
              allocations: [
                ...s.allocations,
                {
                  hubId: fallbackHub.id,
                  sku: fallbackItem.sku,
                  quantity: 10,
                  targetDistrict:
                    districtScope !== 'ALL' ? districtScope : fallbackHub.district,
                },
              ],
            }
      )
    );
  };

  const handleRunSimulation = async () => {
    setSimError(null);
    if (apiConfig.mode !== 'live_flask') {
      setSimError(
        'What-if Simulator requires Live Flask Mode so scenarios are validated against real MySQL depot inventory without modifying database state.'
      );
      return;
    }
    if (scenarios.some((s) => !s.name.trim())) {
      setSimError('Every simulation scenario needs a name.');
      return;
    }
    setSimBusy(true);
    try {
      const res = await lifegridFlaskApi.ai.commandCentreSimulate(apiConfig, {
        district: districtScope === 'ALL' ? null : districtScope,
        scenarios,
      });
      setSimResult(res);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Failed to run What-if Simulation.');
    } finally {
      setSimBusy(false);
    }
  };

  if (user && user.role !== 'admin') {
    return (
      <WorkspaceShell>
        <div className="bg-white border border-red-200 rounded-xl p-6 max-w-xl">
          <h1 className="font-display text-lg font-bold text-red-900">
            Authorized Administrator Access Only
          </h1>
          <p className="text-sm text-slate-600 mt-2">
            The AI Command Centre is restricted to explicitly authorized SEOC administrators.
          </p>
          <button
            type="button"
            onClick={() => navigate('landing')}
            className="mt-4 px-4 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg"
          >
            Return to Overview
          </button>
        </div>
      </WorkspaceShell>
    );
  }

  const totals = analysis?.emergencyAnalysis.totals;

  return (
    <WorkspaceShell>
      <div className="space-y-6">
        {/* Top Command Header & Scope Filter */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-navy-900 text-white">
                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                  AI Command Centre
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    analysis?.provider === 'gemini'
                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  <Cpu className="w-3 h-3" aria-hidden="true" />
                  {analysis?.provider === 'gemini'
                    ? 'Gemini Advisory + DB Engine'
                    : 'Deterministic DB Engine'}
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  Human Approval Required
                </span>
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-navy-950">
                AI Emergency Response Copilot
              </h1>
              <p className="text-sm text-slate-600">
                Explainable triage analysis, inventory-aware relief allocation, responder matching, and read-only scenario simulation grounded in live LIFEGRID records.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <select
                aria-label="Filter AI Command Centre by District"
                value={districtScope}
                onChange={(e) => {
                  setDistrictScope(e.target.value);
                  setIncidentFocusId('');
                }}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-navy-950 font-medium"
              >
                <option value="ALL">All Active Districts</option>
                {availableDistricts.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <select
                aria-label="Focus specific incident"
                value={incidentFocusId}
                onChange={(e) => setIncidentFocusId(e.target.value)}
                className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-navy-950 max-w-[210px]"
              >
                <option value="">All Open Incidents ({openIncidentsList.length})</option>
                {openIncidentsList.map((inc) => (
                  <option key={inc.id} value={inc.id}>
                    {inc.referenceCode} · {inc.district}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={loadingAnalysis}
                onClick={() => void runAnalysis()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-60"
              >
                {loadingAnalysis ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {loadingAnalysis ? 'Analyzing...' : 'Refresh Copilot'}
              </button>
            </div>
          </div>

          {analysis && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-700 leading-relaxed">
              <strong className="text-navy-950">Situation Brief: </strong>
              {analysis.emergencyAnalysis.summary}
            </div>
          )}
        </section>

        {analysisError && (
          <AlertBanner
            tone="error"
            message={analysisError}
            onDismiss={() => setAnalysisError(null)}
          />
        )}
        {actionError && (
          <AlertBanner
            tone="error"
            message={actionError}
            onDismiss={() => setActionError(null)}
          />
        )}
        {actionNotice && (
          <AlertBanner
            tone="success"
            message={actionNotice}
            onDismiss={() => setActionNotice(null)}
          />
        )}

        {/* Approval Confirmation Modal/Drawer */}
        {pendingStockApproval && (
          <section
            role="dialog"
            aria-label="Confirm Relief Stock Allocation"
            className="bg-amber-50 border-2 border-amber-300 rounded-xl p-5 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-navy-950">
                  Administrator Approval Required: Relief Stock Allocation
                </h2>
                <p className="text-xs text-slate-700 mt-1">
                  Approve transferring{' '}
                  <strong>
                    {pendingStockApproval.recommendedQuantity} {pendingStockApproval.unit}
                  </strong>{' '}
                  of <strong>{pendingStockApproval.itemName}</strong> ({pendingStockApproval.sku}) from{' '}
                  <strong>{pendingStockApproval.hubName}</strong> to{' '}
                  <strong>{pendingStockApproval.targetDistrict}</strong> ({pendingStockApproval.targetAddress}).
                  Stock will reduce from {pendingStockApproval.availableQuantity} to{' '}
                  {pendingStockApproval.projectedRemaining}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={executingApproval}
                onClick={() => void handleConfirmStockApproval()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {executingApproval ? 'Executing...' : 'Confirm & Allocate Real Stock'}
              </button>
              <button
                type="button"
                disabled={executingApproval}
                onClick={() => setPendingStockApproval(null)}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </section>
        )}

        {pendingVolunteerApproval && (
          <section
            role="dialog"
            aria-label="Confirm Volunteer Dispatch"
            className="bg-teal-50 border-2 border-teal-300 rounded-xl p-5 space-y-3"
          >
            <div>
              <h2 className="font-display text-base font-bold text-navy-950">
                Administrator Approval Required: Volunteer Dispatch
              </h2>
              <p className="text-xs text-slate-700 mt-1">
                Approve dispatching{' '}
                <strong>
                  {pendingVolunteerApproval.volunteerName} ({pendingVolunteerApproval.callSign})
                </strong>{' '}
                to incident{' '}
                <strong>
                  {pendingVolunteerApproval.referenceCode} ({pendingVolunteerApproval.incidentTitle})
                </strong>{' '}
                in {pendingVolunteerApproval.incidentDistrict}? Estimated ETA:{' '}
                {pendingVolunteerApproval.estimatedEtaMinutes} min.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={executingApproval}
                onClick={() => void handleConfirmVolunteerApproval()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-60"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {executingApproval ? 'Dispatching...' : 'Confirm & Dispatch Responder'}
              </button>
              <button
                type="button"
                disabled={executingApproval}
                onClick={() => setPendingVolunteerApproval(null)}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </section>
        )}

        {/* Section Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-200/70 rounded-xl w-fit">
          {(
            [
              ['analysis', 'Emergency Analysis', ShieldAlert, totals?.openIncidents],
              ['stock', 'Smart Stock', Package, analysis?.stockRecommendations.length],
              ['volunteers', 'Volunteer Matching', Users, analysis?.volunteerMatches.length],
              ['plan', 'Response Plan', ClipboardList, analysis?.responsePlan.steps.length],
              ['simulator', 'What-if Simulator', FlaskConical, simResult?.scenarios.length],
            ] as const
          ).map(([id, label, Icon, badge]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === id
                  ? 'bg-white text-navy-950 shadow-sm'
                  : 'text-slate-600 hover:text-navy-950'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
              {badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-navy-900 font-mono text-[11px] tabular-nums">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* TAB 1: EMERGENCY ANALYSIS */}
        {activeTab === 'analysis' && (
          <div className="space-y-5">
            {totals && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  ['Open Incidents', totals.openIncidents, 'text-navy-950'],
                  ['Critical Severity', totals.criticalIncidents, 'text-red-700'],
                  ['Affected Citizens', totals.totalAffectedPeople, 'text-amber-700'],
                  ['Pending Verification', totals.pendingVerification, 'text-amber-800'],
                  ['Available Volunteers', `${totals.availableVolunteers}/${totals.totalVolunteers}`, 'text-teal-700'],
                  ['Deficit Depots', `${totals.deficitHubsCount}/${totals.supplyHubsCount}`, 'text-red-700'],
                ].map(([label, value, colorClass]) => (
                  <div
                    key={String(label)}
                    className="bg-white border border-slate-200 rounded-xl p-4"
                  >
                    <p className="text-[11px] font-medium text-slate-500">{label}</p>
                    <p className={`font-display text-xl font-bold mt-1 tabular-nums ${colorClass}`}>
                      {value}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {analysis && analysis.emergencyAnalysis.unavailableData.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
                <p className="text-xs font-semibold text-navy-950 flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-slate-600" aria-hidden="true" />
                  Unavailable Data & Telemetry Gaps (Explicitly Disclosed)
                </p>
                <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
                  {analysis.emergencyAnalysis.unavailableData.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3">
              {!analysis || analysis.emergencyAnalysis.rankedIncidents.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                  <p className="text-sm font-semibold text-navy-950">
                    No active incidents found in selected scope
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Reported incidents will automatically appear here ranked by severity, affected citizens, and dispatch readiness.
                  </p>
                </div>
              ) : (
                analysis.emergencyAnalysis.rankedIncidents.map((item) => (
                  <article
                    key={item.incidentId}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-navy-900">
                            {item.referenceCode}
                          </span>
                          <SeverityText severity={item.severity} />
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                            {formatCategoryLabel(item.category)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 font-semibold tabular-nums">
                            Priority Score: {item.priorityScore}/100
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-navy-950 mt-1.5">
                          {item.title}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5 flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          {item.district} · {item.ward} ({item.address}) · Precision: {item.locationPrecision}
                        </p>
                      </div>

                      <div className="text-right text-xs">
                        <p className="font-semibold text-navy-950 tabular-nums">
                          {item.affectedPeople} citizen(s) affected
                        </p>
                        <p className="text-slate-500 capitalize">
                          Status: {item.status.replace('_', ' ')} · {item.verificationStatus}
                        </p>
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                      <p className="text-[11px] font-semibold text-navy-900 uppercase tracking-wide">
                        Explainable AI · Data & Scoring Reasons
                      </p>
                      <ul className="list-disc pl-4 text-xs text-slate-700 space-y-0.5">
                        {item.reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 2: SMART STOCK RECOMMENDATIONS */}
        {activeTab === 'stock' && (
          <div className="space-y-4">
            {!analysis || analysis.stockRecommendations.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                <p className="text-sm font-semibold text-navy-950">
                  No stock allocation recommendations generated for current scope
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Either there are no open incidents/requests needing supplies, or matching depot inventory is unavailable.
                </p>
              </div>
            ) : (
              analysis.stockRecommendations.map((rec) => {
                const approved = Boolean(approvedIds[rec.id]);
                const dipsBelowMin = rec.projectedRemaining < rec.minimumThreshold;
                return (
                  <article
                    key={rec.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-teal-800">{rec.sku}</span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium capitalize">
                            {rec.sourceType.replace('_', ' ')}
                          </span>
                          <SeverityText severity={rec.urgency} />
                          <span className="text-slate-500 tabular-nums">
                            Confidence: {rec.confidencePercent}%
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-navy-950 mt-1">
                          Allocate {rec.recommendedQuantity} {rec.unit} of {rec.itemName}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          From <strong>{rec.hubName}</strong> ({rec.hubDistrict}) to{' '}
                          <strong>{rec.targetDistrict}</strong> ({rec.targetAddress})
                          {rec.targetIncidentRef ? ` · Ref ${rec.targetIncidentRef}` : ''}
                        </p>
                      </div>

                      <div className="shrink-0 flex flex-col sm:items-end gap-2">
                        <div className="text-xs text-slate-700 tabular-nums">
                          Stock: <strong>{rec.availableQuantity}</strong> →{' '}
                          <strong className={dipsBelowMin ? 'text-amber-700' : 'text-emerald-700'}>
                            {rec.projectedRemaining} {rec.unit}
                          </strong>{' '}
                          (Min {rec.minimumThreshold})
                        </div>
                        {approved ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Approved & Allocated
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={apiConfig.mode !== 'live_flask'}
                            onClick={() => setPendingStockApproval(rec)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Review & Approve Allocation
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                      <p className="text-[11px] font-semibold text-navy-900 uppercase tracking-wide">
                        Explainable AI · Allocation Rationale
                      </p>
                      <ul className="list-disc pl-4 text-xs text-slate-700 space-y-0.5">
                        {rec.reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: VOLUNTEER MATCHING */}
        {activeTab === 'volunteers' && (
          <div className="space-y-4">
            {!analysis || analysis.volunteerMatches.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                <p className="text-sm font-semibold text-navy-950">
                  No unassigned incident + available volunteer pairs found
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Check the Unavailable Data section in Emergency Analysis for exact availability counts.
                </p>
              </div>
            ) : (
              analysis.volunteerMatches.map((m) => {
                const approved = Boolean(approvedIds[m.id]);
                return (
                  <article
                    key={m.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-navy-900">
                            {m.referenceCode}
                          </span>
                          <SeverityText severity={m.incidentSeverity} />
                          <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 font-semibold tabular-nums">
                            Match {m.matchScorePercent}% · ~{m.estimatedEtaMinutes} min ETA ({m.distanceKm} km)
                          </span>
                        </div>
                        <h3 className="font-display text-base font-bold text-navy-950 mt-1">
                          {m.volunteerName} ({m.callSign}) → {m.incidentTitle}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Volunteer District: <strong>{m.volunteerDistrict}</strong> · Incident District:{' '}
                          <strong>{m.incidentDistrict}</strong> · Completed Missions: {m.completedMissions}
                          {m.skills.length > 0 ? ` · Skills: ${m.skills.join(', ')}` : ''}
                        </p>
                      </div>

                      <div className="shrink-0">
                        {approved ? (
                          <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Approved & Dispatched
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={apiConfig.mode !== 'live_flask'}
                            onClick={() => setPendingVolunteerApproval(m)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Review & Approve Dispatch
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                      <p className="text-[11px] font-semibold text-navy-900 uppercase tracking-wide">
                        Explainable AI · Matching Signals
                      </p>
                      <ul className="list-disc pl-4 text-xs text-slate-700 space-y-0.5">
                        {m.reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 4: PRIORITIZED RESPONSE PLAN */}
        {activeTab === 'plan' && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            {!analysis ? (
              <p className="text-sm text-slate-500">Run AI analysis to generate response plan.</p>
            ) : (
              <>
                <div className="border-b border-slate-200 pb-4">
                  <h2 className="font-display text-lg font-bold text-navy-950">
                    {analysis.responsePlan.headline}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {analysis.responsePlan.rationale}
                  </p>
                </div>

                <ol className="space-y-3">
                  {analysis.responsePlan.steps.map((step) => (
                    <li
                      key={`${step.priority}-${step.title}`}
                      className="border border-slate-200 rounded-xl p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-navy-900 text-white font-mono text-xs font-bold">
                            P{step.priority}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold uppercase">
                            {step.phase}
                          </span>
                          <span className="font-mono text-xs text-teal-800 font-semibold">
                            {step.targetRef}
                          </span>
                        </div>
                        {step.requiresHumanApproval && (
                          <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                            Admin Approval Required
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-navy-950">{step.title}</h3>
                      <p className="text-xs text-slate-700">{step.action}</p>
                      <ul className="list-disc pl-4 text-xs text-slate-600 space-y-0.5 pt-1">
                        {step.reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        )}

        {/* TAB 5: WHAT-IF SIMULATOR */}
        {activeTab === 'simulator' && (
          <div className="space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-base font-bold text-navy-950">
                      What-if Resource Allocation Simulator
                    </h2>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                      Read-Only · Never Modifies Inventory
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Compare proposed depot allocations side-by-side against live database inventory before approving real dispatches.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={seedSimulatorFromLiveData}
                    className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-navy-900 rounded-lg hover:bg-slate-50"
                  >
                    Pre-fill from Live Data
                  </button>
                  <button
                    type="button"
                    disabled={simBusy}
                    onClick={() => void handleRunSimulation()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-60"
                  >
                    {simBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {simBusy ? 'Simulating...' : 'Run Comparison'}
                  </button>
                </div>
              </div>

              {simError && (
                <AlertBanner tone="error" message={simError} onDismiss={() => setSimError(null)} />
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {scenarios.map((scen, scenIdx) => (
                  <div
                    key={scen.id || scenIdx}
                    className="border border-slate-200 rounded-xl p-4 bg-slate-50/50 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        aria-label={`Scenario ${scenIdx + 1} name`}
                        value={scen.name}
                        onChange={(e) =>
                          setScenarios((prev) =>
                            prev.map((item, idx) =>
                              idx === scenIdx ? { ...item, name: e.target.value } : item
                            )
                          )
                        }
                        className="flex-1 px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg text-navy-950"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddAllocationLine(scenIdx)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Add Line
                      </button>
                    </div>

                    {scen.allocations.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        No allocation lines added yet. Click &ldquo;Add Line&rdquo; or &ldquo;Pre-fill from Live Data&rdquo;.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {scen.allocations.map((line, lineIdx) => {
                          const selectedHub = supplyHubs.find((h) => h.id === line.hubId);
                          const items = selectedHub?.items || [];
                          return (
                            <div
                              key={lineIdx}
                              className="bg-white border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                            >
                              <select
                                aria-label="Depot hub"
                                value={line.hubId}
                                onChange={(e) => {
                                  const nextHub = supplyHubs.find((h) => h.id === e.target.value);
                                  const nextSku = nextHub?.items[0]?.sku || '';
                                  setScenarios((prev) =>
                                    prev.map((s, si) =>
                                      si !== scenIdx
                                        ? s
                                        : {
                                            ...s,
                                            allocations: s.allocations.map((a, ai) =>
                                              ai !== lineIdx
                                                ? a
                                                : {
                                                    ...a,
                                                    hubId: e.target.value,
                                                    sku: nextSku,
                                                    targetDistrict:
                                                      nextHub?.district || a.targetDistrict,
                                                  }
                                            ),
                                          }
                                    )
                                  );
                                }}
                                className="sm:col-span-4 px-2 py-1.5 text-xs border border-slate-300 rounded"
                              >
                                {supplyHubs.map((h) => (
                                  <option key={h.id} value={h.id}>
                                    {h.name} ({h.district})
                                  </option>
                                ))}
                              </select>

                              <select
                                aria-label="Supply SKU"
                                value={line.sku}
                                onChange={(e) =>
                                  setScenarios((prev) =>
                                    prev.map((s, si) =>
                                      si !== scenIdx
                                        ? s
                                        : {
                                            ...s,
                                            allocations: s.allocations.map((a, ai) =>
                                              ai !== lineIdx ? a : { ...a, sku: e.target.value }
                                            ),
                                          }
                                    )
                                  )
                                }
                                className="sm:col-span-4 px-2 py-1.5 text-xs border border-slate-300 rounded"
                              >
                                {items.map((it) => (
                                  <option key={it.sku} value={it.sku}>
                                    {it.name} ({it.quantityAvailable} {it.unit})
                                  </option>
                                ))}
                              </select>

                              <input
                                type="number"
                                min={1}
                                aria-label="Quantity"
                                value={line.quantity}
                                onChange={(e) => {
                                  const qty = Math.max(1, Number(e.target.value) || 1);
                                  setScenarios((prev) =>
                                    prev.map((s, si) =>
                                      si !== scenIdx
                                        ? s
                                        : {
                                            ...s,
                                            allocations: s.allocations.map((a, ai) =>
                                              ai !== lineIdx ? a : { ...a, quantity: qty }
                                            ),
                                          }
                                    )
                                  );
                                }}
                                className="sm:col-span-3 px-2 py-1.5 text-xs border border-slate-300 rounded tabular-nums"
                              />

                              <button
                                type="button"
                                aria-label="Remove simulation line"
                                onClick={() =>
                                  setScenarios((prev) =>
                                    prev.map((s, si) =>
                                      si !== scenIdx
                                        ? s
                                        : {
                                            ...s,
                                            allocations: s.allocations.filter(
                                              (_, ai) => ai !== lineIdx
                                            ),
                                          }
                                    )
                                  )
                                }
                                className="sm:col-span-1 p-1.5 text-slate-400 hover:text-red-700 justify-self-end"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {simResult && (
              <section className="space-y-4">
                <div className="bg-teal-50 border border-teal-200 rounded-xl p-4 space-y-1">
                  <p className="text-xs font-bold text-teal-950">
                    Simulation Comparison Summary (Database Unmodified:{' '}
                    {simResult.mutatedDatabase ? 'NO' : 'CONFIRMED READ-ONLY'})
                  </p>
                  {simResult.comparisonSummary.reasons.map((r, idx) => (
                    <p key={idx} className="text-xs text-teal-900">
                      {r}
                    </p>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {simResult.scenarios.map((s) => (
                    <article
                      key={s.id}
                      className={`bg-white border rounded-xl p-5 space-y-3 ${
                        s.id === simResult.comparisonSummary.recommendedScenarioId
                          ? 'border-teal-500 ring-1 ring-teal-500/20'
                          : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display text-base font-bold text-navy-950">
                            {s.name}
                          </h3>
                          <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                            Allocated: <strong>{s.totalUnitsAllocated}</strong> units · Est. Reach:{' '}
                            <strong>~{s.estimatedPeopleServed}</strong> citizens{' '}
                            {s.estimatedCoveragePercent !== null
                              ? `(${s.estimatedCoveragePercent}% of ${s.affectedPopulationInScope})`
                              : '(Coverage % unavailable)'}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            s.feasible
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-800 border-red-200'
                          }`}
                        >
                          {s.feasible ? 'Feasible' : 'Stock Shortfall'}
                        </span>
                      </div>

                      {s.shortfalls.length > 0 && (
                        <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 space-y-1">
                          <p className="font-semibold flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                            Inventory Shortfalls
                          </p>
                          {s.shortfalls.map((sf, idx) => (
                            <p key={idx}>{sf}</p>
                          ))}
                        </div>
                      )}

                      {s.warnings.length > 0 && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 space-y-1">
                          <p className="font-semibold">Minimum Threshold Warnings</p>
                          {s.warnings.map((w, idx) => (
                            <p key={idx}>{w}</p>
                          ))}
                        </div>
                      )}

                      {s.hubsImpacted.map((hub) => (
                        <div
                          key={hub.hubId}
                          className="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between font-semibold text-navy-950">
                            <span>
                              {hub.hubName} ({hub.hubDistrict})
                            </span>
                            <span className="text-[11px] text-slate-600">
                              {hub.beforeStatus.replace('_', ' ')} →{' '}
                              <span
                                className={
                                  hub.projectedStatus === 'critical_deficit'
                                    ? 'text-red-700'
                                    : hub.projectedStatus === 'low_stock'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }
                              >
                                {hub.projectedStatus.replace('_', ' ')}
                              </span>
                            </span>
                          </div>
                          {hub.items.map((it) => (
                            <div
                              key={it.sku}
                              className="flex items-center justify-between text-slate-600 tabular-nums"
                            >
                              <span>
                                {it.itemName} ({it.sku})
                              </span>
                              <span>
                                {it.currentQty} − {it.allocatedQty} ={' '}
                                <strong>
                                  {it.projectedQty} {it.unit}
                                </strong>
                              </span>
                            </div>
                          ))}
                        </div>
                      ))}

                      <ul className="list-disc pl-4 text-xs text-slate-600 space-y-0.5">
                        {s.reasons.map((r, idx) => (
                          <li key={idx}>{r}</li>
                        ))}
                      </ul>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
};
