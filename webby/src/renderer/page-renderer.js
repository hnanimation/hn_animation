import { renderSection, escapeHtml, publicPost } from './section-renderer.js';
import { getTemplate } from '../core/templates.js';
import { slugify } from '../utils/slug.js';
import { SITE_SCRIPT } from './site-script.js';

export function getVisibleSections(project) {
  return project.sections
    .filter((s) => s.visible)
    .map(section => {
      if (!Array.isArray(section.content?.items)) return section;
      // نبني نسخة العرض دون المساس بما يبقى لصاحب المشروع.
      const items = section.content.items
        .filter(item => item.visible !== false)
        .map((item, index) => {
          const post = publicPost(item);
          // Unmigrated input supplied directly to the renderer can still use its old feed key.
          if (!post.id) post.id = section.id + '-' + index;
          return post;
        });
      return { ...section, content: { ...section.content, items } };
    })
    .sort((a, b) => a.order - b.order);
}

export function getPageFilename(section, allSections) {
  const baseName =
    section.type === 'custom'
      ? slugify(section.title || 'section', 'section')
      : section.type;

  const sameBase = allSections.filter((s) => {
    const sBase =
      s.type === 'custom'
        ? slugify(s.title || 'section', 'section')
        : s.type;
    return sBase === baseName;
  });

  if (sameBase.length <= 1) return `${baseName}.html`;
  const idx = sameBase.findIndex((s) => s.id === section.id) + 1;
  return `${baseName}-${idx}.html`;
}

function headerLabels(lang) {
  const labels = {
    ar: ['المزيد', 'بحث في هذا القسم', 'إغلاق البحث', 'لا توجد منشورات مطابقة.'],
    en: ['More', 'Search this section', 'Close search', 'No matching posts.'],
    fr: ['Plus', 'Rechercher dans cette section', 'Fermer la recherche', 'Aucune publication trouvée.'],
    es: ['Más', 'Buscar en esta sección', 'Cerrar búsqueda', 'No hay publicaciones que coincidan.']
  };
  return Object.hasOwn(labels, lang) ? labels[lang] : labels.ar;
}

function buildNav(project, currentFilename, hosted) {
  const visible = getVisibleSections(project);
  const items = visible.map((s, i) => {
    const fname = getPageFilename(s, project.sections);
    const isActive =
      fname === currentFilename ||
      (currentFilename === 'index.html' && i === 0);
    return `<a href="${fname}"${isActive ? ' class="active" aria-current="page"' : ''}>${escapeHtml(
      s.title
    )}</a>`;
  });

  if (hosted && visible.some(s => s.content?.items?.length)) {
    const all = { ar: 'كل المنشورات', en: 'All posts', fr: 'Toutes les publications', es: 'Publicaciones' };
    items.splice(1, 0, `<a class="site-all-posts" href="./?posts=all">${all[project.meta.language] || all.ar}</a>`);
  }
  const [, search, close, empty] = headerLabels(project.meta.language);
  return `
    <div class="site-nav-list">${items.join('')}</div>
    <input id="section-search" type="search" aria-label="${search}" placeholder="${search}" autocomplete="off" hidden />
    <button class="site-find" type="button" aria-controls="section-search" aria-expanded="false"
      aria-label="${search}" data-close="${close}" hidden></button>
    <p class="section-no-results" role="status" hidden>${empty}</p>`;
}

/* ============ SEO ============ */

