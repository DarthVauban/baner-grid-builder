import type { FeedState } from './horoshop-feeds';

export type SelectionMode = 'fixed' | 'dynamic';
export type SelectionTool = 'parameters' | 'photos' | 'fields' | 'popularity' | 'stickers' | 'feeds' | 'related';

export interface SelectionFilters {
  search?: string;
  categories?: string[];
  brands?: string[];
  availability?: string;
  stickers?: string[];
  visibility?: 'all' | 'visible' | 'hidden';
  photoStatus?: 'all' | 'with_photos' | 'without_photos';
  google?: FeedState | '';
  facebook?: FeedState | '';
  createdFrom?: string;
  createdTo?: string;
}

export interface SelectionTarget {
  productId: string;
  modificationId: string | null;
}

export interface SelectionItem extends SelectionTarget {
  sku: string;
  productSku: string;
  title: string;
  productTitle: string;
  imageUrl: string;
  hasPhotos: boolean;
  brand: string;
  variantCount: number;
  availability: string;
  google: FeedState;
  facebook: FeedState;
}

export interface SelectionCounts {
  productCount: number;
  modificationCount: number;
  itemCount: number;
  partialProductCount: number;
  withPhotos: number;
  googleCount: number;
  facebookCount: number;
}

export interface SelectionSummary extends SelectionCounts {
  id: string;
  name: string;
  mode: SelectionMode;
  owner: string;
  owned: boolean;
  isNew: boolean;
  pinned: boolean;
  revision: number;
  unavailableCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SelectionDetails extends SelectionSummary {
  filters: SelectionFilters | null;
  items: SelectionItem[];
  sharedWith: { id: string; name: string }[];
}

export interface SelectionSource {
  entries?: string[];
  filters?: SelectionFilters;
  targets?: SelectionTarget[];
  exclude?: SelectionTarget[];
  sourceIds?: string[];
  photoSelectionId?: string;
}

export interface SelectionPreview extends SelectionCounts {
  items: SelectionItem[];
  ambiguous: Array<{ input: string; candidates: (SelectionTarget & { sku: string; title: string })[] }>;
  unmatched: string[];
}

export interface SelectionOptions {
  categories: Array<{ value: string; label: string }>;
  availability: string[];
  brands: string[];
  stickers: string[];
}

export interface ProductSelectionResult extends SelectionCounts {
  productIds: string[];
  articles: string[];
}

export interface ParameterSelectionResult extends SelectionCounts {
  selectionId: string;
  revision: number;
}

export interface PhotoSelectionResult {
  photoSelectionId: string;
  resumed: boolean;
}
