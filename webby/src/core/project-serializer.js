import { newPostId } from './sections.js';
import { BUILDER_RELEASE, SCHEMA_VERSION, compareRelease } from './schema.js';
import { getAllMedia, getAssetFilename } from './media.js';

export function serializeProject(project) {
  return {
    ...project._extraFields,
    ...(project._legacyDiscovery?.map || project._legacyDiscovery?.fingerprint
      ? { pendingPublicationSettings: project._legacyDiscovery } : {}),
    schemaVersion: SCHEMA_VERSION,
    builderRelease: BUILDER_RELEASE,
    ...(project.siteRevision ? { siteRevision: project.siteRevision } : {}),
    ...(project.workspaceId ? { workspaceId: project.workspaceId } : {}),
    webbyVersion: project.webbyVersion || '0.1.0',
    ...(typeof project.copyOfSite === 'string' ? { copyOfSite: project.copyOfSite } : {}),
    meta: project.meta,
    template: project.template,
    sections: project.sections,
    mediaIndex: getAllMedia().map((m) => ({
      ...project._mediaFields?.get(m.id),
      id: m.id,
      name: m.name,
      ext: m.ext,
      type: m.type,
      size: m.size,
      isVideo: Boolean(m.isVideo),
      isAudio: Boolean(m.isAudio),
      filename: getAssetFilename(m.id)
    }))
  };
}

/* =========================================================
   Migration — إضافة الحقول الجديدة للمشاريع القديمة
   ========================================================= */

function ensureString(obj, key, defaultValue = '') {
  if (typeof obj[key] !== 'string') obj[key] = defaultValue;
}

function ensureArray(obj, key) {
  if (!Array.isArray(obj[key])) obj[key] = [];
}

function ensureBool(obj, key, defaultValue = false) {
  if (typeof obj[key] !== 'boolean') obj[key] = defaultValue;
}

function ensureNumber(obj, key, defaultValue = 0) {
  if (typeof obj[key] !== 'number' || isNaN(obj[key])) obj[key] = defaultValue;
}

function migrateMeta(meta) {
  if (!meta || typeof meta !== 'object') meta = {};

  ensureString(meta, 'name', 'مشروع');
  ensureString(meta, 'username', meta.name || 'مشروع');
  ensureString(meta, 'description', '');
  ensureString(meta, 'link', '');
  ensureString(meta, 'announcementUrl', '');
  ensureString(meta, 'logo', '');
  ensureString(meta, 'banner', '');
  ensureString(meta, 'language', 'ar');
  ensureString(meta, 'direction', 'rtl');

  ensureArray(meta, 'admins');
  const map = meta.publicMap;
  meta.publicMap = {
    ...(map && typeof map === 'object' ? map : {}),
    listed: map?.listed === true,
    links: Array.isArray(map?.links) ? map.links.filter(link => typeof link === 'string') : []
  };

  // المديرون: تأكد من حقولهم
  meta.admins.forEach((admin) => {
    if (!admin.id) {
      admin.id = 'admin_' + Math.random().toString(36).slice(2, 10);
    }
    ensureString(admin, 'name', '');
    ensureString(admin, 'image', '');
  });

  // Keep retired settings in the private file. They never grant permission
  // to announce a site or publish its map.

  // GitLab
  if (!meta.gitlab || typeof meta.gitlab !== 'object') {
    meta.gitlab = { username: '', project: '' };
  } else {
    ensureString(meta.gitlab, 'username', '');
    ensureString(meta.gitlab, 'project', '');
  }

  return meta;
}

// Keep untouched legacy posts in their original format until a content edit.
// An empty blocks array is deliberate and must never resurrect old content.
export function postBlocks(item) {
  if (Array.isArray(item.blocks)) return item.blocks;
  const blocks = [];
  if (item.video) {
    blocks.push({
      type: 'video', mediaId: item.video, visible: item.videoVisible !== false,
      posterId: item.videoThumb || '', posterVisible: item.videoThumbVisible !== false
    });
  }
  const image = { type: 'image', mediaId: item.image, visible: item.imageVisible !== false };
  if (item.image && !item.video) blocks.push(image);
  if (item.description) blocks.push({ type: 'text', text: item.description, visible: true });
  if (item.image && item.video) blocks.push(image);
  return blocks;
}

export function setPostBlocks(item, blocks) {
  item.blocks = blocks;
  // Avoid stale copies of private text or attachment references.
  for (const key of ['description', 'image', 'video', 'videoThumb',
    'imageVisible', 'videoVisible', 'videoThumbVisible']) delete item[key];
}

function validatePostBlocks(blocks) {
  if (!Array.isArray(blocks) || blocks.some(block => {
    if (!block || typeof block !== 'object') return true;
    if (block.visible != null && typeof block.visible !== 'boolean') return true;
    if (block.type === 'text') return typeof block.text !== 'string';
    if (!['image', 'video', 'audio'].includes(block.type) || typeof block.mediaId !== 'string') return true;
    return (block.posterId != null && typeof block.posterId !== 'string') ||
      (block.posterVisible != null && typeof block.posterVisible !== 'boolean');
  })) throw new Error('تعذّرت قراءة محتوى أحد المنشورات. تحقّق من إصدار المشروع وبنية المنشور.');
}