export function publicationBase(meta) {
  const value = String(meta?.link || '').trim();
  if (!value) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : 'https://' + value);
    return url.origin + url.pathname.replace(/\/index\.html$/i, '/').replace(/\/*$/, '/');
  } catch {
    return '';
  }
}

function getPageUrl(meta, relativePath) {
  const base = publicationBase(meta);
  if (!base || relativePath === 'index.html') return base;
  return new URL(relativePath, base).href;
}

function getAbsoluteAsset(meta, assetPath) {
  if (!assetPath) return '';
  if (/^(blob|data):/.test(assetPath)) return '';
  if (assetPath.startsWith('http')) return assetPath;
  const base = publicationBase(meta);
  return base ? new URL(assetPath, base).href : '';
}

function buildMetaTags(project, { title, sectionDescription, relativePath, resolveMedia }) {
  const meta = project.meta || {};
  const siteName = meta.name || '';
  const fullTitle = title ? `${title} — ${siteName}` : siteName;

  const desc = String(sectionDescription || meta.description || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);

  // الصورة: العنصر → اللوكو → البانر
  let imagePath = '';
  if (meta.logo && resolveMedia) imagePath = resolveMedia(meta.logo);
  if (!imagePath && meta.banner && resolveMedia) imagePath = resolveMedia(meta.banner);
  const absoluteImage = getAbsoluteAsset(meta, imagePath);

  const absoluteUrl = getPageUrl(meta, relativePath);
  const t = getTemplate(project.template).tokens;

  const lines = [];
  if (desc) {
    lines.push(`<meta name="description" content="${escapeHtml(desc)}" />`);
  }

  // Open Graph
  lines.push(`<meta property="og:type" content="website" />`);
  if (fullTitle) {
    lines.push(`<meta property="og:title" content="${escapeHtml(fullTitle)}" />`);
  }
  if (desc) {
    lines.push(`<meta property="og:description" content="${escapeHtml(desc)}" />`);
  }
  if (siteName) {
    lines.push(`<meta property="og:site_name" content="${escapeHtml(siteName)}" />`);
  }
  if (absoluteUrl) {
    lines.push(`<meta property="og:url" content="${escapeHtml(absoluteUrl)}" />`);
  }
  if (absoluteImage) {
    lines.push(`<meta property="og:image" content="${escapeHtml(absoluteImage)}" />`);
  }

  // Twitter
  lines.push(
    `<meta name="twitter:card" content="${
      absoluteImage ? 'summary_large_image' : 'summary'
    }" />`
  );
  if (fullTitle) {
    lines.push(`<meta name="twitter:title" content="${escapeHtml(fullTitle)}" />`);
  }
  if (desc) {
    lines.push(`<meta name="twitter:description" content="${escapeHtml(desc)}" />`);
  }
  if (absoluteImage) {
    lines.push(`<meta name="twitter:image" content="${escapeHtml(absoluteImage)}" />`);
  }

  // Canonical
  if (absoluteUrl) {
    lines.push(`<link rel="canonical" href="${escapeHtml(absoluteUrl)}" />`);
  }

  // Theme color
  lines.push(`<meta name="theme-color" content="${escapeHtml(t.accent)}" />`);

  // Favicon (اللوكو)
  if (meta.logo && resolveMedia) {
    const fav = resolveMedia(meta.logo);
    if (fav) {
      lines.push(`<link rel="icon" href="${escapeHtml(fav)}" />`);
    }
  }

  return lines.join('\n');
}

/* ============ Header ============ */

function buildSiteHeader(project, resolveMedia, options = {}) {
  const meta = project.meta || {};
  const name = escapeHtml(meta.name || '');
  const description = String(meta.description || '');
  const link = meta.link || '';

  // نستخدم المسار المخصص عند التصدير، أو blob عند المعاينة
  const bannerSrc = options.bannerUrl
    ? options.bannerUrl
    : meta.banner && resolveMedia
      ? resolveMedia(meta.banner)
      : '';
  const bannerHtml = bannerSrc
    ? `<div class="site-banner"><img src="${escapeHtml(bannerSrc)}" alt="${name}" draggable="false" /></div>`
    : '<div class="site-banner site-banner-empty"></div>';

  const logoSrc = options.logoUrl
    ? options.logoUrl
    : meta.logo && resolveMedia
      ? resolveMedia(meta.logo)
      : '';
  const logoHtml = logoSrc
    ? `<img class="site-logo" src="${escapeHtml(logoSrc)}" alt="${name}" draggable="false" />`
    : `<div class="site-logo site-logo-placeholder">${escapeHtml(
        (meta.name || '?').charAt(0)
      )}</div>`;

  const [more] = headerLabels(meta.language);
  const descHtml = description ? `
      <p class="site-description"><span class="desc-text">${escapeHtml(description)}</span> <button class="desc-more" type="button" aria-haspopup="dialog" hidden>${more}</button></p>` : '';

  const linkHtml = link
    ? `<a class="site-link" dir="ltr" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(
        link
      )}</a>`
    : '';

  return `
    ${bannerHtml}
    <div class="site-brand">
      <div class="site-brand-row">
        ${logoHtml}
        <h1 class="site-name"><bdi>${name}</bdi></h1>
      </div>
      ${descHtml}
      ${linkHtml}
    </div>
  `;
}

/* ============ Modal ============ */

// Only visible items are sent to the viewer. A single-file export stays on its own page.
function relatedCards(project, current, options, index = false) {
  const count = current.content?.items?.length || 0;
  // Only the public index doubles as the all-posts view. Reuse its first
  // section and the inert suggestion template without duplicating media.
  const all = index && !options.inlineCss;
  if (!all && ((options.inlineCss && !options.preview) || !count || count > 12)) return '';
  let remaining = all ? Infinity : 13 - count;
  const extra = [];
  for (const section of getVisibleSections(project)) {
    if (section.id === current.id || !section.content?.items?.length) continue;
    extra.push(renderSection(section, {
      ...options, itemLimit: remaining, postPage: getPageFilename(section, project.sections)
    }));
    remaining -= Math.min(remaining, section.content.items.length);
    if (remaining === 0) break;
  }
  // The template keeps images and videos inert until a suggestion is displayed.
  return extra.length ? `<template id="webby-other-posts">${extra.join('')}</template>` : '';
}

function buildModals(meta) {
  const dir = meta.direction === 'ltr' ? 'ltr' : 'rtl';
  const labels = {
    ar: ['مقترحات', 'رجوع للمنشور السابق', 'إغلاق', 'منشور', 'وصف الموقع', 'تعذّر تحميل الوسائط.'],
    en: ['Suggested posts', 'Back to previous post', 'Close', 'Post', 'About this site', 'Could not load media.'],
    fr: ['Suggestions', 'Publication précédente', 'Fermer', 'Publication', 'À propos du site', 'Média indisponible.'],
    es: ['Sugerencias', 'Volver a la publicación anterior', 'Cerrar', 'Publicación', 'Acerca del sitio', 'No se pudo cargar el contenido.']
  };
  const [suggestions, back, close, post, about, failed] =
    Object.hasOwn(labels, meta.language) ? labels[meta.language] : labels.ar;
  const sharing = {
    ar: ['مشاركة', 'نسخ الرابط', 'تم نسخ الرابط', 'رابط المنشور', 'حدّد رابط الموقع في الإعدادات قبل المشاركة.', 'هذا المنشور غير متاح.'],
    en: ['Share', 'Copy link', 'Link copied', 'Post link', 'Set the site URL in settings before sharing.', 'This post is unavailable.'],
    fr: ['Partager', 'Copier le lien', 'Lien copié', 'Lien de la publication', 'Indiquez l’URL du site dans les paramètres.', 'Cette publication est indisponible.'],
    es: ['Compartir', 'Copiar enlace', 'Enlace copiado', 'Enlace de la publicación', 'Indica la URL del sitio en los ajustes.', 'Esta publicación no está disponible.']
  };
  const [share, copy, copied, link, noUrl, unavailable] =
    Object.hasOwn(sharing, meta.language) ? sharing[meta.language] : sharing.ar;
  const closeIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  return `
<p class="wcm-unavailable" role="status" hidden>${unavailable}</p>
<dialog id="webby-card-modal" class="wcm" aria-labelledby="wcm-heading" data-default-title="${post}"
  data-site-base="${escapeHtml(publicationBase(meta))}">
  <div class="wcm-toolbar">
    <button type="button" class="wcm-previous" title="${back}" aria-label="${back}" hidden>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
    </button>
    <div class="wcm-location"><bdi>${escapeHtml(meta.name || '')}</bdi><bdi class="wcm-section"></bdi></div>
    <button class="wcm-action wcm-save" type="button" aria-label="حفظ في المفضلة" hidden>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/></svg>
    </button>
    <button class="wcm-action wcm-share" type="button" aria-label="${share}" title="${share}" aria-controls="wcm-link-panel">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4m-6.8 7 6.8 4"/></svg>
      <span>${share}</span>
    </button>
    <button class="wcm-action wcm-copy-link" type="button" aria-label="${copy}" title="${copy}" aria-controls="wcm-link-panel">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2"/></svg>
      <span>${copy}</span>
    </button>
    <button class="wcm-close" type="button" aria-label="${close}" title="${close}" autofocus>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 15 9 9M9 15V9h6"/>
      </svg>
    </button>
  </div>
  <div id="wcm-link-panel" hidden>
    <label for="wcm-link">${link}</label>
    <input id="wcm-link" type="text" dir="ltr" readonly />
    <button class="wcm-action" type="button">${copy}</button>
  </div>
  <div class="wcm-notice" role="status" data-copied="${copied}" data-no-url="${noUrl}"></div>
  <div class="wcm-layout" dir="ltr">
    <article class="wcm-post" dir="${dir}" tabindex="-1" aria-labelledby="wcm-heading">
      <div class="wcm-stage" hidden></div>
      <div class="wcm-copy">
        <h2 class="wcm-title" id="wcm-heading" dir="auto" aria-live="polite"></h2>
        <div class="wcm-meta"></div>
        <div class="wcm-content" data-error="${failed}"></div>
        <div class="wcm-tags"></div>
      </div>
    </article>
    <aside class="wcm-related" dir="${dir}" aria-labelledby="wcm-suggestions" hidden>
      <h3 id="wcm-suggestions">${suggestions}</h3>
      <div class="wcm-list"></div>
    </aside>
  </div>
</dialog>
<dialog id="webby-desc-modal" class="wcm" aria-label="${about}">
  <button class="wdm-close" type="button" aria-label="${close}">${closeIcon}</button>
  <div class="wcm-scroll">
    <h2 class="wcm-title">${about}</h2>
    <p class="wdm-body"></p>
  </div>
</dialog>`;
}

/* ============ Shell ============ */

function buildShell(
  project,
  {
    title,
    currentFilename,
    mainContent,
    inlineCss,
    cssPath,
    resolveMedia,
    sectionDescription,
    logoUrl,
    bannerUrl
  }
) {
  const { meta } = project;
  const lang = meta.language || 'ar';
  const dir = meta.direction || 'rtl';
  const css = renderSiteCss(project);
  const cssTag = inlineCss
    ? `<style>\n${css}\n</style>`
    : `<link rel="stylesheet" href="${cssPath || 'style.css'}" />`;
  const scriptTag = inlineCss
    ? `<script>\n${SITE_SCRIPT}\n</script>`
    : `<script src="script.js"></script>`;

  const pageTitle = title
    ? `${escapeHtml(title)} — ${escapeHtml(meta.name || '')}`
    : escapeHtml(meta.name || 'Website');

  const metaTags = buildMetaTags(project, {
    title,
    sectionDescription,
    relativePath: currentFilename,
    resolveMedia
  });

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${pageTitle}</title>
${metaTags}
${inlineCss ? '' : '<link rel="manifest" href="manifest.json" />\n<link rel="wddp" type="application/json" href="wddp.json" />'}
${cssTag}
</head>
<body>
<header class="site-header">
  ${buildSiteHeader(project, resolveMedia, { logoUrl, bannerUrl })}
</header>
<nav class="site-nav">
  ${buildNav(project, currentFilename, !inlineCss)}
</nav>
<main>
${mainContent}
</main>
<footer class="site-footer">
  <p>© ${escapeHtml(meta.name || '')}</p>
</footer>


${buildModals(meta)}
${scriptTag}
</body>
</html>`;
}

export function renderSectionPage(project, section, options = {}) {
  const fname = getPageFilename(section, project.sections);
  const desc = section.content?.description || section.content?.body || '';
  return buildShell(project, {
    title: section.title,
    currentFilename: fname,
    mainContent: renderSection(section, { ...options, postPage: fname }) +
      relatedCards(project, section, options),
    inlineCss: options.inlineCss,
    cssPath: options.cssPath,
    resolveMedia: options.resolveMedia,
    sectionDescription: desc,
    logoUrl: options.logoUrl,
    bannerUrl: options.bannerUrl
  });
}

export function renderIndexPage(project, options = {}) {
  const visible = getVisibleSections(project);
  const first = visible[0];

  if (!first) {
    return buildShell(project, {
      title: project.meta.name || '',
      currentFilename: 'index.html',
      mainContent:
        '<section class="section"><h2>مرحبًا</h2><p>لم تُضف أي أقسام بعد.</p></section>',
      inlineCss: options.inlineCss,
      cssPath: options.cssPath,
      resolveMedia: options.resolveMedia,
      logoUrl: options.logoUrl,
      bannerUrl: options.bannerUrl
    });
  }

  return buildShell(project, {
    title: first.title,
    currentFilename: 'index.html',
    mainContent: renderSection(first, {
      ...options,
      postPage: options.inlineCss && !options.preview ? '' : getPageFilename(first, project.sections)
    }) + relatedCards(project, first, options, true),
    inlineCss: options.inlineCss,
    cssPath: options.cssPath,
    resolveMedia: options.resolveMedia,
    logoUrl: options.logoUrl,
    bannerUrl: options.bannerUrl
  });
}

/* ============ CSS ============ */

export function renderSiteCss(project) {
  const t = getTemplate(project.template).tokens;
  return `
:root {
  --bg: ${t.background};
  --text: ${t.text};
  --accent: ${t.accent};
  --font: ${t.font};
  --muted: rgba(127, 127, 127, 0.15);
  --muted-border: rgba(127, 127, 127, 0.3);
  --author: ${project.template === 'dark-artist' ? '#6cb6ff' : t.accent};
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: var(--font);
  background: var(--bg);
  color: var(--text);
  line-height: 1.6;
}
.site-header { width: 100%; }
.site-banner {
  width: 100%;
  aspect-ratio: 6 / 1;
  max-height: 240px;
  min-height: 90px;
  overflow: hidden;
  background: var(--muted);
}
.site-banner img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.site-banner-empty {
  background: linear-gradient(135deg, rgba(127,127,127,0.3), rgba(127,127,127,0.08));
}
.site-brand {
  --logo-size: clamp(56px, 16.25vw, 96px);
  --edge: clamp(12px, 4vw, 24px);
  display: flex;
  flex-direction: column;
  max-width: 1100px;
  margin: calc(var(--logo-size) * -.55) auto 0;
  padding: 0 var(--edge) 7px;
  position: relative;
}
.site-brand-row {
  position: relative;
  min-height: var(--logo-size);
  margin-inline-start: calc(var(--edge) * -.5);
  margin-inline-end: calc(var(--edge) * .5);
  padding-top: calc(var(--logo-size) * .06);
  margin-bottom: 9px;
}
.site-logo {
  position: absolute;
  z-index: 1;
  inset-inline-start: 0;
  top: 0;
  width: var(--logo-size);
  height: var(--logo-size);
  border-radius: 50%;
  object-fit: cover;
  border: 2px solid #404040;
  background: white;
}
.site-logo-placeholder {
  display: grid;
  place-items: center;
  font-size: calc(var(--logo-size) * .44);
  font-weight: 700;
  color: var(--text);
  background: var(--bg);
}
.site-name {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-items: center;
  margin: 0;
  margin-inline-start: calc(var(--logo-size) * .5);
  padding-inline: calc(var(--logo-size) * .56) 14px;
  min-height: calc(var(--logo-size) * .94);
  background: rgba(0, 0, 0, .48);
  color: white;
  border: 1px solid rgba(255,255,255,.22);
  border-radius: 999px;
  font-size: clamp(21px, 6.25vw, 32px);
  line-height: 1.25;
  font-weight: 750;
}
.site-name bdi {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 3px rgba(0,0,0,.35);
}
.site-description {
  margin: 0;
  line-height: 1.62;
  font-size: 16px;
  overflow-wrap: anywhere;
  color: color-mix(in srgb, var(--text) 85%, var(--bg));
}
.desc-more {
  background: transparent;
  border: none;
  color: var(--accent);
  cursor: pointer;
  font: inherit;
  font-size: .9em;
  padding: 0;
  margin-inline-start: .35em;
  text-decoration: underline;
  text-underline-offset: .14em;
  white-space: nowrap;
}
.desc-more:hover { opacity: .8; }
.site-link {
  align-self: flex-start;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--accent);
  text-decoration: none;
  line-height: 1.45;
  font-size: 14.5px;
}
.site-link:hover { text-decoration: underline; }

.site-nav {
  border-top: 1px solid var(--muted-border);
  padding-inline: clamp(10px, 3.5vw, 24px) 2px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 4px;
  max-width: 1100px;
  min-height: 46px;
  margin: 0 auto;
}
.site-nav-list {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  gap: clamp(6px, 2.4vw, 20px);
  padding-block: 5px;
}
.site-nav-list::-webkit-scrollbar { display: none; }
.site-nav a, .site-find {
  flex: none;
  color: inherit;
  text-decoration: none;
  opacity: .75;
  border-radius: 14px;
  transition: opacity .15s, background .15s;
}
.site-nav a {
  padding: 6px;
  font-size: clamp(14px, 3.85vw, 16px);
  line-height: 1.45;
  white-space: nowrap;
}
.site-nav a:hover, .site-find:hover { opacity: 1; background: var(--muted); }
.site-nav a.active {
  opacity: 1;
  background: var(--muted-border);
  background: color-mix(in srgb, var(--text) 18%, var(--bg));
  font-weight: 700;
}
.site-find {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.site-find svg { width: 27px; height: 27px; stroke-width: 1.55; }
#section-search {
  flex: 1;
  min-width: 0;
  padding: 5px 12px;
  border: 1px solid var(--muted-border);
  border-radius: 18px;
  font: inherit;
  font-size: 16px;
  color: var(--text);
  background: var(--muted);
  outline-color: var(--accent);
}
.site-nav [hidden], .card[hidden] { display: none; }
.site-post-filter {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 10px clamp(10px, 3vw, 22px); margin: 0 auto; max-width: 1100px;
  border-block-end: 1px solid var(--muted-border);
}
.site-post-filter select {
  min-width: 0; max-width: 72%; padding: 8px 12px; font: inherit;
  color: var(--text); background: var(--bg); border: 1px solid var(--author); border-radius: 12px;
}
.site-post-filter output { font-size: .9rem; opacity: .82; }
.site-post-filter + main { padding-top: 12px; }
.wcm-meta a.site-home-link {
  display: inline-flex; align-items: center; gap: 7px; font-weight: 650;
  max-width: 100%; overflow-wrap: anywhere; min-height: 40px;
}
.wcm-meta .site-logo {
  position: static; width: 32px; height: 32px; border-width: 1px; flex: none; font-size: 14px;
}
.section-no-results {
  flex: 0 0 100%;
  padding: 24px 12px;
  text-align: center;
  opacity: .75;
}

main {
  padding: 32px 24px;
  max-width: 1100px;
  margin: 0 auto;
}
.section { margin-bottom: 48px; }
.section-collection > h2 {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.section-collection .empty { padding-inline: 16px; text-align: center; }
.section h1 { font-size: 2em; margin: 0 0 16px; }
.section h2 { margin-bottom: 16px; font-size: 1.4em; }
.lead { font-size: 1.1em; opacity: 0.9; }

.section-home .lead,
.section-about p,
.section-contact p,
.site-description .desc-text {
  white-space: pre-wrap;
  word-break: break-word;
}

.grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 24px 16px;
}

.card {
  display: flex;
  flex-direction: column;
  cursor: pointer;
  transition: transform 0.15s ease;
  border: none;
  background: transparent;
  padding: 0;
  min-width: 0;
  width: 100%;
  overflow: hidden;
}
@media (hover: hover) and (min-width: 601px) {
  .card:hover { transform: translateY(-2px); }
}
.card-media {
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 12px;
  background: var(--muted);
  position: relative;
}
.card-media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.card-media video.card-video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #000;
  pointer-events: none;
}
.card-video-play {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 56px;
  height: 56px;
  background: rgba(0, 0, 0, 0.6);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 26px;
  pointer-events: none;
  z-index: 2;
  padding-inline-start: 4px;
}
.card-body {
  --avatar-size: 34px;
  --card-edge: 4px;
  --card-top: 10px;
  position: relative;
  padding: var(--card-top) var(--card-edge) 6px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  width: 100%;
}

