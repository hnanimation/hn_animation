import { register, getEnabled } from '../core/registry.js';
import { createCard } from './cards.js';
import { initVideoModal, openVideoModal } from './video-modal.js';
import { buildCacheKey, getCached, setCached } from '../pipeline/cache.js';
import { recordSourceResult, shouldSkipSource } from '../pipeline/source-stats.js';
import { rebuildBase } from '../query/transforms.js';
import { canRequest, recordRequest } from '../pipeline/quota.js';
import {
  getUserData,
  updateUserData,
  getSearchHistory,
  addSearchHistory,
  getSourceFilters,
  itemSeen,
  markItemSeen,
  clearAllSeen
} from '../../core/user-data.js';
import { getItemsByPage, storeFetchResult, loadMeta, getItemsForQuery } from '../core/pool-store.js';

import openverse from '../connectors/openverse.js';
import wikimedia from '../connectors/wikimedia.js';
import pexels from '../connectors/pexels.js';
import peertube from '../connectors/peertube.js';
import sepiasearch from '../connectors/sepiasearch.js';
import cleveland from '../connectors/cleveland.js';
import met from '../connectors/met.js';
import bluesky from '../connectors/bluesky.js';
import { openWebSettings, initIndexNotice } from './web-settings.js';
import { initWebbySites } from './webby-sites.js';
import { initSiteFeed } from './site-feed.js';
import { readerHome } from '../../core/site-home.js';
import { initSourceFilter } from './source-filter.js';
import { runPipeline } from '../pipeline/pipeline.js';
import { parseQuery } from '../query/parser.js';
import { expandQuery } from '../query/expander.js';
import {
  markConnectorFailed,
  markConnectorSuccess,
  isConnectorCoolingDown
} from '../core/connector-cooldown.js';

register(openverse);
register(wikimedia);
register(pexels);
register(peertube);
register(sepiasearch);
register(cleveland);
register(met);
register(bluesky);

let rootEl, gridEl, statusEl, emptyEl, sites, siteFeed;
let external = true;

function externalEnabled() {
  const { api_keys, source_filters } = getUserData();
  return source_filters?.['web-external'] !== false && getEnabled(api_keys || {}, source_filters || {}).length > 0;
}
let initialized = false;

const DEFAULT_QUERIES = ['sea', 'nature', 'history'];
const BATCH = 16;
const PP_IMG = 15;
const PP_VID = 20;
const MAX_ITER = 30;
const SEEN_QUALITY_MIN = 0.5;
const SEEN_RATIO = 0.1;
const cardItems = new WeakMap();

const S = {
  pools: new Map(),
  rendered: new Set(),
  filter: 'all',
  interestVersion: 0,
  autoLoaded: false,
  filling: false,
  timer: null,
  online: navigator.onLine,
  loading: new Set(),
  quotaRefreshTimer: null,
  quotaRefreshPending: false
};

if (typeof window !== 'undefined') window.__webbyState = S;
/* ============ Init ============ */

export function initWebView(el) {
  if (initialized) return;
  initialized = true;
  rootEl = el;
  initVideoModal();

  el.innerHTML = `
    <div class="web-toolbar">
      <div class="web-filters">
        <button type="button" class="web-filter-btn active" data-filter="all" title="الكل" aria-label="الكل">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
        </button>
        <button type="button" class="web-filter-btn" data-filter="image" title="صور" aria-label="صور">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
        </button>
        <button type="button" class="web-filter-btn" data-filter="video" title="فيديو" aria-label="فيديو">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="20" x="2" y="2" rx="2.18" ry="2.18"/><path d="M7 2v20"/><path d="M17 2v20"/><path d="M2 12h20"/><path d="M2 7h5"/><path d="M2 17h5"/><path d="M17 17h5"/><path d="M17 7h5"/></svg>
        </button>
      </div>
      <button type="button" id="webby-sites-btn" aria-controls="webby-sites" aria-pressed="false">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h.01M10 6.5h.01M9 14.5h6M12 11.5v6"/>
        </svg>مواقع Webby
      </button>
      <div id="web-status" class="web-status"></div>
      <div class="web-actions">
        <button type="button" class="web-settings-btn" id="web-settings-btn" title="إعدادات المصادر" aria-label="إعدادات المصادر">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
        <button type="button" class="web-settings-btn web-source-filter-btn" id="web-source-filter-btn" title="فلترة المصادر" aria-label="فلترة المصادر">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
        </button>
      </div>
    </div>
    <div id="web-results" class="web-grid"></div>
    <div id="web-empty" class="web-empty" style="display:none;"><p>جاري التحميل...</p></div>
  `;

  gridEl = el.querySelector('#web-results');
  statusEl = el.querySelector('#web-status');
  emptyEl = el.querySelector('#web-empty');

  sites = initWebbySites(el, showWebView);
  const previousFeed = readerHome?.resumeFeed || (performance.getEntriesByType('navigation')[0]?.type === 'back_forward' && history.state);
  if (['image', 'video'].includes(previousFeed?.webbyFeedFilter)) S.filter = previousFeed.webbyFeedFilter;
  siteFeed = initSiteFeed(el, gridEl, () => S.filter, updateStatus);
  initIndexNotice(el);
  el.querySelectorAll('.web-filter-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === S.filter);
    b.append(b.getAttribute('aria-label'));
    b.setAttribute('aria-pressed', String(b.dataset.filter === S.filter));
    b.addEventListener('click', () => {
      const resume = sites.isOpen();
      sites.hide();
      setFilter(b.dataset.filter);
      if (resume) showWebView();
    });
  });

  el.querySelector('#web-settings-btn').addEventListener('click', () =>
    openWebSettings({ addSite: () => sites.show(true) }));

  const actionsWrap = el.querySelector('.web-actions');
  if (actionsWrap) {
    initSourceFilter(actionsWrap, siteFeed);
  }

  window.addEventListener('webby:feed-visibility', () => siteFeed.refresh());
  window.addEventListener('webby:feed-filter', applySources);
  window.addEventListener('webby:sources-changed', applySources);
  window.addEventListener('storage', event => {
    if (event.key !== 'webby_user_data_v1' && event.key !== null) return;
    if (external !== externalEnabled()) applySources();
  });
  function applySources() {
    external = externalEnabled();
    siteFeed.refresh();
    const filters = getSourceFilters();

    // 1) احذف بطاقات المصادر المعطلة
    Array.from(gridEl.children).forEach((card) => {
      const conn = card.getAttribute('data-connector');
        if (card.classList.contains('wb-site-card')) return;
        if (!external || filters[conn] === false) {
          const id = card.getAttribute('data-id');
          if (id) S.rendered.delete(id);
          card.remove();
        } else {
          const item = cardItems.get(card);
          if (item) card.setAttribute('data-novelty', itemSeen(item) ? 'seen' : 'new');
        }
    });

    if (!external) {
      clearTimeout(S.timer);
      updateStatus();
      return;
    }
    if (!S.autoLoaded) return autoLoad();

    // 2) أعد تعيين الجلب — لجلب نتائج جديدة من المصادر المُفعّلة
    S.pools.forEach((pool) => {
      pool.imgPage = 1;
      pool.vidPage = 1;
      pool.imgMore = true;
      pool.vidMore = true;
      pool.imgSkipAttempts = 0;
      pool.vidSkipAttempts = 0;
    });

    // 3) اعرض من الطوابير
    forceRenderNext();

    // 4) اجلب من المصادر
    scheduleFill();
  }

  window.addEventListener('webby:auth-changed', async () => {
    console.log('%c[auth] credentials changed - invalidating cache',
                'color:#6cb6ff');

    // امسح الكاش
    try {
      const C = await import('../pipeline/cache.js');
      await C.clearCache();
    } catch { /* ignore */ }

    // امسح كل pools
    S.pools.clear();
    S.rendered.clear();
    gridEl.innerHTML = '';
    siteFeed.sync();
    statusEl.textContent = '';
    statusEl.className = 'web-status';

    // ابدأ البحث من جديد
    external = externalEnabled();
    if (external && !S.autoLoaded) return autoLoad();
    scheduleFill();
  });

  gridEl.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('offline', () => { S.online = false; updateStatus(); });
  window.addEventListener('online', () => { S.online = true; updateStatus(); });
}

