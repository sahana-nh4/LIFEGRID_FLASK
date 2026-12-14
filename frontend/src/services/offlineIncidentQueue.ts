import { Incident, IncidentCategory, IncidentSeverity, LocationSource } from '../types/lifegrid';

export type OfflineSyncStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OfflineIncidentPayload {
  title: string;
  description: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  country?: string;
  state?: string;
  district: string;
  cityOrTown?: string;
  ward: string;
  postcode?: string;
  address: string;
  detectedAddress?: string;
  latitude?: number;
  longitude?: number;
  gpsLatitude?: number;
  gpsLongitude?: number;
  locationAccuracyMeters?: number;
  locationSource?: LocationSource | null;
  locationCapturedAt?: string;
  reportedBy: string;
  reporterPhone: string;
  affectedPeople: number;
  imageUrl?: string;
  imageAssetId?: string;
  isSensitiveMedia?: boolean;
}

export interface OfflineQueuedIncident {
  localId: string;
  payload: OfflineIncidentPayload;
  createdAt: string;
  updatedAt: string;
  syncStatus: OfflineSyncStatus;
  attempts: number;
  lastError?: string | null;
  syncedIncidentId?: string | null;
  syncedReferenceCode?: string | null;
}

export interface OfflineQueueStorage {
  list: () => Promise<OfflineQueuedIncident[]>;
  get: (localId: string) => Promise<OfflineQueuedIncident | null>;
  put: (record: OfflineQueuedIncident) => Promise<OfflineQueuedIncident>;
  delete: (localId: string) => Promise<void>;
}

export interface OfflineSyncBatchResult {
  skippedOffline: boolean;
  alreadySyncing: boolean;
  synced: OfflineQueuedIncident[];
  failed: OfflineQueuedIncident[];
}

const DB_NAME = 'lifegrid_offline_reports_db';
const DB_VERSION = 1;
const STORE_NAME = 'queued_incidents';

const FORBIDDEN_SECRET_KEYS = new Set([
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'password',
  'authorization',
  'authheader',
  'jwt',
]);

export function sanitizeOfflineIncidentPayload(
  rawPayload: OfflineIncidentPayload & Record<string, unknown>
): OfflineIncidentPayload {
  const safeEntries: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawPayload)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      continue;
    }
    if (value !== undefined) {
      safeEntries[key] = value;
    }
  }
  return safeEntries as unknown as OfflineIncidentPayload;
}

