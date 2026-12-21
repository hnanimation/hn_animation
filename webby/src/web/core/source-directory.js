// Local, bounded evidence about public sources. Never export this directory,
// treat it as a subscription list, or run connector code supplied by a site.
import { getUserData, setSourceEnabled } from '../../core/user-data.js';
import { ANNOUNCEMENT } from '../../core/site-map.js';
import { readRequirement, siteRoot, SourceError } from '../safety/local-checks.js';
import { readSources, readSource, changeSources } from './site-index.js';
import { comparePosts, postLookup, preparePostIndex } from './post-index.js';

const RECENT = 24 * 60 * 60 * 1000;

// Keep only known functions and scoped paths. An endpoint, name or flag
// alone is never evidence of a successful read. Never store URL parameters.
export function translateCapabilities(manifest, address) {
  const { capabilities: caps, endpoints } = manifest;
  const methods = {};
  function add(key, path, reason) {
    const condition = reason || readRequirement(manifest, key);
    const endpoint = path ? new URL(path, address) : null;
    methods[key] = {
      path: endpoint?.pathname ?? null, parameterized: !!endpoint?.search,
      state: condition ? 'conditional' : 'declared',
      reason: condition, verifiedAt: null
    };
  }
  if (caps.catalog.enabled) add('catalog', endpoints.catalog);
  if (endpoints.feed && caps.feed?.enabled !== false) add('feed', endpoints.feed);
  if (caps.changes.enabled) add('changes', endpoints.changes);
  if (caps.search.enabled) {
    const path = endpoints.search || caps.search.endpoint;
    add('search', path, path ? null : 'endpoint');
  }
  if (endpoints.sitemap) add('sitemap', endpoints.sitemap);
  if (caps.incremental.enabled) add('incremental');
  if (caps.navigation?.enabled === true && caps.navigation.home_fragment === true) add('navigation');
  return methods;
}

function storageError() {
  return new SourceError('storage', 'تعذّر الوصول إلى سجل المصادر المكتشفة على هذا الجهاز.');
}

async function update(address, started, change, signal) {
  let saved;
  await changeSources(rows => {
    const previous = rows.get(address);
    if (previous && previous.started > started) return;
    const row = change(previous);
    if (row) {
      saved = { ...row, started, updated: Date.now() };
      rows.set(address, saved);
    }
  }, signal, undefined, { address });
  return saved;
}

// Call only with a result returned by the guarded WDDP reader. Reading a
// cached catalog is not a new successful request for the catalog endpoint.
export async function recordSource(result, { started, directDescriptor, via, signal }) {
  // Prepare digests outside the write transaction. Compare with the latest
  // committed site record inside it, not with an arbitrary feed or cache slot.
  const next = await preparePostIndex(result, signal);
  signal?.throwIfAborted();
  return update(result.address, started, previous => {
    // A late feed response cannot add provenance or restore a forgotten source.
    if (!via && !previous?.via?.some(isDiscovery)) return;
    // A direct catalog read must not label a site as followed or turn
    // a discovered-only source into a permanent manual addition.
    const route = via === 'catalog' || via === 'subscription' ? (previous ? null : 'manual') : via;
    if (next && previous?.postIndex &&
        Date.parse(previous.postIndex.generated) > Date.parse(next.generated)) return;
    const row = sourceRow(result, previous, directDescriptor, route);
    if (next) row.postIndex = comparePosts(previous?.postIndex, next);
    return row;
  }, signal);
}

export const isDiscovery = route => route === 'map' || route === 'announcement';

