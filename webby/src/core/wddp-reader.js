// Standalone WDDP v0.1 reader. The caller chooses the site and owns the
// previous snapshot. No automatic crawling, credentials or search mutations.
import {
  siteRoot, checkIdentity, checkManifest, requireCatalog, checkItems, getJson, SourceError,
  readRequirement, requirePublicRead
} from '../web/safety/local-checks.js';
import { deferSource } from '../web/safety/observation-store.js';
import { allowSource } from '../web/safety/policy-engine.js';
import { publicAddress, ANNOUNCEMENT } from './site-map.js';

// Apply a complete, matching delta to a new map. Never mutate the previous
// snapshot, even if a host is in the middle of replacing its public files.
function applyDelta(previous, delta, manifest) {
  if (delta.changes_version !== '0.1' ||
      delta.from_revision !== previous.revision || delta.to_revision !== manifest.revision ||
      !Array.isArray(delta.changes)) return null;
  const result = new Map(previous.items.map(item => [item.id, item]));
  const seen = new Set();
  for (const { action, id, data } of delta.changes) {
    if (seen.has(id)) return null;
    seen.add(id);
    if (action === 'remove') {
      if (!result.delete(id)) return null;
    } else if (action === 'add' || action === 'update') {
      if (data?.id !== id || result.has(id) !== (action === 'update')) return null;
      result.set(id, data);
    } else return null;
  }
  if (delta.order !== undefined) {
    if (!Array.isArray(delta.order) || delta.order.length !== result.size) return null;
    return delta.order.map(id => result.get(id));
  }
  return [...result.values()];
}

async function readManifest(site, signal, directDescriptor) {
  let manifest;
  try {
    // Only an explicit direct link selects the root file first. A network
    // or CORS failure never causes a retry through a different path.
    const path = directDescriptor ? 'wddp.json' : '.well-known/wddp.json';
    manifest = await getJson(site, path, signal, true);
  } catch (error) {
    // A missing optional file is common on static hosting. Do not bypass
    // refusals, throttling or mismatched identity through the other path.
    if (directDescriptor || (error.status !== 404 && error.status !== 410)) throw error;
    manifest = await getJson(site, 'wddp.json', signal, true);
  }
  checkManifest(manifest, site);
  return manifest;
}

async function readChanges(site, previous, manifest, signal) {
  let delta;
  try {
    delta = await getJson(site, manifest.endpoints.changes, signal);
  } catch (error) {
    if (error.code === 'json' || error.status === 404 || error.status === 410) return null;
    throw error;
  }
  checkIdentity(delta, site, manifest);
  // Unknown versions and incomplete updates require an intact full catalog.
  if (!Array.isArray(delta.changes) || delta.changes.some(change => !change)) return null;
  const items = applyDelta(previous, delta, manifest);
  if (items?.length !== manifest.capabilities.catalog.total_items) return null;
  // Even a matching count can mask an invalid order or a duplicate ID.
  // Fall back to an independently validated full catalog, never half a delta.
  try { checkItems(items, items.length, site); }
  catch { return null; }
  return items;
}

