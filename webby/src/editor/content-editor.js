import { SECTION_TYPES, isCollection, newPostId, orderedPosts, postSortMode } from '../core/sections.js';
import {
  getAllMedia, getMedia, matchesMedia, addMedia, addVideo, addAudio,
  MEDIA_ACCEPT, VIDEO_MAX_MB
} from '../core/media.js';
import { postBlocks, setPostBlocks } from '../core/project-serializer.js';
import { showConfirm } from '../ui/dialogs.js';

let fieldCounter = 0;
function nextFieldId(prefix = 'wb-field') {
  return `${prefix}-${++fieldCounter}`;
}

export function renderSectionEditor(container, section, onChange, project, runAction = fn => fn()) {
  const def = SECTION_TYPES[section.type];
  if (!def) {
    container.innerHTML = '<p>نوع قسم غير معروف.</p>';
    return;
  }

  container.innerHTML = '';

  container.appendChild(
    makeTextarea('العنوان', section.title, (val) => {
      section.title = val;
      section.content.title = val;
      onChange({ sidebar: true });
    }, true)
  );

  container.appendChild(
    makeCheckbox('ظاهر في الموقع', section.visible, (val) => {
      section.visible = val;
      onChange({ sidebar: true });
    })
  );

  if (section.type === 'home' || section.type === 'about') {
    container.appendChild(
      makeTextarea('النص', section.content.body, (val) => {
        section.content.body = val;
        onChange();
      })
    );
    return;
  }

  if (section.type === 'contact') {
    container.appendChild(
      makeField('البريد الإلكتروني', 'email', section.content.email, (val) => {
        section.content.email = val;
        onChange();
      })
    );
    return;
  }

  if (isCollection(section.type)) {
    renderItemsEditor(container, section, onChange, project, runAction);
  }
}

