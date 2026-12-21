import { indexStore } from './site-index.js';
import { getUserData, writePersonalList } from '../../core/user-data.js';
import { inspectWddpSite, readWddpFeed, readWddpSite } from '../../core/wddp-reader.js';
import { siteRoot, SourceError } from '../safety/local-checks.js';
import { recordSource, recordFailure, sourceRecord, isDiscovery, clearPublicationIndex } from './source-directory.js';
import { postLookup } from './post-index.js';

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

async function forgetIndex(url) {
  try { await indexStore(url, null); }
  catch (error) {
    if (error.code === 'index_folder') throw error;
    throw new SourceError('storage', 'تعذّر مسح فهرس هذا الموقع من الجهاز. أعد المحاولة.');
  }
}

export async function removeSite(url) {
  if (!subscriptions().some(s => s?.type === 'wddp-publisher' && s.url === url)) {
    await forgetIndex(url);
    await clearPublicationIndex(url);
  }
  writePersonalList('subscriptions', list => list.filter(s => entryAddress(s) !== url));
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
  const list = subscriptions();
  const saved = list.find(s => entryAddress(s) === target.url);
  const author = list.find(s => s?.type === 'wddp-publisher' && s.url === target.url);
  const directDescriptor = target.directDescriptor ?? (saved || author)?.directDescriptor;
  return { target, saved, directDescriptor };
}

// Respect an explicit descriptor link or a saved host preference without
// reading the catalog cache or changing the user's subscriptions.
export async function inspectSite(address, { signal, confirmWarning } = {}) {
  const { target, directDescriptor } = siteRequest(address);
  const result = await inspectWddpSite(target.url, { signal, confirmWarning, directDescriptor });
  return { ...result, name: siteName(result.manifest, target.url) };
}

// Shared by a verified preview and a subscription refresh. The small
// per-site index survives rotation of the four full catalog cache slots.
async function rememberCatalog(result, options) {
  const { signal } = options;
  let evidence;
  try { evidence = await recordSource(result, options); }
  catch {
    signal?.throwIfAborted();
    // A storage failure must not break a verified online read.
    result.directoryUnavailable = true;
  }
  signal?.throwIfAborted();
  if (!evidence && !result.directoryUnavailable) {
    throw new SourceError('superseded', 'تغيّر المصدر أثناء القراءة. أعد تحديث الفهرس.');
  }
  if (evidence?.postIndex) result.publications = postLookup(result.address, evidence.postIndex);
  result.cached = true;
  if (result.source !== 'unchanged') {
    try { await indexStore(result.address, result); }
    catch { result.cached = false; }
  }
  signal?.throwIfAborted();
}

// A descriptor or a partial feed never creates a complete post baseline.
async function observeSite(address, method, { signal, confirmWarning, recheck, automatic }) {
  const { target, directDescriptor: preferred } = siteRequest(address);
  const url = target.url;
  const prior = await sourceRecord(url);
  const directDescriptor = preferred ?? prior?.directDescriptor ?? false;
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
    else {
      // Use the same bounded cache for an explicit public catalog preview
      // and a subscription refresh. Neither path creates a shared follow flag.
      const previous = await indexStore(url).catch(() => null);
      result = await readWddpSite(url, previous, options);
    }
  } catch (error) {
    if (!signal?.aborted) await recordFailure(url, started, method, error).catch(() => {});
    if (!signal?.aborted && (error.code === 'private' ||
        ['permission', 'cost'].includes(error.readConditions?.catalog))) {
      await forgetIndex(url);
    }
    throw error;
  }
  signal?.throwIfAborted();
  result.name = siteName(result.manifest, url);
  const observation = { started, signal, directDescriptor: options.directDescriptor, via: discovered ? null : 'manual' };
  if (method === 'catalog' && !automatic) {
    await rememberCatalog(result, observation);
  } else {
    const evidence = await recordSource(result, observation);
    if (automatic) result.evidence = evidence;
  }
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
  const { target, saved, directDescriptor: preferred } = siteRequest(address);
  const url = target.url;
  if (!adding && !saved) throw new SourceError('removed', 'أُزيل الموقع من القائمة.');
  const directDescriptor = preferred ?? (!saved && (await sourceRecord(url).catch(() => null))?.directDescriptor === true);
  const started = Date.now();
  let snapshot;
  try {
    const prior = await indexStore(url).catch(() => null);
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

  if (saved && !subscriptions().some(s => entryAddress(s) === url)) {
    throw new SourceError('removed', 'أُزيل الموقع من القائمة.');
  }
  const name = siteName(snapshot.manifest, url);
  const result = { ...snapshot, name };
  await rememberCatalog(result, { started, signal, directDescriptor, via: 'catalog' });
  const all = subscriptions();
  const old = all.find(s => entryAddress(s) === url);
  if (saved && !old) throw new SourceError('removed', 'أُزيل الموقع من القائمة.');
  // A refresh must not undo a path explicitly chosen in another tab.
  const keepDirect = target.directDescriptor ?? (old ? old.directDescriptor === true : directDescriptor);
  if (!old || old.name !== name || old.url !== url || (old.directDescriptor === true) !== keepDirect) {
    const entry = { ...old, type: 'wddp', url, name };
    if (keepDirect) entry.directDescriptor = true;
    else delete entry.directDescriptor;
    writePersonalList('subscriptions', list => [entry, ...list.filter(s => entryAddress(s) !== url)]);
    if (!subscriptions().some(s => entryAddress(s) === url && (s.directDescriptor === true) === keepDirect)) {
      throw new SourceError('storage', 'تعذّر حفظ الموقع. تحقّق من مساحة تخزين المتصفح.');
    }
  }
  return result;
}