function sourceRow(result, previous, directDescriptor, via) {
  const { address, manifest, safety, source, name } = result;
  const methods = translateCapabilities(manifest, address);
  const version = manifest.revision || manifest.generated_at;
  const now = Date.now();
  const routes = new Set(previous?.via);
  if (via) routes.add(via);
  if (manifest.discovery?.fingerprint !== ANNOUNCEMENT) routes.delete('announcement');
  if (manifest.discovery?.listed !== true) routes.delete('map');
  for (const [key, method] of Object.entries(methods)) {
    if (method.reason) continue;
    const old = previous?.methods[key];
    if (key === source) {
      method.state = 'verified';
      method.verifiedAt = now;
    } else if (old?.path === method.path && !old.reason && !old.parameterized && !method.parameterized &&
        (previous.version === version || (source === 'changes' && key === 'catalog'))) {
      method.state = old.state;
      method.verifiedAt = old.verifiedAt;
    }
  }
  return {
    address, name, methods, version, generatedAt: manifest.generated_at, directDescriptor, checkedAt: now,
    ...(previous?.postIndex && { postIndex: previous.postIndex }),
    firstSeen: previous?.firstSeen ?? now,
    via: [...routes],
    channels: routes.has('announcement') ? previous?.channels || [] : [],
    referredBy: routes.has('map') ? previous?.referredBy || [] : [],
    review: !manifest.site_id ? 'unbound' : safety.action === 'show_normal' ? null : 'warning'
  };
}

// Keep the map interface for existing callers. A missing search result
// never means a withdrawal. Only a verified site can withdraw its label.
export function recordMapScan(scan) { return recordDiscoveryScan(scan); }

export async function recordDiscoveryScan({ found = new Map(), maps = new Map(), withdrawn = new Set(), unavailableSites,
  failed = new Set(), announcements = new Map(), unannounced = new Set(), started, signal, progress }) {
  signal?.throwIfAborted();
  let firstSeen = 0;
  // Include existing children of a scanned map so that removed edges are
  // reconciled even when their site is absent from the new results.
  const select = ({ address, referredBy }) =>
    found.has(address) || failed.has(address) || withdrawn.has(address) ||
    announcements.has(address) || unannounced.has(address) || unavailableSites?.has(address) ||
    referredBy.some(parent => maps.has(parent));
  await changeSources(rows => {
    const addresses = new Set([...rows.keys(), ...found.keys(), ...announcements.keys()]);
    const updated = Date.now();
    for (const address of addresses) {
      const previous = rows.get(address);
      if (previous?.started > started) continue;
      if (unavailableSites?.has(address) && previous?.via?.some(isDiscovery)) {
        // Invalidate in-memory previews without removing any routes on failure.
        rows.set(address, { ...previous, review: 'unavailable', started });
        continue;
      }
      const notice = announcements.get(address);
      if (notice) {
        if (!previous) firstSeen++;
        const row = sourceRow(notice.result, previous, previous?.directDescriptor ?? false, 'announcement');
        row.channels = [...new Set([...row.channels, ...notice.channels])];
        rows.set(address, { ...row, started, updated });
        continue;
      }
      if (unannounced.has(address) && previous?.via.includes('announcement')) {
        previous.via = previous.via.filter(route => route !== 'announcement');
        previous.channels = [];
        if (!previous.via.length) { rows.delete(address); continue; }
        rows.set(address, { ...previous, started });
      }
      const hit = found.get(address);
      const old = previous?.referredBy || [];
      const refs = withdrawn.has(address) ? [] :
        old.filter(parent => !maps.has(parent) || maps.get(parent).has(address));
      if (hit) {
        if (!previous) firstSeen++;
        const row = sourceRow(hit.result, previous, previous?.directDescriptor ?? false, 'map');
        row.referredBy = [...new Set([...refs, ...hit.parents])].slice(-12);
        rows.set(address, { ...row, started, updated });
      } else if (previous && old.length) {
        const mapOnly = previous.via.every(v => v === 'map');
        if (!refs.length && mapOnly) {
          rows.delete(address);
        } else if (refs.length !== old.length || (mapOnly && failed.has(address))) {
          previous.referredBy = refs;
          if (!refs.length) previous.via = previous.via.filter(v => v !== 'map');
          if (mapOnly && failed.has(address)) previous.review = 'unavailable';
          rows.set(address, { ...previous, started });
        }
      }
    }
  }, signal, progress, { select }).catch(error => { signal?.throwIfAborted(); throw error; });
  return firstSeen;
}