function renderItemsEditor(container, section, onChange, project, runAction) {
  if (!Array.isArray(section.content.items)) section.content.items = [];

  const admins = project?.meta?.admins || [];

  const wrapper = document.createElement('div');
  wrapper.className = 'items-editor';

  const content = section.content;
  const toolbar = document.createElement('div');
  toolbar.className = 'post-toolbar';
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'new-post';
  addBtn.textContent = '+ إضافة منشور';
  const sort = document.createElement('select');
  sort.setAttribute('aria-label', 'ترتيب المنشورات');
  sort.title = 'ترتيب المنشورات';
  sort.add(new Option('الأحدث أولاً', 'newest'));
  sort.add(new Option('الأقدم أولاً', 'oldest'));
  sort.add(new Option('ترتيب يدوي', 'manual'));
  sort.value = postSortMode(content);
  toolbar.append(addBtn, sort);
  wrapper.appendChild(toolbar);

  function saveOrder(order) {
    order.forEach((item, index) => { item.manualOrder = index; });
  }

  const editors = new Map();
  function arrange(focusItem) {
    const order = orderedPosts(content);
    order.forEach((item, index) => {
      if (!editors.has(item)) editors.set(item, buildPost(item));
      const { box, label, moves, up, down } = editors.get(item);
      label.textContent = 'منشور ' + (index + 1);
      moves.hidden = sort.value !== 'manual';
      up.disabled = index === 0;
      down.disabled = index === order.length - 1;
      const current = wrapper.children[index + 1];
      if (current !== box) wrapper.insertBefore(box, current || null);
    });
    if (focusItem) {
      const { box } = editors.get(focusItem);
      box.scrollIntoView({ block: 'nearest' });
      box.querySelector('.post-title').focus({ preventScroll: true });
    }
  }

  function movePost(item, delta) {
    const order = orderedPosts(content);
    const from = order.indexOf(item);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, item);
    saveOrder(order);
    arrange();
    const { box, up, down } = editors.get(item);
    box.querySelector('.item-header').scrollIntoView({ block: 'nearest' });
    const target = delta < 0 ? up : down;
    (target.disabled ? (delta < 0 ? down : up) : target).focus({ preventScroll: true });
    onChange();
  }

  sort.addEventListener('change', () => {
    if (sort.value === 'manual' && !content.items.some(item => Number.isFinite(item.manualOrder))) {
      saveOrder(orderedPosts(content));
    }
    content.postSort = sort.value;
    arrange();
    onChange();
  });

  addBtn.addEventListener('click', () => {
    const now = new Date();
    const item = {
      id: newPostId(), title: '', blocks: [], tags: [], authorId: '',
      date: new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    };
    if (sort.value === 'manual' || content.items.some(post => Number.isFinite(post.manualOrder))) {
      item.manualOrder = content.items.reduce((min, post) => Math.min(min, post.manualOrder ?? 0), 0) - 1;
    }
    content.items.push(item);
    arrange(item);
    onChange();
  });

  function buildPost(item) {
    const box = document.createElement('div');
    box.className = 'item-box';

    const header = document.createElement('div');
    header.className = 'item-header';

    const label = document.createElement('span');
    const moves = document.createElement('span');
    moves.className = 'wb-post-moves';
    const up = actionButton('نقل المنشور لأعلى', () => movePost(item, -1), 'up', true);
    const down = actionButton('نقل المنشور لأسفل', () => movePost(item, 1), 'down', true);
    moves.append(up, down);
    header.append(label, moves);

    const removeBtn = document.createElement('button');
    removeBtn.textContent = 'حذف';
    removeBtn.className = 'danger';
    removeBtn.type = 'button';
    removeBtn.addEventListener('click', async () => {
      if (!await showConfirm('حذف المنشور ومحتواه؟ تبقى الملفات في مكتبة المشروع.', 'حذف المنشور')) return;
      const index = content.items.indexOf(item);
      if (index < 0) return;
      content.items.splice(index, 1);
      editors.delete(item);
      box.remove();
      arrange();
      onChange();
    });
    header.appendChild(removeBtn);

    const titleInput = document.createElement('textarea');
    setupTitle(titleInput, 'post-title');
    titleInput.id = nextFieldId('item-title');
    titleInput.name = titleInput.id;
    titleInput.placeholder = 'عنوان المنشور';
    titleInput.setAttribute('aria-label', titleInput.placeholder);
    titleInput.value = item.title || '';
    titleInput.addEventListener('input', () => {
      item.title = titleInput.value;
      onChange();
    });

    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.setAttribute('aria-label', 'تاريخ النشر');
    dateInput.id = nextFieldId('item-date');
    dateInput.name = dateInput.id;
    dateInput.value = item.date || '';
    dateInput.addEventListener('input', () => {
      item.date = dateInput.value;
      onChange();
    });
    dateInput.addEventListener('change', () => {
      if (sort.value === 'manual') return;
      arrange();
      header.scrollIntoView({ block: 'nearest' });
    });

    // ===== Author dropdown =====
    let authorLabel = null;
    if (admins.length > 0) {
      authorLabel = document.createElement('label');
      authorLabel.className = 'field';
      const authorSpan = document.createElement('span');
      authorSpan.textContent = 'الكاتب';
      authorLabel.appendChild(authorSpan);

      const authorSelect = document.createElement('select');
      authorSelect.id = nextFieldId('item-author');
      authorSelect.name = authorSelect.id;

      const none = document.createElement('option');
      none.value = '';
      none.textContent = '— بدون —';
      authorSelect.appendChild(none);

      admins.forEach((a) => {
        const opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = a.name || '(بدون اسم)';
        authorSelect.appendChild(opt);
      });

      authorSelect.value = item.authorId || '';
      authorSelect.addEventListener('change', () => {
        item.authorId = authorSelect.value || '';
        onChange();
      });

      authorLabel.appendChild(authorSelect);
    }

    const tagsInput = document.createElement('input');
    tagsInput.type = 'text';
    tagsInput.setAttribute('aria-label', 'وسوم المنشور');
    tagsInput.id = nextFieldId('item-tags');
    tagsInput.name = tagsInput.id;
    tagsInput.placeholder = 'الوسوم (مفصولة بفواصل): art, tutorial';
    tagsInput.value = Array.isArray(item.tags) ? item.tags.join(', ') : '';
    tagsInput.addEventListener('input', () => {
      item.tags = tagsInput.value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      onChange();
    });

    const visibility = makeCheckbox('إظهار المنشور', item.visible !== false, value => {
      item.visible = value;
      onChange();
    });
    header.insertBefore(visibility, removeBtn);
    const details = document.createElement('details');
    details.className = 'post-details';
    const summary = document.createElement('summary');
    summary.textContent = authorLabel ? 'الكاتب والتاريخ والوسوم' : 'التاريخ والوسوم';
    details.append(summary, dateInput);
    if (authorLabel) details.appendChild(authorLabel);
    details.appendChild(tagsInput);
    box.append(header, titleInput, buildComposer(item, onChange, runAction), details);
    return { box, label, moves, up, down };
  }

  container.appendChild(wrapper);
  arrange();
}

