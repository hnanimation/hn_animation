import { readPersonalData, commitPersonalData, libraryKey } from './user-data.js';
import { siteRoot, scopedUrl } from '../web/safety/local-checks.js';

export const PROFILE_FILE = 'webby-personal.json';
const MAX_BYTES = 8 * 1024 * 1024;
const FORMAT = 'webby-personal';
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const unique = list => [...new Set(list)];

function check(valid) {
  if (!valid) throw new Error('ملف البصمة غير صالح أو إصداره غير مدعوم.');
}

function strings(list) {
  check(Array.isArray(list) && list.every(s => typeof s === 'string'));
  return unique(list);
}

function dictionary(data, parse) {
  check(record(data));
  return Object.fromEntries(Object.entries(data).map(([key, value]) => {
    check(key && !Object.hasOwn(Object.prototype, key) && key !== 'prototype');
    return [key, parse(value)];
  }));
}

// Project only portable fields, even when a legacy Sync import added extra data.
function entries(list) {
  check(Array.isArray(list));
  return list.map(item => {
    check(record(item));
    const out = {};
    for (const key of ['id','type','url','name','title','timestamp','added_at','query','source']) {
      if (typeof item[key] === 'string' || Number.isFinite(item[key])) out[key] = item[key];
    }
    if (out.url) {
      const url = new URL(out.url);
      check(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password);
    }
    if (['wddp-post','link'].includes(out.type) && ['text','image','video','audio'].includes(item.kind)) {
      out.kind = item.kind;
    }
    if (out.type === 'wddp-post') {
      check(typeof out.id === 'string' && /^[\w-]{1,128}$/.test(out.id));
      const site = siteRoot(out.source);
      check(site.href === out.source && scopedUrl(site, out.url).href === out.url);
    }
    if (out.type === 'wddp-publisher') {
      check(typeof item.publisher === 'string' && /^(?:id:[\w-]{1,128}|name:[\s\S]{1,120})$/.test(item.publisher));
      out.publisher = item.publisher;
    }
    if (['wddp-publisher', 'wddp-post'].includes(out.type) && typeof item.creator === 'string') {
      out.creator = item.creator.slice(0, 120);
    }
    if (out.type === 'wddp' || out.type === 'wddp-publisher') {
      check(typeof out.url === 'string' && siteRoot(out.url).href === out.url);
      if (item.directDescriptor === true) out.directDescriptor = true;
    }
    check(out.url || out.id != null || out.query);
    return out;
  });
}

function portable(data) {
  check(record(data) && record(data.preferences));
  const preferences = {};
  for (const name of ['language','theme','preview_size','last_web_query']) {
    if (typeof data.preferences[name] === 'string') preferences[name] = data.preferences[name];
  }
  return {
    preferences,
    bookmarks: entries(data.bookmarks),
    subscriptions: entries(data.subscriptions),
    communities: entries(data.communities),
    history: entries(data.history),
    blocked_sources: strings(data.blocked_sources),
    search_history: strings(data.search_history),
    search_history_web: strings(data.search_history_web),
    seen_items: strings(data.seen_items),
    seen_by_source: dictionary(data.seen_by_source, strings),
    source_filters: dictionary(data.source_filters, enabled => {
      check(typeof enabled === 'boolean');
      return enabled;
    })
  };
}

export function makeProfile(from, to, transferId) {
  const profile = { format: FORMAT, version: 1, from, to, transferId,
    savedAt: new Date().toISOString(), data: portable(readPersonalData()) };
  const blob = new Blob([JSON.stringify(profile)], { type: 'application/json' });
  if (blob.size > MAX_BYTES) throw new Error('يتجاوز حجم البصمة 8 ميغابايت.');
  return blob;
}

export async function readProfile(file, home) {
  check(file.size > 0 && file.size <= MAX_BYTES);
  let profile;
  try { profile = JSON.parse(await file.text()); } catch {}
  check(profile?.format === FORMAT && profile.version === 1 &&
    typeof profile.from === 'string' && profile.from && home.address(profile.from) === profile.from &&
    typeof profile.to === 'string' && home.address(profile.to) === profile.to &&
    typeof profile.savedAt === 'string' && Number.isFinite(Date.parse(profile.savedAt)));
  const transferId = typeof profile.transferId === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(profile.transferId) ? profile.transferId : null;
  return { from: profile.from, to: profile.to, transferId, savedAt: profile.savedAt, data: portable(profile.data) };
}

function combine(current, incoming, key) {
  const result = new Map(current.map(item => [key(item), item]));
  for (const item of incoming) {
    const id = key(item);
    if (!result.has(id)) result.set(id, item);
  }
  return [...result.values()];
}

export function restoreProfile(profile, home) {
  if (profile.to && profile.to !== home.here) throw new Error('هذه البصمة مخصّصة لموقع آخر.');
  const incoming = profile.data;
  // Re-read after confirmation so changes in another tab survive the dialog.
  commitPersonalData((current, historyLimit, seenLimit) => {
    const existing = portable(current);
    const result = { ...current,
      preferences: { ...current.preferences, ...incoming.preferences },
      source_filters: { ...incoming.source_filters, ...current.source_filters },
      blocked_sources: unique([...existing.blocked_sources, ...incoming.blocked_sources]),
      seen_items: unique([...existing.seen_items, ...incoming.seen_items]).slice(-seenLimit),
      seen_by_source: { ...existing.seen_by_source }
    };
    for (const name of ['bookmarks','subscriptions','communities']) {
      result[name] = combine(current[name], incoming[name], libraryKey);
    }
    for (const name of ['search_history','search_history_web']) {
      result[name] = unique([...incoming[name], ...existing[name]]).slice(0, historyLimit);
    }
    for (const [name, ids] of Object.entries(incoming.seen_by_source)) {
      result.seen_by_source[name] = unique([...(existing.seen_by_source[name] || []), ...ids]).slice(-2000);
    }
    result.history = combine(current.history, incoming.history, item =>
      JSON.stringify([item.timestamp, item.id, item.url, item.query]))
      .sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0, 1000);
    return result;
  }, () => home.save(home.here));
}
