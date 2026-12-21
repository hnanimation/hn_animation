import { BUILDER_RELEASE, compareRelease } from '../core/schema.js';
import { getAllMedia, getAssetPath, getMedia } from '../core/media.js';
import { postBlocks } from '../core/project-serializer.js';
import { ANNOUNCEMENT, mapLinks } from '../core/site-map.js';
import { buildFolderFiles, publicationTarget, GITLAB_PAGES } from '../exporter/zip-exporter.js';
import { onlineFolder, setPendingBuild, workspaceOf } from './workspace.js';
import { pendingBuild, firstPlan, writeFirstBuild, processFiles } from './first-build.js';
import { siteAddress } from './handle-store.js';
import { fileExists, getFolder, readFileText, writeFile } from './file-system-access.js';
import { inspectFolder, projectFolder, sameContents, verifyProjectSource } from './project-io.js';

// Only consume data from the destination. Never import or execute its code.
export async function readDestination(dir) {
  const found = await inspectFolder(dir);
  if (found.kind !== 'publication') {
    throw new Error(found.kind === 'mixed'
      ? 'يحتوي هذا الموقع على ملفات تحرير خاصة. احفظ نسخة تحرير مستقلة وافصلها عن مجلد النشر أولاً.'
      : 'هذا مشروع التحرير. اختر مجلد النشر الذي يحتوي على index.html وwebby-config.json أو المجلد الأب لـ public في GitLab.');
  }
  const { root, handle, nested } = found;
  if (!await fileExists(root, 'index.html') || !await fileExists(root, 'webby-config.json') ||
      !await fileExists(root, 'webby-feed.json') || await getFolder(root, 'media')) {
    throw new Error('المجلد العام غير مكتمل أو يضم وسائط مشروع خاصة. اختر نسخة نشر Webby منفصلة.');
  }
  const raw = await readFileText(root, 'webby-config.json');
  let config, feed;
  try {
    config = JSON.parse(raw);
    feed = JSON.parse(await readFileText(root, 'webby-feed.json'));
  } catch { throw new Error('تعذّرت قراءة إعدادات النشر أو الخلاصة في المجلد المختار.'); }
  if (config?.version !== 1 || !Array.isArray(feed?.items) || feed.generator !== 'Webby') {
    throw new Error('تنسيق النشر غير مدعوم. لم يتغيّر المجلد.');
  }
  const address = siteAddress(config.site_url);
  if (!address || siteAddress(feed.site?.url) !== address) {
    throw new Error('تعذّرت مطابقة عنوان الموقع بين الإعدادات والخلاصة. لم يتغيّر المجلد.');
  }
  if (await fileExists(root, 'wddp.json')) {
    const manifest = JSON.parse(await readFileText(root, 'wddp.json'));
    if (siteAddress(manifest.url) !== address) throw new Error('عنوان WDDP مختلف عن عنوان الموقع.');
  }
  const version = config.builder_release;
  if (compareRelease(version) > 0) throw new Error('الموقع يستخدم Webby ' + version + '، وهو أحدث من هذه الأداة. لن يُستبدل بإصدار أقدم.');
  const references = new Set();
  for (const item of feed.items) {
    for (const ref of [item, ...(Array.isArray(item?.media) ? item.media : [])]) {
      for (const link of [ref?.url, ref?.imageUrl, ref?.thumbnail, ref?.poster]) {
        if (typeof link !== 'string') continue;
        try {
          const absolute = new URL(link, address).href;
          if (absolute.startsWith(address)) references.add(absolute.slice(address.length));
        } catch { /* An invalid reference cannot establish ownership. */ }
      }
    }
  }
  return { handle, root, nested, address, version, raw, config, references, count: feed.items.length,
    label: handle.name + (nested ? '/public' : '') };
}

// A failed first build may leave empty directories. File contents or unrelated
// repositories inside a subdirectory must never be mistaken for a blank site.
async function requireEmpty(dir, top = true) {
  for await (const [name, entry] of dir.entries()) {
    if (top && name === '.git') continue;
    if (entry.kind === 'file') {
      throw new Error('يحتوي مجلد Online على ملفات لم يتعرّف عليها Webby كنسخة نشر مكتملة. لا ترفعها أو تحذفها. إذا انقطع أول تجهيز، احتفظ بالمجلد باسم آخر خارج المشروع، ثم اختر «حفظ أونلاين للنشر» مجددًا. سيُنشئ Webby مجلد Online جديدًا.');
    }
    await requireEmpty(entry, false);
  }
}

