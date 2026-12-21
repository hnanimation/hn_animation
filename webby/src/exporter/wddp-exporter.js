// WDDP v0.1. Only the already filtered public feed may supply catalog entries.
// site_id identifies the host. url disambiguates deployments under that host.
import { publicationMap } from '../core/site-map.js';

const VERSION = '0.1';
const session = new WeakMap();

// Keep one compact baseline per publishing URL in this builder's storage.
// Never retain post text, files or a list of prior removals in this database.
async function localBaseline(url, snapshot) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('webby-wddp-exports', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('latest');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('latest', snapshot ? 'readwrite' : 'readonly');
      const store = tx.objectStore('latest');
      const request = snapshot ? store.put(snapshot, url) : store.get(url);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function newRevision() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return hex(bytes);
}

// A content revision alone can stay unchanged when discovery settings change.
export async function matchesLastExport(project, manifest) {
  const recent = session.get(project);
  const saved = await localBaseline(manifest.url).catch(() => null);
  const latest = recent?.url === manifest.url && (!saved || recent.generated_at > saved.generated_at)
    ? recent : saved;
  return !!latest && latest.revision === manifest.revision && latest.generated_at === manifest.generated_at;
}

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function fingerprint(item) {
  const text = JSON.stringify(item);
  // In contexts without Web Crypto digests keep comparisons in memory only.
  if (!globalThis.crypto?.subtle) return text;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hex(new Uint8Array(hash));
}

// Local attribution, not proof of identity or a cross-site user ID. Never put
// a private project/admin identifier or an administrator roster in a feed.
export async function publicCreatorIds(meta, address) {
  const ids = new Map();
  if (address && globalThis.crypto?.subtle) {
    for (const admin of meta.admins || []) {
      if (typeof admin?.id !== 'string' || !admin.id) continue;
      const key = await fingerprint(['webby-creator-v1', address, admin.id]);
      ids.set(admin.id, 'admin-' + key.slice(0, 32));
    }
  }
  return ids;
}

function catalogItem(post, language) {
  return {
    id: post.id,
    type: post.type,
    title: post.title,
    description: post.description,
    tags: post.tags.filter(tag => typeof tag === 'string'),
    image: post.imageUrl,
    thumbnail: post.thumbnail,
    media: post.media,
    ...(post.block_order ? { block_order: post.block_order } : {}),
    section: post.sectionTitle,
    page: post.page,
    url: post.url,
    published_at: post.date || null,
    creator: post.creator,
    ...(post.creator_id && { creator_id: post.creator_id }),
    ...(post.site_logo && { site_logo: post.site_logo }),
    ...(post.creator_image && { creator_image: post.creator_image }),
    language
  };
}

export async function preparePublication(project, feed) {
  const { site } = feed;
  const url = site.url;
  const map = publicationMap(project, url);
  const identity = { site_id: url ? new URL(url).hostname : '', url: url || './' };
  // An unbound project or an experimental copy must not advance the original.
  let persistent = !!(url && project.copyOfSite !== url && globalThis.crypto?.subtle);
  let previous = session.get(project);
  if (persistent) {
    try {
      previous = await localBaseline(url);
    } catch (error) {
      console.warn('[WDDP] Using session export history', error);
      persistent = false;
    }
  }
  if (previous?.url !== url) previous = null;

  const generated = new Date();
  const now = generated.toISOString();
  const before = new Map(previous?.entries?.map(entry => [entry.id, entry]));
  const entries = [];
  const items = [];
  const changes = [];
  const current = new Set();

  for (const post of feed.items) {
    const item = catalogItem(post, site.language);
    if (!item.id || current.has(item.id)) throw new Error('معرّف منشور مفقود أو مكرّر في الفهرس العام.');
    current.add(item.id);
    const last = before.get(item.id);
    const digest = await fingerprint(item);
    const changed = last?.digest !== digest;
    item.modified_at = changed ? now : last.modified_at;
    entries.push({ id: item.id, digest, modified_at: item.modified_at });
    if (changed) {
      changes.push({ action: last ? 'update' : 'add', id: item.id, data: item });
    }
    items.push(item);
  }
  // A removal only contains the former public key. Never repeat the old data.
  for (const id of before.keys()) {
    if (!current.has(id)) changes.push({ action: 'remove', id });
  }

  // Applying changes to a Map retains surviving keys and appends new ones.
  // Supply an explicit order only when this would differ from the public sort.
  const implicit = [...before.keys()].filter(id => current.has(id));
  for (const id of current) if (!before.has(id)) implicit.push(id);
  const reordered = items.some((item, index) => implicit[index] !== item.id);
  const revision = !previous || changes.length || reordered ? newRevision() : previous.revision;
  const catalog = {
    catalog_version: VERSION, ...identity, revision, generated_at: now,
    total_items: items.length, batch_size: 100, items
  };
  const delta = {
    changes_version: VERSION, ...identity,
    from_revision: previous?.revision || null, to_revision: revision,
    from_generated_at: previous?.generated_at || null, to_generated_at: now,
    changes, ...(reordered ? { order: [...current] } : {})
  };
  const manifest = {
    wddp_version: VERSION,
    wddp_version_supported: [VERSION],
    ...identity,
    name: { [site.language]: site.name },
    language: site.language,
    dir: site.direction,
    generator: { name: 'Webby', version: project.webbyVersion || '0.1.0', min_compatible: '0.1.0' },
    generated_at: now,
    generated_at_unix: Math.floor(generated.getTime() / 1000),
    revision,
    capabilities: {
      catalog: { enabled: true, total_items: items.length, batch_size: 100 },
      navigation: { enabled: true, home_fragment: true, publisher: true, site_filters: true },
      search: { enabled: false },
      changes: { enabled: true, history_depth: 1, auto_generated: true },
      incremental: { enabled: true, strategy: 'client-side' }
    },
    endpoints: {
      feed: 'webby-feed.json', catalog: 'wddp/catalog.json', changes: 'wddp/changes.json',
      search: null, sitemap: url ? 'sitemap.xml' : null, icon: 'assets/icon-192.png'
    },
    // The exporter cannot assert the host's CORS policy or license the author's work.
    access: { cors: null, auth_required: false, rate_limit: null, license: null },
    discovery: map.discovery,
    bundle: { ...map.bundle, feeds: [] }
  };

  return {
    manifest, catalog, delta,
    // Called only after ZIP generation and the download request succeed.
    async remember() {
      const snapshot = { url, revision, generated_at: now, entries };
      session.set(project, snapshot);
      if (persistent) {
        try {
          await localBaseline(url, snapshot);
        } catch (error) {
          console.warn('[WDDP] Could not persist export history', error);
        }
      }
    }
  };
}
