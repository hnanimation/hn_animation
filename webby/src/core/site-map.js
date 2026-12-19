// Public discovery has a narrower scope than an explicitly entered URL.
// Only publication directories belong in a map, never a login or share URL.
export const MAX_LINKS = 12;
// Experimental public labels, not a user identifier or proof of ownership.
export const ANNOUNCEMENT = 'webby-wddp-v1';
export const ANNOUNCEMENT_TAG = 'WebbyWDDP1';

export function announcementAddress(project) {
  const link = String(project.meta?.link || '').trim();
  const url = publicAddress(/^[a-z][a-z\d+.-]*:/i.test(link) ? link : 'https://' + link);
  return url && url !== publicAddress(project.copyOfSite) ? url : '';
}

export function publicAddress(value) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (!/^https:\/\/[^/]/i.test(text) || /[\\?#@\s\u0000-\u001f\u007f]|%(?:25|2f|5c|2e|3f|23)/i.test(text) ||
      /\/\.{1,2}(?:\/|$)/.test(text)) return '';
  let url;
  try { url = new URL(text); } catch { return ''; }
  const host = url.hostname;
  if (url.port || url.username || url.password || host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host) ||
      /\.(?:localhost|local|lan|internal|home|arpa|onion|invalid)$/.test(host)) return '';
  url.pathname = url.pathname.replace(/\/index\.html$/i, '/').replace(/\/*$/, '/');
  return url.href.length <= 1024 ? url.href : '';
}

// The editable list is private project metadata. Only explicit choices
// reach the two public descriptors and the reader configuration.
export function publicationMap(project, address) {
  const settings = project.meta?.publicMap;
  const site = publicAddress(address);
  const listed = settings?.listed === true && !!site && site !== publicAddress(project.copyOfSite);
  const urls = new Set();
  if (listed && Array.isArray(settings.links)) {
    for (const [index, link] of settings.links.entries()) {
      if (typeof link === 'string' && !link.trim()) continue;
      const url = publicAddress(link);
      if (!url) throw new Error('راجع رابط الخريطة في السطر ' + (index + 1) + '. استخدم رابط HTTPS عاماً بلا معاملات أو رمز مشاركة.');
      if (url !== site) urls.add(url);
      if (urls.size > MAX_LINKS) throw new Error('اختر حتى ' + MAX_LINKS + ' موقعاً مختلفاً للخريطة العامة.');
    }
  }
  const site_urls = [...urls];
  // Legacy FQDNs identify root publications only. Never guess a parent
  // site from a link such as example.org/studio/.
  const websites = site_urls.map(url => new URL(url)).filter(url => url.pathname === '/').map(url => url.hostname);
  const discovery = { listed };
  // Changing the destination must never transfer consent to a different site.
  if (site && site === project.meta?.announcementUrl && site === announcementAddress(project)) {
    discovery.fingerprint = ANNOUNCEMENT;
  }
  return { discovery, bundle: { websites, site_urls } };
}

export function mapLinks(manifest, address) {
  const bundle = manifest.bundle;
  const legacy = bundle?.site_urls === undefined;
  const links = legacy ? bundle?.websites : bundle.site_urls;
  const result = new Set();
  if (!Array.isArray(links)) return result;
  for (const link of links.slice(0, MAX_LINKS)) {
    if (typeof link !== 'string' || (legacy && !/^[a-z0-9.-]+$/i.test(link))) continue;
    const url = publicAddress(legacy ? 'https://' + link : link);
    if (url && url !== address) result.add(url);
  }
  return result;
}
