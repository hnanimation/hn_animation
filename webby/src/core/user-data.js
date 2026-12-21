const STORAGE_KEY = 'webby_user_data_v1';

const DEFAULT_DATA = {
  version: 1,
  exported_at: null,
  bookmarks: [],
  subscriptions: [],
  api_keys: {},
  source_filters: {},
  preferences: {
    language: 'ar',
    theme: 'dark',
    preview_size: 'desktop'
  },
  communities: [],
  blocked_sources: [],
  history: [],
  search_history: [],
  search_history_web: [],
  seen_items: [],
  seen_by_source: {},
};

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_DATA);
    const data = JSON.parse(raw);
    return { ...structuredClone(DEFAULT_DATA), ...data };
  } catch (err) {
    console.warn('[Webby] failed to load user data:', err);
    return structuredClone(DEFAULT_DATA);
  }
}

function save(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (err) {
    console.error('[Webby] failed to save user data:', err);
    return false;
  }
}

export function getUserData() {
  return load();
}

// A transfer must never replace an unreadable profile with defaults.
export function readPersonalData() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === null) return structuredClone(DEFAULT_DATA);
  let data;
  try { data = JSON.parse(raw); } catch {}
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      (data.version !== undefined && data.version !== 1)) {
    throw new Error('تعذّر قراءة بياناتك الحالية. لم تتغيّر البصمة.');
  }
  return { ...structuredClone(DEFAULT_DATA), ...data };
}

// An id belongs to a publication, including its hosting path.
export function libraryKey(item) {
  if (item.type === 'wddp-post') return JSON.stringify([item.type, item.source, item.id]);
  if (item.type === 'wddp-publisher') return JSON.stringify([item.type, item.url, item.publisher]);
  return item.url || item.id;
}

export function writePersonalList(key, change) {
  const data = readPersonalData();
  if (!['bookmarks', 'subscriptions'].includes(key) || !Array.isArray(data[key])) {
    throw new Error('تعذّرت قراءة القائمة. لم تتغيّر بياناتك.');
  }
  data[key] = change(data[key]);
  if (!save(data)) throw new Error('تعذّر الحفظ. تحقّق من المساحة المتاحة في المتصفح.');
  window.dispatchEvent(new CustomEvent('webby:library-changed', { detail: key }));
}

function refreshPersonalLists() {
  for (const detail of ['bookmarks', 'subscriptions']) {
    window.dispatchEvent(new CustomEvent('webby:library-changed', { detail }));
  }
}

export function commitPersonalData(merge, pin) {
  const previous = localStorage.getItem(STORAGE_KEY);
  const data = merge(readPersonalData(), MAX_HISTORY, MAX_SEEN);
  if (!save(data)) throw new Error('تعذّر حفظ البصمة. تحقّق من المساحة المتاحة في المتصفح.');
  try {
    pin();
  } catch (error) {
    if (previous === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, previous);
    throw error;
  }
  _invalidateSeenCache();
  refreshPersonalLists();
}

export function updateUserData(patch) {
  const data = load();
  const merged = { ...data, ...patch };
  save(merged);
  return merged;
}

export function setPreference(key, value) {
  const data = load();
  data.preferences[key] = value;
  save(data);
  return data.preferences;
}

export function getPreference(key, fallback = null) {
  const data = load();
  return data.preferences[key] ?? fallback;
}

export function clearUserData() {
  localStorage.removeItem(STORAGE_KEY);
  return structuredClone(DEFAULT_DATA);
}

/* ============ Search History ============ */

const MAX_HISTORY = 30;

export function getSearchHistory(scope = 'default') {
  const data = load();
  const key = scope === 'web' ? 'search_history_web' : 'search_history';
  return Array.isArray(data[key]) ? data[key] : [];
}

export function addSearchHistory(query, scope = 'default') {
  const q = String(query || '').trim();
  if (!q || q.length < 2) return getSearchHistory(scope);

  const data = load();
  const key = scope === 'web' ? 'search_history_web' : 'search_history';
  let list = Array.isArray(data[key]) ? data[key] : [];

  list = list.filter((item) => item.toLowerCase() !== q.toLowerCase());
  list.unshift(q);

  if (list.length > MAX_HISTORY) list = list.slice(0, MAX_HISTORY);

  data[key] = list;
  save(data);
  return list;
}