/* ============ Filter ============ */

function setFilter(f) {
  if (!['all', 'image', 'video'].includes(f)) return;
  if (S.filter === f) return;

  S.filter = f;
  rootEl.querySelectorAll('.web-filter-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === f);
    b.setAttribute('aria-pressed', String(b.dataset.filter === f));
  });
  gridEl.scrollTop = 0;
  if (f === 'all') {
    refreshGrid();
    return;
  }

  // إخفاء/إظهار البطاقات بدل مسحها
  Array.from(gridEl.children).forEach((card) => {
    const type = card.getAttribute('data-type') || 'image';
    const show =
      f === 'all' ||
      (f === 'image' && type === 'image') ||
      (f === 'video' && type === 'video');
    card.style.display = show ? '' : 'none';
  });

  // إذا لا بطاقات مرئية، املأ
  const visible = Array.from(gridEl.children).filter(c => c.style.display !== 'none').length;
  updateStatus();
  if (visible === 0) {
    fillLoop();
  }
}

/* ============ Auto-load ============ */

async function autoLoad() {
  if (S.autoLoaded) return;
  S.autoLoaded = true;

  let qs = getSearchHistory('web');
  if (qs.length === 0) {
    DEFAULT_QUERIES.forEach((q) => addSearchHistory(q, 'web'));
    qs = DEFAULT_QUERIES.slice();
  }
  qs = qs.slice(0, 3);

  // ← أظهر "جاري التحميل..." عبر statusEl (أفصح من emptyEl)
  if (statusEl) {
    statusEl.textContent = 'جاري التحميل...';
    statusEl.className = 'web-status loading';
  }
  if (emptyEl) emptyEl.style.display = 'none';

  S.filling = true;

  try {
    await Promise.all(qs.map((q) => addPool(q, true)));
  } finally {
    S.filling = false;
  }

  fillLoop();
}

export function showWebView(discovered, messages) {
  if (sites?.isOpen()) return sites.show();
  external = externalEnabled();
  siteFeed?.refresh(Array.isArray(discovered) ? discovered : undefined, messages);
  if (!external) return updateStatus();
  if (!S.autoLoaded) autoLoad();
  else fillLoop();
}

/* ============ Scroll ============ */

let scrollThrottle = 0;

function onScroll() {
  if (!external || S.filling || sites?.isOpen()) return;

  const now = Date.now();
  if (now - scrollThrottle < 300) return;

  const { scrollTop, clientHeight, scrollHeight } = gridEl;
  if (scrollHeight - (scrollTop + clientHeight) > 800) return;

  scrollThrottle = now;
  loadMore();
}

async function loadMore() {
  if (S.filling) return;
  S.filling = true;

  try {
    if (renderBatch()) return;
    if (await fetchNextPages()) renderBatch();
  } finally {
    S.filling = false;
    updateStatus();
  }
}

/* ============ Loop ============ */

function scheduleFill() {
  clearTimeout(S.timer);
  S.timer = setTimeout(() => {
    if (S.filling) {
      scheduleFill();
      return;
    }
    fillLoop();
  }, 150);
}

async function fillLoop() {
  if (!external || S.filling || sites?.isOpen()) return;

  S.filling = true;
  updateStatus();

  try {
    let iter = 0;
    let retries = 0;

    while (iter++ < MAX_ITER * 4) {
      if (!external || !S.online || sites?.isOpen()) break;

      const shown = gridEl.children.length;
      const scrollable = gridEl.scrollHeight > gridEl.clientHeight + 50;

      // preload كبير: 480 (قابل للتمرير) أو 800 (حد أقصى)
      if (shown >= BATCH * 30 && scrollable) break;
      if (shown >= BATCH * 50) break;

      if (renderBatch()) {
        retries = 0;
        updateStatus();
        continue;
      }

      const more = await fetchNextPages();
      if (more) {
        retries = 0;
        continue;
      }

      const anyMore = Array.from(S.pools.values()).some(
        (p) => (S.filter !== 'video' && p.imgMore) || (S.filter !== 'image' && p.vidMore)
      );
      if (!anyMore) break;

      await new Promise((r) => setTimeout(r, 150));
      if (++retries > 5) break;
    }
  } finally {
    S.filling = false;
    updateStatus();
  }
}

/* ============ Pools ============ */

function restoreItem(stored) {
  return {
    id: stored.id,
    connector_id: stored.connector_id,
    type: stored.type,
    original_url: stored.original_url || '',
    title: stored.title || '',
    thumbnail: { url: stored.thumbnail_url || '', source: 'external' },
    media_url: stored.media_url || '',
    video_mode: stored.video_mode || 'external',
    _score: Number(stored._score) || 0,
    _page: Number(stored._page) || 0,
    _mediaType: stored._mediaType || stored.type,
    creator: {
      name: stored.creator_name || '',
      url: stored.creator_url || ''
    },
    source: {
      platform: stored.connector_id,
      name: stored.connector_id,
      url: ''
    },
    duration: null,
    license: null
  };
}

