/** Viewing photos live in this browser's own database: they are too big for localStorage. */
const MAX_SIDE = 1400;
const MAX_PHOTO_CHARS = 2_500_000;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('terrain-photos', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('photos')) {
        req.result.createObjectStore('photos');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('Photo database is blocked by another tab'));
    };
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction('photos', mode);
    } catch (err) {
      dbPromise = null;
      reject(err);
      return;
    }
    const req = work(tx.objectStore('photos'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Photo storage failed'));
  });
}

export const isPhoto = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= MAX_PHOTO_CHARS && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v);
export const getPhoto = (id: string) => run<string | undefined>('readonly', (s) => s.get(id));
export const putPhoto = (id: string, dataUrl: string) => run('readwrite', (s) => s.put(dataUrl, id));
export const deletePhoto = (id: string) => run('readwrite', (s) => s.delete(id));

/** Shrinks a camera photo to a JPEG of a few hundred kilobytes; this also drops its location data. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(1, image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare photo canvas');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (!isPhoto(dataUrl)) throw new Error('Photo could not be encoded');
    return dataUrl;
  } finally {
    image.close();
  }
}
