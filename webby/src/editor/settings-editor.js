import { showSyncDialog, showConfirm } from '../ui/dialogs.js';
import { exportSync, importSyncFromFile, getSyncSummary } from '../fs/sync.js';
import { TEMPLATES } from '../core/templates.js';
import { getAllMedia, getMedia, isImageMedia } from '../core/media.js';
import { showGitLabGuide } from '../ui/dialogs.js';
import { comparePublications } from '../exporter/zip-exporter.js';
import { publicationMap, MAX_LINKS, announcementAddress, ANNOUNCEMENT, ANNOUNCEMENT_TAG } from '../core/site-map.js';
import { matchesLastExport } from '../exporter/wddp-exporter.js';
import { inspectWddpSite } from '../core/wddp-reader.js';
import { publicationBase } from '../renderer/page-renderer.js';

let settingsCounter = 0;
function nextSettingsId() {
  return `wb-settings-${++settingsCounter}`;
}

function newAdminId() {
  return 'admin_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function renderSettingsEditor(container, project, onChange) {
  container.innerHTML = '';
  const meta = project.meta;

  container.appendChild(
    makeField('اسم الموقع', 'text', meta.name, (val) => {
      meta.name = val;
      onChange({ preview: true });
    })
  );

  container.appendChild(
    makeField('اسم المستخدم (يظهر في البطاقات)', 'text', meta.username || '', (val) => {
      meta.username = val;
      onChange({ preview: true });
    })
  );

  container.appendChild(
    makeTextarea('وصف الموقع', meta.description || '', (val) => {
      meta.description = val;
      onChange({ preview: true });
    })
  );

  const mapEditor = makeMapEditor(project, onChange);
  const announcement = makeAnnouncementEditor(project, onChange);
  container.appendChild(
    makeField('رابط الموقع (URL) — لربط مجلد المشروع وروابط المنشورات', 'text', meta.link || '', (val) => {
      meta.link = val;
      mapEditor.refresh();
      announcement.refresh();
      onChange({ preview: true });
    })
  );
  container.appendChild(mapEditor.panel);
  container.appendChild(announcement.panel);

  container.appendChild(
    makeMediaSelect('اللوكو', meta.logo || '', (val) => {
      meta.logo = val;
      onChange({ preview: true });
    })
  );

  container.appendChild(
    makeMediaSelect('البانر', meta.banner || '', (val) => {
      meta.banner = val;
      onChange({ preview: true });
    })
  );

  container.appendChild(
    makeSelect(
      'اللغة',
      meta.language || 'ar',
      [
        { value: 'ar', label: 'العربية' },
        { value: 'en', label: 'English' },
        { value: 'fr', label: 'Français' },
        { value: 'es', label: 'Español' }
      ],
      (val) => {
        meta.language = val;
        onChange({ preview: true });
      }
    )
  );

  container.appendChild(
    makeSelect(
      'اتجاه النص',
      meta.direction || 'rtl',
      [
        { value: 'rtl', label: 'من اليمين لليسار (RTL)' },
        { value: 'ltr', label: 'من اليسار لليمين (LTR)' }
      ],
      (val) => {
        meta.direction = val;
        onChange({ preview: true });
      }
    )
  );

  const templateOptions = Object.values(TEMPLATES).map((t) => ({
    value: t.id,
    label: t.name
  }));

  container.appendChild(
    makeSelect('القالب', project.template, templateOptions, (val) => {
      project.template = val;
      onChange({ preview: true });
    })
  );

  container.appendChild(makePublicationReview());

  /* ============ GitLab ============ */
  container.appendChild(makeGitLabSection(meta, project, onChange));

  /* ============ المديرون ============ */
  container.appendChild(makeAdminsSection(meta, onChange));

  container.appendChild(makeSyncSection(onChange));
}

