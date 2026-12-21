import { savedSites, syncSite, removeSite, discoverSite, readDiscoveredSite, publicationAddress, siteName } from '../core/webby-sites.js';
import { listSources, sourceRecord, enableSource, forgetSource } from '../core/source-directory.js';
import { getUserData } from '../../core/user-data.js';
import { scopedUrl } from '../safety/local-checks.js';
import { readerHome } from '../../core/site-home.js';
import { readWddpSite, readWddpFeed } from '../../core/wddp-reader.js';
import { isGuest, requestAtHome } from '../../core/library.js';
import { addPostActions } from './save-actions.js';
import { previewLookup } from '../core/post-index.js';
import { publicAddress } from '../../core/site-map.js';
import { discoverMap } from '../core/site-discovery.js';
import { discoverAnnouncements, hasMoreAnnouncements } from '../core/site-announcements.js';

const PAGE_SIZE = 24;
const labels = { image: 'صورة', video: 'فيديو', audio: 'صوت' };
const functions = {
  catalog: 'فهرس المنشورات', feed: 'الخلاصة', changes: 'التحديثات',
  search: 'البحث في الموقع', sitemap: 'خريطة الصفحات', incremental: 'استكمال القراءة',
  navigation: 'الرجوع إلى الأساسي'
};
const capabilityStates = {
  declared: 'معلَن', verified: 'تم التحقق', failed: 'تعذّر التحقق', stale: 'يحتاج إعادة فحص',
  cost: 'تكلفة محتملة', permission: 'يتطلب إذناً', endpoint: 'العنوان غير محدد', count: 'العدد غير محدد'
};

function siteOption(name, url) {
  const title = name.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
  return new Option((title ? '\u2068' + title + '\u2069 · ' : '') + '\u2066' + url + '\u2069', url);
}

function webbyLink(anchor, url) {
  anchor.href = url;
  anchor.target = '_self';
  anchor.rel = 'noopener noreferrer';
}

// Keep previews out of the search cache. No audio/video or original download
// is required to display a post. A missing thumbnail leaves a readable card.
async function readImage(url, signal, limit) {
  const response = await fetch(url, {
    signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error'
  });
  const type = response.headers.get('Content-Type') || '';
  if (!response.ok || !type.startsWith('image/') || Number(response.headers.get('Content-Length')) > limit) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) return reader.cancel();
    chunks.push(value);
  }
  return new Blob(chunks, { type });
}

// Share the small site and publisher images for one rendering pass only.
const portraits = new WeakMap();
export async function preview(img, signal) {
  const url = img.dataset.url;
  let blob;
  if (img.closest('.wb-identity-icon')) {
    if (!portraits.has(signal)) portraits.set(signal, new Map());
    const cache = portraits.get(signal);
    if (!cache.has(url)) cache.set(url, readImage(url, signal, 128 * 1024));
    blob = await cache.get(url);
  } else blob = await readImage(url, signal, 2 * 1024 * 1024);
  if (!blob || signal.aborted || !img.isConnected) return;
  const objectURL = URL.createObjectURL(blob);
  const release = () => URL.revokeObjectURL(objectURL);
  signal.addEventListener('abort', release, { once: true });
  img.onload = () => { img.hidden = false; release(); };
  img.onerror = release;
  img.src = objectURL;
}

// Identities are links beside the post, never children of its activation target.
// An old bookmark can identify a publisher by a still-public post at that site.
export function identityLinks(site, post, name, { offline = false } = {}) {
  const links = document.createElement('div');
  links.className = 'wb-identities';
  function add(kind, url, label, title, image) {
    const link = document.createElement('a');
    link.className = 'wb-' + kind + '-link';
    webbyLink(link, url);
    link.title = title + ' · ' + label;
    link.setAttribute('aria-label', link.title);
    const icon = document.createElement('span');
    icon.className = 'wb-identity-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = Array.from(label.trim())[0] || '•';
    if (!offline && image) {
      try {
        const asset = scopedUrl(site, image);
        // A profile field cannot make the reader fetch arbitrary endpoints.
        const relative = asset.pathname.slice(site.pathname.length);
        if (!asset.search && !asset.hash && /^assets\/(?:logo|admins\/asset_[\w-]+)\.(?:webp|jpg|jpeg|png)$/i.test(relative)) {
          const img = document.createElement('img');
          img.alt = '';
          img.hidden = true;
          img.dataset.url = asset.href;
          icon.append(img);
        }
      } catch { /* Invalid optional icon. Keep the initial. */ }
    }
    const text = document.createElement('bdi');
    text.dir = 'auto';
    text.textContent = label;
    link.append(icon, text);
    links.append(link);
  }
  add('site', site, name || site.hostname, 'الصفحة الرئيسية', post.site_logo);
  if (post.creator?.trim()) {
    const dest = new URL('webby/index.html?view=web', site);
    if (typeof post.creator_id === 'string' && /^[\w-]{1,128}$/.test(post.creator_id)) {
      dest.searchParams.set('publisher', post.creator_id);
    } else dest.searchParams.set('publisherOf', post.id);
    add('publisher', dest, post.creator.trim(), 'منشورات الناشر', post.creator_image);
  }
  return links;
}

