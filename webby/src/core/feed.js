import { isCollection, orderedPosts, postLink } from './sections.js';
import { getAssetPath, getMedia, matchesMedia } from './media.js';
import { getPageFilename, getVisibleSections, publicationBase } from '../renderer/page-renderer.js';

// Keep relative references usable when the owner has not set a publishing URL.
export function buildFeed(project, { resolveMedia = getAssetPath, resolveThumb, creatorIds, logoUrl, adminResolver } = {}) {
  const meta = project.meta || {};
  const base = publicationBase(meta);
  const address = path => path && base ? new URL(path, base).href : path || '';
  const items = [];
  const authors = new Map((meta.admins || []).map(admin => [admin.id, admin]));

  function attachments(blocks) {
    const media = [];
    const order = [];
    for (const block of blocks) {
      if (block.type === 'text') {
        order.push('text');
        continue;
      }
      const file = getMedia(block.mediaId);
      if (!matchesMedia(file, block.type)) continue;
      const url = address(resolveMedia(block.mediaId));
      if (!url) continue;
      const entry = { type: block.type, url, mimeType: file.type };
      if (block.type === 'image') {
        entry.alt = block.alt;
        entry.thumbnail = address(resolveThumb?.(block.mediaId)) || url;
      }
      if (block.type === 'video') {
        const poster = block.posterId && matchesMedia(getMedia(block.posterId), 'image')
          ? resolveThumb?.(block.posterId) || resolveMedia(block.posterId) : '';
        entry.poster = address(poster || resolveThumb?.(block.mediaId));
      }
      order.push(block.type);
      media.push(entry);
    }
    return { media, order };
  }

  for (const section of getVisibleSections(project)) {
    if (!isCollection(section.type)) continue;
    const page = getPageFilename(section, project.sections);
    for (const item of orderedPosts(section.content || {})) {
      const { media, order } = attachments(item.blocks);
      const cover = media.find(file => file.type !== 'audio');
      const thumbnail = cover?.thumbnail || cover?.poster || '';
      const admin = authors.get(item.authorId);
      // Only small derivatives already included in this public export. Never export the admin roster.
      const portrait = admin ? adminResolver?.(admin.image) : logoUrl;
      items.push({
        type: section.type,
        sectionTitle: section.title || '',
        id: item.id,
        creator: admin ? admin.name || '' : meta.username || meta.name || '',
        ...(logoUrl && { site_logo: address(logoUrl) }),
        ...(portrait && { creator_image: address(portrait) }),
        ...(authors.has(item.authorId)
          ? (creatorIds?.has(item.authorId) ? { creator_id: creatorIds.get(item.authorId) } : {})
          : { creator_id: 'owner' }),
        title: item.title || '',
        description: item.description || '',
        tags: Array.isArray(item.tags) ? item.tags : [],
        date: item.date || '',
        page,
        url: address(postLink(page, item)),
        // Keep the v1 image key for existing readers. URLs point to public files only.
        image: item.image || '',
        imageUrl: media.find(file => file.type === 'image')?.url || thumbnail,
        thumbnail,
        // Preserve interleaving: moving a photo across text changes the public post.
        ...(media.length && order.includes('text') ? { block_order: order } : {}),
        media
      });
    }
  }

  return {
    version: 1,
    generator: 'Webby',
    site: {
      name: meta.name || '',
      url: base,
      description: meta.description || '',
      language: meta.language || 'ar',
      direction: meta.direction || 'rtl'
    },
    items
  };
}
