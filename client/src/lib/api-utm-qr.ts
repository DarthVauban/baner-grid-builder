import type { SaveUtmQrCodeInput, UtmQrCode, UtmQrLibraryPage } from '../types/utm-qr';
import { jsonBody, queryString, request } from './api-client';

const basePath = '/api/utm-qr';

export const utmQrApi = {
  list: (params: { search: string; page: number }, signal?: AbortSignal) => request<UtmQrLibraryPage>(
    `${basePath}${queryString(params)}`, { signal }
  ),
  detail: (id: string, signal?: AbortSignal) => request<UtmQrCode>(
    `${basePath}/${encodeURIComponent(id)}`, { signal }
  ),
  save: (input: SaveUtmQrCodeInput) => request<UtmQrCode>(basePath, { method: 'POST', body: jsonBody(input) }),
  remove: (id: string) => request<void>(`${basePath}/${encodeURIComponent(id)}`, { method: 'DELETE' })
};
