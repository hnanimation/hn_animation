import { renderSite, collectUsedMediaIds } from '../renderer/site-renderer.js';
import {
  getMedia,
  getAssetFilename,
  getAssetPath,
  isImageMedia,
  getThumbnailBlob,
  resizeImage
} from '../core/media.js';
import { downloadBlob } from './html-exporter.js';
import { buildFeed } from '../core/feed.js';
import { preparePublication, publicCreatorIds } from './wddp-exporter.js';
import { escapeHtml } from '../renderer/section-renderer.js';
import { publicationBase } from '../renderer/page-renderer.js';
import {
  buildSiteManifest,
  buildSiteServiceWorker,
  builderManifest,
  shellVersion,
  buildWebbyConfig,
  fetchWebbyFiles,
  stripLiveServerInjection
} from './site-pwa.js';

// Hosting changes the archive layout only. Public URLs and revisions always
// belong to the publication address, including any subdirectory.
export function publicationTarget(meta) {
  const address = publicationBase(meta);
  const host = address ? new URL(address).hostname : '';
  const suggested = host.endsWith('.github.io') ? 'github' :
    host.endsWith('.gitlab.io') ? 'gitlab' : 'static';
  return { address, suggested };
}

// Match the working Pages deployment. Keep the pipeline outside public/.
export const GITLAB_PAGES = `deploy-pages:
  stage: deploy
  image: alpine:latest
  script:
    - test -f public/index.html
    - test -f public/wddp.json
    - test -f public/wddp/catalog.json
    - test ! -f public/webby-project.json
  pages: true
  rules:
    - if: '$CI_COMMIT_BRANCH == "main"'`;

function siteFolder(zip, name, target) {
  switch (target) {
    case 'github':
      zip.file('.nojekyll', '');
      return zip;
    case 'gitlab':
      zip.file('.gitlab-ci.yml', GITLAB_PAGES);
      return zip.folder('public');
    case 'static':
      return zip.folder(name);
    default:
      throw new Error('اختر صيغة نشر معروفة.');
  }
}

// Compare only the public ZIPs selected by the owner. Never write old or
// hidden paths into the exported site. Do not decompress media to list files.
async function publicationIndex(file) {
  if (!window.JSZip) throw new Error('تعذّر تحميل أداة قراءة الحزم.');
  if (!file?.name.toLowerCase().endsWith('.zip')) {
    throw new Error('اختر حزمة نشر ZIP. حزمة المشروع الخاصة ‎.webby تحتوي مواد غير منشورة.');
  }
  let zip;
  try {
    zip = await window.JSZip.loadAsync(file);
  } catch {
    throw new Error('تعذّرت قراءة حزمة ZIP. تحقّق من الملف.');
  }
  const configs = zip.file(/(^|\/)webby-config\.json$/);
  if (configs.length !== 1) throw new Error('اختر حزمة تصدير لموقع Webby واحد.');
  const config = configs[0];
  const prefix = config.name.slice(0, -'webby-config.json'.length);
  if (!zip.file(prefix + 'index.html') || !zip.file(prefix + 'webby-feed.json')) {
    throw new Error('الحزمة لا تحتوي على صفحة الموقع وخلاصته.');
  }
  const paths = new Set();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    if (entry.name === 'webby-project.json' ||
        (prefix !== 'media/' && entry.name.startsWith('media/'))) {
      throw new Error('تحتوي الحزمة على ملفات المشروع الخاصة. استخدم تصدير النشر فقط.');
    }
    if (!entry.name.startsWith(prefix)) continue;
    const path = entry.name.slice(prefix.length);
    if ((entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name) ||
        /[\u0000-\u001f\\]/.test(path) || path.startsWith('/')) {
      throw new Error('في الحزمة مسار غير صالح. اختر ملف ZIP الأصلي من أداة البناء.');
    }
    if (path === 'webby-project.json' || path.startsWith('media/')) {
      throw new Error('تحتوي الحزمة على ملفات المشروع الخاصة. تحقّق من أنها غير متاحة على الاستضافة.');
    }
    // Compare visitor-facing paths across all three layouts.
    if (path !== '.nojekyll') paths.add(path);
  }
  let address = '';
  try {
    if (config._data?.uncompressedSize > 1024 * 1024) throw new Error();
    const info = JSON.parse(await config.async('string'));
    address = publicationBase({ link: info.site_url });
  } catch {
    throw new Error('تعذّرت قراءة عنوان الموقع من إعدادات الحزمة.');
  }
  return { paths, address };
}

