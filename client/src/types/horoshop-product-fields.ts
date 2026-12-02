import type { FeedItemStatus, FeedOperationStatus } from './horoshop-feeds';
import type { HoroshopIntegration } from './integration';

export interface DescriptionBlockSettings {
  enabled: boolean;
  usedCondition: string;
  text: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  textColor: string | null;
  backgroundColor: string | null;
  borderColor: string | null;
  borderWidth: number;
  borderRadius: number;
  paddingX: number;
  paddingY: number;
  marginBottom: number;
}

export interface ProductFieldFilters {
  search: string;
  stickerIds: string[];
  condition: string | null;
}

export interface ProductFieldSticker {
  id: string;
  title: string;
}

export interface ProductFieldProduct {
  id: string;
  externalId: string;
  sku: string;
  title: string;
  imageUrl: string | null;
  pageUrl: string | null;
  stickers: ProductFieldSticker[];
  condition: string | null;
  modifications: Array<{ sku: string; condition: string | null }>;
}

export interface ProductFieldCatalog {
  integration: HoroshopIntegration;
  items: ProductFieldProduct[];
  stickers: ProductFieldSticker[];
  conditionOptions: string[];
  matchingProductIds?: string[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface ProductFieldOffer {
  article: string;
  condition: string | null;
}

export interface ProductFieldOperationItem {
  id: string;
  productId: string;
  article: string;
  title: string;
  articles: string[];
  before: ProductFieldOffer[];
  target: ProductFieldOffer[];
  observed?: ProductFieldOffer[] | null;
  resolvedBefore?: ProductFieldOffer[] | null;
  resolvedTarget?: ProductFieldOffer[] | null;
  status: FeedItemStatus;
  message: string;
  descriptionBlockStatus?: 'updated' | 'unchanged' | 'skipped' | 'failed' | null;
  descriptionBlockMessage?: string;
}

export interface ProductFieldHistoryItem {
  id: string;
  condition: string;
  mode?: 'condition' | 'description_block';
  status: FeedOperationStatus;
  actorUserId: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  total: number;
  confirmed: number;
  problems: number;
}

export interface ProductFieldOperation extends Omit<ProductFieldHistoryItem, 'confirmed' | 'problems'> {
  descriptionBlockSettings?: DescriptionBlockSettings | null;
  errorMessage: string;
  counts: Partial<Record<FeedItemStatus, number>>;
  items: ProductFieldOperationItem[];
}
