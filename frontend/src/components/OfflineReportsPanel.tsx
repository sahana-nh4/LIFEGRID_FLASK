import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  OfflineQueuedIncident,
  OfflineSyncStatus,
} from '../services/offlineIncidentQueue';
import { formatCategoryLabel, formatTimeAgo } from './SharedUi';

interface OfflineReportsPanelProps {
  isOnline: boolean;
  offlineReports: OfflineQueuedIncident[];
  recentSyncedReports: OfflineQueuedIncident[];
  pendingCount: number;
  isSyncing: boolean;
  onSyncAll: () => void;
  onRetryOne: (localId: string) => void;
  onDismissSynced: (localId: string) => void;
  onClearSynced?: () => void;
  onViewSyncedIncident?: (incidentId: string) => void;
}

const STATUS_BADGES: Record<
  OfflineSyncStatus,
  { label: string; className: string; icon: React.ComponentType<{ className?: string }> }
> = {
  pending: {
    label: 'Pending',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: Clock,
  },
  syncing: {
    label: 'Syncing',
    className: 'bg-sky-50 text-sky-800 border-sky-200',
    icon: Loader2,
  },
  synced: {
    label: 'Synced',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    className: 'bg-red-50 text-red-800 border-red-200',
    icon: AlertTriangle,
  },
};

export const OfflineReportsPanel: React.FC<OfflineReportsPanelProps> = ({
  isOnline,
  offlineReports,
  recentSyncedReports,
  pendingCount,
  isSyncing,
  onSyncAll,
  onRetryOne,
  onDismissSynced,
  onClearSynced,
  onViewSyncedIncident,
}) => {
  const combinedItems = [...offlineReports, ...recentSyncedReports];
  const pendingOnlyCount = offlineReports.filter((r) => r.syncStatus === 'pending').length;
  const syncingCount = offlineReports.filter((r) => r.syncStatus === 'syncing').length;
  const failedCount = offlineReports.filter((r) => r.syncStatus === 'failed').length;
  const syncedCount = recentSyncedReports.length;

  return (
    <section
      aria-label="Offline Emergency Reports Dashboard"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
    >
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-sm sm:text-base font-bold text-navy-950">
              Offline Emergency Reports Dashboard
            </h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {isOnline ? (
                <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {isOnline ? 'Online · Auto-Sync Active' : 'Offline Mode · Saving Locally'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="px-2 py-0.5 rounded bg-slate-200/70 text-navy-900 tabular-nums">
              Pending Reports: {pendingCount}
            </span>
            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
              Pending: {pendingOnlyCount}
            </span>
            <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 tabular-nums">
              Syncing: {syncingCount}
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
              Synced: {syncedCount}
            </span>
            <span className="px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 tabular-nums">
              Failed: {failedCount}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {syncedCount > 0 && onClearSynced && (
            <button
              type="button"
              onClick={onClearSynced}
              className="px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white text-slate-700 rounded-lg hover:bg-slate-50"
            >
              Clear Synced
            </button>
          )}
          {pendingCount > 0 && (
            <button
              type="button"
              disabled={!isOnline || isSyncing}
              onClick={onSyncAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {isSyncing ? 'Syncing...' : 'Sync Pending Now'}
            </button>
          )}
        </div>
      </div>

      {combinedItems.length === 0 ? (
        <div className="px-5 py-3 text-xs text-slate-500">
          {isOnline
            ? 'No offline emergency reports pending. If connectivity drops while submitting, reports are safely stored locally in IndexedDB and synced automatically when online.'
            : 'Device is offline. Submit an emergency report using "New Incident" — it will be saved locally in IndexedDB and synchronized once connectivity returns.'}
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {combinedItems.map((item) => {
            const badge = STATUS_BADGES[item.syncStatus];
            const BadgeIcon = badge.icon;
            return (
              <div
                key={item.localId}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${badge.className}`}
                    >
                      <BadgeIcon
                        className={`w-3 h-3 ${
                          item.syncStatus === 'syncing' ? 'animate-spin' : ''
                        }`}
                        aria-hidden="true"
                      />
                      {badge.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 truncate max-w-[200px]">
                      {item.localId}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatTimeAgo(item.createdAt)}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-navy-950 truncate">
                    {item.payload.title}
                  </p>
                  <p className="text-xs text-slate-600">
                    {formatCategoryLabel(item.payload.category)} ·{' '}
                    <span className="uppercase font-semibold">{item.payload.severity}</span> ·{' '}
                    {item.payload.district} ({item.payload.address})
                  </p>

                  {item.syncStatus === 'failed' && item.lastError && (
                    <p className="text-xs text-red-700 font-medium">
                      Sync error: {item.lastError}
                    </p>
                  )}

                  {item.syncStatus === 'synced' && item.syncedReferenceCode && (
                    <p className="text-xs text-emerald-700 font-medium">
                      Confirmed by server as{' '}
                      <span className="font-mono font-bold">{item.syncedReferenceCode}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.syncStatus === 'failed' && (
                    <button
                      type="button"
                      disabled={!isOnline || isSyncing}
                      onClick={() => onRetryOne(item.localId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-red-300 bg-red-50 text-red-800 rounded-lg hover:bg-red-100 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      Retry
                    </button>
                  )}
                  {item.syncStatus === 'synced' && (
                    <>
                      {item.syncedIncidentId && onViewSyncedIncident && (
                        <button
                          type="button"
                          onClick={() => onViewSyncedIncident(item.syncedIncidentId!)}
                          className="px-3 py-1.5 text-xs font-semibold border border-slate-300 text-navy-900 rounded-lg hover:bg-slate-50"
                        >
                          View Report
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label="Dismiss synced report notice"
                        onClick={() => onDismissSynced(item.localId)}
                        className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