async function addPool(query, silent = false, activeIntents = []) {
  const q = String(query || '').trim();
  if (!q || S.pools.has(q)) return;

  const pool = {
    query: q,
    images: [],
    videos: [],
    imgPage: 1,
    vidPage: 1,
    imgMore: true,
    vidMore: true,
    variants: null,
    base: null,
    activeIntents: activeIntents.length > 0 ? activeIntents.slice() : null
  };

  try {
    const savedMeta = await loadMeta(q);
    if (savedMeta) {
      pool.imgPage = Math.max(1, savedMeta.imgPage || 1);
      pool.vidPage = Math.max(1, savedMeta.vidPage || 1);
      if (savedMeta.blueskyUntil) pool.blueskyUntil = savedMeta.blueskyUntil;
      console.log(
        `%c[pool-restore] "${q}" pages: img=${pool.imgPage} vid=${pool.vidPage}` +
        (pool.blueskyUntil ? ` until=${pool.blueskyUntil}` : ''),
        'color:#6fdc8c'
      );
    }
    const savedItems = await getItemsForQuery(q);
    if (savedItems.length > 0) {
      const imgs = savedItems.filter(i => i._mediaType === 'image').map(restoreItem);
      const vids = savedItems.filter(i => i._mediaType === 'video').map(restoreItem);
      pool.images = imgs;
      pool.videos = vids;
      console.log(
        `%c[pool-restore] "${q}" items: ${imgs.length} img, ${vids.length} vid`,
        'color:#6fdc8c'
      );
    }
  } catch (err) {
    console.warn('[pool-restore] failed:', err);
  }

  S.pools.set(q, pool);

    // Expand query (async — يحدث مرة واحدة لكل pool)
  try {
    const parsed = parseQuery(q);
    const expanded = await expandQuery(parsed);
    pool.variants = expanded.variants;
    pool.base = expanded.base || q;   // ← الصيغة المُعاد بناؤها
    pool.cacheKey = null;              // سيُحدَّد عند الحفظ
    console.log(
      `%c[expand] "${q}" → base="${pool.base}" | ${expanded.variants.length} variants` +
      (pool.activeIntents ? ` | intents: ${pool.activeIntents.join(',')}` : ''),
      'color:#4f9dff'
    );
  } catch (err) {
    console.warn('[Webby] expandQuery failed:', err);
    pool.variants = null;
    pool.base = q;   // ← fallback
  }

  // ===== Count Probe (fire-and-forget) =====
  probeCountsForQuery(pool.base || q).catch(() => {});

  if (!silent) {
    try {
      const data = getUserData();
      if (!data.preferences) data.preferences = {};
      data.preferences.last_web_query = q;
      updateUserData({ preferences: data.preferences });
    } catch {}
  }

  // جلب متتالي — لتجنب race على cursor المشترك
  await Promise.all([fetchImages(pool), fetchVideos(pool)]);

  // ===== Save to cache =====
  if (pool.images.length > 0 || pool.videos.length > 0) {
    try {
      let sources = [];
      try {
        const data = getUserData();
        sources = getEnabled(data.api_keys || {}, data.source_filters || {})
          .map(c => c.id);
      } catch { /* ignore */ }

      const key = buildCacheKey(
        pool.base || q,
        pool.activeIntents || [],
        sources
      );
      pool.cacheKey = key;

      const allItems = [...pool.images, ...pool.videos];

      setCached(key, {
        base: pool.base || q,
        original: q,
        items: allItems,
        sourceStats: {}, // TODO: أضف source stats هنا لاحقاً
      });

      console.log(
        `%c[cache] SAVED "${q}" → ${allItems.length} items`,
        'color:#6fdc8c'
      );
    } catch (err) {
      console.warn('[cache] save failed:', err);
    }
  }
}

export async function runSearch(query, options = {}) {
  if (!initialized) return;
  const q = String(query || '').trim();
  if (!q) return;
  if (options.silent) return loadInterest(q, options);
  sites?.hide();
  const version = ++S.interestVersion;
  gridEl.scrollTop = 0;
  await loadInterest(q, options);
  // Older requests can enrich the pools without moving the reader again.
  if (version === S.interestVersion && S.pools.has(q)) refreshGrid(S.pools.get(q));
  else scheduleFill();
}

function resetCards() {
  seenObserver?.disconnect();
  for (const card of gridEl.children) clearTimeout(seenTimers.get(card));
  S.rendered.clear();
  gridEl.replaceChildren();
  siteFeed.sync();
  gridEl.scrollTop = 0;
}

function refreshGrid(interest) {
  resetCards();
  if (sites?.isOpen()) return;
  renderBatch(interest);
  scheduleFill();
}

async function loadInterest(q, options) {

  const activeIntents = Array.isArray(options.activeIntents)
    ? options.activeIntents
    : [];

  // ===== Cache lookup =====
  if (!options.forceRefresh && !options.silent) {
    try {
      const parsed = parseQuery(q);
      // حصل على base مبكراً
      const base = rebuildBase(parsed) || q;

      // احصل على المصادر المفعّلة
      let sources = [];
      try {
        const data = getUserData();
        sources = getEnabled(data.api_keys || {}, data.source_filters || {})
          .map(c => c.id);
      } catch { /* ignore */ }

      const key = buildCacheKey(base, activeIntents, sources);
      const cached = await getCached(key);

      if (cached && cached.items && cached.items.length > 0) {
        console.log(`%c[search] cache HIT "${q}" → ${cached.items.length} items`,
                    'color:#4f9dff');

        // أنشئ pool من الكاش
        const pool = {
          query: q,
          base,
          images: cached.items.filter(it => it.type === 'image'),
          videos: cached.items.filter(it => it.type === 'video'),
          imgPage: 999,
          vidPage: 999,
          imgMore: false,
          vidMore: false,
          variants: null,
          activeIntents: activeIntents.length > 0 ? activeIntents.slice() : null,
          fromCache: true,
        };
        S.pools.set(q, pool);
        return;
      }
    } catch (err) {
      console.warn('[search] cache lookup failed:', err);
    }
  }

  if (S.pools.has(q)) {
    // لو النية تغيّرت → أعد الضبط
    const pool = S.pools.get(q);
    const oldKey = (pool.activeIntents || []).sort().join(',');
    const newKey = activeIntents.slice().sort().join(',');

    if (oldKey !== newKey) {
      // مسح الـ pool لأن الفلترة تغيّرت
      S.pools.delete(q);
    } else if (!options.silent) {
      await Promise.all([
        pool.imgMore && pool.images.length < 8 && fetchImages(pool),
        pool.vidMore && pool.videos.length < 8 && fetchVideos(pool)
      ]);
      return;
    }
  }

  if (!options.silent && emptyEl) emptyEl.style.display = 'none';

  if (!options.silent && gridEl.children.length === 0) {
    statusEl.textContent = 'جاري التحميل...';
    statusEl.className = 'web-status loading';
  }

  await addPool(q, options.silent, activeIntents);
}

/* ============ Fetch ============ */