export function postCard(site, post, name, nav) {
  const card = document.createElement('article');
  card.className = 'web-card wb-site-card';
  const link = document.createElement('a');
  link.className = 'wb-post-link';
  webbyLink(link, scopedUrl(site, post.url || post.page));
  card.innerHTML = '<div class="web-card-thumb"><span class="wb-site-excerpt" dir="auto"></span>' +
    '<img hidden alt="" decoding="async"><span class="web-card-badge"></span></div>' +
    '<div class="web-card-body"><h3 class="web-card-title" dir="auto"></h3>' +
    '<div class="web-card-meta"><bdi class="wb-site-date"></bdi></div></div>';
  const media = post.media || [];
  const kind = media.find(m => m.type !== 'audio')?.type || media[0]?.type;
  card.dataset.type = kind || 'text';
  card.dataset.connector = site.href;
  const caption = labels[kind] || 'نص';
  card.querySelector('.web-card-badge').textContent = caption + (media.length > 1 ? ' · ' + media.length : '');
  card.querySelector('.wb-site-excerpt').textContent = post.description?.trim().slice(0, 220) || caption;
  card.querySelector('h3').textContent = post.title.trim() || post.description?.slice(0, 80) || 'منشور';
  card.querySelector('.web-card-meta').before(identityLinks(site, post, name));
  if (typeof post.published_at === 'string') {
    card.querySelector('.wb-site-date').textContent = post.published_at.slice(0, 10);
  }
  const thumb = post.thumbnail || media.find(m => m.thumbnail)?.thumbnail || media.find(m => m.poster)?.poster;
  if (thumb) card.querySelector('img').dataset.url = scopedUrl(site, thumb).href;
  link.setAttribute('aria-label', card.querySelector('h3').textContent);
  card.insertBefore(link, card.querySelector('.web-card-body'));
  addPostActions(card, site, post, name, nav, confirmWarning);
  return card;
}

function postCount(count) {
  if (count === 1) return 'منشور واحد';
  if (count === 2) return 'منشوران';
  return count + (count >= 3 && count <= 10 ? ' منشورات' : ' منشوراً');
}

function warningText(safety) {
  return [...new Set(safety?.observations?.map(o => o.reason))].join('، ');
}

export function confirmWarning(safety) {
  return window.confirm(safety.address + '\n' + warningText(safety) +
    '\nهل تريد قراءة منشورات هذا الموقع هذه المرة؟');
}

function problem(error) {
  if (error.code === 'network') return 'تعذّر الاتصال. تحقّق من الرابط واتصالك وسماح الاستضافة بقراءة ملفات الموقع (CORS).';
  if (error.code === 'confirmation') return 'توقّفت القراءة. ' + warningText(error.safety);
  if (error.code === 'rate_limit') return 'يمكن المحاولة بعد ' + new Date(error.safety.retryAt).toLocaleTimeString('ar');
  if (error.status === 429) return 'طلب الموقع الانتظار قبل التحديث التالي.';
  if (error.status === 404 || error.status === 410) return 'لم نجد ملفات Webby في هذا العنوان. تحقّق من مسار الموقع وإصدار التصدير.';
  if (error.status) return 'تعذّرت قراءة الموقع (HTTP ' + error.status + ').';
  return error.name === 'SourceError' ? error.message : 'تعذّرت قراءة الموقع. أعد المحاولة.';
}

