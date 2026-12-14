import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createIndexedDbStorage,
  createMemoryOfflineStorage,
  createOfflineSyncCoordinator,
  isNetworkConnectivityError,
  OfflineIncidentPayload,
  OfflineQueuedIncident,
} from '../src/services/offlineIncidentQueue.ts';
import type { Incident } from '../src/types/lifegrid.ts';

function buildSamplePayload(overrides: Partial<OfflineIncidentPayload> = {}): OfflineIncidentPayload {
  return {
    title: 'Flooded arterial road near Hebbal',
    description: 'Knee-deep water blocking emergency vehicles near service lane.',
    category: 'flood_waterlogging',
    severity: 'high',
    country: 'India',
    state: 'Karnataka',
    district: 'Bengaluru Urban',
    ward: 'Hebbal',
    address: 'Ring Road Junction',
    reportedBy: 'Citizen Tester',
    reporterPhone: '+91 98450 11223',
    affectedPeople: 20,
    ...overrides,
  };
}

function buildConfirmedIncident(
  payload: OfflineIncidentPayload,
  id: string,
  refCode: string
): Incident {
  const now = new Date().toISOString();
  return {
    id,
    referenceCode: refCode,
    title: payload.title,
    description: payload.description,
    category: payload.category,
    severity: payload.severity,
    status: 'reported',
    verificationStatus: 'pending',
    district: payload.district,
    ward: payload.ward,
    address: payload.address,
    latitude: payload.latitude ?? 13.0358,
    longitude: payload.longitude ?? 77.597,
    reportedBy: payload.reportedBy,
    reporterPhone: payload.reporterPhone,
    reportedAt: now,
    updatedAt: now,
    affectedPeople: payload.affectedPeople,
    timeline: [],
  };
}

function createMockIndexedDbFactory(): IDBFactory {
  const stores = new Map<string, Map<string, OfflineQueuedIncident>>();

  const makeRequest = <T>(executor: () => T): IDBRequest<T> => {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.(new Event('success'));
      } catch (err) {
        req.error = err as DOMException;
        req.onerror?.(new Event('error'));
      }
    });
    return req as unknown as IDBRequest<T>;
  };

  return {
    open(name: string) {
      const openReq = {
        result: null as unknown as IDBDatabase,
        error: null,
        onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => void) | null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      };

      queueMicrotask(() => {
        const hadStore = stores.has(name);
        if (!hadStore) {
          stores.set(name, new Map());
        }
        const backing = stores.get(name)!;

        const fakeDb = {
          objectStoreNames: {
            contains: (storeName: string) => storeName === 'queued_incidents' && hadStore,
          },
          createObjectStore: () => ({
            createIndex: () => undefined,
          }),
          transaction: () => {
            const tx = {
              oncomplete: null as ((ev: Event) => void) | null,
              onerror: null as ((ev: Event) => void) | null,
              onabort: null as ((ev: Event) => void) | null,
              error: null,
              objectStore: () => ({
                getAll: () => {
                  const req = makeRequest(() => Array.from(backing.values()).map((v) => structuredClone(v)));
                  queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  return req;
                },
                get: (key: string) => {
                  const req = makeRequest(() => {
                    const row = backing.get(key);
                    return row ? structuredClone(row) : undefined;
                  });
                  queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  return req;
                },
                put: (record: OfflineQueuedIncident) => {
                  const req = makeRequest(() => {
                    backing.set(record.localId, structuredClone(record));
                    return record.localId;
                  });
                  queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  return req;
                },
                delete: (key: string) => {
                  const req = makeRequest(() => {
                    backing.delete(key);
                    return undefined;
                  });
                  queueMicrotask(() => tx.oncomplete?.(new Event('complete')));
                  return req;
                },
              }),
            };
            return tx as unknown as IDBTransaction;
          },
          close: () => undefined,
        } as unknown as IDBDatabase;

        openReq.result = fakeDb;
        if (!hadStore) {
          openReq.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
        }
        openReq.onsuccess?.(new Event('success'));
      });

      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

test('offline queue stores report fields safely without tokens or passwords', async () => {
  const storage = createMemoryOfflineStorage();
  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => false,
    submitIncident: async () => {
      throw new Error('Should not submit while offline');
    },
  });

  const unsafePayload = {
    ...buildSamplePayload(),
    token: 'jwt-secret-token',
    access_token: 'jwt-secret-access',
    password: 'SecretPassword123!',
    authorization: 'Bearer secret',
  } as unknown as OfflineIncidentPayload;

  const saved = await coordinator.enqueueReport(unsafePayload);
  assert.ok(saved.localId.startsWith('offline-'));
  assert.equal(saved.syncStatus, 'pending');
  assert.ok(Date.parse(saved.createdAt) > 0);
  assert.equal(saved.payload.title, 'Flooded arterial road near Hebbal');

  const serialized = JSON.stringify(await storage.list());
  assert.equal(serialized.includes('jwt-secret-token'), false);
  assert.equal(serialized.includes('jwt-secret-access'), false);
  assert.equal(serialized.includes('SecretPassword123!'), false);
  assert.equal(serialized.includes('Bearer secret'), false);
});

