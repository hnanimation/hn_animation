import { serializeProject, deserializeProject } from '../core/project-serializer.js';
import { getAllMedia, replaceMedia } from '../core/media.js';
import { downloadBlob } from '../exporter/html-exporter.js';
import {
  writeFile,
  writeToHandle,
  readFileText,
  fileExists,
  getOrCreateFolder,
  getFolder,
  listFiles
} from './file-system-access.js';

const PROJECT_FILE = 'webby-project.json';
const MEDIA_FOLDER = 'media';

function safeFileName(name) {
  return (
    String(name)
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .slice(0, 40) || 'project'
  );
}

/* ============ الحفظ ============ */

export async function saveProjectAsBundle(project) {
  if (!window.JSZip) throw new Error('JSZip غير محمّل.');

  const safeName = safeFileName(project.meta?.name || 'project');
  const destination = typeof window.showSaveFilePicker === 'function'
    ? await window.showSaveFilePicker({
        suggestedName: `${safeName}.webby`,
        types: [{ description: 'Webby', accept: { 'application/zip': ['.webby'] } }]
      })
    : null;
  const zip = new window.JSZip();
  const data = serializeProject(project);
  zip.file(PROJECT_FILE, JSON.stringify(data, null, 2));

  const mediaFolder = zip.folder(MEDIA_FOLDER);
  getAllMedia().forEach((m) => {
    const entry = data.mediaIndex.find((x) => x.id === m.id);
    const filename = entry?.filename;
    if (filename) mediaFolder.file(filename, m.blob);
  });

  const blob = await zip.generateAsync({ type: 'blob' });
  if (destination) {
    await writeToHandle(destination, blob);
    return true;
  }
  downloadBlob(blob, `${safeName}.webby`);
  return false;
}

export function saveProjectAsJson(project) {
  const data = serializeProject(project);
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8'
  });
  const safeName = safeFileName(project.meta?.name || 'project');
  downloadBlob(blob, `${safeName}.json`);
}

/* ============ فتح المشروع ============ */

// نربط الملف الذي قُرئ فعلاً بالمجلد الذي يحتويه، حتى عند اختيار المجلد الأب.
const openedFolders = new WeakMap();

export function projectFolder(project) {
  return openedFolders.get(project)?.handle || null;
}

function readProject(text) {
  const project = deserializeProject(JSON.parse(text));
  if (project.sections.some(s => !s || typeof s !== 'object' ||
      (s.content.items != null && (!Array.isArray(s.content.items) ||
        s.content.items.some(item => !item || typeof item !== 'object'))))) {
    throw new Error('بيانات أحد الأقسام غير صالحة.');
  }
  for (const entry of project._mediaIndex) {
    if (!entry || !/^[\w-]+$/.test(entry.id || '') ||
        !entry.filename || /[/\\]/.test(entry.filename) ||
        !/^[a-z0-9]+$/i.test(entry.ext || entry.filename.split('.').pop())) {
      throw new Error('فهرس الوسائط غير صالح.');
    }
  }
  return project;
}

async function loadMedia(project, readBlob, { allowMissing = false, onMissing } = {}) {
  const records = [];
  const missing = [];
  for (const entry of project._mediaIndex) {
    const blob = await readBlob(entry);
    if (!blob) {
      missing.push(entry.name || entry.filename);
      continue;
    }
    if (!blob.size) throw new Error(`ملف وسائط فارغ — ${entry.filename}`);
    records.push({ entry, blob });
  }
  if (missing.length) {
    const message = `هناك ${missing.length} ملف وسائط غير متاح، منها ${missing.slice(0, 3).join('، ')}.`;
    if (!allowMissing) throw new Error(message);
    if (onMissing && !(await onMissing(message))) return null;
  }
  // لا نتخلّى عن وسائط المشروع السابق حتى تكتمل القراءة.
  replaceMedia(records);
  delete project._mediaIndex;
  return project;
}

export async function openProjectFromFile(file, options = {}) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) {
    const project = readProject(await file.text());
    return loadMedia(project, () => null, { ...options, allowMissing: true });
  }
  if (!/\.(webby|zip)$/.test(name)) {
    throw new Error('اختر ملف مشروع بصيغة .webby أو .zip أو .json');
  }
  if (!window.JSZip) throw new Error('تعذّر تحميل مكتبة فتح الحزم.');
  const zip = await window.JSZip.loadAsync(file);
  const manifests = zip.file(/(^|\/)webby-project\.json$/);
  if (manifests.length !== 1) {
    throw new Error(manifests.length
      ? 'الحزمة تحتوي على عدة مشاريع. افتح مجلد المشروع المطلوب.'
      : 'لا يوجد مشروع قابل للتحرير في هذه الحزمة. افتح النسخة الخاصة بصيغة .webby.');
  }
  const manifest = manifests[0];
  const prefix = manifest.name.slice(0, -PROJECT_FILE.length);
  const project = readProject(await manifest.async('text'));
  const legacySite = !!zip.file(prefix + 'index.html');
  return loadMedia(project, async ({ filename }) => {
    // لا نطابق اسم الملف وحده، فقد توجد نسخة مصغرة بالاسم نفسه.
    const original = zip.file(prefix + 'media/' + filename) ||
      zip.file(prefix + 'assets/' + filename);
    return original ? original.async('blob') : null;
  }, { ...options, allowMissing: legacySite });
}