async function fetchImages(pool) {
  const key = `${pool.query}::img`;
  if (!pool.imgMore || S.loading.has(key)) return false;
  S.loading.add(key);
  try {
    if (pool.imgPage > 50) {
      pool.imgMore = false;
      return false;
    }

    // ===== Farm skip: تجاوز صفحات المزرعة (blocklist) =====
    if (pool.imgFarmPages?.has(pool.imgPage)) {
      let farmSkips = 0;
      while (pool.imgFarmPages.has(pool.imgPage) && farmSkips < 10) {
        console.log(`%c[farm-skip] "${pool.query}" img: page=${pool.imgPage}`, 'color:#ff8888');
        pool.imgPage++;
        farmSkips++;
      }
      if (farmSkips >= 10) {
        console.log(`%c[farm-stop] "${pool.query}" img: 10 pages blocked consecutively`, 'color:#ff8888');
        pool.imgMore = false;
        return false;
      }
    }

    pool.imgSkipAttempts = pool.imgSkipAttempts || 0;
    while (pool.imgSkipAttempts < 5) {
      const pageItems = await getItemsByPage(pool.query, 'image', pool.imgPage);
      if (pageItems.length === 0) break;
      const allSeen = pageItems.every(it => itemSeen(it));
      if (!allSeen) break;
      console.log(`%c[skip] "${pool.query}" img: page=${pool.imgPage} (all seen)`, 'color:#888');
      pool.imgPage++;
      pool.imgSkipAttempts++;
    }
    if (pool.imgSkipAttempts >= 5) {
      pool.imgMore = false;
      console.log(`%c[skip-stop] "${pool.query}" img: 5 skip attempts`, 'color:#ff8888');
      return false;
    }
    pool.imgSkipAttempts = 0;

    const currentPage = pool.imgPage;
    const queries = pickTopQueries(pool, 3);
    const rawResults = await Promise.all(
      queries.map(q => searchConnectors(q, pool.imgPage, PP_IMG, 'image', {
        until: pool.blueskyUntil || null,
      }))
    );

    // ===== تجميع النتائج + bySource =====
    const seen = new Set();
    const rawItems = [];
    const bySourceMap = new Map();

    for (const result of rawResults) {
      for (const item of result.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        rawItems.push(item);
      }
      for (const src of result.bySource) {
        const cur = bySourceMap.get(src.id) || { rawCount: 0, errors: [] };
        cur.rawCount += src.rawCount;
        if (src.error) cur.errors.push(src.error);
        bySourceMap.set(src.id, cur);
      }
    }

    const pipelineQuery = pool.base || pool.query;
    const items = runPipeline(pipelineQuery, rawItems, {
      variants: pool.variants,
      activeIntents: pool.activeIntents,
    }).items;

    for (const it of items) {
      it._page = currentPage;
      it._mediaType = 'image';
    }

    // ===== Farm Detection (>40% منشئ واحد = مزرعة) =====
    if (items.length >= 10) {
      const creatorCounts = new Map();
      for (const it of items) {
        const k = creatorKey(it);
        if (k.startsWith('_solo:')) continue;
        creatorCounts.set(k, (creatorCounts.get(k) || 0) + 1);
      }

      const detectedFarms = [];
      for (const [k, count] of creatorCounts.entries()) {
        if (count / items.length >= FARM_THRESHOLD) {
          detectedFarms.push({ key: k, count });
        }
      }

      if (detectedFarms.length > 0) {
        pool.imgFarmPages = pool.imgFarmPages || new Set();
        pool.imgFarmCreators = pool.imgFarmCreators || new Set();
        for (const f of detectedFarms) {
          pool.imgFarmCreators.add(f.key);
          for (let p = currentPage; p <= currentPage + FARM_PAGE_BLOCK_RANGE; p++) {
            pool.imgFarmPages.add(p);
          }
          console.log(
            `%c[farm] "${pool.query}" img: ${f.key} (${f.count}/${items.length}) — blocked pages ${currentPage}-${currentPage + FARM_PAGE_BLOCK_RANGE}`,
            'color:#ff8888'
          );
        }
      }
    }

    // ===== التسجيل بعد Pipeline =====
    const passedBySource = new Map();
    for (const it of items) {
      passedBySource.set(
        it.connector_id,
        (passedBySource.get(it.connector_id) || 0) + 1
      );
    }

    for (const [sourceId, info] of bySourceMap.entries()) {
      const isNetworkError = info.errors.some(e =>
        e === 'AbortError' ||
        e === 'media-mismatch' ||
        e === 'learned-skip' ||
        e === 'cooldown' ||
        (typeof e === 'string' && e.startsWith('quota-')) ||
        (typeof e === 'string' && (
          e.includes('timeout') ||
          e.includes('aborted') ||
          e.includes('ERR_')
        ))
      );
      if (isNetworkError) continue;

      const passedCount = passedBySource.get(sourceId) || 0;
      recordSourceResult(sourceId, pipelineQuery, {
        rawCount: info.rawCount,
        passedCount,
      }, 'image').catch(() => {});
    }

    // ===== حفظ until Bluesky =====
    const blueskyItems = items.filter(it => it.connector_id === 'bluesky');
    const untilItem = blueskyItems.find(it => it._blueskyUntil);
    if (untilItem) {
      const newUntil = untilItem._blueskyUntil;
      if (newUntil && newUntil !== pool.blueskyUntil) {
        pool.blueskyUntil = newUntil;
        console.log(`%c[bluesky-img] until: ${newUntil}`,
                    'color:#6cb6ff');
      }
    }

    const existing = new Set(pool.images.map((i) => i.id));
    const fresh = items.filter((i) =>
      i.type === 'image' && !existing.has(i.id)
    );
    pool.images.push(...fresh);
    pool.imgPage++;

    try {
      await storeFetchResult(pool.query, fresh, 'image', currentPage, {
        blueskyUntil: pool.blueskyUntil || null
      });
    } catch (err) {
      console.warn('[pool-store] save failed:', err);
    }

    // ===== Relevance Decay Detection =====
    const rawCount = rawItems.length;

    if (rawCount === 0) {
      const allQuota = bySourceMap.size > 0 &&
        Array.from(bySourceMap.values()).every(v =>
          v.errors.some(e => typeof e === 'string' && e.startsWith('quota-'))
        );
      if (allQuota) {
        console.log(
          `%c[quota] "${pool.query}" img: page=${pool.imgPage} (all sources exhausted)`,
          'color:#ffb36b'
        );
        pool.imgQuotaHold = true;
        return false;
      }
      pool.imgQuotaHold = false;
      pool.imgEmptyStreak = (pool.imgEmptyStreak || 0) + 1;
      pool.imgBadStreak = 0;
      console.log(
        `%c[empty] "${pool.query}" img: page=${pool.imgPage} (${pool.imgEmptyStreak}/4)`,
        'color:#888'
      );
      if (pool.imgEmptyStreak >= 4) {
        console.log(`%c[stop] "${pool.query}" img: 4 صفحات فارغة`,
                    'color:#ff8888');
        pool.imgMore = false;
      }
      return false;
    }

    pool.imgQuotaHold = false;

    pool.imgEmptyStreak = 0;

    if (S.quotaRefreshTimer) {
      clearTimeout(S.quotaRefreshTimer);
      S.quotaRefreshTimer = null;
      S.quotaRefreshPending = false;
      console.log('%c[quota-refresh] cancelled (img fetch succeeded)', 'color:#6fdc8c');
    }

    const passRate = items.length / rawCount;

    const isBadPage = pool.imgLastPassRate !== undefined
      && passRate < pool.imgLastPassRate * 0.15;

    if (isBadPage) {
      pool.imgBadStreak = (pool.imgBadStreak || 0) + 1;
      console.log(
        `%c[decay] "${pool.query}" img: pass=${passRate.toFixed(2)} ` +
        `(raw=${rawCount}, passed=${items.length}, page=${pool.imgPage}, ` +
        `streak=${pool.imgBadStreak}/5)`,
        'color:#ffb36b'
      );
    } else {
      pool.imgBadStreak = 0;
      console.log(
        `%c[page-ok] "${pool.query}" img: page=${pool.imgPage} ` +
        `raw=${rawCount} passed=${items.length} pass=${passRate.toFixed(2)}`,
        'color:#6fdc8c'
      );
    }

    if (pool.imgBadStreak >= 5 && pool.imgPage > 5) {
      console.log(
        `%c[stop] "${pool.query}" img: 5 صفحات سيئة متتالية`,
        'color:#ff8888'
      );
      pool.imgMore = false;
    }

    pool.imgLastPassRate =
      (pool.imgLastPassRate ?? passRate) * 0.7 + passRate * 0.3;

    return fresh.length > 0;
  } catch (err) {
    if (err?.name === 'AbortError') {
      // timeout — لا توقف الـpool
    } else {
      pool.imgMore = false;
    }
    return false;
  } finally {
    S.loading.delete(key);
  }
}

