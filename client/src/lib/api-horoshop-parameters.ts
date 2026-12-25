import { jsonBody, request } from './api-client';
import type { ParametersPage, ParameterChange, ParameterOperation, RegistryPage, DictionaryPage,
  MappingInput, DictionaryInput, RegistryVersion, StandardAudit, ParameterStandard,
  FillReport, FillRef, FillReview, FillFilter, EditorDraft, ParameterPreview } from '../types/horoshop-parameters';

const base = '/api/search/horoshop/parameters/';
const post = <T>(action: string, input: unknown, signal?: AbortSignal) => request<T>(base + action, {
  method: 'POST', body: jsonBody(input), signal, timeoutMs: 150_000
});

export const horoshopParameters = {
  audit: (template: string, key: string, signal?: AbortSignal) =>
    post<StandardAudit>('audit', { template, key }, signal),
  standard: (input: ParameterStandard) => post<RegistryVersion>('standard', input),
  fillStatus: (selectionId: string, filter: FillFilter, offset: number, signal?: AbortSignal) =>
    post<FillReport | { fillId: null; revision: number }>('fill/status', { selectionId, filter, offset }, signal),
  startFill: (selectionId: string, revision: number) =>
    post<{ fillId: string }>('fill/start', { selectionId, revision, workerLimit: 10 }),
  controlFill: (input: FillRef, action: 'pause' | 'resume' | 'finish') =>
    post<{ fillId: string }>('fill/control', { ...input, action }),
  reviewFill: (input: FillReview, accepted: boolean, jobId?: string, key?: string) =>
    post<{ changed: number }>('fill/review', { ...input, accepted, jobId, key }),
  retryFill: (input: FillReview, jobIds: string[]) => post<{ changed: number }>('fill/retry', { ...input, jobIds }),
  draft: (selectionId: string, signal?: AbortSignal) => post<EditorDraft>('fill/draft', { selectionId }, signal),
  previewFill: (input: FillReview, edits: ParameterChange[]) =>
    post<ParameterPreview>('fill/preview', { ...input, edits: edits.length ? edits : undefined }),
  registry: (input: { categoryId?: string; search?: string; onlyNew?: boolean; offset?: number }, signal?: AbortSignal) =>
    post<RegistryPage>('registry', input, signal),
  dictionaryValues: (dictionary: string, offset: number, signal?: AbortSignal) =>
    post<DictionaryPage>('registry', { dictionary, offset }, signal),
  map: (input: MappingInput) => post<RegistryVersion>('map', input),
  saveDictionary: (input: DictionaryInput) => post<RegistryVersion>('dictionary', input),
  list: (selectionId: string, offset: number, search: string, live: boolean, signal?: AbortSignal) =>
    post<ParametersPage>('list', { selectionId, offset, search, live }, signal),
  preview: (selectionId: string, revision: number, changes: ParameterChange[]) =>
    post<ParameterPreview>('preview', { selectionId, revision, changes }),
  publish: (operationId: string) => post<ParameterOperation>('publish', { operationId, confirm: true }),
  verify: (operationId: string) => post<ParameterOperation>('verify', { operationId }),
  history: (selectionId: string, signal?: AbortSignal) =>
    post<{ operations: ParameterOperation[] }>('history', { selectionId }, signal)
};