const blockLabels = { text: 'فقرة', image: 'صورة', video: 'فيديو', audio: 'صوت' };
const uploaders = { image: addMedia, video: addVideo, audio: addAudio };
const symbols = {
  text: 'M4 5h16M4 12h16M4 19h10',
  image: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M15 8h.1',
  video: 'M3 5h12v14H3zM15 10l6-4v12l-6-4',
  audio: 'M3 10v4m4-9v14m5-17v20m5-15v10m4-7v4',
  up: 'M6 14l6-6 6 6',
  down: 'M6 10l6 6 6-6',
  remove: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5'
};

function actionButton(label, action, icon, iconOnly = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'post-action';
  if (icon) {
    button.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${symbols[icon]}"/></svg>`;
  }
  if (iconOnly) {
    button.setAttribute('aria-label', label);
    button.title = label;
  } else {
    button.append(label);
  }
  button.addEventListener('click', action);
  return button;
}

function buildComposer(item, onChange, runAction) {
  const blocks = postBlocks(item);
  const composer = document.createElement('div');
  composer.className = 'post-composer';
  const list = document.createElement('ol');
  list.className = 'post-blocks';
  list.setAttribute('aria-label', 'ترتيب محتوى المنشور');
  const tools = document.createElement('div');
  tools.className = 'post-insert';
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'إضافة إلى المنشور');
  const status = document.createElement('p');
  status.className = 'post-status';
  status.setAttribute('role', 'status');

  function changed() {
    setPostBlocks(item, blocks);
    onChange();
  }

  function redraw(index, edit = false) {
    drawList();
    changed();
    requestAnimationFrame(() => {
      const row = list.children[index];
      const target = edit ? row?.querySelector('textarea,select') : row;
      (target || tools.firstElementChild)?.focus({ preventScroll: true });
      (row || tools).scrollIntoView({ block: 'nearest' });
    });
  }

  function move(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= blocks.length) return;
    const [moving] = blocks.splice(index, 1);
    blocks.splice(to, 0, moving);
    redraw(to);
  }

  function makePicker(block, index, poster = false) {
    const type = poster ? 'image' : block.type;
    const key = poster ? 'posterId' : 'mediaId';
    const picker = document.createElement('div');
    picker.className = 'post-picker';
    const select = document.createElement('select');
    select.id = nextFieldId('post-media');
    select.setAttribute('aria-label', poster ? 'غلاف الفيديو' : 'اختيار من المكتبة');
    function fillOptions() {
      const selected = block[key] || '';
      select.replaceChildren(new Option(poster ? 'غلاف تلقائي من الفيديو' : 'اختر من المكتبة', ''));
      if (!poster) select.options[0].disabled = true;
      for (const media of getAllMedia()) {
        if (matchesMedia(media, type)) select.add(new Option(media.name, media.id));
      }
      if (selected && !matchesMedia(getMedia(selected), type)) {
        select.add(new Option('الملف غير متاح، اختر بديلاً', selected));
      }
      select.value = selected;
    }
    fillOptions();
    // Another post can add a library file without rebuilding this editor.
    select.addEventListener('focus', fillOptions);
    select.addEventListener('change', () => {
      block[key] = select.value;
      redraw(index);
    });

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = MEDIA_ACCEPT[type];
    input.multiple = !poster && !block.mediaId;
    input.hidden = true;
    const upload = actionButton(block[key] ? 'استبدال' : 'رفع', () => input.click(), 'upload');
    upload.title = input.multiple ? 'اختيار ملف أو عدة ملفات من الجهاز' : 'اختيار ملف من الجهاز';
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      if (!files.length || !composer.isConnected) return;
      runAction(async () => {
        const ids = [], errors = [];
        for (const file of files) {
          status.textContent = 'جارٍ تجهيز ' + file.name;
          try {
            ids.push(await uploaders[type](file));
          } catch (err) {
            errors.push(file.name + ' — ' + err.message);
          }
        }
        if (ids.length) {
          block[key] = ids.shift();
          const extra = ids.map(mediaId => ({ type, mediaId, visible: block.visible !== false }));
          blocks.splice(index + 1, 0, ...extra);
          redraw(index);
        } else {
          updateStatus();
        }
        if (errors.length) await showConfirm(errors.join(' • '), 'حسنًا');
      });
    });
    picker.append(select, upload, input);
    return picker;
  }

  function appendMedia(row, block, index) {
    const media = getMedia(block.mediaId);
    if (matchesMedia(media, block.type)) {
      const preview = document.createElement(block.type === 'image' ? 'img' : block.type);
      preview.className = 'post-preview';
      if (block.type === 'image') {
        preview.alt = block.alt || media.name;
        preview.loading = 'lazy';
      } else {
        preview.controls = true;
        preview.preload = block.type === 'video' ? 'metadata' : 'none';
        preview.playsInline = true;
        preview.setAttribute('aria-label', media.name);
        const poster = getMedia(block.posterId);
        if (block.type === 'video' && block.posterVisible !== false && matchesMedia(poster, 'image')) {
          preview.poster = poster.url;
        }
      }
      preview.src = media.url;
      row.appendChild(preview);
    }
    row.appendChild(makePicker(block, index));
    if (block.type === 'image' && block.mediaId) {
      const alt = document.createElement('input');
      alt.type = 'text';
      alt.dir = 'auto';
      alt.placeholder = 'نص بديل للصورة (اختياري)';
      alt.setAttribute('aria-label', alt.placeholder);
      alt.value = block.alt || '';
      alt.addEventListener('input', () => { block.alt = alt.value; changed(); });
      row.appendChild(alt);
    }
    if (block.type === 'video') {
      const info = document.createElement('small');
      info.textContent = block.mediaId ? 'غلاف الفيديو' : 'MP4 أو WebM أو OGG حتى ' + VIDEO_MAX_MB + ' MB';
      row.appendChild(info);
      if (block.mediaId) {
        row.appendChild(makePicker(block, index, true));
        if (block.posterId) {
          row.appendChild(makeCheckbox('إظهار الغلاف المخصّص', block.posterVisible !== false, visible => {
            block.posterVisible = visible;
            redraw(index);
          }));
        }
      }
    }
  }

  function updateStatus() {
    const hidden = blocks.filter(block => block.visible === false).length;
    const incomplete = blocks.some(block => block.type !== 'text' && !matchesMedia(getMedia(block.mediaId), block.type));
    status.textContent = !blocks.length ? 'أضف فقرة أو وسائط لبناء المنشور.' :
      incomplete ? 'اختر ملفاً لكل مرفق فارغ أو غير متاح.' :
      hidden ? 'الأجزاء المخفية عن الزائر ' + hidden + ' من ' + blocks.length :
      'رتّب المحتوى بالأسهم. تظهر الأجزاء للزائر بهذا الترتيب.';
  }

  function drawList() {
    list.querySelectorAll('video,audio').forEach(player => player.pause());
    list.replaceChildren();
    blocks.forEach((block, index) => {
      const row = document.createElement('li');
      row.className = 'post-block';
      row.tabIndex = -1;
      const header = document.createElement('div');
      header.className = 'post-block-head';
      const label = document.createElement('strong');
      label.textContent = (index + 1) + ' · ' + blockLabels[block.type];
      const up = actionButton('نقل لأعلى', () => move(index, -1), 'up', true);
      const down = actionButton('نقل لأسفل', () => move(index, 1), 'down', true);
      up.disabled = index === 0;
      down.disabled = index === blocks.length - 1;
      const toggle = actionButton('', () => {
        block.visible = block.visible === false;
        syncVisibility();
        updateStatus();
        changed();
      });
      function syncVisibility() {
        const visible = block.visible !== false;
        row.classList.toggle('is-private', !visible);
        toggle.textContent = visible ? 'ظاهر' : 'مخفي';
        toggle.title = visible ? 'إخفاء عن الزائر' : 'إظهار للزائر';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.classList.add('post-visibility');
      }
      syncVisibility();

      const remove = actionButton('حذف من المنشور', async () => {
        if (block.type === 'text' && block.text.trim() &&
            !await showConfirm('حذف هذه الفقرة من المنشور؟', 'حذف الفقرة')) return;
        blocks.splice(index, 1);
        redraw(Math.min(index, blocks.length - 1));
      }, 'remove', true);
      remove.classList.add('post-remove');
      header.append(label, toggle, up, down, remove);
      row.appendChild(header);
      if (block.type === 'text') {
        const area = document.createElement('textarea');
        area.dir = 'auto';
        area.rows = 4;
        area.placeholder = 'اكتب نص الفقرة…';
        area.setAttribute('aria-label', label.textContent);
        area.value = block.text;
        area.addEventListener('input', () => {
          block.text = area.value;
          changed();
        });
        row.appendChild(area);
      } else {
        appendMedia(row, block, index);
      }
      list.appendChild(row);
    });
    updateStatus();
  }

  for (const [type, name] of Object.entries(blockLabels)) {
    const add = actionButton(name, () => {
      blocks.push(type === 'text' ? { type, text: '', visible: true } : { type, mediaId: '', visible: true });
      redraw(blocks.length - 1, true);
    }, type);
    add.setAttribute('aria-label', 'إضافة ' + name);
    tools.appendChild(add);
  }
  composer.append(list, tools, status);
  drawList();
  return composer;
}

