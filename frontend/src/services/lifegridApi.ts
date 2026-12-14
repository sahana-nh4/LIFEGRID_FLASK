import {
  AdminRecognitionAudit,
  AiBilingualTranslation,
  AiChatMessage,
  AiClassificationResult,
  AiCommandAnalysisResponse,
  AiDemandPredictionRow,
  AiDuplicateCandidate,
  AiImageAnalysisResult,
  AiSimulationResponse,
  AiSimulationScenarioInput,
  AiSituationSummary,
  AiSmartMatchSuggestion,
  ApiConfig,
  ApiHealthStatus,
  AppreciationCategory,
  CommunityStory,
  EligibleAppreciationTarget,
  EmailDeliveryLogItem,
  Incident,
  IncidentSeverity,
  IncidentStatus,
  MediaAsset,
  MediaCategory,
  PaginatedStories,
  PlatformNotification,
  PointTransactionItem,
  RecognitionLeaderboardResponse,
  RecognitionSummary,
  ReliefGapZone,
  ResourceAllocationItem,
  ResourceCategory,
  ResourceRequest,
  ReverseGeocodeResult,
  SupplyHub,
  SupplyStockTransactionItem,
  UserBadgeItem,
  UserProfile,
  UserRole,
  VolunteerAppreciationItem,
  VolunteerUnit,
} from '../types/lifegrid';

const CONFIG_STORAGE_KEY = 'lifegrid_flask_api_config';
const TOKEN_STORAGE_KEY = 'lifegrid_flask_jwt_token';

const ENV = (
  import.meta as unknown as { env?: Record<string, string | boolean | undefined> }
).env;

const IS_DEV = Boolean(ENV?.DEV);
const ENV_FLASK_BASE_URL =
  typeof ENV?.VITE_FLASK_API_BASE_URL === 'string'
    ? ENV.VITE_FLASK_API_BASE_URL.trim()
    : '';
const ENV_TIMEOUT_MS = Number(ENV?.VITE_FLASK_API_TIMEOUT_MS) || 8000;

export const DEFAULT_FLASK_BASE_URL =
  ENV_FLASK_BASE_URL || 'http://localhost:5000/api/v1';

export function getStoredApiConfig(): ApiConfig {
  // Production builds always use environment-configured Live Flask API settings.
  if (!IS_DEV) {
    return {
      baseUrl: DEFAULT_FLASK_BASE_URL,
      mode: 'live_flask',
      timeoutMs: Math.max(1000, ENV_TIMEOUT_MS),
    };
  }

  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ApiConfig>;
      return {
        baseUrl: ENV_FLASK_BASE_URL || parsed.baseUrl || DEFAULT_FLASK_BASE_URL,
        mode: parsed.mode === 'demo' ? 'demo' : 'live_flask',
        timeoutMs:
          typeof parsed.timeoutMs === 'number'
            ? parsed.timeoutMs
            : Math.max(1000, ENV_TIMEOUT_MS),
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    baseUrl: DEFAULT_FLASK_BASE_URL,
    mode: 'live_flask',
    timeoutMs: Math.max(1000, ENV_TIMEOUT_MS),
  };
}

export function saveApiConfig(config: ApiConfig): void {
  if (!IS_DEV) return;
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage write errors
  }
}

export function getStoredAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export class FlaskApiError extends Error {
  status?: number;
  endpoint: string;

  constructor(message: string, endpoint: string, status?: number) {
    super(message);
    this.name = 'FlaskApiError';
    this.endpoint = endpoint;
    this.status = status;
  }
}