async function fetchVideos(pool) {
  const key = `${pool.query}::vid`;
  if (!pool.vidMore || S.loading.has(key)) return false;
  S.loading.add(key);
  try {
    if (pool.vidPage > 100) {
      pool.vidMore = false;
      return false;
    }

    // ===== Farm skip: تجاوز صفحات المزرعة =====
    if (pool.vidFarmPages?.has(pool.vidPage)) {
      let farmSkips = 0;
      while (pool.vidFarmPages.has(pool.vidPage) && farmSkips < 10) {
        console.log(`%c[farm-skip] "${pool.query}" vid: page=${pool.vidPage}`, 'color:#ff8888');
        pool.vidPage++;
        farmSkips++;
      }
      if (farmSkips >= 10) {
        console.log(`%c[farm-stop] "${pool.query}" vid: 10 pages blocked consecutively`, 'color:#ff8888');
        pool.vidMore = false;
        return false;
      }
    }

    pool.vidSkipAttempts = pool.vidSkipAttempts || 0;
    while (pool.vidSkipAttempts < 5) {
      const pageItems = await getItemsByPage(pool.query, 'video', pool.vidPage);
      if (pageItems.length === 0) break;
      const allSeen = pageItems.every(it => itemSeen(it));
      if (!allSeen) break;
      console.log(`%c[skip] "${pool.query}" vid: page=${pool.vidPage} (all seen)`, 'color:#888');
      pool.vidPage++;
      pool.vidSkipAttempts++;
    }
    if (pool.vidSkipAttempts >= 5) {
      pool.vidMore = false;
      console.log(`%c[skip-stop] "${pool.query}" vid: 5 skip attempts`, 'color:#ff8888');
      return false;
    }
    pool.vidSkipAttempts = 0;

    const currentPage = pool.vidPage;
    const queries = pickTopQueries(pool, 3);
    const rawResults = await Promise.all(
      queries.map(q => searchConnectors(q, pool.vidPage, PP_VID, 'video', {
        until: pool.blueskyUntil || null,
      }))
    );

    // ===== تجميع النتائج + bySource =====
    const seen = new Set();
    const rawItems = [];
    const bySourceMap = new Map();

    for (const result of rawResults) {
      for (const item of result.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        rawItems.push(item);
      }
      for (const src of result.bySource) {
        const cur = bySourceMap.get(src.id) || { rawCount: 0, errors: [] };
        cur.rawCount += src.rawCount;
        if (src.error) cur.errors.push(src.error);
        bySourceMap.set(src.id, cur);
      }
    }

    const pipelineQuery = pool.base || pool.query;
    const items = runPipeline(pipelineQuery, rawItems, {
      variants: pool.variants,
      activeIntents: pool.activeIntents,
    }).items;

    for (const it of items) {
      it._page = currentPage;
      it._mediaType = 'video';
    }

    // ===== Farm Detection (>40% منشئ واحد = مزرعة) =====
    if (items.length >= 10) {
      const creatorCounts = new Map();
      for (const it of items) {
        const k = creatorKey(it);
        if (k.startsWith('_solo:')) continue;
        creatorCounts.set(k, (creatorCounts.get(k) || 0) + 1);
      }

      const detectedFarms = [];
      for (const [k, count] of creatorCounts.entries()) {
        if (count / items.length >= FARM_THRESHOLD) {
          detectedFarms.push({ key: k, count });
        }
      }

      if (detectedFarms.length > 0) {
        pool.vidFarmPages = pool.vidFarmPages || new Set();
        pool.vidFarmCreators = pool.vidFarmCreators || new Set();
        for (const f of detectedFarms) {
          pool.vidFarmCreators.add(f.key);
          for (let p = currentPage; p <= currentPage + FARM_PAGE_BLOCK_RANGE; p++) {
            pool.vidFarmPages.add(p);
          }
          console.log(
            `%c[farm] "${pool.query}" vid: ${f.key} (${f.count}/${items.length}) — blocked pages ${currentPage}-${currentPage + FARM_PAGE_BLOCK_RANGE}`,
            'color:#ff8888'
          );
        }
      }
    }

    // ===== التسجيل بعد Pipeline =====
    const passedBySource = new Map();
    for (const it of items) {
      passedBySource.set(
        it.connector_id,
        (passedBySource.get(it.connector_id) || 0) + 1
      );
    }

    for (const [sourceId, info] of bySourceMap.entries()) {
      const isNetworkError = info.errors.some(e =>
  e === 'AbortError' ||
  e === 'media-mismatch' ||
  e === 'learned-skip' ||
  e === 'cooldown' ||
  (typeof e === 'string' && e.startsWith('quota-')) ||
  (typeof e === 'string' && (
    e.includes('timeout') ||
    e.includes('aborted') ||
    e.includes('ERR_')
  ))
);
      if (isNetworkError) continue;

      const passedCount = passedBySource.get(sourceId) || 0;
      recordSourceResult(sourceId, pipelineQuery, {
        rawCount: info.rawCount,
        passedCount,
      }, 'video').catch(() => {});
    }

    // ===== حفظ until Bluesky (time-based pagination) =====
    const blueskyItems = items.filter(it => it.connector_id === 'bluesky');
    const untilItem = blueskyItems.find(it => it._blueskyUntil);
    if (untilItem) {
      const newUntil = untilItem._blueskyUntil;
      if (newUntil && newUntil !== pool.blueskyUntil) {
        pool.blueskyUntil = newUntil;
        console.log(`%c[bluesky-vid] until: ${newUntil}`,
                    'color:#6cb6ff');
      }
    }

    const existing = new Set(pool.videos.map((i) => i.id));
    const fresh = items.filter((i) =>
      i.type === 'video' && !existing.has(i.id)
    );
    pool.videos.push(...fresh);
    pool.vidPage++;

    try {
      await storeFetchResult(pool.query, fresh, 'video', currentPage, {
        blueskyUntil: pool.blueskyUntil || null
      });
    } catch (err) {
      console.warn('[pool-store] save failed:', err);
    }

    // ===== Relevance Decay Detection =====
    const rawCount = rawItems.length;

    if (rawCount === 0) {
      const allQuota = bySourceMap.size > 0 &&
        Array.from(bySourceMap.values()).every(v =>
          v.errors.some(e => typeof e === 'string' && e.startsWith('quota-'))
        );
      if (allQuota) {
        console.log(
          `%c[quota] "${pool.query}" vid: page=${pool.vidPage} (all sources exhausted)`,
          'color:#ffb36b'
        );
        pool.vidQuotaHold = true;
        return false;
      }
      pool.vidQuotaHold = false;
      pool.vidEmptyStreak = (pool.vidEmptyStreak || 0) + 1;
      pool.vidBadStreak = 0;
      console.log(
        `%c[empty] "${pool.query}" vid: page=${pool.vidPage} (${pool.vidEmptyStreak}/4)`,
        'color:#888'
      );
      if (pool.vidEmptyStreak >= 4) {
        console.log(`%c[stop] "${pool.query}" vid: 4 صفحات فارغة`,
                    'color:#ff8888');
        pool.vidMore = false;
      }
      return false;
    }

    pool.vidQuotaHold = false;
    pool.vidEmptyStreak = 0;

    if (S.quotaRefreshTimer) {
      clearTimeout(S.quotaRefreshTimer);
      S.quotaRefreshTimer = null;
      S.quotaRefreshPending = false;
      console.log('%c[quota-refresh] cancelled (vid fetch succeeded)', 'color:#6fdc8c');
    }

    const passRate = items.length / rawCount;

    const isBadPage = pool.vidLastPassRate !== undefined
      && passRate < pool.vidLastPassRate * 0.15;

    if (isBadPage) {
      pool.vidBadStreak = (pool.vidBadStreak || 0) + 1;
      console.log(
        `%c[decay] "${pool.query}" vid: pass=${passRate.toFixed(2)} ` +
        `(raw=${rawCount}, passed=${items.length}, page=${pool.vidPage}, ` +
        `streak=${pool.vidBadStreak}/5)`,
        'color:#ffb36b'
      );
    } else {
      pool.vidBadStreak = 0;
      console.log(
        `%c[page-ok] "${pool.query}" vid: page=${pool.vidPage} ` +
        `raw=${rawCount} passed=${items.length} pass=${passRate.toFixed(2)}`,
        'color:#6fdc8c'
      );
    }

    if (pool.vidBadStreak >= 5 && pool.vidPage > 5) {
      console.log(
        `%c[stop] "${pool.query}" vid: 5 صفحات سيئة متتالية`,
        'color:#ff8888'
      );
      pool.vidMore = false;
    }

    pool.vidLastPassRate =
      (pool.vidLastPassRate ?? passRate) * 0.7 + passRate * 0.3;

    return fresh.length > 0;
  } catch (err) {
    if (err?.name === 'AbortError') {
      // timeout — لا توقف الـpool
    } else {
      pool.vidMore = false;
    }
    return false;
  } finally {
    S.loading.delete(key);
  }
}