.card-title,
.card-desc,
.card-author,
.author-name,
.card-date,
.wcm-title,
.wcm-desc,
.site-name,
.site-description {
  unicode-bidi: isolate;
}
.card-copy {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  min-height: 2.8em;
  line-height: 1.4;
  font-weight: 650;
  font-size: 15px;
}
.card-copy.has-avatar { padding-inline-start: calc(var(--avatar-size) + 7px); }
.card-text {
  border-block-start: 1px solid var(--muted-border);
  padding-block: 6px;
}
.card-text .card-copy {
  -webkit-line-clamp: 6;
  line-height: 1.65;
}
.card-text .card-desc { font-weight: 400; }
.card-text .card-title:not(:empty) { display: block; }
@media (min-width: 601px) {
  .card-text {
    border: 1px solid var(--muted-border);
    border-radius: 12px;
    padding: 6px 10px;
  }
}
.card-title, .card-desc {
  display: inline;
  margin: 0;
  font: inherit;
}
.card-title:empty, .card-desc:empty, .card-tags { display: none; }
.tag {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 10px;
  background: var(--muted);
  color: inherit;
  border: 1px solid var(--muted-border);
  white-space: nowrap;
  flex-shrink: 0;
}
.card-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.3;
  min-width: 0;
}
.card-author {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--author);
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: inherit;
  letter-spacing: 0.2px;
  max-width: 100%;
  min-width: 0;
}
.card-author .author-name {
  color: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.card-author-avatar {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  object-fit: cover;
  background: var(--muted);
  border: 1px solid var(--muted-border);
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: var(--text);
  text-transform: uppercase;
}
img.card-author-avatar { background: white; }
.card-body .card-author-avatar {
  position: absolute;
  top: var(--card-top);
  inset-inline-start: var(--card-edge);
  width: var(--avatar-size);
  height: var(--avatar-size);
  font-size: 16px;
}
.card-date {
  opacity: .58;
  font-size: inherit;
  flex-shrink: 0;
}

body.has-bottom-bar {
  --bar-height: clamp(56px, 15.3vw, 62px);
  padding-bottom: calc(var(--bar-height) + env(safe-area-inset-bottom, 0px));
}
.site-bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 900;
  display: flex;
  align-items: stretch;
  min-height: calc(var(--bar-height) + env(safe-area-inset-bottom, 0px));
  padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
  border-top: 1px solid var(--muted-border);
  background: var(--bg);
}
.site-bottom-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 4px 2px;
  background: transparent;
  color: inherit;
  opacity: .66;
  border: 0;
  cursor: pointer;
  font: inherit;
}
.site-bottom-btn:hover { opacity: 1; background: var(--muted); }
.site-bottom-btn.active, .site-bottom-btn:active { opacity: 1; color: #429bff; }
.site-bottom-btn[data-action="web"] { opacity: 1; color: #f64358; }
.site-bottom-icon svg { display: block; width: 23px; height: 23px; }
.site-bottom-label {
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.site-footer {
  padding: 20px 24px;
  border-top: 1px solid var(--muted-border);
  text-align: center;
  font-size: 13px;
  opacity: 0.7;
}

/* A fixed physical layout keeps the post on the left even for RTL sites. */
dialog.wcm {
  position: fixed;
  inset: 0;
  margin: auto;
  padding: 0;
  max-width: none;
  max-height: none;
  overflow: hidden;
  border: 0;
  background: var(--bg);
  color: var(--text);
  font: inherit;
}
#webby-desc-modal {
  width: min(640px, 94vw);
  max-height: 94vh;
  max-height: 94dvh;
  border: 1px solid var(--muted-border);
  border-radius: 18px;
  box-shadow: 0 24px 90px rgba(0,0,0,.38);
}
dialog.wcm::backdrop {
  background: rgba(8,10,15,.76);
  -webkit-backdrop-filter: blur(5px);
  backdrop-filter: blur(5px);
}
#webby-card-modal {
  --inset: clamp(16px, 1.75vw, 30px);
  --radius: 14px;
  margin: 0;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  border-radius: 0;
  box-shadow: none;
  z-index: 1000;
}
#webby-card-modal[open] { display: flex; flex-direction: column; }
#webby-card-modal [hidden] { display: none; }
.wcm-toolbar, .wcm-location, .wcm-meta, .wcm-tags {
  display: flex;
  align-items: center;
  gap: 12px;
}
.wcm-toolbar .wb-home-back {
  flex: none; width: 42px; height: 42px; display: grid; place-items: center;
  border-radius: 50%; background: #b71d37; color: #fff; text-decoration: none;
}
.wcm-toolbar .wb-home-back:focus-visible, .wcm-toolbar .wb-home-back + .wcm-close:focus-visible {
  outline: 2px solid currentColor; outline-offset: -3px;
}
.wcm-toolbar .wb-home-back:hover { background: #db193f; }
.wcm-toolbar .wb-home-back + .wcm-close { color: #e87b25; background: #e87b251c; }
.wcm-return-hint {
  display: flex; flex: none; align-items: center; gap: 6px; justify-content: center;
  font: 13px/1.5 system-ui,sans-serif; background: var(--muted); padding: 5px 12px;
}
.wcm-return-hint span { flex: none; }
.wcm-return-hint bdi { text-overflow: ellipsis; overflow: hidden; white-space: nowrap; font-weight: 700; }
.wcm-toolbar {
  padding: max(8px, env(safe-area-inset-top)) var(--inset) 8px;
  padding-left: max(var(--inset), env(safe-area-inset-left));
  padding-right: max(var(--inset), env(safe-area-inset-right));
  flex: none;
  border-bottom: 1px solid var(--muted-border);
}
.wcm-location {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 680;
}
.wcm-location bdi, .wcm-byline {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.wcm-section {
  opacity: .68;
  padding-inline-start: 12px;
  border-inline-start: 1px solid var(--muted-border);
  font-size: 14px;
  font-weight: 500;
}
.wcm-location bdi:empty, .wcm-copy > :empty:not(img) { display: none; }
.wcm-close, .wdm-close, .wcm-previous {
  flex: none;
  display: grid;
  place-items: center;
  padding: 0;
  width: 38px;
  height: 38px;
  border: 0;
  border-radius: 50%;
  background: var(--muted);
  color: inherit;
  cursor: pointer;
}
.wcm-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  gap: 7px;
  min-width: 40px;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: 24px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: inherit;
  background: var(--muted);
  cursor: pointer;
}
.wcm-action:hover { background: var(--muted-border); }
.wcm-save[aria-pressed=true] svg { color: var(--author); fill: currentColor; }
#wcm-link-panel {
  display: flex;
  align-items: center;
  flex: none;
  gap: 10px;
  padding: 10px var(--inset);
  border-bottom: 1px solid var(--muted-border);
}
#wcm-link {
  min-width: 0;
  flex: 1;
  color: inherit;
  background: var(--muted);
  border: 1px solid var(--muted-border);
  border-radius: 8px;
  padding: 10px;
  font-size: 16px;
}
.wcm-notice:not(:empty), .wcm-unavailable:not([hidden]) {
  position: fixed;
  z-index: 2;
  top: max(70px, calc(env(safe-area-inset-top) + 64px));
  left: 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: 90vw;
  padding: 9px 18px;
  border-radius: 12px;
  box-shadow: 0 3px 20px #0003;
  background: var(--bg);
  border: 1px solid var(--muted-border);
  font-size: 15px;
  pointer-events: none;
}
.wcm-previous { background: transparent; }
[dir="rtl"] .wcm-previous svg { transform: scaleX(-1); }
.wcm-close:hover, .wdm-close:hover, .wcm-previous:hover { background: var(--muted-border); }
.wdm-close {
  position: absolute;
  top: 12px;
  inset-inline-end: 12px;
  background: var(--bg);
  border: 1px solid var(--muted-border);
}
.wcm-close, .wdm-close {
  color: #ff596c;
  background: rgb(232 40 65 / 18%);
  border: 1px solid rgb(255 74 96 / 45%);
}
.wcm-close:hover, .wdm-close:hover { background: rgb(232 40 65 / 32%); }
.wcm-scroll {
  overflow: auto;
  padding: 56px 24px 24px;
  max-height: 85vh;
  max-height: 85dvh;
}
.wcm-scroll h2 { margin: 0 0 12px; font-size: 22px; }
.wdm-body { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; margin: 0; }
.wcm-layout {
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(326px, 30%, 448px);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
}
.wcm-solo .wcm-layout { grid-template-columns: minmax(0, 1fr); }
.wcm-post, .wcm-related {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--muted-border) transparent;
  padding: var(--inset);
  -webkit-overflow-scrolling: touch;
}
.wcm-post { outline: none; }
.wcm-stage {
  width: 100%;
  overflow: hidden;
  background: var(--muted);
  border-radius: var(--radius);
}
.wcm-video, .wcm-image {
  display: block;
  width: 100%;
  max-height: 72vh;
  max-height: 72dvh;
  object-fit: contain;
}
.wcm-video {
  background: #050507;
  aspect-ratio: 16 / 9;
  direction: ltr;
}
.wcm-image { height: auto; }
.wcm-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(14px, 2vw, 24px);
  min-width: 0;
}
.wcm-content .wcm-image, .wcm-content .wcm-video {
  border-radius: var(--radius);
}
.wcm-audio { display: block; width: 100%; min-width: 0; direction: ltr; }
.card-sound { display: inline-flex; color: var(--accent); vertical-align: middle; margin-inline-end: 6px; }
.wcm-error { display: block; text-align: center; padding: 28px; }
.wcm-copy {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 14px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.wcm-stage:not([hidden]) + .wcm-copy { margin-top: 18px; }
.wcm-copy .wcm-title {
  font-size: clamp(23px, 2vw, 34px);
  font-weight: 750;
  line-height: 1.38;
  text-align: start;
  margin: 0;
}
.wcm-meta { flex-wrap: wrap; gap: 8px 16px; }
.wcm-meta .card-author {
  gap: 10px;
  font: 600 16px/1.45 var(--font);
  letter-spacing: normal;
  color: var(--text);
}
.wcm-meta .author-name { color: inherit; }
.wcm-meta .card-author-avatar { width: 38px; height: 38px; font-size: 16px; }
.wcm-meta .card-date { font-size: 14px; opacity: .7; }
.wcm-desc {
  margin: 0;
  font-size: clamp(18px, 1.38vw, 22px);
  line-height: 1.85;
  text-align: start;
  white-space: pre-wrap;
  unicode-bidi: plaintext;
}
.wcm-tags { flex-wrap: wrap; gap: 7px; }
.wcm-tags .tag {
  font-size: 13px;
  padding: 4px 11px;
  border: none;
  border-radius: 8px;
  max-width: 100%;
  white-space: normal;
}
.wcm-related {
  border-left: 1px solid var(--muted-border);
  padding: var(--inset) clamp(14px,1.4vw,24px);
}
.wcm-related h3 {
  margin: 0 0 16px;
  font-size: 19px;
  font-weight: 720;
  line-height: 1.35;
}
.wcm-list { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.wcm-choice {
  display: grid;
  grid-template-columns: minmax(0, 44%) minmax(0, 1fr);
  align-items: start;
  gap: 12px;
  width: 100%;
  min-width: 0;
  border: 0;
  border-radius: 11px;
  padding: 0;
  text-align: start;
  font: inherit;
  color: inherit;
  background: transparent;
  cursor: pointer;
  transition: background .14s, box-shadow .14s;
}
@media (hover: hover) {
  .wcm-choice:hover {
    background: var(--muted);
    box-shadow: 0 0 0 6px var(--muted);
  }
}
.wcm button:focus-visible, [data-webby-card]:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 3px;
}
.wcm-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 10px;
  overflow: hidden;
  display: grid;
  place-items: center;
  position: relative;
  background: var(--muted);
  color: var(--text);
}
.wcm-thumb img, .wcm-thumb video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.wcm-thumb > svg { opacity: .6; }
.wcm-play {
  position: absolute;
  bottom: 6px;
  right: 6px;
  background: rgba(0,0,0,.8);
  border-radius: 5px;
  color: white;
  padding: 4px 6px;
  display: flex;
}
.wcm-caption {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 2px;
}
.wcm-choice-title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 15px;
  line-height: 1.38;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.wcm-byline { opacity: .68; font-size: 13px; line-height: 1.45; }