function makeField(label, type, value, onInput) {
  const wrap = document.createElement('label');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = label;
  const input = document.createElement('input');
  input.type = type;
  input.id = nextFieldId('field');
  input.name = input.id;
  input.value = value || '';
  input.addEventListener('input', () => onInput(input.value));
  wrap.appendChild(span);
  wrap.appendChild(input);
  return wrap;
}

function setupTitle(area, className) {
  area.className = className;
  area.rows = 2;
  area.dir = 'auto';
  if (!CSS.supports('field-sizing', 'content')) {
    const fit = () => {
      if (!area.clientWidth) return;
      area.style.height = 'auto';
      area.style.height = (area.scrollHeight + 2) + 'px';
    };
    area.addEventListener('input', fit);
    area.addEventListener('focus', fit);
    requestAnimationFrame(fit);
  }
}

function makeTextarea(label, value, onInput, isTitle = false) {
  const wrap = document.createElement('label');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = label;
  const area = document.createElement('textarea');
  area.id = nextFieldId('textarea');
  area.name = area.id;
  area.rows = 5;
  area.value = value || '';
  if (isTitle) setupTitle(area, 'section-title');
  area.addEventListener('input', () => onInput(area.value));
  wrap.appendChild(span);
  wrap.appendChild(area);
  return wrap;
}

function makeCheckbox(label, checked, onInput) {
  const wrap = document.createElement('label');
  wrap.className = 'field checkbox';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = nextFieldId('checkbox');
  input.name = input.id;
  input.checked = !!checked;
  input.addEventListener('change', () => onInput(input.checked));
  const span = document.createElement('span');
  span.textContent = label;
  wrap.appendChild(input);
  wrap.appendChild(span);
  return wrap;
}
