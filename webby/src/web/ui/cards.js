// src/web/ui/cards.js
import { addLinkSave } from './save-actions.js';
// Web card for search results.
// Tracks failing thumbnail domains to avoid retrying dead servers.

const DEAD_DOMAINS = new Set();
const DOMAIN_FAIL_COUNT = new Map();
const DEAD_THRESHOLD = 2; // بعد فشلين → نعتبره ميتاً

function extractDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function markDomainFailed(domain) {
  if (!domain) return;
  const count = (DOMAIN_FAIL_COUNT.get(domain) || 0) + 1;
  DOMAIN_FAIL_COUNT.set(domain, count);
  if (count >= DEAD_THRESHOLD && !DEAD_DOMAINS.has(domain)) {
    DEAD_DOMAINS.add(domain);
    console.log(`%c[thumbnail] domain marked dead: ${domain}`,
                'color:#ff8888');
  }
}

export function createCard(item, onClick) {
  const card = document.createElement('article');
  card.className = 'web-card';
  card.setAttribute('data-id', item.id);
  card.setAttribute('data-connector', item.connector_id);
  card.setAttribute('data-type', item.type || 'image');

  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'web-card-thumb';

  const thumbUrl = item.thumbnail?.url;
  const domain = thumbUrl ? extractDomain(thumbUrl) : null;
  const isDead = domain && DEAD_DOMAINS.has(domain);

  if (thumbUrl && !isDead) {
    const img = document.createElement('img');
    img.alt = item.title || '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';

    // محاولة واحدة فقط — لا retry
    img.addEventListener('error', () => {
      markDomainFailed(domain);
      if (img.parentElement) {
        img.remove();
        const empty = document.createElement('div');
        empty.className = 'web-card-thumb-empty';
        thumbWrap.appendChild(empty);
      }
    });

    // ضغط + cache عبر IndexedDB — يسقط إلى URL الأصلي عند الفشل
    import('../core/thumbnail-cache.js')
      .then(({ getOrCreateThumbnail }) => getOrCreateThumbnail(thumbUrl))
      .then(cachedUrl => { img.src = cachedUrl || thumbUrl; })
      .catch(() => { img.src = thumbUrl; });

    thumbWrap.appendChild(img);
  } else {
    // لا صورة، أو domain ميت معروف — نعرض empty بلا أي warning
    const empty = document.createElement('div');
    empty.className = 'web-card-thumb-empty';
    thumbWrap.appendChild(empty);
  }

  // شارة المصدر (أعلى-بداية) — تبقى
  const badge = document.createElement('span');
  badge.className = 'web-card-badge';
  badge.textContent = item.source?.name || item.connector_id;
  thumbWrap.appendChild(badge);

  // شارة المدة (فيديو)
  if (item.type === 'video' && item.duration) {
    const dur = document.createElement('span');
    dur.className = 'web-card-duration';
    dur.textContent = formatDuration(item.duration);
    thumbWrap.appendChild(dur);
  }

  // أيقونة التشغيل (فيديو)
  if (item.type === 'video') {
    const play = document.createElement('span');
    play.className = 'web-card-play';
    play.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56">' +
      '<circle cx="28" cy="28" r="24" fill="rgba(0,0,0,0.55)"/>' +
      '<path d="M22 16v24l20-12z" fill="#ffffff"/>' +
      '</svg>';
    thumbWrap.appendChild(play);
  }

  card.appendChild(thumbWrap);

  // Body
  const body = document.createElement('div');
  body.className = 'web-card-body';

  const title = document.createElement('h3');
  title.className = 'web-card-title';
  title.textContent = item.title || 'بدون عنوان';
  title.title = item.title || '';
  title.dir = 'auto';
  body.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'web-card-meta';

  const creatorSpan = document.createElement('span');
  creatorSpan.className = 'web-card-creator';
  creatorSpan.textContent = item.creator?.name || '—';
  creatorSpan.title = item.creator?.name || '';
  creatorSpan.dir = 'auto';
  meta.appendChild(creatorSpan);

  const lic = item.license ? String(item.license).trim() : '';
  if (lic && lic.toLowerCase() !== 'unknown') {
    const licSpan = document.createElement('span');
    licSpan.className = 'web-card-license';
    licSpan.textContent = lic;
    meta.appendChild(licSpan);
  }

  body.appendChild(meta);
  card.appendChild(body);
  addLinkSave(card, item);

  card.addEventListener('click', () => {
    if (onClick) onClick(item);
  });

  return card;
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, '0');
  const h = Math.floor(m / 60);
  const min = String(m % 60).padStart(2, '0');
  if (h > 0) return `${h}:${min}:${sec}`;
  return `${m}:${sec}`;
}

export function getDeadDomains() {
  return Array.from(DEAD_DOMAINS);
}

if (typeof window !== 'undefined') {
  window.__webbyDeadDomains = getDeadDomains;
}
