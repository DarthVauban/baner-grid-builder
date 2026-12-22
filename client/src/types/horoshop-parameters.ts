import type { SelectionTarget } from './horoshop-selections';

export type ParameterType = 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'multi' | 'color';
export type ParameterScope = 'variant' | 'common' | '';
export interface RegistryVersion { generation: string; revision: number }
export interface DictionaryOption { id?: string; label: string; hex?: string }
export interface DictionaryInfo { name: string; count: number; locked: boolean }
export interface RegistryField {
  categoryId: string; category: string; template: string; key: string; label: string;
  scope: ParameterScope; type: ParameterType; locked: boolean; isNew: boolean;
  count: number; observedCount: number; examples: string[]; dictionary: string;
}
export interface RegistryPage extends RegistryVersion {
  total: number; newCount: number; nextOffset: number | null; items: RegistryField[];
  templates: string[]; categories: { id: string; title: string; template: string }[]; dictionaries: DictionaryInfo[];
}
export interface DictionaryPage extends RegistryVersion {
  name: string; locked: boolean; total: number; nextOffset: number | null; items: DictionaryOption[];
}
export interface MappingInput extends RegistryVersion {
  categoryIds: string[]; template: string;
  fields: { key: string; label: string; type: ParameterType; scope: 'common' | 'variant'; dictionary?: string; locked: boolean }[];
}
export interface DictionaryInput extends RegistryVersion {
  name: string; options: DictionaryOption[]; locked: boolean; replace: boolean;
}

export interface ParameterField {
  type: ParameterType;
  scope: ParameterScope;
  mapped: boolean;
  dictionary: string;
  swatches: Record<string, string>;
  key: string;
  label: string;
  kind: 'variant' | 'color' | 'different' | 'characteristic';
  value: string;
  editable: boolean;
  options: string[];
}

export interface ParameterRow extends SelectionTarget {
  template: string;
  categoryId: string;
  registryRevision: number;
  sku: string;
  productSku: string;
  title: string;
  imageUrl: string;
  error: string;
  fields: ParameterField[];
}

export interface ParametersPage {
  selectionId: string;
  revision: number;
  name: string;
  live: boolean;
  items: ParameterRow[];
  total: number;
  offset: number;
  nextOffset: number | null;
}

export interface ParameterChange extends SelectionTarget {
  sku: string;
  key: string;
  before: string;
  value: string;
}

export interface ParameterOperation {
  operationId: string;
  selectionId: string;
  revision: number;
  selectionName: string;
  changes: (ParameterChange & Pick<ParameterField, 'label' | 'kind'> & { title: string; productSku: string })[];
  results: { sku: string; key: string; actual: string | null; status: 'verified' | 'failed' | 'unverified' }[];
  status: 'preview' | 'running' | 'verified' | 'partial' | 'failed' | 'unverified';
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
}
