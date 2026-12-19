import { getUserData, updateUserData } from '../../core/user-data.js';
import { inspectWddpSite, readWddpFeed, readWddpSite } from '../../core/wddp-reader.js';
import { siteRoot, SourceError } from '../safety/local-checks.js';
import { recordSource, recordFailure, sourceRecord, isDiscovery } from './source-directory.js';

// Use the publication directory as the key, including on shared static hosting.
function publicationTarget(value) {
  const text = String(value || '').trim();
  if (!text) throw new SourceError('address', 'أدخل رابط موقع Webby.');
  let url;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : 'https://' + text);
  } catch {
    throw new SourceError('address', 'تحقّق من رابط الموقع.');
  }
  // Validate the entire link before removing any part of its path. Shared
  // links point to a section file, even for a site published in a subfolder.
  const site = siteRoot(url);
  const descriptor = /\/(\.well-known\/)?wddp\.json$/.exec(url.pathname);
  if (descriptor) {
    site.pathname = url.pathname.slice(0, descriptor.index + 1);
  } else if (/^#post-[a-zA-Z0-9_-]{1,128}$/.test(url.hash) && /\/[^/]+\.html$/i.test(url.pathname)) {
    site.pathname = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
  }
  // A plain site or post link keeps the previously chosen descriptor.
  return { url: site.href, directDescriptor: descriptor ? !descriptor[1] : undefined };
}

export function publicationAddress(value) {
  return publicationTarget(value).url;
}

function subscriptions() {
  const { subscriptions } = getUserData();
  return Array.isArray(subscriptions) ? subscriptions : [];
}

function entryAddress(entry) {
  if (entry?.type !== 'wddp' || typeof entry.url !== 'string') return '';
  try { return publicationAddress(entry.url); } catch { return ''; }
}

export function savedSites() {
  const byUrl = new Map();
  for (const entry of subscriptions()) {
    const url = entryAddress(entry);
    if (url) byUrl.set(url, { url, name: typeof entry.name === 'string' ? entry.name : '' });
  }
  return [...byUrl.values()];
}

// A short local history of accepted public indexes makes deltas useful even
// after a reload. Only subscriptions are included in the user's sync file.
// Never display the old index before the current source has been verified.
const MAX_INDEXES = 4;
async function indexStore(address, next) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('webby_wddp_discovery', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('catalogs', { keyPath: 'address' }).createIndex('updated', 'updated');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('catalogs', next === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('catalogs');
      let request;
      if (next === undefined) request = store.get(address);
      else if (next === null) store.delete(address);
      else {
        store.put({ address, revision: next.revision, items: next.items, updated: Date.now() });
        const keys = store.index('updated').getAllKeys();
        keys.onsuccess = () => {
          for (const old of keys.result.slice(0, -MAX_INDEXES)) store.delete(old);
        };
      }
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(request?.result);
    });
  } finally {
    db.close();
  }
}

async function forgetIndex(url) {
  try { await indexStore(url, null); }
  catch { throw new SourceError('storage', 'تعذّر مسح فهرس هذا الموقع من الجهاز. أعد المحاولة.'); }
}

export async function removeSite(url) {
  await forgetIndex(url);
  updateUserData({ subscriptions: subscriptions().filter(s => entryAddress(s) !== url) });
  if (savedSites().some(s => s.url === url)) {
    throw new SourceError('storage', 'تعذّر حفظ التغيير في قائمة المواقع.');
  }
}

export function siteName(manifest, url) {
  const names = manifest.name;
  const label = typeof names === 'string' ? names :
    names?.[manifest.language] || names?.ar || names?.en;
  return typeof label === 'string' && label.trim() ? label.trim().slice(0, 100) : new URL(url).hostname;
}

function siteRequest(address) {
  const target = publicationTarget(address);
  const saved = subscriptions().find(s => entryAddress(s) === target.url);
  const directDescriptor = target.directDescriptor ?? (saved?.directDescriptor === true);
  return { target, saved, directDescriptor };
}

// Respect an explicit descriptor link or a saved host preference without
// reading the catalog cache or changing the user's subscriptions.
export async function inspectSite(address, { signal, confirmWarning } = {}) {
  const { target, directDescriptor } = siteRequest(address);
  const result = await inspectWddpSite(target.url, { signal, confirmWarning, directDescriptor });
  return { ...result, name: siteName(result.manifest, target.url) };
}