function makeMapEditor(project, onChange) {
  const settings = project.meta.publicMap || { listed: false, links: [] };
  const panel = document.createElement('details');
  panel.className = 'publication-review public-map';
  panel.innerHTML = `
    <summary>ظهور موقعي في خرائط Webby <small></small></summary>
    <label class="field checkbox"><input type="checkbox"> أسمح باكتشاف موقعي من خرائط المواقع الأخرى</label>
    <p>ضع هنا روابط عامة فقط. تظهر مع عنوان موقعي بعد التصدير والرفع. تبقى اشتراكاتي ومفضّلتي خاصة.</p>
    <p role="status" aria-live="polite"></p>`;
  const toggle = panel.querySelector('input');
  toggle.checked = settings.listed === true;
  const field = makeTextarea('مواقع أقترحها للزوار · رابط واحد في كل سطر (حتى ' + MAX_LINKS + ')',
    settings.links.join('\n'), value => {
      settings.links = value.split('\n');
      save();
    });
  const area = field.querySelector('textarea');
  area.dir = 'ltr';
  area.spellcheck = false;
  area.placeholder = 'https://example.org/studio/';
  const status = panel.querySelector('[role="status"]');
  panel.insertBefore(field, status);
  function refresh() {
    field.hidden = !toggle.checked;
    area.disabled = !toggle.checked;
    area.removeAttribute('aria-invalid');
    const summary = panel.querySelector('small');
    summary.textContent = 'متوقف';
    status.textContent = 'عند إيقاف الظهور تبقى الروابط في المشروع فقط. أعد رفع التصدير لتحديث الموقع المنشور.';
    if (!toggle.checked) return;
    try {
      const map = publicationMap(project, publicationBase(project.meta));
      if (!map.discovery.listed) {
        status.textContent = 'لن يُعلَن هذا الموقع حتى تضبط رابط نشر HTTPS عاماً ومستقلاً لهذه النسخة.';
        return;
      }
      const count = map.bundle.site_urls.length;
      summary.textContent = 'مفعّل';
      status.textContent = count ? 'عدد الروابط العامة بعد استبعاد التكرار وموقعك نفسه · ' + count :
        'يمكن اكتشاف موقعك عند وجود رابط إليه في خريطة أخرى. إضافة روابط هنا اختيارية.';
    } catch (error) {
      summary.textContent = 'راجع الروابط';
      area.setAttribute('aria-invalid', 'true');
      status.textContent = error.message;
    }
  }
  function save() {
    project.meta.publicMap = settings;
    refresh();
    onChange({ preview: false });
  }
  toggle.onchange = () => { settings.listed = toggle.checked; save(); };
  refresh();
  return { panel, refresh };
}

function makeAnnouncementEditor(project, onChange) {
  const panel = document.createElement('details');
  panel.className = 'publication-review public-map wb-announce';
  panel.innerHTML = `
    <summary>اكتشاف موقعي خارج الخرائط <small></small></summary>
    <label class="field checkbox"><input type="checkbox"> أسمح باكتشاف هذا العنوان عبر بصمة عامة</label>
    <bdi dir="ltr"></bdi>
    <p>تظهر البصمة في تعريف الموقع بعد التصدير والرفع. تختار بنفسك أين تنشر الإعلان.
      لإيقافه أزل الإذن وارفع النسخة الجديدة، ثم احذف الوسم أو المنشور من مصدره.</p>
    <button type="button" hidden>تحقّق من النسخة المنشورة وجهّز الإعلان</button>
    <p role="status"></p>
    <div hidden>
      <strong>اختر طريقة الإعلان</strong>
      <p>للمستودع العام في GitHub، ضع رابط موقعك في Website وأضف هذا الوسم إلى Topics في قسم About.</p>
      <code dir="ltr"></code>
      <p>أو انشر النص التالي علناً على Mastodon حتى لو كان مستودعك خاصاً. يبحث القارئ في المنشورات التي تصل إلى mastodon.social.</p>
      <textarea rows="2" dir="ltr" aria-label="نص الإعلان" readonly></textarea>
      <button type="button">نسخ نص الإعلان</button>
    </div>`;
  const toggle = panel.querySelector('input');
  const [verify, copy] = panel.querySelectorAll('button');
  const status = panel.querySelector('[role=status]');
  const output = panel.querySelector('div');
  const text = panel.querySelector('textarea');
  let request;
  function refresh() {
    request?.abort();
    const site = announcementAddress(project);
    toggle.disabled = !site;
    toggle.checked = !!site && project.meta.announcementUrl === site;
    panel.querySelector('small').textContent = toggle.checked ? 'مفعّل' : 'متوقف';
    panel.querySelector('bdi').textContent = site;
    verify.hidden = !toggle.checked;
    verify.disabled = false;
    output.hidden = true;
    text.value = '';
    status.textContent = !site ? 'اختر رابط نشر HTTPS عاماً ومستقلاً لهذه النسخة.' :
      toggle.checked ? 'احفظ المشروع، ثم صدّر الموقع وارفعه قبل التحقّق.' : '';
  }
  toggle.onchange = () => {
    project.meta.announcementUrl = toggle.checked ? announcementAddress(project) : '';
    refresh();
    onChange({ preview: false });
  };
  verify.onclick = async () => {
    refresh();
    if (!toggle.checked) return;
    request = new AbortController();
    const { signal } = request;
    const url = announcementAddress(project);
    verify.disabled = true;
    status.textContent = 'جارٍ فحص تعريف الموقع المنشور…';
    try {
      const { manifest } = await inspectWddpSite(url, { signal, fromAnnouncement: true });
      const matches = await matchesLastExport(project, manifest);
      if (signal.aborted || url !== announcementAddress(project) || project.meta.announcementUrl !== url) return;
      if (!matches) {
        status.textContent = 'تعذّر مطابقة الموقع بآخر تصدير من هذا المتصفح. تحقّق من رفع الحزمة الصحيحة واكتمال النشر.';
        return;
      }
      panel.querySelector('code').textContent = ANNOUNCEMENT;
      text.value = '#' + ANNOUNCEMENT_TAG + '\n' + url;
      output.hidden = false;
      status.textContent = 'طابقت النسخة المنشورة آخر تصدير. لم يُرسل أي إعلان.';
    } catch (error) {
      if (!signal.aborted) status.textContent = error.code === 'unlisted' ?
        'البصمة غير مفعّلة في النسخة المنشورة. صدّر الموقع وارفعه ثم أعد التحقّق.' :
        'تعذّر التحقّق من الموقع. ' + (error.name === 'SourceError' ? error.message : 'راجع الرابط والاتصال.');
    } finally {
      if (!signal.aborted) verify.disabled = false;
    }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = 'نُسخ النص. يمكنك نشره من حسابك.';
    } catch {
      text.select();
      status.textContent = 'انسخ النص المحدّد يدوياً.';
    }
  };
  refresh();
  return { panel, refresh };
}

