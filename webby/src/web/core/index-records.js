// V2 uses one directory. V3 uses a small root and bounded pages of public
// summaries. Both formats keep site details in independent files.
import { SourceError, siteRoot } from '../safety/local-checks.js';
import { publicAddress } from '../../core/site-map.js';
import { readPostIndex } from './post-index.js';

export const MAX_SITES = 128; // IndexedDB and legacy folders
export const MAX_FOLDER_SITES = 10000;
const PAGE_SIZE = 128;
const ROOT = 'webby-directory-v3';
const PAGE = 'webby-directory-page';
export const invalid = 'تعذّرت قراءة فهرس Webby. تحقّق من المجلد والملفات. لم يُستبدل الفهرس.';
export const problem = message => new SourceError('index_folder', message);
export const validKey = key => typeof key === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key);
export const byTime = (a, b) => a.updated - b.updated || a.address.localeCompare(b.address);
const LIMIT = 2 * 1024 * 1024;
const RECORDS = 'webby-records';
const DIRECTORY = 'webby-directory';
const SITE = 'webby-site';
const POSTS = 'webby-posts';
const POST_PAGE = 512;

export function validAddress(address) {
  try { return typeof address === 'string' && siteRoot(address).href === address; }
  catch { return false; }
}

export async function readJson(file, limit = LIMIT) {
  const data = await file.getFile();
  if (!data.size || data.size > limit) throw problem(invalid);
  try { return JSON.parse(await data.text()); } catch { throw problem(invalid); }
}

export async function writeJson(stream, data, limit = LIMIT, signal) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (bytes.length > limit) throw problem('تجاوز ملف الفهرس حدّ الحجم المسموح. بقيت النسخة السابقة.');
  await stream.write(bytes);
  signal?.throwIfAborted();
  await stream.close();
}

function checkSummary(row) {
  if (!validAddress(row?.address) || typeof row.name !== 'string' || !Number.isFinite(row.firstSeen) ||
      !Array.isArray(row.via) || !row.via.every(v => ['map', 'announcement', 'manual'].includes(v)) ||
      (row.via.some(v => v !== 'manual') && publicAddress(row.address) !== row.address) ||
      !Array.isArray(row.referredBy) || !row.referredBy.every(url => publicAddress(url) === url) ||
      ![null, 'warning', 'unbound', 'unavailable'].includes(row.review)) throw problem(invalid);
}

// Only explicit public metadata crosses the folder boundary. A subscribed
// URL is an ordinary direct address unless it also has discovery evidence.
export function publicRecord(row, legacy = false) {
  if (!Array.isArray(row?.via)) throw problem(invalid);
  let via = row.via;
  if (legacy && via.includes('subscription')) {
    via = via.filter(v => v !== 'subscription');
    if (!via.length) via = ['manual'];
  }
  const { address, name, version, generatedAt, directDescriptor, checkedAt, firstSeen,
    channels = [], referredBy = [], review = null, started, updated } = row;
  const record = { address, name, methods: {}, version, generatedAt, directDescriptor, checkedAt,
    firstSeen, via, channels, referredBy, review, started, updated };
  const posts = readPostIndex(row.postIndex);
  if (posts) record.postIndex = posts;
  checkSummary(record);
  if (!Number.isFinite(updated) || !Array.isArray(channels) ||
      !channels.every(n => n === 'GitHub' || n === 'Mastodon') ||
      !row.methods || typeof row.methods !== 'object' || Array.isArray(row.methods)) throw problem(invalid);
  for (const [key, value] of Object.entries(row.methods)) {
    if (!['catalog', 'feed', 'changes', 'search', 'sitemap', 'incremental', 'navigation'].includes(key) ||
        !value || typeof value !== 'object' || Array.isArray(value)) throw problem(invalid);
    const { path, parameterized, state, reason, verifiedAt } = value;
    record.methods[key] = { path, parameterized, state, reason, verifiedAt };
  }
  return record;
}

function summary(row) {
  const { address, name, firstSeen, via, review, referredBy } = row;
  return { address, name, firstSeen, via, review, referredBy,
    feed: !!row.methods.feed && !row.methods.feed.reason };
}

function table(entries, count) {
  if (!Array.isArray(entries) || entries.length !== count || count > MAX_FOLDER_SITES) throw problem(invalid);
  const map = new Map(), keys = new Set();
  for (const entry of entries) {
    checkSummary(entry);
    if (!validKey(entry.key) || keys.has(entry.key) || map.has(entry.address) ||
        typeof entry.feed !== 'boolean' || !Number.isFinite(entry.updated)) throw problem(invalid);
    map.set(entry.address, entry);
    keys.add(entry.key);
  }
  return map;
}

