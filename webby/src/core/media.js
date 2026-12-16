const mediaStore = new Map();
const THUMB_CACHE = new Map();

/* ============ ضغط الصور ============ */

const COMPRESS = {
  maxWidth: 1920,
  maxHeight: 1920,
  quality: 0.82,
  format: 'image/webp',
  skipBelowBytes: 200 * 1024,
  skipBelowDimension: 800
};

const SKIP_TYPES = [
  'image/gif',
  'image/svg+xml',
  'image/avif',
  'image/webp'
];

/* ============ إعدادات الفيديو ============ */
export const VIDEO_MAX_MB = 25;
export const VIDEO_MAX_BYTES = VIDEO_MAX_MB * 1024 * 1024;
export const VIDEO_EXTS = ['mp4', 'webm', 'ogg', 'ogv'];
const AUDIO_TYPES = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', webm: 'audio/webm'
};
export const MEDIA_ACCEPT = {
  image: 'image/*',
  video: 'video/mp4,video/webm,video/ogg,.mp4,.webm,.ogg,.ogv',
  audio: Object.keys(AUDIO_TYPES).map(ext => '.' + ext).join(',')
};

function shouldSkipCompression(file) {
  if (!file.type.startsWith('image/')) return true;
  if (SKIP_TYPES.includes(file.type)) return true;
  if (file.size < COMPRESS.skipBelowBytes) return true;
  return false;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * يُحمّل فيديو وينتقل إلى الثانية المطلوبة. يُرجع { video, url } أو null.
 */
function loadVideoElement(file, atSec = 1) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let resolved = false;
    const finish = (ok) => {
      if (resolved) return;
      resolved = true;
      if (!ok) URL.revokeObjectURL(url);
      resolve(ok ? { video, url } : null);
    };

    video.addEventListener('loadedmetadata', () => {
      const duration = isFinite(video.duration) && video.duration > 0 ? video.duration : 5;
      const target = Math.min(Math.max(0.1, atSec), Math.max(0.1, duration - 0.1));
      video.currentTime = target;
    }, { once: true });

    video.addEventListener('seeked', () => {
      if (typeof video.requestVideoFrameCallback === 'function') {
        let done = false;
        const finishOnce = () => {
          if (done) return;
          done = true;
          finish(true);
        };
        video.requestVideoFrameCallback(finishOnce);
        setTimeout(finishOnce, 500);
      } else {
        setTimeout(() => finish(true), 150);
      }
    }, { once: true });

    video.addEventListener('error', () => finish(false), { once: true });

    setTimeout(() => finish(false), 10000);

    video.src = url;
  });
}

/**
 * يستخرج إطارًا من فيديو كـ Blob (WebP) — يُرجع Blob أو null.
 */
async function extractVideoFrame(blob, atSec = 1, maxSize = 480) {
  const loaded = await loadVideoElement(blob, atSec);
  if (!loaded) return null;
  const { video, url } = loaded;

  try {
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (!vw || !vh) return null;

    // انتظار إضافي لضمان paint الإطار
    await new Promise((r) => setTimeout(r, 120));

    let w = vw;
    let h = vh;
    if (w > maxSize || h > maxSize) {
      const ratio = Math.min(maxSize / w, maxSize / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, 0, 0, w, h);

    return await canvasToBlob(canvas, 'image/webp', 0.78);
  } catch (err) {
    console.warn('[Webby] extractVideoFrame failed:', err);
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b?.type === type ? b : null), type, quality);
    } catch (err) {
      console.warn('[Webby] toBlob error:', err);
      resolve(null);
    }
  });
}

