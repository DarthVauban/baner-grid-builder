export type TradeInConditionChoice = 'ideal' | 'defects';
export type TradeInSim = 'physical' | 'esim';
export type TradeInDeviceAction = 'exchange' | 'sale';
export type TradeInMode = TradeInDeviceAction | 'mixed';

export interface TradeInIntakeColor {
  id: string;
  name: string;
  hex: string;
}

export interface TradeInIntakeModel {
  id: string;
  name: string;
  photoOfferId: string | null;
  photoAssetId?: string | null;
  colorIds: string[];
  rates: Array<{ id: string; storageGb: number; pricesUah: Record<TradeInSim | 'defects', number> }>;
}

export interface TradeInIntakeSettings {
  models: TradeInIntakeModel[];
  colors: TradeInIntakeColor[];
  showModelListPhotos?: boolean;
}

export interface TradeInIntakePhotoAsset {
  id: string;
  imageUrl: string;
}

export interface TradeInIntakePhoto extends TradeInIntakePhotoAsset {
  title: string;
  sku: string;
}

export interface TradeInRate {
  id: string;
  modelId?: string;
  model: string;
  storageGb: number;
  prices: Record<TradeInSim | 'defects', number>;
  imageUrl: string;
}

export interface TradeInDeviceSelection {
  rateId: string;
  condition: TradeInConditionChoice;
  sim: TradeInSim;
  colorId?: string;
  action?: TradeInDeviceAction;
}

export interface TradeInEstimatedDevice extends TradeInDeviceSelection {
  model: string;
  storageGb: number;
  amount: number;
  color?: string;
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

export interface TradeInCalculatorIntake {
  devices: TradeInRate[];
  models?: Array<{ id: string; name: string; imageUrl: string; colors: TradeInIntakeColor[] }>;
  showModelListPhotos?: boolean;
  storeUrl: string;
}

export interface TradeInCalculatorCatalog {
  products: TradeInProductGroup[];
  catalogReady: boolean;
}

export interface TradeInCartLine {
  offer: TradeInOffer;
  quantity: number;
  forProductId: string | null;
}

export interface TradeInSelection {
  /** Legacy clients can set a single action for all devices. */
  mode?: TradeInDeviceAction;
  devices: TradeInDeviceSelection[];
  items: Array<{ productId: string; offerId: string; quantity: number; forProductId: string | null }>;
}

export interface TradeInQuote {
  mode: TradeInMode;
  devices: TradeInEstimatedDevice[];
  items: TradeInCartLine[];
  deviceTotal: number;
  exchangeTotal: number;
  itemTotal: number;
  due: number;
  remaining: number;
  payout: number;
  token: string;
}

export interface TradeInContact {
  name: string;
  phone: string;
  comment: string;
  storeId: string;
}

export interface TradeInCalculatorApplication extends TradeInSelection, TradeInContact {
  quoteToken: string;
  idempotencyKey: string;
  honeypot: string;
}