export async function workspaceDestination(project, hosting) {
  const ws = workspaceOf(project);
  const handle = await onlineFolder(ws, true);
  const { address, suggested } = publicationTarget(project.meta);
  // Even a zero-byte config can exist if the browser closed during the last
  // write. A pending private record takes precedence over that public marker.
  if (ws.info.pendingBuild && (ws.info.pendingBuild.address === address || !(await handle.keys().next()).done)) {
    const pending = pendingBuild(project, address);
    const nested = pending.hosting === 'gitlab';
    return { initial: true, pending, hosting: pending.hosting, address, handle, root: handle, nested,
      label: handle.name + (nested ? '/public' : ''), count: 0, config: {} };
  }
  const nested = await getFolder(handle, 'public');
  if (await fileExists(handle, 'webby-config.json') || (nested && await fileExists(nested, 'webby-config.json'))) {
    const target = await readDestination(handle);
    checkDestination(project, target);
    if (target.config.site_revision > project.siteRevision) {
      throw new Error('نسخة النشر أحدث من نسخة التحرير. افتح المشروع الأحدث قبل التحديث.');
    }
    return target;
  }
  await requireEmpty(handle);
  hosting ||= ws.info.publication?.hosting || suggested;
  if (!['static', 'github', 'gitlab'].includes(hosting)) throw new Error('اختر صيغة نشر معروفة.');
  return { initial: true, hosting, address, handle, root: handle, nested: hosting === 'gitlab',
    label: handle.name + (hosting === 'gitlab' ? '/public' : ''), count: 0, config: {} };
}

export function checkDestination(project, target) {
  const { address } = publicationTarget(project.meta);
  if (!address || address !== target.address) {
    throw new Error('الموقعان مختلفان. عنوان المشروع ' + (address || 'غير محدّد') + ' وعنوان المجلد ' + target.address + '.');
  }
  if (project.copyOfSite === address) throw new Error('هذه نسخة تجريبية مرتبطة بالموقع الأصلي. افتح المشروع الأصلي لتحديثه أو غيّر عنوان النسخة قبل نشرها.');
}

// Pre-map projects did not record these publishing choices. Offer the actual
// site's settings only for absent fields, never override an explicit opt-out.
export function inheritedSettings(project, target) {
  checkDestination(project, target);
  const legacy = project._legacyDiscovery;
  const { config, address } = target;
  const settings = {};
  if (legacy?.map && !project.meta.publicMap?.listed && !project.meta.publicMap?.links?.length &&
      config.discovery?.listed === true) {
    settings.publicMap = { listed: true, links: [...mapLinks(config, address)] };
  }
  if (legacy?.fingerprint && !project.meta.announcementUrl && config.discovery?.fingerprint === ANNOUNCEMENT) {
    settings.announcementUrl = address;
  }
  return settings;
}

function validPath(path) {
  return typeof path === 'string' && path.split('/').every(part =>
    part && (part === '.well-known' || part === '.nojekyll' || /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(part)) &&
    !part.endsWith('.') && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part));
}

async function locate(root, path, create = false) {
  if (path !== '.gitlab-ci.yml' && !validPath(path)) throw new Error('مسار نشر غير صالح ' + path);
  const parts = path.split('/');
  const name = parts.pop();
  let dir = root;
  for (const part of parts) {
    dir = await dir.getDirectoryHandle(part, { create });
  }
  return { dir, name };
}

