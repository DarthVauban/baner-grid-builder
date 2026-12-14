export interface UtmQrCode {
  id: string;
  title: string;
  destinationUrl: string;
  trackingEnabled: boolean;
  trackingUrl: string | null;
  totalVisits: number;
  createdAt: string;
}

export interface UtmQrLibraryPage {
  items: UtmQrCode[];
  hasNext: boolean;
}

export interface UtmQrStats extends UtmQrCode {
  trackingStoreOrigin: string | null;
  daily: Array<{ date: string; visits: number }>;
}

export interface SaveUtmQrCodeInput {
  requestId: string;
  title: string;
  destinationUrl: string;
  trackVisits: boolean;
}
