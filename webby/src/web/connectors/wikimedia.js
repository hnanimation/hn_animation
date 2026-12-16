// src/web/connectors/wikimedia.js
// Wikimedia Commons connector with category enrichment.

import { defineConnector } from '../core/connector.js';
import { createContentItem } from '../core/content-item.js';

/* =========================================================
   Constants
   ========================================================= */

const API = 'https://commons.wikimedia.org/w/api.php';

const CATEGORY_CACHE = new Map();       // query → [{title, score}]
const CATEGORY_FILES_CACHE = new Map(); // catTitle → [items]
const CACHE_TTL = 10 * 60 * 1000;       // 10 min

function cacheGet(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() - entry.t > CACHE_TTL) {
    map.delete(key);
    return null;
  }
  return entry.v;
}

function cacheSet(map, key, value) {
  map.set(key, { v: value, t: Date.now() });
}

/* =========================================================
   Helpers
   ========================================================= */

function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, '').trim();
}

function isVideoFile(title, mime) {
  const t = String(title || '').toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('video/')) return true;
  if (/\.(webm|ogv|ogg|mp4|mov)$/i.test(t)) return true;
  return false;
}

function pickVideoUrl(info) {
  if (Array.isArray(info.derivatives)) {
    const webm = info.derivatives.find(d => d.type === 'video/webm' && d.src);
    if (webm) return { url: webm.src, playable: true };
    const mp4 = info.derivatives.find(d => d.type === 'video/mp4' && d.src);
    if (mp4) return { url: mp4.src, playable: true };
  }
  if (info.url) return { url: info.url, playable: false };
  return null;
}

/**
 * Filter + score a category by how well it matches the query.
 * Returns 0..1 (fraction of query words found in category name).
 */
function scoreCategoryName(catTitle, query) {
  const q = String(query || '').toLowerCase().trim();
  if (!q) return 0;
  const words = q.split(/\s+/).filter(w => w.length > 1);
  if (words.length === 0) return 0;

  const ct = String(catTitle || '').toLowerCase().replace(/^category:/, '');
  let hits = 0;
  for (const w of words) {
    if (ct.includes(w)) hits++;
  }
  return hits / words.length;
}

/* =========================================================
   API calls
   ========================================================= */

