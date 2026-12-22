import type { HoroshopCatalogSyncStatus, HoroshopIntegration } from '../types/integration';
import { horoshopStickers } from './api-horoshop-stickers';
import { horoshopPopularity } from './api-horoshop-popularity';
import { horoshopSelections } from './api-horoshop-selections';
import { horoshopParameters } from './api-horoshop-parameters';
import { horoshopFeeds } from './api-horoshop-feeds';
import { horoshopProductFields } from './api-horoshop-product-fields';
import type { HoroshopCatalogFeed, HoroshopCatalogParams } from '../types/horoshop-catalog';
import type {
  HoroshopAccessoryCandidates,
  HoroshopAccessoryBulkPublishProgress,
  HoroshopAccessoryBulkPublishResult,
  HoroshopAccessoryBulkPublishSummary,
  HoroshopAccessoryDetail,
  HoroshopAccessoryDraftItem,
  HoroshopCodexAcceptResult,
  HoroshopCodexReviewCatalog,
  HoroshopCodexReviewProposal,
  HoroshopCodexReviewResult
} from '../types/horoshop-accessory';
import type {
  HoroshopPhotoBatch,
  HoroshopPhotoCodexSelection,
  HoroshopPhotoDesktopDevice,
  HoroshopPhotoDesktopPairing,
  HoroshopPhotoMcpOAuthConnection,
  HoroshopPhotoMcpOAuthRequest,
  HoroshopPhotoPublicationMode,
  HoroshopPhotoPublication,
  HoroshopPhotoPublishProgress,
  HoroshopPhotoPublishResult,
  HoroshopPhotoSelection,
  HoroshopPhotoFeedInput,
  HoroshopPhotoFeedPublication,
  HoroshopPhotoSelectionSummary
} from '../types/horoshop-photo';
import { jsonBody, queryString, request, requestNdjson } from './api-client';

const HOROSHOP_PUBLICATION_IDLE_TIMEOUT_MS = 30_000;

