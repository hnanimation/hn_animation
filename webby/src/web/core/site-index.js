// Device index for public WDDP data. Never pass the handle, catalog or
// directory to the project serializer, publication bundle or account sync.
import { readerHome } from '../../core/site-home.js';
import { checkItems, siteRoot, SourceError } from '../safety/local-checks.js';
import { MAX_SITES, MAX_FOLDER_SITES, byTime, validAddress, validKey, publicRecord, records,
  clearDirectoryCache, readJson, writeJson, invalid, problem } from './index-records.js';

const scope = new URL('../../../', import.meta.url).pathname;
const cursorPrefix = 'webby_discovery_v1:' + scope + ':';
const names = ['GitHub', 'Mastodon'];
const MAX_CATALOGS = 4;
const MASTER = 'webby-index.json';
const slotName = slot => 'webby-catalog-' + slot + '.json';
const MASTER_LIMIT = 2 * 1024 * 1024, CATALOG_LIMIT = 12 * 1024 * 1024;
const permission = { mode: 'readwrite' };
const paused = 'توقّف فهرس الجهاز. افتح إعدادات Web لتجديد إذن المجلد أو فصل الفهرس.';
const upgrade = 'يحتاج هذا المجلد إلى ترقية الفهرس من إعدادات Web.';
const local = {
  sources: 'webby_sources:' + scope,
  catalogs: 'webby_wddp_discovery',
  folders: 'webby_index_folders'
};

// Keep existing installations and their original databases readable. The
// binding is path-specific, independent of the builder's default project.
async function transaction(name, write, run) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(local[name], 1);
    req.onupgradeneeded = () => {
      if (name === 'folders') req.result.createObjectStore(name);
      else req.result.createObjectStore(name, { keyPath: 'address' }).createIndex('updated', 'updated');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(name, write ? 'readwrite' : 'readonly');
      tx.onabort = () => reject(tx.error);
      const request = run(tx.objectStore(name));
      tx.oncomplete = () => resolve(request?.result);
    });
  } finally { db.close(); }
}

const volatile = new Map();
function browserProgress() {
  const state = {};
  for (const name of names) {
    if (volatile.has(name)) state[name] = volatile.get(name);
    else try { state[name] = JSON.parse(localStorage.getItem(cursorPrefix + name)); } catch {}
  }
  return state;
}

function updateProgress(change) {
  if (!change) return;
  const state = browserProgress();
  const prior = { ...state };
  change(state);
  for (const name of names) {
    if (prior[name] === state[name]) continue;
    try {
      localStorage.setItem(cursorPrefix + name, JSON.stringify(state[name]));
      volatile.delete(name);
    } catch { volatile.set(name, state[name]); }
  }
}

function browserCatalog(address, next) {
  return transaction('catalogs', next !== undefined, store => {
    if (next === undefined) return store.get(address);
    if (next === null) return store.delete(address);
    store.put(next);
    const keys = store.index('updated').getAllKeys();
    keys.onsuccess = () => {
      for (const old of keys.result.slice(0, -MAX_CATALOGS)) store.delete(old);
    };
  });
}

// The master is the commit point. Its size is independent of site count.
function validateIndex(index, id, legacy = false) {
  if (index?.format !== 'webby-index' || !validKey(index.id) || (id && index.id !== id) ||
      !Array.isArray(index.catalogs) || index.catalogs.length > MAX_CATALOGS ||
      !index.progress || typeof index.progress !== 'object' || Array.isArray(index.progress)) throw problem(invalid);
  const slots = new Set(), addresses = new Set();
  for (const item of index.catalogs) {
    if (!validAddress(item?.address) || !Number.isInteger(item.slot) || item.slot < 0 ||
        item.slot >= MAX_CATALOGS || slots.has(item.slot) || addresses.has(item.address) ||
        !Number.isFinite(item.updated)) throw problem(invalid);
    slots.add(item.slot);
    addresses.add(item.address);
  }
  if (index.version === 1) {
    if (!Array.isArray(index.sources) || index.sources.length > MAX_SITES) throw problem(invalid);
    if (!legacy) throw problem(upgrade);
  } else if (![2, 3].includes(index.version) || !validKey(index.directory) || !Number.isInteger(index.count) ||
      index.count < 0 || index.count > (index.version === 3 ? MAX_FOLDER_SITES : MAX_SITES) ||
      'sources' in index) throw problem(invalid);
  return index;
}

