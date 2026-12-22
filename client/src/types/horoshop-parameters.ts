import type { SelectionTarget } from './horoshop-selections';

export interface ParameterField {
  key: string;
  label: string;
  kind: 'variant' | 'color' | 'different' | 'characteristic';
  value: string;
  editable: boolean;
  options: string[];
}

export interface ParameterRow extends SelectionTarget {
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
