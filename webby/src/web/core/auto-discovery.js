// The reader owns the schedule for this publication on this device. Only
// timestamps and batch numbers are stored here. The mini index owns all URLs.
import { readPersonalData } from '../../core/user-data.js';
import { discoverMap } from './site-discovery.js';
import { discoverAnnouncements } from './site-announcements.js';
import { listSources, isDiscovery } from './source-directory.js';

const MINUTE = 60000;
const INTERVAL = 6 * 60 * MINUTE;
const RETRY = 15 * MINUTE;
const LIMIT = 4;
const scope = 'webby.auto.v1:' + new URL('../../../', import.meta.url).pathname;
export const autoPreference = scope + ':disabled';
export const autoSchedule = scope + ':schedule';

export function automaticEnabled() {
  try { return localStorage.getItem(autoPreference) !== '1'; }
  catch { return false; }
}

export function setAutomatic(enabled) {
  if (enabled) {
    localStorage.removeItem(autoSchedule);
    localStorage.removeItem(autoPreference);
  } else localStorage.setItem(autoPreference, '1');
}

function allowed() {
  if (!automaticEnabled() || document.hidden || navigator.onLine === false ||
      navigator.connection?.saveData || ['slow-2g', '2g'].includes(navigator.connection?.effectiveType)) return false;
  try { return readPersonalData().source_filters?.webby !== false; }
  catch { return false; }
}

function schedule() {
  try {
    const value = JSON.parse(localStorage.getItem(autoSchedule));
    if (Number.isSafeInteger(value?.round) && value.round >= 0 &&
        Number.isFinite(value.next) && value.next <= Date.now() + INTERVAL) return value;
  } catch {}
  return { round: 0, next: 0 };
}

export function discoveryDue() {
  return allowed() && schedule().next <= Date.now();
}

// A click on either manual discovery button takes priority over background work.
export function manualDiscovery() {
  try {
    localStorage.setItem(autoSchedule, JSON.stringify({ round: schedule().round, next: Date.now() + INTERVAL }));
  } catch { /* Do not prevent an explicit request. */ }
}

function feeds(rows, here) {
  return new Set(rows.filter(row => row.address !== here && row.via?.some(isDiscovery) &&
    !row.disabled && !row.blocked && !row.review && row.methods.feed && !row.methods.feed.reason
  ).map(row => row.address));
}

async function scan(here, rows, signal, progress) {
  const before = feeds(rows, here);
  const { round } = schedule();
  // Reserve the interval before any network request, including without Web Locks.
  const reservation = JSON.stringify({ round, next: Date.now() + RETRY });
  localStorage.setItem(autoSchedule, reservation);
  const checked = new Set();
  function sample(candidates, limit = LIMIT) {
    const pool = candidates.filter(url => url !== here && !checked.has(url) && !before.has(url));
    if (!pool.length) return [];
    const offset = (before.size ? Math.floor(round / 2) : round) % pool.length;
    const batch = pool.slice(offset).concat(pool.slice(0, offset)).slice(0, limit - checked.size);
    for (const url of batch) checked.add(url);
    return batch;
  }

  let after = before;
  let failed = false;
  // On a cold start try direct neighbors first. Later openings alternate
  // channels so a non-empty map cannot indefinitely hide new announcements.
  if (!before.size || round % 2 === 0) {
    progress('map');
    try {
      const result = await discoverMap(here, { signal, sample: links => sample(links, 2) });
      signal.throwIfAborted();
      after = feeds(await listSources(here, true), here);
      failed = result.failed > 0;
    } catch (error) {
      signal.throwIfAborted();
      if (['blocked', 'disabled', 'review', 'isolated', 'confirmation', 'private',
           'conditional', 'index_folder', 'storage'].includes(error.code)) throw error;
      failed = true;
    }
  }

  signal.throwIfAborted();
  if ((!after.size || (round % 2 === 1 && before.size)) && checked.size < LIMIT && allowed()) {
    progress('announcements');
    try {
      const result = await discoverAnnouncements({ signal, sample });
      signal.throwIfAborted();
      after = feeds(await listSources(here, true), here);
      failed = result.failed > 0 || result.incomplete || result.unavailable.length > 0;
    } catch (error) {
      signal.throwIfAborted();
      if (error.code !== 'indexes') throw error;
      failed = true;
    }
  }
  signal.throwIfAborted();
  const added = [...after].some(address => !before.has(address));
  const removed = [...before].some(address => !after.has(address));
  const changed = removed || added;
  const delay = after.size ? INTERVAL : failed ? RETRY : 60 * MINUTE;
  if (localStorage.getItem(autoSchedule) === reservation) {
    localStorage.setItem(autoSchedule, JSON.stringify({ round: round + 1, next: Date.now() + delay, changed, removed }));
  }
  return { added, removed, failed, empty: !after.size };
}

export async function autoDiscover(here, rows, signal, progress) {
  const run = () => {
    signal.throwIfAborted();
    if (discoveryDue()) return scan(here, rows, signal, progress);
  };
  return navigator.locks
    ? navigator.locks.request(scope, { ifAvailable: true }, lock => lock ? run() : null)
    : run();
}
