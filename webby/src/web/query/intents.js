// src/web/query/intents.js
// Intent detection for query tokens.
// 37 intent types, grouped in 7 categories.

/* =========================================================
   Intent types — 37
   ========================================================= */

export const INTENT_TYPES = {
  // ===== أ) كيانات بشرية (7) =====
  person_name:       { group: 'human',    label_ar: 'اسم شخص',        label_en: 'Person name' },
  historical_figure: { group: 'human',    label_ar: 'شخصية تاريخية',  label_en: 'Historical figure' },
  artist:            { group: 'human',    label_ar: 'فنان',           label_en: 'Artist' },
  author:            { group: 'human',    label_ar: 'مؤلف',           label_en: 'Author' },
  director:          { group: 'human',    label_ar: 'مخرج',           label_en: 'Director' },
  character:         { group: 'human',    label_ar: 'شخصية خيالية',   label_en: 'Character' },
  character_type:    { group: 'human',    label_ar: 'نمط شخصية',      label_en: 'Character type' },

  // ===== ب) منظمات (5) =====
  organization:      { group: 'org',      label_ar: 'منظمة',          label_en: 'Organization' },
  studio:            { group: 'org',      label_ar: 'استوديو',        label_en: 'Studio' },
  publisher:         { group: 'org',      label_ar: 'ناشر',           label_en: 'Publisher' },
  platform:          { group: 'org',      label_ar: 'منصة',           label_en: 'Platform' },
  brand:             { group: 'org',      label_ar: 'ماركة',          label_en: 'Brand' },

  // ===== ج) أماكن وزمان (4) =====
  place:             { group: 'place',    label_ar: 'مكان',           label_en: 'Place' },
  period:            { group: 'place',    label_ar: 'حقبة زمنية',     label_en: 'Period' },
  culture:           { group: 'place',    label_ar: 'ثقافة/حضارة',    label_en: 'Culture' },
  event:             { group: 'place',    label_ar: 'حدث',            label_en: 'Event' },

  // ===== د) أعمال فنية (5) =====
  work:              { group: 'work',     label_ar: 'عمل فني',        label_en: 'Work' },
  franchise:         { group: 'work',     label_ar: 'سلسلة أعمال',    label_en: 'Franchise' },
  medium:            { group: 'work',     label_ar: 'وسيط فني',       label_en: 'Medium' },
  genre:             { group: 'work',     label_ar: 'نوع فني',        label_en: 'Genre' },
  product:           { group: 'work',     label_ar: 'منتج',           label_en: 'Product' },

  // ===== هـ) مصطلحات فنية (8) =====
  concept:           { group: 'term',     label_ar: 'مفهوم',          label_en: 'Concept' },
  art_term:          { group: 'term',     label_ar: 'مصطلح فني',      label_en: 'Art term' },
  technique:         { group: 'term',     label_ar: 'تقنية',          label_en: 'Technique' },
  style:             { group: 'term',     label_ar: 'نمط',            label_en: 'Style' },
  tool:              { group: 'term',     label_ar: 'أداة',           label_en: 'Tool' },
  material:          { group: 'term',     label_ar: 'مادة',           label_en: 'Material' },
  color:             { group: 'term',     label_ar: 'لون',            label_en: 'Color' },
  trope:             { group: 'term',     label_ar: 'كليشيه',         label_en: 'Trope' },

  // ===== و) كائنات (7) =====
  species:           { group: 'being',    label_ar: 'نوع/فصيلة',      label_en: 'Species' },
  creature:          { group: 'being',    label_ar: 'مخلوق',          label_en: 'Creature' },
  deity:             { group: 'being',    label_ar: 'إله/إلهة',       label_en: 'Deity' },
  mythology:         { group: 'being',    label_ar: 'أسطورة',         label_en: 'Mythology' },
  plant:             { group: 'being',    label_ar: 'نبات',           label_en: 'Plant' },
  animal:            { group: 'being',    label_ar: 'حيوان',          label_en: 'Animal' },
  item:              { group: 'being',    label_ar: 'غرض',            label_en: 'Item' },

  // ===== ز) متنوع (1) =====
  emotion:           { group: 'misc',     label_ar: 'عاطفة',          label_en: 'Emotion' },
};

/* =========================================================
   Label helpers
   ========================================================= */

export function getIntentLabel(code, lang = 'ar') {
  const def = INTENT_TYPES[code];
  if (!def) return code;
  return lang === 'ar' ? def.label_ar : def.label_en;
}

export function getIntentGroup(code) {
  const def = INTENT_TYPES[code];
  return def ? def.group : null;
}

export function getAllIntentCodes() {
  return Object.keys(INTENT_TYPES);
}

/* =========================================================
   Detection
   ========================================================= */

/**
 * Detect likely intents for a single token.
 *
 * @param {string} token
 * @param {object} dictionaryWords  - dictionary.words from general.json
 * @returns {Array<{ intent: string, confidence: number, source: string }>}
 */
