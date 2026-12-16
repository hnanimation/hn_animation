// src/web/pipeline/quota.js
// Per-source quota tracking.
// Prevents rate limits and IP blocks.
// Uses a rolling 1-hour window per source.

const DB_NAME = 'webby_quotas';
const DB_VERSION = 1;
const STORE = 'quotas';

/* =========================================================
   Default limits per source (conservative estimates)
   ========================================================= */

const DEFAULT_LIMITS = {
  wikimedia:    200,   // official: 200/hour anonymous
  openverse:    100,   // official: 100/hour
  pexels:       200,   // official: 200/hour
  bluesky:      600,   // estimated safe
  sepiasearch:  300,   // estimated safe
  peertube:      60,   // per-instance conservative
  cleveland:    500,   // generous
  met:          500,   // generous
};

const SAFETY_MARGIN = 0.9;         // use at most 90% of limit
const WINDOW_MS     = 60 * 60 * 1000;  // 1 hour
const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;  // 5 min after 429

let dbPromise = null;
const memory = new Map();

/* =========================================================
   DB helpers
   ========================================================= */

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'sourceId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function idbGet(sourceId) {
  return openDB().then(db => new Promise(resolve => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(sourceId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  }));
}

function idbPut(value) {
  return openDB().then(db => new Promise(resolve => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  }));
}

function idbGetAll() {
  return openDB().then(db => new Promise(resolve => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => resolve([]);
  }));
}

/* =========================================================
   Internal state
   ========================================================= */

async function getState(sourceId) {
  if (memory.has(sourceId)) return memory.get(sourceId);

  const stored = await idbGet(sourceId);
  const state = stored || {
    sourceId,
    windowStart: Date.now(),
    requests: 0,
    errors_429: 0,
    errors_other: 0,
    avgResponseMs: 0,
    lastRequestAt: 0,
    limit: DEFAULT_LIMITS[sourceId] || 200,
  };
  memory.set(sourceId, state);
  return state;
}

function getLevel(percent) {
  if (percent < 0.5) return 'ok';
  if (percent < 0.8) return 'caution';
  if (percent < 0.95) return 'warning';
  return 'critical';
}

/* =========================================================
   Public API
   ========================================================= */

/**
 * Check if we can make a request to this source.
 * Returns { allowed, reason, remaining, percent, level, state }
 */
export async function canRequest(sourceId) {
  const state = await getState(sourceId);
  const now = Date.now();

  // Reset window if expired
  if (now - state.windowStart >= WINDOW_MS) {
    state.windowStart = now;
    state.requests = 0;
    state.errors_429 = 0;
    state.errors_other = 0;
    memory.set(sourceId, state);
    idbPut(state).catch(() => {});
  }

  const effectiveLimit = Math.floor(state.limit * SAFETY_MARGIN);
  const remaining = effectiveLimit - state.requests;
  const percent = effectiveLimit > 0 ? state.requests / effectiveLimit : 0;

  // Rate limited recently (429)?
  if (state.errors_429 > 0 &&
      now - state.lastRequestAt < RATE_LIMIT_COOLDOWN_MS) {
    return {
      allowed: false,
      reason: 'rate-limited',
      remaining,
      percent,
      level: 'critical',
      state,
    };
  }

  if (remaining <= 0) {
    return {
      allowed: false,
      reason: 'exhausted',
      remaining: 0,
      percent: 1,
      level: 'critical',
      state,
    };
  }

  if (percent > 0.95) {
    return {
      allowed: false,
      reason: 'near-limit',
      remaining,
      percent,
      level: 'critical',
      state,
    };
  }

  return {
    allowed: true,
    remaining,
    percent,
    level: getLevel(percent),
    state,
  };
}

/**
 * Record a request + its outcome.
 */