@media (max-width: 899px) {
  .wcm-layout {
    display: block;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding-bottom: env(safe-area-inset-bottom);
  }
  .wcm-post, .wcm-related { overflow: visible; }
  .wcm-related {
    border-top: 1px solid var(--muted-border);
    border-left: none;
    padding-bottom: 24px;
  }
  .wcm-video, .wcm-image { max-height: 62vh; max-height: 62dvh; }
  .wcm-copy { gap: 12px; }
  .wcm-desc { font-size: 18px; line-height: 1.78; }
  .wcm-close, .wcm-previous { width: 42px; height: 42px; }
}
@media (min-width: 720px) and (max-width: 899px) {
  .wcm-list { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 18px; }
}
@media (max-width: 650px) {
  .wcm-toolbar { gap: 6px; }
  .wcm-toolbar:has(.wb-home-back) { gap: 3px; padding-inline: 6px; }
  .wcm-toolbar:has(.wb-home-back) .wcm-location { overflow: hidden; }
  .wcm-toolbar .wcm-action { width: 42px; height: 42px; padding: 0; }
  .wcm-action span, #wcm-link-panel label { display: none; }
}
@media (max-width: 600px) {
  .wcm-post { padding-top: 0; }
  .wcm-copy { padding-top: 16px; }
  .wcm-stage:not([hidden]) + .wcm-copy { margin: 0; }
  .wcm-stage { width: auto; margin-inline: calc(-1 * var(--inset)); border-radius: 0; }
  .wcm-meta .card-author-avatar { width: 32px; height: 32px; }
  .wcm-choice { gap: 10px; }
  .wcm-choice-title { font-size: 14px; }
  .wcm-byline { font-size: 12px; }
}
@media (max-height: 500px) and (orientation: landscape) {
  .wcm-toolbar { padding-block: max(3px, env(safe-area-inset-top)) 3px; }
  .wcm-image, .wcm-video { max-height: 78vh; max-height: 78dvh; }
}

