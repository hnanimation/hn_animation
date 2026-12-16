// Standalone WDDP v0.1 reader. The caller chooses the site and owns the
// previous snapshot. No automatic crawling, credentials or search mutations.
import {
  siteRoot, checkIdentity, checkManifest, checkItems, getJson, SourceError
} from '../web/safety/local-checks.js';
import { deferSource } from '../web/safety/observation-store.js';
import { allowSource } from '../web/safety/policy-engine.js';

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
  return items;
}

export async function readWddpSite(address, previous = null, { signal, confirmWarning, directDescriptor = false } = {}) {
  signal?.throwIfAborted();
  const site = siteRoot(address);
  const decision = await allowSource(site, confirmWarning);
  try {
    const manifest = await readManifest(site, signal, directDescriptor);
    const { endpoints, capabilities, revision } = manifest;
    const total = capabilities.catalog.total_items;
    let items;
    let source = 'catalog';
    if (previous?.address === site.href && previous.revision && revision) {
      if (previous.revision === revision && previous.items?.length === total) {
        items = previous.items;
        source = 'unchanged';
      } else if (capabilities.changes.enabled) {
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
    const safety = await allowSource(site, undefined, decision);
    signal?.throwIfAborted();
    return { address: site.href, manifest, revision, items, source, safety };
  } catch (error) {
    if (error.status === 429) await deferSource(site, error.retryAfter);
    throw error;
  }
}