function makePublicationReview() {
  const panel = document.createElement('details');
  panel.className = 'publication-review';
  panel.innerHTML = `
    <summary>مراجعة الملفات القديمة قبل تحديث الموقع</summary>
    <p>قد تبقى الملفات المحذوفة متاحة بروابطها إذا رفعت الحزمة الجديدة فوق القديمة.
      اختر حزمتي النشر بالترتيب لمقارنتهما على جهازك. لا تُرفع الملفات ولا تُحذف.</p>
    <label>الحزمة السابقة<input type="file" accept=".zip" /></label>
    <label>الحزمة الجديدة<input type="file" accept=".zip" /></label>
    <button type="button" disabled>مقارنة الحزمتين</button>
    <p role="status" aria-live="polite"></p>
    <pre dir="ltr" tabindex="0" aria-label="مسارات الملفات القديمة" hidden></pre>`;
  const [previous, next] = panel.querySelectorAll('input');
  const button = panel.querySelector('button');
  const status = panel.querySelector('[role="status"]');
  const list = panel.querySelector('pre');
  function reset() {
    button.disabled = !previous.files.length || !next.files.length;
    status.textContent = '';
    list.textContent = '';
    list.hidden = true;
  }
  panel.addEventListener('change', reset);
  button.addEventListener('click', async () => {
    reset();
    previous.disabled = next.disabled = button.disabled = true;
    status.textContent = 'تجري مقارنة مسارات الملفات…';
    try {
      const result = await comparePublications(previous.files[0], next.files[0]);
      const hint = result.verified ? '' : 'تعذّر مطابقة العنوان. تأكّد من أن الحزمتين للموقع نفسه. ';
      status.textContent = hint + (result.removed.length
        ? 'عدد الملفات الموجودة في الحزمة السابقة فقط ' + result.removed.length +
          '. راجع المسارات على الاستضافة قبل الإزالة، أو انشر في مجلد فارغ.'
        : 'جميع مسارات الحزمة السابقة موجودة في الحزمة الجديدة.');
      list.textContent = result.removed.join('\n');
      list.hidden = !result.removed.length;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      previous.disabled = next.disabled = button.disabled = false;
    }
  });
  return panel;
}

/* ============ Admins UI ============ */

