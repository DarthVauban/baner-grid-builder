import { jsonBody, request } from './api-client';
import type {
  TradeInCalculatorApplication, TradeInCalculatorData, TradeInCartSelection, TradeInProductGroup, TradeInQuote
} from '../types/trade-in-calculator';

export function tradeInCalculatorApi(preview: boolean) {
  const base = preview ? '/api/trade-in/calculator' : '/api/public/trade-in/calculator';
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
