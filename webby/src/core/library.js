import { libraryKey, readPersonalData, writePersonalList } from './user-data.js';
import { siteRoot, scopedUrl } from '../web/safety/local-checks.js';

export function linkEntry(value, title, name) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('أدخل رابط HTTP أو HTTPS صالحاً من دون بيانات دخول.');
  }
  return { type: 'link', url: url.href, title: title?.trim().slice(0, 300) || url.hostname,
    name: name?.trim().slice(0, 100) || url.hostname };
}

export function postEntry(address, post, name, navigation = false) {
  const site = siteRoot(address);
  if (typeof post.id !== 'string' || !/^[\w-]{1,128}$/.test(post.id)) throw new Error('معرّف المنشور غير صالح.');
  const url = scopedUrl(site, post.url || post.page).href;
  return { ...linkEntry(url, post.title || post.description, name), type: 'wddp-post',
    source: site.href, id: post.id, creator: post.creator?.trim().slice(0, 120) || '',
    kind: post.media?.find(file => file.type !== 'audio')?.type || post.media?.[0]?.type || 'text',
    navigation: navigation === true };
}

export function personalList(key, data = readPersonalData()) {
  const entries = data[key];
  if (!Array.isArray(entries)) throw new Error('تعذّرت قراءة القائمة.');
  return entries.filter(item => item && typeof item === 'object');
}

// Disposable device-only covers. Never fetch a saved address or put images in a profile.
let covers;
const pending = new Map();
function coverStore() {
  if (!covers) covers = new Promise((resolve, reject) => {
    const open = indexedDB.open('webby_saved_covers', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('cards').createIndex('time', 'time');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return covers;
}

async function storeCover(id, media, stamp) {
  let blob;
  if (media) {
    const width = media.naturalWidth || media.videoWidth;
    const height = media.naturalHeight || media.videoHeight;
    if (!width || !height) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 480 / width, 480 / height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext('2d').drawImage(media, 0, 0, canvas.width, canvas.height);
    blob = await new Promise(done => canvas.toBlob(done, 'image/webp', 0.78));
    if (!blob || blob.size > 65536) return;
  }
  const db = await coverStore();
  if (media && !personalList('bookmarks').some(row => libraryKey(row) === id && row.added_at === stamp)) return;
  const tx = db.transaction('cards', 'readwrite');
  const cards = tx.objectStore('cards');
  if (!media) cards.delete(id);
  else {
    cards.put({ blob, stamp, time: Date.now() }, id);
    const keys = cards.index('time').getAllKeys();
    keys.onsuccess = () => keys.result.slice(0, -64).forEach(key => cards.delete(key));
  }
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

export function discardCover(entry) {
  const id = libraryKey(entry);
  storeCover(id, null).catch(() => {});
}

export async function savedCover(entry) {
  const id = libraryKey(entry);
  await pending.get(id);
  const db = await coverStore();
  return new Promise((resolve, reject) => {
    const req = db.transaction('cards').objectStore('cards').get(id);
    req.onsuccess = () => resolve(req.result?.stamp === entry.added_at ? req.result?.blob : null);
    req.onerror = () => reject(req.error);
  });
}

export function changeEntry(key, item, adding, media) {
  const id = libraryKey(item);
  const stamp = new Date().toISOString();
  writePersonalList(key, list => {
    const others = list.filter(row => !row || libraryKey(row) !== id);
    return adding ? [{ ...item, added_at: stamp }, ...others] : others;
  });
  if (key === 'bookmarks' && (!adding || media)) {
    const job = storeCover(id, adding ? media : null, stamp).catch(() => {});
    pending.set(id, job);
    job.then(() => { if (pending.get(id) === job) pending.delete(id); });
  }
}

export const isGuest = home => !!home && home.home !== home.here;

// Never hand off storage, labels, tokens or entire URLs from an arbitrary page.
// Only a public publication address and an optional post identifier cross origins.
export function requestAtHome(home, action, address, id) {
  if (!isGuest(home)) return false;
  const site = siteRoot(address).href;
  if (!window.confirm('فتح المفضلة في موقعك الأساسي لإكمال الطلب؟\n' + home.home +
      '\n\nسيصله عنوان الموقع' + (id ? ' ومعرّف المنشور' : '') + ' فقط.\n' + site)) return true;
  const dest = new URL('webby/index.html?view=bookmarks', home.home);
  dest.hash = 'wb-library=' + encodeURIComponent(JSON.stringify([action, site, id]));
  const link = document.createElement('a');
  link.href = dest.href;
  link.rel = 'noopener noreferrer';
  link.click();
  return true;
}

export function takeRequest() {
  const prefix = '#wb-library=';
  if (!location.hash.startsWith(prefix)) return null;
  const payload = location.hash.slice(prefix.length);
  history.replaceState(history.state, '', location.pathname + location.search);
  try {
    const [action, address, id] = JSON.parse(decodeURIComponent(payload));
    if (siteRoot(address).href === address && (action === 'site' ||
        (['post','publisher'].includes(action) && typeof id === 'string' && /^[\w-]{1,128}$/.test(id)))) {
      return { action, address, id };
    }
  } catch {}
  return null;
}

export function initViewerSave(button, home, getEntry, notify) {
  function saved(entry) {
    return !isGuest(home) && personalList('bookmarks').some(item => libraryKey(item) === libraryKey(entry));
  }
  function refresh() {
    const entry = getEntry();
    if (!entry) return;
    let on = false;
    try { on = saved(entry); } catch {}
    button.hidden = false;
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'إزالة من المحفوظات' : 'حفظ في المفضلة';
    button.setAttribute('aria-label', button.title);
  }
  button.onclick = () => {
    try {
      const entry = getEntry();
      if (!entry || requestAtHome(home, 'post', entry.source, entry.id)) return;
      const adding = !saved(entry);
      const media = button.closest('dialog')?.querySelector('.wcm-stage img, .wcm-stage video');
      if (media) entry.kind = media.tagName === 'VIDEO' ? 'video' : 'image';
      changeEntry('bookmarks', entry, adding, media);
      refresh();
      notify(adding ? 'تم الحفظ في المفضلة' : 'أُزيل من المحفوظات');
    } catch (error) { notify(error.message); }
  };
  window.addEventListener('storage', refresh);
  window.addEventListener('pageshow', refresh);
  refresh();
  return refresh;
}