async function findProjectDir(dir) {
  if (await fileExists(dir, PROJECT_FILE)) return dir;
  let match = null;
  for await (const [, child] of dir.entries()) {
    if (child.kind !== 'directory' || !await fileExists(child, PROJECT_FILE)) continue;
    if (match) throw new Error('يوجد أكثر من مشروع هنا. اختر مجلد المشروع المطلوب مباشرةً.');
    match = child;
  }
  if (!match) throw new Error(`لم يُعثر على ${PROJECT_FILE} في هذا المجلد.`);
  return match;
}

export async function openProjectFromFolder(dir, options = {}) {
  const handle = options.exact ? dir : await findProjectDir(dir);
  const text = await readFileText(handle, PROJECT_FILE);
  const project = readProject(text);
  if (options.accept && !options.accept(project)) return null;

  const media = await getFolder(handle, MEDIA_FOLDER);
  const legacySite = !media && await fileExists(handle, 'index.html');
  const source = media || await getFolder(handle, 'assets');
  const files = new Set(source ? await listFiles(source) : []);
  const modified = new Map();
  const loaded = await loadMedia(project, async ({ filename }) => {
    if (!files.has(filename)) return null;
    const file = await (await source.getFileHandle(filename)).getFile();
    modified.set(filename, file.lastModified);
    // لا تعتمد على بقاء الملف على القرص دون تغيير بعد فتحه.
    return new Blob([await file.arrayBuffer()], { type: file.type });
  }, { ...options, allowMissing: legacySite });
  if (loaded && !legacySite) openedFolders.set(loaded, { handle, text, modified });
  return loaded;
}

/* ============ حفظ مجلد المشروع الخاص ============ */

// قد تترك محاولة حفظ منقطعة ملفاً كاملاً قبل تحديث الفهرس.
// نقارن على دفعات كي لا نحمّل مقطع فيديو كاملاً مرتين في الذاكرة.
async function sameContents(file, blob) {
  if (file.size !== blob.size) return false;
  const step = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += step) {
    const [a, b] = await Promise.all([file, blob].map(async source =>
      new Uint8Array(await source.slice(offset, offset + step).arrayBuffer())
    ));
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
  }
  return true;
}

export async function saveProjectToFolder(project, handle) {
  const current = openedFolders.get(project);
  const same = current?.handle === handle;
  const previous = await fileExists(handle, PROJECT_FILE)
    ? await readFileText(handle, PROJECT_FILE) : null;
  if (same ? previous !== current.text : previous !== null) {
    throw new Error(same
      ? 'تغيّرت نسخة المشروع على القرص. استخدم «حفظ باسم» في مجلد آخر لحماية النسختين.'
      : 'المجلد يحتوي على مشروع آخر. اختر مجلداً جديداً أو افتح المشروع الموجود.');
  }
  if (await fileExists(handle, 'index.html') && await fileExists(handle, 'webby-config.json')) {
    throw new Error('هذا مجلد نشر عام. اختر مجلداً خاصاً لحفظ المشروع.');
  }

  const snapshot = serializeProject(project);
  const text = JSON.stringify(snapshot, null, 2);
  const media = new Map(getAllMedia().map(m => [m.id, m.blob]));
  const folder = await getOrCreateFolder(handle, MEDIA_FOLDER);
  const existing = new Set(await listFiles(folder));
  const pending = [];
  const modified = new Map();
  for (const { id, filename } of snapshot.mediaIndex) {
    const blob = media.get(id);
    if (!existing.has(filename)) {
      pending.push({ filename, blob });
      continue;
    }
    // تغيير الوسيط في المحرر ينشئ معرّفاً جديداً. لا نكتب فوق ملف مختلف.
    const diskFile = await (await folder.getFileHandle(filename)).getFile();
    modified.set(filename, diskFile.lastModified);
    // لا نكرّر قراءة الوسائط الثابتة عند كل تعديل نصي.
    if (same && diskFile.size === blob.size &&
        current.modified.get(filename) === diskFile.lastModified) continue;
    if (!await sameContents(diskFile, blob)) {
      throw new Error(`محتوى ${filename} مختلف على القرص. استخدم «حفظ باسم» في مجلد مستقل.`);
    }
  }
  for (const { filename, blob } of pending) {
    await writeFile(folder, filename, blob);
    const file = await (await folder.getFileHandle(filename)).getFile();
    modified.set(filename, file.lastModified);
  }

  // تأكد من عدم قيام جلسة أخرى بتحديث المشروع أثناء نسخ الوسائط.
  const latest = await fileExists(handle, PROJECT_FILE)
    ? await readFileText(handle, PROJECT_FILE) : null;
  if (latest !== previous) {
    throw new Error('تغيّر المشروع أثناء الحفظ. استخدم «حفظ باسم» في مجلد مستقل.');
  }
  await writeFile(handle, PROJECT_FILE, text);
  openedFolders.set(project, { handle, text, modified });
  return true;
}

