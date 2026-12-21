import { isCollection, orderedPosts, postLink } from '../core/sections.js';
import { postBlocks } from '../core/project-serializer.js';

// Derive the card, search and feed fields from the same public content.
export function publicPost(item) {
  const blocks = [];
  for (const block of postBlocks(item)) {
    if (block.visible === false) continue;
    if (block.type === 'text') {
      if (block.text.trim()) blocks.push({ type: 'text', text: block.text });
      continue;
    }
    if (!block.mediaId) continue;
    const next = { type: block.type, mediaId: block.mediaId };
    if (block.type === 'image') next.alt = block.alt || '';
    if (block.type === 'video' && block.posterVisible !== false) next.posterId = block.posterId || '';
    blocks.push(next);
  }
  const cover = blocks.find(b => b.type === 'image' || b.type === 'video');
  const video = cover?.type === 'video' ? cover : null;
  const image = blocks.find(b => b.type === 'image')?.mediaId || '';
  // Old projects sometimes stored the poster in both fields.
  const duplicatePoster = !Array.isArray(item.blocks) && image && video?.posterId === image;
  return {
    ...item, blocks: duplicatePoster ? blocks.filter(b => b.type !== 'image') : blocks,
    description: blocks.filter(b => b.type === 'text').map(b => b.text).join('\n\n'),
    image, video: video?.mediaId || '', videoThumb: video?.posterId || ''
  };
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });
  } catch {
    return iso;
  }
}

function resolveAuthor(item, options) {
  const admins = Array.isArray(options.admins) ? options.admins : [];
  const legacy = options.author || '';
  const siteLogo = options.siteLogo || '';

  if (item.authorId && admins.length > 0) {
    const admin = admins.find((a) => a.id === item.authorId);
    if (admin) {
      return { name: admin.name || '', image: admin.image || '', admin: true };
    }
  }
  if (legacy) return { name: legacy, image: siteLogo };
  return { name: '', image: '' };
}

// Keep the body inert until its card is opened. A matching card URL can be
// reused instead of embedding a large data URL twice in single-file exports.
function renderBody(blocks, resolveMedia, resolveThumb, cover, cardSrc) {
  const html = blocks.map(block => {
    if (block.type === 'text') return `<p class="wcm-desc" dir="auto">${escapeHtml(block.text)}</p>`;
    const src = resolveMedia?.(block.mediaId);
    const same = block === cover && src && src === cardSrc;
    const source = same ? 'data-from-card' : `data-src="${escapeHtml(src)}"`;
    if (block.type === 'image') {
      return `<img class="wcm-image" ${source} alt="${escapeHtml(block.alt)}" draggable="false" />`;
    }
    if (block.type === 'audio') {
      return `<audio class="wcm-audio" ${source} controls preload="none"></audio>`;
    }
    if (block.type === 'video') {
      const poster = block === cover ? '' :
        (block.posterId && resolveThumb?.(block.posterId)) || '';
      return `<video class="wcm-video" ${source}${poster ? ` poster="${escapeHtml(poster)}"` : ''} controls playsinline preload="metadata"></video>`;
    }
    return '';
  }).join('');
  return `<template class="card-content">${html}</template>`;
}

