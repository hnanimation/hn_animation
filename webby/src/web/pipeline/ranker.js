// src/web/pipeline/ranker.js
// Multi-signal ranking: Webby scorer + BM25 + Trust.
// No freshness (user-controlled only — see constitution).

import { bm25, normalizeBM25 } from './bm25.js';

/* =========================================================
   Source Trust (static, transparent)
   ========================================================= */

const SOURCE_TRUST = {
  wikimedia: 0.90,
  met: 0.88,
  cleveland: 0.88,
  'internet-archive': 0.85,
  pexels: 0.72,
  openverse: 0.65,
  peertube: 0.60,
};

/* =========================================================
   Weights (transparent, user-inspectable)
   ========================================================= */

const WEIGHTS = {
  webby: 0.55,   // variant-based semantic score
  bm25:  0.25,   // TF-IDF term frequency
  trust: 0.20,   // source reliability
};

/* =========================================================
   Main rank function
   ========================================================= */

/**
 * Rank items using Webby scorer + BM25 + Trust.
 *
 * @param {Array} items   - already scored by scorer.js (has `_semantic`)
 * @param {string} query  - original user query
 * @returns {Array} items sorted by `_score` desc
 */
export function rank(items, query = '') {
  if (!Array.isArray(items) || items.length === 0) return [];

  // ---- BM25 across all items ----
  const documents = items.map(it =>
    `${it.title || ''} ${it.description || ''} ${(it.tags || []).join(' ')}`
  );
  const queryWords = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const bm25Raw = bm25(documents, queryWords, { k1: 1.3, b: 0.9 });
  const bm25Norm = normalizeBM25(bm25Raw);

  // ---- Compute final score per item ----
  return items
    .map((item, i) => {
      const webby = clamp01(item._semantic || 0);
      const b = bm25Norm[i] || 0;
      const trust = SOURCE_TRUST[item.connector_id] ?? 0.5;

      const score =
        WEIGHTS.webby * webby +
        WEIGHTS.bm25  * b +
        WEIGHTS.trust * trust;

      return {
        ...item,
        _score: score,
        _webby: webby,
        _bm25: b,
        _trust: trust,
      };
    })
    .sort((a, b) => b._score - a._score);
}

/* =========================================================
   Public helpers
   ========================================================= */

export function getSourceTrust(id) {
  return SOURCE_TRUST[id] ?? 0.5;
}

export function getWeights() {
  return { ...WEIGHTS };
}

/* =========================================================
   Internal
   ========================================================= */

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}