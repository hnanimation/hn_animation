// src/web/pipeline/bm25.js
// Manual BM25 implementation — no dependencies.
// Used as a secondary ranking signal in the pipeline.

export function bm25(documents, query, options = {}) {
  const k1 = options.k1 ?? 1.3;
  const b = options.b ?? 0.9;

  const N = documents.length;
  if (N === 0) return [];

  const tokenize = (s) =>
    String(s).toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .split(/\s+/)
      .filter(w => w.length > 1);

  const docTokens = documents.map(tokenize);
  const docLens = docTokens.map(t => t.length);
  const avgdl = docLens.reduce((a, x) => a + x, 0) / N || 1;

  const queryTokens = Array.isArray(query) ? query : tokenize(query);
  if (queryTokens.length === 0) return new Array(N).fill(0);

  // Document frequency per query token
  const df = {};
  for (const qt of queryTokens) {
    df[qt] = 0;
    for (const dt of docTokens) if (dt.includes(qt)) df[qt]++;
  }

  // IDF (smoothed)
  const idf = {};
  for (const qt of queryTokens) {
    idf[qt] = Math.log(1 + (N - df[qt] + 0.5) / (df[qt] + 0.5));
  }

  // Score
  const scores = new Array(N).fill(0);
  for (let i = 0; i < N; i++) {
    const dt = docTokens[i];
    const dl = docLens[i];
    const tf = {};
    for (const t of dt) tf[t] = (tf[t] || 0) + 1;

    let score = 0;
    for (const qt of queryTokens) {
      const f = tf[qt] || 0;
      if (f === 0) continue;
      const num = f * (k1 + 1);
      const denom = f + k1 * (1 - b + b * (dl / avgdl));
      score += idf[qt] * (num / denom);
    }
    scores[i] = score;
  }
  return scores;
}

/**
 * Normalize scores to 0..1 range.
 */
export function normalizeBM25(scores) {
  const max = Math.max(...scores);
  if (!max || !isFinite(max)) return scores.map(() => 0);
  return scores.map(s => s / max);
}