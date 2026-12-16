// src/web/connectors/sepiasearch.js
// Federated PeerTube search via SepiaSearch (sepiasearch.org).
// Searches ~1,700 PeerTube instances in one query.

import { defineConnector } from '../core/connector.js';
import { createContentItem } from '../core/content-item.js';

const BASE_URL = 'https://sepiasearch.org/api/v1/search/videos';

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, '0');
  return `${m}:${sec}`;
}

export default defineConnector({
  id: 'sepiasearch',
  name: 'SepiaSearch (PeerTube)',
  mediaTypes: ['video'],
  keyRequired: false,
  capabilities: {
    search: true,
    metadata: true,
    thumbnail: true,
    open_original: true,
  },

    async count(query, { signal } = {}) {
    const url = `${BASE_URL}?search=${encodeURIComponent(query)}&count=1`;
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`SepiaSearch ${res.status}`);
    const data = await res.json();
    return data.total || 0;
  },

  async search(query, { page = 1, perPage = 20, signal, filter = 'all' } = {}) {
    // SepiaSearch فيديو فقط
    if (filter === 'image') return [];

    // SepiaSearch يدعم count حتى 100 — نستفيد منه
    const count = Math.min(perPage * 5, 100);
    const start = (page - 1) * count;

    const url =
      `${BASE_URL}` +
      `?search=${encodeURIComponent(query)}` +
      `&start=${start}` +
      `&count=${count}` +
      `&sort=-match`;

    // timeout داخلي 5 ثوانٍ (SepiaSearch قد يكون بطيئاً أحياناً)
    const internalCtrl = new AbortController();
    const internalTimeout = setTimeout(() => internalCtrl.abort(), 20000);
    signal?.addEventListener('abort', () => internalCtrl.abort());

    let res;
    try {
      res = await fetch(url, { signal: internalCtrl.signal });
    } finally {
      clearTimeout(internalTimeout);
    }

    if (!res.ok) {
      if (res.status === 429) throw new Error('RATE_LIMIT');
      throw new Error(`SepiaSearch ${res.status}`);
    }

    const data = await res.json();

    return (data.data || [])
      .map((video) => {
        const uuid = video.uuid;
        if (!uuid) return null;

        // SepiaSearch يُعيد روابط كاملة لسيرفرات PeerTube المختلفة
        const host = video.account?.host || video.channel?.host || '';
        const instance = video.account?.url
          ? new URL(video.account.url).origin
          : '';

        const thumb = video.thumbnailUrl
          || (video.thumbnailPath && instance ? `${instance}${video.thumbnailPath}` : '')
          || video.previewUrl
          || '';

        const embed = video.embedUrl || (instance ? `${instance}/videos/embed/${uuid}` : '');
        const watch = video.url || (instance ? `${instance}/w/${uuid}` : '');

        if (!watch && !embed) return null;

        return createContentItem({
          id: `sepiasearch-${uuid}`,
          connectorId: 'sepiasearch',
          type: 'video',
          title: video.name || 'PeerTube Video',
          description: video.description || '',
          creator: {
            name: video.account?.displayName
              || video.channel?.displayName
              || 'Unknown',
            url: video.account?.url || video.channel?.url || '',
          },
          source: {
            platform: 'SepiaSearch',
            name: host ? `PeerTube · ${host}` : 'PeerTube (federated)',
            url: 'https://sepiasearch.org',
          },
          originalUrl: watch,
          thumbnail: { url: thumb, source: 'external' },
          mediaUrl: embed,
          videoMode: 'external',
          duration: video.duration || null,
          license: video.licence?.label || null,
          raw: video,
        });
      })
      .filter(Boolean);
  },
});