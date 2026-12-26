/** Viewing photos live in this browser's own database: they are too big for localStorage. */
const MAX_SIDE = 1400;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('terrain-photos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const req = work(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Photo storage failed'));
    });
  } finally {
    db.close();
  }
}

export const isPhoto = (v: unknown): v is string => typeof v === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v);
export const getPhoto = (id: string) => run<string | undefined>('readonly', (s) => s.get(id));
export const putPhoto = (id: string, dataUrl: string) => run('readwrite', (s) => s.put(dataUrl, id));
export const deletePhoto = (id: string) => run('readwrite', (s) => s.delete(id));

/** Shrinks a camera photo to a JPEG of a few hundred kilobytes; this also drops its location data. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}