async function searchConnectors(query, page, perPage, filter, options = {}) {
  let apiKeys = {};
  let sourceFilters = {};
  try {
    const data = getUserData();
    Object.assign(apiKeys, data.api_keys || {});
    sourceFilters = data.source_filters || {};
  } catch {}

  const enabled = external ? getEnabled(apiKeys, sourceFilters) : [];

  const tasks = enabled.map(async (c) => {
    // ===== Media type check =====
    const mediaTypes = Array.isArray(c.mediaTypes) ? c.mediaTypes : ['image'];
    if (filter !== 'all' && !mediaTypes.includes(filter)) {
      return { id: c.id, items: [], error: 'media-mismatch' };
    }

    if (isConnectorCoolingDown(c.id)) {
      return { id: c.id, items: [], error: 'cooldown' };
    }

    // ===== Quota check =====
    const quota = await canRequest(c.id);
    if (!quota.allowed) {
      return { id: c.id, items: [], error: `quota-${quota.reason}` };
    }

    // ===== Skip check =====
    try {
      const skip = await shouldSkipSource(c.id, query, filter);
      if (skip) {
        return { id: c.id, items: [], error: 'learned-skip' };
      }
    } catch { /* ignore */ }

    const perTimeout = c.id === 'peertube' ? 4000 : 12000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), perTimeout);

    const t0 = performance.now();
    try {
      const items = await c.search(query, {
        page,
        perPage,
        signal: controller.signal,
        apiKeys,
        filter,
        until: options?.until || null,
      });
      const elapsed = performance.now() - t0;

      // Record quota
      recordRequest(c.id, { success: true, status: 200, elapsed }).catch(() => {});

      markConnectorSuccess(c.id);
      return { id: c.id, items: items || [], error: null };
    } catch (err) {
      const elapsed = performance.now() - t0;
      const msg = err.message || '';
      const isRateLimit = msg.includes('429') || msg === 'RATE_LIMIT';
      const status = isRateLimit ? 429 : 0;
      recordRequest(c.id, { success: false, status, elapsed }).catch(() => {});

      if (err.name !== 'AbortError') {
        markConnectorFailed(c.id);
      }
      return { id: c.id, items: [], error: err.message };
    } finally {
      clearTimeout(timeout);
    }
  });

  // ===== Soft timeout: بعد 2.5s، أعِد ما جاهز (لا تنتظر met) =====
  const SOFT_TIMEOUT_MS = 2500;
  const results = [];
  const promises = tasks.map(t => t.then(r => {
    results.push(r);
    if (options.onPartial) options.onPartial(results);
    return r;
  }));

  const softTimer = new Promise(resolve => setTimeout(() => resolve('soft'), SOFT_TIMEOUT_MS));
  const winner = await Promise.race([Promise.all(promises), softTimer]);

  if (winner === 'soft') {
    const pending = enabled.filter(c => !results.find(r => r.id === c.id));
    console.log(
      `%c[batch] soft-timeout ${SOFT_TIMEOUT_MS}ms: ${results.length}/${enabled.length} ready, pending: ${pending.map(c => c.id).join(',')}`,
      'color:#ffb36b'
    );

    // إذا met وحده البطيء — انتظره. لا يؤثر على آخرين (كلهم جاهزون)
    if (pending.length === 1 && pending[0].id === 'met') {
      console.log('%c[batch] only met pending — waiting for it', 'color:#ffb36b');
      await Promise.all(promises);
    }
  }

  const all = [];
  const bySource = [];
  results.forEach((r) => {
    if (r.items && r.items.length > 0) all.push(...r.items);
    bySource.push({
      id: r.id,
      rawCount: (r.items || []).length,
      error: r.error || null,
    });
  });
  return { items: all, bySource };
}

/* ============ Fetch One ============ */

async function fetchNextPages() {
  if (!external) return false;
  const pools = Array.from(S.pools.values());
  if (pools.length === 0) return false;

  // Refill both depleted queues together so subsequent pages can also be mixed.
  async function nextPage(type) {
    const video = type === 'video';
    const key = video ? 'vid' : 'img';
    const list = video ? 'videos' : 'images';
    const fetchPage = video ? fetchVideos : fetchImages;
    const candidates = pools.filter(p => p[key + 'More'] && !S.loading.has(p.query + '::' + key));
    candidates.sort((a, b) => a[list].length - b[list].length);
    for (const pool of candidates) {
      if (S.filter !== 'all' && S.filter !== type) break;
      if (await fetchPage(pool)) return true;
    }
    return false;
  }

  if (S.filter !== 'all') return nextPage(S.filter);
  const loaded = await Promise.all([nextPage('video'), nextPage('image')]);
  return loaded.some(Boolean);
}

let seenObserver = null;
const seenTimers = new WeakMap();

function initSeenObserver() {
  if (seenObserver) return;
  if (typeof IntersectionObserver === 'undefined') return;
  seenObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const card = entry.target;
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
        if (seenTimers.has(card)) continue;
        const id = card.getAttribute('data-id');
        if (!id) continue;
        const t = setTimeout(() => {
          if (!card.isConnected) return;
          const item = cardItems.get(card);
          if (item) markItemSeen(item);
          card.setAttribute('data-novelty', 'seen');
          seenTimers.delete(card);
        }, 2000);
        seenTimers.set(card, t);
      } else {
        const t = seenTimers.get(card);
        if (t) { clearTimeout(t); seenTimers.delete(card); }
      }
    }
  }, { threshold: [0.5], rootMargin: '0px' });
}