export function detectIntentsForToken(token, dictionaryWords = {}) {
  const t = String(token || '').toLowerCase().trim();
  if (!t) return [];

  const results = [];

  // ===== 1) Dictionary-based (direct key) =====
  const entry = dictionaryWords[t];
  if (entry && Array.isArray(entry.senses)) {
    const seen = new Set();
    for (const sense of entry.senses) {
      const hint = sense.hint;
      if (!hint || seen.has(hint)) continue;
      seen.add(hint);
      const conf = clamp01(sense.weight || 0.5);
      results.push({ intent: hint, confidence: conf, source: 'dictionary' });
    }
  }

  // ===== 2) Normalized key check (e.g., "cat girl" → "catgirl") =====
  if (results.length === 0) {
    const normalized = t.replace(/\s+/g, '');
    for (const [key, val] of Object.entries(dictionaryWords)) {
      const keyNorm = key.replace(/\s+/g, '');
      if (keyNorm !== normalized) continue;
      if (!Array.isArray(val.senses)) continue;
      const seen = new Set();
      for (const sense of val.senses) {
        if (!sense.hint || seen.has(sense.hint)) continue;
        seen.add(sense.hint);
        results.push({
          intent: sense.hint,
          confidence: clamp01(sense.weight || 0.5) * 0.9,
          source: 'dictionary-normalized',
        });
      }
      break;
    }
  }

  // ===== 3) Reverse lookup — search in syn_en, syn_ar, related =====
  if (results.length === 0) {
    const tLower = t.toLowerCase();
    for (const [, val] of Object.entries(dictionaryWords)) {
      if (!Array.isArray(val.senses)) continue;
      for (const sense of val.senses) {
        const lists = [
          ...(sense.syn_en || []),
          ...(sense.syn_ar || []),
          ...(sense.related || []),
        ].map((s) => String(s).toLowerCase().trim());

        if (!lists.includes(tLower)) continue;

        const isDirect = (sense.syn_en || []).some(
          (s) => String(s).toLowerCase() === tLower
        );
        const weight = isDirect ? 0.6 : 0.4;
        const hint = sense.hint;
        if (!hint) continue;

        if (!results.some((r) => r.intent === hint)) {
          results.push({
            intent: hint,
            confidence: clamp01((sense.weight || 0.5) * weight),
            source: 'dictionary-reverse',
          });
        }
      }
    }
  }

  // ===== 4) Structural heuristics =====
  if (results.length === 0) {
    const heuristics = applyHeuristics(token);
    results.push(...heuristics);
  }

  results.sort((a, b) => b.confidence - a.confidence);
  return results;
}

/**
 * Detect intents for the whole parsed query.
 */
export function detectIntentsForParsed(parsed, dictionaryWords = {}) {
  const allTokens = [
    ...(parsed.tokens || []),
    ...(parsed.and || []),
    ...(parsed.or || []),
  ];

  const perToken = {};
  const combined = {};

  for (const token of allTokens) {
    const intents = detectIntentsForToken(token, dictionaryWords);
    perToken[token] = intents;
    for (const it of intents) {
      const cur = combined[it.intent];
      if (!cur || it.confidence > cur.confidence) {
        combined[it.intent] = {
          intent: it.intent,
          confidence: it.confidence,
          source: it.source,
        };
      }
    }
  }

  const merged = Object.values(combined).sort(
    (a, b) => b.confidence - a.confidence
  );

  return { perToken, combined: merged };
}

/**
 * Return intents grouped by category (for the dropdown UI).
 */
export function groupIntentsByGroup(intents) {
  const groups = {};
  for (const it of intents) {
    const g = getIntentGroup(it.intent) || 'misc';
    if (!groups[g]) groups[g] = [];
    groups[g].push(it);
  }
  return groups;
}

/* =========================================================
   Structural heuristics
   ========================================================= */

function applyHeuristics(rawToken) {
  const results = [];
  const t = String(rawToken || '');
  const lower = t.toLowerCase().trim();

  if (!lower) return results;

  if (t.startsWith('#')) {
    results.push({ intent: 'concept', confidence: 0.5, source: 'heuristic' });
    return results;
  }

  if (/\d$/.test(lower)) {
    results.push({ intent: 'franchise', confidence: 0.4, source: 'heuristic' });
  }

  if (/^[A-Z][a-z]+[A-Z]/.test(t) || /^[A-Z]{3,}$/.test(t)) {
    results.push({ intent: 'brand', confidence: 0.45, source: 'heuristic' });
  }

  if (t.startsWith('@')) {
    results.push({ intent: 'person_name', confidence: 0.8, source: 'heuristic' });
  }

  if (lower.length <= 2) {
    results.push({ intent: 'concept', confidence: 0.3, source: 'heuristic' });
  }

  if (results.length === 0) {
    results.push({ intent: 'concept', confidence: 0.2, source: 'heuristic' });
  }

  return results;
}

/* =========================================================
   Utilities
   ========================================================= */

function clamp01(x) {
  const n = Number(x);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * Debug: describe intents in a readable way.
 */
export function describeIntents(result) {
  const { combined } = result;
  if (!combined || combined.length === 0) {
    console.log('[Intents] none');
    return;
  }
  console.log('%c[Intents]', 'color:#4f9dff');
  for (const it of combined) {
    const label = getIntentLabel(it.intent, 'ar');
    console.log(
      `  ${it.intent.padEnd(20)} ${it.confidence.toFixed(2)}  ${label}  [${it.source}]`
    );
  }
}