export function removeSearchHistory(query, scope = 'default') {
  const q = String(query || '').trim();
  const data = load();
  const key = scope === 'web' ? 'search_history_web' : 'search_history';
  let list = Array.isArray(data[key]) ? data[key] : [];
  list = list.filter((item) => item.toLowerCase() !== q.toLowerCase());  // ✅ case-insensitive
  data[key] = list;
  save(data);
  return list;
}

export function clearSearchHistory(scope = 'default') {
  const data = load();
  const key = scope === 'web' ? 'search_history_web' : 'search_history';
  data[key] = [];
  save(data);
  return [];
}

/* ============ Seen Items (Discovery History) ============ */

const MAX_SEEN = 5000;

export function getSeenItems() {
  const data = load();
  return Array.isArray(data.seen_items) ? data.seen_items : [];
}

export function isSeen(id) {
  if (!id) return false;
  return _getSeenSet().has(String(id));
}

export function markAsSeen(id) {
  const s = String(id || '').trim();
  if (!s) return;
  const data = load();
  let list = Array.isArray(data.seen_items) ? data.seen_items : [];
  if (list.includes(s)) return;
  list.push(s);
  if (list.length > MAX_SEEN) list = list.slice(-MAX_SEEN);
  data.seen_items = list;
  save(data);
  _invalidateSeenCache();
}

export function markManyAsSeen(ids) {
  const data = load();
  let list = Array.isArray(data.seen_items) ? data.seen_items : [];
  const set = new Set(list);

  ids.forEach((id) => {
    const s = String(id || '').trim();
    if (s && !set.has(s)) {
      set.add(s);
      list.push(s);
    }
  });

  if (list.length > MAX_SEEN) list = list.slice(-MAX_SEEN);
  data.seen_items = list;
  save(data);
}

export function clearSeenItems() {
  const data = load();
  data.seen_items = [];
  data.seen_by_source = {};
  save(data);
  _invalidateSeenCache();
}

/* ============ Multi-Criteria Novelty Matching ============ */

let _seenCache = null;

function _invalidateSeenCache() {
  _seenCache = null;
}

function _getSeenSet() {
  if (!_seenCache) {
    const data = load();
    const arr = Array.isArray(data.seen_items) ? data.seen_items : [];
    _seenCache = new Set(arr.filter(k => !String(k).startsWith('t:')));
  }
  return _seenCache;
}

export function normalizeForMatch(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim();
}

export function itemSeen(item) {
  if (!item) return false;
  const seen = _getSeenSet();
  if (item.id && seen.has(String(item.id))) return true;
  if (item.original_url && seen.has('url:' + item.original_url)) return true;
  if (item.title && item.connector_id) {
    const norm = normalizeForMatch(item.title);
    if (norm && norm.length >= 12 && norm.includes(' ') && seen.has('ts:' + item.connector_id + ':' + norm)) return true;
  }
  return false;
}

export function markItemSeen(item) {
  if (!item) return;
  const data = load();
  let list = Array.isArray(data.seen_items) ? data.seen_items : [];
  const set = new Set(list);
  let changed = false;
  const add = (key) => {
    if (key && !set.has(key)) { set.add(key); list.push(key); changed = true; }
  };
  if (item.id) add(String(item.id));
  if (item.original_url) add('url:' + item.original_url);
  if (item.title && item.connector_id) {
    const norm = normalizeForMatch(item.title);
    if (norm && norm.length >= 12 && norm.includes(' ')) add('ts:' + item.connector_id + ':' + norm);
  }
  if (!changed) return;
  if (list.length > MAX_SEEN) list = list.slice(-MAX_SEEN);
  data.seen_items = list;
  if (item.connector_id) {
    if (!data.seen_by_source) data.seen_by_source = {};
    const src = data.seen_by_source[item.connector_id] || [];
    if (item.id && !src.includes(String(item.id))) {
      src.push(String(item.id));
      if (src.length > 2000) src.splice(0, src.length - 2000);
      data.seen_by_source[item.connector_id] = src;
    }
  }
  save(data);
  _invalidateSeenCache();
}

