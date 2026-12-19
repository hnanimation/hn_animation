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
const tag = ANNOUNCEMENT_TAG.toLowerCase();
const indexes = [
  {
    name: 'GitHub', origin: 'https://api.github.com/',
    path: 'search/repositories?q=topic%3A' + ANNOUNCEMENT + '%20is%3Apublic&sort=updated&order=desc&per_page=' + LIMIT,
    parse(data) {
      if (!Array.isArray(data?.items)) throw new Error('repositories');
      const links = data.items.slice(0, LIMIT).filter(repo =>
        repo?.private === false && Array.isArray(repo.topics) && repo.topics.includes(ANNOUNCEMENT)
      ).map(repo => repo.homepage);
      return { links, limited: data.incomplete_results === true || data.total_count > LIMIT };
    }
  },
  {
    name: 'Mastodon', origin: 'https://mastodon.social/',
    path: 'api/v1/timelines/tag/' + tag + '?limit=' + LIMIT,
    parse(data) {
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
      return { links, limited: data.length >= LIMIT };
    }
  }
];

async function lookup(index, signal) {
  const site = new URL(index.origin);
  if ((await allowSource(site)).action !== 'show_normal') throw new Error('review');
  try {
    // Use the descriptor byte limit, timeout, no credentials and no redirects.
    return index.parse(await getJson(site, index.path, signal, true));
  } catch (error) {
    if (error.status === 429 || (error.status === 403 && error.retryAfter)) {
      await deferSource(site, error.retryAfter);
    }
    throw error;
  }
}

export async function discoverAnnouncements({ signal, progress } = {}) {
  const started = Date.now();
  const here = publicAddress(readerHome?.here);
  const responses = await Promise.allSettled(indexes.map(index => lookup(index, signal)));
  signal?.throwIfAborted();
  const unavailable = [], candidates = new Map();
  let limited = false;
  for (const [i, response] of responses.entries()) {
    const name = indexes[i].name;
    if (response.status === 'rejected') { unavailable.push(name); continue; }
    limited ||= response.value.limited;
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
  const addresses = [...candidates.keys()];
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
      } else if (['blocked', 'disabled', 'review', 'isolated', 'confirmation', 'conditional',
          'private', 'rate_limit'].includes(entry.reason?.code)) skipped++;
      else failed++;
    }
    progress?.(i + batch.length);
  }
  const newCount = announcements.size || unannounced.size
    ? await recordDiscoveryScan({ announcements, unannounced, withdrawn, started, signal }) : 0;
  return { addresses: [...announcements.keys()], checked: addresses.length, newCount, unlisted: unannounced.size,
    failed, skipped, unavailable, limited };
}
