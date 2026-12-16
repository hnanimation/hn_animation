// src/web/query/scorer.js
// Score an item against expanded query variants.
// Replaces old semantic.js in the pipeline (which scored against a single query).

const tokenCache = new Map();
const MAX_CACHE = 5000;

/* =========================================================
   Tokenization (cached)
   ========================================================= */

function tokenize(text) {
  const key = String(text || '').toLowerCase();
  const hit = tokenCache.get(key);
  if (hit) return hit;

  const tokens = key
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);

  if (tokenCache.size >= MAX_CACHE) {
    const keys = Array.from(tokenCache.keys());
    for (let i = 0; i < keys.length / 2; i++) tokenCache.delete(keys[i]);
  }

  tokenCache.set(key, tokens);
  return tokens;
}

/* =========================================================
   Score one variant vs one item
   ========================================================= */

function scoreVariant(variantText, item) {
  const vt = tokenize(variantText);
  if (vt.length === 0) return 0;

  const titleText = String(item.title || '').toLowerCase();
  const descText = String(item.description || '').toLowerCase();
  const tagsArr = Array.isArray(item.tags) ? item.tags : [];
  const tagsText = tagsArr.join(' ').toLowerCase();

  const vLower = String(variantText).toLowerCase().trim();

  // 1) Exact phrase substring — differentiate by position + density
  if (titleText.includes(vLower)) {
    const titleLen = tokenize(titleText).length;
    const phraseLen = tokenize(vLower).length;
    const ratio = phraseLen / titleLen;

    // كلما كان العنوان أقرب لطول الجملة → درجة أعلى
    // + مكافأة إن كانت الجملة في البداية
    const startsAtZero = titleText.trim().indexOf(vLower) === 0;
    const startBonus = startsAtZero ? 0.03 : 0;

    return Math.min(1.0, 0.85 + ratio * 0.15 + startBonus);
  }
  if (tagsText.includes(vLower)) {
    const tagsLen = tokenize(tagsText).length;
    const phraseLen = tokenize(vLower).length;
    return Math.min(0.95, 0.80 + (phraseLen / tagsLen) * 0.15);
  }
  if (descText.includes(vLower)) {
    const descLen = tokenize(descText).length;
    const phraseLen = tokenize(vLower).length;
    return Math.min(0.75, 0.55 + (phraseLen / descLen) * 0.20);
  }

  // 2) Token sets
  const titleSet = new Set(tokenize(titleText));
  const tagsSet = new Set(tokenize(tagsText));
  const descSet = new Set(tokenize(descText));

  // Count hits
  let titleHits = 0;
  for (const t of vt) if (titleSet.has(t)) titleHits++;

  // NEW: prefix matching (history ~ historical, nature ~ natural)
  if (titleHits < vt.length) {
    for (const qt of vt) {
      if (qt.length < 4) continue;
      if (titleSet.has(qt)) continue; // already counted
      const prefix = qt.slice(0, 4);
      for (const tt of titleSet) {
        if (tt.startsWith(prefix) && Math.abs(tt.length - qt.length) <= 4) {
          titleHits++;
          break;
        }
      }
    }
  }

  const n = vt.length;
  const allInTitle = titleHits === n;

  // 3) للـ variants متعددة الكلمات: طبق عقوبة الفراغات
  if (n >= 2 && allInTitle) {
    const gapFactor = computeGapFactor(vt, titleText);
    return 0.90 * gapFactor;
  }

  let tagsHits = 0;
  for (const t of vt) if (tagsSet.has(t)) tagsHits++;
  if (tagsHits === n) return 0.85;

  let descHits = 0;
  for (const t of vt) if (descSet.has(t)) descHits++;

  // If any field has all tokens (but non-title)
  const fullHits = Math.max(titleHits, tagsHits, descHits);
  if (fullHits === n) return 0.60;

  if (fullHits === 0) return 0;

  const titleRatio = titleHits / n;
  const tagsRatio = tagsHits / n;
  const descRatio = descHits / n;

  const partial = titleRatio * 0.6 + tagsRatio * 0.25 + descRatio * 0.15;
  return Math.min(0.55, partial);
}

