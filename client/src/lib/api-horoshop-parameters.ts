import { jsonBody, request } from './api-client';
import type { ParametersPage, ParameterChange, ParameterOperation, RegistryPage, DictionaryPage,
  MappingInput, DictionaryInput, RegistryVersion } from '../types/horoshop-parameters';

const base = '/api/search/horoshop/parameters/';
const post = <T>(action: string, input: unknown, signal?: AbortSignal) => request<T>(base + action, {
  method: 'POST', body: jsonBody(input), signal, timeoutMs: 150_000
});

export const horoshopParameters = {
  registry: (input: { categoryId?: string; search?: string; onlyNew?: boolean; offset?: number }, signal?: AbortSignal) =>
    post<RegistryPage>('registry', input, signal),
  dictionaryValues: (dictionary: string, offset: number, signal?: AbortSignal) =>
    post<DictionaryPage>('registry', { dictionary, offset }, signal),
  map: (input: MappingInput) => post<RegistryVersion>('map', input),
  saveDictionary: (input: DictionaryInput) => post<RegistryVersion>('dictionary', input),
  list: (selectionId: string, offset: number, search: string, live: boolean, signal?: AbortSignal) =>
    post<ParametersPage>('list', { selectionId, offset, search, live }, signal),
  preview: (selectionId: string, revision: number, changes: ParameterChange[]) =>
    post<ParameterOperation>('preview', { selectionId, revision, changes }),
  publish: (operationId: string) => post<ParameterOperation>('publish', { operationId, confirm: true }),
  history: (selectionId: string, signal?: AbortSignal) =>
    post<{ operations: ParameterOperation[] }>('history', { selectionId }, signal)
};
