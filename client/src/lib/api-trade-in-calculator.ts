import { jsonBody, request } from './api-client';
import type {
  TradeInCalculatorApplication, TradeInCalculatorData, TradeInCartSelection, TradeInProductGroup, TradeInQuote
} from '../types/trade-in-calculator';

const adminBase = '/api/trade-in-calculators';
const publicBase = '/api/public/trade-in-calculators';

export interface TradeInCalculatorWidget {
  id: string;
  publicId: string;
  name: string;
  revision: number;
  published: boolean;
  active: boolean;
}
export interface TradeInCalculatorLibrary {
  items: TradeInCalculatorWidget[];
  storeDomain: string | null;
}

export const tradeInCalculatorWidgets = {
  list: (signal?: AbortSignal) => request<TradeInCalculatorLibrary>(adminBase, { signal }),
  create: (name: string) => request<TradeInCalculatorWidget>(adminBase, { method: 'POST', body: jsonBody({ name }) }),
  update: (id: string, input: { revision: number; name?: string; published?: boolean }) =>
    request<TradeInCalculatorWidget>(`${adminBase}/${encodeURIComponent(id)}`, { method: 'PUT', body: jsonBody(input) })
};

export function tradeInCalculatorSnippet(publicId: string, origin: string) {
  const loader = new URL(`${publicBase}/${encodeURIComponent(publicId)}/embed.js`, origin).href;
  return `<div data-mt-trade-in-calculator="${publicId}"></div>\n<script async src="${loader}"></script>`;
}

export function tradeInCalculatorApi(widgetId: string, preview: boolean) {
  const id = encodeURIComponent(widgetId);
  const base = preview ? `${adminBase}/${id}/preview` : `${publicBase}/${id}`;
  return {
    data: (signal?: AbortSignal) => request<TradeInCalculatorData>(base, { signal }),
    accessories: (productId: string, signal?: AbortSignal) =>
      request<TradeInProductGroup[]>(`${base}/accessories/${encodeURIComponent(productId)}`, { signal }),
    quote: (input: TradeInCartSelection) =>
      request<TradeInQuote>(`${base}/quote`, { method: 'POST', body: jsonBody(input) }),
    submit: (input: TradeInCalculatorApplication) =>
      request<{ id: string; number: string; duplicate?: boolean }>(`${base}/applications`, { method: 'POST', body: jsonBody(input) })
  };
}