function cleanProgress(progress) {
  const cursors = {};
  for (const name of names) {
    const state = progress[name];
    if (!Number.isInteger(state?.steps) || state.steps < 0 || state.steps > 3) continue;
    const valid = name === 'GitHub' ? Number.isInteger(state.next) && state.next > 1 && state.next <= 125 :
      typeof state.next === 'string' && /^[1-9]\d{0,19}$/.test(state.next);
    cursors[name] = valid ? { steps: state.steps, next: state.next } : { steps: 0 };
  }
  return cursors;
}

async function findFile(folder, name) {
  try { return await folder.getFileHandle(name); }
  catch (error) { if (error.name !== 'NotFoundError') throw error; return null; }
}

// Each full catalog is a separate bounded file. Opening the directory for
// discovery or displaying the feed never parses all the post bodies.
async function diskCatalog(folder, index, address, next) {
  const entries = index.catalogs;
  let item = entries.find(entry => entry.address === address);
  if (!item && !next) return;
  if (!item) {
    const slot = Array.from({ length: MAX_CATALOGS }, (_, i) => i).find(n => !entries.some(entry => entry.slot === n));
    item = slot == null ? entries.slice().sort(byTime)[0] : { slot };
  }
  const name = slotName(item.slot);
  let file = await findFile(folder, name);
  if (file) {
    const data = await readJson(file, CATALOG_LIMIT);
    if (data?.format !== 'webby-catalog' || data.index !== index.id || data.slot !== item.slot) throw problem(invalid);
    if (next === undefined) {
      const row = data.catalog;
      if (row?.address !== address || !Array.isArray(row.items) || row.items.length > 10000) return;
      checkItems(row.items, row.items.length, siteRoot(address));
      return row;
    }
  } else if (next === undefined) return;

  if (next || file) {
    file ||= await folder.getFileHandle(name, { create: true });
    const stream = await file.createWritable({ mode: 'exclusive' });
    try {
      await writeJson(stream, { format: 'webby-catalog', index: index.id, slot: item.slot, catalog: next }, CATALOG_LIMIT);
    } catch (error) { await stream.abort().catch(() => {}); throw error; }
  }
  index.catalogs = entries.filter(entry => entry !== item);
  if (next) index.catalogs.push({ address, slot: item.slot, updated: next.updated });
}

export function visitingSite() {
  return !!readerHome && readerHome.home !== readerHome.here;
}

function requirePrimary() {
  if (visitingSite()) throw problem('يمكن ربط مجلد الفهرس من موقعك الأساسي فقط.');
}

async function readBinding() {
  // Preserve a prior binding but leave it inactive during a guest visit.
  if (visitingSite()) return null;
  return transaction('folders', false, store => store.get(scope));
}

async function checkPermission(folder) {
  if (await folder.queryPermission(permission) !== 'granted') throw problem(paused);
}

async function locked(run) {
  return navigator.locks ? navigator.locks.request('webby-index:' + scope, run) : run();
}

async function disk(binding, write, run, signal) {
  const { folder, id } = binding;
  let stream, data, committed = false;
  try {
    await checkPermission(folder);
    const file = await folder.getFileHandle(MASTER);
    // Lock before reading, including when two readers have different origins.
    if (write) stream = await file.createWritable({ mode: 'exclusive' });
    const index = validateIndex(await readJson(file, MASTER_LIMIT), id);
    const before = write && JSON.stringify(index);
    data = records(folder, index, signal);
    signal?.throwIfAborted();
    const result = await run(index, folder, data);
    if (write) {
      if (before === JSON.stringify(index)) {
        // A point update closed just the requested record. Release the
        // master lock without committing the empty temporary stream.
        await stream.abort();
      } else {
        signal?.throwIfAborted();
        await writeJson(stream, validateIndex(index, id), MASTER_LIMIT, signal);
      }
    }
    committed = true;
    return result;
  } catch (error) {
    await stream?.abort().catch(() => {});
    signal?.throwIfAborted();
    if (error instanceof SourceError) throw error;
    if (error.name === 'NotAllowedError') throw problem(paused);
    if (error.name === 'NoModificationAllowedError') throw problem('الفهرس قيد التحديث في نافذة أخرى. أعد المحاولة.');
    if (error.name === 'NotFoundError') throw problem(invalid);
    throw problem('تعذّر الوصول إلى ملفات الفهرس. تحقّق من الإذن والمساحة المتاحة.');
  } finally { await data?.finish(committed); }
}