function observeCard(card, item) {
  if (!seenObserver) initSeenObserver();
  if (seenObserver) {
    cardItems.set(card, item);
    seenObserver.observe(card);
  }
}

function onCardClick(item) {
  markItemSeen(item);
  if (item.type === 'video') openVideoModal(item);
  else {
    const url = item.original_url || item.media_url;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }
}

/* ============ Creator Cap ============ */

const MAX_PER_CREATOR = 2;
const MAX_PER_CREATOR_RELAXED = 4;
const CREATOR_CAP_RELAX_THRESHOLD = BATCH / 2;
const UNKNOWN_CREATOR_NAMES = new Set(['', 'unknown', 'anonymous', 'n/a', 'null']);
const MAX_CREATOR_ON_SCREEN = 15;
const FARM_THRESHOLD = 0.4;
const FARM_PAGE_BLOCK_RANGE = 5;

function creatorKey(item) {
  const url = String(item.creator?.url || '').trim();
  if (url && !url.includes('archive.org/details/')) {
    return `u:${url}`;
  }
  const name = String(item.creator?.name || '').trim().toLowerCase();
  if (name && !UNKNOWN_CREATOR_NAMES.has(name)) {
    return `n:${item.connector_id}:${name}`;
  }
  return `_solo:${item.id}`;
}

function applyCreatorCap(items, cap) {
  const counts = new Map();
  const out = [];
  for (const it of items) {
    const k = creatorKey(it);
    const c = counts.get(k) || 0;
    if (c >= cap) continue;
    counts.set(k, c + 1);
    out.push(it);
  }
  return out;
}

function capWithRelax(pick) {
  let capped = applyCreatorCap(pick, MAX_PER_CREATOR);
  if (capped.length >= CREATOR_CAP_RELAX_THRESHOLD) return capped;
  capped = applyCreatorCap(pick, MAX_PER_CREATOR_RELAXED);
  if (capped.length >= CREATOR_CAP_RELAX_THRESHOLD) return capped;
  return pick;
}

/* ============ Render ============ */

function renderBatch(interest) {
  if (!external) return false;
  const pools = Array.from(S.pools.values());
  if (pools.length === 0) return false;
  const filters = getSourceFilters();
  const allImages = [];
  const allVideos = [];
  const candidates = new Set();

  for (const p of pools) {
    for (const it of p.images) {
      if (S.rendered.has(it.id) || candidates.has(it.id)) continue;
      if (filters[it.connector_id] === false) continue;
      candidates.add(it.id);
      allImages.push(it);
    }
    for (const it of p.videos) {
      if (S.rendered.has(it.id) || candidates.has(it.id)) continue;
      if (filters[it.connector_id] === false) continue;
      candidates.add(it.id);
      allVideos.push(it);
    }
  }

    // فلترة screen cap قبل mix — المنشئون الممتلئون لا يدخلون pick
  const screenCounts = new Map();
  for (const card of gridEl.children) {
    const item = cardItems.get(card);
    if (!item) continue;
    const k = creatorKey(item);
    screenCounts.set(k, (screenCounts.get(k) || 0) + 1);
  }
  const capImages = allImages.filter(it =>
    (screenCounts.get(creatorKey(it)) || 0) < MAX_CREATOR_ON_SCREEN
  );
  const capVideos = allVideos.filter(it =>
    (screenCounts.get(creatorKey(it)) || 0) < MAX_CREATOR_ON_SCREEN
  );

  const newImages = capImages.filter(it => !itemSeen(it));
  const seenImages = capImages.filter(it => itemSeen(it) && (it._score || 0) >= SEEN_QUALITY_MIN);
  const newVideos = capVideos.filter(it => !itemSeen(it));
  const seenVideos = capVideos.filter(it => itemSeen(it) && (it._score || 0) >= SEEN_QUALITY_MIN);

  newImages.sort((a, b) => (b._score || 0) - (a._score || 0));
  seenImages.sort((a, b) => (b._score || 0) - (a._score || 0));
  newVideos.sort((a, b) => (b._score || 0) - (a._score || 0));
  seenVideos.sort((a, b) => (b._score || 0) - (a._score || 0));

  // Surface the new interest once within the existing ranked mix.
  if (interest) {
    const preferred = new Set([...interest.images, ...interest.videos].map(it => it.id));
    for (const list of [newImages, newVideos]) {
      const index = list.findIndex(it => preferred.has(it.id));
      if (index > 0) list.unshift(...list.splice(index, 1));
    }
  }

  const anyMore = newImages.length > 0 || newVideos.length > 0;

  let pick = [];
  if (S.filter === 'image') {
    pick = mixNewAndSeen(newImages, seenImages, BATCH, newImages.length > 0);
    pick = capWithRelax(pick);
  } else if (S.filter === 'video') {
    pick = mixNewAndSeen(newVideos, seenVideos, BATCH, newVideos.length > 0);
    pick = capWithRelax(pick);
  } else {
    pick = mixNewAndSeen(
      mixedBatch(newImages, newVideos, BATCH),
      mixedBatch(seenImages, seenVideos, anyMore ? Math.ceil(BATCH * SEEN_RATIO) : BATCH),
      BATCH,
      anyMore
    );
    pick = capWithRelax(pick);
  }

  // ===== Global Screen Cap (طبقة أمان ثانية) =====
  const finalScreenCapped = [];
  let blockedByScreenCap = 0;
  for (const it of pick) {
    const k = creatorKey(it);
    const c = screenCounts.get(k) || 0;
    if (c >= MAX_CREATOR_ON_SCREEN) {
      blockedByScreenCap++;
      continue;
    }
    screenCounts.set(k, c + 1);
    finalScreenCapped.push(it);
  }
  if (blockedByScreenCap > 0) {
    console.log(`%c[screen-cap] blocked ${blockedByScreenCap} cards (creator limit: ${MAX_CREATOR_ON_SCREEN})`, 'color:#ffb36b');
  }
  pick = finalScreenCapped;

  if (pick.length === 0) return false;

  pick.forEach((item) => {
    S.rendered.add(item.id);
    const card = createCard(item, onCardClick);
    card.setAttribute('data-novelty', itemSeen(item) ? 'seen' : 'new');
    gridEl.appendChild(card);
    observeCard(card, item);    
  });

  siteFeed.sync();
  updateStatus();
  return true;
}

function mixNewAndSeen(newItems, seenItems, size, anyMore) {
  const seenQuota = Math.min(
    seenItems.length,
    Math.max(1, Math.ceil(size * SEEN_RATIO))
  );
  const newQuota = size - seenQuota;
  const newPick = newItems.slice(0, newQuota);
  const seenPick = seenItems.slice(0, seenQuota);

  if (newPick.length === 0 && anyMore) {
    return [];
  }

  const shortfall = size - newPick.length - seenPick.length;
  if (shortfall > 0 && !anyMore) {
    seenPick.push(...seenItems.slice(seenPick.length, seenPick.length + shortfall));
  }
  return [...newPick, ...seenPick];
}