function makeAdminsSection(meta, onChange) {
  if (!Array.isArray(meta.admins)) meta.admins = [];

  const wrap = document.createElement('div');
  wrap.className = 'admins-section';

  const title = document.createElement('h3');
  title.textContent = 'المديرون';
  wrap.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'admins-hint';
  hint.textContent =
    'أضف أسماء المدراء وصورهم. ستظهر هذه الأسماء في قائمة عند تحرير كل بطاقة.';
  wrap.appendChild(hint);

  const list = document.createElement('div');
  list.className = 'admins-list';

  function rebuild() {
    list.innerHTML = '';

    if (meta.admins.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'admins-empty';
      empty.textContent = 'لا يوجد مديرون بعد.';
      list.appendChild(empty);
      return;
    }

    meta.admins.forEach((admin, index) => {
      const box = document.createElement('div');
      box.className = 'admin-box';

      const header = document.createElement('div');
      header.className = 'admin-header';

      const label = document.createElement('span');
      label.textContent = `مدير ${index + 1}`;
      header.appendChild(label);

      const removeBtn = document.createElement('button');
      removeBtn.textContent = 'حذف';
      removeBtn.className = 'danger';
      removeBtn.addEventListener('click', () => {
        meta.admins.splice(index, 1);
        rebuild();
        onChange({ preview: true });
      });
      header.appendChild(removeBtn);

      box.appendChild(header);

      const nameWrap = document.createElement('label');
      nameWrap.className = 'field';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = 'الاسم';
      nameWrap.appendChild(nameSpan);
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.id = nextSettingsId();
      nameInput.name = nameInput.id;
      nameInput.placeholder = 'مثال: hassan';
      nameInput.value = admin.name || '';
      nameInput.addEventListener('input', () => {
        admin.name = nameInput.value;
        onChange({ preview: true });
      });
      nameWrap.appendChild(nameInput);
      box.appendChild(nameWrap);

      box.appendChild(
        makeMediaSelect('الصورة', admin.image || '', (val) => {
          admin.image = val;
          onChange({ preview: true });
        })
      );

      list.appendChild(box);
    });
  }

  rebuild();
  wrap.appendChild(list);

  const addBtn = document.createElement('button');
  addBtn.textContent = '+ إضافة مدير';
  addBtn.className = 'add-section';
  addBtn.addEventListener('click', () => {
    meta.admins.push({ id: newAdminId(), name: '', image: '' });
    rebuild();
    onChange({ preview: true });
  });
  wrap.appendChild(addBtn);

  return wrap;
}

/* ============ Helpers ============ */

function makeField(label, type, value, onInput) {
  const wrap = document.createElement('label');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = label;
  const input = document.createElement('input');
  input.type = type;
  input.id = nextSettingsId();
  input.name = input.id;
  input.value = value || '';
  input.addEventListener('input', () => onInput(input.value));
  wrap.appendChild(span);
  wrap.appendChild(input);
  return wrap;
}

function makeTextarea(label, value, onInput) {
  const wrap = document.createElement('label');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = label;
  const area = document.createElement('textarea');
  area.id = nextSettingsId();
  area.name = area.id;
  area.rows = 3;
  area.value = value || '';
  area.addEventListener('input', () => onInput(area.value));
  wrap.appendChild(span);
  wrap.appendChild(area);
  return wrap;
}

function makeSelect(label, value, options, onChange) {
  const wrap = document.createElement('label');
  wrap.className = 'field';
  const span = document.createElement('span');
  span.textContent = label;
  const select = document.createElement('select');
  select.id = nextSettingsId();
  select.name = select.id;
  options.forEach((opt) => {
    const option = document.createElement('option');
    option.value = opt.value;
    option.textContent = opt.label;
    if (opt.value === value) option.selected = true;
    select.appendChild(option);
  });
  select.addEventListener('change', () => onChange(select.value));
  wrap.appendChild(span);
  wrap.appendChild(select);
  return wrap;
}

