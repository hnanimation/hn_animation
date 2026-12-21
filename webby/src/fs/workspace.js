import { compareRelease } from '../core/schema.js';
import { fileExists, getFolder, getOrCreateFolder, readFileText, writeFile } from './file-system-access.js';
import { loadWorkspace, rememberWorkspace } from './handle-store.js';

export const WORKSPACE = 'webby-workspace.json';
export const OFFLINE = 'Offline - للتحرير';
export const ONLINE = 'Online - للنشر';
const links = new WeakMap();

export function workspaceOf(project) {
  return links.get(project);
}

export function workspaceName(name) {
  const label = String(name || '').replace(/[^\p{L}\p{M}\p{N} _.-]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '');
  return 'Webby - ' + (label || 'مشروع');
}

async function checkPrivateRoot(dir) {
  for await (const [name] of dir.entries()) {
    if (/^(?:\.git|\.gitlab-ci\.yml|index\.html|webby-(?:project|config|feed)\.json)$/i.test(name)) {
      throw new Error('اختر مكاناً خاصاً خارج مجلدات النشر والمستودعات والمشاريع القائمة.');
    }
  }
}

// Folder names are fixed by the format. Never follow a path supplied by JSON.
export async function readWorkspace(root) {
  await checkPrivateRoot(root);
  const raw = await readFileText(root, WORKSPACE);
  let info;
  try { info = JSON.parse(raw); }
  catch { throw new Error('تعذّرت قراءة ملف ربط المجلدين. يمكنك فتح Offline مباشرةً للتحرير.'); }
  if (info?.version !== 1 || !/^[a-f0-9-]{36}$/.test(info.id) ||
      info.offline !== OFFLINE || info.online !== ONLINE || compareRelease(info.builderRelease) > 0) {
    throw new Error('تنسيق مجلد المشروع غير مدعوم. لم تتغيّر الملفات.');
  }
  const offline = await getFolder(root, OFFLINE);
  if (!offline || !await fileExists(offline, 'webby-project.json')) {
    throw new Error('لم يُعثر على مشروع التحرير داخل Offline. تحقّق من المجلد قبل المتابعة.');
  }
  return { root, offline, info, raw };
}

export async function createWorkspace(parent, name) {
  if ([OFFLINE, ONLINE].includes(parent.name) || await fileExists(parent, WORKSPACE)) {
    throw new Error('اختر مكاناً خارج مجلد المشروع الحالي.');
  }
  await checkPrivateRoot(parent);
  const root = parent.name === name ? parent : await getOrCreateFolder(parent, name);
  for await (const _ of root.keys()) return null;
  const offline = await getOrCreateFolder(root, OFFLINE);
  await getOrCreateFolder(root, ONLINE);
  const info = { version: 1, id: crypto.randomUUID(), offline: OFFLINE, online: ONLINE };
  return { root, offline, info, raw: null };
}

export async function attachWorkspace(project, handle, workspace) {
  if (!project.workspaceId) {
    if (workspace) throw new Error('ملف التحرير غير مرتبط بمجلد المشروع المختار.');
    return;
  }
  if (!workspace) {
    // Permission for a child is not permission for its parent.
    try {
      const root = await loadWorkspace(project.workspaceId);
      if (!root || await root.queryPermission({ mode: 'read' }) !== 'granted') return;
      const saved = await readWorkspace(root);
      if (saved.info.id !== project.workspaceId || !await saved.offline.isSameEntry(handle)) return;
      workspace = saved;
    } catch { return; }
  }
  if (workspace.info.id !== project.workspaceId || !await workspace.offline.isSameEntry(handle)) {
    throw new Error('مشروع التحرير لا يطابق المجلد الرئيسي. لم يتغيّر الارتباط.');
  }
  links.set(project, workspace);
  await rememberWorkspace(project.workspaceId, workspace.root).catch(() => {});
}

export async function verifyWorkspace(ws) {
  await checkPrivateRoot(ws.root);
  const current = await fileExists(ws.root, WORKSPACE) ? await readFileText(ws.root, WORKSPACE) : null;
  if (current !== ws.raw || !await ws.offline.isSameEntry(await getFolder(ws.root, OFFLINE))) {
    throw new Error('تغيّر ارتباط المجلدين على القرص. افتح المجلد الرئيسي مجدداً.');
  }
}

// The two content revisions may differ. Only a verified local build advances Online.
export async function recordWorkspace(project, ws, publication) {
  const info = { ...ws.info, name: project.meta.name, builderRelease: project.builderRelease,
    siteRevision: project.siteRevision, publication: publication ?? ws.info.publication ?? null };
  if (publication) delete info.pendingBuild;
  await writeWorkspaceInfo(ws, info);
}

// Keep recovery data outside Online. An ordinary Offline save preserves it.
export async function setPendingBuild(ws, pending) {
  const info = { ...ws.info };
  if (pending) info.pendingBuild = pending;
  else delete info.pendingBuild;
  await writeWorkspaceInfo(ws, info);
}

async function writeWorkspaceInfo(ws, info) {
  await verifyWorkspace(ws);
  const raw = JSON.stringify(info, null, 2);
  if (raw !== ws.raw) await writeFile(ws.root, WORKSPACE, raw);
  Object.assign(ws, { info, raw });
}

export async function onlineFolder(ws, create = false) {
  await verifyWorkspace(ws);
  const dir = await getFolder(ws.root, ONLINE);
  if (!dir && create) return getOrCreateFolder(ws.root, ONLINE);
  return dir;
}
