// Only use the result of the guarded, complete WDDP reader for a baseline.
// The source record supplies the publication URL (including the hosting path).
// Within that namespace a post is identified by id, a publisher by its local key.
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const label = text => (text || '').trim().normalize('NFC').slice(0, 120);
const encoder = new TextEncoder();

function attribution(item) {
  const name = label(item.creator);
  const id = item.creator_id;
  // Older exports had only a display name. Such groups never span sites.
  if (typeof id === 'string' && idPattern.test(id)) return ['id:' + id, name];
  return [name ? 'name:' + name : 'unknown', name];
}

function publisherGroups(items) {
  const publishers = [], slots = new Map();
  const authors = items.map(item => {
    const [key, name] = attribution(item);
    if (!slots.has(key)) {
      slots.set(key, publishers.length);
      publishers.push([key, name]);
    }
    return slots.get(key);
  });
  return { publishers, authors };
}

// A preview can still filter its own cards without becoming a baseline.
export function previewLookup(address, items) {
  const { publishers, authors } = publisherGroups(items);
  return postLookup(address, { publishers, posts: items.map((item, i) => [item.id, authors[i]]), removed: 0 });
}

// Stable field order; ignore transport keys and the position in a catalog.
// Keep a comparison digest instead of copying content or attachment URLs.
async function signature(item) {
  const bytes = encoder.encode(JSON.stringify([
    item.type, item.title, item.description, item.tags, item.section, item.language,
    item.url, item.page, item.published_at, item.modified_at, item.creator,
    item.image, item.thumbnail, item.block_order,
    item.media?.map(m => [m.type, m.url, m.mimeType, m.poster, m.thumbnail, m.alt])
  ]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return btoa(String.fromCharCode(...new Uint8Array(hash, 0, 16))).slice(0, 22);
}

export async function preparePostIndex(result, signal) {
  if (!['catalog', 'changes', 'unchanged'].includes(result.source) ||
      result.items?.length !== result.manifest.capabilities.catalog.total_items) return null;
  const { publishers, authors } = publisherGroups(result.items);
  const posts = [];
  // Bound simultaneous digests, especially on a phone with a large catalog.
  for (let start = 0; start < result.items.length; start += 64) {
    signal?.throwIfAborted();
    const batch = result.items.slice(start, start + 64);
    const signatures = await Promise.all(batch.map(signature));
    batch.forEach((item, i) => posts.push([item.id, authors[start + i], signatures[i], '']));
  }
  signal?.throwIfAborted();
  return { version: 1, revision: result.revision || result.manifest.generated_at,
    generated: result.manifest.generated_at, publishers, posts, removed: 0 };
}

// Finish synchronously inside the source transaction. A first read establishes
// the baseline; a repeat of the same revision retains the last change markers.
export function comparePosts(previous, next) {
  if (!previous) return next;
  const old = new Map(previous.posts.map(row => [row[0], row]));
  let changed = false;
  for (const row of next.posts) {
    const prior = old.get(row[0]);
    if (!prior) row[3] = '+';
    else if (row[2] !== prior[2] ||
        previous.publishers[prior[1]][0] !== next.publishers[row[1]][0]) row[3] = '~';
    if (row[3]) changed = true;
    old.delete(row[0]);
  }
  // The previous public entry may have been hidden or deleted. Retain no
  // title, author, URL or ID of a withdrawn entry in the new index.
  next.removed = old.size;
  if (!changed && !old.size && previous.revision === next.revision) {
    return previous.generated === next.generated ? previous : { ...previous, generated: next.generated };
  }
  return next;
}

// A local file may have been modified by another application. Project only
// recognized fields; a bad optional baseline must not hide the source itself.
export function readPostIndex(data) {
  if (data?.version !== 1 || typeof data.revision !== 'string' || !data.revision ||
      data.revision.length > 128 || typeof data.generated !== 'string' ||
      !Number.isFinite(Date.parse(data.generated)) || data.generated.length > 128 ||
      !Array.isArray(data.posts) || data.posts.length > 10000 ||
      !Array.isArray(data.publishers) || data.publishers.length > data.posts.length ||
      !Number.isInteger(data.removed) || data.removed < 0 || data.removed > 10000) return null;
  const keys = new Set(), ids = new Set(), used = new Set();
  const publishers = [], posts = [];
  for (const entry of data.publishers) {
    if (!Array.isArray(entry)) return null;
    const [key, name] = entry;
    if (typeof name !== 'string' || name.length > 120 || typeof key !== 'string' || keys.has(key) ||
        !(key === 'unknown' && !name || key === 'name:' + name && name ||
          key.startsWith('id:') && idPattern.test(key.slice(3)))) return null;
    keys.add(key);
    publishers.push([key, name]);
  }
  for (const row of data.posts) {
    if (!Array.isArray(row)) return null;
    const [id, slot, digest, flag] = row;
    if (typeof id !== 'string' || !idPattern.test(id) || ids.has(id) ||
        !Number.isInteger(slot) || !publishers[slot] || typeof digest !== 'string' ||
        !/^[A-Za-z0-9+/]{22}$/.test(digest) || !['', '+', '~'].includes(flag)) return null;
    used.add(slot);
    ids.add(id);
    posts.push([id, slot, digest, flag]);
  }
  if (used.size !== publishers.length) return null;
  return { version: 1, revision: data.revision, generated: data.generated,
    publishers, posts, removed: data.removed };
}

// Indexes are scoped to the site even when two deployments share a host.
// Build lookup maps on demand, never for all sites while browsing a feed.
export function postLookup(address, index) {
  const posts = new Map(), publishers = new Map(), added = new Set(), updated = new Set();
  for (const [key, name] of index.publishers) {
    publishers.set(key, { address, key, name, ids: [] });
  }
  for (const [id, slot, , flag] of index.posts) {
    const [publisher] = index.publishers[slot];
    publishers.get(publisher).ids.push(id);
    posts.set(id, { address, id, publisher });
    if (flag === '+') added.add(id);
    if (flag === '~') updated.add(id);
  }
  return { address, revision: index.revision, posts, publishers, added, updated, removed: index.removed };
}
