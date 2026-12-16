// Phase 6: Strict semantic similarity
// Key principle: no query word matched anywhere → score 0 (strict)

const tokenCache = new Map();
const MAX_TOKEN_CACHE = 5000;

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1);
}

export function tokenizeCached(text) {
  const key = String(text || '');
  const hit = tokenCache.get(key);
  if (hit) return hit;

  const tokens = tokenize(key);

  if (tokenCache.size >= MAX_TOKEN_CACHE) {
    const keys = Array.from(tokenCache.keys());
    for (let i = 0; i < keys.length / 2; i++) tokenCache.delete(keys[i]);
  }
  tokenCache.set(key, tokens);
  return tokens;
}

export function jaccardCached(a, b) {
  const A = new Set(tokenizeCached(a));
  const B = new Set(tokenizeCached(b));
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export const jaccard = jaccardCached;

/**
 * Strict semantic score.
 * - All query words in title → 1.0
 * - All query words anywhere → 0.85
 * - No query word matches → 0 (STRICT)
 * - Partial → weighted recall
 */
export function semanticScore(query, item) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return 0;

  const titleText = String(item.title || '').toLowerCase();
  const fullText = `${titleText} ${item.description || ''} ${(item.tags || []).join(' ')}`.toLowerCase();

  const qTokens = tokenizeCached(q);
  if (qTokens.length === 0) return 0;

  const titleSet = new Set(tokenizeCached(titleText));
  const fullSet = new Set(tokenizeCached(fullText));

  // All query words present in title → best
  const allInTitle = qTokens.every(t => titleSet.has(t));
  if (allInTitle) return 1.0;

  // All query words present anywhere → strong
  const allInFull = qTokens.every(t => fullSet.has(t));
  if (allInFull) return 0.85;

  // Partial — count hits
  let titleHits = 0;
  let fullHits = 0;
  for (const t of qTokens) {
    if (titleSet.has(t)) titleHits++;
    if (fullSet.has(t)) fullHits++;
  }

  // STRICT: no query word matched anywhere → 0
  if (fullHits === 0) return 0;

  const titleRecall = titleHits / qTokens.length;
  const fullRecall = fullHits / qTokens.length;

  return Math.min(1, titleRecall * 0.7 + fullRecall * 0.3);
}

export function scoreBatch(query, items) {
  return items.map(item => ({
    ...item,
    _semantic: semanticScore(query, item),
  }));
}