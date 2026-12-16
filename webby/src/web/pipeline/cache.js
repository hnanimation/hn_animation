// src/web/pipeline/cache.js
// Two-level cache: L1 memory (LRU) + L2 IndexedDB.
// Key = base + intents + sources (via parser.base).

const DB_NAME = 'webby_search_cache';
const DB_VERSION = 1;
const STORE_SEARCHES = 'searches';
const STORE_META = 'meta';

/* ===== Config ===== */

const DEFAULT_MAX_MB = 200;
const L1_MAX_ENTRIES = 100;
const MAX_ITEMS_PER_SEARCH = 50;
const MAX_RAW_ITEMS_PER_SEARCH = 60;

const TTL = {
  base: 24 * 60 * 60 * 1000,       // 24h
  hits3: 7 * 24 * 60 * 60 * 1000,  // 7d
  hits10: 30 * 24 * 60 * 60 * 1000 // 30d
};

/* ===== State ===== */

let dbPromise = null;
const L1 = new Map(); // key → { data, lastAccess }
let statsCache = { size: 0, count: 0, maxBytes: DEFAULT_MAX_MB * 1024 * 1024 };

/* =========================================================
   Open DB
   ========================================================= */

function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STORE_SEARCHES)) {
        const store = db.createObjectStore(STORE_SEARCHES, { keyPath: 'id' });
        store.createIndex('lastAccess', 'lastAccess');
        store.createIndex('createdAt', 'createdAt');
        store.createIndex('hits', 'hits');
      }

      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

/* =========================================================
   IDB helpers
   ========================================================= */

