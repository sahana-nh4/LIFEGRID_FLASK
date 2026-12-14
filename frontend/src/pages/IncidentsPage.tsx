import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DEMO_IMAGES } from '../data/demoData';
import {
  INDIA_STATES_AND_UTS,
  getDistrictsForState,
} from '../data/districts';
import { LocationPickerMap, SelectedLocationValue } from '../components/LocationPickerMap';
import { MediaUploadControl } from '../components/MediaUploadControl';
import { OfflineReportsPanel } from '../components/OfflineReportsPanel';
import { WorkspaceShell } from '../components/WorkspaceShell';
import { lifegridFlaskApi } from '../services/lifegridApi';
import {
  isNetworkConnectivityError,
  OfflineIncidentPayload,
} from '../services/offlineIncidentQueue';
import {
  AlertBanner,
  ResilientImage,
  SeverityText,
  StatusText,
  VerificationBadge,
  formatCategoryLabel,
  formatTimeAgo,
} from '../components/SharedUi';
import {
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
} from '../types/lifegrid';

export const IncidentsPage: React.FC = () => {
  const {
    user,
    apiConfig,
    incidents,
    selectedIncidentId,
    setSelectedIncidentId,
    incidentDraft,
    setIncidentDraft,
    createIncident,
    verifyIncident,
    updateIncidentStatus,
    refreshWorkspaceData,
    navigate,
    isOnline,
    offlineReports,
    recentSyncedReports,
    pendingOfflineCount,
    isSyncingOfflineReports,
    offlineSyncNotice,
    clearOfflineSyncNotice,
    dismissSyncedOfflineReport,
    clearSyncedOfflineReports,
    queueOfflineIncident,
    syncOfflineReports,
    retryOfflineIncident,
  } = useApp();

  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Create form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<IncidentCategory>('flood_waterlogging');
  const [severity, setSeverity] = useState<IncidentSeverity>('high');
  const [countryName, setCountryName] = useState('India');
  const [stateName, setStateName] = useState(user?.state || '');
  const [district, setDistrict] = useState('');
  const [cityOrTown, setCityOrTown] = useState('');
  const [ward, setWard] = useState('');
  const [postcode, setPostcode] = useState('');
  const [address, setAddress] = useState('');
  const [detectedAddress, setDetectedAddress] = useState('');
  const [affectedPeople, setAffectedPeople] = useState('25');
  const [locationValue, setLocationValue] = useState<SelectedLocationValue>({
    latitude: null,
    longitude: null,
    gpsLatitude: null,
    gpsLongitude: null,
    accuracyMeters: null,
    source: 'district_centroid',
    capturedAt: null,
    confirmed: true,
  });
  const [attachedPhotoPreview, setAttachedPhotoPreview] = useState<string | undefined>(
    undefined
  );
  const [attachedAssetId, setAttachedAssetId] = useState<string | undefined>(undefined);
  const [attachedSensitive, setAttachedSensitive] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [aiClassifyHint, setAiClassifyHint] = useState<string | null>(null);
  const [aiClassifying, setAiClassifying] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!incidentDraft) return;
    setShowCreateForm(true);
    if (incidentDraft.title) setTitle(incidentDraft.title);
    if (incidentDraft.description) setDescription(incidentDraft.description);
    if (incidentDraft.category) setCategory(incidentDraft.category);
    if (incidentDraft.severity) setSeverity(incidentDraft.severity);
    if (incidentDraft.district) setDistrict(incidentDraft.district);
    if (incidentDraft.ward) setWard(incidentDraft.ward);
    if (incidentDraft.address) setAddress(incidentDraft.address);
    if (incidentDraft.affectedPeople) setAffectedPeople(String(incidentDraft.affectedPeople));
    if (incidentDraft.imageUrl) setAttachedPhotoPreview(incidentDraft.imageUrl);
    if (incidentDraft.imageAssetId) setAttachedAssetId(incidentDraft.imageAssetId);
    if (incidentDraft.isSensitiveMedia !== undefined) {
      setAttachedSensitive(incidentDraft.isSensitiveMedia);
    }
    setAiClassifyHint(
      'AI draft loaded. Review fields and attach exact GPS or map pin before submitting.'
    );
    setIncidentDraft(null);
  }, [incidentDraft, setIncidentDraft]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      const matchesStatus = statusFilter === 'all' || inc.status === statusFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        inc.title.toLowerCase().includes(q) ||
        inc.referenceCode.toLowerCase().includes(q) ||
        inc.district.toLowerCase().includes(q) ||
        inc.address.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [incidents, statusFilter, searchQuery]);

  const activeIncident =
    incidents.find((i) => i.id === selectedIncidentId) || filteredIncidents[0] || null;

  const handleDemoFileSelected = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachedPhotoPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleVerifyAction = async (
    incidentId: string,
    action: 'verify' | 'reject'
  ) => {
    if (
      action === 'reject' &&
      !window.confirm('Reject this incident report as invalid or duplicate?')
    ) {
      return;
    }
    setActionError(null);
    setActionNotice(null);
    setActionBusy(true);
    try {
      const updated = await verifyIncident(incidentId, action);
      setActionNotice(
        `Incident ${updated.referenceCode} ${action === 'verify' ? 'verified' : 'rejected'}.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to update incident verification.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleResolveAction = async (incidentId: string) => {
    if (!window.confirm('Mark this incident as resolved and close active dispatch?')) {
      return;
    }
    setActionError(null);
    setActionNotice(null);
    setActionBusy(true);
    try {
      await updateIncidentStatus(
        incidentId,
        'resolved',
        'Marked resolved from Incident Dossier.'
      );
      setActionNotice('Incident status updated to resolved.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Failed to update incident status.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleAiClassifyDraft = async () => {
    const text = `${title} ${description}`.trim();
    if (text.length < 5) {
      setFormError('Enter at least 5 characters in the headline or description for AI classification.');
      return;
    }
    setFormError(null);
    setAiClassifyHint(null);
    setAiClassifying(true);
    try {
      if (apiConfig.mode === 'live_flask') {
        const res = await lifegridFlaskApi.ai.classifyIncident(apiConfig, {
          text,
          district,
        });
        setCategory(res.predictedCategory);
        setSeverity(res.predictedSeverity);
        if (!title.trim() && res.suggestedTitle) {
          setTitle(res.suggestedTitle);
        }
        setAiClassifyHint(
          `AI Suggestion (Advisory · ${res.confidence}% confidence): ${formatCategoryLabel(
            res.predictedCategory
          )} / ${res.predictedSeverity.toUpperCase()} — Recommended agency: ${res.recommendedAgency}. Please review before submitting.`
        );
      } else {
        setAiClassifyHint(
          'Advisory classification requires Flask backend AI endpoint in Live Mode.'
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'AI classification failed.');
    } finally {
      setAiClassifying(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setActionError(null);
    setActionNotice(null);
    if (title.trim().length < 5) {
      setFormError('Provide a concise incident title (at least 5 characters).');
      return;
    }
    if (description.trim().length < 10) {
      setFormError('Provide field details so triage coordinators can dispatch the right unit.');
      return;
    }
    if (!district.trim()) {
      setFormError(
        'District could not be auto-detected yet — click "Use My Current Location" or enter your Indian district manually.'
      );
      return;
    }
    if (!address.trim()) {
      setFormError('Enter a landmark, street, or village location.');
      return;
    }
    if (
      locationValue.latitude !== null &&
      locationValue.longitude !== null &&
      !locationValue.confirmed
    ) {
      setFormError('Please confirm your placed location marker before submitting.');
      return;
    }

    const resetCreateForm = () => {
      setTitle('');
      setDescription('');
      setCityOrTown('');
      setWard('');
      setPostcode('');
      setAddress('');
      setDetectedAddress('');
      setLocationValue({
        latitude: null,
        longitude: null,
        gpsLatitude: null,
        gpsLongitude: null,
        accuracyMeters: null,
        source: 'district_centroid',
        capturedAt: null,
        confirmed: true,
      });
      setAiClassifyHint(null);
      setAttachedPhotoPreview(undefined);
      setAttachedAssetId(undefined);
      setAttachedSensitive(false);
      setShowCreateForm(false);
    };

    const payload: OfflineIncidentPayload = {
      title: title.trim(),
      description: description.trim(),
      category,
      severity,
      country: countryName.trim() || 'India',
      state: stateName.trim() || undefined,
      district: district.trim(),
      cityOrTown: cityOrTown.trim() || undefined,
      ward: ward.trim() || 'Locality not specified',
      postcode: postcode.trim() || undefined,
      address: address.trim(),
      detectedAddress: detectedAddress.trim() || undefined,
      latitude: locationValue.latitude ?? undefined,
      longitude: locationValue.longitude ?? undefined,
      gpsLatitude: locationValue.gpsLatitude ?? undefined,
      gpsLongitude: locationValue.gpsLongitude ?? undefined,
      locationAccuracyMeters: locationValue.accuracyMeters ?? undefined,
      locationSource: locationValue.source,
      locationCapturedAt: locationValue.capturedAt ?? undefined,
      reportedBy: user?.fullName || 'Citizen Reporter',
      reporterPhone: user?.phone || '+91 98450 00000',
      affectedPeople: Math.max(1, Number(affectedPeople) || 1),
      imageUrl: attachedPhotoPreview,
      imageAssetId: attachedAssetId,
      isSensitiveMedia: attachedSensitive,
    };

    setSubmitting(true);
    try {
      if (!isOnline) {
        const savedOffline = await queueOfflineIncident(payload);
        resetCreateForm();
        setActionNotice(
          `Saved offline (${savedOffline.localId}): No internet connection detected. Your emergency report is safely stored in IndexedDB and will sync automatically when connectivity returns.`
        );
        return;
      }

      const created = await createIncident(payload);
      resetCreateForm();
      setActionNotice(
        `Submitted incident ${created.referenceCode}. Email and coordinator notifications triggered.`
      );
    } catch (err) {
      if (apiConfig.mode === 'live_flask' && isNetworkConnectivityError(err)) {
        try {
          const savedOffline = await queueOfflineIncident(payload);
          resetCreateForm();
          setActionNotice(
            `Connection unavailable — report saved offline (${savedOffline.localId}) in IndexedDB and queued for automatic synchronization.`
          );
          return;
        } catch (queueErr) {
          setFormError(
            queueErr instanceof Error
              ? queueErr.message
              : 'Failed to save incident report offline.'
          );
          return;
        }
      }
      setFormError(
        err instanceof Error ? err.message : 'Failed to submit incident report.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <WorkspaceShell
      primaryAction={{
        label: showCreateForm ? 'Close Form' : 'Report Incident',
        onClick: () => setShowCreateForm((v) => !v),
      }}
    >
      <div className="space-y-6">
        {/* Header & Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-navy-950">
              Incident Reporting & Tracking
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Search active field reports, inspect audit timelines, or submit a new geotagged incident.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 sm:flex-initial">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID, district, street..."
                className="pl-9 pr-4 py-2 text-xs bg-white border border-slate-300 rounded-lg w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              New Incident
            </button>
          </div>
        </div>

        {/* Segmented Status Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          {(
            [
              ['all', 'All Reports'],
              ['reported', 'Reported'],
              ['triaged', 'Triaged'],
              ['dispatched', 'Dispatched'],
              ['in_progress', 'Field Active'],
              ['resolved', 'Resolved'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === key
                  ? 'bg-white text-navy-950 shadow-sm'
                  : 'text-slate-600 hover:text-navy-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Create Incident Drawer / Form */}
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
        {offlineSyncNotice && (
          <AlertBanner
            tone="success"
            message={offlineSyncNotice}
            onDismiss={clearOfflineSyncNotice}
          />
        )}

        {/* Offline Emergency Reports Dashboard (always visible near top of Incidents & Tracking) */}
        <OfflineReportsPanel
          isOnline={isOnline}
          offlineReports={offlineReports}
          recentSyncedReports={recentSyncedReports}
          pendingCount={pendingOfflineCount}
          isSyncing={isSyncingOfflineReports}
          onSyncAll={() => void syncOfflineReports()}
          onRetryOne={(localId) => void retryOfflineIncident(localId)}
          onDismissSynced={dismissSyncedOfflineReport}
          onClearSynced={clearSyncedOfflineReports}
          onViewSyncedIncident={(incidentId) => setSelectedIncidentId(incidentId)}
        />

        {showCreateForm && (
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-bold text-navy-950">
                  Submit Emergency Incident Report
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Captures structured metadata compatible with Flask + MySQL incident tables
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="p-1.5 text-slate-500 hover:text-navy-900 rounded"
                aria-label="Close incident form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!isOnline && (
              <div className="mt-4">
                <AlertBanner
                  tone="warning"
                  message="Device is currently offline. Submitting this form will save the report locally in IndexedDB and sync automatically once internet returns."
                />
              </div>
            )}

            {formError && (
              <p role="alert" className="mt-4 text-xs text-red-700 font-medium bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {formError}
              </p>
            )}
            {aiClassifyHint && (
              <p className="mt-4 text-xs text-teal-900 font-medium bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
                {aiClassifyHint}
              </p>
            )}

            <form onSubmit={handleCreateSubmit} className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-8 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Incident Headline
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Fallen electric pole and waterlogging near Silk Board junction"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Field Description (English or ಕನ್ನಡ)
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe water depth, trapped vehicles, medical needs, or access blockages..."
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Category
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as IncidentCategory)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="flood_waterlogging">Flood & Waterlogging</option>
                      <option value="medical_emergency">Medical Triage</option>
                      <option value="road_obstruction">Road Obstruction</option>
                      <option value="power_outage">Power Outage</option>
                      <option value="structural_damage">Structural Damage</option>
                      <option value="supply_shortage">Supply Shortage</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Severity
                    </label>
                    <select
                      value={severity}
                      onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High Priority</option>
                      <option value="moderate">Moderate</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Affected Citizens (Est.)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={affectedPeople}
                      onChange={(e) => setAffectedPeople(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                </div>

                <LocationPickerMap
                  district={district}
                  value={locationValue}
                  onChange={setLocationValue}
                  apiConfig={apiConfig}
                  onAddressDetected={(geo) => {
                    if (geo.country) setCountryName(geo.country);
                    if (geo.state) setStateName(geo.state);
                    if (geo.district) setDistrict(geo.district);
                    const placeName = geo.village || geo.town || geo.city || geo.cityOrTown;
                    if (placeName) setCityOrTown(placeName);
                    const areaName = geo.ward || geo.locality;
                    if (areaName) setWard(areaName);
                    if (geo.postcode) setPostcode(geo.postcode);
                    if (geo.formattedAddress) {
                      setDetectedAddress(geo.formattedAddress);
                      const streetHint = [geo.landmark, geo.street].filter(Boolean).join(', ');
                      setAddress((streetHint || geo.formattedAddress).slice(0, 220));
                    }
                  }}
                />

                <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-navy-950">
                      Step 2: Verify or Correct Address Details (Editable)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Populated automatically when GPS reverse-geocoding succeeds. Edit any field or search from all Indian States &amp; Districts if GPS is unavailable.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Country
                      </label>
                      <input
                        type="text"
                        value={countryName}
                        onChange={(e) => setCountryName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        State / UT
                      </label>
                      <input
                        type="text"
                        list="incident-india-states"
                        value={stateName}
                        onChange={(e) => setStateName(e.target.value)}
                        placeholder="Auto-detected or search State / UT"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                      <datalist id="incident-india-states">
                        {INDIA_STATES_AND_UTS.map((s) => (
                          <option key={s} value={s} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        District
                      </label>
                      <input
                        type="text"
                        list="incident-india-districts"
                        value={district}
                        onChange={(e) => setDistrict(e.target.value)}
                        placeholder="Auto-detected or enter district"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      />
                      <datalist id="incident-india-districts">
                        {getDistrictsForState(stateName).map((d) => (
                          <option key={d} value={d} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Postal Code
                      </label>
                      <input
                        type="text"
                        value={postcode}
                        onChange={(e) => setPostcode(e.target.value)}
                        placeholder="PIN code (if available)"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        City / Town / Village
                      </label>
                      <input
                        type="text"
                        value={cityOrTown}
                        onChange={(e) => setCityOrTown(e.target.value)}
                        placeholder="City, town, or village"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Ward / Locality
                      </label>
                      <input
                        type="text"
                        value={ward}
                        onChange={(e) => setWard(e.target.value)}
                        placeholder="Ward or neighborhood (if known)"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Street / Landmark
                      </label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Street name or nearest landmark"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-4 flex flex-col justify-between border border-slate-200 rounded-xl p-4 bg-slate-50">
                <div>
                  <p className="text-xs font-semibold text-navy-900">
                    Field Photo Attachment (Optional)
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Attach scene photography or test with sample roadblock image.
                  </p>
                  <div className="mt-3 aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white flex items-center justify-center">
                    {attachedPhotoPreview ? (
                      <ResilientImage
                        src={attachedPhotoPreview}
                        alt="Attached incident preview"
                      />
                    ) : (
                      <div className="text-center p-4">
                        <Camera className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
                        <p className="text-xs text-slate-500 mt-2">No photo attached</p>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 space-y-2">
                    <MediaUploadControl
                      apiConfig={apiConfig}
                      category="incidents"
                      existingAssetId={attachedAssetId}
                      allowSensitiveToggle
                      onUploaded={(asset) => {
                        setAttachedAssetId(asset.id);
                        setAttachedPhotoPreview(asset.secureUrl);
                        setAttachedSensitive(asset.isSensitive);
                      }}
                      onDeleted={() => {
                        setAttachedAssetId(undefined);
                        setAttachedPhotoPreview(undefined);
                        setAttachedSensitive(false);
                      }}
                      onDemoFileSelected={handleDemoFileSelected}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setAttachedAssetId(undefined);
                        setAttachedPhotoPreview(DEMO_IMAGES.roadblockIncident);
                      }}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Use Sample Photo
                    </button>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={aiClassifying}
                      onClick={() => void handleAiClassifyDraft()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      {aiClassifying ? 'Classifying...' : 'AI Classify Draft'}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('ai')}
                      className="text-xs font-medium text-slate-600 hover:text-navy-900"
                    >
                      Open AI Hub
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-60"
                  >
                    {submitting
                      ? 'Saving...'
                      : isOnline
                      ? 'Submit Report'
                      : 'Save Report Offline'}
                  </button>
                </div>
              </div>
            </form>
          </section>
        )}

        {/* Two-Column Incident List + Detailed Dossier */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {filteredIncidents.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-semibold text-navy-950">
                  No incidents match your filter
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Adjust the search term or clear status filters.
                </p>
              </div>
            ) : (
              filteredIncidents.map((inc) => {
                const selected = activeIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedIncidentId(inc.id)}
                    className={`w-full text-left p-5 transition-colors block ${
                      selected ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-navy-900">
                          {inc.referenceCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{inc.district}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimeAgo(inc.reportedAt)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <VerificationBadge status={inc.verificationStatus} />
                        <SeverityText severity={inc.severity} />
                        <StatusText status={inc.status} />
                      </div>
                    </div>
                    <h3 className="text-sm font-bold text-navy-950 mt-2">{inc.title}</h3>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2">
                      {inc.description}
                    </p>
                  </button>
                );
              })
            )}
          </div>

          {/* Right: Incident Dossier & Timeline */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            {activeIncident ? (
              <div className="space-y-5">
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-teal-700">
                      {activeIncident.referenceCode}
                    </span>
                    <StatusText status={activeIncident.status} />
                  </div>
                  <h2 className="font-display text-lg font-bold text-navy-950 mt-2">
                    {activeIncident.title}
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {activeIncident.address} · {activeIncident.ward}
                  </p>
                </div>

                {activeIncident.mediaRestricted ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    Sensitive incident photograph restricted to the reporting citizen, assigned responder, and administrators.
                  </div>
                ) : activeIncident.imageUrl ? (
                  <div className="space-y-2">
                    <div className="aspect-[4/3] rounded-lg overflow-hidden border border-slate-200">
                      <ResilientImage
                        src={activeIncident.imageUrl}
                        alt={activeIncident.title}
                      />
                    </div>
                    {apiConfig.mode === 'live_flask' &&
                      activeIncident.imageAssetId &&
                      (user?.role === 'admin' || activeIncident.reportedBy === user?.fullName) && (
                        <MediaUploadControl
                          apiConfig={apiConfig}
                          category="incidents"
                          entityType="incident"
                          entityId={activeIncident.id}
                          existingAssetId={activeIncident.imageAssetId}
                          isSensitive={Boolean(activeIncident.isSensitiveMedia)}
                          allowSensitiveToggle
                          onUploaded={() => {
                            void refreshWorkspaceData();
                          }}
                          onDeleted={() => {
                            void refreshWorkspaceData();
                          }}
                        />
                      )}
                  </div>
                ) : null}

                <div className="space-y-2 text-xs text-slate-700">
                  <p className="leading-relaxed">{activeIncident.description}</p>
                  {activeIncident.kannadaSummary && (
                    <p className="text-navy-800 leading-relaxed pt-1">
                      {activeIncident.kannadaSummary}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-100 text-xs">
                  <div>
                    <span className="text-slate-500 block">Reporter</span>
                    <span className="font-semibold text-navy-950">
                      {activeIncident.reportedBy}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Affected Citizens</span>
                    <span className="font-semibold text-navy-950 tabular-nums">
                      {activeIncident.affectedPeople}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Region (All-India)</span>
                    <span className="font-semibold text-navy-950">
                      {[
                        activeIncident.cityOrTown,
                        activeIncident.district,
                        activeIncident.state,
                        activeIncident.postcode,
                        activeIncident.country,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                    {activeIncident.detectedAddress && !activeIncident.locationRestricted && (
                      <span className="block text-[11px] text-slate-500 mt-0.5">
                        Detected: {activeIncident.detectedAddress}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500 block">Location Coordinates</span>
                    {activeIncident.locationRestricted ? (
                      <span className="inline-flex items-center gap-1 text-slate-600 mt-0.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                        Approx. {activeIncident.latitude.toFixed(2)}, {activeIncident.longitude.toFixed(2)} (Responder-only exact GPS)
                      </span>
                    ) : activeIncident.isApproximateLocation ? (
                      <span className="text-amber-800 block mt-0.5">
                        Approximate region only (no exact GPS/map pin submitted).
                      </span>
                    ) : (
                      <span className="font-mono text-navy-900 block">
                        Confirmed: {activeIncident.latitude.toFixed(5)}, {activeIncident.longitude.toFixed(5)}
                        {activeIncident.locationAccuracyMeters
                          ? ` (±${Math.round(activeIncident.locationAccuracyMeters)} m)`
                          : ''}
                        {activeIncident.locationSource
                          ? ` · ${activeIncident.locationSource.replace('_', ' ')}`
                          : ''}
                        {activeIncident.gpsLatitude != null &&
                          activeIncident.gpsLongitude != null &&
                          (Math.abs(activeIncident.gpsLatitude - activeIncident.latitude) > 0.00001 ||
                            Math.abs(activeIncident.gpsLongitude - activeIncident.longitude) > 0.00001) && (
                            <span className="block text-[11px] text-slate-600 mt-0.5">
                              Original GPS: {activeIncident.gpsLatitude.toFixed(5)}, {activeIncident.gpsLongitude.toFixed(5)}
                            </span>
                          )}
                        {activeIncident.locationCapturedAt && (
                          <span className="block text-[11px] font-sans text-slate-500 mt-0.5">
                            Captured {formatTimeAgo(activeIncident.locationCapturedAt)}
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500 block">Assigned Unit</span>
                    <span className="font-medium text-teal-700">
                      {activeIncident.assignedUnitName || 'Unassigned'}
                    </span>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-navy-900 mb-3">
                    Response Audit Timeline
                  </h3>
                  <ol className="space-y-3">
                    {activeIncident.timeline.map((entry) => (
                      <li key={entry.id} className="text-xs flex items-start gap-3">
                        <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                          {formatTimeAgo(entry.timestamp)}
                        </span>
                        <div>
                          <p className="font-semibold text-navy-950">{entry.actor}</p>
                          <p className="text-slate-600 mt-0.5">{entry.note}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIncidentId(activeIncident.id);
                      navigate('map');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-800"
                  >
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    Locate on Leaflet Map
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <VerificationBadge status={activeIncident.verificationStatus} />

                    {user?.role === 'admin' &&
                      activeIncident.verificationStatus !== 'verified' && (
                        <>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleVerifyAction(activeIncident.id, 'verify')}
                            className="px-3 py-1.5 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 disabled:opacity-60"
                          >
                            Verify Incident
                          </button>
                          {activeIncident.verificationStatus !== 'rejected' && (
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleVerifyAction(activeIncident.id, 'reject')}
                              className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-200 text-red-700 rounded-lg hover:bg-red-50 disabled:opacity-60"
                            >
                              Reject
                            </button>
                          )}
                        </>
                      )}

                    {activeIncident.status !== 'resolved' &&
                      (user?.role === 'admin' ||
                        user?.role === 'volunteer' ||
                        apiConfig.mode === 'demo') && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleResolveAction(activeIncident.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-60"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Mark Resolved
                        </button>
                      )}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">Select an incident to inspect details.</p>
            )}
          </div>
        </div>
      </div>
    </WorkspaceShell>
  );
};