async function textSearch(query, { page, perPage, signal, filter }) {
  const searchTerm = filter === 'video' ? `${query} filetype:video` : query;
  const offset = (page - 1) * perPage;

  const url = API +
    '?action=query' +
    '&generator=search' +
    `&gsrsearch=${encodeURIComponent(searchTerm)}` +
    '&gsrnamespace=6' +
    `&gsroffset=${offset}` +
    `&gsrlimit=${perPage}` +
    '&prop=imageinfo' +
    '&iiprop=url|mime|extmetadata|derivatives' +
    '&iiurlwidth=400' +
    '&format=json' +
    '&origin=*';

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Wikimedia ${res.status}`);
  const data = await res.json();
  const pages = data.query?.pages;
  if (!pages) return [];
  return Object.values(pages);
}

async function probeCategories(query, signal) {
  const key = `probe:${query.toLowerCase()}`;
  const cached = cacheGet(CATEGORY_CACHE, key);
  if (cached) return cached;

  const url = API +
    '?action=query' +
    '&list=search' +
    `&srsearch=${encodeURIComponent(query)}` +
    '&srnamespace=14' +           // Category namespace
    '&srlimit=10' +
    '&format=json' +
    '&origin=*';

  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const list = data.query?.search || [];

    // Filter + score
    const scored = list
      .map(c => ({
        title: c.title,
        score: scoreCategoryName(c.title, query),
      }))
      .filter(c => c.score >= 0.5)       // عتبة: على الأقل نصف الكلمات
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);                       // حد أقصى 3 فئات

    cacheSet(CATEGORY_CACHE, key, scored);
    return scored;
  } catch {
    return [];
  }
}

async function categoryFiles(catTitle, { signal, limit = 8, filter }) {
  const key = `files:${catTitle}:${limit}`;
  const cached = cacheGet(CATEGORY_FILES_CACHE, key);
  if (cached) return cached;

  // 1) Get file titles in category
  const listUrl = API +
    '?action=query' +
    '&list=categorymembers' +
    `&cmtitle=${encodeURIComponent(catTitle)}` +
    '&cmtype=file' +
    `&cmlimit=${limit}` +
    '&format=json' +
    '&origin=*';

  let titles = [];
  try {
    const res = await fetch(listUrl, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    titles = (data.query?.categorymembers || []).map(m => m.title);
  } catch {
    return [];
  }

  if (titles.length === 0) return [];

  // 2) Get imageinfo for those titles
  const infoUrl = API +
    '?action=query' +
    `&titles=${encodeURIComponent(titles.join('|'))}` +
    '&prop=imageinfo' +
    '&iiprop=url|mime|extmetadata|derivatives' +
    '&iiurlwidth=400' +
    '&format=json' +
    '&origin=*';

  try {
    const res = await fetch(infoUrl, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = data.query?.pages;
    if (!pages) return [];
    const result = Object.values(pages);
    cacheSet(CATEGORY_FILES_CACHE, key, result);
    return result;
  } catch {
    return [];
  }
}

/* =========================================================
   Page → ContentItem
   ========================================================= */

function pageToItem(page) {
  const info = page.imageinfo && page.imageinfo[0];
  if (!info) return null;

  const meta = info.extmetadata || {};
  const license = meta.LicenseShortName ? meta.LicenseShortName.value : null;
  const artist = meta.Artist ? stripHtml(meta.Artist.value) : 'Unknown';
  const isVid = isVideoFile(page.title, info.mime);

  let mediaUrl = '';
  let type = 'image';
  let playable = true;

  if (isVid) {
    const picked = pickVideoUrl(info);
    if (!picked) return null;
    mediaUrl = picked.url;
    playable = picked.playable;
    type = 'video';
  }

  const thumbnailUrl = info.thumburl || info.url || '';
  if (!thumbnailUrl) return null;

  return createContentItem({
    id: `wikimedia-${page.pageid}`,
    connectorId: 'wikimedia',
    type,
    title: page.title || '',
    creator: { name: artist || 'Unknown', url: '' },
    source: {
      platform: 'Wikimedia Commons',
      name: 'Wikimedia',
      url: 'https://commons.wikimedia.org',
    },
    originalUrl: `https://commons.wikimedia.org/?curid=${page.pageid}`,
    thumbnail: { url: thumbnailUrl, source: 'external' },
    mediaUrl,
    videoMode: 'external',
    duration: null,
    license: license || null,
    raw: { ...page, _playable: playable },
  });
}

/* =========================================================
   Connector
   ========================================================= */

export default defineConnector({
  id: 'wikimedia',
  name: 'Wikimedia Commons',
  mediaTypes: ['image', 'video'],
  keyRequired: false,
  capabilities: {
    search: true,
    metadata: true,
    thumbnail: true,
    open_original: true,
  },
    async count(query, { signal, filter = 'all' } = {}) {
    const searchTerm = filter === 'video' ? `${query} filetype:video` : query;
    const url =
      'https://commons.wikimedia.org/w/api.php' +
      '?action=query' +
      '&list=search' +
      `&srsearch=${encodeURIComponent(searchTerm)}` +
      '&srnamespace=6' +
      '&srlimit=1' +
      '&format=json' +
      '&origin=*';
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Wikimedia ${res.status}`);
    const data = await res.json();
    return data.query?.searchinfo?.totalhits || 0;
  },
  
  async search(query, { page = 1, perPage = 20, signal, filter = 'all' } = {}) {
    const seen = new Set();
    const items = [];

    // 1) Text search (always)
    const textPages = await textSearch(query, { page, perPage, signal, filter });
    for (const p of textPages) {
      const item = pageToItem(p);
      if (!item) continue;
      if (filter === 'image' && item.type !== 'image') continue;
      if (filter === 'video' && item.type !== 'video') continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }

    // 2) Category enrichment (only on page 1)
    if (page === 1) {
      try {
        const cats = await probeCategories(query, signal);
        const catFilesPerCat = Math.ceil(perPage / 2);

        const batches = await Promise.all(
          cats.slice(0, 2).map(c =>
            categoryFiles(c.title, { signal, limit: catFilesPerCat, filter })
          )
        );

        for (const batch of batches) {
          for (const p of batch) {
            const item = pageToItem(p);
            if (!item) continue;
            if (filter === 'image' && item.type !== 'image') continue;
            if (filter === 'video' && item.type !== 'video') continue;
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            items.push(item);
          }
        }
      } catch (err) {
        console.warn('[wikimedia] category enrichment failed:', err.message);
      }
    }

    return items;
  },
});