/**
 * فراغات بين كلمات الاستعلام في العنوان.
 * gap=0 (متجاورة) → 1.0
 * gap=1 (كلمة بين) → 0.5
 * gap=2-3 → 0.3
 * gap>3 → 0.15
 */
function computeGapFactor(variantTokens, titleText) {
  const titleTokens = tokenize(titleText);
  const positions = [];

  for (const qt of variantTokens) {
    const idx = titleTokens.indexOf(qt);
    if (idx === -1) return 1.0;
    positions.push(idx);
  }

  if (positions.length < 2) return 1.0;
  positions.sort((a, b) => a - b);

  const span = positions[positions.length - 1] - positions[0];
  const gaps = span - (positions.length - 1);

  // صرامة قصوى: يجب أن تكون الكلمات متجاورة تقريباً
  if (gaps === 0) return 1.00; // "cat girl" بالضبط
  if (gaps === 1) return 0.20; // "cat with girl" → 0.18 في النهاية
  if (gaps === 2) return 0.08; // بعيدة جداً
  return 0.03;                 // شبه مُصفّاة
}

function countInSet(tokens, set) {
  let n = 0;
  for (const t of tokens) if (set.has(t)) n++;
  return n;
}

/* =========================================================
   Score one item vs all variants
   ========================================================= */

/**
 * @param {object} item        - result item from connector
 * @param {Array}  variants    - from expandQuery().variants
 * @param {object} [options]
 * @param {string[]} [options.activeIntents]
 * @returns {{
 *   score: number,
 *   bestVariant: object|null,
 *   matches: Array
 * }}
 */
export function scoreItem(item, variants, options = {}) {
  if (!Array.isArray(variants) || variants.length === 0) {
    return { score: 0, bestVariant: null, matches: [] };
  }

  const activeIntents = Array.isArray(options.activeIntents)
    ? options.activeIntents
    : null;

  let best = 0;
  let bestVariant = null;
  const matches = [];

  for (const v of variants) {
    const sim = scoreVariant(v.q, item);
    if (sim === 0) continue;

    // Intent boost
    let intentBoost = 0;
    if (activeIntents && Array.isArray(v.intents) && v.intents.length > 0) {
      const overlap = v.intents.filter((i) => activeIntents.includes(i)).length;
      if (overlap > 0) {
        intentBoost = 0.1 * (overlap / v.intents.length);
      }
    }

    const contrib = v.w * sim + intentBoost;

    if (contrib >= 0.1) {
      matches.push({
        q: v.q,
        w: v.w,
        sim,
        contrib,
        intents: v.intents || [],
      });
    }

    if (contrib > best) {
      best = contrib;
      bestVariant = v;
    }
  }

  matches.sort((a, b) => b.contrib - a.contrib);

  return {
    score: Math.min(1, best),
    bestVariant: bestVariant
      ? { q: bestVariant.q, w: bestVariant.w, intents: bestVariant.intents }
      : null,
    matches: matches.slice(0, 5),
  };
}

/* =========================================================
   Batch
   ========================================================= */

/**
 * Score a batch. Adds `_semantic` (for pipeline/ranker compatibility),
 * plus `_matches` and `_bestVariant` for UI explanation.
 */
export function scoreBatch(items, variants, options = {}) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    const result = scoreItem(item, variants, options);
    return {
      ...item,
      _semantic: result.score,
      _matches: result.matches,
      _bestVariant: result.bestVariant,
    };
  });
}

/* =========================================================
   Debug
   ========================================================= */

export function describeScore(item) {
  console.log(
    `%c[Scorer] "${truncate(item.title, 50)}" → ${(item._semantic || 0).toFixed(3)}`,
    'color:#4f9dff'
  );
  if (item._bestVariant) {
    console.log(
      `  best: "${item._bestVariant.q}" (w=${item._bestVariant.w})`
    );
  }
  if (Array.isArray(item._matches)) {
    for (const m of item._matches) {
      console.log(
        `    ${m.contrib.toFixed(2)}  "${m.q}"  (sim=${m.sim.toFixed(2)} × w=${m.w})`
      );
    }
  }
}

function truncate(s, n) {
  const str = String(s || '');
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}