// Cache summaries, never details. Structural commits change the root token.
// A different handle (including a copied folder) must read its own list.
let cached;
export function clearDirectoryCache() { cached = null; }

async function readPart(dir, index, key, format) {
  if (!validKey(key)) throw problem(invalid);
  const file = await dir.getFileHandle(key + '.json');
  const data = await readJson(file);
  if (data?.format !== format || data.index !== index.id || data.key !== key) throw problem(invalid);
  return data.value;
}

async function savePart(dir, index, key, format, value, signal, fresh) {
  const file = await dir.getFileHandle(key + '.json', { create: fresh });
  const stream = await file.createWritable({ mode: 'exclusive' });
  let empty = false;
  try {
    if (fresh && (await file.getFile()).size) throw problem(invalid);
    empty = fresh;
    await writeJson(stream, { format, index: index.id, key, value }, LIMIT, signal);
  } catch (error) {
    await stream.abort().catch(() => {});
    if (empty) {
      try { if (!(await file.getFile()).size) await dir.removeEntry(key + '.json'); } catch {}
    }
    throw error;
  }
}

// Address ranges are compared by code unit, independently of the device's
// language. The root contains just each page's first address, size and token.
function pageFor(pages, address) {
  let start = 0, end = pages.length;
  while (start + 1 < end) {
    const mid = (start + end) >>> 1;
    if (pages[mid].first <= address) start = mid;
    else end = mid;
  }
  return pages[start];
}

function validatePages(data, index) {
  if (!Array.isArray(data) || data.length > index.count) throw problem(invalid);
  const keys = new Set([index.directory]);
  let total = 0, previous = '';
  const pages = data.map(item => {
    if (!validKey(item?.key) || keys.has(item.key) || !validAddress(item.first) ||
        item.first <= previous || !Number.isInteger(item.count) ||
        item.count < 1 || item.count > PAGE_SIZE) throw problem(invalid);
    total += item.count;
    previous = item.first;
    keys.add(item.key);
    return { key: item.key, first: item.first, count: item.count };
  });
  if (total !== index.count) throw problem(invalid);
  return pages;
}

// Split a full page approximately in half, leaving room for subsequent
// insertions. Very long links can reach the byte limit before the row limit.
function* splitPage(rows) {
  if (!rows.length) return;
  if (rows.length <= PAGE_SIZE &&
      new TextEncoder().encode(JSON.stringify(rows)).length <= LIMIT - 256) {
    yield rows;
    return;
  }
  if (rows.length === 1) throw problem('تجاوز سجل الموقع حدّ حجم صفحة الفهرس.');
  const middle = rows.length >>> 1;
  yield* splitPage(rows.slice(0, middle));
  yield* splitPage(rows.slice(middle));
}

