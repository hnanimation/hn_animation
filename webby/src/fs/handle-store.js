const DB_NAME = 'webby';
const STORE = 'handles';
// لكل موقع مسار مستقل، حتى عند اشتراك عدة مواقع في اسم النطاق.
export function siteAddress(link) {
  if (!link?.trim()) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link);
    return url.origin + url.pathname.replace(/\/index\.html$/i, '/').replace(/\/*$/, '/');
  } catch {
    return '';
  }
}

const editor = new URL('./', location.href);
const embedded = editor.pathname.endsWith('/webby/');
const editorKey = 'editor:' + editor.href;
const currentSite = embedded ? new URL('../', editor).href : '';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readLink(key) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

// A moved project can leave an old address in IndexedDB. Verify its saved
// address before reassigning it. An unreadable folder still keeps its claim.
async function stillOwnsAddress(handle, site) {
  try {
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted') return true;
    const manifest = await handle.getFileHandle('webby-project.json');
    const project = JSON.parse(await (await manifest.getFile()).text());
    if (typeof project.meta?.link !== 'string') return true;
    return siteAddress(project.meta.link) === site && project.copyOfSite !== site;
  } catch {
    return true;
  }
}

export async function saveHandle(handle, link, { copy = false } = {}) {
  const site = siteAddress(link);
  const key = site && 'site:' + site;
  // حفظ نسخة أو فتحها لا ينقل الارتباط من الأصل إلى النسخة.
  if (copy) return;
  if (key) {
    const original = await readLink(key);
    if (original && !(await handle.isSameEntry(original.handle)) &&
        await stillOwnsAddress(original.handle, site)) return;
  }
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore(STORE);
      const record = { handle, site };
      if (key) store.put(record, key);
      if (!embedded) store.put(record, editorKey);
    });
  } finally {
    db.close();
  }
}

export function loadHandle() {
  // lastFolder القديم لا يبيّن لأي مشروع ينتمي المجلد.
  return readLink(embedded ? 'site:' + currentSite : editorKey);
}

export async function ensurePermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  const opts = { mode };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  if ((await handle.requestPermission(opts)) === 'granted') return true;
  return false;
}
