import { readerHome } from '../../core/site-home.js';
import { publicAddress } from '../../core/site-map.js';
import { readWddpFeed } from '../../core/wddp-reader.js';
import { listSources, isDiscovery } from '../core/source-directory.js';
import { readDiscoveredSite, siteName } from '../core/webby-sites.js';
import { postCard, preview } from './webby-sites.js';

// Public posts stay out of the connector pools, history and search cache.
export function initSiteFeed(root, grid, filter, updateStatus) {
  const note = document.createElement('div');
  note.className = 'wb-feed-note';
  note.setAttribute('role', 'status');
  grid.before(note);
  let cards = [], controller, signature, expires = 0, generation = 0, pending = false;
  let restore = performance.getEntriesByType('navigation')[0]?.type === 'back_forward'
    ? history.state?.webbyFeedTop : null;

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
    note.textContent = '';
    signature = null;
  }

  async function refresh(discovered, messages = []) {
    if (!root.classList.contains('active') || root.classList.contains('wb-sites-open')) return;
    const run = ++generation;
    const here = publicAddress(readerHome?.here);
    const rows = await listSources(here).catch(() => []);
    if (run !== generation) return;
    const sources = rows.filter(r => r.address !== here && r.via?.some(isDiscovery));
    if (!sources.length) {
      if (signature) { clear(); updateStatus(); }
      return;
    }
    const sites = sources.filter(r => !r.blocked && !r.disabled && r.methods.feed &&
      !r.methods.feed.reason && (!r.review || r.review === 'unavailable'));
    const priority = new Set(discovered);
    sites.sort((a, b) => Number(priority.has(b.address)) - Number(priority.has(a.address)) ||
      b.firstSeen - a.firstSeen || a.address.localeCompare(b.address));
    const addresses = sites.slice(0, 16).map(r => r.address);
    if (here) addresses.unshift(here);
    const key = JSON.stringify([...addresses].sort());
    if (!discovered && signature === key && Date.now() < expires) { sync(); return; }
    clear();
    signature = key;
    expires = Date.now() + 120000;
    if (discovered) grid.scrollTop = 0;
    controller = new AbortController();
    pending = true;
    const { signal } = controller;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting || signal.aborted) continue;
        observer.unobserve(entry.target);
        preview(entry.target.querySelector('img'), signal).catch(() => {});
      }
    }, { root: grid, rootMargin: '120px' });
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
    note.textContent = 'جارٍ قراءة خلاصات Webby…';
    const groups = [];
    function renderGroups() {
      const next = [];
      // IDs are unique within a verified feed, not across sites.
      for (let n = 0; n < 24 && next.length < 80; n++) {
        for (const group of groups) {
          if (group[n] && next.length < 80) next.push(group[n]);
        }
      }
      const visible = new Set(next);
      for (const card of cards) {
        if (!visible.has(card)) { observer.unobserve(card.firstElementChild); card.remove(); }
      }
      for (const card of next) {
        if (!card.isConnected && card.querySelector('img[data-url]')) observer.observe(card.firstElementChild);
      }
      cards = next;
      sync();
      updateStatus();
    }
    let failed = 0;
    for (let i = 0; i < addresses.length; i += 2) {
      const batch = await Promise.allSettled(addresses.slice(i, i + 2).map(address =>
        address === here ? readWddpFeed(address, { signal, fromMap: true, fromAnnouncement: true }) :
          readDiscoveredSite(address, 'feed', { signal, automatic: true })));
      if (signal.aborted) return;
      for (const result of batch) {
        if (result.status === 'rejected') { failed++; continue; }
        const { address, manifest, items } = result.value;
        const site = new URL(address);
        const name = siteName(manifest, address);
        const nav = manifest.capabilities.navigation;
        const group = items.slice(0, 24).map(post => {
          const card = postCard(site, post, name);
          card.addEventListener('click', event => {
            if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey ||
                event.altKey || event.shiftKey) return;
            const url = new URL(location.href);
            url.searchParams.set('view', 'web');
            history.replaceState({ ...history.state, webbyFeedTop: grid.scrollTop }, '', url);
            if (nav?.enabled === true && nav.home_fragment === true) readerHome?.carry(card);
          });
          return card;
        });
        groups.push(group);
      }
      renderGroups();
    }
    pending = false;
    if (restore != null) { grid.scrollTop = restore; restore = null; }
    const info = ['Webby · المواقع ' + groups.length + ' · المنشورات ' + cards.length];
    if (failed) info.push('تعذّرت قراءة ' + failed);
    note.textContent = info.concat(messages).join(' · ');
  }

  new MutationObserver(() => {
    if (!root.classList.contains('active') || root.classList.contains('wb-sites-open')) {
      generation++;
      if (pending) clear();
    }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });

  window.addEventListener('storage', event => {
    if (!event.key || event.key === 'webby_user_data_v1') {
      if (root.classList.contains('active')) refresh();
      else { generation++; clear(); }
    }
  });
  return { sync, refresh };
}