export const horoshopApi = {
  horoshopCatalogSyncStatus: (signal?: AbortSignal) => request<HoroshopCatalogSyncStatus>(
    '/api/search/horoshop/sync-status', { signal }
  ),
  horoshopStickers,
  horoshopPopularity,
  horoshopFeeds,
  horoshopSelections,
  horoshopParameters,
  horoshopProductFields,
  horoshopCatalog: {
    selection: (productIds: string[], filters: HoroshopCatalogParams, signal?: AbortSignal) => request<HoroshopCatalogFeed>(
      '/api/search/horoshop/catalog/selection', { method: 'POST', body: jsonBody({ productIds, filters }), signal }
    ),
    list: (params: HoroshopCatalogParams = {}, signal?: AbortSignal) => request<HoroshopCatalogFeed>(
      `/api/search/horoshop/catalog${queryString({
        search: params.search,
        category: params.category,
        availability: params.availability,
        visibility: params.visibility,
        state: params.state,
        createdFrom: params.createdFrom,
        createdTo: params.createdTo,
        photoStatus: params.photoStatus,
        page: params.page,
        pageSize: params.pageSize
      })}`,
      { signal }
    ),
    sync: () => request<{ started: boolean; integration: HoroshopIntegration }>(
      '/api/search/horoshop/sync',
      { method: 'POST' }
    )
  },
  horoshopAccessories: {
    reviewCatalog: (signal?: AbortSignal) => request<HoroshopCodexReviewCatalog>(
      '/api/search/horoshop/accessories/review/catalog',
      { signal, timeoutMs: 45_000 }
    ),
    importReview: (document: HoroshopCodexReviewProposal) => request<HoroshopCodexReviewResult>(
      '/api/search/horoshop/accessories/review/proposals',
      { method: 'POST', body: jsonBody(document), timeoutMs: 300_000 }
    ),
    acceptAllReviewProposals: () => request<HoroshopCodexAcceptResult>(
      '/api/search/horoshop/accessories/review/proposals/accept-all',
      { method: 'POST', timeoutMs: 300_000 }
    ),
    publicationSummary: (signal?: AbortSignal) => request<HoroshopAccessoryBulkPublishSummary>(
      '/api/search/horoshop/accessories/publications/pending',
      { signal }
    ),
    publishAll: (onProgress: (progress: HoroshopAccessoryBulkPublishProgress) => void) => requestNdjson<HoroshopAccessoryBulkPublishProgress, HoroshopAccessoryBulkPublishResult>(
      '/api/search/horoshop/accessories/publications/publish-all/stream',
      { method: 'POST', body: jsonBody({ confirmOverwrite: true }), timeoutMs: 900_000, idleTimeoutMs: 0 },
      onProgress
    ),
    detail: (productId: string, signal?: AbortSignal) => request<HoroshopAccessoryDetail>(
      `/api/search/horoshop/accessories/products/${encodeURIComponent(productId)}`,
      { signal }
    ),
    candidates: (productId: string, search: string, signal?: AbortSignal) => request<HoroshopAccessoryCandidates>(
      `/api/search/horoshop/accessories/products/${encodeURIComponent(productId)}/candidates${queryString({ search })}`,
      { signal }
    ),
    saveDraft: (productId: string, items: HoroshopAccessoryDraftItem[]) => request<HoroshopAccessoryDetail>(
      `/api/search/horoshop/accessories/products/${encodeURIComponent(productId)}/draft`,
      { method: 'PUT', body: jsonBody({ items }) }
    ),
    acceptReviewProposals: (productId: string) => request<HoroshopCodexAcceptResult>(
      `/api/search/horoshop/accessories/products/${encodeURIComponent(productId)}/review/proposals/accept`,
      { method: 'POST' }
    ),
    publish: (productId: string) => request<HoroshopAccessoryDetail>(
      `/api/search/horoshop/accessories/products/${encodeURIComponent(productId)}/publish`,
      { method: 'POST', body: jsonBody({ confirmOverwrite: true }), timeoutMs: 45_000 }
    )
  },
  horoshopPhotos: {
    codexSelection: async (id: string) => {
      const selection = await request<HoroshopPhotoCodexSelection>(
        `/api/search/horoshop/photos/selections/${encodeURIComponent(id)}/mcp`
      );
      // Completed sessions saved before independent reviews have no recheck counter.
      if (selection.search) selection.search.recheckCount ??= 0;
      return selection;
    },
    codexToken: () => request<{ expiresAt: string | null }>('/api/search/horoshop/photos/mcp/token'),
    issueCodexToken: () => request<{ token: string; expiresAt: string }>('/api/search/horoshop/photos/mcp/token',
      { method: 'POST', body: jsonBody({}) }),
    revokeCodexToken: () => request<void>('/api/search/horoshop/photos/mcp/token', { method: 'DELETE' }),
    mcpOAuthRequest: (id: string) => request<HoroshopPhotoMcpOAuthRequest>(`/api/mcp/authorization/${encodeURIComponent(id)}`),
    decideMcpOAuthRequest: (id: string, approved: boolean) => request<{ redirectUrl: string }>(
      `/api/mcp/authorization/${encodeURIComponent(id)}`, { method: 'POST', body: jsonBody({ approved }) }
    ),
    mcpOAuthConnections: () => request<HoroshopPhotoMcpOAuthConnection[]>('/api/search/horoshop/photos/mcp/oauth/connections'),
    revokeMcpOAuthConnection: (id: string) => request<void>(
      `/api/search/horoshop/photos/mcp/oauth/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }
    ),
    history: () => request<HoroshopPhotoPublication[]>('/api/search/horoshop/photos/publications'),
    catalogSyncStatus: () => request<{ integration: HoroshopIntegration }>(
      '/api/search/horoshop/photos/catalog/sync'
    ),
    syncCatalog: () => request<{ started: boolean; integration: HoroshopIntegration }>(
      '/api/search/horoshop/photos/catalog/sync',
      { method: 'POST' }
    ),
    desktopDevices: () => request<HoroshopPhotoDesktopDevice[]>('/api/search/horoshop/photos/desktop/devices'),
    createDesktopPairing: () => request<HoroshopPhotoDesktopPairing>(
      '/api/search/horoshop/photos/desktop/pairings',
      { method: 'POST' }
    ),
    desktopPairing: (pairingId: string) => request<HoroshopPhotoDesktopPairing>(
      `/api/search/horoshop/photos/desktop/pairings/${encodeURIComponent(pairingId)}`
    ),
    revokeDesktopDevice: (deviceId: string) => request<void>(
      `/api/search/horoshop/photos/desktop/devices/${encodeURIComponent(deviceId)}`,
      { method: 'DELETE' }
    ),
    selections: () => request<HoroshopPhotoSelectionSummary[]>('/api/search/horoshop/photos/selections'),
    selection: (selectionId: string, signal?: AbortSignal) => request<HoroshopPhotoSelection>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}`,
      { signal }
    ),
    setSelectionFeeds: (selectionId: string, input: HoroshopPhotoFeedInput) => request<HoroshopPhotoSelection>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/feeds`,
      { method: 'PUT', body: jsonBody(input) }
    ),
    publishSelectionFeeds: (selectionId: string) => request<HoroshopPhotoFeedPublication>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/feeds/publish`,
      { method: 'POST' }
    ),
    createSelection: (input: { name?: string; entries: string[] }) => request<HoroshopPhotoSelection>(
      '/api/search/horoshop/photos/selections',
      { method: 'POST', body: jsonBody(input), timeoutMs: 60_000 }
    ),
    createFilteredSelection: (input: {
      name?: string;
      filters: Pick<HoroshopCatalogParams,
        'search' | 'category' | 'availability' | 'visibility' | 'createdFrom' | 'createdTo' | 'photoStatus'>;
    }) => request<HoroshopPhotoSelection>(
      '/api/search/horoshop/photos/selections/from-filter',
      { method: 'POST', body: jsonBody(input), timeoutMs: 120_000 }
    ),
    removeSelection: (selectionId: string) => request<void>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}`,
      { method: 'DELETE' }
    ),
    addSelectionItem: (selectionId: string, input: {
      productId: string;
      modificationId?: string | null;
      inputValue?: string;
    }) => request<HoroshopPhotoSelection>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/items`,
      { method: 'POST', body: jsonBody(input) }
    ),
    removeSelectionItem: (selectionId: string, itemId: string) => request<HoroshopPhotoSelection>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/items/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    ),
    removeSelectionTarget: (selectionId: string, input: { productId: string; modificationId: string | null }) =>
      request<HoroshopPhotoSelection>(
        `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/targets`,
        { method: 'DELETE', body: jsonBody(input) }
      ),
    saveDraft: (input: { productId: string; modificationId?: string | null; sourceUrl: string }) => request<{
      id: string;
      sourceUrl: string;
    }>('/api/search/horoshop/photos/drafts', { method: 'PUT', body: jsonBody(input) }),
    selectAssets: (draftId: string, assetIds: string[]) => request<{ updated: boolean }>(
      `/api/search/horoshop/photos/drafts/${encodeURIComponent(draftId)}/assets`,
      { method: 'PUT', body: jsonBody({ assetIds }) }
    ),
    parseSelection: (selectionId: string) => request<HoroshopPhotoBatch>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/parse`,
      { method: 'POST' }
    ),
    parseDraft: (draftId: string) => request<HoroshopPhotoBatch>(
      `/api/search/horoshop/photos/drafts/${encodeURIComponent(draftId)}/parse`,
      { method: 'POST' }
    ),
    activeBatch: (selectionId?: string) => request<HoroshopPhotoBatch | null>(
      `/api/search/horoshop/photos/batches/active${queryString({ selectionId })}`
    ),
    batch: (batchId: string) => request<HoroshopPhotoBatch>(
      `/api/search/horoshop/photos/batches/${encodeURIComponent(batchId)}`
    ),
    publishDraft: (draftId: string, mode: HoroshopPhotoPublicationMode, selectionId?: string) => request<HoroshopPhotoPublishResult>(
      `/api/search/horoshop/photos/drafts/${encodeURIComponent(draftId)}/publish`,
      { method: 'POST', body: jsonBody({ mode, selectionId }), timeoutMs: 420_000 }
    ),
    publishSelection: (
      selectionId: string,
      mode: HoroshopPhotoPublicationMode,
      onProgress: (progress: HoroshopPhotoPublishProgress) => void
    ) => requestNdjson<HoroshopPhotoPublishProgress, HoroshopPhotoPublishResult>(
      `/api/search/horoshop/photos/selections/${encodeURIComponent(selectionId)}/publish/stream`,
      { method: 'POST', body: jsonBody({ mode }), idleTimeoutMs: HOROSHOP_PUBLICATION_IDLE_TIMEOUT_MS },
      onProgress
    )
  }
};
