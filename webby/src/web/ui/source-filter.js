import { getAll } from '../core/registry.js';
import {
  getUserData,
  updateUserData,
  getSourceFilters,
  setSourceEnabled,
  setAllSourcesEnabled
} from '../../core/user-data.js';

const DROPDOWN_ID = 'webby-source-dropdown';
let delegateAttached = false;
let currentBtn = null;
const feeds = new WeakMap();

export function initSourceFilter(container, feed) {
  const btn = container.querySelector('.web-source-filter-btn');
  if (!btn) return;
  if (feed) feeds.set(btn, feed);

  // ضمان وجود dropdown في body
  if (!document.getElementById(DROPDOWN_ID)) {
    const dropdown = document.createElement('div');
    dropdown.id = DROPDOWN_ID;
    dropdown.className = 'web-source-dropdown';
    dropdown.hidden = true;
    document.body.appendChild(dropdown);
  }

  if (!delegateAttached) {
    delegateAttached = true;
    attachDelegates();
  }
}

function attachDelegates() {
  document.addEventListener('click', (e) => {
    const toggleBtn =
      e.target.closest && e.target.closest('.web-source-filter-btn');

    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleDropdown(toggleBtn);
      return;
    }

    const dropdown = document.getElementById(DROPDOWN_ID);
    if (!dropdown || dropdown.hidden) return;
    if (dropdown.contains(e.target)) return;
    closeDropdown();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDropdown();
  });

  window.addEventListener('resize', () => {
    if (currentBtn) positionDropdown(currentBtn);
  });

  window.addEventListener(
    'scroll',
    () => {
      if (currentBtn) positionDropdown(currentBtn);
    },
    true
  );
}

function toggleDropdown(btn) {
  const dropdown = document.getElementById(DROPDOWN_ID);
  if (!dropdown) return;

  if (currentBtn === btn && !dropdown.hidden) {
    closeDropdown();
    return;
  }

  document
    .querySelectorAll('.web-source-filter-btn.active')
    .forEach((b) => b.classList.remove('active'));

  currentBtn = btn;
  btn.classList.add('active');

  buildContent(dropdown);
  dropdown.hidden = false;
  positionDropdown(btn);
}

function positionDropdown(btn) {
  const dropdown = document.getElementById(DROPDOWN_ID);
  if (!dropdown) return;

  const rect = btn.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // قياس الـ dropdown بعد أن ظهر
  const ddRect = dropdown.getBoundingClientRect();

  // top
  let top = rect.bottom + 6;
  if (top + ddRect.height > vh - 10) {
    top = rect.top - ddRect.height - 6;
  }
  if (top < 10) top = 10;

  // right (بمحاذاة يمين الزر)
  let right = vw - rect.right;
  if (right + ddRect.width > vw - 10) {
    right = vw - ddRect.width - 10;
  }
  if (right < 10) right = 10;

  dropdown.style.position = 'fixed';
  dropdown.style.top = top + 'px';
  dropdown.style.right = right + 'px';
  dropdown.style.left = 'auto';
  dropdown.style.bottom = 'auto';
  dropdown.style.zIndex = '2000';
}

export function closeDropdown() {
  const dropdown = document.getElementById(DROPDOWN_ID);
  if (!dropdown) return;
  dropdown.hidden = true;
  document
    .querySelectorAll('.web-source-filter-btn.active')
    .forEach((b) => b.classList.remove('active'));
  currentBtn = null;
}

