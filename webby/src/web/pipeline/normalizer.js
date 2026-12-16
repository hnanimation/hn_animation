// Phase 5: Normalize raw items to unified comparable fields

export function normalizeItem(item) {
  return {
    ...item,
    title: clean(item.title),
    description: clean(item.description),
    creator_name: clean(item.creator?.name || ''),
    source_name: item.source?.name || item.connector_id || '',
    language: normalizeLang(item.language),
    duration: parseDuration(item.duration),
    published_at: parseDate(item.published_at),
    tags: normalizeTags(item.tags),
    license: normalizeLicense(item.license),
    category: item.category || null,
  };
}

export function normalizeBatch(items) {
  if (!Array.isArray(items)) return [];
  return items.map(normalizeItem);
}

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function normalizeLang(code) {
  if (!code) return 'und';
  const c = String(code).toLowerCase().slice(0, 2);
  return c || 'und';
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return Array.from(new Set(
    tags.map(t => String(t || '').toLowerCase().trim()).filter(Boolean)
  ));
}

function normalizeLicense(lic) {
  if (!lic) return null;
  return String(lic).trim().slice(0, 60);
}

function parseDuration(d) {
  if (d == null) return null;
  if (typeof d === 'number' && isFinite(d) && d > 0) return Math.floor(d);
  const parts = String(d).split(':').map(Number);
  if (parts.some(isNaN)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

function parseDate(d) {
  if (!d) return null;
  const t = Date.parse(d);
  return isNaN(t) ? null : new Date(t).toISOString();
}