async function requestFlask<T>(
  config: ApiConfig,
  endpoint: string,
  options: RequestInit = {},
  timeoutMs: number = config.timeoutMs
): Promise<T> {
  const cleanBase = config.baseUrl.replace(/\/+$/, '');
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${cleanBase}${cleanEndpoint}`;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const token = getStoredAuthToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  try {
    const response = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      let detail = `HTTP ${response.status} ${response.statusText}`;
      try {
        const body = await response.json();
        if (body?.message || body?.error) {
          detail = body.message || body.error;
        }
      } catch {
        // Keep HTTP status message
      }
      throw new FlaskApiError(detail, cleanEndpoint, response.status);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof FlaskApiError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new FlaskApiError(
        `Request timed out after ${timeoutMs}ms waiting for Flask API at ${url}.`,
        cleanEndpoint
      );
    }
    throw new FlaskApiError(
      'Unable to reach the LIFEGRID service. Please check your connection and try again.',
      cleanEndpoint
    );
  } finally {
    window.clearTimeout(timer);
  }
}

function uploadWithProgress<T>(
  config: ApiConfig,
  endpoint: string,
  method: 'POST' | 'PUT',
  formData: FormData,
  onProgress?: (percent: number) => void
): Promise<T> {
  const cleanBase = config.baseUrl.replace(/\/+$/, '');
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${cleanBase}${cleanEndpoint}`;
  const token = getStoredAuthToken();

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.timeout = Math.max(config.timeoutMs, 30000);
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(new FlaskApiError('Invalid JSON response from media endpoint.', cleanEndpoint, xhr.status));
        }
        return;
      }

      let detail = `HTTP ${xhr.status} ${xhr.statusText}`;
      try {
        const body = JSON.parse(xhr.responseText);
        if (body?.message || body?.error) {
          detail = body.message || body.error;
        }
      } catch {
        // Keep HTTP status message
      }
      reject(new FlaskApiError(detail, cleanEndpoint, xhr.status));
    };

    xhr.onerror = () => {
      reject(
        new FlaskApiError(
          `Unable to upload media to Flask backend at ${url}.`,
          cleanEndpoint
        )
      );
    };

    xhr.ontimeout = () => {
      reject(
        new FlaskApiError(
          `Media upload timed out waiting for Flask API at ${url}.`,
          cleanEndpoint
        )
      );
    };

    xhr.send(formData);
  });
}

/**
 * LIFEGRID AI Flask REST API Client
 * Maps every frontend workflow to clean REST endpoints backed by Python Flask & MySQL.
 */
