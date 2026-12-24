import { ApiError, jsonBody, request } from './api-client';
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
  remove: (id: string) => request<void>(owner + '/' + id, { method: 'DELETE' }),
  file: (id: string, format: 'webp' | 'png' = 'webp') => owner + '/photos/' + id + (format === 'png' ? '?format=png' : '')
};

export const sellerLinkApi = {
  selection: (token: string, signal: AbortSignal) => request<SellerSelection>(shared, {
    credentials: 'omit', headers: headers(token), signal
  }),
  upload: (token: string, item: string, uploadId: string, image: Blob, onProgress: (bytes: number) => void) =>
    new Promise<SellerPhoto>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', shared + '/items/' + item + '/photos/' + uploadId);
      xhr.setRequestHeader('X-Selection-Token', token);
      xhr.setRequestHeader('Content-Type', image.type);
      xhr.responseType = 'json';
      xhr.timeout = 90_000;
      xhr.upload.onprogress = event => onProgress(event.loaded);
      xhr.onload = () => {
        if (xhr.status === 201 && xhr.response?.data?.id) resolve(xhr.response.data);
        else reject(new ApiError(xhr.status, xhr.response ?? {}));
      };
      xhr.onerror = xhr.onabort = () => reject(new Error('Перевірте з’єднання з інтернетом.'));
      xhr.ontimeout = () => reject(new Error('Сервер не відповів вчасно. Повторіть завантаження.'));
      xhr.send(image);
    }),
  async image(token: string, id: string, signal: AbortSignal) {
    const response = await fetch(shared + '/photos/' + id, { credentials: 'omit', headers: headers(token), signal });
    if (!response.ok) throw new Error('Фото недоступне');
    return response.blob();
  }
};
