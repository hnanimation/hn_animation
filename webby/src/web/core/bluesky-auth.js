// src/web/core/bluesky-auth.js
// Bluesky authentication via App Password.
// Stores session in localStorage (local-only, never sent to any server).

const STORAGE_KEY = 'webby_bluesky_auth_v1';
const PDS_URL = 'https://bsky.social';
const SESSION_TTL = 2 * 60 * 60 * 1000; // ساعتان (رموز Bluesky قصيرة العمر)

let session = null;
let sessionExpiry = 0;

/* =========================================================
   Load / Save
   ========================================================= */

function loadStored() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function saveStored(data) {
  try {
    if (data) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch { /* ignore */ }
}

/* =========================================================
   Public API
   ========================================================= */

/**
 * Check if user has stored credentials (handle + app password).
 */
export function hasStoredCredentials() {
  const stored = loadStored();
  return Boolean(stored?.identifier && stored?.appPassword);
}

/**
 * Get stored identifier (handle) — no password.
 */
export function getStoredIdentifier() {
  const stored = loadStored();
  return stored?.identifier || '';
}

/**
 * Save credentials. Call login() afterwards.
 */
export function saveCredentials(identifier, appPassword) {
  saveStored({
    identifier: String(identifier || '').trim(),
    appPassword: String(appPassword || '').trim(),
    savedAt: Date.now(),
  });
  // Reset current session
  session = null;
  sessionExpiry = 0;
}

/**
 * Clear all stored credentials.
 */
export function clearCredentials() {
  saveStored(null);
  session = null;
  sessionExpiry = 0;
}

/**
 * Authenticate with stored credentials.
 * Returns { accessJwt, refreshJwt, did, handle } or null.
 */
export async function login(signal) {
  const stored = loadStored();
  if (!stored?.identifier || !stored?.appPassword) return null;

  try {
    const res = await fetch(
      `${PDS_URL}/xrpc/com.atproto.server.createSession`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: stored.identifier,
          password: stored.appPassword,
        }),
        signal,
      }
    );

    if (!res.ok) {
      console.warn('[bluesky-auth] login failed:', res.status);
      return null;
    }

    const data = await res.json();
    session = {
      accessJwt: data.accessJwt,
      refreshJwt: data.refreshJwt,
      did: data.did,
      handle: data.handle,
    };
    sessionExpiry = Date.now() + SESSION_TTL;

    console.log(`%c[bluesky-auth] logged in as ${data.handle}`,
                'color:#4caf50');
    return session;
  } catch (err) {
    if (err.name === 'AbortError') return null;
    console.warn('[bluesky-auth] login error:', err.message);
    return null;
  }
}

/**
 * Get a valid session (reuse or login fresh).
 */
export async function getSession(signal) {
  if (session && Date.now() < sessionExpiry) return session;
  return await login(signal);
}

/**
 * Refresh session via refreshJwt.
 */
async function refreshSession(signal) {
  const stored = loadStored();
  if (!stored) return null;

  if (!session?.refreshJwt) {
    return await login(signal);
  }

  try {
    const res = await fetch(
      `${PDS_URL}/xrpc/com.atproto.server.refreshSession`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.refreshJwt}`,
        },
        signal,
      }
    );

    if (!res.ok) {
      session = null;
      return await login(signal);
    }

    const data = await res.json();
    session = {
      accessJwt: data.accessJwt,
      refreshJwt: data.refreshJwt,
      did: data.did,
      handle: data.handle,
    };
    sessionExpiry = Date.now() + SESSION_TTL;
    return session;
  } catch {
    session = null;
    return await login(signal);
  }
}

/**
 * Fetch with authentication. Auto-refreshes on 401.
 */
export async function authedFetch(url, options = {}) {
  let sess = await getSession(options.signal);
  if (!sess) return null;

  const doFetch = (jwt) => fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      'Authorization': `Bearer ${jwt}`,
    },
  });

  let res = await doFetch(sess.accessJwt);

  // 401 → refresh once
  if (res.status === 401) {
    sess = await refreshSession(options.signal);
    if (!sess) return null;
    res = await doFetch(sess.accessJwt);
  }

  return res;
}

/**
 * Test credentials without saving.
 */
export async function testCredentials(identifier, appPassword) {
  try {
    const res = await fetch(
      `${PDS_URL}/xrpc/com.atproto.server.createSession`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password: appPassword }),
      }
    );

    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }

    const data = await res.json();
    return { ok: true, handle: data.handle };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}