function buildContent(dropdown) {
  const all = getAll();
  const filters = getSourceFilters();
  const feed = feeds.get(currentBtn);
  const solo = feed && filters['web-external'] === false;
  const webby = { id: 'webby', name: 'Webby' };
  if (feed) all.unshift(webby);
  const checked = c => (!solo || c === webby) && filters[c.id] !== false;
  const data = getUserData();
  const apiKeys = data.api_keys || {};

  const readySources = all.filter((c) => {
    if (!c.keyRequired) return true;
    const key = apiKeys[`${c.id}_key`];
    return Boolean(key && String(key).trim());
  });

  const enabledCount = readySources.filter(checked).length;
  const allEnabled = enabledCount === readySources.length;
  const someEnabled = enabledCount > 0 && enabledCount < readySources.length;

  dropdown.innerHTML = '';

  /* ===== All row ===== */
  const allRow = document.createElement('label');
  allRow.className = 'wsd-all-row';

  const allCb = document.createElement('input');
  allCb.type = 'checkbox';
  allCb.checked = allEnabled;
  allCb.indeterminate = someEnabled;
  allCb.addEventListener('change', (e) => {
    e.stopPropagation();
    const ids = readySources.map((c) => c.id);
    if (solo) setSourceEnabled('web-external', true);
    setAllSourcesEnabled(ids, allCb.checked);
    dispatchChange();
    buildContent(dropdown);
  });

  const allText = document.createElement('span');
  allText.textContent = `الكل (${enabledCount}/${readySources.length})`;

  allRow.appendChild(allCb);
  allRow.appendChild(allText);
  dropdown.appendChild(allRow);

  /* ===== Clear ALL seen button (after All row, before separator) ===== */
  const clearAllRow = document.createElement('button');
  clearAllRow.type = 'button';
  clearAllRow.className = 'wsd-clear-all-row';
  clearAllRow.textContent = '🗑️ مسح سجل المشاهدة (عام)';
  clearAllRow.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm('مسح سجل المشاهدة بالكامل؟')) return;
    import('../../core/user-data.js').then(({ clearAllSeen }) => {
      clearAllSeen();
      buildContent(dropdown);
      dispatchChange();
    });
  });
  dropdown.appendChild(clearAllRow);

  const sep = document.createElement('div');
  sep.className = 'wsd-sep';
  dropdown.appendChild(sep);

  /* ===== Source rows ===== */
  all.forEach((c) => {
    const row = document.createElement('label');
    row.className = 'wsd-row';
    row.dataset.source = c.id;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.disabled = !readySources.includes(c) || (solo && c !== webby);
    cb.checked = checked(c);
    cb.setAttribute('aria-label', c.name);
    cb.addEventListener('change', (e) => {
      e.stopPropagation();
      if (solo) setSourceEnabled('web-external', true);
      setSourceEnabled(c.id, cb.checked);
      if (solo) window.dispatchEvent(new CustomEvent('webby:feed-filter'));
      else dispatchChange(c === webby);
      buildContent(dropdown);
    });

    const nameSpan = document.createElement('span');
    nameSpan.className = 'wsd-name';
    nameSpan.textContent = c.name;

    // ===== Count badge =====
    let count = null;
    try {
      const q = (window.__webbyCountsQuery || '').toLowerCase();
      if (q && window.__webbyCounts && window.__webbyCounts[q]) {
        count = window.__webbyCounts[q][c.id];
      }
    } catch { /* ignore */ }

    const countSpan = document.createElement('span');
    countSpan.className = 'wsd-count';
    if (count === null || count === undefined) {
      countSpan.textContent = '…';
      countSpan.classList.add('loading');
      countSpan.title = 'جاري الجلب...';
    } else {
      countSpan.textContent = count.toLocaleString('en-US');
      countSpan.title = 'عدد النتائج';
    }
    row.appendChild(countSpan);

    const statusSpan = document.createElement('span');
    statusSpan.className = 'wsd-status';

    if (!readySources.includes(c)) {
      statusSpan.textContent = c.keyRequired ? 'يحتاج مفتاح' : '—';
      statusSpan.classList.add('missing');
    } else if (!checked(c)) {
      statusSpan.textContent = 'معطّل';
      statusSpan.classList.add('off');
    } else {
      statusSpan.textContent = 'مفعّل';
      statusSpan.classList.add('on');
    }

    row.appendChild(cb);
    row.appendChild(nameSpan);
    row.appendChild(statusSpan);

    if (c === webby) {
      // Webby is a feed, not a search connector. It has no search quota or seen history.
      const wrap = document.createElement('div');
      wrap.className = 'wsd-webby';
      const only = document.createElement('button');
      only.type = 'button';
      only.textContent = solo ? 'استعادة' : 'فقط';
      only.setAttribute('aria-pressed', String(!!solo));
      only.title = solo ? 'استعادة المصادر السابقة' : 'عرض Webby فقط';
      only.onclick = event => {
        event.stopPropagation();
        const next = getSourceFilters();
        delete next.webby;
        if (solo) delete next['web-external'];
        else next['web-external'] = false;
        updateUserData({ source_filters: next });
        window.dispatchEvent(new CustomEvent('webby:feed-filter'));
        buildContent(dropdown);
      };
      nameSpan.append(countSpan);
      wrap.append(row, only);
      dropdown.append(wrap);
      showFeedCounts(dropdown, feed);
      return;
    }

    /* ===== Per-source clear seen button ===== */
    const clearSrcBtn = document.createElement('button');
    clearSrcBtn.type = 'button';
    clearSrcBtn.className = 'wsd-clear-source-btn';
    clearSrcBtn.title = 'مسح سجل المشاهدة لهذا المصدر';
    clearSrcBtn.textContent = '🗑️';
    clearSrcBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!confirm(`مسح سجل المشاهدة لمصدر "${c.name}"؟`)) return;
      import('../../core/user-data.js').then(({ clearSeenForSource }) => {
        clearSeenForSource(c.id);
        buildContent(dropdown);
        dispatchChange();
      });
    });
    row.appendChild(clearSrcBtn);

    dropdown.appendChild(row);
  });
}

function showFeedCounts(dropdown, feed) {
  const badge = dropdown.querySelector('.wsd-webby .wsd-count');
  if (!badge || !feed) return;
  const { sites, posts, loading } = feed.counts();
  badge.classList.remove('loading');
  badge.textContent = loading ? 'جارٍ القراءة…' : 'المواقع ' + sites + ' · المنشورات ' + posts;
  badge.title = 'آخر دفعة مقروءة من خلاصات Webby';
}

window.addEventListener('webby:feed-counts', () => {
  if (currentBtn) showFeedCounts(document.getElementById(DROPDOWN_ID), feeds.get(currentBtn));
});

function dispatchChange(feedOnly = false) {
  window.dispatchEvent(new CustomEvent(feedOnly ? 'webby:feed-visibility' : 'webby:sources-changed'));
}

window.addEventListener('webby:counts-updated', (e) => {
  const dropdown = document.getElementById(DROPDOWN_ID);
  if (dropdown && !dropdown.hidden) {
    buildContent(dropdown);
  }
});
