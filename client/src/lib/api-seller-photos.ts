import { jsonBody, request } from './api-client';
import type { OwnedSellerSelection, SellerPhoto, SellerSelection, SellerSelectionInput, SellerSelectionSummary } from '../types/seller-photos';

const owner = '/api/seller-photos';
const shared = '/api/public/seller-photos';
const headers = (token: string) => ({ 'X-Selection-Token': token });

export const sellerPhotosApi = {
  list: (signal?: AbortSignal) => request<SellerSelectionSummary[]>(owner, { signal }),
  detail: (id: string, signal?: AbortSignal) => request<OwnedSellerSelection>(owner + '/' + id, { signal }),
  create: (input: SellerSelectionInput) => request<OwnedSellerSelection>(owner, { method: 'POST', body: jsonBody(input) }),
  sharing: (id: string, active: boolean) => request<OwnedSellerSelection>(owner + '/' + id + '/sharing', {
    method: 'PUT', body: jsonBody({ active })
  }),
  file: (id: string) => owner + '/photos/' + id
};

export const sellerLinkApi = {
  selection: (token: string, signal: AbortSignal) => request<SellerSelection>(shared, {
    credentials: 'omit', headers: headers(token), signal
  }),
  upload: (token: string, item: string, uploadId: string, image: Blob) =>
    request<SellerPhoto>(shared + '/items/' + item + '/photos/' + uploadId, {
      method: 'POST', headers: headers(token), credentials: 'omit', body: image, timeoutMs: 90_000
    }),
  async image(token: string, id: string, signal: AbortSignal) {
    const response = await fetch(shared + '/photos/' + id, { credentials: 'omit', headers: headers(token), signal });
    if (!response.ok) throw new Error('Фото недоступне');
    return response.blob();
  }
};
