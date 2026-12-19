import { publicAddress, mapLinks } from '../../core/site-map.js';
import { readerHome } from '../../core/site-home.js';
import { inspectWddpSite } from '../../core/wddp-reader.js';
import { requirePublicRead, SourceError } from '../safety/local-checks.js';
import { recordMapScan, sourceRecord } from './source-directory.js';
import { siteName } from './webby-sites.js';

const MAX_SITES = 16;
const MAX_DEPTH = 2;
const PARALLEL = 3;

// Start only on user request. Use WDDP descriptors, never arbitrary pages,
// search connectors, catalog endpoints or the visitor's private links.
export async function discoverMap(address, { signal, progress } = {}) {
  const root = publicAddress(address);
  // A branch can start on a different site. Never rediscover the reader itself.
  const here = publicAddress(readerHome?.here);
  if (!root) throw new SourceError('address', 'اختر موقعاً منشوراً بعنوان HTTPS عام.');
  const started = Date.now();
  const previous = await sourceRecord(root);
  const seed = await inspectWddpSite(root, { signal, directDescriptor: previous?.directDescriptor === true });
  if (seed.safety.action !== 'show_normal' || !seed.manifest.site_id ||
      publicAddress(seed.manifest.url) !== root) {
    throw new SourceError('review', 'تعذّر تأكيد خريطة هذا الموقع وعنوان نشره.');
  }
  requirePublicRead(seed.manifest, 'discovery');
  // Older publishers can supply public domain names as a starting map.
  // Every destination must still opt in at its own publication address.
  const mapOnly = previous?.via.length === 1 && previous.via[0] === 'map';
  const legacy = !mapOnly && seed.manifest.discovery === undefined && seed.manifest.bundle?.site_urls === undefined;
  const listed = seed.manifest.discovery?.listed === true;
  const initial = listed || legacy ? mapLinks(seed.manifest, root) : new Set();
  const maps = new Map([[root, initial]]);
  const visited = new Set([root]);
  const found = new Map(), failed = new Set(), withdrawn = new Set();
  if (!listed && !legacy) withdrawn.add(root);
  let level = [root], limited = false, checked = 0;

  for (let depth = 1; depth <= MAX_DEPTH && level.length; depth++) {
    const pending = new Map();
    for (const parent of level) {
      for (const url of maps.get(parent)) {
        if (url === root || url === here) continue;
        if (found.has(url)) {
          found.get(url).parents.add(parent);
          continue;
        }
        if (visited.has(url)) continue;
        if (!pending.has(url)) {
          if (visited.size - 1 + pending.size >= MAX_SITES) { limited = true; continue; }
          pending.set(url, new Set());
        }
        pending.get(url).add(parent);
      }
    }
    const queue = [...pending.keys()];
    level = [];
    for (let i = 0; i < queue.length; i += PARALLEL) {
      signal?.throwIfAborted();
      const batch = queue.slice(i, i + PARALLEL);
      const results = await Promise.allSettled(batch.map(url => inspectWddpSite(url, { signal, fromMap: true })));
      signal?.throwIfAborted();
      for (const [index, entry] of results.entries()) {
        const url = batch[index];
        visited.add(url);
        if (entry.status === 'rejected') {
          if (entry.reason?.code === 'unlisted') {
            withdrawn.add(url);
            maps.set(url, new Set());
          } else failed.add(url);
          continue;
        }
        const result = entry.value;
        result.name = siteName(result.manifest, url);
        found.set(url, { result, parents: pending.get(url) });
        maps.set(url, mapLinks(result.manifest, url));
        level.push(url);
      }
      checked += batch.length;
      progress?.(checked);
    }
  }
  if (level.some(url => [...maps.get(url)].some(next => next !== here && !visited.has(next)))) limited = true;
  await recordMapScan({ found, maps, withdrawn, failed, started, signal });
  return { addresses: [...found.keys()], checked, limited, failed: failed.size, unlisted: checked - found.size - failed.size };
}
