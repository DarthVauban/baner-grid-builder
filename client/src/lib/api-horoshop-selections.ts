import { jsonBody, request } from './api-client';
import type {
  SelectionSummary, SelectionDetails, SelectionMode, SelectionPreview, SelectionSource,
  SelectionOptions, SelectionTool, ProductSelectionResult, PhotoSelectionResult, ParameterSelectionResult
} from '../types/horoshop-selections';

const base = '/api/search/horoshop/selections';
const url = (id: string) => base + '/' + encodeURIComponent(id);

export const horoshopSelections = {
  list: () => request<SelectionSummary[]>(base),
  options: () => request<SelectionOptions>(base + '/options'),
  detail: (id: string) => request<SelectionDetails>(url(id)),
  open: (id: string) => request<SelectionDetails>(url(id) + '/open', { method: 'POST' }),
  preview: (input: SelectionSource & { previewEditId?: string }) => request<SelectionPreview>(base + '/preview', { method: 'POST', body: jsonBody(input) }),
  create: (input: SelectionSource & { name: string; mode?: SelectionMode }) =>
    request<SelectionSummary>(base, { method: 'POST', body: jsonBody(input) }),
  update: (id: string, input: SelectionSource & { name?: string; revision: number }) =>
    request<SelectionSummary>(url(id), { method: 'PATCH', body: jsonBody(input) }),
  remove: (id: string, revision: number) => request<{ deleted: boolean }>(url(id), { method: 'DELETE', body: jsonBody({ revision }) }),
  share: (id: string, input: { email: string } | { revokeUserId: string }) =>
    request<Pick<SelectionDetails, 'sharedWith'>>(url(id) + '/share', { method: 'POST', body: jsonBody(input) }),
  pin: (id: string, pinned: boolean) => request<{ pinned: boolean }>(url(id) + '/pin', { method: 'PUT', body: jsonBody({ pinned }) }),
  apply: (id: string, tool: SelectionTool, fresh?: boolean) =>
    request<ProductSelectionResult | PhotoSelectionResult | ParameterSelectionResult>(url(id) + '/apply', { method: 'POST', body: jsonBody({ tool, fresh }) })
};
