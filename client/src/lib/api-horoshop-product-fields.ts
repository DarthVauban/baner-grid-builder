import type { FeedResolution } from '../types/horoshop-feeds';
import type { DescriptionBlockSettings, ProductFieldCatalog, ProductFieldFilters, ProductFieldHistoryItem, ProductFieldOperation } from '../types/horoshop-product-fields';
import type { HoroshopIntegration } from '../types/integration';
import { jsonBody, request } from './api-client';

const base = '/api/search/horoshop/product-fields';

export const horoshopProductFields = {
  catalog: (filters: ProductFieldFilters, page = 1, pageSize = 25, signal?: AbortSignal) => {
    const params = new URLSearchParams({ search: filters.search, page: String(page), pageSize: String(pageSize) });
    if (filters.condition !== null) params.set('condition', filters.condition);
    filters.stickerIds.forEach((id) => params.append('stickerId', id));
    return request<ProductFieldCatalog>(`${base}/catalog?${params}`, { signal, timeoutMs: 60_000 });
  },
  catalogSelection: (productIds: string[], filters: ProductFieldFilters, page = 1, pageSize = 25, signal?: AbortSignal) =>
    request<ProductFieldCatalog>(`${base}/catalog/selection`, {
      method: 'POST', body: jsonBody({ productIds, filters, page, pageSize }), signal, timeoutMs: 60_000
    }),
  resolve: (entries: string[]) => request<FeedResolution>(`${base}/resolve`, {
    method: 'POST', body: jsonBody({ entries }), timeoutMs: 60_000
  }),
  select: (filters: ProductFieldFilters, productIds?: string[]) => request<{ productIds: string[] }>(`${base}/select`, {
    method: 'POST', body: jsonBody({ filters, ...(productIds ? { productIds } : {}) })
  }),
  sync: () => request<{ started: boolean; integration: HoroshopIntegration }>(`${base}/sync`, { method: 'POST' }),
  descriptionBlockSettings: (signal?: AbortSignal) => request<DescriptionBlockSettings>(`${base}/description-block`, { signal }),
  saveDescriptionBlockSettings: (settings: DescriptionBlockSettings) =>
    request<DescriptionBlockSettings>(`${base}/description-block`, { method: 'PUT', body: jsonBody(settings) }),
  previewDescriptionBlock: (productIds: string[]) => request<ProductFieldOperation>(`${base}/description-block/preview`, {
    method: 'POST', body: jsonBody({ productIds })
  }),
  preview: (productIds: string[], condition: string) => request<ProductFieldOperation>(`${base}/operations/preview`, {
    method: 'POST', body: jsonBody({ productIds, condition })
  }),
  apply: (id: string) => request<ProductFieldOperation>(`${base}/operations/${encodeURIComponent(id)}/apply`, { method: 'POST' }),
  operation: (id: string, signal?: AbortSignal) =>
    request<ProductFieldOperation>(`${base}/operations/${encodeURIComponent(id)}`, { signal }),
  history: (signal?: AbortSignal) => request<ProductFieldHistoryItem[]>(`${base}/operations`, { signal })
};
