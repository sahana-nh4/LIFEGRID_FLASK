export type UserRole = 'citizen' | 'volunteer' | 'admin';

export type AppPage =
  | 'landing'
  | 'auth'
  | 'citizen'
  | 'volunteer'
  | 'admin'
  | 'ai-command'
  | 'incidents'
  | 'map'
  | 'ai'
  | 'radar'
  | 'coordination'
  | 'notifications'
  | 'stories'
  | 'recognition'
  | 'profile';

export type DataMode = 'demo' | 'live_flask';

export type ViewStateOverride = 'populated' | 'loading' | 'empty' | 'error';

export type IncidentSeverity = 'critical' | 'high' | 'moderate' | 'low';

export type ResourceCategory =
  | 'food'
  | 'water'
  | 'medicine'
  | 'medical_aid'
  | 'clothing_shelter'
  | 'rescue_transport'
  | 'other';

export type IncidentStatus =
  | 'reported'
  | 'triaged'
  | 'dispatched'
  | 'in_progress'
  | 'resolved';

export type LocationSource = 'gps' | 'map_pin' | 'manual' | 'district_centroid';

export type IncidentCategory =
  | 'flood_waterlogging'
  | 'medical_emergency'
  | 'road_obstruction'
  | 'power_outage'
  | 'structural_damage'
  | 'supply_shortage';

export type MediaCategory =
  | 'profiles'
  | 'incidents'
  | 'volunteers'
  | 'resources'
  | 'admin-uploads'
  | 'other-uploads';

export interface MediaAsset {
  id: string;
  ownerId: string;
  category: MediaCategory;
  folder: string;
  publicId: string;
  secureUrl: string;
  resourceType: string;
  mimeType: string;
  originalFilename: string;
  bytesSize: number;
  width?: number | null;
  height?: number | null;
  entityType?: string | null;
  entityId?: string | null;
  isSensitive: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  district: string;
  state: string;
  preferredLanguage: 'en' | 'kn' | 'bilingual';
  badgeNumber?: string;
  skills?: string[];
  availability?: 'available' | 'on_mission' | 'off_duty';
  avatarUrl?: string;
  avatarAssetId?: string;
  isActive?: boolean;
  isDemoUser?: boolean;
}

export interface IncidentTimelineEntry {
  id: string;
  timestamp: string;
  status: IncidentStatus;
  actor: string;
  note: string;
}

export interface IncidentFormDraft {
  title?: string;
  description?: string;
  category?: IncidentCategory;
  severity?: IncidentSeverity;
  district?: string;
  state?: string;
  cityOrTown?: string;
  ward?: string;
  address?: string;
  affectedPeople?: number;
  imageUrl?: string;
  imageAssetId?: string;
  isSensitiveMedia?: boolean;
}

export interface Incident {
  id: string;
  referenceCode: string;
  title: string;
  description: string;
  kannadaSummary?: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  verificationStatus?: 'pending' | 'verified' | 'rejected';
  verifiedById?: string;
  verifiedAt?: string;
  verificationNote?: string;
  country?: string;
  state?: string;
  district: string;
  cityOrTown?: string | null;
  ward: string;
  address: string;
  postcode?: string | null;
  detectedAddress?: string | null;
  isApproximateLocation?: boolean;
  latitude: number;
  longitude: number;
  gpsLatitude?: number | null;
  gpsLongitude?: number | null;
  locationAccuracyMeters?: number | null;
  locationSource?: LocationSource | null;
  locationCapturedAt?: string | null;
  locationRestricted?: boolean;
  reportedBy: string;
  reporterPhone: string;
  reportedAt: string;
  updatedAt: string;
  affectedPeople: number;
  assignedVolunteerId?: string;
  assignedUnitName?: string;
  imageUrl?: string;
  imageAssetId?: string;
  isSensitiveMedia?: boolean;
  mediaRestricted?: boolean;
  aiConfidence?: number;
  duplicateClusterId?: string;
  timeline: IncidentTimelineEntry[];
  isDemoRecord?: boolean;
}

export interface VolunteerUnit {
  id: string;
  userId?: string;
  fullName: string;
  callSign: string;
  roleTitle: string;
  district: string;
  skills: string[];
  languages: string[];
  availability: 'available' | 'on_mission' | 'off_duty';
  activeIncidentId?: string;
  latitude: number;
  longitude: number;
  phone: string;
  completedMissions: number;
  verifiedCredential: string;
  isSharingLocation?: boolean;
  sharingIncidentId?: string | null;
  liveLatitude?: number | null;
  liveLongitude?: number | null;
  liveAccuracyMeters?: number | null;
  liveLocationUpdatedAt?: string | null;
  isDemoRecord?: boolean;
}