async function useIndex(write, onDisk, inBrowser, signal) {
  return locked(async () => {
    signal?.throwIfAborted();
    const binding = await readBinding();
    if (binding) return disk(binding, write, onDisk, signal);
    return inBrowser();
  });
}

export function readProgress() {
  return useIndex(false, index => index.progress, browserProgress);
}

export function readSources(here, compact = false) {
  // A shared folder can legitimately contain this site as a discovery of
  // another reader. Hide that self-reference without erasing its routes.
  return useIndex(false, async (index, folder, data) => {
    const rows = await data.list(compact);
    for (const row of rows) delete row.postIndex;
    if (!here) return rows;
    return rows.flatMap(row => {
      if (row.address !== here) return [row];
      return row.via.includes('manual') ? [{ ...row, via: ['manual'], referredBy: [], channels: [] }] : [];
    });
  }, async () => {
    // Avoid materializing every site's post index when listing sources.
    const rows = [];
    await transaction('sources', false, store => {
      const request = store.index('updated').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const row = cursor.value;
        delete row.postIndex;
        rows.push(publicRecord(row, true));
        cursor.continue();
      };
    });
    return rows;
  });
}

export function readSource(address) {
  return useIndex(false, (index, folder, data) => data.get(address), async () => {
    const row = await transaction('sources', false, store => store.get(address));
    return row && publicRecord(row, true);
  });
}

// Point edits do not enumerate the object store. Only an insertion needs
// the count and potentially the oldest key from its existing time index.
async function browserPoint(address, edit, signal) {
  let resized = false;
  await transaction('sources', true, store => {
    const request = store.get(address);
    request.onsuccess = () => {
      if (signal?.aborted) { store.transaction.abort(); return; }
      const previous = request.result && publicRecord(request.result, true);
      const rows = new Map(previous ? [[address, previous]] : []);
      edit(rows);
      const row = rows.get(address);
      if (row === previous) return;
      resized = !!row !== !!previous;
      if (!row) { store.delete(address); return; }
      store.put(publicRecord(row));
      if (previous) return;
      const count = store.count();
      count.onsuccess = () => {
        if (count.result <= MAX_SITES) return;
        const oldest = store.index('updated').openKeyCursor();
        oldest.onsuccess = () => { if (oldest.result) store.delete(oldest.result.primaryKey); };
      };
    };
  });
  if (resized) window.dispatchEvent(new Event('webby:index-size'));
}

export function changeSources(change, signal, progress, selection = {}) {
  return useIndex(true, async (index, folder, data) => {
    await data.change(change, selection);
    progress?.(index.progress);
  }, async () => {
    if (selection.address) return browserPoint(selection.address, change, signal);
    let resized = false;
    // Do not materialize up to 128 large post indexes for a map scan.
    // Keep full rows only for the selected sites, and just the eviction
    // metadata for all others, in the same IndexedDB transaction.
    await transaction('sources', true, store => {
      const previous = new Map(), rows = new Map(), untouched = [];
      const request = store.openCursor();
      request.onsuccess = () => {
        if (signal?.aborted) { store.transaction.abort(); return; }
        const cursor = request.result;
        if (cursor) {
          const value = cursor.value;
          const selected = !selection.select || selection.select({ referredBy: [], ...value });
          const row = selected ? publicRecord(value, true) : { address: value.address, updated: value.updated };
          previous.set(row.address, row);
          if (selected) rows.set(row.address, row);
          else untouched.push(row);
          cursor.continue();
          return;
        }
        change(rows);
        if (untouched.some(row => rows.has(row.address))) { store.transaction.abort(); return; }
        const keep = [...untouched, ...rows.values()].sort(byTime).slice(-MAX_SITES);
        resized = keep.length !== previous.size;
        for (const row of keep) {
          if (previous.get(row.address) !== row) store.put(publicRecord(row));
          previous.delete(row.address);
        }
        for (const url of previous.keys()) store.delete(url);
      };
    });
    signal?.throwIfAborted();
    if (resized) window.dispatchEvent(new Event('webby:index-size'));
    updateProgress(progress);
  }, signal);
}