// A transport failure does not delete the source or prove its withdrawal.
// Failure of one reader must not invalidate a different working method.
export async function recordFailure(address, started, method, error) {
  if (['disabled', 'blocked', 'storage'].includes(error.code) || error.name === 'AbortError') return;
  if (error.code === 'unlisted') {
    return recordDiscoveryScan({ started,
      ...(error.withdrawMap && { maps: new Map([[address, new Set()]]), withdrawn: new Set([address]) }),
      ...(error.withdrawAnnouncement && { unannounced: new Set([address]) }) });
  }
  return update(address, started, row => {
    if (!row) return;
    if (error.code === 'private' || error.readConditions?.catalog === 'permission' ||
        error.readConditions?.catalog === 'cost') delete row.postIndex;
    if (error.readConditions && error.status !== 429) {
      for (const [key, info] of Object.entries(row.methods)) {
        const reason = error.readConditions[key];
        if (key !== method && !reason) continue;
        info.state = reason ? 'conditional' : 'failed';
        info.reason = reason || null;
        info.verifiedAt = null;
      }
    } else {
      row.review = 'unavailable';
    }
    return row;
  });
}

function describe(row, user) {
  if (!row) return null;
  const { address, methods } = row;
  const blocked = Array.isArray(user.blocked_sources) && (user.blocked_sources.includes(address) ||
    user.blocked_sources.includes(new URL(address).hostname));
  const disabled = user.source_filters?.[address] === false;
  const cutoff = Date.now() - RECENT;
  for (const method of Object.values(methods)) {
    if (method.state === 'verified' && method.verifiedAt < cutoff) method.state = 'stale';
  }
  const usable = !disabled && !blocked && !row.review &&
    ['catalog', 'feed'].some(key => methods[key]?.state === 'verified');
  return { ...row, disabled, blocked, usable };
}

export async function listSources(here, compact = false) {
  let rows = await readSources(here, compact);
  // Repair old circular walks. Keep explicit additions and all outgoing edges.
  if (here && rows.some(row => row.address === here && row.referredBy?.length)) {
    await recordMapScan({ started: Date.now(), found: new Map(), maps: new Map(),
      withdrawn: new Set([here]), failed: new Set() });
    rows = await readSources(here, compact);
  }
  const user = getUserData();
  const known = new Set(rows.map(r => r.address));
  rows.reverse();
  // After cache eviction, keep an explicit way to undo a local disable.
  for (const [address, enabled] of Object.entries(user.source_filters || {})) {
    if (enabled !== false || known.has(address) || !/^https?:\/\//.test(address)) continue;
    try { if (siteRoot(address).href !== address) continue; } catch { continue; }
    rows.push({ address, name: '', methods: {} });
  }
  return rows.map(row => describe(row, user));
}

export async function sourceRecord(address) {
  const url = siteRoot(address).href;
  const row = await readSource(url);
  return describe(row, getUserData());
}

// The local key is (publication URL, post id). A descriptor or a recent
// feed can tell us a snapshot is stale, never which posts were withdrawn.
export async function indexedPublications(address) {
  const row = await sourceRecord(address);
  if (!row?.postIndex || row.review || row.disabled || row.blocked ||
      row.version !== row.postIndex.revision || !row.methods.catalog ||
      row.methods.catalog.reason || row.methods.catalog.state === 'failed') return null;
  return postLookup(row.address, row.postIndex);
}

export function clearPublicationIndex(address) {
  return update(address, Date.now(), row => {
    if (!row?.postIndex) return;
    delete row.postIndex;
    return row;
  });
}

// A user choice outlives any expiry or pruning of observations.
export function enableSource(address, enabled) {
  const url = siteRoot(address).href;
  setSourceEnabled(url, enabled);
  if ((getUserData().source_filters?.[url] !== false) !== enabled) throw storageError();
}

export function forgetSource(address) {
  const url = siteRoot(address).href;
  return changeSources(rows => rows.delete(url), undefined, undefined, { address: url });
}