export interface ResourceRequest {
  id: string;
  requesterId: string;
  incidentId?: string | null;
  hubId?: string | null;
  sku: string;
  itemName: string;
  category?: ResourceCategory;
  quantityRequested: number;
  targetDistrict: string;
  deliveryAddress?: string | null;
  urgency: IncidentSeverity;
  status: 'pending' | 'approved' | 'fulfilled' | 'rejected';
  notes?: string | null;
  reviewedById?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface SupplyItem {
  sku: string;
  name: string;
  category?: ResourceCategory;
  unit: string;
  quantityAvailable: number;
  minimumThreshold: number;
  expiryDate?: string | null;
}

export interface ResourceAllocationItem {
  id: string;
  hubId: string;
  hubName?: string;
  sku: string;
  quantity: number;
  targetDistrict: string;
  deliveryLocation?: string | null;
  incidentId?: string | null;
  allocatedById?: string | null;
  assignedVolunteerId?: string | null;
  assignedVolunteerName?: string | null;
  status: 'allocated' | 'in_transit' | 'delivered';
  distributedQuantity?: number | null;
  completionAssetId?: string | null;
  notes?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  deliveredAt?: string | null;
}

export interface SupplyStockTransactionItem {
  id: string;
  hubId: string;
  hubName?: string;
  sku: string;
  transactionType: string;
  quantityDelta: number;
  balanceAfter: number;
  notes?: string | null;
  actorId?: string | null;
  createdAt?: string | null;
}

export interface SupplyHub {
  id: string;
  name: string;
  district: string;
  address: string;
  latitude: number;
  longitude: number;
  coordinatorName: string;
  contactPhone: string;
  readinessStatus: 'nominal' | 'low_stock' | 'critical_deficit';
  items: SupplyItem[];
  isDemoRecord?: boolean;
}

export interface ReliefGapZone {
  id: string;
  district: string;
  talukOrWard: string;
  populationAtRisk: number;
  activeIncidents: number;
  nearestHubDistanceKm: number;
  responseLatencyMinutes: number;
  supplyCoveragePercent: number;
  gapSeverity: 'severe' | 'elevated' | 'monitored';
  primaryShortage: string;
  recommendedAction: string;
  latitude: number;
  longitude: number;
  isDemoRecord?: boolean;
}

export interface PlatformNotification {
  id: string;
  title: string;
  message: string;
  category: 'critical_alert' | 'dispatch' | 'resource' | 'system';
  createdAt: string;
  read: boolean;
  linkedIncidentId?: string;
  targetPage?: AppPage;
  isDemoRecord?: boolean;
}

export interface ApiConfig {
  baseUrl: string;
  mode: DataMode;
  timeoutMs: number;
}

export interface ApiHealthStatus {
  reachable: boolean;
  statusCode?: number;
  latencyMs?: number;
  databaseEngine?: string;
  flaskVersion?: string;
  checkedAt: string;
  errorMessage?: string;
}

// AI Intelligence Contract Payloads (expected from Python Flask AI endpoints)
export interface AiClassificationResult {
  predictedCategory: IncidentCategory;
  predictedSeverity: IncidentSeverity;
  confidence: number;
  recommendedAgency: string;
  extractedEntities: string[];
  suggestedTitle: string;
  advisoryOnly?: boolean;
  provider?: string;
  isDemoOutput?: boolean;
}

export interface AiDuplicateCandidate {
  incidentId: string;
  referenceCode: string;
  title: string;
  district: string;
  distanceKm: number;
  similarityScore: number;
  reason: string;
}

export interface AiSituationSummary {
  district: string;
  timeWindowHours: number;
  generatedAt: string;
  headline: string;
  operationalBrief: string;
  keyBottlenecks: string[];
  recommendedDirectives: string[];
  isDemoOutput?: boolean;
}

export interface AiDemandPredictionRow {
  district: string;
  horizonHours: 24 | 72;
  drinkingWaterLitres: number;
  medicalKits: number;
  dryRationPacks: number;
  tarpaulins: number;
  rescueBoats: number;
  confidencePercent: number;
}

export interface AiSmartMatchSuggestion {
  id: string;
  incidentId: string;
  incidentTitle: string;
  district: string;
  suggestedVolunteerId: string;
  suggestedVolunteerName: string;
  suggestedHubId: string;
  suggestedHubName: string;
  estimatedEtaMinutes: number;
  matchScorePercent: number;
  rationale: string;
  status: 'pending' | 'approved' | 'dismissed';
}

export interface AiBilingualTranslation {
  sourceLanguage: 'en' | 'kn';
  targetLanguage: 'en' | 'kn';
  sourceText: string;
  translatedText: string;
  transliteration?: string;
  urgencyDetected: IncidentSeverity;
  isDemoOutput?: boolean;
}

export interface AiImageAnalysisResult {
  detectedHazards: string[];
  suggestedCategory: IncidentCategory;
  suggestedSeverity: IncidentSeverity;
  accessibilityImpact: string;
  draftDescription: string;
  confidence: number;
  isDemoOutput?: boolean;
}

export interface AiChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  referencedIncidentIds?: string[];
  isDemoOutput?: boolean;
}