async function compressImage(file, img) {
  if (shouldSkipCompression(file)) return file;

  try {
    console.log('[Webby] compressing:', file.name, file.size, 'bytes');

    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    console.log('[Webby] original size:', width, 'x', height);

    if (
      width <= COMPRESS.skipBelowDimension &&
      height <= COMPRESS.skipBelowDimension
    ) {
      console.log('[Webby] skip: both dimensions small');
      return file;
    }

    if (width > COMPRESS.maxWidth || height > COMPRESS.maxHeight) {
      const ratio = Math.min(
        COMPRESS.maxWidth / width,
        COMPRESS.maxHeight / height
      );
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    console.log('[Webby] new size:', width, 'x', height);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', COMPRESS.quality);
    let outType = 'image/webp';
    let outExt = 'webp';

    if (!blob) {
      blob = await canvasToBlob(canvas, 'image/jpeg', COMPRESS.quality);
      outType = 'image/jpeg';
      outExt = 'jpg';
    }

    if (!blob) return file;

    console.log('[Webby] compressed size:', blob.size, 'bytes');

    if (blob.size >= file.size) {
      console.log('[Webby] compressed is bigger, keep original');
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const newName = `${baseName}.${outExt}`;
    const newFile = new File([blob], newName, {
      type: outType,
      lastModified: Date.now()
    });

    console.log('[Webby] compressed OK:', newFile.name, newFile.size);
    return newFile;
  } catch (err) {
    console.warn('[Webby] compression failed:', err);
    return file;
  }
}

/* ============ Media API ============ */

export function isImageMedia(media) {
  return !!media && !media.isVideo && !media.isAudio && !!media.type?.startsWith('image/');
}

export function matchesMedia(media, type) {
  if (type === 'image') return isImageMedia(media);
  if (type === 'video') return !!media?.isVideo;
  if (type === 'audio') return !!media?.isAudio;
  return false;
}

export async function addMedia(file) {
  if (!file?.size) throw new Error('ملف الصورة فارغ.');
  if (!file.type.startsWith('image/') || !/\.[a-z0-9]+$/i.test(file.name) ||
      VIDEO_EXTS.includes(file.name.split('.').pop().toLowerCase()) ||
      Object.hasOwn(AUDIO_TYPES, file.name.split('.').pop().toLowerCase())) {
    throw new Error('اختر ملف صورة بامتداد صالح.');
  }
  let image;
  try {
    image = await loadImageElement(file);
  } catch {
    throw new Error('تعذّرت قراءة الصورة. قد تكون تالفة أو بصيغة لا يدعمها المتصفح.');
  }
  const processed = await compressImage(file, image);
  const wasCompressed = processed !== file;

  const id = 'media_' + Math.random().toString(36).slice(2, 10);
  const url = URL.createObjectURL(processed);
  const ext = (processed.name.split('.').pop() || 'bin').toLowerCase();

  const safe = {
    id,
    name: processed.name,
    type: processed.type || 'application/octet-stream',
    ext,
    blob: processed,
    url,
    size: processed.size,
    originalSize: file.size,
    originalName: file.name,
    wasCompressed,
    isVideo: false
  };

  mediaStore.set(id, safe);
  return id;
}

/* ============ Video API ============ */

// A video element also decodes audio. Check whether a shared container
// (WebM or Ogg) actually has a visual track before accepting it.
function validatePlayable(file, audioOnly = false) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const timeout = setTimeout(() => finish(false), 12000);
    function finish(ok) {
      clearTimeout(timeout);
      video.onloadeddata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (ok) resolve();
      else reject(new Error(audioOnly
        ? 'تعذّر تشغيل الملف كصوت. اختر ملفاً صوتياً بترميز يدعمه متصفحك.'
        : 'تعذّر عرض الفيديو. تحقّق من الملف أو جرّب ترميزاً يدعمه متصفحك.'));
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish(false);
    video.onloadeddata = () => finish(audioOnly
      ? video.videoWidth === 0 && video.videoHeight === 0
      : video.videoWidth > 0 && video.videoHeight > 0);
    video.src = url;
  });
}

export async function addVideo(file) {
  if (!file?.name || !file.size) throw new Error('ملف الفيديو فارغ أو غير صالح.');

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!VIDEO_EXTS.includes(ext)) {
    throw new Error('الصيغ المدعومة: MP4، WebM، OGG فقط.');
  }
  if (file.size > VIDEO_MAX_BYTES) {
    throw new Error(
      `حجم الفيديو (${(file.size / 1024 / 1024).toFixed(1)}MB) يتجاوز ${VIDEO_MAX_MB}MB — اضغطه أولًا.`
    );
  }

  const type = ext === 'ogv' ? 'video/ogg' : 'video/' + ext;
  if (file.type !== type) file = new File([file], file.name, { type });
  await validatePlayable(file);
  return storePlayable(file, ext, 'video');
}

