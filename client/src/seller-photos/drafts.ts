import type { SellerItem, SellerPhoto } from '../types/seller-photos';

export interface Draft {
  uploadId: string;
  selectionId: string;
  itemId: string;
  capturedAt: number;
  file: Blob;
}

export type Frame = SellerPhoto | Draft;
export interface Product extends Omit<SellerItem, 'photos'> {
  photos: Frame[];
}

async function drafts<T>(action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('mt-seller-drafts', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('frames', { keyPath: 'uploadId' });
      store.createIndex('selection', 'selectionId');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('frames', 'readwrite');
      const request = action(tx.objectStore('frames'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const putDraft = (frame: Draft) => drafts(store => store.put(frame));
export const removeDraft = (id: string) => drafts(store => store.delete(id));

export async function restoreItems(selectionId: string, items: SellerItem[]): Promise<Product[]> {
  const saved: Draft[] = await drafts(store => store.index('selection').getAll(selectionId));
  const products: Product[] = items.map(item => ({ ...item, photos: [...item.photos] }));
  for (const frame of saved.sort((a, b) => a.capturedAt - b.capturedAt)) {
    const item = products.find(item => item.id === frame.itemId);
    if (item && !item.photos.some(photo => photo.uploadId === frame.uploadId)) item.photos.push(frame);
    else await removeDraft(frame.uploadId);
  }
  return products;
}