function renderItems(items, resolveMedia, options = {}) {
  // Standalone calls can also supply an unprocessed section from a project.
  items = (items || []).filter(item => item.visible !== false).map(publicPost);
  if (items.length === 0) {
    return '<p class="empty">لا يوجد محتوى بعد.</p>';
  }
  const resolveThumb = options.resolveThumb || resolveMedia;

  return `
    <div class="grid">
      ${items
        .map((item, index) => {
          const blocks = item.blocks;
          // An unlinked file must not prevent the next public visual from covering the card.
          const cover = blocks.find(b =>
            (b.type === 'image' || b.type === 'video') && resolveMedia?.(b.mediaId));
          let cardSrc = '';
          let mediaHtml = '';
          if (cover?.type === 'video') {
            cardSrc = resolveMedia(cover.mediaId);
            const posterSrc = (cover.posterId && resolveThumb?.(cover.posterId)) ||
              options.resolveThumb?.(cover.mediaId) || '';
            mediaHtml = `<video class="card-video" src="${escapeHtml(cardSrc)}"${posterSrc ? ` poster="${escapeHtml(posterSrc)}"` : ''} preload="${posterSrc ? 'none' : 'metadata'}" playsinline muted data-video-for="${escapeHtml(cover.mediaId)}"></video><div class="card-video-play" aria-hidden="true">▶</div>`;
          } else if (cover) {
            const original = resolveMedia(cover.mediaId);
            cardSrc = resolveThumb?.(cover.mediaId) || original;
            const fallback = original === cardSrc ? '' : ` data-original="${escapeHtml(original)}"`;
            mediaHtml = `<img class="card-image" src="${escapeHtml(cardSrc)}"${fallback} alt="${escapeHtml(cover.alt || item.title || '')}" loading="${index < 3 ? 'eager' : 'lazy'}" width="640" height="360" draggable="false" data-thumb-for="${escapeHtml(cover.mediaId)}" />`;
          }

          const tags = Array.isArray(item.tags) ? item.tags.filter(Boolean) : [];
          const tagsHtml =
            tags.length > 0
              ? `<div class="card-tags">${tags
                  .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
                  .join('')}</div>`
              : '';

          const dateStr = formatDate(item.date);
          const dateHtml = dateStr
            ? `<span class="card-date" dir="auto">${escapeHtml(dateStr)}</span>`
            : '';

          const author = resolveAuthor(item, options);
          const creatorId = author.admin ? options.creatorIds?.get(item.authorId) || '' : 'owner';
          const resolveAvatar = author.admin ? options.adminResolver : null;
          const authorImageSrc = author.name && author.image
            ? (author.admin ? resolveAvatar?.(author.image) : options.logoUrl) || resolveMedia?.(author.image) || ''
            : '';

          let avatarHtml = '';
          if (author.name) {
            if (authorImageSrc) {
              avatarHtml = `<img class="card-author-avatar" src="${escapeHtml(
                authorImageSrc
              )}" alt="" draggable="false" width="22" height="22" />`;
            } else {
              avatarHtml = `<span class="card-author-avatar card-author-avatar-placeholder">${escapeHtml(
                author.name.charAt(0)
              )}</span>`;
            }
          }

          const authorHtml = author.name
            ? `<span class="card-author">${avatarHtml}<span class="author-name" dir="auto">${escapeHtml(
                author.name
              )}</span></span>`
            : '';

          return `
        <article class="card${mediaHtml ? '' : ' card-text'}" role="button" tabindex="0" aria-haspopup="dialog"
          data-webby-card
          data-post-id="${escapeHtml(item.id)}"
          data-post-link="${escapeHtml(postLink(options.postPage || '', item))}"
          data-section="${escapeHtml(options.sectionTitle || '')}"
          data-title="${escapeHtml(item.title || '')}"
          data-description="${escapeHtml(item.description || '')}"
          data-tags="${escapeHtml(tags.join(','))}"
          data-date="${escapeHtml(dateStr)}" data-post-time="${Date.parse(item.date) || 0}"
          data-creator-id="${escapeHtml(creatorId)}"
          data-author="${escapeHtml(author.name)}"
          data-author-image="${escapeHtml(authorImageSrc)}">
          ${mediaHtml ? `<div class="card-media">${mediaHtml}</div>` : ''}
          ${renderBody(blocks, resolveMedia, resolveThumb, cover, cardSrc)}
          <div class="card-body">
            <div class="card-copy${avatarHtml ? ' has-avatar' : ''}">
              ${!cover && blocks.some(b => b.type === 'audio') ? '<span class="card-sound" aria-hidden="true"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 10v4m4-9v14m5-17v20m5-15v10m4-7v4"/></svg></span>' : ''}
              <h3 class="card-title" dir="auto">${escapeHtml(item.title || '')}</h3>
              <p class="card-desc" dir="auto">${escapeHtml(item.description || '')}</p>
            </div>
            ${tagsHtml}
            <div class="card-meta">
              ${authorHtml}
              ${dateHtml}
            </div>
          </div>
        </article>
      `;
        })
        .join('')}
    </div>
  `;
}

export function renderSection(section, options = {}) {
  const { resolveMedia } = options;
  const { type, content = {} } = section;
  const title = escapeHtml(content.title || section.title || '');

  if (type === 'home') {
    return `
      <section id="${section.id}" class="section section-home">
        <h1>${title}</h1>
        <p class="lead">${escapeHtml(content.body || '')}</p>
      </section>`;
  }

  if (type === 'about') {
    return `
      <section id="${section.id}" class="section section-about">
        <h2>${title}</h2>
        <p>${escapeHtml(content.body || '')}</p>
      </section>`;
  }

  if (type === 'contact') {
    return `
      <section id="${section.id}" class="section section-contact">
        <h2>${title}</h2>
        ${
          content.email
            ? `<p>Email: <a href="mailto:${escapeHtml(content.email)}">${escapeHtml(
                content.email
              )}</a></p>`
            : ''
        }
      </section>`;
  }

  if (isCollection(type)) {
    return `
      <section id="${section.id}" class="section section-collection section-${escapeHtml(type)}">
        <h2>${title}</h2>
        ${renderItems(orderedPosts(content).slice(0, options.itemLimit), resolveMedia, { ...options, sectionTitle: section.title })}
      </section>`;
  }

  return `
    <section id="${section.id}" class="section">
      <h2>${title}</h2>
    </section>`;
}

export { escapeHtml };