// Explicit discovery is distinct from the read-only home check. The
// directory stores metadata, never the items or an implicit subscription.
async function observeSite(address, method, { signal, confirmWarning, recheck, automatic }) {
  const { target, saved } = siteRequest(address);
  const url = target.url;
  const prior = await sourceRecord(url);
  const directDescriptor = target.directDescriptor ?? saved?.directDescriptor ?? prior?.directDescriptor ?? false;
  const started = Date.now();
  const routes = prior?.via || [];
  if (automatic && !routes.some(isDiscovery)) throw new SourceError('removed', 'لم يعد الموقع ضمن المصادر المكتشفة.');
  const discovered = automatic || (!!(method || recheck) && routes.length > 0 && routes.every(isDiscovery));
  const options = { signal, confirmWarning, directDescriptor: directDescriptor === true,
    fromMap: discovered && routes.includes('map'), fromAnnouncement: discovered && routes.includes('announcement') };
  let result;
  try {
    if (!method) result = await inspectWddpSite(url, options);
    else if (method === 'feed') result = await readWddpFeed(url, options);
    else result = await readWddpSite(url, null, options);
  } catch (error) {
    if (!signal?.aborted) await recordFailure(url, started, method, error).catch(() => {});
    throw error;
  }
  signal?.throwIfAborted();
  result.name = siteName(result.manifest, url);
  await recordSource(result, { started, directDescriptor: options.directDescriptor, via: discovered ? null : 'manual' });
  signal?.throwIfAborted();
  return result;
}

export function discoverSite(address, options = {}) {
  return observeSite(address, null, options);
}

export async function readDiscoveredSite(address, method, options = {}) {
  if (method !== 'catalog' && method !== 'feed') {
    throw new SourceError('method', 'لا توجد وسيلة قراءة مدعومة لهذه الوظيفة حالياً.');
  }
  return observeSite(address, method, options);
}

export async function syncSite(address, { signal, confirmWarning, adding }) {
  const { target, saved, directDescriptor } = siteRequest(address);
  const url = target.url;
  if (!adding && !saved) throw new SourceError('removed', 'أُزيل الموقع من القائمة.');
  const started = Date.now();
  let snapshot;
  try {
    const prior = saved ? await indexStore(url).catch(() => null) : null;
    snapshot = await readWddpSite(url, prior, { signal, confirmWarning, directDescriptor });
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted) await recordFailure(url, started, 'catalog', error).catch(() => {});
    // A transport failure cannot confirm removal. Never show a stale fallback.
    if (saved && !signal.aborted &&
        !['disabled', 'timeout', 'network', 'rate_limit'].includes(error.code) && error.status !== 429) {
      await forgetIndex(url);
    }
    throw error;
  }

  const name = siteName(snapshot.manifest, url);
  const all = subscriptions();
  const old = all.find(s => entryAddress(s) === url);
  if (saved && !old) throw new SourceError('removed', 'أُزيل الموقع من القائمة.');
  // A refresh must not undo a path explicitly chosen in another tab.
  const keepDirect = target.directDescriptor ?? (old?.directDescriptor === true);
  if (!old || old.name !== name || old.url !== url || (old.directDescriptor === true) !== keepDirect) {
    const entry = { ...old, type: 'wddp', url, name };
    if (keepDirect) entry.directDescriptor = true;
    else delete entry.directDescriptor;
    updateUserData({ subscriptions: [
      entry, ...all.filter(s => entryAddress(s) !== url)
    ] });
    if (!subscriptions().some(s => entryAddress(s) === url && (s.directDescriptor === true) === keepDirect)) {
      throw new SourceError('storage', 'تعذّر حفظ الموقع. تحقّق من مساحة تخزين المتصفح.');
    }
  }
  // A storage quota error must not prevent a verified online read.
  let cached = true;
  if (snapshot.source !== 'unchanged') {
    try { await indexStore(url, snapshot); }
    catch {
      cached = false;
      if (saved) await forgetIndex(url);
    }
  }
  signal.throwIfAborted();
  const result = { ...snapshot, name, cached };
  // A full directory must never break an explicit subscription or a read.
  try {
    await recordSource(result, { started, directDescriptor, via: 'subscription' });
  } catch { result.directoryUnavailable = true; }
  signal.throwIfAborted();
  return result;
}
