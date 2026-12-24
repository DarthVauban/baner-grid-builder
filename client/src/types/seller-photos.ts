export interface SellerProduct {
  name: string;
  sku: string;
}

export interface SellerSelectionInput {
  store: string;
  items: SellerProduct[];
}

export interface SellerPhoto {
  id: string;
  uploadId: string;
}

export interface SellerItem extends SellerProduct {
  id: string;
  photos: SellerPhoto[];
}

interface SelectionBase {
  id: string;
  store: string;
  createdAt: string;
  active: boolean;
}

export interface SellerSelectionSummary extends SelectionBase {
  itemCount: number;
  covered: number;
  photoCount: number;
}

export interface SellerSelection extends SelectionBase {
  items: SellerItem[];
}

export interface OwnedSellerSelection extends SellerSelection {
  sharePath: string | null;
}