export async function comparePublications(previous, next) {
  const oldSite = await publicationIndex(previous);
  const newSite = await publicationIndex(next);
  if (oldSite.address && newSite.address && oldSite.address !== newSite.address) {
    throw new Error('عنوانا الموقع في الحزمتين مختلفان. اختر نسختين للموقع نفسه.');
  }
  return {
    verified: Boolean(oldSite.address && newSite.address),
    removed: [...oldSite.paths].filter(path => !newSite.paths.has(path)).sort()
  };
}

export async function exportAsZip(project, onProgress, target = publicationTarget(project.meta).suggested) {
  if (!window.JSZip) {
    throw new Error('JSZip لم يتم تحميله.');
  }

  const zip = new window.JSZip();
  const { safeName, publication, notify, total } = await buildPublication(project, onProgress,
    name => siteFolder(zip, name, target));
  notify('جاري ضغط الملف...', total, total);
  const blob = await zip.generateAsync({ type: 'blob' });
  const suffix = target === 'static' ? '' : '-' + target + '-pages';
  downloadBlob(blob, `${safeName}${suffix}.zip`);
  await publication.remember();
  notify('تم!', total, total);
}

// Both paths produce the same public files. A direct update reuses media
// Blobs without compressing them or creating an intermediate archive.
export async function buildFolderFiles(project, onProgress) {
  const files = new Map();
  function folder(prefix = '') {
    return {
      folder: name => folder(prefix + name + '/'),
      file(name, content) {
        const path = prefix + name;
        if (files.has(path)) throw new Error('اسم ملف نشر مكرر ' + path);
        files.set(path, content instanceof Blob ? content : new Blob([content]));
      }
    };
  }
  const { publication } = await buildPublication(project, onProgress, () => folder());
  return { files, remember: publication.remember };
}

