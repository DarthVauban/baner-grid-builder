export type TradeInConditionChoice = 'ideal' | 'defects';
export type TradeInSim = 'physical' | 'esim';

export interface TradeInRate {
  id: string;
  model: string;
  storageGb: number;
  prices: Record<TradeInSim | 'defects', number>;
  imageUrl: string;
}

export interface TradeInDeviceSelection {
  rateId: string;
  condition: TradeInConditionChoice;
  sim: TradeInSim;
}

export interface TradeInEstimatedDevice extends TradeInDeviceSelection {
  model: string;
  storageGb: number;
  amount: number;
}

export interface TradeInCatalogOffer {
  id: string;
  productId: string;
  externalProductId: string;
  externalModificationId: string | null;
  sku: string;
  title: string;
  imageUrl: string;
  pageUrl: string;
  /** Prices are integer kopecks throughout the calculator. */
  price: number | null;
  oldPrice: number | null;
  availability: string;
  inStock: boolean;
  used: boolean;
  storageGb: number | null;
  color: { label: string; hex: string | null } | null;
}

export interface TradeInOffer extends TradeInCatalogOffer {
  price: number;
  inStock: true;
}

export interface TradeInProductGroup {
  id: string;
  title: string;
  brand: string;
  popularity: number;
  createdAt: string | null;
  offers: TradeInCatalogOffer[];
}

export interface TradeInStore {
  id: string;
  name: string;
  city: string;
  address: string;
  hoursText: string;
}

export interface TradeInCalculatorData {
  devices: TradeInRate[];
  products: TradeInProductGroup[];
  stores: TradeInStore[];
  storeUrl: string;
  catalogReady: boolean;
}

export interface TradeInCartLine {
  offer: TradeInOffer;
  quantity: number;
  forProductId: string | null;
}

export interface TradeInCartSelection {
  devices: TradeInDeviceSelection[];
  items: Array<{ productId: string; offerId: string; quantity: number; forProductId: string | null }>;
}

export interface TradeInQuote {
  devices: TradeInEstimatedDevice[];
  items: TradeInCartLine[];
  deviceTotal: number;
  itemTotal: number;
  due: number;
  remaining: number;
  token: string;
}

export interface TradeInContact {
  name: string;
  phone: string;
  comment: string;
  storeId: string;
}

export interface TradeInCalculatorApplication extends TradeInCartSelection, TradeInContact {
  quoteToken: string;
  idempotencyKey: string;
  honeypot: string;
}
