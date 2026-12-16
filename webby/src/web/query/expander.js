// src/web/query/expander.js
// Combine parser + transforms + dictionary → expanded query variants.
import { generateVariants, toSingular } from './transforms.js';
import { getDictionary, getWord } from '../dictionaries/loader.js';

/**
 * Expand a parsed query into weighted variants.
 *
 * @param {object} parsed       - output of parseQuery()
 * @param {object} [options]
 * @param {object} [options.dictionary]      - preloaded dict (otherwise fetched)
 * @param {string[]} [options.activeIntents] - if set, only senses with these hints
 * @param {boolean} [options.includeArabic]  - include syn_ar (default false)
 * @param {number} [options.maxVariants]     - cap (default 30)
 * @returns {Promise<{
 *   base: string,
 *   variants: Array<{q: string, w: number, kind: string, source: string, intents: string[]}>,
 *   byIntent: object,
 *   meta: object
 * }>}
 */
export async function expandQuery(parsed, options = {}) {
  const dict = options.dictionary || (await getDictionary());
  const words = dict.words || {};
  const activeIntents = Array.isArray(options.activeIntents)
    ? options.activeIntents
    : null;
  const includeArabic = Boolean(options.includeArabic);
  const maxVariants = Number(options.maxVariants) || 80;

  const seen = new Map();
  const add = (q, w, kind, source, intents) => {
    const clean = String(q || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    const existing = seen.get(key);
    if (existing) {
      if (w > existing.w) {
        existing.w = w;
        existing.kind = kind;
        existing.source = source;
        existing.intents = mergeArrays(existing.intents, intents);
      } else {
        existing.intents = mergeArrays(existing.intents, intents);
      }
      return;
    }
    seen.set(key, {
      q: clean,
      w,
      kind,
      source,
      intents: intents ? intents.slice() : [],
    });
  };

  /* =========================================================
     1) Transform-based variants
     ========================================================= */
  const transformResult = generateVariants(parsed);
  const base = transformResult.base || parsed.original || '';

  for (const v of transformResult.variants) {
    add(v.q, v.w, v.kind, 'transform', []);
  }



  /* =========================================================
     2) Dictionary-based variants
     ========================================================= */
  const allTokens = [
    ...(parsed.tokens || []),
    ...(parsed.and || []),
  ];

  // Standalone phrase words also considered
  const phraseWords = (parsed.phrases || []).flatMap((p) =>
    String(p).split(/\s+/).filter(Boolean)
  );

  // Build lookup list: original tokens + their singular forms
  const lookupSet = new Set([...allTokens, ...phraseWords]);
  for (const t of allTokens) {
    const singular = toSingular(t);
    if (singular && singular !== t) lookupSet.add(singular);
  }
  const tokensToLookup = Array.from(lookupSet);

  const intentCounts = {};

  for (const token of tokensToLookup) {
    const entry = await safeGetWord(token, words);
    if (!entry || !Array.isArray(entry.senses)) continue;

    for (const sense of entry.senses) {
      const hint = sense.hint;
      const conf = clamp01(sense.weight || 0.5);

      // Skip senses not matching activeIntents
      if (activeIntents && hint && !activeIntents.includes(hint)) {
        continue;
      }

      const intentList = hint ? [hint] : [];

      // Track intent counts
      if (hint) {
        intentCounts[hint] = (intentCounts[hint] || 0) + 1;
      }

      // ---- synonyms (English) ----
      const synEn = Array.isArray(sense.syn_en) ? sense.syn_en : [];
      for (const syn of synEn) {
        const cleanSyn = String(syn || '').trim();
        if (!cleanSyn) continue;

        // 2a) Replacement in full query
        if (allTokens.length > 0) {
          const replaced = replaceToken(allTokens, token, cleanSyn);
          if (replaced) {
            add(
              replaced,
              0.70 * conf,
              'syn-replace',
              'dictionary',
              intentList
            );
          }
        }

        // 2b) Standalone synonym — فقط للاستعلامات بكلمة واحدة
        if (allTokens.length <= 1) {
          add(cleanSyn, 0.60 * conf, 'syn-alone', 'dictionary', intentList);
        }
      }

      // ---- related ----
      const related = Array.isArray(sense.related) ? sense.related : [];
      for (const rel of related) {
        const cleanRel = String(rel || '').trim();
        if (!cleanRel) continue;

        // 2c) Replacement in full query (lower weight)
        if (allTokens.length > 0) {
          const replaced = replaceToken(allTokens, token, cleanRel);
          if (replaced) {
            add(
              replaced,
              0.55 * conf,
              'rel-replace',
              'dictionary',
              intentList
            );
          }
        }
      }

      // ---- Arabic synonyms (optional) ----
      if (includeArabic && Array.isArray(sense.syn_ar)) {
        for (const syn of sense.syn_ar) {
          const cleanSyn = String(syn || '').trim();
          if (!cleanSyn) continue;
          add(cleanSyn, 0.55 * conf, 'syn-ar', 'dictionary', intentList);
        }
      }
    }
  }

  /* =========================================================
     3) Finalize: sort, cap, group
     ========================================================= */
  let variants = Array.from(seen.values());

  // Sort by weight desc, original first
  variants.sort((a, b) => b.w - a.w);

  // Cap
  if (variants.length > maxVariants) {
    variants = variants.slice(0, maxVariants);
  }

  // Group by intent (only for dictionary-sourced)
  const byIntent = {};
  for (const v of variants) {
    if (v.source !== 'dictionary' || v.intents.length === 0) continue;
    for (const intent of v.intents) {
      if (!byIntent[intent]) byIntent[intent] = [];
      byIntent[intent].push(v);
    }
  }

  return {
    base,
    variants,
    byIntent,
    meta: {
      total: variants.length,
      fromTransform: variants.filter((v) => v.source === 'transform').length,
      fromDictionary: variants.filter((v) => v.source === 'dictionary').length,
      activeIntents: activeIntents || null,
      intentCounts,
    },
  };
}

/* =========================================================
   Helpers
   ========================================================= */

/**
 * Replace a token in a token array with a new string.
 * The new string may itself contain multiple words.
 */
function replaceToken(tokens, oldToken, newValue) {
  const idx = tokens.findIndex(
    (t) => String(t).toLowerCase() === String(oldToken).toLowerCase()
  );
  if (idx === -1) return null;
  const copy = tokens.slice();
  copy[idx] = newValue;
  return copy.join(' ');
}

async function safeGetWord(token, words) {
  // Fast path: direct key hit
  const t = String(token || '').toLowerCase().trim();
  if (!t) return null;
  if (words[t]) return words[t];

  // Fallback: use loader (handles spellings + normalization)
  try {
    const direct = await getWord(t);
    if (direct) return direct;
  } catch { /* ignore */ }

  // NEW: reverse lookup — find parent word whose syn/related contains t
  const tLower = t.toLowerCase();
  for (const [key, val] of Object.entries(words)) {
    if (!Array.isArray(val.senses)) continue;
    for (const sense of val.senses) {
      const lists = [
        ...(sense.syn_en || []),
        ...(sense.syn_ar || []),
        ...(sense.related || []),
      ].map(s => String(s).toLowerCase().trim());
      if (lists.includes(tLower)) {
        // Return the parent entry (e.g., "cat" for "kitty")
        return val;
      }
    }
  }

  return null;
}

function mergeArrays(a, b) {
  if (!Array.isArray(a)) a = [];
  if (!Array.isArray(b)) b = [];
  const set = new Set([...a, ...b]);
  return Array.from(set);
}

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/* =========================================================
   Debug
   ========================================================= */

export function describeExpansion(result) {
  console.log(
    `%c[Expander] base: "${result.base}" (${result.variants.length} variants)`,
    'color:#4f9dff;font-weight:bold'
  );
  console.log(
    `  transform: ${result.meta.fromTransform}  dictionary: ${result.meta.fromDictionary}`
  );

  for (const v of result.variants) {
    const intentsStr = v.intents.length ? ` [${v.intents.join(',')}]` : '';
    console.log(
      `    ${v.kind.padEnd(14)} w=${v.w.toFixed(2)}  "${v.q}"${intentsStr}`
    );
  }

  const intentKeys = Object.keys(result.byIntent);
  if (intentKeys.length > 0) {
    console.log('  byIntent:');
    for (const k of intentKeys) {
      console.log(`    ${k}: ${result.byIntent[k].length} variants`);
    }
  }
}