// src/web/query/transforms.js
// Deterministic transforms: concat, hyphen, plural, singular, light-stem.
// No dictionary — pure computational rules.

/**
 * Generate query variants from a parsed query.
 *
 * @param {object} parsed  - output of parseQuery()
 * @returns {{
 *   base: string,
 *   variants: Array<{ q: string, w: number, kind: string }>
 * }}
 */
export function generateVariants(parsed) {
  const variants = [];
  const seen = new Set();

  const add = (q, w, kind) => {
    const clean = String(q || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    variants.push({ q: clean, w, kind });
  };

  // ===== Words to transform =====
  // We transform only tokens (not or/and/not/tags).
  // Phrases are treated as multi-word units.
  const tokens = Array.isArray(parsed.tokens) ? parsed.tokens.slice() : [];
  const phrases = Array.isArray(parsed.phrases) ? parsed.phrases.slice() : [];

  // ===== 1) Original =====
  const base = rebuildBase(parsed);
  add(base, 1.00, 'original');

  // ===== NEW: AND-joined variant (cat+girl → "cat girl") =====
  const andTokens = Array.isArray(parsed.and) ? parsed.and : [];
  if (andTokens.length >= 2) {
    add(andTokens.join(' '), 0.98, 'and-joined');
  }

  // ===== 2) All words concatenated (space removed) =====
  // Include AND tokens for concatenation
  const allWords = [
    ...tokens,
    ...andTokens,
    ...phrases.flatMap((p) => p.split(/\s+/).filter(Boolean)),
  ];

  if (allWords.length >= 2) {
    const concat = allWords.join('');
    add(concat, 0.95, 'concat');

    const hyphen = allWords.join('-');
    add(hyphen, 0.95, 'hyphen');

    const underscore = allWords.join('_');
    add(underscore, 0.90, 'underscore');
  }

  // ===== 3) Per-token singular / plural =====
  // Skip if phrases exist (phrases are units)
  if (tokens.length >= 1 && tokens.length <= 5 && phrases.length === 0) {
    const wordsForTransform = tokens.length > 0 ? tokens : andTokens;
    for (let i = 0; i < wordsForTransform.length; i++) {
      const t = wordsForTransform[i];
      const singular = toSingular(t);
      const plural = toPlural(t);

      if (singular !== t) {
        const copy = tokens.slice();
        copy[i] = singular;
        add(copy.join(' '), 0.90, 'singular');

        // ✨ NEW: كلمة واحدة → ولّد concat/hyphen من المفردة
        if (tokens.length === 1 && singular !== t) {
          const sLower = singular.toLowerCase();
          add(sLower, 0.88, 'singular-exact');
          // حاول فصل المفردة إلى كلمتين (catgirls → cat girl)
          const split = splitCompound(sLower);
          if (split) {
            add(split.join(' '), 0.85, 'singular-split');
            add(split.join('-'), 0.83, 'singular-hyphen');
          }
        }
      }

      if (plural !== t) {
        const copy = tokens.slice();
        copy[i] = plural;
        add(copy.join(' '), 0.90, 'plural');
      }
    }
  }

  /**
 * Try to split a compound word into two words (heuristic).
 * "catgirl" → ["cat", "girl"]
 * Returns null if can't split confidently.
 */
function splitCompound(word) {
  if (!word || word.length < 5) return null;
  const w = word.toLowerCase();

  // قائمة كلمات شائعة للفصل
  const COMMON_STARTS = [
    'cat', 'dog', 'sun', 'moon', 'star', 'fire', 'water', 'earth', 'air',
    'sea', 'tree', 'house', 'girl', 'boy', 'man', 'woman', 'baby',
    'rain', 'snow', 'wind', 'cloud', 'book', 'hand', 'head', 'arm',
  ];

  for (const start of COMMON_STARTS) {
    if (w.startsWith(start) && w.length > start.length + 2) {
      const rest = w.slice(start.length);
      if (rest.length >= 3) {
        return [start, rest];
      }
    }
  }
  return null;
}

  // ===== 4) All-singular / all-plural (only if ≤4 tokens) =====
  if (tokens.length >= 1 && tokens.length <= 4 && phrases.length === 0) {
    const allSingular = tokens.map((t) => toSingular(t));
    if (allSingular.join(' ') !== tokens.join(' ')) {
      add(allSingular.join(' '), 0.88, 'singular-all');
    }

    const allPlural = tokens.map((t) => toPlural(t));
    if (allPlural.join(' ') !== tokens.join(' ')) {
      add(allPlural.join(' '), 0.88, 'plural-all');
    }
  }

  // ===== 5) Light stemming per token =====
  if (tokens.length >= 1 && tokens.length <= 4 && phrases.length === 0) {
    const allStemmed = tokens.map((t) => lightStem(t));
    if (allStemmed.join(' ') !== tokens.join(' ')) {
      add(allStemmed.join(' '), 0.85, 'stem-all');
    }

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      const stem = lightStem(t);
      if (stem !== t && stem.length >= 3) {
        const copy = tokens.slice();
        copy[i] = stem;
        add(copy.join(' '), 0.85, 'stem');
      }
    }
  }

  // Cap total variants to avoid combinatorial explosion
  const capped = variants.slice(0, 20);

  return { base, variants: capped };
}

/* =========================================================
   Helpers
   ========================================================= */

