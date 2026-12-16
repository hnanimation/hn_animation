import { defineConnector } from '../core/connector.js';
import { createContentItem } from '../core/content-item.js';

export default defineConnector({
  id: 'cleveland',
  name: 'Cleveland Museum',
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
      'https://openaccess-api.clevelandart.org/api/artworks/' +
      `?q=${encodeURIComponent(query)}` +
      '&limit=1' +
      '&has_image=1';
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Cleveland ${res.status}`);
    const data = await res.json();
    return data.info?.total || 0;
  },
  
  async search(query, { page = 1, perPage = 20, signal, filter = 'all' } = {}) {
    if (filter === 'video') return [];

    const skip = (page - 1) * perPage;

    const url =
      'https://openaccess-api.clevelandart.org/api/artworks/' +
      `?q=${encodeURIComponent(query)}` +
      `&skip=${skip}` +
      `&limit=${perPage}` +
      `&has_image=1`;

    const res = await fetch(url, { signal });
    if (!res.ok) {
      if (res.status === 429) throw new Error('RATE_LIMIT');
      throw new Error(`Cleveland ${res.status}`);
    }

    const data = await res.json();
    const items = Array.isArray(data.data) ? data.data : [];

    return items
      .map((item) => {
        const thumb =
          item.images?.web?.url ||
          item.images?.print?.url ||
          item.images?.full?.url ||
          null;
        if (!thumb) return null;

        const pageUrl =
          item.url ||
          `https://www.clevelandart.org/art/collection/search?q=${
            item.accession_number || ''
          }`;

        const creator =
          item.creators?.[0]?.description || 'Unknown';

        return createContentItem({
          id: `cleveland-${item.id}`,
          connectorId: 'cleveland',
          type: 'image',
          title: item.title || '',
          description: item.creation_date || '',
          creator: {
            name:
              String(creator).replace(/<[^>]*>/g, '').trim() || 'Unknown',
            url: ''
          },
          source: {
            platform: 'Cleveland Museum',
            name: 'Cleveland Museum',
            url: 'https://www.clevelandart.org'
          },
          originalUrl: pageUrl,
          thumbnail: { url: thumb, source: 'external' },
          mediaUrl: '',
          license: 'CC0 / Public Domain',
          raw: item
        });
      })
      .filter(Boolean);
  }
});