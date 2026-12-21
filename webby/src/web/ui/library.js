import { readerHome } from '../../core/site-home.js';
import { libraryKey, readPersonalData } from '../../core/user-data.js';
import { linkEntry, postEntry, changeEntry, personalList, takeRequest, isGuest, savedImages, discardCover } from '../../core/library.js';
import { readDiscoveredSite, syncSite, removeSite } from '../core/webby-sites.js';
import { indexedPublications, sourceRecord } from '../core/source-directory.js';
import { indexStore } from '../core/site-index.js';
import { previewLookup } from '../core/post-index.js';
import { scopedUrl, siteRoot } from '../safety/local-checks.js';
import { identityLinks, postCard, preview, confirmWarning } from './webby-sites.js';
import { publisherEntry, followPublisher, refreshSaveButtons } from './save-actions.js';

const PAGE = 24, BATCH = 4;
const byDate = row => Date.parse(row.post.published_at) || 0;
const label = item => item.publisher ? 'ناشر · ' + item.creator + ' — ' + item.name : 'موقع · ' + (item.name || item.url);

async function readPosts(address, signal) {
  try { return await readDiscoveredSite(address, 'catalog', { signal, confirmWarning }); }
  catch (error) {
    if (signal.aborted || error.code !== 'catalog_unavailable') throw error;
    return readDiscoveredSite(address, 'feed', { signal, confirmWarning });
  }
}