export function initWebbySites(root, resumeFeed) {
  const toggle = root.querySelector('#webby-sites-btn');
  const panel = document.createElement('section');
  panel.className = 'wb-sites';
  panel.id = 'webby-sites';
  panel.hidden = true;
  panel.setAttribute('aria-label', 'مواقع Webby');
  panel.innerHTML = `
    <div class="wb-sites-tools">
      <div class="wb-map-start" hidden>
        <button type="button" data-action="map">اكتشف من خريطة الموقع</button>
        <button type="button" data-action="announcements" aria-describedby="wb-announcement-help">اكتشف بالبصمة</button>
        <p id="wb-announcement-help">يبحث زر البصمة في GitHub وMastodon عن مواقع معلنة خارج الخريطة.
          كل ضغطة تفحص دفعة واحدة. تظهر الخلاصات في Web على دفعات دون اشتراك.</p>
      </div>
      <div class="wb-sites-row" hidden>
        <select aria-label="المواقع المضافة"></select>
        <button type="button" data-action="refresh">تحديث</button>
        <button type="button" data-action="remove">إزالة</button>
      </div>
      <button type="button" data-action="new" aria-expanded="false" aria-controls="wb-sites-form">+ إضافة موقع يدوياً</button>
      <form id="wb-sites-form" hidden>
        <label for="wb-sites-url">رابط موقع Webby</label>
        <div class="wb-sites-entry">
          <input id="wb-sites-url" type="text" inputmode="url" dir="ltr" placeholder="https://example.org/site/"
                 autocapitalize="none" spellcheck="false" autocomplete="off" required>
          <button type="submit" data-action="inspect">فحص</button>
          <button type="button" data-action="subscribe">اشتراك</button>
          <button type="button" data-action="cancel">إلغاء</button>
        </div>
        <p>يفحص الرابط ويحفظه محلياً دون اشتراك.</p>
      </form>
      <button type="button" data-action="back" hidden>العودة إلى مواقع Webby</button>
      <button type="button" data-action="stop" hidden>إيقاف الاكتشاف</button>
      <div class="wb-sites-info"><a dir="ltr" hidden></a><span role="status" aria-live="polite"></span></div>
      <p class="wb-sites-note" hidden></p>
      <div class="wb-post-filters" hidden>
        <select class="wb-publisher" aria-label="تصفية المنشورات حسب الناشر"></select>
        <select class="wb-post-changes" aria-label="تصفية حسب آخر تغيير في الفهرس"></select>
      </div>
      <p class="wb-post-summary" aria-live="polite" hidden></p>
      <details class="wb-directory" hidden>
        <summary>المصادر المكتشفة <span></span></summary>
        <select aria-label="اختيار مصدر مكتشف"></select>
        <p class="wb-map-origin" hidden></p>
        <p class="wb-source-state"></p>
        <ul aria-label="قدرات المصدر"></ul>
        <div class="wb-source-actions">
          <button type="button" data-action="catalog">عرض الفهرس</button>
          <button type="button" data-action="feed">عرض الخلاصة</button>
          <button type="button" data-action="branch">اكتشف مواقع مرتبطة</button>
          <button type="button" data-action="recheck">فحص مجدداً</button>
          <button type="button" data-action="enable"></button>
          <button type="button" data-action="forget">نسيان المصدر</button>
        </div>
      </details>
    </div>
    <div class="web-grid wb-site-posts" aria-label="منشورات الموقع"></div>
    <div class="wb-sites-pages" hidden>
      <button type="button" data-action="prev">السابق</button>
      <span dir="ltr"></span>
      <button type="button" data-action="next">التالي</button>
    </div>
  `;
  root.append(panel);
  const find = selector => panel.querySelector(selector);
  const button = action => find('[data-action="' + action + '"]');
  const row = find('.wb-sites-row'), picker = find('select');
  const form = find('form'), input = find('input');
  const status = find('[role=status]'), note = find('.wb-sites-note'), link = find('a');
  const grid = find('.wb-site-posts'), pages = find('.wb-sites-pages');
  const filters = find('.wb-post-filters'), summary = find('.wb-post-summary');
  const publisher = find('.wb-publisher'), changes = find('.wb-post-changes');
  const directory = find('.wb-directory'), sources = directory.querySelector('select');
  const mapStart = find('.wb-map-start'), origin = find('.wb-map-origin');
  let records = [], listing = 0;
  let selected = '', current = null, loading = null, previews = null, page = 0;

  // Back may rebuild the reader instead of restoring the document from memory.
  // Keep the source in this history entry only, never in a shared link.
  let returning = performance.getEntriesByType('navigation')[0]?.type === 'back_forward'
    ? history.state?.webbySites : null;
  // Resolve a public author only against the containing site. Do not put the
  // visitor's own site into the discovery directory or create a subscription.
  const params = new URLSearchParams(location.search);
  const by = params.get('publisher'), byPost = params.get('publisherOf');
  if (!returning && readerHome && params.get('view') === 'web' && (by || byPost)) {
    returning = { address: readerHome.here, method: 'publisher', by, byPost };
  }
  if (returning && (['catalog','feed','publisher'].includes(returning.method) ||
      (!isGuest(readerHome) && savedSites().some(site => site.url === returning.address)))) {
    if (!returning.method) selected = returning.address;
    panel.hidden = false;
  } else returning = null;

  panel.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey || !current || !event.target.closest('a[href]')) return;
    const url = new URL(location.href);
    url.searchParams.set('view', 'web');
    const webbySites = { address: current.address, method: current.previewMethod, ...position() };
    history.replaceState({ ...history.state, webbySites }, '', url);
    const navigation = current.manifest.capabilities.navigation;
    if (navigation?.enabled === true && navigation.home_fragment === true) {
      readerHome?.carry(event.target.closest('a[href]'));
    }
  });

  window.addEventListener('pageshow', () => {
    if (!history.state?.webbySites) return;
    const state = { ...history.state };
    delete state.webbySites;
    history.replaceState(state, '');
  });

  function clearPosts() {
    previews?.abort();
    current = null;
    filters.hidden = summary.hidden = true;
    publisher.replaceChildren();
    changes.replaceChildren();
    summary.textContent = '';
    grid.replaceChildren();
    pages.hidden = note.hidden = link.hidden = true;
    link.removeAttribute('href');
    status.textContent = '';
    status.classList.remove('error');
  }

  function position() {
    return { page, top: grid.scrollTop, publisher: publisher.value, change: changes.value };
  }

  function prepareFilters(saved) {
    const { items, address, name } = current;
    const lookup = current.publications || previewLookup(address, items);
    current.lookup = lookup;
    const groups = [...lookup.publishers.values()];
    const labels = new Map();
    const options = [new Option('كل الناشرين (' + groups.length + ')', '')];
    for (const group of groups) {
      const label = group.name || (group.key === 'id:owner' ? name : 'ناشر غير محدد');
      const n = (labels.get(label) || 0) + 1;
      labels.set(label, n);
      options.push(new Option(label + (n > 1 ? ' · ' + n : '') + ' (' + group.ids.length + ')', group.key));
    }
    publisher.replaceChildren(...options);
    publisher.hidden = groups.length < 2 && current.previewMethod !== 'publisher';
    if (current.previewMethod === 'publisher') {
      const requested = saved?.publisher ?? (saved?.by ? 'id:' + saved.by : lookup.posts.get(saved?.byPost)?.publisher);
      if (requested !== '' && (!requested || requested === 'unknown' || !lookup.publishers.has(requested))) {
        clearPosts();
        status.textContent = 'لم يعد هذا الناشر متاحًا في فهرس الموقع.';
        return;
      }
      publisher.value = requested;
    } else if (!publisher.hidden && lookup.publishers.has(saved?.publisher)) publisher.value = saved.publisher;
    filterPosts(saved);
  }

  function filterPosts(saved) {
    const { lookup, items } = current;
    const scoped = publisher.value
      ? items.filter(item => lookup.posts.get(item.id)?.publisher === publisher.value) : items;
    const options = [new Option('كل المنشورات (' + scoped.length + ')', '')];
    for (const [key, label] of [['added','الجديدة'], ['updated','المعدّلة']]) {
      if (!lookup[key].size) continue;
      const count = scoped.filter(item => lookup[key].has(item.id)).length;
      if (count) options.push(new Option(label + ' (' + count + ')', key));
    }
    changes.replaceChildren(...options);
    changes.hidden = options.length === 1;
    filters.hidden = publisher.hidden && changes.hidden;
    if (saved?.change && options.some(opt => opt.value === saved.change)) changes.value = saved.change;
    const same = saved?.publisher === publisher.value && saved?.change === changes.value;
    showPage(same ? saved.page : 0);
    if (same) grid.scrollTop = saved.top;
  }

  publisher.onchange = () => {
    if (current?.previewMethod === 'publisher') {
      const url = new URL(location.href);
      url.searchParams.delete('publisher');
      url.searchParams.delete('publisherOf');
      // Keep the visible filter on reload without exposing a display name in the URL.
      if (publisher.value.startsWith('id:')) url.searchParams.set('publisher', publisher.value.slice(3));
      else if (publisher.value) {
        const group = current.lookup.publishers.get(publisher.value);
        if (group?.ids.length) url.searchParams.set('publisherOf', group.ids[0]);
      }
      history.replaceState(history.state, '', url);
    }
    filterPosts();
  };
  changes.onchange = () => showPage(0);

  function showPage(number) {
    previews?.abort();
    previews = new AbortController();
    const { signal } = previews;
    const { name, address, lookup } = current;
    const matching = changes.value ? lookup[changes.value] : null;
    const items = current.items.filter(item =>
      (!publisher.value || lookup.posts.get(item.id)?.publisher === publisher.value) &&
      (!matching || matching.has(item.id)));
    const details = [];
    if (current.previewMethod === 'publisher') {
      const group = lookup.publishers.get(publisher.value);
      status.textContent = group?.name ? 'منشورات ' + group.name + ' · ' + name : 'منشورات ' + name;
    }
    if (publisher.value || matching) details.push('المعروض ' + items.length + ' من ' + current.items.length);
    const counts = [];
    if (lookup.added.size) counts.push('جديدة ' + lookup.added.size);
    if (lookup.updated.size) counts.push('معدّلة ' + lookup.updated.size);
    if (lookup.removed) counts.push('لم تعد عامة ' + lookup.removed);
    if (counts.length) details.push('آخر تغيير في فهرس الموقع · ' + counts.join(' · '));
    summary.textContent = details.join(' — ');
    summary.hidden = !details.length;
    const count = Math.ceil(items.length / PAGE_SIZE);
    page = Math.max(0, Math.min(number, count - 1));
    const site = new URL(address);
    const part = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    grid.replaceChildren(...part.map(post => postCard(site, post, name, current.manifest.capabilities.navigation)));
    grid.scrollTop = 0;
    pages.hidden = count < 2;
    button('prev').disabled = !page;
    button('next').disabled = page >= count - 1;
    pages.querySelector('span').textContent = (page + 1) + ' / ' + count;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || signal.aborted) continue;
        observer.unobserve(entry.target);
        preview(entry.target.querySelector('img'), signal).catch(() => {});
      }
    }, { root: grid, rootMargin: '120px' });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    for (const img of grid.querySelectorAll('img[data-url]')) observer.observe(img.parentElement);
  }

  function adding(open, focus = true) {
    form.hidden = !open;
    button('new').setAttribute('aria-expanded', String(open));
    if (open && focus) input.focus();
    if (!open) input.value = '';
  }

  let pickerRequest = 0;
  function updatePicker() {
    const request = ++pickerRequest;
    hasMoreAnnouncements().catch(() => false).then(more => {
      if (request === pickerRequest) button('announcements').textContent = more ? 'متابعة الاكتشاف بالبصمة' : 'اكتشف بالبصمة';
    });
    const sites = isGuest(readerHome) ? [] : savedSites();
    if (!sites.some(s => s.url === selected)) selected = sites[0]?.url || '';
    picker.replaceChildren(...sites.map(({ name, url }) => siteOption(name, url)));
    picker.value = selected;
    row.hidden = !selected || !!current?.previewMethod;
    button('new').hidden = !!current?.previewMethod;
    button('back').hidden = !current?.previewMethod;
    button('back').textContent = 'العودة إلى مواقع Webby';
    mapStart.hidden = !!current?.previewMethod;
    button('map').hidden = !publicAddress(readerHome?.here);
    panel.classList.toggle('is-empty', !selected && !current?.previewMethod);
  }

  let describing = 0;
  async function describeSource() {
    const request = ++describing;
    const sequence = listing;
    let record = records[sources.selectedIndex];
    const actions = find('.wb-source-actions');
    actions.inert = true;
    if (!record) return;
    if (record.compact) {
      origin.hidden = true;
      directory.querySelector('ul').replaceChildren();
      find('.wb-source-state').textContent = 'جارٍ قراءة بيانات المصدر…';
      try {
        record = await sourceRecord(record.address);
      } catch (error) {
        if (request === describing && sequence === listing) find('.wb-source-state').textContent = problem(error);
        return;
      }
      if (request !== describing || sequence !== listing) return;
      if (!record) { find('.wb-source-state').textContent = 'لم يعد المصدر في الفهرس.'; return; }
    }
    actions.inert = false;
    const { disabled, blocked, methods, review } = record;
    const refs = record.referredBy || [];
    const channels = record.channels || [];
    origin.hidden = !refs.length && !channels.length;
    origin.textContent = channels.length ? 'عبر البصمة في ' + channels.join(' و') : '';
    if (refs.length) origin.append((channels.length ? ' · ' : '') + 'عبر خريطة ');
    for (const [index, url] of refs.entries()) {
      if (index) origin.append('، ');
      const label = document.createElement('bdi');
      label.dir = 'ltr';
      label.textContent = url.replace(/^https:\/\//, '');
      origin.append(label);
    }
    const label = blocked ? 'محظور' : disabled ? 'معطّل' : record.usable ? 'متاح' :
      review === 'unavailable' ? 'تعذّر الاتصال أو التحقق' : review === 'warning' ? 'يتطلب مراجعة' :
      review === 'unbound' ? 'عنوان نشر غير مثبت' :
      Object.values(methods).some(m => ['failed','stale'].includes(m.state)) ? 'يحتاج إعادة تحقق' :
      !methods.catalog && !methods.feed ? 'لا توجد صيغة قراءة مدعومة حالياً' : 'لم يُقرأ المحتوى بعد';
    const since = channels.length && record.firstSeen ?
      ' · أول رصد هنا ' + new Date(record.firstSeen).toLocaleDateString('ar') : '';
    find('.wb-source-state').textContent = label + since + (record.checkedAt ? ' · آخر فحص ' +
      new Date(record.checkedAt).toLocaleString('ar', { dateStyle: 'short', timeStyle: 'short' }) : '');
    directory.querySelector('ul').replaceChildren(...Object.entries(methods).map(([key, info]) => {
      const tag = document.createElement('li');
      tag.dataset.state = info.state;
      tag.textContent = functions[key] + ' · ' + capabilityStates[info.reason || info.state];
      if (info.verifiedAt) tag.title = new Date(info.verifiedAt).toLocaleString('ar');
      return tag;
    }));
    for (const key of ['catalog', 'feed']) {
      button(key).hidden = !methods[key];
      button(key).disabled = disabled || blocked || !!methods[key]?.reason;
    }
    button('recheck').disabled = disabled || blocked;
    button('branch').disabled = disabled || blocked || !publicAddress(record.address);
    button('enable').textContent = disabled ? 'إعادة التفعيل' : 'تعطيل';
    button('enable').disabled = blocked;
    button('forget').hidden = disabled;
  }

  async function refreshDirectory(address) {
    const sequence = ++listing;
    try {
      const rows = await listSources(publicAddress(readerHome?.here), true);
      if (sequence !== listing) return;
      const preferred = address || sources.value;
      records = rows;
      directory.hidden = !rows.length;
      find('.wb-directory summary span').textContent = '(' + rows.length + ')';
      sources.replaceChildren(...rows.map(r => siteOption(r.name, r.address)));
      if (rows.some(r => r.address === preferred)) sources.value = preferred;
      await describeSource();
    } catch (error) {
      if (sequence !== listing) return;
      directory.hidden = true;
      records = [];
      if (error.code === 'index_folder') status.textContent = error.message;
    }
  }

  function finish() {
    loading?.abort();
    loading = null;
    panel.removeAttribute('aria-busy');
    button('subscribe').disabled = false;
    button('inspect').disabled = false;
    directory.inert = false;
    button('refresh').disabled = false;
    button('map').disabled = false;
    button('announcements').disabled = false;
    button('stop').hidden = true;
  }

  async function load(address, isNew = false, position = null, method = null) {
    finish();
    clearPosts();
    const controller = new AbortController();
    loading = controller;
    const { signal } = controller;
    panel.setAttribute('aria-busy', 'true');
    button('subscribe').disabled = true;
    button('inspect').disabled = true;
    directory.inert = true;
    button('refresh').disabled = true;
    button('map').disabled = true;
    button('announcements').disabled = true;
    status.textContent = 'جارٍ التحقّق من الموقع…';
    try {
      const options = { signal, confirmWarning };
      if (method === 'map' || method === 'announcements') {
        const external = method === 'announcements';
        updatePicker();
        directory.open = false;
        adding(false);
        button('stop').hidden = false;
        find('.wb-sites-tools').scrollTop = 0;
        status.textContent = external ? 'جارٍ البحث عن بصمة Webby…' : 'جارٍ قراءة خريطة الموقع…';
        const scanOptions = { signal, progress(count) {
          status.textContent = 'المواقع التي فُحصت · ' + count;
        } };
        const scan = external ? await discoverAnnouncements(scanOptions) : await discoverMap(address, scanOptions);
        if (signal.aborted) return;
        if (external) updatePicker();
        await refreshDirectory(scan.addresses[0]);
        if (signal.aborted) return;
        const total = scan.addresses.length;
        directory.open = !directory.hidden;
        const messages = [];
        if (external && total) messages.push(scan.newCount ? 'اكتُشف لأول مرة هنا · ' + scan.newCount : 'المواقع معروفة لديك');
        if (scan.unavailable?.length) messages.push('تعذّر الاتصال بـ ' + scan.unavailable.join(' و'));
        if (scan.skipped) messages.push('مصادر معطّلة أو مقيّدة · ' + scan.skipped);
        if (scan.failed) messages.push('تعذّر التحقق من ' + scan.failed);
        if (scan.unlisted) messages.push('لم تسمح بالظهور · ' + scan.unlisted);
        if (scan.incomplete) messages.push('نتائج GitHub غير مكتملة، ستُعاد محاولة هذه الصفحة');
        if (scan.limited) messages.push(external ? 'يمكن متابعة الاكتشاف بالبصمة من مواقع Webby' : 'بلغنا حدّ هذه الجولة');
        if (total && records.some(r => scan.addresses.includes(r.address) && r.methods.feed && !r.methods.feed.reason)) {
          hide();
          resumeFeed(scan.addresses, messages);
          return;
        }
        status.textContent = total ? 'أُضيفت المصادر المتاحة إلى الدليل. لا توجد خلاصة عامة قابلة للعرض.' :
          scan.checked ? 'لم نجد مواقع متاحة للظهور.' :
          external ? 'لم نجد إعلانات لمواقع أخرى في هذه الجولة.' : 'لا توجد مواقع إضافية في هذه الخريطة.';
        note.textContent = messages.join(' · ');
        note.hidden = !messages.length;
        return;
      }
      if (method === 'inspect' || method === 'recheck') {
        options.recheck = method === 'recheck';
        const info = await discoverSite(address, options);
        await refreshDirectory(info.address);
        if (signal.aborted) return;
        updatePicker();
        adding(false);
        directory.open = true;
        status.textContent = 'تم فحص تعريف الموقع دون اشتراك.';
        note.textContent = warningText(info.safety);
        note.hidden = !note.textContent;
        return;
      }
      let data;
      if (method === 'publisher') {
        const here = readerHome.here;
        try { data = await readWddpSite(here, null, options); }
        catch (error) {
          if (error.code !== 'catalog_unavailable') throw error;
          data = await readWddpFeed(here, options);
        }
        data.name = siteName(data.manifest, here);
      } else {
        data = method ? await readDiscoveredSite(address, method, options) :
          await syncSite(address, { ...options, adding: isNew });
      }
      if (signal.aborted) return;
      const url = data.address;
      if (method) data.previewMethod = method;
      else selected = url;
      current = data;
      directory.open = false;
      refreshDirectory(url);
      updatePicker();
      adding(false);
      webbyLink(link, url);
      link.textContent = url;
      link.hidden = false;
      const reasons = warningText(data.safety);
      const messages = [];
      if (reasons) messages.push('تنبيه — ' + reasons);
      if (data.cached === false) messages.push('لم تتوفر مساحة لحفظ الفهرس محلياً.');
      if (data.directoryUnavailable) messages.push('تعذّر حفظ بيانات المصدر محلياً.');
      note.textContent = messages.join(' · ');
      note.hidden = !messages.length;
      const state = { catalog: method ? 'من الفهرس' : 'تم التحديث', feed: 'من الخلاصة',
        changes: 'تم تطبيق التغييرات', unchanged: 'لا تغييرات' };
      status.textContent = data.items.length
        ? postCount(data.items.length) + ' · ' + state[data.source]
        : 'لا توجد منشورات عامة حالياً.';
      prepareFilters(position);
    } catch (error) {
      if (signal.aborted) return;
      clearPosts();
      updatePicker();
      refreshDirectory();
      status.classList.add('error');
      status.textContent = problem(error);
      if (isNew || method === 'inspect') adding(true);
    } finally {
      if (loading === controller) finish();
    }
  }

  function show(startAdding = false) {
    finish();
    clearPosts();
    root.classList.add('wb-sites-open');
    panel.hidden = false;
    toggle.setAttribute('aria-pressed', 'true');
    updatePicker();
    refreshDirectory();
    adding(startAdding);
    directory.open = !startAdding && !selected;
    if (returning?.method && !startAdding) load(returning.address, false, returning, returning.method);
    else if (selected && !startAdding) load(selected, false, returning);
    returning = null;
  }

  function leavePublisher() {
    const url = new URL(location.href);
    if (!url.searchParams.has('publisher') && !url.searchParams.has('publisherOf')) return;
    url.searchParams.delete('publisher');
    url.searchParams.delete('publisherOf');
    history.replaceState(history.state, '', url);
  }

  function hide() {
    if (panel.hidden) return;
    leavePublisher();
    finish();
    clearPosts();
    panel.hidden = true;
    root.classList.remove('wb-sites-open');
    toggle.setAttribute('aria-pressed', 'false');
  }

  toggle.onclick = () => {
    if (panel.hidden) show();
    else { hide(); resumeFeed(); }
  };
  button('new').onclick = () => show(true);
  button('back').onclick = () => { leavePublisher(); show(); };
  button('map').onclick = () => load(readerHome.here, false, null, 'map');
  button('announcements').onclick = () => load(null, false, null, 'announcements');
  button('branch').onclick = () => load(sources.value, false, null, 'map');
  button('stop').onclick = () => {
    finish();
    updatePicker();
    adding(false);
    status.textContent = 'توقّف الاكتشاف.';
  };
  button('subscribe').onclick = () => {
    if (loading || !input.reportValidity()) return;
    if (isGuest(readerHome)) {
      try { requestAtHome(readerHome, 'site', publicationAddress(input.value)); }
      catch (error) { status.textContent = error.message; }
      return;
    }
    load(input.value, true);
  };
  window.addEventListener('webby:library-changed', event => {
    if (event.detail !== 'subscriptions' || panel.hidden || loading || row.inert) return;
    const previous = selected;
    updatePicker();
    if (current && !current.previewMethod && selected !== previous) show();
  });
  sources.onchange = describeSource;
  directory.ontoggle = () => { if (directory.open) refreshDirectory(); };
  for (const method of ['catalog', 'feed', 'recheck']) {
    button(method).onclick = () => load(sources.value, false, null, method);
  }
  async function changeSource(forget) {
    const record = records[sources.selectedIndex];
    if (!record) return;
    if (forget && !window.confirm('نسيان بيانات الفحص وسجل المنشورات والناشرين المختصر؟ تبقى الاشتراكات والمفضلة محفوظة.')) return;
    try {
      if (forget) await forgetSource(record.address);
      else enableSource(record.address, record.disabled);
      if (current?.address === record.address) {
        clearPosts();
        updatePicker();
        adding(false);
      }
      await refreshDirectory();
      status.classList.remove('error');
      status.textContent = forget ? 'تم نسيان المصدر.' : record.disabled ? 'تم تفعيل المصدر.' : 'تم تعطيل المصدر.';
    } catch (error) {
      status.classList.add('error');
      status.textContent = problem(error);
    }
  }
  button('enable').onclick = () => changeSource(false);
  button('forget').onclick = () => changeSource(true);
  button('cancel').onclick = () => show();
  button('refresh').onclick = () => { adding(false); load(selected, false, position()); };
  picker.onchange = () => { selected = picker.value; adding(false); load(selected); };
  button('prev').onclick = () => showPage(page - 1);
  button('next').onclick = () => showPage(page + 1);

  form.onsubmit = event => {
    event.preventDefault();
    if (loading) return;
    load(input.value, false, null, 'inspect');
  };

  button('remove').onclick = async () => {
    if (!selected || isGuest(readerHome) || !window.confirm('إلغاء متابعة الموقع؟ تبقى المحفوظات ومتابعات الناشرين. يُمسح فهرس منشوراته المؤقت إذا لم تتابع أي ناشر فيه.\n' + selected)) return;
    finish();
    clearPosts();
    const url = selected;
    row.inert = true;
    try {
      await removeSite(url);
      if (!panel.hidden && selected === url) show();
    } catch (error) {
      status.classList.add('error');
      status.textContent = problem(error);
    } finally {
      row.inert = false;
    }
  };

  window.addEventListener('webby:index-changed', () => {
    finish();
    clearPosts();
    listing++;
    records = [];
    directory.hidden = true;
    if (!panel.hidden) { updatePicker(); refreshDirectory(); }
  });

  // Stop pending work when leaving Web, including thumbnail reads.
  new MutationObserver(() => {
    if (!root.classList.contains('active') && !panel.hidden) {
      hide();
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('storage', event => {
    if (panel.hidden || !root.classList.contains('active')) return;
    if (event.key && event.key !== 'webby_user_data_v1') return;
    const previous = selected;
    refreshDirectory();
    if (current) {
      const { source_filters, blocked_sources } = getUserData();
      const { address } = current;
      if (source_filters?.[address] === false || (Array.isArray(blocked_sources) &&
          (blocked_sources.includes(address) || blocked_sources.includes(new URL(address).hostname)))) {
        clearPosts();
        updatePicker();
        adding(false);
        status.textContent = 'أُوقف عرض هذا المصدر.';
      }
    }
    const sites = isGuest(readerHome) ? [] : savedSites();
    if (sites.length === picker.options.length &&
        sites.every((s, i) => picker.options[i].value === s.url && picker.options[i].text.includes(s.name))) return;
    updatePicker();
    if (selected !== previous) show();
  });

  return { show, hide, isOpen: () => !panel.hidden };
}
