// src/web/dictionaries/loader.js
// Dictionary loading + caching (IndexedDB).

const DB_NAME = 'webby_dicts';
const DB_VERSION = 1;
const STORE_META = 'meta';    // metadata (version, loaded_at)
const STORE_WORDS = 'words';  // word entries

const DEFAULT_DICT_URL = 'public/dictionaries/general.json';

let cache = null;       // in-memory cache (the whole dictionary)
let loadingPromise = null;

/* =========================================================
   IndexedDB open
   ========================================================= */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META);
      }
      if (!db.objectStoreNames.contains(STORE_WORDS)) {
        db.createObjectStore(STORE_WORDS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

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
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

function idbClear(db, store) {
  return new Promise((resolve) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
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
   Public API
   ========================================================= */

/**
 * Load the dictionary.
 * Priority:
 *   1. In-memory cache (instant)
 *   2. IndexedDB (fast)
 *   3. Network fetch (first time)
 *
 * @param {object} [options]
 * @param {boolean} [options.forceRefresh]
 * @param {string}  [options.url]
 * @returns {Promise<{meta: object, words: object}>}
 */
export async function getDictionary(options = {}) {
  if (cache && !options.forceRefresh) return cache;
  if (loadingPromise && !options.forceRefresh) return loadingPromise;

  loadingPromise = doLoad(options);
  try {
    cache = await loadingPromise;
    return cache;
  } finally {
    loadingPromise = null;
  }
}

async function doLoad(options = {}) {
  const url = options.url || DEFAULT_DICT_URL;

  // 1) Try IndexedDB first (unless force refresh)
  if (!options.forceRefresh) {
    const fromIDB = await loadFromIDB();
    if (fromIDB && fromIDB.words) return fromIDB;
  }

  // 2) Fetch from network
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.words) throw new Error('malformed dictionary');

    // Store in IDB
    await saveToIDB(data);

    return data;
  } catch (err) {
    console.warn('[Webby] dictionary fetch failed:', err.message);

    // 3) Fallback: IDB (even if stale)
    const fromIDB = await loadFromIDB();
    if (fromIDB && fromIDB.words) {
      console.warn('[Webby] using cached dictionary (stale)');
      return fromIDB;
    }

    // 4) Return empty
    return {
      meta: { version: '0.0.0', word_count: 0, source: 'fallback-empty' },
      words: {},
    };
  }
}

/* =========================================================
   Convenience accessors
   ========================================================= */

/**
 * Get a single word entry.
 */
export async function getWord(token) {
  const dict = await getDictionary();
  const t = String(token || '').toLowerCase().trim();
  if (!t) return null;

  // 1) Direct hit on key
  if (dict.words[t]) return dict.words[t];

  // 2) Normalized key (no spaces/hyphens)
  const normalized = t.replace(/[\s_-]+/g, '');
  for (const [key, val] of Object.entries(dict.words)) {
    const keyNorm = key.replace(/[\s_-]+/g, '');
    if (keyNorm === normalized) return val;
  }

  // 3) Search in spellings arrays
  for (const val of Object.values(dict.words)) {
    if (!Array.isArray(val.spellings)) continue;
    for (const spelling of val.spellings) {
      const sp = String(spelling || '').toLowerCase().trim();
      if (sp === t) return val;
      if (sp.replace(/[\s_-]+/g, '') === normalized) return val;
    }
  }

  return null;
}

/**
 * Check if a word exists.
 */
export async function hasWord(token) {
  const w = await getWord(token);
  return Boolean(w);
}

/**
 * Get all words (raw object).
 */
export async function getAllWords() {
  const dict = await getDictionary();
  return dict.words;
}

/**
 * Get metadata.
 */
export async function getMeta() {
  const dict = await getDictionary();
  return dict.meta || {};
}

/**
 * Stats: how many words, what categories.
 */
export async function getStats() {
  const dict = await getDictionary();
  const words = dict.words || {};

  const priorities = {};
  const intents = {};

  for (const entry of Object.values(words)) {
    const p = entry.priority || 'unknown';
    priorities[p] = (priorities[p] || 0) + 1;

    if (Array.isArray(entry.senses)) {
      for (const sense of entry.senses) {
        if (sense.hint) {
          intents[sense.hint] = (intents[sense.hint] || 0) + 1;
        }
      }
    }
  }

  return {
    word_count: Object.keys(words).length,
    priorities,
    intents,
    meta: dict.meta || {},
  };
}

/**
 * Force reload from network, discard cache.
 */
export async function reload(url) {
  cache = null;
  await clearIDB();
  return getDictionary({ forceRefresh: true, url });
}

/**
 * Clear cache + IDB.
 */
export async function clearCache() {
  cache = null;
  await clearIDB();
}

/* =========================================================
   IDB helpers
   ========================================================= */

async function loadFromIDB() {
  try {
    const db = await openDB();
    const meta = await idbGet(db, STORE_META, 'current');
    if (!meta) return null;

    const keys = await idbGetAllKeys(db, STORE_WORDS);
    if (keys.length === 0) return null;

    const words = {};
    for (const key of keys) {
      const entry = await idbGet(db, STORE_WORDS, key);
      if (entry) words[key] = entry;
    }

    return { meta, words };
  } catch (err) {
    console.warn('[Webby] IDB read failed:', err);
    return null;
  }
}

async function saveToIDB(dict) {
  try {
    const db = await openDB();
    await idbClear(db, STORE_META);
    await idbClear(db, STORE_WORDS);

    await idbPut(db, STORE_META, dict.meta || {}, 'current');

    const words = dict.words || {};
    for (const [key, entry] of Object.entries(words)) {
      await idbPut(db, STORE_WORDS, entry, key);
    }

    console.log(
      `[Webby] dictionary saved to IDB: ${Object.keys(words).length} words`
    );
  } catch (err) {
    console.warn('[Webby] IDB write failed:', err);
  }
}

async function clearIDB() {
  try {
    const db = await openDB();
    await idbClear(db, STORE_META);
    await idbClear(db, STORE_WORDS);
  } catch {
    /* ignore */
  }
}

/* =========================================================
   Debug
   ========================================================= */

/**
 * Print a summary of the loaded dictionary.
 */
export async function debugDictionary() {
  const stats = await getStats();
  console.log('%c[Dictionary]', 'color:#4f9dff;font-weight:bold');
  console.log(`  words: ${stats.word_count}`);
  console.log(`  version: ${stats.meta.version || '?'}`);
  console.log(`  source: ${stats.meta.source || '?'}`);
  console.log('  priorities:');
  for (const [p, n] of Object.entries(stats.priorities)) {
    console.log(`    ${p.padEnd(12)} ${n}`);
  }
  console.log('  intents:');
  for (const [i, n] of Object.entries(stats.intents)) {
    console.log(`    ${i.padEnd(20)} ${n}`);
  }
}