export function initLibrary(view, browse) {
  view.innerHTML = `<div class="wb-library" dir="rtl">
    <header><h2>المفضلة</h2><button type="button" data-add aria-expanded="false">＋ حفظ رابط</button></header>
    <form hidden>
      <input name="url" aria-label="رابط الصفحة" dir="ltr" placeholder="https://…" type="url" required>
      <input name="title" aria-label="عنوان الرابط" dir="auto" placeholder="العنوان (اختياري)" maxlength="300">
      <button type="submit">حفظ</button>
    </form>
    <nav aria-label="أقسام المفضلة">
      <button data-tab="bookmarks"></button><button data-tab="subscriptions"></button>
    </nav>
    <div class="wb-follow-tools" hidden>
      <select aria-label="عرض المتابعات"></select>
      <button data-refresh>تحديث</button><button data-remove hidden>إلغاء المتابعة</button>
    </div>
    <div class="wb-library-status" role="status"></div>
    <div class="wb-library-feed"></div>
    <footer><button data-more hidden>عرض المزيد</button><button data-prev hidden>المواقع السابقة</button><button data-next hidden>المواقع التالية</button></footer>
  </div>`;
  const find = selector => view.querySelector(selector);
  const root = find('.wb-library'), feed = find('.wb-library-feed'), status = find('[role=status]');
  const form = find('form'), add = find('[data-add]'), picker = find('select');
  const tools = find('.wb-follow-tools'), remove = find('[data-remove]');
  const next = find('[data-next]'), prev = find('[data-prev]'), more = find('[data-more]');
  const tabs = [...view.querySelectorAll('[data-tab]')];
  let pending = takeRequest(), current = 'bookmarks', selected = '', controller;
  let back = performance.getEntriesByType('navigation')[0]?.type === 'back_forward'
    ? history.state?.webbyLibrary : null;
  let entries = [], follows = [], groups = [], rows = [], failures = [], offset = 0, limit = PAGE;
  let observer;

  function stop() {
    controller?.abort();
    observer?.disconnect();
    controller = null;
  }

  function empty(text, action = 'تصفّح Web', run = browse) {
    feed.innerHTML = '<div class="wb-empty"><p></p><button></button></div>';
    feed.querySelector('p').textContent = text;
    const button = feed.querySelector('button');
    button.textContent = action;
    button.onclick = run;
  }

  function returningLink(link, carry) {
    link.rel = 'noopener noreferrer';
    link.onclick = event => {
      if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const url = new URL(location.href);
      url.searchParams.set('view', 'bookmarks');
      history.replaceState({ ...history.state, webbyLibrary: { current, selected, limit, offset, top: root.scrollTop } }, '', url);
      if (carry) readerHome?.carry(link);
    };
  }

  function showCover(entry, link) {
    savedImages(entry).then(images => {
      if (!images || !link.isConnected || !link.hasAttribute('href')) return;
      function attach(blob, target) {
        if (!blob || !target) return;
        const img = new Image();
        const src = URL.createObjectURL(blob);
        img.alt = '';
        img.onload = () => {
          URL.revokeObjectURL(src);
          if (target.isConnected && link.hasAttribute('href')) target.append(img);
        };
        img.onerror = () => URL.revokeObjectURL(src);
        img.src = src;
      }
      attach(images.blob, link.querySelector('.wb-cover'));
      attach(images.logo, link.parentElement.querySelector('.wb-site-link .wb-identity-icon'));
      if (images.creator && link.dataset.creator === images.creator) {
        attach(images.avatar, link.parentElement.querySelector('.wb-publisher-link .wb-identity-icon'));
      }
    }).catch(() => {});
  }
  function showSaved() {
    const bySource = new Map();
    const { source_filters, blocked_sources } = readPersonalData();
    feed.replaceChildren();
    for (const entry of entries.slice(0, limit)) {
      const row = document.createElement('article');
      row.className = 'wb-saved-row web-card';
      row.innerHTML = '<a><div class="wb-cover" aria-hidden="true"><b dir="auto"></b><small></small></div>' +
        '<div class="wb-saved-copy"><strong dir="auto"></strong><span dir="auto"></span></div></a>' +
        '<button class="wb-unsave" type="button" aria-label="إزالة من المحفوظات" title="إزالة من المحفوظات">' +
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/></svg></button>';
      const link = row.querySelector('a');
      link.className = 'wb-saved-post';
      const isPost = entry.type === 'wddp-post';
      const describe = (url, item) => {
        link.href = url.href;
        link.title = url.href;
        const host = url.hostname.replace(/^www\./, '');
        const kind = entry.kind || (isPost ? 'text' : 'link');
        const media = { image: 'صورة', video: 'فيديو', audio: 'صوت', text: 'نص' };
        const source = isPost ? String(item.name || host) : host;
        const hue = [...source].reduce((value, char) => (value * 31 + char.codePointAt(0)) % 360, 210);
        row.style.setProperty('--cover-hue', String(hue));
        link.querySelector('small').textContent = media[kind] || (isPost ? 'منشور' : 'رابط ↗');
        link.querySelector('.wb-cover b').textContent = item.description?.trim().slice(0, 140) ||
          (isPost ? source : host.split('.')[0].slice(0, 2).toUpperCase());
        row.classList.toggle('wb-initials', !isPost);
        link.querySelector('strong').textContent = isPost
          ? item.title?.trim() || item.description?.trim().slice(0, 96) || 'منشور'
          : item.title || item.name || url.hostname;
        if (isPost) {
          link.dataset.creator = item.creator_id || item.creator || '';
          const identities = identityLinks(siteRoot(entry.source), item, source, { offline: true });
          row.querySelector('.wb-identities')?.remove();
          link.after(identities);
          identities.querySelectorAll('a').forEach(a => returningLink(a, entry.navigation === true));
          link.querySelector('span').textContent = '';
        } else link.querySelector('span').textContent =
          (item.name && item.name !== url.hostname ? item.name + ' · ' : '') + host + ' ↗';
      };
      try {
        if (isPost) {
          const site = siteRoot(entry.source);
          describe(scopedUrl(site, entry.url), entry);
          if (source_filters?.[site.href] === false || blocked_sources?.includes(site.href) || blocked_sources?.includes(site.hostname)) {
            link.removeAttribute('href');
            row.querySelector('.wb-identities')?.remove();
            link.querySelector('span').textContent = 'مصدر معطّل أو محظور';
          } else {
            returningLink(link, entry.navigation === true);
            if (!bySource.has(entry.source)) bySource.set(entry.source, []);
            bySource.get(entry.source).push({ entry, link, describe });
          }
        } else {
          describe(new URL(linkEntry(entry.url).url), entry);
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          showCover(entry, link);
        }
      } catch { link.querySelector('strong').textContent = 'الرابط غير متاح'; }
      row.querySelector('button').onclick = () => {
        try { changeEntry('bookmarks', entry, false); }
        catch (error) { status.textContent = error.message; }
      };
      feed.append(row);
    }
    more.hidden = entries.length <= limit;
    if (!entries.length) empty('احفظ منشوراً من بطاقته أو أضف رابطاً للعودة إليه هنا.');
    // No network reads on the saved tab. A partial feed or a failed read
    // cannot prove a deletion. Keep the private bookmark in every case.
    for (const [source, items] of bySource) {
      updateSaved(source, items).catch(() => {});
    }
  }

  async function updateSaved(source, items) {
    const lookup = await indexedPublications(source);
    if (!items[0].link.isConnected) return;
    if (!lookup) {
      const record = await sourceRecord(source);
      if (!record || (!record.review && !record.blocked && !record.disabled && !record.methods?.catalog?.reason)) {
        for (const { entry, link } of items) showCover(entry, link);
      }
      return;
    }
    const cached = await indexStore(source).catch(() => null);
    const record = await sourceRecord(source);
    if (!items[0].link.isConnected) return;
    const posts = new Map(cached?.revision === lookup.revision ? cached.items.map(p => [p.id, p]) : []);
    for (const { entry, link, describe } of items) {
      if (!lookup.posts.has(entry.id)) {
        discardCover(entry);
        link.removeAttribute('href');
        link.parentElement.querySelector('.wb-identities')?.remove();
        link.querySelector('span').textContent = 'لم يعد عاماً في آخر فهرس للموقع';
        continue;
      }
      const post = posts.get(entry.id);
      if (post) describe(scopedUrl(siteRoot(source), post.url || post.page), { ...post, name: record?.name || entry.name });
      showCover(entry, link);
      returningLink(link, !!record?.methods?.navigation);
    }
  }

  function showPosts() {
    observer?.disconnect();
    const { signal } = controller;
    observer = new IntersectionObserver(changes => {
      for (const change of changes) if (change.isIntersecting && !signal.aborted) {
        observer.unobserve(change.target);
        preview(change.target.querySelector('img'), signal).catch(() => {});
      }
    }, { root, rootMargin: '180px' });
    feed.replaceChildren();
    for (const { site, post, name, nav } of rows.slice(0, limit)) {
      const card = postCard(site, post, name, nav);
      card.querySelectorAll('a[href]').forEach(link =>
        returningLink(link, nav?.enabled === true && nav.home_fragment === true));
      feed.append(card);
      for (const img of card.querySelectorAll('img[data-url]')) observer.observe(img.parentElement);
    }
    const range = groups.length > BATCH ? ' · المواقع ' + (offset + 1) + '–' +
      Math.min(offset + BATCH, groups.length) + ' من ' + groups.length : '';
    status.textContent = 'الأحدث أولاً' + range +
      (failures.length ? ' · تعذّرت القراءة من ' + failures.join('، ') : '');
    more.hidden = rows.length <= limit;
    next.hidden = offset + BATCH >= groups.length;
    prev.hidden = offset === 0;
    if (!rows.length) empty(failures.length ? 'تعذّر عرض المنشورات. بقيت المتابعات محفوظة.' :
      'لا توجد منشورات عامة لهذه المتابعة في النتائج المتاحة.');
  }

  async function loadBatch() {
    const { signal } = controller;
    const batch = groups.slice(offset, offset + BATCH);
    next.hidden = prev.hidden = more.hidden = true;
    status.textContent = 'جارٍ قراءة منشورات المتابعات…';
    async function worker() {
      while (!signal.aborted && batch.length) {
        const [address, subscriptions] = batch.shift();
        try {
          const data = await readPosts(address, signal);
          if (signal.aborted) return;
          const lookup = data.publications || previewLookup(address, data.items);
          const site = new URL(address);
          const all = subscriptions.some(s => s.type === 'wddp');
          const authors = new Set(subscriptions.map(s => s.publisher));
          for (const post of data.items) {
            if (all || authors.has(lookup.posts.get(post.id)?.publisher)) {
              rows.push({ site, post, name: data.name, nav: data.manifest.capabilities.navigation });
            }
          }
        } catch (error) {
          if (!signal.aborted) failures.push((subscriptions[0].name || address) + ' (' + error.message + ')');
        }
      }
    }
    await Promise.all([worker(), worker()]);
    if (signal.aborted) return;
    rows.sort((a, b) => byDate(b) - byDate(a) || a.site.href.localeCompare(b.site.href) || a.post.id.localeCompare(b.post.id));
    showPosts();
  }

  async function fulfil(request, signal) {
    const { action, address, id } = request;
    const description = { post: 'حفظ المنشور', publisher: 'متابعة ناشر المنشور', site: 'متابعة الموقع' };
    if (!window.confirm('هل تريد قراءة هذا الموقع من أجل ' + description[action] + '؟\n' + address +
        (id ? '\n' + id : ''))) return;
    status.textContent = 'جارٍ التحقّق من الموقع…';
    if (action === 'site') {
      await syncSite(address, { signal, adding: true, confirmWarning });
    } else {
      const data = await readPosts(address, signal);
      signal.throwIfAborted();
      const post = data.items.find(item => item.id === id);
      if (!post) throw new Error('المنشور غير متاح في بيانات الموقع الحالية.');
      if (action === 'post') {
        const nav = data.manifest.capabilities.navigation;
        changeEntry('bookmarks', postEntry(address, post, data.name, nav?.enabled && nav.home_fragment), true);
      } else {
        const entry = publisherEntry(address, post, data.name);
        if (!entry) throw new Error('لا تتوفر هوية للناشر.');
        await followPublisher(entry);
      }
    }
    status.textContent = action === 'post' ? 'تم الحفظ في المفضلة' : 'تمت المتابعة';
  }

  function counts() {
    const data = readPersonalData();
    entries = personalList('bookmarks', data);
    follows = personalList('subscriptions', data).filter(s => ['wddp', 'wddp-publisher'].includes(s.type) && s.url);
    tabs[0].textContent = 'المحفوظات · ' + entries.length;
    tabs[1].textContent = 'المتابعات · ' + follows.length;
  }

  async function render(restore) {
    stop();
    controller = new AbortController();
    const { signal } = controller;
    groups = [];
    rows = [];
    feed.replaceChildren();
    next.hidden = prev.hidden = more.hidden = tools.hidden = true;
    status.textContent = '';
    root.scrollTop = 0;
    if (isGuest(readerHome)) {
      add.hidden = form.hidden = find('nav').hidden = true;
      empty('مفضّلتك محفوظة في موقعك الأساسي.', 'الرجوع إلى الأساسي', () => readerHome.visit('bookmarks'));
      return;
    }
    find('nav').hidden = false;
    if (restore?.current === 'subscriptions') {
      current = 'subscriptions';
      selected = restore.selected;
    }
    limit = restore?.limit || PAGE;
    add.hidden = current !== 'bookmarks';
    form.hidden = true;
    add.setAttribute('aria-expanded', 'false');
    const following = current === 'subscriptions';
    feed.classList.toggle('wb-follow-grid', following);
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.tab === current));
    try {
      counts();
      if (!following) showSaved();
      else if (!follows.length) empty('تابع موقعاً أو ناشراً من بطاقة منشور لتجد جديده هنا.');
      else {
        tools.hidden = false;
        const labels = new Map();
        for (const entry of follows) labels.set(label(entry), (labels.get(label(entry)) || 0) + 1);
        picker.replaceChildren(new Option('كل المتابعات', ''), ...follows.map(item => {
          const title = label(item);
          const suffix = labels.get(title) > 1 ? ' · ' + item.url +
            (item.publisher ? ' · ' + item.publisher.slice(-8) : '') : '';
          return new Option(title + suffix, libraryKey(item));
        }));
        picker.value = selected;
        if (picker.selectedIndex < 0) picker.selectedIndex = 0;
        selected = picker.value;
        remove.hidden = !selected;
        const map = new Map();
        for (const item of follows) {
          if (selected && libraryKey(item) !== selected) continue;
          if (!map.has(item.url)) map.set(item.url, []);
          map.get(item.url).push(item);
        }
        groups = [...map];
        offset = restore?.offset < groups.length ? restore.offset : 0;
        failures = [];
        await loadBatch();
      }
      if (signal.aborted) return;
      if (restore?.top) root.scrollTop = restore.top;
      if (pending) {
        const request = pending;
        pending = null;
        await fulfil(request, signal);
      }
    } catch (error) { if (!signal.aborted) status.textContent = error.message; }
  }

  for (const tab of tabs) tab.onclick = () => {
    if (current === tab.dataset.tab) return;
    current = tab.dataset.tab;
    render();
  };
  picker.onchange = () => { selected = picker.value; render(); };
  find('[data-refresh]').onclick = () => render({ offset });
  remove.onclick = async () => {
    const item = follows.find(s => libraryKey(s) === selected);
    if (!item || !window.confirm('إلغاء المتابعة؟ ستبقى المحفوظات.\n' + label(item))) return;
    try {
      if (item.publisher) changeEntry('subscriptions', item, false);
      else await removeSite(item.url);
    } catch (error) { status.textContent = error.message; }
  };
  more.onclick = () => {
    limit += PAGE;
    if (current === 'bookmarks') showSaved();
    else showPosts();
  };
  prev.onclick = () => render({ offset: Math.max(0, offset - BATCH) });
  next.onclick = () => render({ offset: offset + BATCH });
  add.onclick = () => {
    form.hidden = !form.hidden;
    add.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) form.elements.url.focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    try {
      const entry = linkEntry(form.elements.url.value, form.elements.title.value);
      if (entries.some(item => libraryKey(item) === entry.url)) {
        status.textContent = 'هذا الرابط محفوظ من قبل.';
        return;
      }
      changeEntry('bookmarks', entry, true);
      form.reset();
      form.hidden = true;
      add.setAttribute('aria-expanded', 'false');
      status.textContent = 'تم حفظ الرابط';
    } catch (error) { status.textContent = error.message; }
  };
  window.addEventListener('webby:library-changed', event => {
    if (!controller || isGuest(readerHome)) return;
    counts();
    if (current === event.detail) {
      if (current === 'bookmarks') showSaved();
      else render();
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && controller) render({ current, selected, limit, offset, top: root.scrollTop });
  });
  window.addEventListener('storage', event => {
    if (controller && (!event.key || event.key === 'webby_user_data_v1')) {
      try {
        const before = JSON.parse(event.oldValue), after = JSON.parse(event.newValue);
        const changed = key => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]);
        if (!event.key || changed('subscriptions') || changed('bookmarks') ||
            changed('blocked_sources') || changed('source_filters')) render();
      } catch { render(); }
    }
  });
  return {
    show() { render(back); back = null; },
    hide() { stop(); feed.replaceChildren(); rows = []; entries = []; follows = []; groups = []; },
    homeChanged() { refreshSaveButtons(); if (controller) render(); }
  };
}