// Nothing reachable from the old master is retired before the master closes.
export function records(folder, index, signal) {
  let dir, pages;
  const created = [], retired = [];
  const priorPosts = new Map();

  async function open() {
    if (pages) return;
    dir = await folder.getDirectoryHandle(RECORDS, { create: !index.directory });
    if (!index.directory) { pages = []; return; }
    if (cached?.key === index.directory && cached.id === index.id &&
        cached.version === index.version && cached.count === index.count &&
        await folder.isSameEntry(cached.folder)) {
      pages = cached.pages;
      return;
    }
    if (index.version === 2) {
      const rows = await readPart(dir, index, index.directory, DIRECTORY);
      pages = [{ entries: table(rows, index.count) }];
    } else {
      pages = validatePages(await readPart(dir, index, index.directory, ROOT), index);
    }
    remember();
  }

  function remember() {
    cached = { folder, key: index.directory, id: index.id, version: index.version, count: index.count, pages };
  }

  async function loadPage(page) {
    if (!page) return new Map();
    if (page.entries) return page.entries;
    signal?.throwIfAborted();
    const rows = await readPart(dir, index, page.key, PAGE);
    const entries = table(rows, page.count);
    let previous = '';
    for (const address of entries.keys()) {
      if (address <= previous || pageFor(pages, address) !== page) throw problem(invalid);
      previous = address;
    }
    if (rows[0].address !== page.first) throw problem(invalid);
    page.entries = entries;
    return entries;
  }

  async function allEntries() {
    if (pages.length <= 1) return loadPage(pages[0]);
    // A full feed scan should not serialize every disk read, or allocate
    // an unbounded queue of open files for a large or fragmented directory.
    const pending = pages.filter(page => !page.entries);
    for (let i = 0; i < pending.length; i += 6) {
      await Promise.all(pending.slice(i, i + 6).map(loadPage));
    }
    const entries = new Map(), keys = new Set();
    for (const page of pages) {
      for (const [url, entry] of page.entries) {
        if (keys.has(entry.key)) throw problem(invalid);
        keys.add(entry.key);
        entries.set(url, entry);
      }
    }
    return entries;
  }

  async function detail(entry) {
    if (!entry) return;
    const raw = await readPart(dir, index, entry.key, SITE);
    const row = publicRecord(raw);
    if (row.address !== entry.address) throw problem(invalid);
    if (raw.postPages) {
      const { keys, version, revision, generated, removed } = raw.postPages;
      if ('postIndex' in raw || !Array.isArray(keys) || !keys.length ||
          keys.length > Math.ceil(10000 / POST_PAGE) || !keys.every(validKey) ||
          new Set(keys).size !== keys.length) throw problem(invalid);
      const publishers = [], posts = [];
      for (let i = 0; i < keys.length; i++) {
        signal?.throwIfAborted();
        const part = await readPart(dir, index, keys[i], POSTS);
        if (part?.address !== row.address || part.group !== keys[0] || part.page !== i ||
            !Array.isArray(part.posts) || !part.posts.length || part.posts.length > POST_PAGE ||
            (i < keys.length - 1 && part.posts.length !== POST_PAGE) ||
            !Array.isArray(part.publishers) || part.publishers.length > POST_PAGE) throw problem(invalid);
        publishers.push(...part.publishers);
        posts.push(...part.posts);
      }
      row.postIndex = readPostIndex({ version, revision, generated, removed, publishers, posts });
      if (!row.postIndex) throw problem(invalid);
      priorPosts.set(row.address, { data: row.postIndex, keys });
    }
    return row;
  }

  async function get(address) {
    await open();
    const entries = await loadPage(pageFor(pages, address));
    return detail(entries.get(address));
  }

  async function list(compact = false) {
    await open();
    const entries = await allEntries();
    if (compact) return [...entries.values()].sort(byTime).map(entry => ({
      ...structuredClone(entry), compact: true, methods: entry.feed ? { feed: {} } : {}
    }));
    const rows = [];
    for (const entry of entries.values()) {
      signal?.throwIfAborted();
      rows.push(await detail(entry));
    }
    return rows.sort(byTime);
  }

  async function createPart(format, value, key = crypto.randomUUID()) {
    signal?.throwIfAborted();
    await savePart(dir, index, key, format, value, signal, true);
    created.push([key, format]);
    return key;
  }

  // A public catalog can fit the network limit while a large number of
  // distinct authors exceeds the per-file disk limit. Keep small indexes
  // inline and switch larger ones atomically with the owning site record.
  async function stageSite(row, reuse) {
    if (!row.postIndex || row.postIndex.posts.length <= POST_PAGE) return row;
    const { postIndex, ...site } = row;
    const { version, revision, generated, removed, posts, publishers } = postIndex;
    const keys = reuse || [];
    if (!reuse) {
      for (let offset = 0; offset < posts.length; offset += POST_PAGE) {
        const key = crypto.randomUUID();
        await createPart(POSTS, { address: row.address, group: keys[0] || key, page: keys.length,
          posts: posts.slice(offset, offset + POST_PAGE),
          publishers: publishers.slice(offset, offset + POST_PAGE) }, key);
        keys.push(key);
      }
    }
    return { ...site, postPages: { version, revision, generated, removed, keys } };
  }

  async function publish(entries, only) {
    if (index.version === 2) {
      const key = await createPart(DIRECTORY, [...entries.values()].sort(byTime));
      if (index.directory) retired.push([index.directory, DIRECTORY]);
      index.directory = key;
      index.count = entries.size;
      pages = [{ entries }];
      return;
    }

    // Keep page boundaries stable. A point edit only touches one range;
    // a scan reuses unchanged pages even when other ranges split or vanish.
    const groups = new Map();
    for (const entry of entries.values()) {
      const page = only || pageFor(pages, entry.address);
      if (!groups.has(page)) groups.set(page, []);
      groups.get(page).push(entry);
    }
    const next = [];
    for (const page of pages.length ? pages : [undefined]) {
      const rows = groups.get(page) || [];
      if (page && ((only && page !== only) || (rows.length === page.count &&
          rows.every(row => page.entries.get(row.address) === row)))) {
        next.push(page);
        continue;
      }
      if (page) retired.push([page.key, PAGE]);
      rows.sort((a, b) => a.address < b.address ? -1 : a.address > b.address ? 1 : 0);
      for (const part of splitPage(rows)) {
        const key = await createPart(PAGE, part);
        next.push({ key, first: part[0].address, count: part.length,
          entries: new Map(part.map(row => [row.address, row])) });
      }
    }
    const manifest = next.map(({ key, first, count }) => ({ key, first, count }));
    const count = only ? index.count - only.count + entries.size : entries.size;
    validatePages(manifest, { count });
    const key = await createPart(ROOT, manifest);
    if (index.directory) retired.push([index.directory, ROOT]);
    index.directory = key;
    index.count = count;
    pages = next;
  }

  async function expand() {
    await open();
    if (index.version !== 2) throw problem(invalid);
    const entries = await allEntries();
    // Reuse the independent site files. The old directory stays live until
    // the single master write has completed.
    retired.push([index.directory, DIRECTORY]);
    delete index.directory;
    index.version = 3;
    pages = [];
    await publish(entries);
  }

  async function change(edit, { address, select, initial } = {}) {
    await open();
    const capacity = index.version === 3 ? MAX_FOLDER_SITES : MAX_SITES;
    let only = address && index.version === 3 ? pageFor(pages, address) : null;
    let entries = only ? await loadPage(only) : await allEntries();
    const requested = address ? [entries.get(address)].filter(Boolean) :
      [...entries.values()].filter(entry => !select || select(entry));
    const rows = new Map();
    for (const entry of requested) {
      signal?.throwIfAborted();
      rows.set(entry.address, await detail(entry));
    }
    const previous = new Map(rows);
    edit(rows);
    signal?.throwIfAborted();

    // Point writes use a single atomic file close. Never do this in a scan:
    // its multiple edits must become visible alongside the new cursor.
    const changed = [...rows.values()].filter(row => previous.get(row.address) !== row).map(row => publicRecord(row));
    if (address && changed.some(row => row.address !== address)) throw problem(invalid);
    const reusable = row => {
      const old = priorPosts.get(row.address);
      return old && old.data === rows.get(row.address).postIndex ? old.keys : null;
    };
    const removed = requested.filter(entry => !rows.has(entry.address));
    if (address && requested.length && changed.length === 1 && !removed.length) {
      const before = requested[0], row = changed[0];
      const { key, updated, ...fields } = before;
      const reuse = reusable(row);
      const singleFile = !priorPosts.has(address) && !(row.postIndex?.posts.length > POST_PAGE);
      if ((singleFile || reuse) && row.updated >= updated && JSON.stringify(fields) === JSON.stringify(summary(row))) {
        await savePart(dir, index, key, SITE, await stageSite(row, reuse), signal, false);
        return true;
      }
    }
    if (!initial && !changed.length && !removed.length) return false;
    if (only && !requested.length && index.count >= capacity) {
      // A full directory needs the globally oldest entry for eviction.
      entries = await allEntries();
      only = null;
    }
    const next = new Map(entries);
    for (const entry of removed) next.delete(entry.address);
    for (const row of changed) {
      if (entries.has(row.address) && !previous.has(row.address)) throw problem(invalid);
      next.set(row.address, { ...summary(row), key: crypto.randomUUID(), updated: row.updated });
    }
    // A point write only moves a timestamp forward, so the summary time
    // is a lower bound. Check the oldest candidate and promote it if it
    // has been refreshed, without reading every site detail.
    const candidates = next.size > capacity ? [...next.values()].sort((a, b) => byTime(b, a)) : [];
    const checked = new Set();
    while (next.size > capacity) {
      signal?.throwIfAborted();
      const ref = candidates.pop();
      if (ref.key === entries.get(ref.address)?.key && !checked.has(ref.key)) {
        checked.add(ref.key);
        const { updated } = previous.get(ref.address) || await detail(ref);
        if (updated > ref.updated) {
          const promoted = { ...ref, updated };
          next.set(ref.address, promoted);
          let lo = 0, hi = candidates.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (byTime(candidates[mid], promoted) > 0) lo = mid + 1;
            else hi = mid;
          }
          candidates.splice(lo, 0, promoted);
          continue;
        }
      }
      next.delete(ref.address);
    }
    for (const entry of entries.values()) {
      const replacement = next.get(entry.address);
      if (replacement?.key === entry.key) continue;
      retired.push([entry.key, SITE]);
      const prior = priorPosts.get(entry.address);
      if (prior && (!replacement || prior.data !== rows.get(entry.address)?.postIndex)) {
        for (const key of prior.keys) retired.push([key, POSTS]);
      }
    }
    for (const row of changed) {
      const ref = next.get(row.address);
      if (ref) await createPart(SITE, await stageSite(row, reusable(row)), ref.key);
    }
    await publish(next, only);
    return false;
  }

  async function finish(committed) {
    if (committed && created.length) remember();
    for (const [key, format] of committed ? retired : created) {
      try {
        await readPart(dir, index, key, format);
        await dir.removeEntry(key + '.json');
      } catch { /* Failure to reclaim an obsolete file must not undo a commit. */ }
    }
  }

  return { get, list, change, expand, finish };
}