test('IndexedDB storage adapter persists, lists, retrieves, and deletes queued reports', async () => {
  const storage = createIndexedDbStorage(createMockIndexedDbFactory());
  const sampleRecord: OfflineQueuedIncident = {
    localId: 'offline-idb-1',
    payload: buildSamplePayload(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending',
    attempts: 0,
    lastError: null,
  };

  await storage.put(sampleRecord);
  const all = await storage.list();
  assert.equal(all.length, 1);
  assert.equal(all[0].localId, 'offline-idb-1');

  const single = await storage.get('offline-idb-1');
  assert.equal(single?.payload.district, 'Bengaluru Urban');

  await storage.delete('offline-idb-1');
  assert.deepEqual(await storage.list(), []);
});

test('syncPendingReports skips when offline and persists confirmed Synced record in IndexedDB', async () => {
  const storage = createMemoryOfflineStorage();
  let online = false;
  const observedStatuses: string[] = [];
  const syncedNotices: OfflineQueuedIncident[] = [];

  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => online,
    onQueueChange: (items) => {
      for (const item of items) {
        observedStatuses.push(`${item.localId}:${item.syncStatus}`);
      }
    },
    onItemSynced: (syncedRecord) => {
      syncedNotices.push(syncedRecord);
    },
    submitIncident: async (payload) =>
      buildConfirmedIncident(payload, 'inc-srv-1', 'INC-2026-KA-4411'),
  });

  const queued = await coordinator.enqueueReport(buildSamplePayload());

  const offlineAttempt = await coordinator.syncPendingReports();
  assert.equal(offlineAttempt.skippedOffline, true);
  assert.equal((await storage.list()).length, 1);

  // Restore connectivity and sync automatically
  online = true;
  const onlineAttempt = await coordinator.syncPendingReports();
  assert.equal(onlineAttempt.skippedOffline, false);
  assert.equal(onlineAttempt.synced.length, 1);
  assert.equal(onlineAttempt.synced[0].syncedReferenceCode, 'INC-2026-KA-4411');

  // Persisted as synced with server reference code so dashboard survives browser restart
  const persisted = await storage.list();
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].syncStatus, 'synced');
  assert.equal(persisted[0].syncedIncidentId, 'inc-srv-1');
  assert.equal(persisted[0].syncedReferenceCode, 'INC-2026-KA-4411');
  assert.equal(syncedNotices.length, 1);
  assert.equal(syncedNotices[0].syncStatus, 'synced');
  assert.ok(observedStatuses.includes(`${queued.localId}:syncing`));
});

test('failed sync preserves item in queue and Retry succeeds later', async () => {
  const storage = createMemoryOfflineStorage();
  let shouldFail = true;

  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => true,
    submitIncident: async (payload) => {
      if (shouldFail) {
        throw new Error('Temporary 503 service unavailable');
      }
      return buildConfirmedIncident(payload, 'inc-srv-2', 'INC-2026-KA-8899');
    },
  });

  const queued = await coordinator.enqueueReport(buildSamplePayload());
  const firstRun = await coordinator.syncPendingReports();
  assert.equal(firstRun.synced.length, 0);
  assert.equal(firstRun.failed.length, 1);

  const remaining = await storage.list();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].syncStatus, 'failed');
  assert.equal(remaining[0].attempts, 1);
  assert.match(remaining[0].lastError || '', /Temporary 503/);

  // Server recovers -> Retry button succeeds and persists confirmed synced record
  shouldFail = false;
  const retryResult = await coordinator.retryReport(queued.localId);
  assert.equal(retryResult.synced.length, 1);
  assert.equal(retryResult.synced[0].syncedReferenceCode, 'INC-2026-KA-8899');
  const persisted = await storage.list();
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].syncStatus, 'synced');
  assert.equal(persisted[0].syncedIncidentId, 'inc-srv-2');
});