body.webby-modal-open {
  overflow: hidden;
  position: fixed;
  width: 100%;
}

img {
  -webkit-user-drag: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;      /* iOS: يمنع long-press menu */
  pointer-events: none;              /* يمنع النقر/السحب مباشرة على الصورة */
}

/* اسمح بالنقر داخل البطاقة (لأن الصورة نفسها لا تستقبل pointer) */
.card, .wcm-choice { position: relative; isolation: isolate; }
.wcm-choice-open { display: block; padding: 0; border: 0; border-radius: 10px; background: none; cursor: pointer; }
.card-open {
  position: absolute; inset: 0; width: 100%; height: 100%; z-index: 1;
  border: 0; border-radius: inherit; padding: 0; background: transparent; cursor: pointer;
}
a.site-home-link, a.card-author { text-decoration: none; }
a.site-home-link { color: inherit; }
a.card-author { z-index: 2; min-height: 28px; }
a.card-author img, a.site-home-link img { pointer-events: auto; }
a.card-author:hover .author-name, .site-home-link:hover bdi { text-decoration: underline; }
a.card-author:focus-visible, .site-home-link:focus-visible, .card-open:focus-visible {
  outline: 2px solid var(--accent); outline-offset: -2px;
}
.wcm-location a.site-home-link {
  display: inline-flex; align-items: center; gap: 7px; min-width: 0; min-height: 36px;
}
.wcm-location .site-logo {
  position: static; width: 29px; height: 29px; flex: none; font-size: 14px; border-width: 1px;
}
.wcm-caption a.card-author { opacity: 1; color: var(--author); align-self: flex-start; }
.wcm-caption .card-author-avatar { width: 22px; height: 22px; }
@media (max-width: 620px) {
  .wcm-section { display: none; }
  .wcm-location a.site-home-link { gap: 5px; font-size: 14px; }
}

@media (max-width: 1100px) {
  .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 800px) {
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .site-banner { aspect-ratio: 4 / 1; min-height: 70px; }
  .site-description { font-size: clamp(15px, 4vw, 16px); }
  main { padding: 0; }
  main > .section:not(.section-collection) { padding: 32px 16px; }
  .section-collection { margin: 0; }
  .grid { grid-template-columns: minmax(0, 1fr); gap: 0; }
  .card-media { border-radius: 0; }
  .card-body {
    --avatar-size: clamp(34px, 9.7vw, 42px);
    --card-top: 12px;
    --card-edge: clamp(4px, 1.1vw, 7px);
    padding-inline-end: 14px;
  }
  .card-copy { font-size: clamp(15px, 4vw, 16px); }
  .card-copy.has-avatar { min-height: max(2.8em, var(--avatar-size)); }
  .card-meta { margin-top: 2px; }
  .card:focus-visible { outline-offset: -3px; }
}
  
`.trim();
}