function migrateSection(section) {
  if (!section || typeof section !== 'object') return;

  ensureString(section, 'type', 'custom');
  ensureNumber(section, 'order', 0);
  ensureBool(section, 'visible', true);

  if (!section.id) {
    section.id = `${section.type}-${section.order}`;
  }

  if (!section.content || typeof section.content !== 'object') {
    section.content = {};
  }

  ensureString(section.content, 'title', section.title || section.type);
  if (!section.title) section.title = section.content.title;

  // العناصر
  const items = section.content.items;
  if (Array.isArray(items)) {
    items.forEach((item) => {
      if (!item || typeof item !== 'object') return;
      ensureString(item, 'title', '');
      if (Object.hasOwn(item, 'blocks')) {
        validatePostBlocks(item.blocks);
      } else {
        ensureString(item, 'description', '');
        ensureString(item, 'image', '');
        ensureString(item, 'video', '');
        ensureString(item, 'videoThumb', '');
      }
      ensureString(item, 'date', '');
      ensureString(item, 'authorId', '');
      ensureArray(item, 'tags');
    });
  }
}

// Retain the former public feed key once for legacy posts. From here on the
// key belongs to the post, independently of its position or visibility.
function migratePostIds(sections) {
  const used = new Set();
  const pending = [];
  for (const section of sections) {
    if (!Array.isArray(section?.content?.items)) continue;
    let visibleIndex = 0;
    for (const item of section.content.items) {
      if (!item || typeof item !== 'object') continue;
      const legacy = item.visible === false ? '' : section.id + '-' + visibleIndex++;
      if (typeof item.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(item.id) && !used.has(item.id)) {
        used.add(item.id);
      } else {
        pending.push({ item, legacy: item.id ? '' : legacy });
      }
    }
  }
  // Reserve existing IDs first, even when a legacy item appears before them.
  for (const { item, legacy } of pending) {
    let id = /^[a-zA-Z0-9_-]{1,128}$/.test(legacy) ? legacy : '';
    while (!id || used.has(id)) id = newPostId();
    item.id = id;
    used.add(id);
  }
}

function migrateProject(project) {
  // meta
  project.meta = migrateMeta(project.meta);

  // template
  ensureString(project, 'template', 'minimal');

  // schemaVersion
  if (typeof project.schemaVersion !== 'number') {
    project.schemaVersion = 1;
  }

  // webbyVersion
  ensureString(project, 'webbyVersion', '0.1.0');

  // sections
  if (!Array.isArray(project.sections)) project.sections = [];
  project.sections.forEach(migrateSection);
  migratePostIds(project.sections);

  return project;
}

/* =========================================================
   Deserialize
   ========================================================= */

export function deserializeProject(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('ملف المشروع غير صالح.');
  }
  if (!data.schemaVersion) {
    throw new Error('ملف المشروع لا يحتوي على schemaVersion.');
  }
  if (!Number.isInteger(data.schemaVersion) || data.schemaVersion < 1 ||
      data.schemaVersion > SCHEMA_VERSION || compareRelease(data.builderRelease) > 0) {
    throw new Error(
      `إصدار المشروع (${data.builderRelease || data.schemaVersion}) غير مدعوم في هذه النسخة من Webby. استخدم إصداراً متوافقاً.`
    );
  }
  if (!Array.isArray(data.sections) || !data.meta || typeof data.meta !== 'object' ||
      Array.isArray(data.meta) || (data.mediaIndex != null && !Array.isArray(data.mediaIndex))) {
    throw new Error('ملف المشروع غير مكتمل. تحقّق من الأقسام وفهرس الوسائط.');
  }

  const { schemaVersion, webbyVersion, builderRelease, copyOfSite, meta, template, sections,
    mediaIndex, pendingPublicationSettings, workspaceId, siteRevision, ...extra } = data;
  if ((workspaceId != null && !/^[a-f0-9-]{36}$/.test(workspaceId)) ||
      (siteRevision != null && (!Number.isSafeInteger(siteRevision) || siteRevision < 1))) {
    throw new Error('بيانات ارتباط المشروع أو رقم نسخة الموقع غير صالحة.');
  }
  const project = {
    builderRelease,
    workspaceId, siteRevision,
    _extraFields: extra,
    _mediaFields: new Map((mediaIndex || []).map(entry => [entry?.id, entry])),
    _legacyDiscovery: {
      map: !Object.hasOwn(meta, 'publicMap') || pendingPublicationSettings?.map === true,
      fingerprint: !Object.hasOwn(meta, 'announcementUrl') || pendingPublicationSettings?.fingerprint === true
    },
    schemaVersion,
    webbyVersion: webbyVersion || '0.1.0',
    ...(typeof copyOfSite === 'string' ? { copyOfSite } : {}),
    meta, template: template || 'minimal', sections,
    _mediaIndex: mediaIndex || []
  };

  // ترقية الحقول الناقصة
  const migrated = migrateProject(project);

  return migrated;
}