export interface ReverseGeocodeResult {
  latitude: number;
  longitude: number;
  country: string | null;
  state: string | null;
  district: string | null;
  city: string | null;
  town: string | null;
  village: string | null;
  cityOrTown: string | null;
  ward: string | null;
  locality: string | null;
  street: string | null;
  landmark: string | null;
  postcode: string | null;
  formattedAddress: string | null;
  source: 'nominatim' | 'unavailable';
  warning?: string;
}

export interface StoryComment {
  id: string;
  storyId: string;
  userId: string;
  parentCommentId?: string | null;
  authorName: string;
  authorRole: UserRole;
  content: string;
  isHidden?: boolean;
  moderationReason?: string | null;
  createdAt?: string | null;
}

export interface StoryReportItem {
  id: string;
  storyId: string;
  reporterId: string;
  reason: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt?: string | null;
}

export interface CommunityStory {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  incidentId?: string | null;
  incidentReference?: string | null;
  district: string;
  caption: string;
  description: string;
  photoUrl: string;
  photoAssetId?: string | null;
  consentConfirmed: boolean;
  moderationStatus: 'pending' | 'approved' | 'rejected';
  moderationNote?: string | null;
  moderatedAt?: string | null;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comments: StoryComment[];
  reportedByMe: boolean;
  openReportsCount?: number;
  reports?: StoryReportItem[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface PaginatedStories {
  items: CommunityStory[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export interface EmailDeliveryLogItem {
  id: string;
  dedupKey: string;
  eventType: string;
  recipientEmail: string;
  subject: string;
  referenceCode?: string | null;
  provider: string;
  providerMessageId?: string | null;
  status: 'pending' | 'accepted' | 'failed' | 'skipped';
  attempts: number;
  errorSummary?: string | null;
  createdAt?: string | null;
}

export type AppreciationCategory =
  | 'helpfulness'
  | 'teamwork'
  | 'dedication'
  | 'calm_response';

export interface BadgeCatalogItem {
  code: string;
  name: string;
  description: string;
}

export interface UserBadgeItem {
  id: string;
  userId: string;
  badgeCode: string;
  badgeName: string;
  description: string;
  status: 'earned' | 'revoked';
  awardedReason: string;
  revocationReason?: string | null;
  awardedAt?: string | null;
}

export interface PointTransactionItem {
  id: string;
  userId: string;
  volunteerId?: string | null;
  sourceType: string;
  sourceId?: string | null;
  pointsDelta: number;
  reason: string;
  status: 'active' | 'revoked';
  revocationReason?: string | null;
  createdAt?: string | null;
  userName?: string;
}

export interface VolunteerAppreciationItem {
  id: string;
  volunteerId: string;
  recipientUserId: string;
  giverUserId: string;
  giverName: string;
  incidentId?: string | null;
  storyId?: string | null;
  contributionKey: string;
  contributionLabel: string;
  stars: number;
  category: AppreciationCategory;
  message: string;
  moderationStatus: 'approved' | 'hidden';
  moderationReason?: string | null;
  createdAt?: string | null;
  recipientName?: string;
}

export interface RecognitionSummary {
  userId: string;
  fullName: string;
  role: UserRole;
  totalPoints: number;
  monthlyPoints: number;
  completedMissions: number;
  appreciationCount: number;
  averageStars: number;
  badges: UserBadgeItem[];
  badgeCatalog: BadgeCatalogItem[];
  ledger: PointTransactionItem[];
  appreciationsReceived: VolunteerAppreciationItem[];
}

export interface LeaderboardEntry {
  userId: string;
  fullName: string;
  role: UserRole;
  district: string;
  callSign?: string | null;
  totalPoints: number;
  monthlyPoints: number;
  completedMissions: number;
  appreciationCount: number;
  averageStars: number;
  badges: string[];
}

export interface RecognitionLeaderboardResponse {
  overallBoard: LeaderboardEntry[];
  monthlyBoard: LeaderboardEntry[];
  advisoryNotice: string;
}

export interface EligibleAppreciationTarget {
  contributionKey: string;
  type: 'incident' | 'story';
  incidentId?: string;
  storyId?: string;
  label: string;
  volunteerName: string;
  district: string;
  alreadyAppreciated: boolean;
}

export interface AdminRecognitionAudit {
  transactions: PointTransactionItem[];
  appreciations: VolunteerAppreciationItem[];
  badges: UserBadgeItem[];
}

export interface AiCommandIncidentRank {
  incidentId: string;
  referenceCode: string;
  title: string;
  district: string;
  ward: string;
  address: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  affectedPeople: number;
  assignedVolunteerId?: string | null;
  assignedUnitName?: string | null;
  priorityScore: number;
  locationPrecision: string;
  reasons: string[];
  dataUsed: {
    latitude: number;
    longitude: number;
    locationSource: string;
    reportedAt?: string | null;
  };
}

export interface AiCommandStockRecommendation {
  id: string;
  sourceType: 'resource_request' | 'incident';
  requestId?: string | null;
  hubId: string;
  hubName: string;
  hubDistrict: string;
  sku: string;
  itemName: string;
  category: ResourceCategory;
  unit: string;
  availableQuantity: number;
  minimumThreshold: number;
  recommendedQuantity: number;
  projectedRemaining: number;
  targetDistrict: string;
  targetIncidentId?: string | null;
  targetIncidentRef?: string | null;
  targetAddress: string;
  urgency: IncidentSeverity;
  confidencePercent: number;
  distanceKm?: number | null;
  requiresHumanApproval: boolean;
  reasons: string[];
  dataUsed: Record<string, unknown>;
}

export interface AiCommandVolunteerMatch {
  id: string;
  incidentId: string;
  referenceCode: string;
  incidentTitle: string;
  incidentDistrict: string;
  incidentSeverity: IncidentSeverity;
  volunteerId: string;
  volunteerName: string;
  callSign: string;
  volunteerDistrict: string;
  skills: string[];
  completedMissions: number;
  distanceKm: number;
  estimatedEtaMinutes: number;
  matchScorePercent: number;
  requiresHumanApproval: boolean;
  reasons: string[];
  dataUsed: Record<string, unknown>;
}

export interface AiCommandPlanStep {
  priority: number;
  phase: 'immediate' | 'dispatch' | 'logistics' | 'monitoring';
  title: string;
  action: string;
  targetRef: string;
  reasons: string[];
  requiresHumanApproval: boolean;
}

export interface AiCommandAnalysisResponse {
  generatedAt: string;
  scope: {
    district: string;
    incidentId?: string | null;
  };
  provider: 'gemini' | 'deterministic_engine';
  advisoryOnly: boolean;
  requiresHumanApproval: boolean;
  emergencyAnalysis: {
    summary: string;
    totals: {
      openIncidents: number;
      criticalIncidents: number;
      highIncidents: number;
      pendingVerification: number;
      unassignedIncidents: number;
      totalAffectedPeople: number;
      availableVolunteers: number;
      totalVolunteers: number;
      openResourceRequests: number;
      supplyHubsCount: number;
      deficitHubsCount: number;
    };
    rankedIncidents: AiCommandIncidentRank[];
    unavailableData: string[];
  };
  stockRecommendations: AiCommandStockRecommendation[];
  volunteerMatches: AiCommandVolunteerMatch[];
  responsePlan: {
    headline: string;
    rationale: string;
    steps: AiCommandPlanStep[];
    unavailableData: string[];
  };
}

export interface AiSimulationAllocationLine {
  hubId: string;
  sku: string;
  quantity: number;
  targetDistrict: string;
  incidentId?: string;
}

export interface AiSimulationScenarioInput {
  id?: string;
  name: string;
  allocations: AiSimulationAllocationLine[];
}

export interface AiSimulationScenarioResult {
  id: string;
  name: string;
  feasible: boolean;
  totalUnitsAllocated: number;
  estimatedPeopleServed: number;
  affectedPopulationInScope: number;
  estimatedCoveragePercent: number | null;
  hubsImpacted: {
    hubId: string;
    hubName: string;
    hubDistrict: string;
    beforeStatus: 'nominal' | 'low_stock' | 'critical_deficit';
    projectedStatus: 'nominal' | 'low_stock' | 'critical_deficit';
    items: {
      sku: string;
      itemName: string;
      unit: string;
      currentQty: number;
      allocatedQty: number;
      projectedQty: number;
      minimumThreshold: number;
      shortfallQty: number;
    }[];
  }[];
  shortfalls: string[];
  warnings: string[];
  reasons: string[];
}

export interface AiSimulationResponse {
  simulatedAt: string;
  mutatedDatabase: boolean;
  scopeDistrict: string;
  affectedPopulationInScope: number;
  scenarios: AiSimulationScenarioResult[];
  comparisonSummary: {
    recommendedScenarioId: string | null;
    recommendedScenarioName: string | null;
    reasons: string[];
  };
}