/**
 * Build a simple query string from the parsed query.
 * Used as the "base" query sent to sources.
 */
export function rebuildBase(parsed) {
  const parts = [];

  // Phrases first
  for (const p of parsed.phrases || []) {
    parts.push(`"${p}"`);
  }

  // AND tokens
  for (const t of parsed.and || []) {
    parts.push(t);
  }

  // Plain tokens
  for (const t of parsed.tokens || []) {
    parts.push(t);
  }

  // OR tokens
  if (parsed.or && parsed.or.length > 0) {
    parts.push(parsed.or.join(' OR '));
  }

  // NOT
  for (const t of parsed.not || []) {
    parts.push(`-${t}`);
  }

  // Tags
  for (const t of parsed.tags || []) {
    parts.push(`#${t}`);
  }

  return parts.join(' ').trim();
}

/**
 * Singular form of a word (English-only, simple rules).
 * Returns the original if no rule matches.
 */
export function toSingular(word) {
  const w = String(word || '').toLowerCase().trim();
  if (w.length < 3) return w;

  // Irregular / risky words (do not strip)
  const PROTECTED = new Set([
    'shoes', 'toes', 'horses', 'houses', 'clothes',
    'series', 'species', 'news',
    'glasses', 'pants', 'scissors', 'trousers',
  ]);
  if (PROTECTED.has(w)) {
    if (w === 'shoes') return 'shoe';
    if (w === 'toes') return 'toe';
    if (w === 'houses') return 'house';
    if (w === 'horses') return 'horse';
    return w;
  }

  // ies → y  (puppies → puppy)
  if (w.endsWith('ies') && w.length > 3) {
    return w.slice(0, -3) + 'y';
  }

  // es after s/x/z/ch/sh (NOT oes!)
  if (/(ches|shes|sses|xes|zes)$/.test(w)) {
    return w.slice(0, -2);
  }

  // Plural s (but not "ss", "us", "is", "oes")
  if (
    w.endsWith('s') &&
    !w.endsWith('ss') &&
    !w.endsWith('us') &&
    !w.endsWith('is') &&
    !w.endsWith('oes')
  ) {
    return w.slice(0, -1);
  }

  return w;
}

/**
 * Plural form of a word (English-only, simple rules).
 */
export function toPlural(word) {
  const w = String(word || '').toLowerCase().trim();
  if (w.length < 2) return w;

  // Already plural?
  if (w.endsWith('s')) return w;

  // Don't pluralize verbs / gerunds / past tense
  if (w.endsWith('ing') || w.endsWith('ed')) return w;

  // Consonant + y → ies
  if (/[^aeiou]y$/.test(w)) {
    return w.slice(0, -1) + 'ies';
  }

  // s, x, z, ch, sh → es
  if (/(s|x|z|ch|sh)$/.test(w)) {
    return w + 'es';
  }

  // Default: add s
  return w + 's';
}

/**
 * Very light English stemming.
 * Only strips common suffixes if the stem is at least 3 chars.
 * Avoids over-stemming short words.
 */
export function lightStem(word) {
  const w = String(word || '').toLowerCase().trim();
  if (w.length < 5) return w;

  // Don't stem if ends with known non-suffix patterns
  const protectedWords = [
    'ring', 'king', 'bring', 'sing', 'thing', 'sting', 'spring',
    'string', 'swing', 'cling', 'fling', 'sling', 'wring',
    'being', 'seeing', 'fleeing', 'freeing',
  ];
  if (protectedWords.includes(w)) return w;

  let s = w;

  // -ing  (running → run, painting → paint)
  if (s.endsWith('ing') && s.length > 5) {
    s = s.slice(0, -3);
    // Double consonant at end → single (runn → run)
    if (/([b-df-hj-np-tv-z])\1$/.test(s)) {
      s = s.slice(0, -1);
    }
    // Silence 'e' restored: "mak" → "make" (too risky, skip)
    if (s.length >= 3) return s;
    return w;
  }

  // -ed  (painted → paint, walked → walk)
  if (s.endsWith('ed') && s.length > 4) {
    s = s.slice(0, -2);
    if (/([b-df-hj-np-tv-z])\1$/.test(s)) {
      s = s.slice(0, -1);
    }
    if (s.length >= 3) return s;
    return w;
  }

  // -ly  (quickly → quick)
  if (s.endsWith('ly') && s.length > 5) {
    s = s.slice(0, -2);
    if (s.length >= 3) return s;
    return w;
  }

  // -ies handled by singular
  // -est (superlative)  (fastest → fast)
  if (s.endsWith('est') && s.length > 5) {
    s = s.slice(0, -3);
    if (s.length >= 3) return s;
    return w;
  }

  // -er (comparative)  (faster → fast)
  if (s.endsWith('er') && s.length > 5) {
    s = s.slice(0, -2);
    if (s.length >= 3) return s;
    return w;
  }

  return w;
}

/**
 * Debug: print all variants as a readable table.
 */
export function describeVariants(result) {
  if (typeof console === 'undefined') return;
  console.log(`%c[Variants] base: "${result.base}"`, 'color:#4f9dff');
  for (const v of result.variants) {
    console.log(
      `  ${v.kind.padEnd(12)} w=${v.w.toFixed(2)}  "${v.q}"`
    );
  }
}