export function clearSeenForSource(sourceId) {
  const data = load();
  const ids = (data.seen_by_source?.[sourceId]) || [];
  if (ids.length === 0) return data.seen_items || [];
  const idSet = new Set(ids);
  data.seen_items = (data.seen_items || []).filter(entry => !idSet.has(entry));
  delete data.seen_by_source[sourceId];
  save(data);
  _invalidateSeenCache();
  return data.seen_items;
}

export function clearAllSeen() {
  return clearSeenItems();
}

export function getSeenBySource() {
  const data = load();
  return data.seen_by_source || {};
}

export function exportUserData() {
  const data = load();
  return {
    ...data,
    exported_at: new Date().toISOString(),
    generator: 'Webby',
    generator_version: '1.0'
  };
}

export function importUserData(syncData, { merge = true } = {}) {
  if (!syncData || typeof syncData !== 'object') {
    throw new Error('ملف Sync غير صالح.');
  }
  if (!syncData.version) {
    throw new Error('الملف لا يحتوي على رقم إصدار.');
  }
  if (syncData.version > 1) {
    throw new Error(`إصدار الملف (${syncData.version}) غير مدعوم.`);
  }

  if (!merge) {
    if (save({ ...structuredClone(DEFAULT_DATA), ...syncData })) refreshPersonalLists();
    return load();
  }

  const current = load();
  const merged = {
    ...current,
    version: Math.max(current.version || 1, syncData.version || 1),
    exported_at: syncData.exported_at || current.exported_at,
    bookmarks: mergeByUrl(current.bookmarks || [], syncData.bookmarks || []),
    subscriptions: mergeByUrl(
      current.subscriptions || [],
      syncData.subscriptions || []
    ),
    api_keys: {
      ...current.api_keys,
      ...(syncData.api_keys || {})
    },
    source_filters: {
      ...(current.source_filters || {}),
      ...(syncData.source_filters || {})
    },
    preferences: {
      ...current.preferences,
      ...(syncData.preferences || {})
    },
    communities: mergeByUrl(current.communities || [], syncData.communities || []),
    blocked_sources: dedupe([
      ...(current.blocked_sources || []),
      ...(syncData.blocked_sources || [])
    ]),
    history: mergeByTime(current.history || [], syncData.history || []),
    search_history: dedupe([
      ...(current.search_history || []),
      ...(syncData.search_history || [])
    ]),
    search_history_web: dedupe([
      ...(current.search_history_web || []),
      ...(syncData.search_history_web || [])
    ]),
    seen_items: dedupe([
      ...(current.seen_items || []),
      ...(syncData.seen_items || [])
    ])
  };

  if (save(merged)) refreshPersonalLists();
  return merged;
}

function mergeByUrl(a = [], b = []) {
  const map = new Map();
  [...a, ...b].forEach((item) => {
    if (!item) return;
    const key = libraryKey(item);
    if (!key) return;
    map.set(key, { ...map.get(key), ...item });
  });
  return Array.from(map.values());
}

function mergeByTime(a = [], b = []) {
  const all = [...a, ...b];
  all.sort((x, y) => {
    const tx = new Date(x.timestamp || 0).getTime();
    const ty = new Date(y.timestamp || 0).getTime();
    return ty - tx;
  });
  return all.slice(0, 1000);
}

function dedupe(arr) {
  return Array.from(new Set(arr));
}
/* ============ Source Filters ============ */

export function getSourceFilters() {
  const data = load();
  return data.source_filters || {};
}

export function isSourceEnabled(sourceId) {
  const filters = getSourceFilters();
  return filters[sourceId] !== false;
}

export function setSourceEnabled(sourceId, enabled) {
  const data = load();
  if (!data.source_filters) data.source_filters = {};

  if (enabled) delete data.source_filters[sourceId];
  else data.source_filters[sourceId] = false;

  save(data);
  return data.source_filters;
}

export function setAllSourcesEnabled(sourceIds, enabled) {
  const data = load();
  if (!data.source_filters) data.source_filters = {};

  sourceIds.forEach((id) => {
    if (enabled) delete data.source_filters[id];
    else data.source_filters[id] = false;
  });

  save(data);
  return data.source_filters;
}
