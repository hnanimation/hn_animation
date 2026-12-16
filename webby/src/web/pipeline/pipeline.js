// Orchestrator for Phases 3, 5-9
// Called from view.js / search-view.js
import { itemMatchesIntent } from './intent-rules.js';
import { filterByIntents } from './intent-rules.js';
import { tagLanguages } from './language.js';
import { normalizeBatch } from './normalizer.js';
import { classifyBatch } from './classifier.js';
import { scoreBatch as scoreBatchLegacy } from './semantic.js';
import { scoreBatch as scoreBatchVariants } from '../query/scorer.js';
import { deduplicate } from './deduplicator.js';
import { rank } from './ranker.js';

/**
 * Run the full pipeline on raw items.
 *
 * @param {string} query
 * @param {Array}  rawItems  — from connectors
 * @returns {{
 *   query: string,
 *   stats: object,
 *   items: Array
 * }}
 */
export function runPipeline(query, rawItems, options = {}) {
  const q = String(query || '').trim();
  const input = Array.isArray(rawItems) ? rawItems : [];

  const stats = {
    input: input.length,
    normalized: 0,
    deduplicated: 0,
    removed: 0,
    languages: {},
    categories: {},
    intentFiltered: null,      // ← جديد
    intentFallback: false,     // ← جديد
  };

  // Phase 5: Normalize
  let items = normalizeBatch(input);
  stats.normalized = items.length;

  // Phase 3: Tag languages (no filtering)
  items = tagLanguages(items);

  // Phase 7: Classify
  items = classifyBatch(items);

  // Phase 6: Semantic scoring
  if (Array.isArray(options.variants) && options.variants.length > 0) {
    items = scoreBatchVariants(items, options.variants, {
      activeIntents: options.activeIntents,
    });
  } else {
    items = scoreBatchLegacy(q, items);
  }

  // Phase 8: Deduplicate
  const before = items.length;
  items = deduplicate(items);
  stats.deduplicated = items.length;
  stats.removed = before - items.length;

  // Phase 9: Rank (Webby + BM25 + Trust)
  items = rank(items, q);

    // ===== Phase 9.5a: Intent filter =====
  const activeIntents = Array.isArray(options.activeIntents)
    ? options.activeIntents
    : null;

  if (activeIntents && activeIntents.length > 0) {
    // 1) حاول الفلترة بـ _bestVariant.intents (مصدر: dictionary)
    const variantFiltered = items.filter(it => {
      const v = it._bestVariant;
      if (!v || !Array.isArray(v.intents) || v.intents.length === 0) return false;
      return v.intents.some(i => activeIntents.includes(i));
    });

    // 2) فلتر الكلمات المفتاحية (يعمل بدون قاموس)
    // استخدم كل variants كـ queries (لتغطية المرادفات)
const queryVariants = Array.isArray(options.variants)
  ? options.variants.map(v => v.q)
  : [q];

const keywordFiltered = items.filter(it =>
  activeIntents.some(code =>
    queryVariants.some(v =>
      itemMatchesIntent(it, code, v)
    )
  )
);

    // 3) اختر الأفضل:
    let chosen;
    if (keywordFiltered.length >= 3) {
      chosen = keywordFiltered;
      stats.intentSource = 'keywords';
    } else if (variantFiltered.length >= 3) {
      chosen = variantFiltered;
      stats.intentSource = 'variant';
    } else {
      // fallback: دمج
      const merged = Array.from(new Set([...keywordFiltered, ...variantFiltered]));
      chosen = merged.length >= 3 ? merged : items;
      stats.intentSource = merged.length >= 3 ? 'merged' : 'none';
    }

    items = chosen;
    stats.intentFiltered = items.length;
  }

  // ===== Phase 9.5b: Dynamic threshold =====
  const queryWords = (q.match(/\p{L}+/gu) || []).length;
  const baseThreshold = computeThreshold(queryWords);

  let filtered = items.filter(it => (it._semantic || 0) >= baseThreshold);

  if (filtered.length < 5) {
    const lower = Math.max(0.10, baseThreshold * 0.85);
    filtered = items.filter(it => (it._semantic || 0) >= lower);
  }

  items = filtered;

  // Stats
  for (const item of items) {
    stats.languages[item.language] = (stats.languages[item.language] || 0) + 1;
    stats.categories[item.category] = (stats.categories[item.category] || 0) + 1;
  }

  return { query: q, stats, items };
}

/**
 * Debug helper — logs a human-readable report.
 */
export function debugPipeline(query, rawItems, topN = 5) {
  const result = runPipeline(query, rawItems);
  const { stats, items } = result;

  console.log(`%c[Webby Pipeline] "${query}"`, 'color:#4f9dff;font-weight:bold');
  console.log(`  in:        ${stats.input}`);
  console.log(`  unique:    ${stats.deduplicated} (removed ${stats.removed})`);
  console.log(`  languages: ${formatCounts(stats.languages)}`);
  console.log(`  categories:${formatCounts(stats.categories)}`);
  console.log(`  top ${topN}:`);
  items.slice(0, topN).forEach((it, i) => {
    const s = (it._score || 0).toFixed(3);
    const sem = (it._semantic || 0).toFixed(2);
    console.log(`    ${i + 1}. [${s}] sem=${sem} ${it.language}/${it.category} — ${truncate(it.title, 60)}`);
  });

  return result;
}

function formatCounts(obj) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}:${v}`)
    .join(' ');
}

function truncate(s, n) {
  const str = String(s || '');
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

function computeThreshold(wordCount) {
  if (wordCount <= 1) return 0.10;
  if (wordCount === 2) return 0.35;   // من 0.45
  if (wordCount === 3) return 0.25;   // من 0.40
  if (wordCount === 4) return 0.18;   // جديد
  return 0.12;                         // 5+ كلمات
}