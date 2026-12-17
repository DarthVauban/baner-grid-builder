import type { InformationPage, InformationPageContent, InformationPageLibrary } from '../types/information-page';
import { jsonBody, request } from './api-client';

const base = '/api/information-pages';
const pagePath = (id: string) => `${base}/${encodeURIComponent(id)}`;

export const informationPagesApi = {
  list: (signal?: AbortSignal) => request<InformationPageLibrary>(base, { signal }),
  create: (draft: InformationPageContent) => request<InformationPage>(base, { method: 'POST', body: jsonBody(draft) }),
  update: (page: InformationPage, draft: InformationPageContent) => request<InformationPage>(pagePath(page.id), {
    method: 'PUT', body: jsonBody({ revision: page.revision, draft })
  }),
  publish: (page: InformationPage) => request<InformationPage>(`${pagePath(page.id)}/publish`, {
    method: 'POST', body: jsonBody({ revision: page.revision })
  }),
  unpublish: (page: InformationPage) => request<InformationPage>(`${pagePath(page.id)}/unpublish`, {
    method: 'POST', body: jsonBody({ revision: page.revision })
  }),
  previewUrl: (page: InformationPage) => `${pagePath(page.id)}/preview`
};