export function generateOfflineLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `offline-${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `offline-${Date.now()}-${rand}`;
}

export function isNetworkConnectivityError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  if (err && typeof err === 'object') {
    const maybeErr = err as { name?: string; status?: number; message?: string };
    if (maybeErr.name === 'FlaskApiError' && typeof maybeErr.status !== 'number') {
      return true;
    }
    if (
      typeof maybeErr.message === 'string' &&
      /unable to reach the lifegrid service|failed to fetch|networkerror|load failed/i.test(
        maybeErr.message
      )
    ) {
      return true;
    }
  }
  return false;
}

function sortNewestFirst(rows: OfflineQueuedIncident[]): OfflineQueuedIncident[] {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function createMemoryOfflineStorage(): OfflineQueueStorage {
  const map = new Map<string, OfflineQueuedIncident>();
  return {
    async list() {
      return sortNewestFirst(Array.from(map.values()).map((r) => structuredClone(r)));
    },
    async get(localId: string) {
      const found = map.get(localId);
      return found ? structuredClone(found) : null;
    },
    async put(record: OfflineQueuedIncident) {
      const cloned = structuredClone(record);
      map.set(record.localId, cloned);
      return structuredClone(cloned);
    },
    async delete(localId: string) {
      map.delete(localId);
    },
  };
}

export function createIndexedDbStorage(
  idbFactory: IDBFactory | undefined = typeof indexedDB !== 'undefined' ? indexedDB : undefined
): OfflineQueueStorage {
  if (!idbFactory) {
    return createMemoryOfflineStorage();
  }

  const openDatabase = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const request = idbFactory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'localId' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
          store.createIndex('syncStatus', 'syncStatus', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error || new Error('Failed to open offline IndexedDB store.'));
    });

  const runTransaction = async <T>(
    mode: IDBTransactionMode,
    executor: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> => {
    const db = await openDatabase();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      const request = executor(store);
      let resultValue: T;

      request.onsuccess = () => {
        resultValue = request.result;
      };
      request.onerror = () => {
        reject(request.error || new Error('IndexedDB operation failed.'));
      };
      tx.oncomplete = () => {
        db.close();
        resolve(resultValue);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB transaction failed.'));
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB transaction aborted.'));
      };
    });
  };

  return {
    async list() {
      const rows = await runTransaction<OfflineQueuedIncident[]>('readonly', (store) =>
        store.getAll()
      );
      return sortNewestFirst(rows || []);
    },
    async get(localId: string) {
      const row = await runTransaction<OfflineQueuedIncident | undefined>('readonly', (store) =>
        store.get(localId)
      );
      return row ?? null;
    },
    async put(record: OfflineQueuedIncident) {
      await runTransaction('readwrite', (store) => store.put(record));
      return record;
    },
    async delete(localId: string) {
      await runTransaction('readwrite', (store) => store.delete(localId));
    },
  };
}

export interface OfflineSyncCoordinatorOptions {
  storage?: OfflineQueueStorage;
  submitIncident: (payload: OfflineIncidentPayload) => Promise<Incident>;
  isOnline?: () => boolean;
  onQueueChange?: (items: OfflineQueuedIncident[]) => void;
  onItemSynced?: (syncedRecord: OfflineQueuedIncident, createdIncident: Incident) => void;
}

export function createOfflineSyncCoordinator(options: OfflineSyncCoordinatorOptions) {
  const storage = options.storage ?? createIndexedDbStorage();
  const checkOnline =
    options.isOnline ??
    (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));

  const inFlightIds = new Set<string>();
  let activeSyncPromise: Promise<OfflineSyncBatchResult> | null = null;

  const notifyQueue = async (): Promise<OfflineQueuedIncident[]> => {
    const items = await storage.list();
    options.onQueueChange?.(items);
    return items;
  };

  const recoverInterruptedItems = async (): Promise<OfflineQueuedIncident[]> => {
    const items = await storage.list();
    for (const item of items) {
      if (item.syncStatus === 'syncing' && !inFlightIds.has(item.localId)) {
        await storage.put({
          ...item,
          syncStatus: 'pending',
          updatedAt: new Date().toISOString(),
        });
      }
    }
    return notifyQueue();
  };

  const enqueueReport = async (
    payload: OfflineIncidentPayload
  ): Promise<OfflineQueuedIncident> => {
    const now = new Date().toISOString();
    const record: OfflineQueuedIncident = {
      localId: generateOfflineLocalId(),
      payload: sanitizeOfflineIncidentPayload(
        payload as OfflineIncidentPayload & Record<string, unknown>
      ),
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
      attempts: 0,
      lastError: null,
      syncedIncidentId: null,
      syncedReferenceCode: null,
    };
    await storage.put(record);
    await notifyQueue();
    return record;
  };

  const syncSingleRecord = async (
    targetId: string
  ): Promise<{ status: 'synced'; record: OfflineQueuedIncident } | { status: 'failed'; record: OfflineQueuedIncident } | { status: 'skipped' }> => {
    if (inFlightIds.has(targetId)) {
      return { status: 'skipped' };
    }

    inFlightIds.add(targetId);
    try {
      const current = await storage.get(targetId);
      if (
        !current ||
        current.syncStatus === 'syncing' ||
        current.syncStatus === 'synced' ||
        Boolean(current.syncedIncidentId)
      ) {
        return { status: 'skipped' };
      }

      const syncingRecord: OfflineQueuedIncident = {
        ...current,
        syncStatus: 'syncing',
        attempts: current.attempts + 1,
        lastError: null,
        updatedAt: new Date().toISOString(),
      };
      await storage.put(syncingRecord);
      await notifyQueue();

      const createdIncident = await options.submitIncident(current.payload);
      if (
        !createdIncident ||
        !createdIncident.id ||
        !createdIncident.referenceCode ||
        createdIncident.isDemoRecord
      ) {
        throw new Error(
          'Backend persistence confirmation missing. Report remains queued until saved to the server database.'
        );
      }

      const syncedRecord: OfflineQueuedIncident = {
        ...syncingRecord,
        syncStatus: 'synced',
        syncedIncidentId: createdIncident.id,
        syncedReferenceCode: createdIncident.referenceCode,
        lastError: null,
        updatedAt: new Date().toISOString(),
      };

      // Persist confirmed Synced record in IndexedDB so status and reference code survive browser restart.
      // Guarded against duplicate re-submission by syncStatus === 'synced' and syncedIncidentId checks.
      await storage.put(syncedRecord);
      await notifyQueue();
      options.onItemSynced?.(syncedRecord, createdIncident);
      return { status: 'synced', record: syncedRecord };
    } catch (err) {
      const latest = (await storage.get(targetId)) ?? null;
      const errMsg =
        err instanceof Error && err.message
          ? err.message
          : 'Synchronization failed. Please retry when connected.';
      if (latest) {
        const failedRecord: OfflineQueuedIncident = {
          ...latest,
          syncStatus: 'failed',
          lastError: errMsg,
          updatedAt: new Date().toISOString(),
        };
        await storage.put(failedRecord);
        await notifyQueue();
        return { status: 'failed', record: failedRecord };
      }
      return { status: 'skipped' };
    } finally {
      inFlightIds.delete(targetId);
    }
  };

  const syncPendingReports = async (): Promise<OfflineSyncBatchResult> => {
    if (activeSyncPromise) {
      return activeSyncPromise.then((res) => ({ ...res, alreadySyncing: true }));
    }

    if (!checkOnline()) {
      return {
        skippedOffline: true,
        alreadySyncing: false,
        synced: [],
        failed: [],
      };
    }

    activeSyncPromise = (async (): Promise<OfflineSyncBatchResult> => {
      const synced: OfflineQueuedIncident[] = [];
      const failed: OfflineQueuedIncident[] = [];

      const items = await storage.list();
      // Submit oldest queued reports first (FIFO order).
      const candidates = [...items]
        .reverse()
        .filter((item) => item.syncStatus === 'pending' || item.syncStatus === 'failed');

      for (const item of candidates) {
        if (!checkOnline()) {
          break;
        }
        const outcome = await syncSingleRecord(item.localId);
        if (outcome.status === 'synced') {
          synced.push(outcome.record);
        } else if (outcome.status === 'failed') {
          failed.push(outcome.record);
        }
      }

      return {
        skippedOffline: false,
        alreadySyncing: false,
        synced,
        failed,
      };
    })().finally(() => {
      activeSyncPromise = null;
    });

    return activeSyncPromise;
  };

  const retryReport = async (
    localId: string
  ): Promise<OfflineSyncBatchResult> => {
    if (activeSyncPromise) {
      return activeSyncPromise.then((res) => ({ ...res, alreadySyncing: true }));
    }

    if (!checkOnline()) {
      return {
        skippedOffline: true,
        alreadySyncing: false,
        synced: [],
        failed: [],
      };
    }

    if (inFlightIds.has(localId)) {
      return {
        skippedOffline: false,
        alreadySyncing: true,
        synced: [],
        failed: [],
      };
    }

    const outcome = await syncSingleRecord(localId);
    return {
      skippedOffline: false,
      alreadySyncing: outcome.status === 'skipped',
      synced: outcome.status === 'synced' ? [outcome.record] : [],
      failed: outcome.status === 'failed' ? [outcome.record] : [],
    };
  };

  const dismissSyncedReport = async (localId: string): Promise<void> => {
    const record = await storage.get(localId);
    if (!record || record.syncStatus !== 'synced') {
      return;
    }
    await storage.delete(localId);
    await notifyQueue();
  };

  const clearSyncedReports = async (): Promise<number> => {
    const items = await storage.list();
    let removed = 0;
    for (const item of items) {
      if (item.syncStatus === 'synced') {
        await storage.delete(item.localId);
        removed += 1;
      }
    }
    await notifyQueue();
    return removed;
  };

  return {
    listReports: notifyQueue,
    recoverInterruptedItems,
    enqueueReport,
    syncPendingReports,
    retryReport,
    dismissSyncedReport,
    clearSyncedReports,
    isSyncInFlight: () => Boolean(activeSyncPromise) || inFlightIds.size > 0,
  };
}
