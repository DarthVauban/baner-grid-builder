export type HoroshopPhotoParseStatus = 'idle' | 'queued' | 'running' | 'ready' | 'partial' | 'failed';
export type HoroshopPhotoPublishStatus = 'draft' | 'publishing' | 'published' | 'failed';
export type HoroshopPhotoPublicationMode = 'append' | 'replace';

export interface HoroshopPhotoSelectionSummary {
  personal?: boolean;
  id: string;
  name: string;
  matchedCount: number;
  ambiguousCount: number;
  unmatchedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface HoroshopPhotoCandidate {
  targetType: 'product' | 'modification';
  productId: string;
  modificationId: string | null;
  sku: string;
  title: string;
  productTitle: string;
  imageUrl: string;
}

export interface HoroshopPhotoAsset {
  id: string;
  mediaAssetId: string;
  sourceUrl: string;
  url: string;
  width: number;
  height: number;
  size: number;
  selected: boolean;
  sortOrder: number;
}

export interface HoroshopPhotoDraft {
  id: string | null;
  productId: string;
  modificationId: string | null;
  targetType: 'gallery_common' | 'images';
  sourceUrl: string;
  sourceKind?: 'local-files';
  parseStatus: HoroshopPhotoParseStatus;
  publishStatus: HoroshopPhotoPublishStatus;
  foundCount: number;
  errorMessage: string;
  errors: Array<{ stage?: string; sourceUrl?: string; message?: string }>;
  publishedAt: string | null;
  currentImages: string[];
  assets: HoroshopPhotoAsset[];
}

export interface HoroshopPhotoModification {
  id: string;
  sku: string;
  title: string;
  imageUrl: string;
  draft: HoroshopPhotoDraft;
}

export interface HoroshopPhotoSelectionProduct {
  itemIds: string[];
  inputs: string[];
  includeAllModifications: boolean;
  id: string;
  sku: string;
  title: string;
  imageUrl: string;
  canonicalUrl: string;
  commonDraft: HoroshopPhotoDraft | null;
  modifications: HoroshopPhotoModification[];
  feeds?: HoroshopPhotoFeedSelection;
}

export interface HoroshopPhotoFeedSelection {
  google: boolean;
  facebook: boolean;
  eligible: boolean;
}

export type HoroshopPhotoFeedInput = { allWithPhotos: true }
  | { productId: string; google?: boolean; facebook?: boolean };

export interface HoroshopPhotoFeedPublication {
  feedOperationIds: string[];
}

export interface HoroshopPhotoSelection {
  id: string;
  name: string;
  inputLines: string[];
  resolution: {
    ambiguous: Array<{ input: string; candidates: HoroshopPhotoCandidate[] }>;
    unmatched: string[];
  };
  products: HoroshopPhotoSelectionProduct[];
  canManageFeeds?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HoroshopPhotoRun {
  id: string;
  draftId: string;
  status: 'queued' | 'running' | 'success' | 'partial' | 'failed';
  sku: string;
  title: string;
  sourceUrl: string;
  adapterId: string;
  foundCount: number;
  savedCount: number;
  skippedCount: number;
  errorMessage: string;
  errors: Array<{ stage?: string; sourceUrl?: string; message?: string }>;
  startedAt: string | null;
  completedAt: string | null;
}

export interface HoroshopPhotoBatch {
  id: string;
  selectionId: string | null;
  status: 'queued' | 'running' | 'completed';
  requestedCount: number;
  counts: { queued: number; running: number; success: number; partial: number; failed: number };
  items: HoroshopPhotoRun[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface HoroshopPhotoPublishProgress {
  stage: 'authenticating' | 'publishing' | 'completed';
  totalDrafts: number;
  processedDrafts: number;
  currentArticle: string;
  percentage: number;
}

export interface HoroshopPhotoPublishResult {
  publishedDrafts: number;
  publishedArticles: number;
  failedDrafts: number;
  failedArticles: number;
  failures: Array<{
    article: string;
    message: string;
    code?: string;
  }>;
  selectionCleared?: boolean;
  remainingTargets?: number;
  feedOperationIds?: string[];
}

export interface HoroshopPhotoPublication {
  id: string;
  article: string;
  targetType: 'images' | 'gallery_common';
  mode: HoroshopPhotoPublicationMode;
  outcome: 'publishing' | 'published' | 'failed';
  photoCount: number;
  verificationStatus: 'pending' | 'verified' | 'unconfirmed';
  cleanupStatus: 'pending' | 'completed' | 'retained';
  retainedCount: number;
  errorMessage: string;
  createdAt: string;
  publishedAt: string | null;
  verifiedAt: string | null;
  cleanedAt: string | null;
}

export interface HoroshopPhotoDesktopDevice {
  id: string;
  name: string;
  appVersion: string;
  capabilities: Record<string, string | number | boolean>;
  pairedAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface HoroshopPhotoDesktopPairing {
  id: string;
  status: 'pending' | 'claimed' | 'expired' | 'cancelled';
  manualCode?: string;
  expiresAt: string;
  createdAt?: string;
  device?: HoroshopPhotoDesktopDevice | null;
}
export type HoroshopPhotoSearchTargetStatus = 'pending' | 'searching' | 'submitting' | 'found' | 'not_found';
export type HoroshopPhotoSearchRole = 'marketplace' | 'recheck' | 'manufacturer' | 'illustrator';

export interface HoroshopPhotoMcpOAuthRequest {
  id: string;
  clientName: string;
  redirectUri: string;
  expiresAt: string;
  scope: string;
}

export interface HoroshopPhotoMcpOAuthConnection {
  id: string;
  clientName: string;
  redirectUri: string;
  createdAt: string;
  expiresAt: string;
}

export interface HoroshopPhotoCodexSearch {
  id: string;
  status: 'searching' | 'waiting_for_parser' | 'ready_to_finish' | 'paused' | 'completed';
  startedAt: string;
  finishedAt: string | null;
  pausedAt?: string | null;
  workerLimit: number;
  activeWorkers: number;
  total: number;
  pendingCount: number;
  searchingCount: number;
  recheckCount: number;
  manufacturerCount?: number;
  illustratorCount?: number;
  foundCount: number;
  notFoundCount: number;
  waitingParserCount: number;
  readyCount: number;
  receivedCount: number;
  preparedCount: number;
  attentionCount: number;
  workers: {
    id: number;
    role?: HoroshopPhotoSearchRole;
    status: 'searching' | 'idle' | 'waiting';
    currentTarget: { title: string; sku: string } | null;
    checked: number;
    found: number;
    activity?: { phase: string; domain?: string; message?: string; updatedAt: string } | null;
  }[];
}

export interface HoroshopPhotoCodexSelection {
  id: string;
  name: string;
  search?: HoroshopPhotoCodexSearch | null;
  targets: {
    productId: string;
    modificationId: string | null;
    title: string;
    sku: string;
    status: 'needs_source' | 'needs_attention' | 'queued' | 'parsing' | 'ready_for_review' | 'transferred' | 'partially_transferred';
    sourceUrl: string;
    reason: string;
    previewCount: number;
    reviewPreviewUpdatedAt?: string | null;
    previewErrorCount: number;
    transferredCount: number;
    searchStatus?: HoroshopPhotoSearchTargetStatus | null;
    sourceKind?: 'generated';
    illustrationId?: string;
    referenceUrl?: string;
    manufacturerRequested?: boolean;
    searchStage?: HoroshopPhotoSearchRole | null;
    searchQuery?: string;
    recheckExcludedWorker?: number | null;
    searchWorker?: number | null;
    searchReason?: string;
    searchAttempts?: number;
  }[];
}
