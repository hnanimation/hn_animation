import { defineConnector } from '../core/connector.js';
import { createContentItem } from '../core/content-item.js';

const SEARCH_URL =
  'https://collectionapi.metmuseum.org/public/collection/v1.1/search';
const OBJECT_URL =
  'https://collectionapi.metmuseum.org/public/collection/v1/objects';

const OBJECTS_PER_PAGE = 12;
const FETCH_CONCURRENCY = 4;

// Cache objects 10 دقائق — يمنع جلب نفس object في جلسات متعددة
const OBJECT_CACHE = new Map();
const OBJECT_CACHE_TTL = 30 * 60 * 1000;

function cacheGetObject(id) {
  const entry = OBJECT_CACHE.get(id);
  if (!entry) return null;
  if (Date.now() - entry.t > OBJECT_CACHE_TTL) {
    OBJECT_CACHE.delete(id);
    return null;
  }
  return entry.v;
}

function cacheSetObject(id, data) {
  OBJECT_CACHE.set(id, { v: data, t: Date.now() });
}

/* ===== SEARCH_CACHE — يمنع إعادة جلب نفس objectIDs ===== */
const SEARCH_CACHE = new Map();
const SEARCH_CACHE_TTL = 5 * 60 * 1000;

function cacheGetSearch(key) {
  const entry = SEARCH_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.t > SEARCH_CACHE_TTL) {
    SEARCH_CACHE.delete(key);
    return null;
  }
  return entry.v;
}

function cacheSetSearch(key, ids) {
  SEARCH_CACHE.set(key, { v: ids, t: Date.now() });
}

/* ===== Retry on 403 (rate limit transient) ===== */
async function fetchWithRetry(url, signal, maxRetries = 2) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, { signal });
      if (res.ok) return res;
      if (res.status === 429) throw new Error('RATE_LIMIT');
      if (res.status === 403 && attempt < maxRetries) {
        const delay = 1000 * (attempt + 1);
        console.log(`%c[met] 403 attempt ${attempt + 1}/${maxRetries} — retry in ${delay}ms`,
                    'color:#ffb36b');
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      throw new Error(`Met ${res.status}`);
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (attempt < maxRetries &&
          (err.message.includes('403') || err.message.includes('Failed to fetch'))) {
        const delay = 1000 * (attempt + 1);
        console.warn(`[met] network error attempt ${attempt + 1}/${maxRetries} — retry in ${delay}ms`);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
}

function fetchObject(id, parentSignal) {
  const cached = cacheGetObject(id);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve) => {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 6000);

    const onParentAbort = () => ctrl.abort();
    parentSignal?.addEventListener('abort', onParentAbort);

    fetch(`${OBJECT_URL}/${id}`, { signal: ctrl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) cacheSetObject(id, data);
        resolve(data || null);
      })
      .catch(() => resolve(null))
      .finally(() => {
        clearTimeout(timeout);
        parentSignal?.removeEventListener('abort', onParentAbort);
      });
  });
}

async function fetchBatch(ids, signal) {
  const out = [];
  for (let i = 0; i < ids.length; i += FETCH_CONCURRENCY) {
    const chunk = ids.slice(i, i + FETCH_CONCURRENCY);
    const res = await Promise.all(chunk.map((id) => fetchObject(id, signal)));
    out.push(...res);
    // تأخير 100ms بين المجموعات — تخفيف rate limit خفيف
    if (i + FETCH_CONCURRENCY < ids.length) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return out;
}

export default defineConnector({
  id: 'met',
  name: 'Met Museum',
  mediaTypes: ['image'],
  keyRequired: false,
  capabilities: {
    search: true,
    metadata: true,
    thumbnail: true,
    open_original: true
  },
    async count(query, { signal } = {}) {
    const url =
      'https://collectionapi.metmuseum.org/public/collection/v1.1/search' +
      `?q=${encodeURIComponent(query)}` +
      '&hasImages=true' +
      '&limit=1';
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Met ${res.status}`);
    const data = await res.json();
    return data.total || 0;
  },
  
    async search(query, { page = 1, perPage = 20, signal, filter = 'all' } = {}) {
    if (filter === 'video') return [];

    const limit = Math.min(perPage, OBJECTS_PER_PAGE);
    const offset = (page - 1) * limit;

    const cacheKey = `search:${query}:${page}:${limit}`;
    let allIds = cacheGetSearch(cacheKey);

    if (!allIds) {
      if (page > 1) {
        await new Promise(r => setTimeout(r, 1500));
      }

      const searchUrl =
        `${SEARCH_URL}?q=${encodeURIComponent(query)}` +
        `&hasImages=true` +
        `&offset=${offset}` +
        `&limit=${limit}`;

      const searchRes = await fetchWithRetry(searchUrl, signal);
      if (!searchRes.ok) {
        if (searchRes.status === 429) throw new Error('RATE_LIMIT');
        throw new Error(`Met ${searchRes.status}`);
      }

      const searchData = await searchRes.json();
      allIds = Array.isArray(searchData.objectIDs) ? searchData.objectIDs : [];
      cacheSetSearch(cacheKey, allIds);
    }

    if (allIds.length === 0) return [];

    const ids = allIds.slice(0, limit);
    const objects = (await fetchBatch(ids, signal)).filter(Boolean);

    return objects
      .map((obj) => {
        // thumbnail فقط — primaryImage الكامل بطيء جدًا (2-5MB)
        const thumb = obj.primaryImageSmall;
        if (!thumb) return null;

        return createContentItem({
          id: `met-${obj.objectID}`,
          connectorId: 'met',
          type: 'image',
          title: obj.title || '',
          description: [obj.objectDate, obj.medium, obj.department]
            .filter(Boolean)
            .join(' · '),
          creator: {
            name: obj.artistDisplayName || 'Unknown',
            url: ''
          },
          source: {
            platform: 'Met Museum',
            name: 'Met Museum',
            url: 'https://www.metmuseum.org'
          },
          originalUrl:
            obj.objectURL ||
            `https://www.metmuseum.org/art/collection/search/${obj.objectID}`,
          thumbnail: { url: thumb, source: 'external' },
          mediaUrl: '',
          license: obj.isPublicDomain ? 'Public Domain' : null,
          raw: obj
        });
      })
      .filter(Boolean);
  }
});