function makeMediaSelect(label, value, onChange) {
  const wrap = document.createElement('label');
  wrap.className = 'field';

  const span = document.createElement('span');
  span.textContent = label;

  const select = document.createElement('select');
  select.id = nextSettingsId();
  select.name = select.id;

  const none = document.createElement('option');
  none.value = '';
  none.textContent = '— بدون —';
  select.appendChild(none);

  getAllMedia().filter(isImageMedia).forEach((m) => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    select.appendChild(opt);
  });
  select.value = value || '';

  const preview = document.createElement('div');
  preview.className = 'settings-media-preview-wrap';

  function updatePreview() {
    preview.innerHTML = '';
    if (!select.value) return;
    const m = getMedia(select.value);
    if (!m) return;
    const img = document.createElement('img');
    img.src = m.url;
    img.className = 'settings-media-preview';
    preview.appendChild(img);
  }

  select.addEventListener('change', () => {
    onChange(select.value || '');
    updatePreview();
  });

  wrap.appendChild(span);
  wrap.appendChild(select);
  wrap.appendChild(preview);
  updatePreview();
  return wrap;
}
function makeSyncSection(onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'sync-section';

  const title = document.createElement('h3');
  title.textContent = 'المزامنة والنسخ الاحتياطي';
  wrap.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'sync-section-hint';
  hint.textContent =
    'انسخ إعداداتك (المواقع المحفوظة، الاشتراكات، المفاتيح) إلى ملف، أو استعدها على أي جهاز آخر.';
  wrap.appendChild(hint);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sync-open-btn';
  btn.innerHTML = '<span>🔄</span> Sync';
  btn.addEventListener('click', async () => {
    const summary = getSyncSummary();

    await showSyncDialog({
      summary,
      onExport: async () => {
        exportSync();
        await showConfirm('تم تصدير الإعدادات إلى ملف.', 'حسنًا');
      },
      onImport: async () => {
        try {
          const result = await importSyncFromFile({ merge: true });
          await showConfirm(
            `تم الاستيراد: ${result.bookmarks.length} مواقع، ${result.subscriptions.length} اشتراكات.`,
            'حسنًا'
          );
          if (onChange) onChange();
        } catch (err) {
          await showConfirm('فشل الاستيراد: ' + err.message, 'حسنًا');
        }
      }
    });
  });
  wrap.appendChild(btn);

  return wrap;
}
function makeGitLabSection(meta, project, onChange) {
  if (!meta.gitlab || typeof meta.gitlab !== 'object') {
    meta.gitlab = { username: '', project: '' };
  }

  const wrap = document.createElement('div');
  wrap.className = 'gitlab-section';

  const title = document.createElement('h3');
  title.textContent = 'النشر على GitLab Pages';
  wrap.appendChild(title);

  const hint = document.createElement('p');
  hint.className = 'gitlab-hint';
  hint.textContent =
    'أدخل اسم المستخدم والمشروع لتخصيص روابط الدليل. لتجهيز الملفات اختر GitLab Pages عند تصدير الموقع للنشر، ثم ارفعها يدويًا.';
  wrap.appendChild(hint);

  // Username
  const userWrap = document.createElement('label');
  userWrap.className = 'field';
  const userSpan = document.createElement('span');
  userSpan.textContent = 'اسم المستخدم على GitLab';
  userWrap.appendChild(userSpan);
  const userInput = document.createElement('input');
  userInput.type = 'text';
  userInput.id = 'gitlab-username';
  userInput.name = 'gitlab-username';
  userInput.placeholder = 'مثال: hn_animation';
  userInput.value = meta.gitlab.username || '';
  userInput.addEventListener('input', () => {
    meta.gitlab.username = userInput.value.trim();
    onChange();
  });
  userWrap.appendChild(userInput);
  wrap.appendChild(userWrap);

  // Project name
  const projWrap = document.createElement('label');
  projWrap.className = 'field';
  const projSpan = document.createElement('span');
  projSpan.textContent = 'اسم المشروع على GitLab';
  projWrap.appendChild(projSpan);
  const projInput = document.createElement('input');
  projInput.type = 'text';
  projInput.id = 'gitlab-project';
  projInput.name = 'gitlab-project';
  projInput.placeholder = 'مثال: hn_animation-site';
  projInput.value = meta.gitlab.project || '';
  projInput.addEventListener('input', () => {
    meta.gitlab.project = projInput.value.trim();
    onChange();
  });
  projWrap.appendChild(projInput);
  wrap.appendChild(projWrap);

  // Button
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'gitlab-guide-btn';
  btn.innerHTML = '<span>📖</span> افتح دليل النشر';
  btn.addEventListener('click', () => {
    const username = meta.gitlab.username.trim();
    const projectName = meta.gitlab.project.trim();

    if (!username || !projectName) {
      showConfirm(
        'املأ اسم المستخدم واسم المشروع أولًا.',
        'حسنًا'
      );
      return;
    }

    showGitLabGuide({ username, project: projectName });
  });
  wrap.appendChild(btn);

  return wrap;
}
