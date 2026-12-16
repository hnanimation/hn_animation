// Phase 8: Fast deduplication with cheap pre-checks

import { jaccardCached } from './semantic.js';

const TITLE_DUPE_THRESHOLD = 0.85;
const DESC_DUPE_THRESHOLD = 0.75;
const SAME_SOURCE_TITLE_THRESHOLD = 1.0;

export function deduplicate(items) {
  const kept = [];
  const seenUrls = new Set();
  const titleIndex = new Map();

  for (const item of items) {
    // 1) نفس الرابط بالضبط
    if (item.original_url && seenUrls.has(item.original_url)) continue;
    if (item.original_url) seenUrls.add(item.original_url);

    const titleKey = String(item.title || '').toLowerCase().trim();

    // 2) فحص رخيص: نفس العنوان + نفس المصدر → تجاهل فوري
    if (titleKey) {
      const same = titleIndex.get(titleKey);
      if (same && same.some(x => x.connector_id === item.connector_id)) {
        continue;
      }
    }

    // 3) jaccard فقط عند الضرورة
    let isDupe = false;
    for (const existing of kept) {
      if (existing.connector_id === item.connector_id) {
        if (jaccardCached(existing.title, item.title) > SAME_SOURCE_TITLE_THRESHOLD) {
          isDupe = true;
          break;
        }
      } else {
        const titleSim = jaccardCached(existing.title, item.title);
        if (titleSim > TITLE_DUPE_THRESHOLD) {
          const descSim = jaccardCached(existing.description, item.description);
          if (descSim > DESC_DUPE_THRESHOLD) {
            isDupe = true;
            break;
          }
        }
      }
    }

    if (isDupe) continue;

    kept.push(item);
    if (titleKey) {
      if (!titleIndex.has(titleKey)) titleIndex.set(titleKey, []);
      titleIndex.get(titleKey).push(item);
    }
  }

  return kept;
}

export function groupRelated(items) {
  const groups = [];
  for (const item of items) {
    let placed = false;
    for (const g of groups) {
      if (jaccardCached(g.representative.title, item.title) > 0.5) {
        g.items.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) groups.push({ representative: item, items: [item] });
  }
  return groups;
}