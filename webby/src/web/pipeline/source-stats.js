// src/web/pipeline/source-stats.js
// Tracks how well each source responds to each query type.
// Uses passRate (passedCount / rawCount) instead of success ratio.
// Skips network errors — they don't count against the source.

const DB_NAME = 'webby_source_stats';
const DB_VERSION = 1;
const STORE = 'stats';

const MIN_TRIES = 8;          // minimum tries before trusting stats
const BAD_RATIO = 0.15;       // passRate below this → skip
const UPDATE_EVERY_N = 10;    // flush to IDB every N records

let dbPromise = null;
const pending = new Map();    // key → { tries, totalRaw, totalPassed, totalElapsed }
let pendingCount = 0;

/* ===== DB ===== */

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbGet(db, key) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  });
}

function idbPut(db, value) {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  });
}

/* =========================================================
   Recording
   ========================================================= */

/**
 * Record one search attempt on a source.
 *
 * @param {string} sourceId
 * @param {string} query
 * @param {object} result - { rawCount, passedCount, elapsed }
 * @param {string} mediaType - 'image' | 'video' | null
 */
export async function recordSourceResult(sourceId, query, result, mediaType = null) {
  const q = normalizeQuery(query);
  if (!sourceId || !q) return;

  const key = mediaType
    ? `${sourceId}:${mediaType}:${q}`
    : `${sourceId}:${q}`;

  const rawCount = Number(result.rawCount) || 0;
  const passedCount = Number(result.passedCount) || 0;
  const elapsed = Number(result.elapsed) || 0;

  let rec = pending.get(key) || {
    tries: 0,
    totalRaw: 0,
    totalPassed: 0,
    totalElapsed: 0,
  };
  rec.tries++;
  rec.totalRaw += rawCount;
  rec.totalPassed += passedCount;
  rec.totalElapsed += elapsed;
  pending.set(key, rec);

  pendingCount++;

  if (pendingCount >= UPDATE_EVERY_N) {
    flush().catch(() => {});
  }
}

/**
 * Flush pending records to IndexedDB.
 */
export async function flush() {
  if (pending.size === 0) return;

  const snapshot = new Map(pending);
  pending.clear();
  pendingCount = 0;

  try {
    const db = await openDB();
    for (const [key, delta] of snapshot.entries()) {
      const parts = key.split(':');
      let sourceId, mediaType, query;

      if (parts.length === 3) {
        [sourceId, mediaType, query] = parts;
      } else if (parts.length === 2) {
        [sourceId, query] = parts;
        mediaType = 'all';
      } else {
        continue;
      }

      const existing = await idbGet(db, sourceId);
      const queries = existing?.queries || {};
      const subKey = `${mediaType}:${query}`;

      const cur = queries[subKey] || {
        tries: 0,
        totalRaw: 0,
        totalPassed: 0,
        totalElapsed: 0,
      };

      cur.tries += delta.tries;
      cur.totalRaw += delta.totalRaw;
      cur.totalPassed += delta.totalPassed;
      cur.totalElapsed += delta.totalElapsed;
      queries[subKey] = cur;

      await idbPut(db, {
        id: sourceId,
        queries,
        lastUpdated: Date.now(),
      });
    }
  } catch (err) {
    console.warn('[source-stats] flush failed:', err);
  }
}

/* =========================================================
   Decision
   ========================================================= */

/**
 * Should we skip this source for this query?
 * Returns true if passRate has consistently been below BAD_RATIO.
 */
export async function shouldSkipSource(sourceId, query, mediaType = null) {
  const q = normalizeQuery(query);
  if (!sourceId || !q) return false;

  const media = mediaType || 'all';
  const pendingKey = `${sourceId}:${media}:${q}`;
  const subKey = `${media}:${q}`;

  // In-memory pending check
  if (pending.has(pendingKey)) {
    const rec = pending.get(pendingKey);
    if (rec.tries >= MIN_TRIES) {
      const passRate = rec.totalRaw > 0 ? rec.totalPassed / rec.totalRaw : 0;
      if (passRate < BAD_RATIO) return true;
    }
  }

  try {
    const db = await openDB();
    const entry = await idbGet(db, sourceId);
    if (!entry?.queries?.[subKey]) return false;

    const rec = entry.queries[subKey];
    if (rec.tries < MIN_TRIES) return false;

    const passRate = rec.totalRaw > 0 ? rec.totalPassed / rec.totalRaw : 0;
    return passRate < BAD_RATIO;
  } catch {
    return false;
  }
}

/**
 * Get stats for one source.
 */
export async function getSourceStats(sourceId) {
  try {
    const db = await openDB();
    const entry = await idbGet(db, sourceId);
    return entry || null;
  } catch {
    return null;
  }
}

/**
 * Debug — print all source stats.
 */
export async function debugSourceStats() {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => {
      const all = req.result || [];
      console.log('%c[Source Stats]', 'color:#4f9dff;font-weight:bold');
      for (const entry of all) {
        console.log(`\n  ${entry.id}:`);
        const queries = entry.queries || {};
        const sorted = Object.entries(queries)
          .sort((a, b) => b[1].tries - a[1].tries)
          .slice(0, 12);
        for (const [key, rec] of sorted) {
          const passRate = rec.totalRaw > 0
            ? ((rec.totalPassed / rec.totalRaw) * 100).toFixed(0)
            : '0';
          const avgRaw = rec.tries > 0
            ? (rec.totalRaw / rec.tries).toFixed(1)
            : '0';
          const avgPassed = rec.tries > 0
            ? (rec.totalPassed / rec.tries).toFixed(1)
            : '0';
          console.log(
            `    [${key}] — ${rec.tries} tries, ${passRate}% pass, ` +
            `avg ${avgPassed}/${avgRaw} (passed/raw)`
          );
        }
      }
    };
  } catch (err) {
    console.warn('[source-stats] debug failed:', err);
  }
}

/* =========================================================
   Utils
   ========================================================= */

function normalizeQuery(q) {
  return String(q || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

export async function clearSourceStats() {
  pending.clear();
  pendingCount = 0;
  try {
    const db = await openDB();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; });
  } catch { /* ignore */ }
}