async function existing(root, path) {
  try {
    const { dir, name } = await locate(root, path);
    return await (await dir.getFileHandle(name)).getFile();
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

// Read the old generated inventories as JSON. Protect repository metadata,
// deployment settings, unrelated scripts, custom pages and user directories.
async function oldPaths({ root, config, references }) {
  const paths = new Set();
  const sw = await existing(root, 'service-worker.js');
  if (sw) {
    const text = await sw.text();
    if (text.startsWith('/* Auto-generated by Webby */')) {
      for (const [, key, value] of text.matchAll(/const (BUILDER_FILES|PRECACHE) = (\[[^;]*?\]);/g)) {
        let list;
        try { list = JSON.parse(value); } catch { continue; }
        if (!Array.isArray(list)) continue;
        for (const file of list) {
          if (typeof file !== 'string') continue;
          if (key === 'BUILDER_FILES' && /^(?:src\/.*\.js|public\/(?:assets|icons)\/.*|index\.html|style\.css|manifest\.json)$/.test(file) && validPath(file)) {
            paths.add('webby/' + file);
          }
          if (key === 'PRECACHE' && /^\.\/[\p{L}\p{N}_-]+\.html$/u.test(file)) paths.add(file.slice(2));
        }
      }
    }
  }
  // A filename prefix alone is not proof that the builder owns a file.
  const assets = new Set(Array.isArray(config.generated_assets) ? config.generated_assets : []);
  if (!config.generated_assets) {
    for (const ref of references) assets.add(ref);
    for (const { id } of getAllMedia()) {
      assets.add(getAssetPath(id));
      assets.add('assets/thumbs/asset_' + id + '.webp');
      assets.add('assets/admins/asset_' + id + '.webp');
    }
    const index = await readFileText(root, 'index.html');
    for (const [path] of index.matchAll(/assets\/(?:logo|banner)\.(?:png|jpe?g|webp)\b/gi)) assets.add(path);
  }
  for (const path of assets) {
    if (validPath(path) && /^assets\/(?:(?:thumbs\/|admins\/)?asset_[\w-]+\.[a-z0-9]+|(?:logo|banner)\.(?:png|jpg|webp|jpeg))$/i.test(path)) paths.add(path);
  }
  return paths;
}

async function separate(project, target) {
  const source = projectFolder(project);
  if (!source) return;
  for (const [a, b] of [[source, target.handle], [target.handle, source]]) {
    if (await a.isSameEntry(b) || await a.resolve(b) !== null) {
      throw new Error('يجب أن يكون مجلد النشر منفصلاً عن مجلد التحرير، وألا يحتوي أحدهما الآخر.');
    }
  }
}

export async function planUpdate(project, target, progress, source = project) {
  checkDestination(project, target);
  checkDestination(source, target);
  await separate(project, target);
  await verifyProjectSource(project);
  // Older JSON-only imports may have references without a matching media index.
  for (const section of project.sections) {
    for (const post of section.content?.items || []) {
      for (const block of postBlocks(post)) {
        for (const id of [block.mediaId, block.posterId]) {
          if (id && !getMedia(id)) throw new Error('هناك وسيط مفقود في المشروع. استعد الملف قبل تحديث الموقع. ' + id);
        }
      }
    }
  }
  const { files, remember } = await buildFolderFiles(source, progress);
  const { root } = target;
  if ((target.hosting || publicationTarget(project.meta).suggested) === 'github' &&
      (target.initial || !await fileExists(root, '.nojekyll'))) {
    files.set('.nojekyll', new Blob([]));
  }
  const names = new Set();
  for (const path of files.keys()) {
    const key = path.toLowerCase();
    if (names.has(key) || !validPath(path) || /^(?:media\/|webby-project\.json$)/i.test(path)) {
      throw new Error('اسم ملف نشر غير صالح أو مكرر ' + path);
    }
    names.add(key);
  }
  const feed = JSON.parse(await files.get('webby-feed.json').text());
  const base = { project, target, count: feed.items.length, release: BUILDER_RELEASE, remember };
  if (target.initial) {
    // Compare, verify and journal the real on-disk paths, including GitLab's
    // public/ prefix and the separate deployment file.
    const output = target.nested ? new Map([['.gitlab-ci.yml', new Blob([GITLAB_PAGES])]]) : files;
    if (target.nested) for (const [path, blob] of files) output.set('public/' + path, blob);
    return { ...base, ...await firstPlan(project, target, output, progress) };
  }
  const known = await oldPaths(target);
  const candidates = Array.from(files, ([path, next]) => ({ path, next }));
  const removed = [];
  let kept = 0, index = 0;
  await processFiles(candidates, async step => {
    const { path, next } = step;
    const old = await existing(root, path);
    if (old && await sameContents(old, next)) {
      if (path.startsWith('assets/')) kept++;
      step.unchanged = true;
    } else if (old && /^assets\/asset_/.test(path)) {
      throw new Error('المجلد يحتوي على وسيط مختلف بالمعرّف نفسه. راجع المشروع قبل التحديث. ' + path);
    } else if (old && path.endsWith('.html') && !path.startsWith('webby/') && path !== 'index.html' && !known.has(path)) {
      throw new Error('توجد صفحة بالاسم نفسه خارج قائمة صفحات Webby. راجعها قبل التحديث. ' + path);
    }
    step.old = old;
    progress?.({ phase: 'مقارنة ملفات الموقع…', current: ++index, total: files.size });
  });
  const changes = candidates.filter(step => !step.unchanged);
  for (const path of known) {
    if (names.has(path.toLowerCase())) continue;
    const old = await existing(root, path);
    if (old) removed.push({ path, old });
  }
  // The version marker is the last file committed.
  const marker = changes.find(change => change.path === 'webby-config.json');
  const steps = [...changes.filter(change => change !== marker), ...removed];
  if (marker) steps.push(marker);
  return { ...base, steps, kept, removed: removed.map(row => row.path) };
}

async function verifyOld(root, { path, old }) {
  const file = await existing(root, path);
  if (!!file !== !!old || (file && (old.size !== file.size || old.lastModified !== file.lastModified))) {
    throw new Error('تغيّر ملف على القرص أثناء الإعداد. أعد التحديث. ' + path);
  }
}

async function writeStep(root, path, value) {
  const { dir, name } = await locate(root, path, !!value);
  if (value) await writeFile(dir, name, value);
  else await dir.removeEntry(name);
}

export async function applyUpdate(plan, progress) {
  if (workspaceOf(plan.project) && globalThis.navigator?.locks) {
    return navigator.locks.request('webby-build-' + plan.project.workspaceId, { ifAvailable: true }, lock => {
      if (!lock) throw new Error('يجري تجهيز هذا الموقع في نافذة أخرى.');
      return commitUpdate(plan, progress);
    });
  }
  return commitUpdate(plan, progress);
}

async function commitUpdate(plan, progress) {
  const { target, project, steps } = plan;
  const { root } = target;
  if (!target.initial) {
    const fresh = await readDestination(target.handle);
    if (fresh.raw !== target.raw || !await root.isSameEntry(fresh.root)) throw new Error('تغيّرت وجهة النشر. أعد اختيارها.');
  }
  const ws = workspaceOf(project);
  if (ws && !await target.handle.isSameEntry(await onlineFolder(ws))) {
    throw new Error('اختر مجلد النشر التابع لهذا المشروع.');
  }
  await verifyProjectSource(project);
  const undo = [];
  // Browser file handles are live. Capture independent copies before overwriting
  // or removing anything. No unchanged video is copied into this journal.
  for (const step of steps) {
    if (!plan.first || step.old) await verifyOld(root, step);
    if (step.old) step.backup = new Blob([await step.old.arrayBuffer()]);
  }
  async function write(step) {
    const { path, next } = step;
    await verifyOld(root, step);
    undo.push(step);
    await writeStep(root, path, next);
    if (plan.first && path !== plan.first.marker) return;
    const written = await existing(root, path);
    if (next ? !written || !await sameContents(written, next) : written) {
      throw new Error('تعذّر التحقق من ملف ' + path);
    }
  }
  try {
    if (plan.first) await writeFirstBuild(plan, write, progress);
    else {
      const marker = steps.find(s => s.path === 'webby-config.json');
      let done = 0;
      async function publish(step) {
        await write(step);
        progress?.({ phase: 'تحديث ملفات الموقع…', current: ++done, total: steps.length });
      }
      // No removals or version change until every replacement was verified.
      await processFiles(steps.filter(s => s.next && s !== marker), publish);
      for (const step of steps) if (!step.next) await publish(step);
      if (marker) await publish(marker);
    }
  } catch (error) {
    const failed = [];
    for (const step of undo.reverse()) {
      try {
        const file = await existing(root, step.path);
        if (step.backup && file && await sameContents(file, step.backup)) continue;
        if (!step.backup && !file) continue;
        // Do not replace changes made by another editor during rollback.
        if (file && file.size && (!step.next || !await sameContents(file, step.next))) {
          failed.push(step.path);
          continue;
        }
        await writeStep(root, step.path, step.backup);
        const restored = await existing(root, step.path);
        if (step.backup ? !restored || !await sameContents(restored, step.backup) : restored) failed.push(step.path);
      } catch { failed.push(step.path); }
    }
    if (!failed.length && plan.first && ws.info.pendingBuild === plan.first.journal) {
      try { await setPendingBuild(ws, target.pending); }
      catch { failed.push('webby-workspace.json'); }
    }
    const status = failed.length ? 'لم تكتمل الاستعادة. راجع الملفات قبل الرفع ' + failed.join('، ') :
      'تم التراجع عن تغييرات الملفات.';
    throw new Error(error.message + ' ' + status);
  }
  await plan.remember();
}
