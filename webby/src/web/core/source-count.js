// src/web/core/source-count.js
// Lightweight count probe per source.
// Returns real total from a single count=1 request.
// Cached for 10 minutes in IndexedDB.

import { getAll, get } from './registry.js';

const DB_NAME = 'webby_source_counts';
const DB_VERSION = 1;
const STORE = 'counts';
const CACHE_TTL = 10 * 60 * 1000;
const PROBE_TIMEOUT = 4000;

let dbPromise = null;

/* =========================================================
   DB
   ========================================================= */

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function idbGet(key) {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbPut(value) {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

/* =========================================================
   Public API
   ========================================================= */

/**
 * Get total count for one source.
 * Returns number | null (if not available).
 */
export async function getCount(sourceId, query, options = {}) {
  const q = String(query || '').toLowerCase().trim();
  if (!sourceId || !q) return null;

  const key = `${sourceId}:${q}`;

  // 1) Try cache
  if (!options.force) {
    const cached = await idbGet(key);
    if (cached && (Date.now() - cached.at) < CACHE_TTL) {
      return cached.total;
    }
  }

  // 2) Find connector
  const connector = get(sourceId);
  if (!connector || typeof connector.count !== 'function') {
    return null;
  }

  // 3) Probe with timeout
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT);

    let total = null;
    try {
      total = await connector.count(q, { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }

    // 4) Save to cache
    if (total !== null && total !== undefined) {
      await idbPut({ key, total, at: Date.now() });
      return total;
    }
    return null;
  } catch (err) {
    if (err.name !== 'AbortError') {
      console.warn(`[count] ${sourceId}:`, err.message);
    }
    return null;
  }
}

/**
 * Get counts for all enabled sources in parallel.
 * Returns { sourceId: number|null, ... }
 */
export async function getAllCounts(query, sourceIds, options = {}) {
  const q = String(query || '').trim();
  if (!q || !sourceIds?.length) return {};

  const results = await Promise.all(
    sourceIds.map(id =>
      getCount(id, q, options)
        .then(total => ({ id, total }))
        .catch(() => ({ id, total: null }))
    )
  );

  const out = {};
  for (const { id, total } of results) {
    out[id] = total;
  }
  return out;
}

/**
 * Clear all counts cache.
 */
export async function clearCountsCache() {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; });
  } catch { /* ignore */ }
}

/* =========================================================
   Debug
   ========================================================= */

export async function debugCounts(query = 'anime') {
  const all = getAll();
  console.log(`%c[Count Probe] query="${query}"`, 'color:#4f9dff;font-weight:bold');

  const counts = await getAllCounts(
    query,
    all.map(c => c.id)
  );

  const rows = all.map(c => ({
    Source: c.id,
    Total: counts[c.id] === null ? '—' : (counts[c.id] ?? '?'),
  }));
  console.table(rows);
  return counts;
}