function idbGet(db, store, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

function idbPut(db, store, value, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readwrite');
    if (key !== undefined) tx.objectStore(store).put(value, key);
    else tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

function idbDelete(db, store, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

function idbGetAll(db, store, indexName, direction = 'next') {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readonly');
    const source = indexName
      ? tx.objectStore(store).index(indexName)
      : tx.objectStore(store);
    const req = source.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

function idbGetAllKeys(db, store) {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAllKeys();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  });
}

/* =========================================================
   Cache key
   ========================================================= */

/**
 * Build a stable cache key from:
 *   - base (parser.base — unified form, e.g., "cat girl")
 *   - intents (sorted)
 *   - sources (sorted enabled ids)
 */
export function buildCacheKey(base, intents = [], sources = []) {
  const b = String(base || '').toLowerCase().trim();
  const i = (intents || []).slice().sort().join(',');
  const s = (sources || []).slice().sort().join(',');
  return `${b}|${i}|${s}`;
}

/* =========================================================
   L1 (memory) — LRU
   ========================================================= */

function l1Get(key) {
  if (!L1.has(key)) return null;
  const entry = L1.get(key);
  // touch (move to end = most recent)
  L1.delete(key);
  L1.set(key, entry);
  entry.lastAccess = Date.now();
  return entry.data;
}

function l1Set(key, data) {
  if (L1.has(key)) L1.delete(key);
  L1.set(key, { data, lastAccess: Date.now() });
  // evict oldest if over limit
  while (L1.size > L1_MAX_ENTRIES) {
    const firstKey = L1.keys().next().value;
    L1.delete(firstKey);
  }
}

/* =========================================================
   Public API: getCached
   ========================================================= */

/**
 * @param {string} key
 * @returns {Promise<object|null>}
 */
export async function getCached(key) {
  // L1
  const fromL1 = l1Get(key);
  if (fromL1) {
    console.log(`%c[cache L1] HIT "${key.slice(0, 40)}..."`, 'color:#6fdc8c');
    // update access in L2 (fire-and-forget)
    bumpAccess(key).catch(() => {});
    return fromL1;
  }

  // L2
  try {
    const db = await openDB();
    const entry = await idbGet(db, STORE_SEARCHES, key);
    if (!entry) return null;

    // TTL check
    const age = Date.now() - (entry.lastAccess || entry.createdAt || 0);
    const ttl = entry.hits >= 10 ? TTL.hits10
              : entry.hits >= 3  ? TTL.hits3
              : TTL.base;
    if (age > ttl) {
      idbDelete(db, STORE_SEARCHES, key).catch(() => {});
      return null;
    }

    const data = {
      items: entry.items || [],
      sourceStats: entry.sourceStats || {},
      base: entry.base,
      original: entry.original,
    };

    l1Set(key, data);
    console.log(`%c[cache L2] HIT "${key.slice(0, 40)}..." (${data.items.length} items)`,
                'color:#6fdc8c');

    bumpAccess(key).catch(() => {});
    return data;
  } catch (err) {
    console.warn('[cache] L2 read failed:', err);
    return null;
  }
}

/* =========================================================
   Public API: setCached
   ========================================================= */

/**
 * @param {string} key
 * @param {object} data  — { items, sourceStats, base, original }
 */
export async function setCached(key, data) {
  if (!key || !data) return;

  const capped = {
    id: key,
    base: data.base || '',
    original: data.original || '',
    items: (data.items || []).slice(0, MAX_ITEMS_PER_SEARCH),
    sourceStats: data.sourceStats || {},
    createdAt: Date.now(),
    lastAccess: Date.now(),
    hits: 1,
  };

  // L1 first (instant)
  l1Set(key, {
    items: capped.items,
    sourceStats: capped.sourceStats,
    base: capped.base,
    original: capped.original,
  });

  // L2 (async, no await from caller perspective)
  (async () => {
    try {
      const db = await openDB();
      const existing = await idbGet(db, STORE_SEARCHES, key);
      if (existing) {
        capped.createdAt = existing.createdAt;
        capped.hits = (existing.hits || 0) + 1;
      }
      await idbPut(db, STORE_SEARCHES, capped);
      await enforceLimit(db);
      updateStats().catch(() => {});
    } catch (err) {
      console.warn('[cache] L2 write failed:', err);
    }
  })();
}

/* =========================================================
   Access bump
   ========================================================= */

async function bumpAccess(key) {
  const db = await openDB();
  const entry = await idbGet(db, STORE_SEARCHES, key);
  if (!entry) return;
  entry.hits = (entry.hits || 0) + 1;
  entry.lastAccess = Date.now();
  await idbPut(db, STORE_SEARCHES, entry);
}

/* =========================================================
   Limit enforcement (LRU cleanup)
   ========================================================= */

async function enforceLimit(db) {
  const keys = await idbGetAllKeys(db, STORE_SEARCHES);
  if (keys.length === 0) return;

  // Estimate current size
  const entries = await idbGetAll(db, STORE_SEARCHES);
  let totalBytes = 0;
  for (const e of entries) {
    totalBytes += estimateSize(e);
  }

  // Recompute config (may have changed)
  const maxBytes = statsCache.maxBytes || DEFAULT_MAX_MB * 1024 * 1024;

  if (totalBytes < maxBytes * 0.8) {
    statsCache.size = totalBytes;
    statsCache.count = entries.length;
    return;
  }

  // Sort by lastAccess ascending (oldest first)
  entries.sort((a, b) => (a.lastAccess || 0) - (b.lastAccess || 0));

  // Delete oldest 20%
  const toDelete = Math.ceil(entries.length * 0.2);
  for (let i = 0; i < toDelete; i++) {
    await idbDelete(db, STORE_SEARCHES, entries[i].id);
  }

  console.log(`%c[cache] LRU cleanup: deleted ${toDelete} old entries`,
              'color:#ffb36b');

  statsCache.size = Math.max(0, totalBytes - entries.slice(0, toDelete).reduce((a, e) => a + estimateSize(e), 0));
  statsCache.count = entries.length - toDelete;
}

function estimateSize(entry) {
  try {
    return JSON.stringify(entry).length;
  } catch {
    return 5000; // rough default
  }
}

/* =========================================================
   Stats
   ========================================================= */

export async function updateStats() {
  try {
    const db = await openDB();
    const entries = await idbGetAll(db, STORE_SEARCHES);
    let totalBytes = 0;
    for (const e of entries) totalBytes += estimateSize(e);
    statsCache.size = totalBytes;
    statsCache.count = entries.length;
  } catch {
    /* ignore */
  }
}

export function getCacheStats() {
  return {
    sizeBytes: statsCache.size,
    sizeMB: (statsCache.size / (1024 * 1024)).toFixed(2),
    count: statsCache.count,
    maxMB: (statsCache.maxBytes / (1024 * 1024)).toFixed(0),
    l1Entries: L1.size,
  };
}

/* =========================================================
   Clear / Config
   ========================================================= */

export async function clearCache() {
  L1.clear();
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_SEARCHES, 'readwrite');
    tx.objectStore(STORE_SEARCHES).clear();
    await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; });
    statsCache.size = 0;
    statsCache.count = 0;
    console.log('[cache] cleared');
  } catch (err) {
    console.warn('[cache] clear failed:', err);
  }
}

export function setMaxSizeMB(mb) {
  statsCache.maxBytes = Math.max(50, Math.min(2000, Number(mb) || DEFAULT_MAX_MB)) * 1024 * 1024;
}

/* =========================================================
   Debug
   ========================================================= */

export async function debugCache() {
  const s = getCacheStats();
  console.log('%c[Cache]', 'color:#4f9dff;font-weight:bold');
  console.log(`  L1 entries: ${s.l1Entries}`);
  console.log(`  L2 entries: ${s.count}`);
  console.log(`  Size: ${s.sizeMB} MB / ${s.maxMB} MB`);

  try {
    const db = await openDB();
    const entries = await idbGetAll(db, STORE_SEARCHES);
    const top = entries
      .sort((a, b) => (b.hits || 0) - (a.hits || 0))
      .slice(0, 10);
    if (top.length > 0) {
      console.log('  Top 10 by hits:');
      for (const e of top) {
        console.log(`    ${e.hits || 0}x  "${e.base}"  (${e.items?.length || 0} items)`);
      }
    }
  } catch { /* ignore */ }
}
