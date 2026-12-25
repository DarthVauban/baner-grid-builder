import type { SelectionTarget } from './horoshop-selections';

export type ParameterType = 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'multi' | 'color';
export type ParameterScope = 'variant' | 'common' | '';
export interface RegistryVersion { generation: string; revision: number }
export interface ParameterStandard extends RegistryVersion {
  key: string; template: string; sample?: string; aliases: { from: string; to: string }[];
}
export interface StandardAudit extends ParameterStandard {
  observed: string[]; options: string[]; duplicates: string[][]; label: string;
}
export interface FillRef { selectionId: string; fillId: string }
export interface FillReview extends FillRef { reviewRevision: number }
export type FillFilter = 'all' | 'ready' | 'partial' | 'missing' | 'created' | 'issues' | 'pending' | 'working' | 'unchanged';
export interface FillItem {
  jobId: string; title: string; sku: string; status: Exclude<FillFilter,'all' | 'created' | 'issues'>;
  lastIssue: string | null; worker?: number; skippedExisting: number;
  fields: { key: string; label: string; sources: string[]; evidence: string; confidence: 'high' | 'medium' | 'low' | null;
    value?: string; currentValue?: string; scope?: ParameterScope;
    accepted: boolean; created: string[]; proposed: string[]; issue?: string; publication?: string }[];
}
export interface FillReport {
  revision: number; reviewRevision: number; fillId: string; workerLimit: number; status: 'running' | 'paused' | 'finished';
  done: number; total: number; working: number; pending: number; accepted: number; published: number; proposed: number;
  created: number; skipped: number; skippedExisting: number; matched: number; nextOffset: number | null; items: FillItem[];
  elapsedMs: number; clockRunning: boolean; available: number;
  workers: { worker: number; sku: string; title: string; activity: 'reading' | 'searching' | 'verifying' | 'saving'; leaseUntil: string }[];
}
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

export interface EditorDraft {
  revision: number;
  fillId: string | null;
  reviewRevision?: number;
  status: FillReport['status'] | null;
  changes: ParameterChange[];
}

export type ParameterPreview = { unchanged: number; remaining: number; selectionName: string } &
  (ParameterOperation | { status: 'unchanged'; operationId: null; changes: []; results: [] });

export interface ParameterOperation {
  operationId: string;
  selectionId: string;
  revision: number;
  selectionName: string;
  changes: (ParameterChange & Pick<ParameterField, 'label' | 'kind'> & { title: string; productSku: string; scope?: ParameterScope })[];
  results: { sku: string; key: string; actual: string | null; status: 'verified' | 'failed' | 'unverified' }[];
  status: 'preview' | 'running' | 'sent' | 'verified' | 'partial' | 'failed' | 'unverified';
  delivery: 'sent' | 'timeout' | 'rate_limited' | 'unknown' | null;
  checkedAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
}
