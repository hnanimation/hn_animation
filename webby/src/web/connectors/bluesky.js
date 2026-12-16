// src/web/connectors/bluesky.js
// Bluesky search via searchPosts (v1, public only — no auth).
// Why no auth: Authorization header triggers CORS preflight that api.bsky.app rejects.
// Cursor pagination works without auth (limit 50 per request).

import { defineConnector } from '../core/connector.js';
import { createContentItem } from '../core/content-item.js';

const API = 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts';

/* =========================================================
   Embed detection
   ========================================================= */

function detectEmbedType(post) {
  const embed = post.embed;
  if (!embed) return { type: null, thumb: '', media: '' };

  const t = embed.$type || '';

  if (t.includes('video')) {
    return {
      type: 'video',
      thumb: embed.thumbnail || '',
      media: embed.playlist || embed.uri || '',
    };
  }

  if (t.includes('images') && Array.isArray(embed.images)) {
    const f = embed.images[0];
    return {
      type: 'image',
      thumb: f?.thumb || f?.fullsize || '',
      media: f?.thumb || '',
    };
  }

  if (t.includes('external') && embed.external) {
    return {
      type: 'external',
      thumb: embed.external.thumb || '',
      media: embed.external.uri || '',
    };
  }

  if (t.includes('recordWithMedia') && embed.media) {
    const m = embed.media;
    const mt = m.$type || '';
    if (mt.includes('video')) {
      return {
        type: 'video',
        thumb: m.thumbnail || '',
        media: m.playlist || '',
      };
    }
    if (mt.includes('images') && Array.isArray(m.images)) {
      const f = m.images[0];
      return {
        type: 'image',
        thumb: f?.thumb || '',
        media: f?.thumb || '',
      };
    }
  }

  return { type: null, thumb: '', media: '' };
}

/* =========================================================
   Helpers
   ========================================================= */

function buildPostUrl(post) {
  const uri = post.uri || '';
  const parts = uri.split('/');
  const rkey = parts[parts.length - 1];
  const handle = post.author?.handle || '';
  return handle && rkey
    ? `https://bsky.app/profile/${handle}/post/${rkey}`
    : 'https://bsky.app/';
}

function truncate(text, max = 100) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function extractHashtags(text) {
  const tags = [];
  const re = /#([\p{L}\p{N}_]+)/gu;
  let m;
  while ((m = re.exec(text)) !== null) tags.push(m[1].toLowerCase());
  return tags.slice(0, 5);
}

/* =========================================================
   Fetch page — public only, NO Authorization header
   ========================================================= */

/**
 * Fetch with time-based pagination (no cursor).
 * Uses `until` to advance backwards in time.
 */
async function fetchPage(query, { until, signal }) {
  const params = new URLSearchParams();
  params.set('q', query);
  params.set('limit', '50');
  params.set('sort', 'latest');
  if (until) params.set('until', until);

  const url = `${API}?${params.toString()}`;

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 8000);
  signal?.addEventListener('abort', () => ctrl.abort());

  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      if (res.status === 429) throw new Error('RATE_LIMIT');
      throw new Error(`Bluesky ${res.status}`);
    }

    const data = await res.json();
    return {
      posts: data.posts || [],
      // نُعيد أقدم تاريخ في هذه الدفعة (للاستخدام في `until` التالي)
      oldestDate: extractOldestDate(data.posts || []),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * استخراج أقدم تاريخ من قائمة منشورات.
 * يُستخدم لتحديث `until` في الطلب التالي.
 */
function extractOldestDate(posts) {
  if (!posts.length) return null;
  let oldest = null;
  for (const post of posts) {
    const date = post.record?.createdAt || post.indexedAt;
    if (!date) continue;
    if (!oldest || date < oldest) oldest = date;
  }
  return oldest;
}

/* =========================================================
   Connector
   ========================================================= */

export default defineConnector({
  id: 'bluesky',
  name: 'Bluesky',
  mediaTypes: ['image', 'video'],
  keyRequired: false,
  capabilities: {
    search: true,
    metadata: true,
    thumbnail: true,
    open_original: true,
  },
    async count() {
    // Bluesky searchPosts v1 لا يُرجع total
    return null;
  },
  
  async search(query, options = {}) {
  const {
    signal,
    filter = 'all',
    until = null,
  } = options;

  const page = await fetchPage(query, { until, signal });
    const posts = page.posts || [];

    const items = posts
      .map((post) => {
        const record = post.record || {};
        const author = post.author || {};
        const text = record.text || '';
        if (!text && !post.uri) return null;

        const embed = detectEmbedType(post);
        if (!embed.thumb) return null;

        if (filter === 'video' && embed.type !== 'video') return null;
        if (filter === 'image' && embed.type === 'video') return null;

        let contentType = 'image';
        let videoMode = 'external';
        let mediaUrl = embed.media || embed.thumb;

        if (embed.type === 'video') {
          contentType = 'video';
          videoMode = 'external';
        } else if (embed.type === 'external') {
          contentType = 'video';
          videoMode = 'external';
        }

        const item = createContentItem({
          id: `bluesky-${post.cid || post.uri}`,
          connectorId: 'bluesky',
          type: contentType,
          title: truncate(text, 90) || '(Bluesky post)',
          description: text,
          creator: {
            name: author.displayName || author.handle || 'Unknown',
            url: author.handle
              ? `https://bsky.app/profile/${author.handle}`
              : '',
          },
          source: {
            platform: 'Bluesky',
            name: 'Bluesky',
            url: 'https://bsky.app',
          },
          originalUrl: buildPostUrl(post),
          thumbnail: { url: embed.thumb, source: 'external' },
          mediaUrl,
          videoMode,
          publishedAt: record.createdAt || post.indexedAt || null,
          tags: extractHashtags(text),
          raw: post,
        });

        item._blueskyUntil = page.oldestDate;
        return item;
      })
      .filter(Boolean);

    return items;
  },
});