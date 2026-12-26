import { readerHome } from '../../core/site-home.js';
import { isSourceEnabled } from '../../core/user-data.js';
import { publicAddress } from '../../core/site-map.js';
import { readWddpFeed } from '../../core/wddp-reader.js';
import { listSources, sourceRecord, isDiscovery } from '../core/source-directory.js';
import { readDiscoveredSite, siteName } from '../core/webby-sites.js';
import { allowSource } from '../safety/policy-engine.js';
import { postCard, preview } from './webby-sites.js';
import { refreshCardSave } from './save-actions.js';
import {
  autoDiscover, autoPreference, autoSchedule, automaticEnabled, discoveryDue, setAutomatic
} from '../core/auto-discovery.js';

// Public posts stay out of the connector pools, history and search cache.
export function initSiteFeed(root, grid, filter, updateStatus) {
  const note = document.createElement('div');
  note.className = 'wb-feed-note';
  note.hidden = true;
  grid.before(note);
  // The directory can hold many sites. Keep at most two pages of rendered
  // previews in this tab. Never persist items, files or endpoint parameters.
  const pageSize = 3;
  const recent = new Map();
  const here = publicAddress(readerHome?.here);
  const back = readerHome?.resumeFeed || (performance.getEntriesByType('navigation')[0]?.type === 'back_forward'
    ? history.state : null);
  let restore = back?.webbyFeedTop;
  let page = back?.webbyFeedPage || 0;
  let priority = new Set(back?.webbyFeedPriority);
  let cards = [], controller, generation = 0, pending = false;
  let counts = { sites: 0, posts: 0, loading: false };
  function report(sites, posts, loading = false) {
    counts = { sites, posts, loading };
    window.dispatchEvent(new Event('webby:feed-counts'));
  }
  const info = document.createElement('span');
  info.setAttribute('role', 'status');
  const controls = document.createElement('div');
  controls.className = 'wb-feed-pages';
  const previous = pageButton('السابق', -1);
  const position = document.createElement('span');
  const next = pageButton('المواقع التالية', 1);
  controls.append(previous, position, next);
  controls.hidden = true;
  note.append(info, controls);

  // Keep discovery separate from the rendering controller. Cancelling a
  // scan must not destroy cards already read from the local directory.
  const hosted = !!here && document.head.hasAttribute('data-webby-site');
  const notice = document.createElement('div');
  notice.className = 'wb-auto-note';
  notice.hidden = true;
  notice.dir = 'rtl';
  const progress = document.createElement('span');
  progress.setAttribute('role', 'status');
  const action = document.createElement('button');
  action.type = 'button';
  notice.append(progress, action);
  grid.before(notice);
  let timer, scan, waiting, updateWaiting, resumed = back?.webbyFeedTop != null;
  const manualHint = 'اكتشف مصادر من «مواقع Webby» لعرض منشوراتها هنا.';

  function active() {
    return root.classList.contains('active') && !root.classList.contains('wb-sites-open') &&
      isSourceEnabled('webby');
  }

  function cancelScan() {
    clearTimeout(timer);
    timer = null;
    scan?.abort();
    scan = null;
    notice.hidden = true;
    action.onclick = null;
    if (info.textContent === manualHint && active()) note.hidden = false;
  }

  function offerUpdate(removed = false) {
    if (!active()) return;
    if (document.hidden) { updateWaiting = true; return; }
    // Never reorder a feed the user has already scrolled through merely
    // because more sources arrived. A withdrawal does need immediate revalidation.
    if (removed || (!grid.scrollTop && !page && !pending)) {
      refresh();
    } else {
      progress.textContent = 'اكتشفنا مواقع أخرى';
      action.textContent = 'عرض من البداية';
      action.onclick = () => refresh([]);
      notice.hidden = false;
    }
  }

  function scheduleScan(rows) {
    if (!hosted || !active()) return;
    if (resumed) { resumed = false; return; }
    if (document.hidden || !navigator.onLine) { waiting = true; return; }
    if (!discoveryDue()) return;
    timer = setTimeout(async () => {
      timer = null;
      if (!active() || !discoveryDue()) return;
      const job = new AbortController();
      scan = job;
      try {
        const result = await autoDiscover(here, rows, job.signal, stage => {
          if (!cards.length && controls.hidden && info.textContent === manualHint) note.hidden = true;
          progress.textContent = stage === 'map' ? 'جارٍ فحص خريطة الموقع…' : 'جارٍ البحث عن إعلانات Webby…';
          action.textContent = 'إيقاف التلقائي';
          action.onclick = () => {
            cancelScan();
            try {
              setAutomatic(false);
              if (!cards.length && !isSourceEnabled('web-external')) {
                info.textContent = 'أوقفت الاكتشاف التلقائي. يمكنك تفعيله من «مواقع Webby».';
                note.hidden = false;
              }
            } catch { info.textContent = 'توقفت الجولة. تعذّر حفظ الخيار.'; note.hidden = false; }
          };
          notice.hidden = false;
        });
        if (job.signal.aborted || !result || !active()) return;
        notice.hidden = true;
        scan = null;
        if (result.removed || result.added) offerUpdate(result.removed);
        else if (result.empty && !isSourceEnabled('web-external')) {
          info.textContent = result.failed ? 'تعذّر إكمال الاكتشاف. يمكنك المحاولة من «مواقع Webby».' :
            'لم تظهر مواقع أخرى في هذه الدفعة. يمكنك متابعة الاكتشاف من «مواقع Webby».';
          note.hidden = false;
        }
      } catch (error) {
        if (job.signal.aborted) return;
        notice.hidden = true;
        if (error.code === 'index_folder' || !isSourceEnabled('web-external')) {
          info.textContent = error.code === 'index_folder' ? error.message :
            'توقّف الاكتشاف التلقائي. يمكنك مراجعة «مواقع Webby».';
          note.hidden = false;
        }
      } finally {
        if (scan === job) scan = null;
      }
    }, 1200);
  }

  function pageButton(label, step) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.onclick = () => refresh(undefined, [], step);
    return button;
  }

  function sync() {
    if (!cards.length) return;
    const others = Array.from(grid.children).filter(card => !card.classList.contains('wb-site-card'));
    // Two sites lead the mix. Preserve the relative order of all external results.
    for (let i = cards.length - 1; i >= 0; i--) {
      const card = cards[i];
      card.style.display = filter() === 'all' || card.dataset.type === filter() ? '' : 'none';
      const slot = Math.max(0, (i - 1) * 2);
      const next = others[slot] || cards[i + 1] || null;
      const before = i === 0 && cards[1] ? cards[1] : next;
      if (card.parentNode !== grid || card.nextElementSibling !== before) grid.insertBefore(card, before);
    }
  }

  function clear() {
    controller?.abort();
    pending = false;
    for (const card of cards) card.remove();
    cards = [];
    info.textContent = '';
    note.hidden = true;
    controls.hidden = true;
  }

  function groupFor({ address, manifest, items }) {
    const site = new URL(address);
    const name = siteName(manifest, address);
    const nav = manifest.capabilities.navigation;
    return items.slice(0, 24).map(post => {
      const card = postCard(site, post, name, nav);
      card.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (!link) return;
        if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey ||
            event.altKey || event.shiftKey) return;
        const url = new URL(location.href);
        url.searchParams.set('view', 'web');
        const position = { webbyFeedTop: grid.scrollTop, webbyFeedFilter: filter(),
          webbyFeedPage: page, webbyFeedPriority: [...priority] };
        history.replaceState({ ...history.state, ...position }, '', url);
        if (nav?.enabled === true && nav.home_fragment === true) {
          readerHome?.carry(link, nav.site_filters === true ? position : null);
        }
      });
      return card;
    });
  }

  function feedKey(row) {
    if (row.address === here) return here;
    const feed = row.methods.feed;
    if (feed.parameterized || row.review) return null;
    return JSON.stringify([row.version, row.generatedAt, feed.path, row.name, row.firstSeen,
      row.via.filter(isDiscovery), row.directDescriptor]);
  }

  async function loadGroup(row, signal) {
    const { address } = row;
    const cached = recent.get(address);
    recent.delete(address);
    if (row.compact && cached) {
      row = await sourceRecord(address);
      signal.throwIfAborted();
      if (!row?.via.some(isDiscovery) || !row.methods.feed || row.methods.feed.reason ||
          row.disabled || row.blocked || row.review) throw new Error('unavailable');
    }
    const key = cached ? feedKey(row) : null;
    let entry;
    if (cached && key && cached.key === key && cached.expires > Date.now() &&
        (address === here || row.methods.feed.state === 'verified')) {
      // Local blocks, warnings and source throttles also apply on cache hits.
      const safety = await allowSource(new URL(address));
      signal.throwIfAborted();
      if (safety.action !== 'show_normal') throw new Error('review');
      entry = cached;
      entry.group.forEach(refreshCardSave);
    } else {
      // Any new content request still verifies the site's current WDDP
      // consent, identity and read conditions just before reading the feed.
      const result = address === here
        ? await readWddpFeed(address, { signal, fromMap: true, fromAnnouncement: true })
        : await readDiscoveredSite(address, 'feed', { signal, automatic: true });
      signal.throwIfAborted();
      // Cache against the descriptor verified by this exact read.
      const evidence = address === here ? row : result.evidence;
      if (!evidence || (address !== here && !evidence.via.some(isDiscovery))) throw new Error('removed');
      entry = { key: feedKey(evidence), group: groupFor(result), expires: Date.now() + 120000 };
    }
    if (entry.key) recent.set(address, entry);
    while (recent.size > 2 * pageSize + 1) recent.delete(recent.keys().next().value);
    return entry.group;
  }

  async function refresh(discovered, messages = [], step = 0) {
    cancelScan();
    waiting = updateWaiting = false;
    if (!isSourceEnabled('webby')) {
      generation++;
      clear();
      report(counts.sites, counts.posts);
      updateStatus();
      return;
    }
    if (!root.classList.contains('active') || root.classList.contains('wb-sites-open')) return;
    const run = ++generation;
    controller?.abort();
    pending = true;
    report(counts.sites, counts.posts, true);
    previous.disabled = next.disabled = true;
    if (step || discovered) info.textContent = 'جارٍ قراءة خلاصات Webby…';
    let rows;
    try { rows = await listSources(here, true); }
    catch (error) {
      if (run !== generation) return;
      recent.clear();
      clear();
      report(0, 0);
      if (error.code === 'index_folder') {
        note.hidden = false;
        info.textContent = error.message;
      }
      updateStatus();
      return;
    }
    if (run !== generation) return;
    const sources = rows.filter(r => r.address !== here && r.via?.some(isDiscovery));
    if (!sources.length) {
      const hadCards = cards.length > 0;
      recent.clear();
      clear();
      report(0, 0);
      if (!isSourceEnabled('web-external')) {
        note.hidden = false;
        info.textContent = manualHint;
      }
      if (hadCards) updateStatus();
      if (!discovered && !step) scheduleScan(rows);
      return;
    }
    const sites = sources.filter(r => !r.blocked && !r.disabled && r.methods.feed &&
      !r.methods.feed.reason && (!r.review || (!discovered && r.review === 'unavailable')));
    const eligible = new Set(sites.filter(r => !r.review).map(r => r.address));
    for (const [address, entry] of recent) {
      if (entry.expires <= Date.now() || (address !== here && !eligible.has(address))) recent.delete(address);
    }
    if (discovered) {
      priority = new Set(discovered);
      page = 0;
      restore = null;
    }
    sites.sort((a, b) => Number(priority.has(b.address)) - Number(priority.has(a.address)) ||
      b.firstSeen - a.firstSeen || a.address.localeCompare(b.address));
    const pages = Math.max(1, Math.ceil(sites.length / pageSize));
    page = Math.min(Math.max(0, page + step), pages - 1);
    const batch = sites.slice(page * pageSize, (page + 1) * pageSize);
    if (here) batch.unshift({ address: here });
    const top = grid.scrollTop;
    if (discovered || step) grid.scrollTop = 0;
    clear();
    note.hidden = false;
    controls.hidden = pages <= 1;
    position.textContent = 'دفعة ' + (page + 1) + ' من ' + pages;
    pending = true;
    controller = new AbortController();
    const { signal } = controller;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || signal.aborted) continue;
        observer.unobserve(entry.target);
        preview(entry.target.querySelector('img'), signal).catch(() => {});
      }
    }, { root: grid, rootMargin: '120px' });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    info.textContent = 'جارٍ قراءة خلاصات Webby…';
    const groups = [];
    let failed = 0;
    for (let i = 0; i < batch.length; i += 2) {
      const results = await Promise.allSettled(batch.slice(i, i + 2).map(row => loadGroup(row, signal)));
      if (signal.aborted) return;
      for (const result of results) {
        if (result.status === 'rejected') failed++;
        else groups.push(result.value);
      }
      const visible = [];
      // IDs are unique within a verified feed, not across sites.
      for (let n = 0; n < 24 && visible.length < 80; n++) {
        for (const group of groups) {
          if (group[n] && visible.length < 80) visible.push(group[n]);
        }
      }
      for (const card of cards) {
        if (!visible.includes(card)) {
          for (const img of card.querySelectorAll('img[data-url]')) observer.unobserve(img.parentElement);
          card.remove();
        }
      }
      for (const card of visible) {
        if (!card.isConnected) {
          for (const img of card.querySelectorAll('img[hidden][data-url]')) observer.observe(img.parentElement);
        }
      }
      cards = visible;
      sync();
      updateStatus();
    }
    pending = false;
    previous.disabled = page <= 0;
    next.disabled = page >= pages - 1;
    if (restore != null) grid.scrollTop = restore;
    else if (!discovered && !step && !grid.scrollTop) grid.scrollTop = top;
    restore = null;
    report(groups.length, cards.length);
    const summary = [];
    if (!cards.length && !failed && !isSourceEnabled('web-external')) summary.push('لا توجد منشورات متاحة في هذه الدفعة.');
    if (failed) summary.push('تعذّرت قراءة ' + failed);
    info.textContent = summary.concat(messages).join(' · ');
    note.hidden = controls.hidden && !info.textContent;
    if (!discovered && !step) scheduleScan(rows);
  }

  new MutationObserver(() => {
    if (!root.classList.contains('active') || root.classList.contains('wb-sites-open')) {
      generation++;
      cancelScan();
      if (pending) clear();
      else controller?.abort();
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });

  function connectivityChanged() {
    if (!hosted) return;
    if (document.hidden || !navigator.onLine) {
      if (scan || timer) { waiting = true; cancelScan(); }
    } else if (active() && updateWaiting) {
      updateWaiting = false;
      offerUpdate();
    } else if (waiting && active()) {
      waiting = false;
      if (!pending && discoveryDue()) refresh();
    }
  }
  document.addEventListener('visibilitychange', connectivityChanged);
  window.addEventListener('offline', connectivityChanged);
  window.addEventListener('online', connectivityChanged);
  window.addEventListener('pagehide', cancelScan);
  window.addEventListener('webby:index-changed', () => {
    generation++;
    restore = null;
    page = 0;
    priority.clear();
    recent.clear();
    clear();
    report(0, 0);
    updateStatus();
    refresh();
  });
  window.addEventListener('storage', event => {
    if (event.key === autoPreference && hosted) {
      if (!automaticEnabled()) cancelScan();
      else if (active() && !document.hidden && !pending && !grid.scrollTop) refresh();
    }
    if (event.key === autoSchedule && event.newValue && hosted && active()) {
      let change;
      try { change = JSON.parse(event.newValue); } catch { return; }
      if (change?.changed) offerUpdate(change.removed);
    }
    if (!event.key || event.key === 'webby_user_data_v1') {
      if (root.classList.contains('active')) refresh();
      else { generation++; clear(); }
    }
  });
  return { sync, refresh, counts: () => counts };
}
