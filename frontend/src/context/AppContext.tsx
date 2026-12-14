import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { DISTRICT_COORDS } from '../data/districts';
import {
  DEMO_INCIDENTS,
  DEMO_NOTIFICATIONS,
  DEMO_RELIEF_GAPS,
  DEMO_SUPPLY_HUBS,
  DEMO_USERS,
  DEMO_VOLUNTEERS,
} from '../data/demoData';
import {
  FlaskApiError,
  getStoredApiConfig,
  getStoredAuthToken,
  lifegridFlaskApi,
  saveApiConfig,
  setStoredAuthToken,
} from '../services/lifegridApi';
import {
  createOfflineSyncCoordinator,
  isNetworkConnectivityError,
  OfflineIncidentPayload,
  OfflineQueuedIncident,
} from '../services/offlineIncidentQueue';
import {
  ApiConfig,
  ApiHealthStatus,
  AppPage,
  DataMode,
  Incident,
  IncidentFormDraft,
  IncidentSeverity,
  IncidentStatus,
  PlatformNotification,
  ReliefGapZone,
  ResourceRequest,
  SupplyHub,
  UserProfile,
  UserRole,
  ViewStateOverride,
  VolunteerUnit,
} from '../types/lifegrid';

const ACTIVE_PAGE_STORAGE_KEY = 'lifegrid_active_page';
const VALID_PAGES: AppPage[] = [
  'landing',
  'auth',
  'citizen',
  'volunteer',
  'admin',
  'incidents',
  'map',
  'ai',
  'radar',
  'coordination',
  'notifications',
  'stories',
  'recognition',
  'profile',
];