export async function addAudio(file) {
  if (!file?.name || !file.size) throw new Error('ملف الصوت فارغ أو غير صالح.');
  const ext = file.name.split('.').pop().toLowerCase();
  if (!Object.hasOwn(AUDIO_TYPES, ext)) {
    throw new Error('اختر صوتاً بصيغة MP3 أو M4A أو WAV أو OGG أو Opus أو AAC أو FLAC أو WebM.');
  }
  const type = AUDIO_TYPES[ext];
  if (file.type !== type) file = new File([file], file.name, { type });
  await validatePlayable(file, true);
  return storePlayable(file, ext, 'audio');
}

function storePlayable(file, ext, kind) {
  const id = kind + '_' + Math.random().toString(36).slice(2, 10);
  mediaStore.set(id, {
    id, name: file.name, type: file.type, ext, blob: file,
    url: URL.createObjectURL(file), size: file.size,
    originalSize: file.size, originalName: file.name, wasCompressed: false,
    isVideo: kind === 'video', isAudio: kind === 'audio'
  });
  return id;
}

// استعادة الملفات كما حُفظت، دون ضغطها ثانية أو استبدالها بمصغرات.
function restoredMedia(id, blob, meta) {
  const name = meta.name || blob.name || `media_${id}`;
  const type = meta.type || blob.type || 'application/octet-stream';
  const ext = (meta.ext || name.split('.').pop() || 'bin').toLowerCase();
  const isAudio = Boolean(meta.isAudio) || (!meta.isVideo && type.startsWith('audio/'));
  const file = new File([blob], name, { type });
  return {
    id, name, type, ext, blob: file, url: URL.createObjectURL(file),
    size: file.size, originalSize: file.size, wasCompressed: false,
    isAudio,
    isVideo: !isAudio && (Boolean(meta.isVideo) || type.startsWith('video/') || VIDEO_EXTS.includes(ext))
  };
}

export async function addMediaWithId(id, blob, meta = {}) {
  const next = restoredMedia(id, blob, meta);
  removeMedia(id);
  mediaStore.set(id, next);
  return id;
}

export function replaceMedia(records) {
  const staged = new Map();
  try {
    for (const { entry, blob } of records) {
      if (staged.has(entry.id)) throw new Error('يوجد معرّف وسائط مكرر في المشروع.');
      staged.set(entry.id, restoredMedia(entry.id, blob, entry));
    }
  } catch (err) {
    staged.forEach((m) => URL.revokeObjectURL(m.url));
    throw err;
  }
  clearAllMedia();
  staged.forEach((m, id) => mediaStore.set(id, m));
}

export function getMedia(id) {
  return mediaStore.get(id);
}

export function getAllMedia() {
  return Array.from(mediaStore.values());
}

export function removeMedia(id) {
  const m = mediaStore.get(id);
  if (!m) return;
  URL.revokeObjectURL(m.url);
  mediaStore.delete(id);

  // امسح thumbnails المرتبطة بهذه الوسائط
  for (const [key, url] of Array.from(THUMB_CACHE.entries())) {
    if (key.startsWith(id + '_')) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
      THUMB_CACHE.delete(key);
    }
  }
}

export function getAssetFilename(id) {
  const m = getMedia(id);
  if (!m) return null;
  return `asset_${m.id}.${m.ext}`;
}

export function getAssetPath(id) {
  const f = getAssetFilename(id);
  return f ? `assets/${f}` : '';
}

export function clearAllMedia() {
  mediaStore.forEach((m) => URL.revokeObjectURL(m.url));
  mediaStore.clear();

  THUMB_CACHE.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  });
  THUMB_CACHE.clear();
}

/* ============ Thumbnails ============ */