export function indexStore(address, snapshot) {
  const next = snapshot ? { address, revision: snapshot.revision, items: snapshot.items, updated: Date.now() } : snapshot;
  return useIndex(next !== undefined, (index, folder) => diskCatalog(folder, index, address, next),
    () => browserCatalog(address, next));
}

// Publish the master last. On cancellation or failure, the previous folder
// and (for v1) the original single-file index remain intact.
async function seed(folder, index, rows, stream, copyCatalogs) {
  const data = records(folder, index);
  let committed = false;
  try {
    if (rows.length > MAX_FOLDER_SITES) throw problem(invalid);
    await data.change(map => {
      for (const row of rows) {
        const clean = publicRecord(row, true);
        if (map.has(clean.address)) throw problem(invalid);
        map.set(clean.address, clean);
      }
    }, { initial: true });
    await copyCatalogs?.();
    await writeJson(stream, validateIndex(index), MASTER_LIMIT);
    committed = true;
    return { folder, id: index.id };
  } finally {
    if (!committed) await stream.abort().catch(() => {});
    await data.finish(committed);
  }
}

async function upgradeIndex(folder, file, id) {
  if (!window.confirm('ترقية فهرس Webby إلى الإصدار 3؟ سيُفصل كل موقع في ملف وتُزال علامات الاشتراك. ستبقى الفهارس والتقدّم محفوظة. ستحتاج النسخ الأخرى إلى تحديث Webby لفتح هذا المجلد.')) {
    throw new DOMException('Cancelled', 'AbortError');
  }
  const stream = await file.createWritable({ mode: 'exclusive' });
  let prior;
  try {
    prior = validateIndex(await readJson(file, MASTER_LIMIT), id, true);
    if (prior.version !== 1) throw problem('تغيّر الفهرس. أعد فتح المجلد.');
  } catch (error) { await stream.abort().catch(() => {}); throw error; }
  const index = { format: 'webby-index', version: 3, id: prior.id,
    progress: cleanProgress(prior.progress),
    catalogs: prior.catalogs.map(({ address, slot, updated }) => ({ address, slot, updated })) };
  return seed(folder, index, prior.sources, stream);
}

async function initialize(folder) {
  for await (const name of folder.keys()) {
    if (name === 'desktop.ini' || name === '.DS_Store') continue;
    throw problem('اختر مجلداً فارغاً مخصّصاً للفهرس أو مجلد فهرس Webby سابقاً.');
  }
  const previous = await readBinding();
  const prior = previous && await disk(previous, false, async (index, root, data) =>
    ({ index, sources: await data.list() }));
  const sources = prior?.sources ?? await transaction('sources', false, store => store.index('updated').getAll());
  const index = { format: 'webby-index', version: 3, id: crypto.randomUUID(),
    progress: cleanProgress(prior?.index.progress ?? browserProgress()), catalogs: [] };
  const urls = prior ? prior.index.catalogs.map(item => item.address) :
    await transaction('catalogs', false, store => store.index('updated').getAllKeys());
  const file = await folder.getFileHandle(MASTER, { create: true });
  const stream = await file.createWritable({ mode: 'exclusive' });
  try {
    if ((await file.getFile()).size) throw problem(invalid);
  } catch (error) { await stream.abort().catch(() => {}); throw error; }
  return seed(folder, index, sources, stream, async () => {
    for (const url of urls.slice(-MAX_CATALOGS)) {
      if (!validAddress(url)) continue;
      const cached = prior ? await diskCatalog(previous.folder, prior.index, url) : await browserCatalog(url);
      if (!cached) continue;
      checkItems(cached.items, cached.items.length, siteRoot(url));
      await diskCatalog(folder, index, url, cached);
    }
  });
}

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('webby-index:' + scope) : null;
function changed() { clearDirectoryCache(); window.dispatchEvent(new Event('webby:index-changed')); }
channel?.addEventListener('message', changed);
window.addEventListener('webby:home-changed', ({ detail }) => {
  if (detail.previous !== detail.home) changed();
});