function getInitialPage(): AppPage {
  try {
    const saved = sessionStorage.getItem(ACTIVE_PAGE_STORAGE_KEY) as AppPage | null;
    if (saved && VALID_PAGES.includes(saved)) {
      if (getStoredApiConfig().mode === 'live_flask' && !getStoredAuthToken() && saved !== 'auth') {
        return 'landing';
      }
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'landing';
}

interface AppContextValue {
  page: AppPage;
  navigate: (nextPage: AppPage) => void;
  user: UserProfile | null;
  isHydratingAuth: boolean;
  apiConfig: ApiConfig;
  healthStatus: ApiHealthStatus | null;
  viewStateOverride: ViewStateOverride;
  setViewStateOverride: (state: ViewStateOverride) => void;
  isLoadingData: boolean;
  dataError: string | null;

  incidents: Incident[];
  volunteers: VolunteerUnit[];
  supplyHubs: SupplyHub[];
  reliefGaps: ReliefGapZone[];
  notifications: PlatformNotification[];
  resourceRequests: ResourceRequest[];
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string | null) => void;
  incidentDraft: IncidentFormDraft | null;
  setIncidentDraft: (draft: IncidentFormDraft | null) => void;

  // Auth actions
  loginWithDemoRole: (role: UserRole, targetPage?: AppPage) => void;
  loginViaFlask: (email: string, password: string) => Promise<void>;
  registerViaFlask: (payload: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
    role: UserRole;
    district: string;
    state?: string;
    preferredLanguage: 'en' | 'kn' | 'bilingual';
  }) => Promise<void>;
  logout: () => void;
  updateCurrentUser: (patch: Partial<UserProfile>) => Promise<void>;
  refreshCurrentUser: () => Promise<void>;

  // API configuration & sync
  updateApiConfig: (next: Partial<ApiConfig>) => void;
  switchDataMode: (mode: DataMode) => void;
  testFlaskHealth: () => Promise<ApiHealthStatus>;
  refreshWorkspaceData: () => Promise<void>;

  // Operational workflows
  createIncident: (
    payload: Omit<
      Incident,
      | 'id'
      | 'referenceCode'
      | 'reportedAt'
      | 'updatedAt'
      | 'timeline'
      | 'status'
      | 'latitude'
      | 'longitude'
    > & { latitude?: number; longitude?: number }
  ) => Promise<Incident>;
  verifyIncident: (
    incidentId: string,
    action: 'verify' | 'reject',
    note?: string,
    severity?: IncidentSeverity
  ) => Promise<Incident>;
  updateIncidentStatus: (
    incidentId: string,
    status: IncidentStatus,
    note: string,
    assignedVolunteerId?: string,
    completionImageAssetId?: string
  ) => Promise<void>;
  assignVolunteerToIncident: (volunteerId: string, incidentId: string) => Promise<void>;
  setVolunteerAvailability: (
    volunteerId: string,
    availability: 'available' | 'on_mission' | 'off_duty'
  ) => Promise<void>;
  allocateHubSupply: (
    hubId: string,
    sku: string,
    quantity: number,
    targetDistrict: string,
    extra?: { deliveryLocation?: string; assignedVolunteerId?: string; notes?: string }
  ) => Promise<void>;
  createResourceRequest: (payload: {
    sku: string;
    itemName: string;
    category?: string;
    quantityRequested: number;
    targetDistrict: string;
    deliveryAddress?: string;
    urgency: IncidentSeverity;
    incidentId?: string;
    hubId?: string;
    notes?: string;
  }) => Promise<ResourceRequest>;
  reviewResourceRequest: (
    requestId: string,
    payload: {
      status: 'approved' | 'fulfilled' | 'rejected';
      hubId?: string;
      assignedVolunteerId?: string;
      notes?: string;
    }
  ) => Promise<ResourceRequest>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;

  // Offline Emergency Reporting
  isOnline: boolean;
  offlineReports: OfflineQueuedIncident[];
  recentSyncedReports: OfflineQueuedIncident[];
  pendingOfflineCount: number;
  isSyncingOfflineReports: boolean;
  offlineSyncNotice: string | null;
  clearOfflineSyncNotice: () => void;
  dismissSyncedOfflineReport: (localId: string) => void;
  clearSyncedOfflineReports: () => void;
  queueOfflineIncident: (payload: OfflineIncidentPayload) => Promise<OfflineQueuedIncident>;
  syncOfflineReports: () => Promise<void>;
  retryOfflineIncident: (localId: string) => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [page, setPage] = useState<AppPage>(() => getInitialPage());
  const [user, setUser] = useState<UserProfile | null>(null);
  const [apiConfig, setApiConfig] = useState<ApiConfig>(() => getStoredApiConfig());
  const [isHydratingAuth, setIsHydratingAuth] = useState<boolean>(
    () => getStoredApiConfig().mode === 'live_flask' && Boolean(getStoredAuthToken())
  );
  const [healthStatus, setHealthStatus] = useState<ApiHealthStatus | null>(null);
  const [viewStateOverride, setViewStateOverride] = useState<ViewStateOverride>('populated');
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [incidents, setIncidents] = useState<Incident[]>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_INCIDENTS : []
  );
  const [volunteers, setVolunteers] = useState<VolunteerUnit[]>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_VOLUNTEERS : []
  );
  const [supplyHubs, setSupplyHubs] = useState<SupplyHub[]>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_SUPPLY_HUBS : []
  );
  const [reliefGaps, setReliefGaps] = useState<ReliefGapZone[]>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_RELIEF_GAPS : []
  );
  const [notifications, setNotifications] = useState<PlatformNotification[]>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_NOTIFICATIONS : []
  );
  const [resourceRequests, setResourceRequests] = useState<ResourceRequest[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(() =>
    getStoredApiConfig().mode === 'demo' ? DEMO_INCIDENTS[0]?.id ?? null : null
  );
  const [incidentDraft, setIncidentDraft] = useState<IncidentFormDraft | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [offlineReports, setOfflineReports] = useState<OfflineQueuedIncident[]>([]);
  const [recentSyncedReports, setRecentSyncedReports] = useState<OfflineQueuedIncident[]>([]);
  const [isSyncingOfflineReports, setIsSyncingOfflineReports] = useState(false);
  const [offlineSyncNotice, setOfflineSyncNotice] = useState<string | null>(null);

  const navigate = useCallback((nextPage: AppPage) => {
    setPage(nextPage);
    try {
      sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, nextPage);
    } catch {
      // Ignore storage errors
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const updateApiConfig = useCallback((next: Partial<ApiConfig>) => {
    setApiConfig((prev) => {
      const merged = { ...prev, ...next };
      saveApiConfig(merged);
      return merged;
    });
  }, []);

  // Hydrate authenticated user from stored JWT when running in live_flask mode
  useEffect(() => {
    if (apiConfig.mode !== 'live_flask') {
      setIsHydratingAuth(false);
      return;
    }
    const token = getStoredAuthToken();
    if (!token) {
      setIsHydratingAuth(false);
      return;
    }

    let cancelled = false;
    setIsHydratingAuth(true);
    lifegridFlaskApi.auth
      .me(apiConfig)
      .then((profile) => {
        if (!cancelled) {
          setUser(profile);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof FlaskApiError && err.status === 401) {
          setStoredAuthToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsHydratingAuth(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiConfig]);

  const refreshWorkspaceData = useCallback(async () => {
    if (apiConfig.mode === 'demo') {
      setDataError(null);
      setIsLoadingData(false);
      return;
    }
    if (!getStoredAuthToken()) {
      setIsLoadingData(false);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsLoadingData(false);
      return;
    }

    setIsLoadingData(true);
    setDataError(null);
    try {
      const [incRes, volRes, hubRes, gapRes, notifRes, reqRes] = await Promise.allSettled([
        lifegridFlaskApi.incidents.list(apiConfig),
        lifegridFlaskApi.volunteers.list(apiConfig),
        lifegridFlaskApi.resources.listHubs(apiConfig),
        lifegridFlaskApi.radar.listGaps(apiConfig),
        lifegridFlaskApi.notifications.list(apiConfig),
        lifegridFlaskApi.resources.listRequests(apiConfig),
      ]);

      const settledResults = [incRes, volRes, hubRes, gapRes, notifRes, reqRes];
      const unauthorized = settledResults.find(
        (res): res is PromiseRejectedResult =>
          res.status === 'rejected' &&
          res.reason instanceof FlaskApiError &&
          res.reason.status === 401
      );
      if (unauthorized) {
        setStoredAuthToken(null);
        setUser(null);
        setDataError('Your session has expired. Please sign in again.');
        setIncidents([]);
        setVolunteers([]);
        setSupplyHubs([]);
        setReliefGaps([]);
        setNotifications([]);
        setResourceRequests([]);
        return;
      }

      if (incRes.status === 'fulfilled') {
        const incData = incRes.value;
        setIncidents(incData);
        setSelectedIncidentId((prev) => {
          if (prev && incData.some((i) => i.id === prev)) return prev;
          return incData[0]?.id ?? null;
        });
      } else if (!isNetworkConnectivityError(incRes.reason) || navigator.onLine !== false) {
        const msg =
          incRes.reason instanceof Error
            ? incRes.reason.message
            : 'Failed to load incidents from Flask REST API.';
        setDataError(msg);
      }

      if (volRes.status === 'fulfilled') setVolunteers(volRes.value);
      if (hubRes.status === 'fulfilled') setSupplyHubs(hubRes.value);
      if (gapRes.status === 'fulfilled') setReliefGaps(gapRes.value);
      if (notifRes.status === 'fulfilled') setNotifications(notifRes.value);
      if (reqRes.status === 'fulfilled') setResourceRequests(reqRes.value);
    } catch (err) {
      if (!isNetworkConnectivityError(err) || navigator.onLine !== false) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Failed to load workspace records from Flask REST API.';
        setDataError(msg);
      }
    } finally {
      setIsLoadingData(false);
    }
  }, [apiConfig]);

  const switchDataMode = useCallback(
    (mode: DataMode) => {
      const next = { ...apiConfig, mode };
      saveApiConfig(next);
      setApiConfig(next);
      setViewStateOverride('populated');
      setDataError(null);

      if (mode === 'demo') {
        setIncidents(DEMO_INCIDENTS);
        setVolunteers(DEMO_VOLUNTEERS);
        setSupplyHubs(DEMO_SUPPLY_HUBS);
        setReliefGaps(DEMO_RELIEF_GAPS);
        setNotifications(DEMO_NOTIFICATIONS);
        setResourceRequests([]);
        setSelectedIncidentId(DEMO_INCIDENTS[0]?.id ?? null);
      } else {
        setIncidents([]);
        setVolunteers([]);
        setSupplyHubs([]);
        setReliefGaps([]);
        setNotifications([]);
        setResourceRequests([]);
        setSelectedIncidentId(null);
        if (user?.isDemoUser) {
          setStoredAuthToken(null);
          setUser(null);
        }
      }
    },
    [apiConfig, user]
  );

  useEffect(() => {
    if (apiConfig.mode === 'live_flask' && user && !user.isDemoUser) {
      void refreshWorkspaceData();
    }
  }, [apiConfig.mode, user, refreshWorkspaceData]);

  const testFlaskHealth = useCallback(async () => {
    const status = await lifegridFlaskApi.pingHealth(apiConfig);
    setHealthStatus(status);
    return status;
  }, [apiConfig]);

  const loginWithDemoRole = useCallback(
    (role: UserRole, targetPage?: AppPage) => {
      const demoProfile = DEMO_USERS[role];
      setUser(demoProfile);
      setStoredAuthToken(null);
      if (apiConfig.mode !== 'demo') {
        const next: ApiConfig = { ...apiConfig, mode: 'demo' };
        saveApiConfig(next);
        setApiConfig(next);
        setIncidents(DEMO_INCIDENTS);
        setVolunteers(DEMO_VOLUNTEERS);
        setSupplyHubs(DEMO_SUPPLY_HUBS);
        setReliefGaps(DEMO_RELIEF_GAPS);
        setNotifications(DEMO_NOTIFICATIONS);
        setResourceRequests([]);
        setSelectedIncidentId(DEMO_INCIDENTS[0]?.id ?? null);
        setDataError(null);
      }
      const defaultPage: Record<UserRole, AppPage> = {
        citizen: 'citizen',
        volunteer: 'volunteer',
        admin: 'admin',
      };
      navigate(targetPage ?? defaultPage[role]);
    },
    [apiConfig, navigate]
  );

  const loginViaFlask = useCallback(
    async (email: string, password: string) => {
      const liveConfig: ApiConfig =
        apiConfig.mode === 'live_flask'
          ? apiConfig
          : { ...apiConfig, mode: 'live_flask' };
      const res = await lifegridFlaskApi.auth.login(liveConfig, { email, password });

      if (apiConfig.mode !== 'live_flask') {
        saveApiConfig(liveConfig);
        setApiConfig(liveConfig);
        setIncidents([]);
        setVolunteers([]);
        setSupplyHubs([]);
        setReliefGaps([]);
        setNotifications([]);
        setResourceRequests([]);
        setSelectedIncidentId(null);
        setDataError(null);
      }

      setStoredAuthToken(res.access_token);
      setUser(res.user);
      const defaultPage: Record<UserRole, AppPage> = {
        citizen: 'citizen',
        volunteer: 'volunteer',
        admin: 'admin',
      };
      navigate(defaultPage[res.user.role]);
    },
    [apiConfig, navigate]
  );

  const registerViaFlask = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      phone: string;
      password: string;
      role: UserRole;
      district: string;
      state?: string;
      preferredLanguage: 'en' | 'kn' | 'bilingual';
    }) => {
      const liveConfig: ApiConfig =
        apiConfig.mode === 'live_flask'
          ? apiConfig
          : { ...apiConfig, mode: 'live_flask' };
      const res = await lifegridFlaskApi.auth.register(liveConfig, payload);

      if (apiConfig.mode !== 'live_flask') {
        saveApiConfig(liveConfig);
        setApiConfig(liveConfig);
        setIncidents([]);
        setVolunteers([]);
        setSupplyHubs([]);
        setReliefGaps([]);
        setNotifications([]);
        setResourceRequests([]);
        setSelectedIncidentId(null);
        setDataError(null);
      }

      setStoredAuthToken(res.access_token);
      setUser(res.user);
      const defaultPage: Record<UserRole, AppPage> = {
        citizen: 'citizen',
        volunteer: 'volunteer',
        admin: 'admin',
      };
      navigate(defaultPage[res.user.role]);
    },
    [apiConfig, navigate]
  );

  const logout = useCallback(() => {
    setStoredAuthToken(null);
    setUser(null);
    setDataError(null);
    setIncidentDraft(null);
    try {
      sessionStorage.removeItem(ACTIVE_PAGE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    if (apiConfig.mode === 'live_flask') {
      setIncidents([]);
      setVolunteers([]);
      setSupplyHubs([]);
      setReliefGaps([]);
      setNotifications([]);
      setResourceRequests([]);
      setSelectedIncidentId(null);
    }
    navigate('landing');
  }, [apiConfig.mode, navigate]);

  const updateCurrentUser = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (apiConfig.mode === 'live_flask') {
        const updated = await lifegridFlaskApi.auth.updateProfile(apiConfig, patch);
        setUser(updated);
        if (updated.role === 'volunteer') {
          const freshVols = await lifegridFlaskApi.volunteers.list(apiConfig);
          setVolunteers(freshVols);
        }
        return;
      }
      setUser((prev) => (prev ? { ...prev, ...patch } : prev));
    },
    [apiConfig]
  );

  const refreshCurrentUser = useCallback(async () => {
    if (apiConfig.mode !== 'live_flask' || !getStoredAuthToken()) return;
    const profile = await lifegridFlaskApi.auth.me(apiConfig);
    setUser(profile);
  }, [apiConfig]);

  const createIncident = useCallback(
    async (
      payload: Omit<
        Incident,
        | 'id'
        | 'referenceCode'
        | 'reportedAt'
        | 'updatedAt'
        | 'timeline'
        | 'status'
        | 'latitude'
        | 'longitude'
      > & { latitude?: number; longitude?: number }
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const created = await lifegridFlaskApi.incidents.create(apiConfig, payload);
        setIncidents((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        setSelectedIncidentId(created.id);
        return created;
      }

      const centroid = DISTRICT_COORDS[payload.district] || { lat: 20.5937, lng: 78.9629 };
      const now = new Date().toISOString();
      const newIncident: Incident = {
        ...payload,
        latitude: payload.latitude ?? centroid.lat,
        longitude: payload.longitude ?? centroid.lng,
        locationSource: payload.locationSource ?? (payload.latitude !== undefined ? 'manual' : 'district_centroid'),
        id: `inc-${Date.now()}`,
        referenceCode: `INC-2026-KA-${Math.floor(1000 + Math.random() * 8999)}`,
        status: 'reported',
        verificationStatus: 'pending',
        reportedAt: now,
        updatedAt: now,
        isDemoRecord: true,
        timeline: [
          {
            id: `tl-${Date.now()}`,
            timestamp: now,
            status: 'reported',
            actor: payload.reportedBy,
            note: 'Submitted in Demonstration Mode.',
          },
        ],
      };
      setIncidents((prev) => [newIncident, ...prev]);
      setSelectedIncidentId(newIncident.id);
      return newIncident;
    },
    [apiConfig]
  );

  const verifyIncident = useCallback(
    async (
      incidentId: string,
      action: 'verify' | 'reject',
      note?: string,
      severity?: IncidentSeverity
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const updated = await lifegridFlaskApi.incidents.verify(apiConfig, incidentId, {
          action,
          note,
          severity,
        });
        setIncidents((prev) =>
          prev.map((item) => (item.id === incidentId ? updated : item))
        );
        return updated;
      }

      const now = new Date().toISOString();
      const actor = user?.fullName || 'SEOC Admin';
      let updatedLocal: Incident | undefined;
      setIncidents((prev) =>
        prev.map((item) => {
          if (item.id !== incidentId) return item;
          const nextStatus: IncidentStatus =
            action === 'verify' && item.status === 'reported' ? 'triaged' : item.status;
          updatedLocal = {
            ...item,
            status: nextStatus,
            severity: severity ?? item.severity,
            verificationStatus: action === 'verify' ? 'verified' : 'rejected',
            verificationNote: note,
            updatedAt: now,
            timeline: [
              ...item.timeline,
              {
                id: `tl-${Date.now()}`,
                timestamp: now,
                status: nextStatus,
                actor,
                note:
                  note ||
                  (action === 'verify'
                    ? 'Verified in Demonstration Mode.'
                    : 'Rejected in Demonstration Mode.'),
              },
            ],
          };
          return updatedLocal;
        })
      );
      return updatedLocal!;
    },
    [apiConfig, user]
  );

  const updateIncidentStatus = useCallback(
    async (
      incidentId: string,
      status: IncidentStatus,
      note: string,
      assignedVolunteerId?: string,
      completionImageAssetId?: string
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const updated = await lifegridFlaskApi.incidents.updateStatus(
          apiConfig,
          incidentId,
          { status, note, assignedVolunteerId, completionImageAssetId }
        );
        setIncidents((prev) =>
          prev.map((item) => (item.id === incidentId ? updated : item))
        );
        if (status === 'resolved' || assignedVolunteerId) {
          const freshVols = await lifegridFlaskApi.volunteers.list(apiConfig);
          setVolunteers(freshVols);
        }
        return;
      }

      const now = new Date().toISOString();
      const actor = user?.fullName || 'Command Coordinator';
      const vol = volunteers.find((v) => v.id === assignedVolunteerId);

      setIncidents((prev) =>
        prev.map((item) => {
          if (item.id !== incidentId) return item;
          return {
            ...item,
            status,
            updatedAt: now,
            assignedVolunteerId: assignedVolunteerId ?? item.assignedVolunteerId,
            assignedUnitName: vol ? `${vol.fullName} · ${vol.callSign}` : item.assignedUnitName,
            timeline: [
              ...item.timeline,
              {
                id: `tl-${Date.now()}`,
                timestamp: now,
                status,
                actor,
                note,
              },
            ],
          };
        })
      );
    },
    [apiConfig, user, volunteers]
  );

  const assignVolunteerToIncident = useCallback(
    async (volunteerId: string, incidentId: string) => {
      if (apiConfig.mode === 'live_flask') {
        const res = await lifegridFlaskApi.volunteers.assign(
          apiConfig,
          volunteerId,
          incidentId
        );
        setVolunteers((prev) =>
          prev.map((v) => (v.id === volunteerId ? res.volunteer : v))
        );
        setIncidents((prev) =>
          prev.map((inc) => (inc.id === incidentId ? res.incident : inc))
        );
        return;
      }

      const vol = volunteers.find((v) => v.id === volunteerId);
      if (!vol) return;

      setVolunteers((prev) =>
        prev.map((v) =>
          v.id === volunteerId
            ? { ...v, availability: 'on_mission', activeIncidentId: incidentId }
            : v
        )
      );
      await updateIncidentStatus(
        incidentId,
        'dispatched',
        `Assigned unit ${vol.fullName} (${vol.callSign}) in Demonstration Mode.`,
        volunteerId
      );
    },
    [apiConfig, updateIncidentStatus, volunteers]
  );

  const setVolunteerAvailability = useCallback(
    async (
      volunteerId: string,
      availability: 'available' | 'on_mission' | 'off_duty'
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const updated = await lifegridFlaskApi.volunteers.updateAvailability(
          apiConfig,
          volunteerId,
          availability
        );
        setVolunteers((prev) =>
          prev.map((v) => (v.id === volunteerId ? updated : v))
        );
        if (user?.role === 'volunteer') {
          setUser((prev) => (prev ? { ...prev, availability } : prev));
        }
        return;
      }

      setVolunteers((prev) =>
        prev.map((v) => (v.id === volunteerId ? { ...v, availability } : v))
      );
      if (user?.role === 'volunteer') {
        setUser((prev) => (prev ? { ...prev, availability } : prev));
      }
    },
    [apiConfig, user]
  );

  const allocateHubSupply = useCallback(
    async (
      hubId: string,
      sku: string,
      quantity: number,
      targetDistrict: string,
      extra?: { deliveryLocation?: string; assignedVolunteerId?: string; notes?: string }
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const updatedHub = await lifegridFlaskApi.resources.allocate(apiConfig, {
          hubId,
          sku,
          quantity,
          targetDistrict,
          deliveryLocation: extra?.deliveryLocation,
          assignedVolunteerId: extra?.assignedVolunteerId,
          notes: extra?.notes,
        });
        setSupplyHubs((prev) =>
          prev.map((h) => (h.id === hubId ? updatedHub : h))
        );
        const freshNotifs = await lifegridFlaskApi.notifications.list(apiConfig);
        setNotifications(freshNotifs);
        return;
      }

      setSupplyHubs((prev) =>
        prev.map((hub) => {
          if (hub.id !== hubId) return hub;
          const updatedItems = hub.items.map((item) =>
            item.sku === sku
              ? {
                  ...item,
                  quantityAvailable: Math.max(0, item.quantityAvailable - quantity),
                }
              : item
          );
          const hasCritical = updatedItems.some(
            (i) => i.quantityAvailable < i.minimumThreshold * 0.6
          );
          const hasLow = updatedItems.some(
            (i) => i.quantityAvailable < i.minimumThreshold
          );
          return {
            ...hub,
            items: updatedItems,
            readinessStatus: hasCritical
              ? 'critical_deficit'
              : hasLow
              ? 'low_stock'
              : 'nominal',
          };
        })
      );

      setNotifications((prev) => [
        {
          id: `not-${Date.now()}`,
          title: `Supply Allocation Dispatched to ${targetDistrict}`,
          message: `${quantity} units (${sku}) dispatched from depot in Demonstration Mode.`,
          category: 'resource',
          createdAt: new Date().toISOString(),
          read: false,
          targetPage: 'coordination',
          isDemoRecord: true,
        },
        ...prev,
      ]);
    },
    [apiConfig]
  );

  const createResourceRequest = useCallback(
    async (payload: {
      sku: string;
      itemName: string;
      category?: string;
      quantityRequested: number;
      targetDistrict: string;
      deliveryAddress?: string;
      urgency: IncidentSeverity;
      incidentId?: string;
      hubId?: string;
      notes?: string;
    }) => {
      if (apiConfig.mode === 'live_flask') {
        const created = await lifegridFlaskApi.resources.createRequest(apiConfig, {
          ...payload,
          category: payload.category as never,
        });
        setResourceRequests((prev) => [created, ...prev]);
        return created;
      }

      const demoReq: ResourceRequest = {
        id: `req-${Date.now()}`,
        requesterId: user?.id || 'demo-usr',
        sku: payload.sku,
        itemName: payload.itemName,
        quantityRequested: payload.quantityRequested,
        targetDistrict: payload.targetDistrict,
        urgency: payload.urgency,
        status: 'pending',
        notes: payload.notes ?? null,
        createdAt: new Date().toISOString(),
      };
      setResourceRequests((prev) => [demoReq, ...prev]);
      return demoReq;
    },
    [apiConfig, user]
  );

  const reviewResourceRequest = useCallback(
    async (
      requestId: string,
      payload: {
        status: 'approved' | 'fulfilled' | 'rejected';
        hubId?: string;
        assignedVolunteerId?: string;
        notes?: string;
      }
    ) => {
      if (apiConfig.mode === 'live_flask') {
        const updated = await lifegridFlaskApi.resources.reviewRequest(
          apiConfig,
          requestId,
          payload
        );
        setResourceRequests((prev) =>
          prev.map((r) => (r.id === requestId ? updated : r))
        );
        if (payload.status === 'fulfilled') {
          const freshHubs = await lifegridFlaskApi.resources.listHubs(apiConfig);
          setSupplyHubs(freshHubs);
        }
        return updated;
      }

      let updatedLocal: ResourceRequest | undefined;
      setResourceRequests((prev) =>
        prev.map((r) => {
          if (r.id !== requestId) return r;
          updatedLocal = { ...r, status: payload.status, notes: payload.notes ?? r.notes };
          return updatedLocal;
        })
      );
      return updatedLocal!;
    },
    [apiConfig]
  );

  const markNotificationRead = useCallback(
    async (id: string) => {
      if (apiConfig.mode === 'live_flask') {
        await lifegridFlaskApi.notifications.markRead(apiConfig, id);
      }
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
    },
    [apiConfig]
  );

  const markAllNotificationsRead = useCallback(async () => {
    if (apiConfig.mode === 'live_flask') {
      await lifegridFlaskApi.notifications.markAllRead(apiConfig);
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, [apiConfig]);

  const createIncidentRef = useRef(createIncident);
  createIncidentRef.current = createIncident;

  const apiModeRef = useRef(apiConfig.mode);
  apiModeRef.current = apiConfig.mode;

  const userRef = useRef(user);
  userRef.current = user;

  const offlineCoordinatorRef = useRef<ReturnType<typeof createOfflineSyncCoordinator> | null>(
    null
  );
  if (!offlineCoordinatorRef.current) {
    offlineCoordinatorRef.current = createOfflineSyncCoordinator({
      submitIncident: async (payload) => {
        if (
          apiModeRef.current !== 'live_flask' ||
          !getStoredAuthToken() ||
          !userRef.current ||
          userRef.current.isDemoUser
        ) {
          throw new Error(
            'Sign in with a live Flask account to synchronize offline reports to the server database.'
          );
        }
        return createIncidentRef.current(payload);
      },
      isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
      onQueueChange: (items) => {
        setOfflineReports(items.filter((item) => item.syncStatus !== 'synced'));
        setRecentSyncedReports(items.filter((item) => item.syncStatus === 'synced'));
      },
    });
  }

  const syncOfflineReports = useCallback(async () => {
    const coordinator = offlineCoordinatorRef.current;
    if (!coordinator) return;
    setIsSyncingOfflineReports(true);
    try {
      const result = await coordinator.syncPendingReports();
      if (!result.skippedOffline && !result.alreadySyncing && result.synced.length > 0) {
        const count = result.synced.length;
        const refs = result.synced
          .map((item) => item.syncedReferenceCode)
          .filter(Boolean)
          .join(', ');
        setOfflineSyncNotice(
          `Successfully synchronized ${count} offline emergency report${count > 1 ? 's' : ''}${
            refs ? ` (${refs})` : ''
          }.`
        );
      }
    } finally {
      setIsSyncingOfflineReports(false);
    }
  }, []);

  const retryOfflineIncident = useCallback(async (localId: string) => {
    const coordinator = offlineCoordinatorRef.current;
    if (!coordinator) return;
    setIsSyncingOfflineReports(true);
    try {
      const result = await coordinator.retryReport(localId);
      if (result.skippedOffline) {
        setOfflineSyncNotice('Still offline — retry automatically when internet returns.');
      } else if (result.synced.length > 0) {
        const ref = result.synced[0].syncedReferenceCode;
        setOfflineSyncNotice(
          `Successfully synchronized offline report${ref ? ` as ${ref}` : ''}.`
        );
      }
    } finally {
      setIsSyncingOfflineReports(false);
    }
  }, []);

  const queueOfflineIncident = useCallback(async (payload: OfflineIncidentPayload) => {
    const coordinator = offlineCoordinatorRef.current!;
    const saved = await coordinator.enqueueReport(payload);
    return saved;
  }, []);

  const clearOfflineSyncNotice = useCallback(() => setOfflineSyncNotice(null), []);

  const dismissSyncedOfflineReport = useCallback((localId: string) => {
    setRecentSyncedReports((prev) => prev.filter((item) => item.localId !== localId));
    void offlineCoordinatorRef.current?.dismissSyncedReport(localId);
  }, []);

  const clearSyncedOfflineReports = useCallback(() => {
    setRecentSyncedReports([]);
    void offlineCoordinatorRef.current?.clearSyncedReports();
  }, []);

  // Hydrate persisted offline reports and listen for browser online/offline transitions
  useEffect(() => {
    const coordinator = offlineCoordinatorRef.current;
    if (!coordinator) return;

    void coordinator.recoverInterruptedItems().catch(() => undefined);

    const handleOnline = () => {
      setIsOnline(true);
      if (
        apiModeRef.current === 'live_flask' &&
        getStoredAuthToken() &&
        userRef.current &&
        !userRef.current.isDemoUser
      ) {
        void syncOfflineReports();
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncOfflineReports]);

  // Trigger auto-sync if device comes up online with pending reports after auth hydration
  useEffect(() => {
    if (!isOnline || isHydratingAuth || isSyncingOfflineReports) return;
    if (!user || user.isDemoUser || apiConfig.mode !== 'live_flask' || !getStoredAuthToken()) {
      return;
    }
    if (offlineReports.some((item) => item.syncStatus === 'pending')) {
      void syncOfflineReports();
    }
  }, [
    apiConfig.mode,
    isHydratingAuth,
    isOnline,
    isSyncingOfflineReports,
    offlineReports,
    syncOfflineReports,
    user,
  ]);

  return (
    <AppContext.Provider
      value={{
        page,
        navigate,
        user,
        isHydratingAuth,
        apiConfig,
        healthStatus,
        viewStateOverride,
        setViewStateOverride,
        isLoadingData,
        dataError,
        incidents,
        volunteers,
        supplyHubs,
        reliefGaps,
        notifications,
        resourceRequests,
        selectedIncidentId,
        setSelectedIncidentId,
        incidentDraft,
        setIncidentDraft,
        loginWithDemoRole,
        loginViaFlask,
        registerViaFlask,
        logout,
        updateCurrentUser,
        refreshCurrentUser,
        updateApiConfig,
        switchDataMode,
        testFlaskHealth,
        refreshWorkspaceData,
        createIncident,
        verifyIncident,
        updateIncidentStatus,
        assignVolunteerToIncident,
        setVolunteerAvailability,
        allocateHubSupply,
        createResourceRequest,
        reviewResourceRequest,
        markNotificationRead,
        markAllNotificationsRead,
        isOnline,
        offlineReports,
        recentSyncedReports,
        pendingOfflineCount: offlineReports.length,
        isSyncingOfflineReports,
        offlineSyncNotice,
        clearOfflineSyncNotice,
        dismissSyncedOfflineReport,
        clearSyncedOfflineReports,
        queueOfflineIncident,
        syncOfflineReports,
        retryOfflineIncident,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