function mixedBatch(images, videos, limit) {
  const size = Math.min(limit, images.length + videos.length);
  const videoCount = Math.min(videos.length, Math.max(Math.ceil(size / 2), size - images.length));
  const result = [];
  let v = 0, img = 0;
  // Start with a video if possible and spread scarce videos across the batch.
  for (let i = 0; i < size; i++) {
    result.push(v * size < (i + 1) * videoCount ? videos[v++] : images[img++]);
  }
  return result;
}

function forceRenderNext() {
  let added = 0;
  for (let i = 0; i < 5; i++) {
    if (!renderBatch()) break;
    added++;
  }
  // إذا لم يُضف شيئًا (الطوابير فارغة)، اجلب من المصادر
  if (added === 0) {
    fetchNextPages().then((more) => {
      if (more) renderBatch();
    });
  }
}

function scheduleAutoRefresh() {
  if (S.quotaRefreshTimer || S.quotaRefreshPending) return;
  S.quotaRefreshPending = true;

  import('../pipeline/quota.js')
    .then(({ getMinRenewalAt }) => getMinRenewalAt())
    .then((renewalAt) => {
      const now = Date.now();
      const waitMs = renewalAt > now + 5000
        ? (renewalAt - now) + 5000
        : 30000;

      console.log(
        `%c[quota-refresh] scheduled in ${Math.ceil(waitMs / 60000)} min`,
        'color:#ffb36b'
      );

      S.quotaRefreshTimer = setTimeout(() => {
        S.quotaRefreshTimer = null;
        S.quotaRefreshPending = false;
        console.log('%c[quota-refresh] triggered', 'color:#6fdc8c');
        Array.from(S.pools.values()).forEach((p) => {
          p.imgQuotaHold = false;
          p.vidQuotaHold = false;
        });
        fillLoop();
      }, waitMs);
    })
    .catch(() => {
      S.quotaRefreshPending = false;
    });
}

function updateStatus() {
  if (!external) {
    statusEl.textContent = '';
    statusEl.className = 'web-status';
    return;
  }
  if (!S.online) {
    statusEl.textContent = '⚠️ بلا إنترنت';
    statusEl.className = 'web-status error';
    return;
  }

  const anyQuotaHold = Array.from(S.pools.values())
    .some((p) => p.imgQuotaHold || p.vidQuotaHold);

  if (anyQuotaHold) {
    import('../pipeline/quota.js')
      .then(({ getMinRenewalAt }) => getMinRenewalAt())
      .then((renewalAt) => {
        const waitMin = Math.max(1, Math.ceil((renewalAt - Date.now()) / 60000));
        statusEl.textContent = `⚠️ استُنفدت حصص المصادر — أعد المحاولة بعد ${waitMin} دقيقة`;
        statusEl.className = 'web-status error';
      })
      .catch(() => {
        statusEl.textContent = '⚠️ استُنفدت حصص المصادر';
        statusEl.className = 'web-status error';
      });
    scheduleAutoRefresh();
    return;
  }

  const shown = gridEl.children.length;
  if (shown === 0 && S.filling) {
    statusEl.textContent = 'جاري التحميل...';
    statusEl.className = 'web-status loading';
    return;
  }
  let newCount = 0;
  for (const card of gridEl.children) {
    if (card.getAttribute('data-novelty') !== 'seen') newCount++;
  }
  const anyMore = Array.from(S.pools.values()).some(
    (p) => p.imgMore || p.vidMore
  );
  if (shown > 0 && newCount === 0 && !anyMore) {
    statusEl.innerHTML = 'النتائج مكررة لان المصدر مستنفذ — يمكنك إضافة بحث واهتمامات جديدة أو عبارات مختلفة، أو <button type="button" class="clear-seen-inline" id="clear-seen-inline-btn">مسح السجل</button> لإعادة عرض القديم كله.';
    statusEl.className = 'web-status exhausted';
    const btn = document.getElementById('clear-seen-inline-btn');
if (btn) btn.onclick = () => {
  if (confirm('مسح سجل المشاهدة بالكامل؟')) {
    clearAllSeen();
    clearWebFeed();
    S.autoLoaded = false;
    showWebView();
  }
};
  } else if (shown > 0 && newCount < shown * 0.5) {
    statusEl.textContent = `${shown} · ${newCount} جديد`;
    statusEl.className = 'web-status';
  } else {
    statusEl.textContent = shown > 0 ? `${shown}` : '';
    statusEl.className = shown > 0 ? 'web-status success' : 'web-status';
  }
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

/**
 * اختيار أفضل 2 استعلامات للإرسال إلى المصادر.
 * - الأصلي دائماً
 * - + أقوى variant (concat أو hyphen فقط، وزن ≥ 0.85)
 */
/**
 * اختيار أفضل 3 استعلامات للإرسال إلى المصادر.
 * - base (المُعاد بناؤه من parser) — مثل "cat girl" بدل "cat+girl"
 * - + أقوى variants (concat/hyphen، وزن ≥ 0.85)
 */
function pickTopQueries(pool, n = 3) {
  const base = pool.base || pool.query;

  if (!pool.variants || pool.variants.length === 0) {
    return [base];
  }

  const seen = new Set([base.toLowerCase()]);
  const result = [base];

  const candidates = pool.variants
    .filter(v => !seen.has(v.q.toLowerCase()))
    .filter(v => v.w >= 0.85)
    .filter(v => ['concat', 'hyphen'].includes(v.kind))
    .sort((a, b) => b.w - a.w);

  for (const c of candidates) {
    if (result.length >= n) break;
    result.push(c.q);
  }

  return result;
}

/* ============ Public ============ */

export function clearWebFeed() {
  if (S.quotaRefreshTimer) {
    clearTimeout(S.quotaRefreshTimer);
    S.quotaRefreshTimer = null;
  }
  S.quotaRefreshPending = false;
  S.pools.clear();
  S.interestVersion++;
  resetCards();
  statusEl.textContent = '';
  statusEl.className = 'web-status';
  emptyEl.style.display = 'none';
}

export function removeFeedPool(query) {
  const q = String(query || '').trim();
  if (!q) return;
  S.pools.delete(q);
  resetCards();
  scheduleFill();
}

export async function resetWebView() {
  S.autoLoaded = false;
  try {
    const { flush } = await import('../pipeline/source-stats.js');
    await flush();
  } catch { /* ignore */ }
}

/* ============ Count Probe ============ */

async function probeCountsForQuery(query) {
  if (!external) return;
  const q = String(query || '').trim();
  if (!q) return;

  try {
    const { getAllCounts } = await import('../core/source-count.js');
    const data = getUserData();
    const enabled = getEnabled(data.api_keys || {}, data.source_filters || {});
    const ids = enabled.map(c => c.id);

    const counts = await getAllCounts(q, ids);

    // ← المهم: counts لكل استعلام
    if (!window.__webbyCounts) window.__webbyCounts = {};
    window.__webbyCounts[q.toLowerCase()] = counts;
    window.__webbyCountsQuery = q.toLowerCase(); // ← الاستعلام الحالي

    window.dispatchEvent(new CustomEvent('webby:counts-updated', {
      detail: { query: q, counts }
    }));

    console.log(`%c[counts] "${q}":`, 'color:#4f9dff', counts);
  } catch (err) {
    console.warn('[counts] failed:', err.message);
  }
}
