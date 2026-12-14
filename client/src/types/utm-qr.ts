export interface UtmQrCode {
  id: string;
  title: string;
  destinationUrl: string;
  trackingEnabled: boolean;
  trackingMode: 'storefront' | 'redirect' | null;
  trackingUrl: string | null;
  totalVisits: number;
  createdAt: string;
}

export interface UtmQrLibraryPage {
  items: UtmQrCode[];
  hasNext: boolean;
}

export interface SaveUtmQrCodeInput {
  requestId: string;
  title: string;
  destinationUrl: string;
  trackVisits: boolean;
}
