import {
  renderIndexPage,
  renderSectionPage,
  renderSiteCss,
  getVisibleSections,
  getPageFilename
} from './page-renderer.js';
import { getMedia, getAssetPath, isImageMedia, matchesMedia } from '../core/media.js';
import { postBlocks } from '../core/project-serializer.js';
import { SITE_SCRIPT } from './site-script.js';

function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeBase(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function buildSitemap(project) {
  const base = normalizeBase(project.meta?.link);
  if (!base) return null;
  const urls = [`${base}/`];
  const visible = getVisibleSections(project);
  visible.forEach((s) => {
    urls.push(`${base}/${getPageFilename(s, project.sections)}`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${escapeXml(u)}</loc></url>`).join('\n')}
</urlset>`;
}

function buildRobots(project) {
  const base = normalizeBase(project.meta?.link);
  const lines = ['User-agent: *', 'Allow: /'];
  if (base) {
    lines.push('');
    lines.push(`Sitemap: ${base}/sitemap.xml`);
  }
  return lines.join('\n');
}

export function renderSite(project, options = {}) {
  const files = {};
  const visible = getVisibleSections(project);

  const opts = {
    inlineCss: false,
    resolveMedia: options.resolveMedia || getAssetPath,
    resolveThumb: options.resolveThumb,
    author: project.meta?.username || project.meta?.name || '',
    admins: project.meta?.admins || [],
    creatorIds: options.creatorIds,
    siteLogo: project.meta?.logo || '',
    logoUrl: options.logoUrl,
    bannerUrl: options.bannerUrl,
    adminResolver: options.adminResolver
  };

  files['index.html'] = renderIndexPage(project, opts);
  visible.forEach((section) => {
    const fname = getPageFilename(section, project.sections);
    files[fname] = renderSectionPage(project, section, opts);
  });


  files['style.css'] = renderSiteCss(project);
  files['script.js'] = SITE_SCRIPT;

  const sitemap = buildSitemap(project);
  if (sitemap) files['sitemap.xml'] = sitemap;
  files['robots.txt'] = buildRobots(project);

  return files;
}

export function collectUsedMediaIds(project) {
  const ids = new Set();
  const authors = new Set();
  const addImage = id => {
    if (isImageMedia(getMedia(id))) ids.add(id);
  };
  addImage(project.meta?.logo);
  addImage(project.meta?.banner);
  for (const section of getVisibleSections(project)) {
    for (const item of section.content?.items || []) {
      for (const block of item.blocks) {
        if (!matchesMedia(getMedia(block.mediaId), block.type)) continue;
        ids.add(block.mediaId);
        if (block.type === 'video') addImage(block.posterId);
      }
      if (item.authorId) authors.add(item.authorId);
    }
  }
  for (const admin of project.meta?.admins || []) {
    if (authors.has(admin.id) && admin.name) addImage(admin.image);
  }
  return Array.from(ids);
}

// الإخفاء يخص الموضع. أبلغ المالك قبل نشر ملف له استخدام ظاهر آخر.
export function sharedHiddenMedia(project, publishedIds) {
  const published = new Set(publishedIds);
  const shared = new Set();
  for (const section of project.sections) {
    for (const item of section.content?.items || []) {
      const postHidden = !section.visible || item.visible === false;
      for (const block of postBlocks(item)) {
        const hidden = postHidden || block.visible === false;
        if (hidden && published.has(block.mediaId)) shared.add(block.mediaId);
        if (block.type === 'video' && (hidden || block.posterVisible === false) &&
            published.has(block.posterId)) shared.add(block.posterId);
      }
    }
  }
  return Array.from(shared, id => getMedia(id).name);
}