export async function recordRequest(sourceId, { success, status, elapsed }) {
  const state = await getState(sourceId);
  const now = Date.now();

  if (now - state.windowStart >= WINDOW_MS) {
    state.windowStart = now;
    state.requests = 0;
    state.errors_429 = 0;
    state.errors_other = 0;
  }

  state.requests++;
  state.lastRequestAt = now;

  if (status === 429) {
    state.errors_429++;
  } else if (!success) {
    state.errors_other++;
  }

  if (elapsed) {
    state.avgResponseMs = state.avgResponseMs
      ? state.avgResponseMs * 0.7 + elapsed * 0.3
      : elapsed;
  }

  memory.set(sourceId, state);
  idbPut(state).catch(() => {});
}

/**
 * Get all quotas (for UI).
 */
export async function getAllQuotas() {
  const all = await idbGetAll();
  const result = {};
  for (const state of all) result[state.sourceId] = state;
  return result;
}

/**
 * Reset one source's quota window.
 */
export async function resetQuota(sourceId) {
  const state = await getState(sourceId);
  state.windowStart = Date.now();
  state.requests = 0;
  state.errors_429 = 0;
  state.errors_other = 0;
  memory.set(sourceId, state);
  await idbPut(state);
}

/**
 * Reset all.
 */
export async function resetAllQuotas() {
  memory.clear();
  const all = await idbGetAll();
  for (const state of all) {
    state.windowStart = Date.now();
    state.requests = 0;
    state.errors_429 = 0;
    state.errors_other = 0;
    await idbPut(state);
  }
}

/**
 * Update limit (learned from observations).
 */
export async function setLimit(sourceId, limit) {
  const state = await getState(sourceId);
  state.limit = limit;
  memory.set(sourceId, state);
  await idbPut(state);
}

/**
 * Debug: print all quotas.
 */
export async function debugQuotas() {
  const all = await getAllQuotas();

  // Ensure all default sources appear
  for (const sourceId of Object.keys(DEFAULT_LIMITS)) {
    if (!all[sourceId]) {
      all[sourceId] = {
        sourceId,
        requests: 0,
        limit: DEFAULT_LIMITS[sourceId],
        errors_429: 0,
      };
    }
  }

  console.log('%c[Quotas]', 'color:#4f9dff;font-weight:bold');
  for (const [sourceId, state] of Object.entries(all)) {
    const effectiveLimit = Math.floor(state.limit * SAFETY_MARGIN);
    const percent = effectiveLimit > 0
      ? (state.requests / effectiveLimit * 100).toFixed(0)
      : 0;
    const level = getLevel(state.requests / effectiveLimit);
    const icon = level === 'ok' ? '🟢'
               : level === 'caution' ? '🟡'
               : level === 'warning' ? '🟠'
               : '🔴';
    const resetIn = state.windowStart
      ? Math.max(0, Math.round((WINDOW_MS - (Date.now() - state.windowStart)) / 60000))
      : 60;
    console.log(
      `  ${icon} ${sourceId.padEnd(15)} ` +
      `${state.requests}/${effectiveLimit} (${percent}%) ` +
      `reset in ${resetIn}min` +
      (state.errors_429 ? ` | 429×${state.errors_429}` : '')
    );
  }
}

export async function getNextRenewalAt(sourceId) {
  const state = await getState(sourceId);
  const now = Date.now();

  if (state.errors_429 > 0 && state.lastRequestAt) {
    const cooldownEnd = state.lastRequestAt + RATE_LIMIT_COOLDOWN_MS;
    if (cooldownEnd > now) return cooldownEnd;
  }

  const effectiveLimit = Math.floor(state.limit * SAFETY_MARGIN);
  const remaining = effectiveLimit - state.requests;
  const percent = effectiveLimit > 0 ? state.requests / effectiveLimit : 0;

  if (remaining <= 0 || percent > 0.95) {
    return state.windowStart + WINDOW_MS;
  }

  return now;
}

export async function getMinRenewalAt() {
  const now = Date.now();
  let min = Infinity;

  for (const sourceId of Object.keys(DEFAULT_LIMITS)) {
    try {
      const renewal = await getNextRenewalAt(sourceId);
      if (renewal > now && renewal < min) min = renewal;
    } catch {}
  }

  return min === Infinity ? now : min;
}