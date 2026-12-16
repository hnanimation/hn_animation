import { savedSites, syncSite, removeSite } from '../core/webby-sites.js';
import { scopedUrl } from '../safety/local-checks.js';
import { readerHome } from '../../core/site-home.js';

const PAGE_SIZE = 24;
const labels = { image: 'صورة', video: 'فيديو', audio: 'صوت' };

function webbyLink(anchor, url) {
  anchor.href = url;
  anchor.target = '_self';
  anchor.rel = 'noopener noreferrer';
}

// Keep previews out of the search cache. No audio/video or original download
// is required to display a post. A missing thumbnail leaves a readable card.
async function preview(img, signal) {
  const limit = 2 * 1024 * 1024;
  const response = await fetch(img.dataset.url, {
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
  if (signal.aborted) return;
  const objectURL = URL.createObjectURL(new Blob(chunks, { type }));
  const release = () => URL.revokeObjectURL(objectURL);
  signal.addEventListener('abort', release, { once: true });
  img.onload = () => { img.hidden = false; release(); };
  img.onerror = release;
  img.src = objectURL;
}

function postCard(site, post, name) {
  const card = document.createElement('a');
  card.className = 'web-card wb-site-card';
  webbyLink(card, scopedUrl(site, post.url || post.page));
  card.innerHTML = '<div class="web-card-thumb"><span class="wb-site-excerpt" dir="auto"></span>' +
    '<img hidden alt="" decoding="async"><span class="web-card-badge"></span></div>' +
    '<div class="web-card-body"><h3 class="web-card-title" dir="auto"></h3>' +
    '<div class="web-card-meta"><bdi class="web-card-creator"></bdi><bdi class="wb-site-date"></bdi></div></div>';
  const media = post.media || [];
  const kind = media.find(m => m.type !== 'audio')?.type || media[0]?.type;
  const caption = labels[kind] || 'نص';
  card.querySelector('.web-card-badge').textContent = caption + (media.length > 1 ? ' · ' + media.length : '');
  card.querySelector('.wb-site-excerpt').textContent = post.description?.trim().slice(0, 220) || caption;
  card.querySelector('h3').textContent = post.title.trim() || post.description?.slice(0, 80) || 'منشور';
  card.querySelector('.web-card-creator').textContent = post.creator || name;
  if (typeof post.published_at === 'string') {
    card.querySelector('.wb-site-date').textContent = post.published_at.slice(0, 10);
  }
  const thumb = post.thumbnail || media.find(m => m.thumbnail)?.thumbnail || media.find(m => m.poster)?.poster;
  if (thumb) card.querySelector('img').dataset.url = scopedUrl(site, thumb).href;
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

function confirmWarning(safety) {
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
      <div class="wb-sites-row" hidden>
        <select aria-label="المواقع المضافة"></select>
        <button type="button" data-action="refresh">تحديث</button>
        <button type="button" data-action="remove">إزالة</button>
        <button type="button" data-action="new" aria-expanded="false" aria-controls="wb-sites-form">+ إضافة موقع</button>
      </div>
      <form id="wb-sites-form">
        <label for="wb-sites-url">إضافة موقع Webby</label>
        <div class="wb-sites-entry">
          <input id="wb-sites-url" type="text" inputmode="url" dir="ltr" placeholder="https://example.org/site/"
                 autocapitalize="none" spellcheck="false" autocomplete="off" required>
          <button type="submit">إضافة</button>
          <button type="button" data-action="cancel">إلغاء</button>
        </div>
        <p>أدخل رابط الموقع أو أحد منشوراته أو ملف <bdi dir="ltr">wddp.json</bdi>. يُحفظ الموقع في اشتراكاتك على هذا الجهاز.</p>
      </form>
      <div class="wb-sites-info"><a dir="ltr" hidden></a><span role="status" aria-live="polite"></span></div>
      <p class="wb-sites-note" hidden></p>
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
  let selected = '', current = null, loading = null, previews = null, page = 0;

  // Back may rebuild the reader instead of restoring the document from memory.
  // Keep the source in this history entry only, never in a shared link.
  let returning = performance.getEntriesByType('navigation')[0]?.type === 'back_forward'
    ? history.state?.webbySites : null;
  if (returning && savedSites().some(site => site.url === returning.address)) {
    selected = returning.address;
    panel.hidden = false;
  } else returning = null;

  panel.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey || !current || !event.target.closest('a[href]')) return;
    const url = new URL(location.href);
    url.searchParams.set('view', 'web');
    const webbySites = { address: selected, page, top: grid.scrollTop };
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
    grid.replaceChildren();
    pages.hidden = note.hidden = link.hidden = true;
    link.removeAttribute('href');
    status.textContent = '';
    status.classList.remove('error');
  }

  function showPage(number) {
    previews?.abort();
    previews = new AbortController();
    const { signal } = previews;
    const { items, name, address } = current;
    const count = Math.ceil(items.length / PAGE_SIZE);
    page = Math.max(0, Math.min(number, count - 1));
    const site = new URL(address);
    const part = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    grid.replaceChildren(...part.map(post => postCard(site, post, name)));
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

  function adding(open) {
    form.hidden = !open;
    button('new').setAttribute('aria-expanded', String(open));
    button('cancel').hidden = !selected;
    if (open) input.focus();
    else input.value = '';
  }

  function updatePicker() {
    const sites = savedSites();
    if (!sites.some(s => s.url === selected)) selected = sites[0]?.url || '';
    picker.replaceChildren(...sites.map(({ name, url }) => {
      // Keep user-provided names and LTR addresses separate in RTL native menus.
      const title = name.replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
      return new Option((title ? '\u2068' + title + '\u2069 · ' : '') + '\u2066' + url + '\u2069', url);

    }));
    picker.value = selected;
    row.hidden = !selected;
    panel.classList.toggle('is-empty', !selected);
  }

  function finish() {
    loading?.abort();
    loading = null;
    panel.removeAttribute('aria-busy');
    form.querySelector('[type=submit]').disabled = false;
    button('refresh').disabled = false;
  }

  async function load(address, isNew = false, position = null) {
    finish();
    clearPosts();
    const controller = new AbortController();
    loading = controller;
    const { signal } = controller;
    panel.setAttribute('aria-busy', 'true');
    form.querySelector('[type=submit]').disabled = true;
    button('refresh').disabled = true;
    status.textContent = 'جارٍ التحقّق من الموقع…';
    try {
      const data = await syncSite(address, { signal, confirmWarning, adding: isNew });
      if (signal.aborted) return;
      const url = data.address;
      selected = url;
      current = data;
      updatePicker();
      adding(false);
      webbyLink(link, url);
      link.textContent = url;
      link.hidden = false;
      const reasons = warningText(data.safety);
      const messages = [];
      if (reasons) messages.push('تنبيه — ' + reasons);
      if (!data.cached) messages.push('لم تتوفر مساحة لحفظ الفهرس محلياً.');
      note.textContent = messages.join(' · ');
      note.hidden = !messages.length;
      const state = { catalog: 'تم التحديث', changes: 'تم تطبيق التغييرات', unchanged: 'لا تغييرات' };
      status.textContent = data.items.length
        ? postCount(data.items.length) + ' · ' + state[data.source]
        : 'لا توجد منشورات عامة حالياً.';
      showPage(position?.page ?? 0);
      if (position) grid.scrollTop = position.top;
    } catch (error) {
      if (signal.aborted) return;
      clearPosts();
      updatePicker();
      status.classList.add('error');
      status.textContent = problem(error);
      if (isNew || !selected) adding(true);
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
    adding(startAdding || !selected);
    if (selected && !startAdding) load(selected, false, returning);
    returning = null;
  }

  function hide() {
    if (panel.hidden) return;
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
  button('cancel').onclick = () => show();
  button('refresh').onclick = () => { adding(false); load(selected, false, { page, top: grid.scrollTop }); };
  picker.onchange = () => { selected = picker.value; adding(false); load(selected); };
  button('prev').onclick = () => showPage(page - 1);
  button('next').onclick = () => showPage(page + 1);

  form.onsubmit = event => {
    event.preventDefault();
    if (loading) return;
    load(input.value, true);
  };

  button('remove').onclick = async () => {
    if (!selected || !window.confirm('إزالة الموقع من اشتراكاتك ومسح فهرسه المحلي؟\n' + selected)) return;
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

  // Stop pending work when leaving Web, including thumbnail reads.
  new MutationObserver(() => {
    if (!root.classList.contains('active') && !panel.hidden) {
      finish();
      clearPosts();
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('storage', event => {
    if (panel.hidden || !root.classList.contains('active')) return;
    if (event.key && event.key !== 'webby_user_data_v1') return;
    const previous = selected;
    const sites = savedSites();
    if (sites.length === picker.options.length &&
        sites.every((s, i) => picker.options[i].value === s.url && picker.options[i].text.includes(s.name))) return;
    updatePicker();
    if (selected !== previous) show();
  });

  return { show, hide, isOpen: () => !panel.hidden };
}
