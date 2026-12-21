// WDDP 0.1 source boundaries. A valid response identifies a publication,
// never the person who owns it. No DNS, reputation or credential lookups.
export class SourceError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'SourceError';
    this.code = code;
    Object.assign(this, detail);
  }
}

const loopback = name => ['localhost', '127.0.0.1', '[::1]'].includes(name);
const invalidPath = path => /[\\\u0000-\u001f\u007f]|%(?:2f|5c|25(?:25|2e|2f|5c))/i.test(path);

export function siteRoot(address) {
  let site;
  try { site = new URL(address); } catch {}
  if (!site || site.username || site.password || invalidPath(site.pathname)) {
    throw new SourceError('address', 'عنوان مصدر WDDP غير صالح.');
  }
  const local = site.protocol === 'http:' && loopback(site.hostname) &&
    loopback(globalThis.location?.hostname);
  if (site.protocol !== 'https:' && !local) {
    throw new SourceError('https', 'يحتاج مصدر WDDP إلى اتصال HTTPS.');
  }
  site.search = '';
  site.hash = '';
  site.pathname = site.pathname.replace(/\/index\.html$/i, '/').replace(/\/*$/, '/');
  return site;
}

export function scopedUrl(site, path) {
  let target;
  if (typeof path === 'string' && path.trim() && !invalidPath(path)) {
    try { target = new URL(path, site); } catch {}
  }
  if (!target || target.origin !== site.origin || target.username || target.password ||
      !target.pathname.startsWith(site.pathname) || invalidPath(target.pathname)) {
    throw new SourceError('scope', 'رابط في بيانات WDDP غير صالح أو خارج نطاق الموقع المطلوب.');
  }
  return target;
}

export function checkIdentity(data, site, manifest) {
  const relative = data?.url === './' && data.site_id === '';
  if ((!relative && (data?.site_id !== site.hostname || typeof data.url !== 'string' ||
      siteRoot(data.url).href !== site.href)) ||
      (manifest && (manifest.site_id !== data.site_id || manifest.url !== data.url))) {
    throw new SourceError('identity', 'هوية المصدر أو مسار النشر لا يطابق الموقع المطلوب.');
  }
}

export function checkManifest(data, site) {
  checkIdentity(data, site);
  const { capabilities: caps, endpoints } = data;
  const total = caps?.catalog?.total_items;
  if (data.wddp_version !== '0.1' || !caps ||
      !['catalog','search','changes','incremental'].every(k => typeof caps[k]?.enabled === 'boolean') ||
      (data.revision != null && (typeof data.revision !== 'string' || !data.revision || data.revision.length > 128)) ||
      typeof data.generated_at !== 'string' || !Number.isFinite(Date.parse(data.generated_at)) ||
      !endpoints || typeof endpoints !== 'object' || Array.isArray(endpoints) ||
      (caps.catalog.enabled && !endpoints.catalog) ||
      (total != null && (!Number.isSafeInteger(total) || total < 0 || total > 10000)) ||
      (caps.changes.enabled && !endpoints.changes)) {
    throw new SourceError('manifest', 'تعريف مصدر WDDP غير مكتمل أو غير مدعوم.');
  }
  if (data.access?.auth_required) {
    throw new SourceError('private', 'يتطلّب هذا المصدر إذن وصول. يقرأ Webby هنا المصادر العامة فقط.');
  }
  for (const value of Object.values(endpoints)) {
    if (value != null) scopedUrl(site, value);
  }
  if (caps.search.endpoint != null) scopedUrl(site, caps.search.endpoint);
}

// Recognize restrictions conservatively. No credentials, billing or custom
// code from a descriptor are supported by the public readers.
function hasRequirements(value) {
  return value && (typeof value !== 'object' || Object.keys(value).length > 0);
}

export function readRequirement(manifest, method) {
  const cap = manifest.capabilities[method];
  for (const rules of [manifest, manifest.access, cap, cap?.access]) {
    if (!rules) continue;
    if (rules.paid || rules.cost || rules.price || rules.payment_required || rules.requires_payment) return 'cost';
    if (rules.auth_required || rules.api_key_required || rules.permission_required ||
        rules.requires_auth || rules.requires_account || rules.requires_permission || rules.requires_api_key ||
        hasRequirements(rules.permissions) || hasRequirements(rules.requirements)) return 'permission';
  }
  if (method === 'catalog' && cap.total_items == null) return 'count';
  return null;
}

export function requirePublicRead(manifest, method) {
  const reason = readRequirement(manifest, method);
  if (reason === 'cost' || reason === 'permission') {
    throw new SourceError('conditional', reason === 'cost'
      ? 'يعلن المصدر عن تكلفة محتملة. القراءة المجانية فقط متاحة حالياً.'
      : 'تتطلب هذه الوظيفة صلاحيات إضافية. لم تُمنح أي صلاحية.', { reason });
  }
}

// A public WDDP descriptor can declare a feed without offering a catalog.
export function requireCatalog(manifest) {
  const catalog = manifest.capabilities.catalog;
  if (!catalog.enabled) {
    throw new SourceError('catalog_unavailable', 'لا يعلن هذا الموقع عن فهرس منشورات متاح عبر WDDP.');
  }
  requirePublicRead(manifest, 'catalog');
  // Optional in a descriptor, needed to verify a complete snapshot here.
  if (catalog.total_items == null) {
    throw new SourceError('manifest', 'لم يحدّد المصدر عدد المنشورات اللازم للتحقّق من اكتمال الفهرس.');
  }
}

export function checkItems(items, total, site) {
  if (!Array.isArray(items) || items.length !== total) {
    throw new SourceError('catalog', 'فهرس WDDP غير مكتمل.');
  }
  const ids = new Set();
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id) ||
        ids.has(item.id) || item.visible === false || !(item.url || item.page) ||
        typeof item.title !== 'string' ||
        ['description','creator','section','language'].some(k => item[k] != null && typeof item[k] !== 'string') ||
        (item.tags != null && (!Array.isArray(item.tags) || item.tags.some(t => typeof t !== 'string'))) ||
        (item.media != null && !Array.isArray(item.media))) {
      throw new SourceError('catalog', 'بيانات منشور غير صالحة أو معرّف مكرّر في فهرس WDDP.');
    }
    ids.add(item.id);
    for (const key of ['url', 'page', 'image', 'imageUrl', 'thumbnail']) {
      if (item[key] != null && item[key] !== '') scopedUrl(site, item[key]);
    }
    for (const file of item.media || []) {
      if (!file || !['image','video','audio'].includes(file.type) || file.visible === false ||
          (file.mimeType && (typeof file.mimeType !== 'string' || !file.mimeType.toLowerCase().startsWith(file.type + '/')))) {
        throw new SourceError('media', 'مرفق غير صالح في فهرس WDDP.');
      }
      scopedUrl(site, file.url);
      for (const key of ['poster','thumbnail']) {
        if (file[key] != null && file[key] !== '') scopedUrl(site, file[key]);
      }
    }
  }
  return items;
}

// Bound the decoded response even if Content-Length is absent or compressed.
async function readJson(response, limit) {
  const overflow = new SourceError('size', 'تجاوز ملف WDDP حد القراءة المسموح به.');
  if (Number(response.headers.get('content-length')) > limit) {
    response.body?.cancel().catch(() => {});
    throw overflow;
  }
  if (!response.body) throw new SourceError('json', 'ملف WDDP فارغ.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw overflow;
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    reader.cancel().catch(() => {});
    if (error instanceof SourceError) throw error;
    throw new SourceError('json', 'تعذّرت قراءة بيانات WDDP.');
  } finally {
    reader.releaseLock();
  }
}

// Keep at most ten network reads active, including the time spent reading
// their bodies. An aborted queued check never starts a network request.
let active = 0;
const waiting = [];
function reserve(signal) {
  signal?.throwIfAborted();
  if (active < 10) {
    active++;
    return;
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    };
    const cancel = () => {
      waiting.splice(waiting.indexOf(start), 1);
      reject(signal.reason);
    };
    waiting.push(start);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export async function getJson(site, path, signal, descriptor = false) {
  const target = scopedUrl(site, path);
  await reserve(signal);
  try {
    return await fetchJson(target, signal, descriptor);
  } finally {
    if (waiting.length) waiting.shift()();
    else active--;
  }
}

async function fetchJson(target, signal, descriptor) {
  const stop = new AbortController();
  const cancel = () => stop.abort(signal.reason);
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => stop.abort(), 5000);
  try {
    const response = await fetch(target, {
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: stop.signal
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw new SourceError('http', 'WDDP HTTP ' + response.status, {
        status: response.status, retryAfter: response.headers.get('Retry-After'),
        quotaExhausted: response.headers.get('X-RateLimit-Remaining') === '0',
        quotaReset: response.headers.get('X-RateLimit-Reset')
      });
    }
    return await readJson(response, descriptor ? 128 * 1024 : 8 * 1024 * 1024);
  } catch (error) {
    signal?.throwIfAborted();
    if (stop.signal.aborted) throw new SourceError('timeout', 'انتهت مهلة قراءة المصدر.');
    if (error instanceof SourceError) throw error;
    throw new SourceError('network', 'تعذّر الاتصال بالمصدر أو لم تسمح الاستضافة بقراءة الملف.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
