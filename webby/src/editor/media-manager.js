import { addMedia, addVideo, addAudio, getAllMedia, removeMedia, getMedia, isImageMedia, MEDIA_ACCEPT } from '../core/media.js';
import { showConfirm } from '../ui/dialogs.js';
import { postBlocks } from '../core/project-serializer.js';

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

export function renderMediaManager(container, onChange, runAction = fn => fn(), project) {
  function refresh() {
    renderMediaManager(container, onChange, runAction, project);
    onChange?.();
  }

  function deleteFromLibrary(media) {
    return runAction(async () => {
      const id = media.id;
      const meta = project?.meta || {};
      const used = meta.logo === id || meta.banner === id || meta.admins?.some(a => a.image === id) ||
        project?.sections.some(section => section.content?.items?.some(item =>
          postBlocks(item).some(block => block.mediaId === id || block.posterId === id)));
      const warning = used
        ? 'هذا الملف مستخدم في المشروع. سيؤثر حذفه من المكتبة في كل مواضعه، بما فيها المخفية. لإزالته من منشور واحد استخدم سلة الحذف داخل المنشور.'
        : 'يبقى الملف الأصلي على جهازك.';
      if (!await showConfirm('حذف «' + media.name + '» من المكتبة؟ ' + warning, 'حذف من المكتبة')) return;
      removeMedia(id);
      refresh();
    });
  }

  function bindUpload(input, addFile) {
    input.addEventListener('change', () => runAction(async () => {
      const files = Array.from(input.files || []);
      input.value = '';
      const errors = [];
      for (const file of files) {
        try {
          await addFile(file);
        } catch (err) {
          errors.push(`${file.name} — ${err.message}`);
        }
      }
      if (files.length > errors.length) refresh();
      if (errors.length) await showConfirm(errors.join(' • '), 'حسنًا');
    }));
  }

  container.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'media-header';

  const label = document.createElement('label');
  label.className = 'upload-btn';
  label.textContent = '+ إضافة صورة';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.id = 'wb-media-upload';
  fileInput.name = 'wb-media-upload';
  fileInput.accept = 'image/*';
  fileInput.multiple = true;
  fileInput.style.display = 'none';

  bindUpload(fileInput, addMedia);

  label.appendChild(fileInput);
  header.appendChild(label);

  const count = document.createElement('span');
  count.className = 'media-count';
  count.textContent = `${getAllMedia().length} ملف`;
  header.appendChild(count);

  container.appendChild(header);

  const hint = document.createElement('p');
  hint.className = 'media-hint';
  hint.textContent =
    'الصور الكبيرة تُضغط تلقائيًا إلى WebP (بحد أقصى 1920px) لتسريع الموقع.';
  container.appendChild(hint);

  const allMedia = getAllMedia();
  const images = allMedia.filter(isImageMedia);
  const sounds = allMedia.filter(m => m.isAudio);
  const videos = allMedia.filter((m) => m.isVideo);

  // ===== الصور =====
  if (images.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'media-empty';
    empty.textContent = 'لا توجد صور بعد. أضف صورًا لاستخدامها داخل الأقسام.';
    container.appendChild(empty);
  } else {
    const grid = document.createElement('div');
    grid.className = 'media-grid';
    images.forEach((m) => {
      const card = document.createElement('div');
      card.className = 'media-card';

      const img = document.createElement('img');
      img.src = m.url;
      img.alt = m.name;
      img.width = 200;
      img.height = 160;
      card.appendChild(img);

      const name = document.createElement('div');
      name.className = 'media-name';
      name.textContent = m.name;
      name.title = m.name;
      card.appendChild(name);

      const size = document.createElement('div');
      size.className = 'media-size';
      if (m.wasCompressed && m.originalSize) {
        const saved = m.originalSize - m.size;
        const pct = Math.round((saved / m.originalSize) * 100);
        size.textContent = `${formatBytes(m.size)} · -${pct}%`;
        size.title = `الأصلي: ${formatBytes(m.originalSize)}`;
        size.classList.add('compressed');
      } else {
        size.textContent = formatBytes(m.size);
      }
      card.appendChild(size);

      const del = document.createElement('button');
      del.textContent = '✕';
      del.className = 'delete-section-btn';
      del.title = 'حذف الصورة';
      del.addEventListener('click', () => deleteFromLibrary(m));
      card.appendChild(del);

      grid.appendChild(card);
    });
    container.appendChild(grid);
  }

  // ===== الفيديوهات =====
  const vHeader = document.createElement('div');
  vHeader.className = 'media-header';
  vHeader.style.marginTop = '24px';

  const vLabel = document.createElement('label');
  vLabel.className = 'upload-btn';
  vLabel.textContent = '+ إضافة فيديو (≤ 25MB)';

  const vInput = document.createElement('input');
  vInput.type = 'file';
  vInput.accept = MEDIA_ACCEPT.video;
  vInput.multiple = true;
  vInput.style.display = 'none';

  bindUpload(vInput, addVideo);

  vLabel.appendChild(vInput);
  vHeader.appendChild(vLabel);

  const vCount = document.createElement('span');
  vCount.className = 'media-count';
  vCount.textContent = `${videos.length} فيديو`;
  vHeader.appendChild(vCount);
  container.appendChild(vHeader);

  const vHint = document.createElement('p');
  vHint.className = 'media-hint';
  vHint.innerHTML =
    'الحد الأقصى 25MB للفيديو الواحد. يدعم MP4 وWebM وOGG حسب ترميز الملف وإمكانات المتصفح. ' +
    'يُنصح بضغط الفيديو قبل الرفع. أدوات مجانية: ' +
    '<a href="https://www.freeconvert.com/video-compressor" target="_blank" rel="noopener">FreeConvert</a>، ' +
    '<a href="https://www.veed.io/tools/video-compressor" target="_blank" rel="noopener">VEED</a>.';
  container.appendChild(vHint);

  if (videos.length === 0) {
    const vEmpty = document.createElement('p');
    vEmpty.className = 'media-empty';
    vEmpty.textContent = 'لا توجد فيديوهات بعد.';
    container.appendChild(vEmpty);
  } else {
    const vGrid = document.createElement('div');
    vGrid.className = 'media-grid';
    videos.forEach((m) => {
      const vCard = document.createElement('div');
      vCard.className = 'media-card';

      const v = document.createElement('video');
      v.src = m.url;
      v.preload = 'metadata';
      v.muted = true;
      v.playsInline = true;
      v.style.width = '100%';
      v.style.height = '90px';
      v.style.objectFit = 'cover';
      v.style.borderRadius = '6px';
      vCard.appendChild(v);

      const vName = document.createElement('div');
      vName.className = 'media-name';
      vName.textContent = m.name;
      vName.title = m.name;
      vCard.appendChild(vName);

      const vSize = document.createElement('div');
      vSize.className = 'media-size';
      vSize.textContent = formatBytes(m.size);
      vCard.appendChild(vSize);

      const vDel = document.createElement('button');
      vDel.textContent = '✕';
      vDel.className = 'delete-section-btn';
      vDel.title = 'حذف الفيديو';
      vDel.addEventListener('click', () => deleteFromLibrary(m));
      vCard.appendChild(vDel);

      vGrid.appendChild(vCard);
    });
    container.appendChild(vGrid);
  }

  const audioHeader = document.createElement('div');
  audioHeader.className = 'media-header';
  audioHeader.style.marginTop = '24px';
  const audioInput = document.createElement('input');
  audioInput.type = 'file';
  audioInput.multiple = true;
  audioInput.accept = MEDIA_ACCEPT.audio;
  audioInput.hidden = true;
  bindUpload(audioInput, addAudio);

  const upload = document.createElement('button');
  upload.type = 'button';
  upload.className = 'upload-btn';
  upload.textContent = '+ إضافة صوت';
  upload.addEventListener('click', () => audioInput.click());
  const audioCount = document.createElement('span');
  audioCount.className = 'media-count';
  audioCount.textContent = sounds.length + ' ملف صوتي';
  audioHeader.append(upload, audioInput, audioCount);
  const hintAudio = document.createElement('p');
  hintAudio.className = 'media-hint';
  hintAudio.textContent = 'MP3 وM4A وWAV وOGG وOpus وAAC وFLAC وWebM حسب دعم المتصفح.';
  container.append(audioHeader, hintAudio);
  for (const sound of sounds) {
    const row = document.createElement('div');
    row.className = 'audio-library-row';
    const name = document.createElement('bdi');
    name.textContent = sound.name + ' · ' + formatBytes(sound.size);
    const player = document.createElement('audio');
    player.controls = true;
    player.preload = 'none';
    player.src = sound.url;
    player.setAttribute('aria-label', sound.name);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'حذف';
    remove.addEventListener('click', () => deleteFromLibrary(sound));
    row.append(name, remove, player);
    container.appendChild(row);
  }
}

export { getMedia };