// One safety decision and one descriptor read for either operation. The
// descriptor reports declarations only, never proof that an endpoint works.
async function withManifest(address, { signal, confirmWarning, directDescriptor = false, fromMap = false, fromAnnouncement = false }, consume) {
  signal?.throwIfAborted();
  const site = siteRoot(address);
  const decision = await allowSource(site, confirmWarning);
  const discovered = fromMap || fromAnnouncement;
  if (discovered && (decision.action !== 'show_normal' || !publicAddress(site.href))) {
    throw new SourceError('review', 'يحتاج هذا العنوان إلى مراجعة قبل اكتشافه.');
  }
  try {
    const manifest = await readManifest(site, signal, directDescriptor);
    signal?.throwIfAborted();
    // A referring publisher or index cannot consent for the site. Check
    // only the routes actually used to discover it, before requesting items.
    if (discovered) {
      if (!manifest.site_id || publicAddress(manifest.url) !== site.href) {
        throw new SourceError('identity', 'تعذّر تأكيد عنوان النشر العام.');
      }
      const listed = manifest.discovery?.listed === true;
      const announced = manifest.discovery?.fingerprint === ANNOUNCEMENT;
      if (!(fromMap && listed) && !(fromAnnouncement && announced)) {
        throw new SourceError('unlisted', 'لم يأذن الموقع بالظهور عبر طريقة الاكتشاف هذه.',
          { withdrawMap: !listed, withdrawAnnouncement: !announced });
      }
      requirePublicRead(manifest, 'discovery');
    }
    let content;
    if (consume) {
      try {
        content = await consume(site, manifest, signal);
      } catch (error) {
        if (error instanceof SourceError) {
          // A freshly declared restriction can also revoke a different
          // previously verified reader. Do not put remote data on errors.
          error.readConditions = {};
          for (const key of ['catalog', 'feed', 'changes']) {
            const reason = readRequirement(manifest, key);
            if (reason) error.readConditions[key] = reason;
          }
        }
        throw error;
      }
    }
    const safety = await allowSource(site, undefined, decision);
    if (discovered && safety.action !== 'show_normal') throw new SourceError('review', 'يلزم فحص المصدر مجدداً.');
    signal?.throwIfAborted();
    return { address: site.href, manifest, ...content, safety };
  } catch (error) {
    if (error.status === 429) await deferSource(site, error.retryAfter);
    throw error;
  }
}

export function inspectWddpSite(address, options = {}) {
  return withManifest(address, options);
}

// Webby feed v1 represents recent items only. It cannot seed a full catalog
// snapshot, satisfy a delta, or establish that remote search works.
export function readWddpFeed(address, options = {}) {
  return withManifest(address, options, async (site, manifest, signal) => {
    const path = manifest.endpoints.feed;
    if (!path || manifest.capabilities.feed?.enabled === false) {
      throw new SourceError('feed_unavailable', 'لا يعلن هذا الموقع عن خلاصة متاحة.');
    }
    requirePublicRead(manifest, 'feed');
    const feed = await getJson(site, path, signal);
    if (feed?.version !== 1 || !feed.site || typeof feed.site !== 'object' || Array.isArray(feed.site) ||
        !Array.isArray(feed.items) || feed.items.length > 10000) {
      throw new SourceError('feed', 'تعذّرت قراءة خلاصة Webby بالإصدار الأول.');
    }
    if (feed.site.url && siteRoot(feed.site.url).href !== site.href) {
      throw new SourceError('identity', 'عنوان الخلاصة لا يطابق مسار نشر الموقع.');
    }
    checkItems(feed.items, feed.items.length, site);
    const items = feed.items.map(item => ({ ...item, published_at: item.published_at ?? item.date }));
    return { items, source: 'feed' };
  });
}

export function readWddpSite(address, previous = null, options = {}) {
  return withManifest(address, options, async (site, manifest, signal) => {
    requireCatalog(manifest);
    const { endpoints, capabilities, revision } = manifest;
    const total = capabilities.catalog.total_items;
    let items;
    let source = 'catalog';
    if (previous?.address === site.href && previous.revision && revision) {
      if (previous.revision === revision && previous.items?.length === total) {
        items = previous.items;
        source = 'unchanged';
      } else if (capabilities.changes.enabled && !readRequirement(manifest, 'changes')) {
        items = await readChanges(site, previous, manifest, signal);
        if (items) source = 'changes';
      }
    }

    if (!items) {
      const catalog = await getJson(site, endpoints.catalog, signal);
      checkIdentity(catalog, site, manifest);
      if (catalog.catalog_version !== '0.1' || catalog.revision !== revision ||
          (!revision && catalog.generated_at !== manifest.generated_at) || catalog.total_items !== total) {
        throw new SourceError('revision', 'إصدار الفهرس لا يطابق تعريف الموقع. أعد المحاولة بعد اكتمال النشر.');
      }
      items = catalog.items;
    }
    checkItems(items, total, site);
    return { revision, items, source };
  });
}
