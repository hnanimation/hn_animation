/**
 * Thumbnail Cache — يخزن thumbnails مضغوطة في IndexedDB
 */

const DB_NAME = 'webby_thumbs';
const STORE = 'thumbs';
const MAX_SIZE = 300;
const QUALITY = 0.75;

// نطاقات معروفة بعدم إرسال CORS — لا نحاول fetch (يفشل دائمًا)
const NO_COMPRESS_DOMAINS = new Set([
  'images.metmuseum.org',
]);

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function getFromCache(url) {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(url);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function putInCache(url, blob) {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(blob, url);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

/**
 * يولّد thumbnail مضغوط من صورة، ويخزنه في IndexedDB.
 * يعيد blob URL.
 */
export async function getOrCreateThumbnail(originalUrl) {
  // 1) حاول من IndexedDB
  const cached = await getFromCache(originalUrl);
  if (cached) {
    return URL.createObjectURL(cached);
  }

  // 1.5) تخطى النطاقات المعروفة بعدم CORS — لا فائدة من المحاولة
  try {
    const domain = new URL(originalUrl).hostname;
    if (NO_COMPRESS_DOMAINS.has(domain)) {
      return originalUrl;
    }
  } catch { /* URL غير صالح */ }

  // 2) حمّل الصورة
  try {
    const res = await fetch(originalUrl, { mode: 'cors' });
    if (!res.ok) return originalUrl;
    const blob = await res.blob();

    // 3) ارسم على canvas
    const bitmap = await createImageBitmap(blob);
    const ratio = Math.min(MAX_SIZE / bitmap.width, MAX_SIZE / bitmap.height, 1);
    const w = Math.round(bitmap.width * ratio);
    const h = Math.round(bitmap.height * ratio);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();

    // 4) حوّل إلى webp
    const outBlob = await new Promise((resolve) => {
      canvas.toBlob(resolve, 'image/webp', QUALITY);
    });

    if (!outBlob) return originalUrl;

    // 5) خزّن
    await putInCache(originalUrl, outBlob);

    return URL.createObjectURL(outBlob);
  } catch (err) {
    console.warn('[Webby] thumbnail failed:', err);
    return originalUrl;
  }
}