async function setBinding(binding) {
  requirePrimary();
  await transaction('folders', true, store => binding ? store.put(binding, scope) : store.delete(scope));
  changed();
  channel?.postMessage('refresh');
}

// Count without reading individual records or checking folder permissions.
export async function browserIndexUsage() {
  if (visitingSite() || typeof window.showDirectoryPicker !== 'function' || await readBinding()) return null;
  return { count: await transaction('sources', false, store => store.count()), capacity: MAX_SITES };
}

export async function indexStatus() {
  const binding = await readBinding();
  const supported = typeof window.showDirectoryPicker === 'function';
  if (!binding) return { supported, connected: false, capacity: MAX_SITES };
  const state = { supported, connected: true, name: binding.folder.name };
  try {
    await disk(binding, false, index => {
      state.count = index.count;
      state.capacity = index.version === 3 ? MAX_FOLDER_SITES : MAX_SITES;
      state.canExpand = index.version === 2;
      state.catalogs = index.catalogs.length;
    });
  } catch (error) {
    state.error = error.message;
    state.upgrade = error.message === upgrade;
  }
  return state;
}

export async function chooseIndex({ existingOnly = false } = {}) {
  requirePrimary();
  const folder = await window.showDirectoryPicker({ id: 'webby-index', ...permission });
  await checkPermission(folder);
  await locked(async () => {
    const file = await findFile(folder, MASTER);
    requirePrimary();
    if (!file && existingOnly) throw problem('لم نجد فهرس Webby في هذا المجلد. اختر مجلد الفهرس السابق.');
    if (!file) return setBinding(await initialize(folder));
    const index = validateIndex(await readJson(file, MASTER_LIMIT), null, true);
    const binding = index.version === 1 ? await upgradeIndex(folder, file, index.id) : { folder, id: index.id };
    await disk(binding, false, (header, root, data) => data.list(true));
    await setBinding(binding);
  });
}

export async function expandIndex() {
  const selected = await readBinding();
  if (!selected || !window.confirm('توسيع «' + selected.folder.name +
      '» إلى 10,000 موقع؟ ستبقى المواقع وفهارس المنشورات وتقدّم الاكتشاف محفوظة. يتطلب هذا المجلد بعد الترقية إصدار Webby يدعم الفهرس 3. يمكنك بدلاً من ذلك اختيار مجلد فارغ لإنشاء نسخة موسّعة.')) {
    throw new DOMException('Cancelled', 'AbortError');
  }
  await locked(async () => {
    const binding = await readBinding();
    if (binding?.id !== selected.id || !await selected.folder.isSameEntry(binding.folder)) {
      throw problem('تغيّر مجلد الفهرس. أعد فتح الإعدادات.');
    }
    clearDirectoryCache();
    await disk(binding, true, (index, folder, data) => data.expand());
  });
  changed();
  channel?.postMessage('refresh');
}

export async function renewIndex() {
  const binding = await readBinding();
  if (!binding || await binding.folder.requestPermission(permission) !== 'granted') throw problem(paused);
  await locked(async () => {
    const file = await binding.folder.getFileHandle(MASTER);
    const index = validateIndex(await readJson(file, MASTER_LIMIT), binding.id, true);
    if (index.version === 1) await upgradeIndex(binding.folder, file, index.id);
    await disk(binding, false, (header, root, data) => data.list(true));
  });
  changed();
  channel?.postMessage('refresh');
}

export function disconnectIndex() {
  // Keep the files and the original browser data independent.
  return locked(() => setBinding(null));
}