export async function getThumbnail(mediaId, maxSize = 400) {
  const m = getMedia(mediaId);
  if (!m || m.isAudio) return null;

  // فيديو: استخرج إطارًا
  if (m.isVideo) {
    const cacheKey = `${mediaId}_${maxSize}`;
    if (THUMB_CACHE.has(cacheKey)) return THUMB_CACHE.get(cacheKey);
    const frameBlob = await extractVideoFrame(m.blob, 1, maxSize);
    if (!frameBlob) return m.url;
    const url = URL.createObjectURL(frameBlob);
    THUMB_CACHE.set(cacheKey, url);
    return url;
  }

  if (
    m.blob.type === 'image/svg+xml' ||
    m.blob.type === 'image/gif'
  ) {
    return m.url;
  }

  const cacheKey = `${mediaId}_${maxSize}`;
  if (THUMB_CACHE.has(cacheKey)) {
    return THUMB_CACHE.get(cacheKey);
  }

  try {
    const img = await loadImageElement(m.blob);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width <= maxSize && height <= maxSize) {
      THUMB_CACHE.set(cacheKey, m.url);
      return m.url;
    }

    const ratio = Math.min(maxSize / width, maxSize / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToBlob(canvas, 'image/webp', 0.78);
    if (!blob) return m.url;

    const url = URL.createObjectURL(blob);
    THUMB_CACHE.set(cacheKey, url);
    return url;
  } catch (err) {
    console.warn('[Webby] thumbnail failed:', err);
    return m.url;
  }
}

/* للتشخيص */
if (typeof window !== 'undefined') {
  window.__webbyMediaStore = mediaStore;
  window.__webbyThumbCache = THUMB_CACHE;
  window.__webbyThumbInfo = () => {
    console.log('=== Thumbnails ===');
    console.log('عدد thumbnails:', THUMB_CACHE.size);
    THUMB_CACHE.forEach((url, key) => {
      console.log('  -', key, '->', url.slice(0, 60) + '...');
    });
  };
}

/* ============ Thumbnail for export ============ */

export async function getThumbnailBlob(id, maxSize = 480) {
  const m = getMedia(id);
  if (!m || m.isAudio) return null;

  // فيديو: استخرج إطارًا
  if (m.isVideo) {
    return await extractVideoFrame(m.blob, 1, maxSize);
  }

  if (m.blob.type === 'image/svg+xml' || m.blob.type === 'image/gif') {
    return null;
  }

  try {
    const img = await loadImageElement(m.blob);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width <= maxSize && height <= maxSize) {
      // الصورة صغيرة أصلًا → نسخة واحدة
      return null;
    }

    const ratio = Math.min(maxSize / width, maxSize / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToBlob(canvas, 'image/webp', 0.78);
    return blob || null;
  } catch (err) {
    console.warn('[Webby] thumb blob failed:', err);
    return null;
  }
}
/* ============ Export paths + resize ============ */

/**
 * يصغّر صورة إلى أبعاد قصوى محددة.
 * يعيد:
 *  - { blob, ext } للملف الجديد
 *  - أو { blob: original, ext: 'svg' } لملفات SVG
 *  - أو null إذا فشل
 */
export async function resizeImage(mediaId, maxW, maxH, quality = 0.85) {
  const m = getMedia(mediaId);
  if (!isImageMedia(m)) return null;

  // SVG: نعيد الأصل كما هو
  if (m.blob.type === 'image/svg+xml') {
    return { blob: m.blob, ext: 'svg' };
  }

  // GIF: نترك الأصل (متحرك)
  if (m.blob.type === 'image/gif') {
    return { blob: m.blob, ext: 'gif' };
  }

  try {
    const img = await loadImageElement(m.blob);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    const alreadySmall = width <= maxW && height <= maxH;

    if (alreadySmall) {
      return { blob: m.blob, ext: m.ext };
    }

    const ratio = Math.min(maxW / width, maxH / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob) return { blob: m.blob, ext: m.ext };

    // لا تكبّر الحجم: إذا النتيجة أكبر، أعد الأصل
    if (blob.size >= m.blob.size) {
      return { blob: m.blob, ext: m.ext };
    }

    return { blob, ext: blob.type === 'image/png' ? 'png' : 'webp' };
  } catch (err) {
    console.warn('[Webby] resize failed:', mediaId, err);
    return { blob: m.blob, ext: m.ext };
  }
}