async function buildPublication(project, onProgress, destination) {

  const notify = (phase, current, total) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress({ phase, current, total });
      } catch {
        /* ignore */
      }
    }
  };

  const safeName =
    (project.meta?.name || 'website').trim()
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .slice(0, 40) || 'website';

  const root = destination(safeName);

  // ===== 1) thumbnails =====
  // ملفات الإصدارات العامة لا تحتوي على فهرس المشروع الخاص أو وسائطه غير المنشورة.
  const usedIds = collectUsedMediaIds(project);
  const published = new Set(usedIds);
  const thumbs = new Map();
  const total = usedIds.length;

  notify('جاري تجهيز الصور...', 0, total);

  for (let i = 0; i < usedIds.length; i++) {
    const id = usedIds[i];
    try {
      const blob = await getThumbnailBlob(id, 480);
      if (blob) thumbs.set(id, blob);
    } catch (err) {
      console.warn('[Webby] thumb failed:', id, err);
    }
    notify('جاري تجهيز الصور...', i + 1, total);
  }

  // ===== 2) اللوكو + البانر + المديرين =====
  notify('جاري تجهيز اللوكو والبانر...', total, total);

  const assets = root.folder('assets');
  const avatars = new Map();
  async function saveImage(id, stem, width, height) {
    if (!published.has(id) || !isImageMedia(getMedia(id))) return '';
    const result = await resizeImage(id, width, height, 0.92);
    if (!result) return '';
    const path = `assets/${stem}.${result.ext}`;
    root.file(path, result.blob);
    return path;
  }

  const logoUrl = await saveImage(project.meta.logo, 'logo', 184, 184);
  const bannerUrl = await saveImage(project.meta.banner, 'banner', 1600, 300);
  for (const { image } of project.meta.admins || []) {
    if (!image || avatars.has(image) || !published.has(image)) continue;
    avatars.set(image, await saveImage(image, `admins/asset_${image}`, 88, 88));
  }

  notify('جاري بناء الموقع...', total, total);
  const creatorIds = await publicCreatorIds(project.meta, publicationBase(project.meta));
  const resources = {
    creatorIds,
    logoUrl,
    bannerUrl,
    resolveMedia: id => published.has(id) ? getAssetPath(id) : '',
    adminResolver: id => avatars.get(id),
    resolveThumb(id) {
      if (thumbs.has(id)) return `assets/thumbs/asset_${id}.webp`;
      // الصورة الصغيرة تستعمل الأصل، والفيديو بلا إطار صالح يُعرض دون poster.
      return published.has(id) && isImageMedia(getMedia(id)) ? getAssetPath(id) : '';
    }
  };
  const site = renderSite(project, resources);

  Object.entries(site).forEach(([name, content]) => {
    const clean = stripLiveServerInjection(content);
    root.file(name, clean);
  });

  // الخلاصة العامة فقط. يبقى webby-project.json داخل المجلد الخاص أو حزمة .webby.
  const feed = buildFeed(project, resources);
  root.file('webby-feed.json', JSON.stringify(feed, null, 2));

  notify('جاري تجهيز فهرس الموقع العام...', total, total);
  const publication = await preparePublication(project, feed);
  const descriptor = JSON.stringify(publication.manifest, null, 2);
  root.file('wddp.json', descriptor);
  root.file('.well-known/wddp.json', descriptor);
  root.file('wddp/catalog.json', JSON.stringify(publication.catalog));
  root.file('wddp/changes.json', JSON.stringify(publication.delta));

  // ===== 6) الوسائط الكاملة =====
  usedIds.forEach((id) => {
    const m = getMedia(id);
    if (!m) return;
    const filename = getAssetFilename(id);
    if (!filename) return;
    assets.file(filename, m.blob);
  });

  // ===== 7) thumbnails =====
  if (thumbs.size > 0) {
    const thumbsFolder = assets.folder('thumbs');
    thumbs.forEach((blob, id) => {
      const m = getMedia(id);
      if (!m) return;
      thumbsFolder.file(`asset_${m.id}.webp`, blob);
    });
  }

  // ===== 8) Webby PWA files (manifest, sw, config) =====
  notify('جاري تجهيز ملفات PWA...', total, total);

  const pageFiles = Object.keys(site).filter((name) => name.endsWith('.html'));

  const manifestContent = buildSiteManifest(project, {
    safeName,
    siteUrl: project.meta?.link || ''
  });
  root.file('manifest.json', manifestContent);

  // Only current, publicly emitted asset paths. No hidden IDs or removal history.
  const generatedAssets = [
    logoUrl, bannerUrl, ...avatars.values(), ...usedIds.map(id => getAssetPath(id)),
    ...Array.from(thumbs.keys(), id => `assets/thumbs/asset_${id}.webp`)
  ].filter(Boolean);
  const configContent = buildWebbyConfig(project, publication.manifest, generatedAssets);
  root.file('webby-config.json', configContent);

  // ===== 9) نسخ Webby إلى /webby/ =====
  notify('جاري تجهيز Webby Lite...', 0, 0);

  const webbyFiles = await fetchWebbyFiles((current, count) => {
    notify('جاري تجهيز Webby Lite...', current, count);
  });

  // Mark only exported copies. Re-exporting one keeps the same marker.
  const entry = stripLiveServerInjection(webbyFiles.get('index.html'));
  const siteHead = '<head data-webby-site data-webby-name="' + escapeHtml(project.meta?.name || '') + '">';
  webbyFiles.set('index.html', entry.replace(/<head(?: data-webby-site(?: data-webby-name="[^"]*")?)?>/, () => siteHead));
  const [version, editor] = await Promise.all([
    shellVersion(site, webbyFiles, generatedAssets, feed.items),
    builderManifest(webbyFiles)
  ]);
  root.file('service-worker.js', buildSiteServiceWorker(pageFiles, version, editor));

  const webbyFolder = root.folder('webby');
  for (const [path, content] of webbyFiles) {
    if (path.startsWith('public/icons/')) {
      assets.file(path.split('/').pop(), content);
      webbyFolder.file(path, content);
    } else {
      webbyFolder.file(path, content);
    }
  }

  return { safeName, publication, notify, total };
}
