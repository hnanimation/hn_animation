// src/web/core/pool-store.js
// Persistent pools between sessions (IndexedDB).
// Stores: meta (query → state) + items (query+id → minimal item).
// No `seen` field — checked via itemSeen() from user-data.js.

const DB_NAME = 'webby_pools';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_ITEMS = 'items';
const PRUNE_DAYS_DEFAULT = 90;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'query' });
      }
      if (!db.objectStoreNames.contains(STORE_ITEMS)) {
        const items = db.createObjectStore(STORE_ITEMS, {
          keyPath: ['query', 'id']
        });
        items.createIndex('by_query', 'query', { unique: false });
        items.createIndex(
          'by_query_media_page',
          ['query', '_mediaType', '_page'],
          { unique: false }
        );
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function minimizeItem(item, page) {
  return {
    id: String(item.id || ''),
    connector_id: String(item.connector_id || ''),
    type: item.type || 'image',
    original_url: item.original_url || '',
    title: item.title || '',
    thumbnail_url: item.thumbnail?.url || '',
    media_url: item.media_url || '',
    video_mode: item.video_mode || 'external',
    _score: Number(item._score) || 0,
    _page: Number(page) || 0,
    _mediaType: item.type || 'image',
    creator_name: String(item.creator?.name || ''),
    creator_url: String(item.creator?.url || '')
  };
}

export async function saveMeta(query, patch) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const getReq = store.get(query);
    getReq.onsuccess = () => {
      const existing = getReq.result || { query };
      const merged = {
        ...existing,
        ...patch,
        query,
        lastUsedAt: new Date().toISOString()
      };
      const putReq = store.put(merged);
      putReq.onsuccess = () => resolve(merged);
      putReq.onerror = () => reject(putReq.error);
    };
    getReq.onerror = () => reject(getReq.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function loadMeta(query) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const store = tx.objectStore(STORE_META);
    const req = store.get(query);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function storeFetchResult(query, items, mediaType, page, extras = {}) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_ITEMS], 'readwrite');
    const metaStore = tx.objectStore(STORE_META);
    const itemsStore = tx.objectStore(STORE_ITEMS);

    for (const item of items) {
      const record = minimizeItem(item, page);
      record.query = query;
      itemsStore.put(record);
    }

    const getReq = metaStore.get(query);
    getReq.onsuccess = () => {
      const meta = getReq.result || { query };
      meta.lastUsedAt = new Date().toISOString();
      if (mediaType === 'image') meta.imgPage = page + 1;
      else if (mediaType === 'video') meta.vidPage = page + 1;
      meta.itemCount = (meta.itemCount || 0) + items.length;
      if (extras.blueskyUntil !== undefined) {
        meta.blueskyUntil = extras.blueskyUntil;
      }
      metaStore.put(meta);
    };

    tx.oncomplete = () => resolve({ stored: items.length });
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getItemsForQuery(query) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const store = tx.objectStore(STORE_ITEMS);
    const index = store.index('by_query');
    const range = IDBKeyRange.only(query);
    const req = index.openCursor(range);
    const items = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      items.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getItemsByPage(query, mediaType, page) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const store = tx.objectStore(STORE_ITEMS);
    const index = store.index('by_query_media_page');
    const range = IDBKeyRange.only([query, mediaType, page]);
    const req = index.openCursor(range);
    const items = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(items);
        return;
      }
      items.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function isPageAllSeen(query, mediaType, page, seenChecker) {
  const items = await getItemsByPage(query, mediaType, page);
  if (items.length === 0) return false;
  return items.every((it) => seenChecker(it));
}

export async function getItemCount(query) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const store = tx.objectStore(STORE_ITEMS);
    const index = store.index('by_query');
    const range = IDBKeyRange.only(query);
    const req = index.count(range);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteQuery(query) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_ITEMS], 'readwrite');
    tx.objectStore(STORE_META).delete(query);

    const itemsStore = tx.objectStore(STORE_ITEMS);
    const index = itemsStore.index('by_query');
    const range = IDBKeyRange.only(query);
    const req = index.openCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      itemsStore.delete(cursor.primaryKey);
      cursor.continue();
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function clearAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_ITEMS], 'readwrite');
    tx.objectStore(STORE_META).clear();
    tx.objectStore(STORE_ITEMS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function pruneOldPools(days = PRUNE_DAYS_DEFAULT) {
  const db = await openDB();
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();

  const oldQueries = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const store = tx.objectStore(STORE_META);
    const req = store.openCursor();
    const result = [];
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(result);
        return;
      }
      const meta = cursor.value;
      if ((meta.lastUsedAt || '') < cutoff) {
        result.push(meta.query);
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  for (const q of oldQueries) {
    await deleteQuery(q);
  }

  return { pruned: oldQueries.length };
}

export async function getStats() {
  const db = await openDB();

  const pools = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const items = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_ITEMS, 'readonly');
    const req = tx.objectStore(STORE_ITEMS).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return { pools, items };
}