test('duplicate prevention blocks simultaneous sync calls and rapid retry clicks', async () => {
  const storage = createMemoryOfflineStorage();
  let submitCalls = 0;
  let releaseSubmit!: (inc: Incident) => void;

  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => true,
    submitIncident: () =>
      new Promise<Incident>((resolve) => {
        submitCalls += 1;
        releaseSubmit = resolve;
      }),
  });

  const queued = await coordinator.enqueueReport(buildSamplePayload());

  // Trigger overlapping batch syncs and concurrent manual retry simultaneously
  const batchA = coordinator.syncPendingReports();
  const batchB = coordinator.syncPendingReports();
  const rapidRetry = coordinator.retryReport(queued.localId);

  // Wait a microtask tick for syncSingleRecord to hit submitIncident
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(submitCalls, 1);

  releaseSubmit(buildConfirmedIncident(queued.payload, 'inc-dedup-1', 'INC-2026-KA-9001'));
  const [resA, resB, resRetry] = await Promise.all([batchA, batchB, rapidRetry]);

  assert.equal(submitCalls, 1);
  assert.equal(resA.synced.length, 1);
  assert.equal(resB.alreadySyncing, true);
  assert.equal(resRetry.alreadySyncing, true);

  // Subsequent sync/retry calls skip already-synced items without calling submitIncident again
  await coordinator.syncPendingReports();
  const duplicateRetry = await coordinator.retryReport(queued.localId);
  assert.equal(submitCalls, 1);
  assert.equal(duplicateRetry.synced.length, 0);
  const persisted = await storage.list();
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].syncStatus, 'synced');
});

test('interrupted syncing records recover back to pending and network errors are classified safely', async () => {
  const storage = createMemoryOfflineStorage();
  await storage.put({
    localId: 'offline-crashed-1',
    payload: buildSamplePayload(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    syncStatus: 'syncing',
    attempts: 1,
    lastError: null,
  });

  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => true,
    submitIncident: async (payload) =>
      buildConfirmedIncident(payload, 'inc-rec-1', 'INC-2026-KA-7777'),
  });

  const recovered = await coordinator.recoverInterruptedItems();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].syncStatus, 'pending');

  const syncOutcome = await coordinator.syncPendingReports();
  assert.equal(syncOutcome.synced.length, 1);
  const persisted = await storage.list();
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].syncStatus, 'synced');

  // Network classification checks
  assert.equal(isNetworkConnectivityError(new TypeError('Failed to fetch')), true);
  assert.equal(
    isNetworkConnectivityError({ name: 'FlaskApiError', message: 'Unable to reach the LIFEGRID service.' }),
    true
  );
  assert.equal(
    isNetworkConnectivityError({ name: 'FlaskApiError', status: 400, message: 'District is required.' }),
    false
  );
});