export const lifegridFlaskApi = {
  async pingHealth(config: ApiConfig): Promise<ApiHealthStatus> {
    const started = performance.now();
    try {
      const res = await requestFlask<{
        status?: string;
        database?: string;
        flask_version?: string;
      }>(config, '/health', { method: 'GET' });
      return {
        reachable: true,
        statusCode: 200,
        latencyMs: Math.round(performance.now() - started),
        databaseEngine: res.database || 'MySQL',
        flaskVersion: res.flask_version || 'Flask REST',
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown connection error';
      return {
        reachable: false,
        statusCode: err instanceof FlaskApiError ? err.status : undefined,
        latencyMs: Math.round(performance.now() - started),
        checkedAt: new Date().toISOString(),
        errorMessage: message,
      };
    }
  },

  auth: {
    login(config: ApiConfig, payload: { email: string; password: string }) {
      return requestFlask<{ access_token: string; user: UserProfile }>(
        config,
        '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },
    register(
      config: ApiConfig,
      payload: {
        fullName: string;
        email: string;
        phone: string;
        password: string;
        role: UserRole;
        district: string;
        state?: string;
        preferredLanguage: 'en' | 'kn' | 'bilingual';
      }
    ) {
      return requestFlask<{ access_token: string; user: UserProfile }>(
        config,
        '/auth/register',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
    },
    me(config: ApiConfig) {
      return requestFlask<UserProfile>(config, '/auth/me', { method: 'GET' });
    },
    updateProfile(config: ApiConfig, payload: Partial<UserProfile>) {
      return requestFlask<UserProfile>(config, '/auth/me', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    listUsers(config: ApiConfig, role?: UserRole) {
      const qs = role ? `?role=${encodeURIComponent(role)}` : '';
      return requestFlask<UserProfile[]>(config, `/auth/users${qs}`, { method: 'GET' });
    },
    updateUser(
      config: ApiConfig,
      userId: string,
      payload: { isActive?: boolean; role?: UserRole; district?: string }
    ) {
      return requestFlask<UserProfile>(config, `/auth/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
  },

  incidents: {
    list(config: ApiConfig, params?: { district?: string; status?: string }) {
      const qs = new URLSearchParams();
      if (params?.district) qs.set('district', params.district);
      if (params?.status) qs.set('status', params.status);
      const query = qs.toString() ? `?${qs.toString()}` : '';
      return requestFlask<Incident[]>(config, `/incidents${query}`, { method: 'GET' });
    },
    create(
      config: ApiConfig,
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
    ) {
      return requestFlask<Incident>(config, '/incidents', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    updateStatus(
      config: ApiConfig,
      incidentId: string,
      payload: {
        status: IncidentStatus;
        note: string;
        assignedVolunteerId?: string;
        completionImageAssetId?: string;
      }
    ) {
      return requestFlask<Incident>(config, `/incidents/${incidentId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    verify(
      config: ApiConfig,
      incidentId: string,
      payload: { action: 'verify' | 'reject'; note?: string; severity?: IncidentSeverity }
    ) {
      return requestFlask<Incident>(config, `/incidents/${incidentId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
  },

  volunteers: {
    list(config: ApiConfig) {
      return requestFlask<VolunteerUnit[]>(config, '/volunteers', { method: 'GET' });
    },
    assign(config: ApiConfig, volunteerId: string, incidentId: string) {
      return requestFlask<{ volunteer: VolunteerUnit; incident: Incident }>(
        config,
        `/volunteers/${volunteerId}/assign`,
        {
          method: 'POST',
          body: JSON.stringify({ incidentId }),
        }
      );
    },
    updateAvailability(
      config: ApiConfig,
      volunteerId: string,
      availability: 'available' | 'on_mission' | 'off_duty'
    ) {
      return requestFlask<VolunteerUnit>(
        config,
        `/volunteers/${volunteerId}/availability`,
        {
          method: 'PATCH',
          body: JSON.stringify({ availability }),
        }
      );
    },
    startLiveLocation(
      config: ApiConfig,
      payload: { latitude: number; longitude: number; accuracyMeters?: number | null }
    ) {
      return requestFlask<VolunteerUnit>(config, '/volunteers/me/live-location/start', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    updateLiveLocation(
      config: ApiConfig,
      payload: { latitude: number; longitude: number; accuracyMeters?: number | null }
    ) {
      return requestFlask<VolunteerUnit>(config, '/volunteers/me/live-location', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    stopLiveLocation(config: ApiConfig) {
      return requestFlask<VolunteerUnit>(config, '/volunteers/me/live-location/stop', {
        method: 'POST',
      });
    },
  },

  resources: {
    listHubs(config: ApiConfig) {
      return requestFlask<SupplyHub[]>(config, '/resources/hubs', { method: 'GET' });
    },
    createHub(
      config: ApiConfig,
      payload: {
        name: string;
        district: string;
        address: string;
        latitude: number;
        longitude: number;
        coordinatorName: string;
        contactPhone: string;
        items?: {
          sku: string;
          name: string;
          category?: ResourceCategory;
          unit: string;
          quantityAvailable: number;
          minimumThreshold: number;
          expiryDate?: string | null;
        }[];
      }
    ) {
      return requestFlask<SupplyHub>(config, '/resources/hubs', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    updateInventory(
      config: ApiConfig,
      hubId: string,
      payload: {
        sku: string;
        name?: string;
        category?: ResourceCategory;
        unit?: string;
        addQuantity?: number;
        quantityAvailable?: number;
        minimumThreshold?: number;
        expiryDate?: string | null;
        notes?: string;
      }
    ) {
      return requestFlask<SupplyHub>(config, `/resources/hubs/${hubId}/inventory`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    allocate(
      config: ApiConfig,
      payload: {
        hubId: string;
        sku: string;
        quantity: number;
        targetDistrict: string;
        deliveryLocation?: string;
        assignedVolunteerId?: string;
        incidentId?: string;
        notes?: string;
      }
    ) {
      return requestFlask<SupplyHub>(config, '/resources/allocate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    listAllocations(config: ApiConfig) {
      return requestFlask<ResourceAllocationItem[]>(config, '/resources/allocations', {
        method: 'GET',
      });
    },
    updateAllocation(
      config: ApiConfig,
      allocationId: string,
      payload: {
        status: 'allocated' | 'in_transit' | 'delivered';
        distributedQuantity?: number;
        completionAssetId?: string;
        notes?: string;
      }
    ) {
      return requestFlask<ResourceAllocationItem>(
        config,
        `/resources/allocations/${allocationId}`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
    },
    listTransactions(config: ApiConfig, hubId?: string) {
      const qs = hubId ? `?hubId=${encodeURIComponent(hubId)}` : '';
      return requestFlask<SupplyStockTransactionItem[]>(
        config,
        `/resources/transactions${qs}`,
        { method: 'GET' }
      );
    },
    listRequests(config: ApiConfig) {
      return requestFlask<ResourceRequest[]>(config, '/resources/requests', {
        method: 'GET',
      });
    },
    createRequest(
      config: ApiConfig,
      payload: {
        sku: string;
        itemName: string;
        category?: ResourceCategory;
        quantityRequested: number;
        targetDistrict: string;
        deliveryAddress?: string;
        urgency: IncidentSeverity;
        incidentId?: string;
        hubId?: string;
        notes?: string;
      }
    ) {
      return requestFlask<ResourceRequest>(config, '/resources/requests', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    reviewRequest(
      config: ApiConfig,
      requestId: string,
      payload: {
        status: 'approved' | 'fulfilled' | 'rejected';
        hubId?: string;
        assignedVolunteerId?: string;
        notes?: string;
      }
    ) {
      return requestFlask<ResourceRequest>(
        config,
        `/resources/requests/${requestId}/review`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
    },
  },

  radar: {
    listGaps(config: ApiConfig) {
      return requestFlask<ReliefGapZone[]>(config, '/radar/gaps', { method: 'GET' });
    },
  },

  notifications: {
    list(config: ApiConfig) {
      return requestFlask<PlatformNotification[]>(config, '/notifications', {
        method: 'GET',
      });
    },
    markRead(config: ApiConfig, id: string) {
      return requestFlask<PlatformNotification>(
        config,
        `/notifications/${id}/read`,
        { method: 'PATCH' }
      );
    },
    markAllRead(config: ApiConfig) {
      return requestFlask<{ updatedCount: number }>(config, '/notifications/read-all', {
        method: 'PATCH',
      });
    },
    listEmailLogs(config: ApiConfig) {
      return requestFlask<EmailDeliveryLogItem[]>(config, '/notifications/email-logs', {
        method: 'GET',
      });
    },
  },

  stories: {
    list(
      config: ApiConfig,
      params?: {
        page?: number;
        perPage?: number;
        district?: string;
        status?: string;
        flaggedOnly?: boolean;
      }
    ) {
      const qs = new URLSearchParams();
      if (params?.page) qs.set('page', String(params.page));
      if (params?.perPage) qs.set('perPage', String(params.perPage));
      if (params?.district) qs.set('district', params.district);
      if (params?.status) qs.set('status', params.status);
      if (params?.flaggedOnly) qs.set('flaggedOnly', 'true');
      const query = qs.toString() ? `?${qs.toString()}` : '';
      return requestFlask<PaginatedStories>(config, `/stories${query}`, { method: 'GET' });
    },
    create(
      config: ApiConfig,
      payload: {
        caption: string;
        description: string;
        district: string;
        incidentId?: string;
        photoAssetId?: string;
        photoUrl?: string;
        consentConfirmed: boolean;
      }
    ) {
      return requestFlask<CommunityStory>(config, '/stories', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    toggleLike(config: ApiConfig, storyId: string) {
      return requestFlask<CommunityStory>(config, `/stories/${storyId}/like`, {
        method: 'POST',
      });
    },
    addComment(
      config: ApiConfig,
      storyId: string,
      content: string,
      parentCommentId?: string
    ) {
      return requestFlask<CommunityStory>(config, `/stories/${storyId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content, ...(parentCommentId ? { parentCommentId } : {}) }),
      });
    },
    moderateComment(
      config: ApiConfig,
      commentId: string,
      payload: { action: 'hide' | 'restore'; reason?: string }
    ) {
      return requestFlask<CommunityStory>(config, `/stories/comments/${commentId}/moderate`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    report(config: ApiConfig, storyId: string, reason: string) {
      return requestFlask<CommunityStory>(config, `/stories/${storyId}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
    },
    moderate(
      config: ApiConfig,
      storyId: string,
      payload: { action: 'approve' | 'reject' | 'dismiss_reports'; note?: string }
    ) {
      return requestFlask<CommunityStory>(config, `/stories/${storyId}/moderate`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    remove(config: ApiConfig, storyId: string) {
      return requestFlask<{ deleted: boolean; id: string }>(config, `/stories/${storyId}`, {
        method: 'DELETE',
      });
    },
  },

  media: {
    list(
      config: ApiConfig,
      params?: { category?: MediaCategory; entityType?: string; entityId?: string }
    ) {
      const qs = new URLSearchParams();
      if (params?.category) qs.set('category', params.category);
      if (params?.entityType) qs.set('entityType', params.entityType);
      if (params?.entityId) qs.set('entityId', params.entityId);
      const query = qs.toString() ? `?${qs.toString()}` : '';
      return requestFlask<MediaAsset[]>(config, `/media${query}`, { method: 'GET' });
    },
    upload(
      config: ApiConfig,
      payload: {
        file: File;
        category: MediaCategory;
        entityType?: string;
        entityId?: string;
        isSensitive?: boolean;
        onProgress?: (percent: number) => void;
      }
    ) {
      const fd = new FormData();
      fd.append('image', payload.file);
      fd.append('category', payload.category);
      if (payload.entityType) fd.append('entityType', payload.entityType);
      if (payload.entityId) fd.append('entityId', payload.entityId);
      if (payload.isSensitive !== undefined) {
        fd.append('isSensitive', String(payload.isSensitive));
      }
      return uploadWithProgress<MediaAsset>(
        config,
        '/media/upload',
        'POST',
        fd,
        payload.onProgress
      );
    },
    replace(
      config: ApiConfig,
      assetId: string,
      payload: {
        file: File;
        isSensitive?: boolean;
        onProgress?: (percent: number) => void;
      }
    ) {
      const fd = new FormData();
      fd.append('image', payload.file);
      if (payload.isSensitive !== undefined) {
        fd.append('isSensitive', String(payload.isSensitive));
      }
      return uploadWithProgress<MediaAsset>(
        config,
        `/media/${assetId}`,
        'PUT',
        fd,
        payload.onProgress
      );
    },
    remove(config: ApiConfig, assetId: string) {
      return requestFlask<{ deleted: boolean; id: string }>(config, `/media/${assetId}`, {
        method: 'DELETE',
      });
    },
  },

  ai: {
    classifyIncident(config: ApiConfig, payload: { text: string; district?: string }) {
      return requestFlask<AiClassificationResult>(config, '/ai/classify', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    checkDuplicates(
      config: ApiConfig,
      payload: { title: string; description: string; latitude: number; longitude: number }
    ) {
      return requestFlask<AiDuplicateCandidate[]>(config, '/ai/duplicates', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    getSituationSummary(
      config: ApiConfig,
      payload: { district: string; timeWindowHours: number }
    ) {
      return requestFlask<AiSituationSummary>(config, '/ai/situation-summary', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    predictDemand(config: ApiConfig, payload: { horizonHours: 24 | 72 }) {
      return requestFlask<AiDemandPredictionRow[]>(config, '/ai/demand-prediction', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    matchResources(config: ApiConfig) {
      return requestFlask<AiSmartMatchSuggestion[]>(config, '/ai/smart-match', {
        method: 'POST',
      });
    },
    translateAssistant(
      config: ApiConfig,
      payload: { text: string; sourceLanguage: 'en' | 'kn'; targetLanguage: 'en' | 'kn' }
    ) {
      return requestFlask<AiBilingualTranslation>(config, '/ai/translate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    analyzeImage(config: ApiConfig, formData: FormData) {
      return requestFlask<AiImageAnalysisResult>(
        config,
        '/ai/analyze-image',
        {
          method: 'POST',
          body: formData,
        },
        Math.max(config.timeoutMs, 30000)
      );
    },
    chat(
      config: ApiConfig,
      payload: { message: string; role: UserRole; district: string }
    ) {
      return requestFlask<AiChatMessage>(config, '/ai/chat', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    commandCentreAnalyze(
      config: ApiConfig,
      payload: { district?: string | null; incidentId?: string | null; includeResolved?: boolean } = {}
    ) {
      return requestFlask<AiCommandAnalysisResponse>(config, '/ai/command-centre/analyze', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    commandCentreSimulate(
      config: ApiConfig,
      payload: { district?: string | null; scenarios: AiSimulationScenarioInput[] }
    ) {
      return requestFlask<AiSimulationResponse>(config, '/ai/command-centre/simulate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
  },

  location: {
    reverseGeocode(config: ApiConfig, lat: number, lng: number) {
      return requestFlask<ReverseGeocodeResult>(
        config,
        `/location/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
        { method: 'GET' }
      );
    },
  },

  recognition: {
    summary(config: ApiConfig) {
      return requestFlask<RecognitionSummary>(config, '/recognition/summary', {
        method: 'GET',
      });
    },
    leaderboard(config: ApiConfig) {
      return requestFlask<RecognitionLeaderboardResponse>(config, '/recognition/leaderboard', {
        method: 'GET',
      });
    },
    eligibleTargets(config: ApiConfig) {
      return requestFlask<EligibleAppreciationTarget[]>(
        config,
        '/recognition/eligible-targets',
        { method: 'GET' }
      );
    },
    appreciate(
      config: ApiConfig,
      payload: {
        incidentId?: string;
        storyId?: string;
        stars: number;
        category: AppreciationCategory;
        message?: string;
      }
    ) {
      return requestFlask<VolunteerAppreciationItem>(config, '/recognition/appreciate', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    adminAudit(config: ApiConfig) {
      return requestFlask<AdminRecognitionAudit>(config, '/recognition/admin/audit', {
        method: 'GET',
      });
    },
    adminAward(
      config: ApiConfig,
      payload: { userId: string; points: number; reason: string }
    ) {
      return requestFlask<PointTransactionItem>(config, '/recognition/admin/award', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    adminRevokeTransaction(config: ApiConfig, txId: string, reason: string) {
      return requestFlask<PointTransactionItem>(
        config,
        `/recognition/admin/ledger/${txId}/revoke`,
        {
          method: 'PATCH',
          body: JSON.stringify({ reason }),
        }
      );
    },
    adminModerateAppreciation(
      config: ApiConfig,
      appreciationId: string,
      payload: { action: 'hide' | 'restore'; reason?: string }
    ) {
      return requestFlask<VolunteerAppreciationItem>(
        config,
        `/recognition/admin/appreciations/${appreciationId}/moderate`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
    },
    adminModerateBadge(
      config: ApiConfig,
      badgeId: string,
      payload: { action: 'revoke' | 'restore'; reason?: string }
    ) {
      return requestFlask<UserBadgeItem>(config, `/recognition/admin/badges/${badgeId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
  },
};
