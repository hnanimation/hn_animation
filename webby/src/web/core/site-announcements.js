import { readProgress } from './site-index.js';
import { publicAddress, ANNOUNCEMENT, ANNOUNCEMENT_TAG } from '../../core/site-map.js';
import { readerHome } from '../../core/site-home.js';
import { inspectWddpSite } from '../../core/wddp-reader.js';
import { getJson, SourceError } from '../safety/local-checks.js';
import { allowSource } from '../safety/policy-engine.js';
import { deferSource } from '../safety/observation-store.js';
import { recordDiscoveryScan } from './source-directory.js';
import { siteName } from './webby-sites.js';

// A bounded sample, not a global registry. Only the fixed public marker
// goes to an index. Neither a user's home, interests nor account are needed.
const LIMIT = 8;
const LAST_PAGE = Math.floor(1000 / LIMIT);
const validId = id => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id);
const tag = ANNOUNCEMENT_TAG.toLowerCase();
const indexes = [
  {
    name: 'GitHub', origin: 'https://api.github.com/',
    path: 'search/repositories?q=topic%3A' + ANNOUNCEMENT + '%20is%3Apublic&sort=updated&order=desc&per_page=' + LIMIT,
    valid: n => Number.isInteger(n) && n > 1 && n <= LAST_PAGE,
    query: n => n ? '&page=' + n : '',
    parse(data, page = 1) {
      if (!Array.isArray(data?.items)) throw new Error('repositories');
      const links = data.items.slice(0, LIMIT).filter(repo =>
        repo?.private === false && Array.isArray(repo.topics) && repo.topics.includes(ANNOUNCEMENT)
      ).map(repo => repo.homepage);
      const more = Number.isInteger(data.total_count) ? page * LIMIT < data.total_count : data.items.length >= LIMIT;
      const incomplete = data.incomplete_results === true;
      return { links, incomplete, next: more && page < LAST_PAGE && data.items.length ? page + 1 : null };
    }
  },
  {
    name: 'Mastodon', origin: 'https://mastodon.social/',
    path: 'api/v1/timelines/tag/' + tag + '?limit=' + LIMIT,
    valid: validId,
    query: id => id ? '&max_id=' + id : '',
    parse(data, before) {
      if (!Array.isArray(data)) throw new Error('statuses');
      const links = [];
      for (const post of data.slice(0, LIMIT)) {
        if (post?.visibility !== 'public' || post.reblog || typeof post.content !== 'string' ||
            !Array.isArray(post.tags) || !post.tags.some(t => String(t?.name).toLowerCase() === tag)) continue;
        // Do not render, attach or load any of the status HTML. Accept a
        // single publication link alongside the hashtag, never a link list.
        const targets = [];
        for (const [anchor] of post.content.matchAll(/<a\s[^>]{1,2500}>/gi)) {
          const url = /\shref=["'](https:\/\/[^"'<> ]+)["']/i.exec(anchor)?.[1];
          if (!url || url.toLowerCase().replace(/\/$/, '').endsWith('/tags/' + tag)) continue;
          targets.push(url);
        }
        if (targets.length === 1) links.push(targets[0]);
      }
      // Status IDs can exceed JS integer precision. max_id is exclusive.
      const last = data[LIMIT - 1]?.id;
      const older = validId(last) && (!before || last.length < before.length ||
        (last.length === before.length && last < before));
      return { links, next: older ? last : null };
    }
  }
];

function progressFor(index, cursors) {
  const state = cursors[index.name];
  return index.valid(state?.next) && Number.isInteger(state.steps) && state.steps >= 0 && state.steps <= 3
    ? state : { steps: 0 };
}

function hasMore(cursors) {
  return indexes.some(index => progressFor(index, cursors).next != null);
}

export async function hasMoreAnnouncements() {
  return hasMore(await readProgress());
}

function remember(index, page, cursors) {
  if (page.incomplete) return;
  const current = progressFor(index, cursors);
  // A slower tab must not move a different scan backwards.
  if (current.next !== page.start.next || current.steps !== page.start.steps) return;
  cursors[index.name] = page.next ? { next: page.next, steps: page.steps } : { steps: 0 };
}