test('synced report survives simulated browser close and reopen in both server incident list and dashboard queue without duplicates', async () => {
  const sharedIndexedDb = createMockIndexedDbFactory();
  const persistentServerIncidents = new Map<string, Incident>();
  let submitCalls = 0;

  // Browser Session 1: user queues report while offline, reloads offline, then reconnects
  const session1Coordinator = createOfflineSyncCoordinator({
    storage: createIndexedDbStorage(sharedIndexedDb),
    isOnline: () => false,
    submitIncident: async () => {
      throw new Error('Offline');
    },
  });

  const offlineSaved = await session1Coordinator.enqueueReport(
    buildSamplePayload({ title: 'Collapsed culvert near Yelahanka' })
  );
  assert.equal(offlineSaved.syncStatus, 'pending');

  // Reconnect in Session 1 (still same browser session before tab close)
  const session1OnlineCoordinator = createOfflineSyncCoordinator({
    storage: createIndexedDbStorage(sharedIndexedDb),
    isOnline: () => true,
    submitIncident: async (payload) => {
      submitCalls += 1;
      const saved = buildConfirmedIncident(payload, 'inc-db-501', 'INC-2026-KA-5501');
      persistentServerIncidents.set(saved.id, saved);
      return saved;
    },
  });

  const recoveredBeforeSync = await session1OnlineCoordinator.recoverInterruptedItems();
  assert.equal(recoveredBeforeSync.length, 1);
  assert.equal(recoveredBeforeSync[0].syncStatus, 'pending');

  const syncRes = await session1OnlineCoordinator.syncPendingReports();
  assert.equal(syncRes.synced.length, 1);
  assert.equal(syncRes.synced[0].syncedReferenceCode, 'INC-2026-KA-5501');
  assert.equal(submitCalls, 1);

  // Browser Tab Closed -> Reopened in Brand New App Session (same persistent IDB + server DB)
  let hydratedQueueItems: OfflineQueuedIncident[] = [];
  const session2Coordinator = createOfflineSyncCoordinator({
    storage: createIndexedDbStorage(sharedIndexedDb),
    isOnline: () => true,
    onQueueChange: (items) => {
      hydratedQueueItems = items;
    },
    submitIncident: async (payload) => {
      submitCalls += 1;
      const dup = buildConfirmedIncident(payload, 'inc-db-dup', 'INC-2026-KA-9999');
      persistentServerIncidents.set(dup.id, dup);
      return dup;
    },
  });

  await session2Coordinator.recoverInterruptedItems();

  // Dashboard hydrated from IndexedDB still shows the Synced item with server reference code
  assert.equal(hydratedQueueItems.length, 1);
  assert.equal(hydratedQueueItems[0].localId, offlineSaved.localId);
  assert.equal(hydratedQueueItems[0].syncStatus, 'synced');
  assert.equal(hydratedQueueItems[0].syncedIncidentId, 'inc-db-501');
  assert.equal(hydratedQueueItems[0].syncedReferenceCode, 'INC-2026-KA-5501');

  // Normal Incidents list hydrated from server DB also contains the synced incident
  const serverList = Array.from(persistentServerIncidents.values());
  assert.equal(serverList.length, 1);
  assert.equal(serverList[0].id, 'inc-db-501');
  assert.equal(serverList[0].referenceCode, 'INC-2026-KA-5501');

  // Re-running auto-sync on Session 2 startup does NOT submit a duplicate
  await session2Coordinator.syncPendingReports();
  assert.equal(submitCalls, 1);
  assert.equal(persistentServerIncidents.size, 1);
});

test('never marks report Synced for demo records and supports dismissing/clearing only synced items', async () => {
  const storage = createMemoryOfflineStorage();
  const coordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => true,
    submitIncident: async (payload) => ({
      ...buildConfirmedIncident(payload, 'inc-demo-1', 'INC-2026-KA-0001'),
      isDemoRecord: true,
    }),
  });

  const demoAttemptItem = await coordinator.enqueueReport(
    buildSamplePayload({ title: 'Demo fallback rejection check' })
  );
  const res = await coordinator.syncPendingReports();
  assert.equal(res.synced.length, 0);
  assert.equal(res.failed.length, 1);
  assert.equal((await storage.get(demoAttemptItem.localId))?.syncStatus, 'failed');

  // Now test dismissSyncedReport and clearSyncedReports leave pending/failed items intact
  const realCoordinator = createOfflineSyncCoordinator({
    storage,
    isOnline: () => true,
    submitIncident: async (payload) =>
      buildConfirmedIncident(payload, 'inc-real-9', 'INC-2026-KA-9911'),
  });
  // Retry makes demoAttemptItem synced; enqueue a second item offline/via direct put as pending
  await realCoordinator.retryReport(demoAttemptItem.localId);
  await storage.put({
    localId: 'offline-still-pending',
    payload: buildSamplePayload({ title: 'Still pending item' }),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending',
    attempts: 0,
    lastError: null,
  });

  // Trying to dismiss a pending item must be ignored
  await realCoordinator.dismissSyncedReport('offline-still-pending');
  assert.ok(await storage.get('offline-still-pending'));

  // Dismissing / clearing synced removes synced items only
  const removedCount = await realCoordinator.clearSyncedReports();
  assert.equal(removedCount, 1);
  const remaining = await storage.list();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].localId, 'offline-still-pending');
});
