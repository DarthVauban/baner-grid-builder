import { jsonBody, request } from './api-client';
import type {
  TradeInCalculatorApplication, TradeInCalculatorData, TradeInIntakePhoto, TradeInIntakePhotoAsset, TradeInIntakeSettings,
  TradeInProductGroup, TradeInQuote, TradeInSelection
} from '../types/trade-in-calculator';

const adminBase = '/api/trade-in-calculators';
const publicBase = '/api/public/trade-in-calculators';

export interface TradeInCalculatorWidget {
  id: string;
  publicId: string;
  name: string;
  revision: number;
  accessoryCategoryIds: string[] | null;
  headerLinkUrl: string | null;
  published: boolean;
  active: boolean;
}
export interface TradeInAccessoryCategory {
  id: string;
  title: string;
  productCount: number;
}
export interface TradeInCalculatorLibrary {
  items: TradeInCalculatorWidget[];
  storeDomain: string | null;
  accessoryCategories: TradeInAccessoryCategory[];
}

export const tradeInCalculatorWidgets = {
  list: (signal?: AbortSignal) => request<TradeInCalculatorLibrary>(adminBase, { signal }),
  create: (name: string) => request<TradeInCalculatorWidget>(adminBase, { method: 'POST', body: jsonBody({ name }) }),
  update: (id: string, input: {
    revision: number; name?: string; published?: boolean; intake?: TradeInIntakeSettings; accessoryCategoryIds?: string[] | null;
    headerLinkUrl?: string | null;
  }) =>
    request<TradeInCalculatorWidget>(`${adminBase}/${encodeURIComponent(id)}`, { method: 'PUT', body: jsonBody(input) }),
  intake: (id: string, signal?: AbortSignal) =>
    request<{ settings: TradeInIntakeSettings; images: Record<string, string> }>(`${adminBase}/${encodeURIComponent(id)}/intake`, { signal }),
  intakePhotos: (id: string, query: string, signal?: AbortSignal) =>
    request<TradeInIntakePhoto[]>(`${adminBase}/${encodeURIComponent(id)}/intake/photos?q=${encodeURIComponent(query)}`, { signal }),
  uploadIntakePhoto: (id: string, file: File) => request<TradeInIntakePhotoAsset>(`${adminBase}/${encodeURIComponent(id)}/intake/photos`, {
    method: 'POST', body: file, timeoutMs: 60_000,
    headers: { 'Content-Type': file.type, 'X-File-Name': encodeURIComponent(file.name) }
  })
};

export function tradeInCalculatorSnippet(publicId: string, origin: string) {
  const loader = new URL(`${publicBase}/${encodeURIComponent(publicId)}/embed.js`, origin).href;
  return `<div data-mt-trade-in-calculator="${publicId}"></div>\n<script async src="${loader}"></script>`;
}

export function tradeInCalculatorHeaderSnippet(publicId: string, origin: string) {
  const loader = new URL(`${publicBase}/${encodeURIComponent(publicId)}/header.js`, origin).href;
  return `<script async src="${loader}"></script>`;
}

export function tradeInCalculatorApi(widgetId: string, preview: boolean) {
  const id = encodeURIComponent(widgetId);
  const base = preview ? `${adminBase}/${id}/preview` : `${publicBase}/${id}`;
  return {
    data: (signal?: AbortSignal) => request<TradeInCalculatorData>(base, { signal }),
    accessories: (productId: string, signal?: AbortSignal) =>
      request<TradeInProductGroup[]>(`${base}/accessories/${encodeURIComponent(productId)}`, { signal }),
    quote: (input: TradeInSelection) =>
      request<TradeInQuote>(`${base}/quote`, { method: 'POST', body: jsonBody(input) }),
    submit: (input: TradeInCalculatorApplication) =>
      request<{ id: string; number: string; duplicate?: boolean }>(`${base}/applications`, { method: 'POST', body: jsonBody(input) })
  };
}
