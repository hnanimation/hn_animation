import { siteRoot, SourceError } from './local-checks.js';

const DAY = 86400000;
const DAYS = { malware: 7, social_engineering: 14, unwanted: 30, spam: 30, user_report: 30 };
let opening;

// Store only scoped decisions, never a log of ordinary visits or post data.
export async function sourceHash(address) {
  const bytes = new TextEncoder().encode(siteRoot(address).href);
  if (!globalThis.crypto?.subtle) {
    throw new SourceError('storage', 'يتطلّب فحص المصادر تشغيل Webby في سياق آمن.');
  }
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

function database() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('webby_observations', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('signals', { keyPath: ['scope','source','type'] });
        for (const name of ['scope','source','expires_at']) store.createIndex(name, name);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch(error => { opening = null; throw error; });
  }
  return opening;
}

async function transaction(mode, run) {
  try {
    const db = await database();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('signals', mode);
      tx.onabort = () => reject(tx.error);
      try {
        const result = run(tx.objectStore('signals'));
        tx.oncomplete = () => resolve(result?.());
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } catch {
    // A failed lookup must not silently bypass a previous isolation decision.
    throw new SourceError('storage', 'تعذّرت قراءة سجل السلامة المحلي أو تحديثه.');
  }
}

function prune(store, index, range, after) {
  const request = store.index(index).openKeyCursor(range);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return after?.();
    store.delete(cursor.primaryKey);
    cursor.continue();
  };
}

export async function activeSignals(address) {
  const scope = await sourceHash(address);
  const now = Date.now();
  return transaction('readwrite', store => {
    prune(store, 'expires_at', IDBKeyRange.upperBound(now));
    const entries = store.index('scope').getAll(scope);
    const lists = store.index('scope').getAll('lists');
    return () => ({
      entries: entries.result.filter(row => row.expires_at > now),
      lists: lists.result.filter(row => row.expires_at > now)
    });
  });
}

// Trusted local decisions only. The reader never treats fields in a remote
// manifest, the number of visits, or repeated reports as new evidence.
export async function setObservation(address, type, enabled = true) {
  if (!Object.hasOwn(DAYS, type)) throw new TypeError('Unknown observation type');
  const scope = await sourceHash(address);
  const now = Date.now();
  await transaction('readwrite', store => {
    if (enabled) store.put({ scope, type, source: 'local', observed_at: now, expires_at: now + DAYS[type] * DAY });
    else store.delete([scope, 'local', type]);
  });
}

export async function deferSource(address, retryAfter) {
  const scope = await sourceHash(address);
  const now = Date.now();
  const until = /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
  const expires_at = Number.isFinite(until) && until >= now ? until : now + 60000;
  await transaction('readwrite', store => {
    store.put({ scope, type: 'rate_limit', source: 'http', observed_at: now, expires_at });
  });
}

// Optional offline input from the operator, using full SHA-256 values of
// normalized Webby publication URLs. Not the Google Safe Browsing format.
// Replacing a list removes its old decisions in the same transaction.
export async function replaceLocalList(name, list) {
  if (!/^[a-z0-9_-]{1,48}$/i.test(name)) throw new TypeError('Invalid list name');
  const source = 'list:' + name;
  const rows = [];
  if (list !== null) {
    const observed_at = Date.parse(list.generated_at);
    const expires_at = observed_at + 7 * DAY;
    if (!Number.isFinite(observed_at) || observed_at > Date.now() || expires_at <= Date.now() ||
        !Array.isArray(list.entries) || list.entries.length > 100000) {
      throw new SourceError('list', 'قائمة السلامة غير صالحة أو انتهت صلاحيتها.');
    }
    rows.push({ scope: 'lists', type: 'metadata', source, observed_at, expires_at });
    for (const { sha256, type } of list.entries) {
      if (!/^[a-f0-9]{64}$/i.test(sha256) ||
          !['malware','social_engineering','unwanted','spam'].includes(type)) {
        throw new SourceError('list', 'بصمة أو نوع غير صالح في قائمة السلامة.');
      }
      rows.push({ scope: sha256.toLowerCase(), source, type, observed_at, expires_at });
    }
  }
  await transaction('readwrite', store => {
    prune(store, 'source', source, () => { for (const row of rows) store.put(row); });
  });
}