async function lookup(index, signal, cursors) {
  const site = new URL(index.origin);
  if ((await allowSource(site)).action !== 'show_normal') throw new Error('review');
  const start = progressFor(index, cursors);
  // Revisit the newest announcements after three older pages without
  // abandoning the rest of a long timeline. One request per index per click.
  const head = start.steps === 3;
  const cursor = head ? undefined : start.next;
  try {
    // Use the descriptor byte limit, timeout, no credentials and no redirects.
    const path = index.path + index.query(cursor);
    const page = index.parse(await getJson(site, path, signal, true), cursor);
    if (head && page.next) page.next = start.next;
    return { ...page, start, steps: cursor ? start.steps + 1 : 0 };
  } catch (error) {
    if (error.status === 429 || (error.status === 403 && (error.retryAfter || error.quotaExhausted))) {
      const reset = index.name === 'GitHub' && /^\d{10}$/.test(error.quotaReset)
        ? new Date(Number(error.quotaReset) * 1000).toUTCString() : null;
      await deferSource(site, error.retryAfter || reset);
    }
    throw error;
  }
}

export async function discoverAnnouncements({ signal, progress, sample } = {}) {
  const started = Date.now();
  const here = publicAddress(readerHome?.here);
  // Automatic discovery samples recent notices only. It must never consume
  // a manual page, even when a single mediator is unavailable.
  const cursors = sample ? {} : await readProgress();
  signal?.throwIfAborted();
  const responses = await Promise.allSettled(indexes.map(index => lookup(index, signal, cursors)));
  signal?.throwIfAborted();
  const unavailable = [], candidates = new Map();
  let incomplete = false;
  for (const [i, response] of responses.entries()) {
    const name = indexes[i].name;
    if (response.status === 'rejected') { unavailable.push(name); continue; }
    incomplete ||= response.value.incomplete === true;
    for (const link of response.value.links) {
      const url = publicAddress(link);
      if (!url || url === here) continue;
      if (!candidates.has(url)) candidates.set(url, new Set());
      candidates.get(url).add(name);
    }
  }
  if (unavailable.length === indexes.length) {
    throw new SourceError('indexes', 'تعذّر الوصول إلى فهارس الإعلانات. تبقى الخرائط والإضافة اليدوية متاحتين.');
  }

  const announcements = new Map(), unannounced = new Set(), withdrawn = new Set();
  const addresses = sample ? sample([...candidates.keys()]) : [...candidates.keys()];
  const unavailableSites = new Set();
  let failed = 0, skipped = 0;
  for (let i = 0; i < addresses.length; i += 3) {
    signal?.throwIfAborted();
    const batch = addresses.slice(i, i + 3);
    const results = await Promise.allSettled(batch.map(url =>
      inspectWddpSite(url, { signal, fromAnnouncement: true })));
    signal?.throwIfAborted();
    for (const [n, entry] of results.entries()) {
      const url = batch[n];
      if (entry.status === 'fulfilled') {
        const result = entry.value;
        result.name = siteName(result.manifest, url);
        announcements.set(url, { result, channels: candidates.get(url) });
      } else if (entry.reason?.code === 'unlisted') {
        unannounced.add(url);
        if (entry.reason.withdrawMap) withdrawn.add(url);
      } else {
        if (['blocked', 'disabled', 'review', 'isolated', 'confirmation', 'conditional',
            'private', 'rate_limit'].includes(entry.reason?.code)) skipped++;
        else failed++;
        if (!['blocked', 'disabled'].includes(entry.reason?.code)) unavailableSites.add(url);
      }
    }
    progress?.(i + batch.length);
  }
  // On disk the directory and its two cursors commit in the same file.
  let limited;
  const newCount = await recordDiscoveryScan({
    announcements, unannounced, withdrawn, unavailableSites, started, signal,
    progress: sample ? undefined : current => {
      for (const [i, result] of responses.entries()) {
        if (result.status === 'fulfilled') remember(indexes[i], result.value, current);
      }
      limited = hasMore(current);
    }
  });
  return { addresses: [...announcements.keys()], checked: addresses.length, newCount, unlisted: unannounced.size,
    failed, skipped, unavailable, incomplete, limited };
}
