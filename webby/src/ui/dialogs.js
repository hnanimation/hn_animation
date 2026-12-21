function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showConfirm(message, okLabel = 'تأكيد') {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal">
        <p>${escapeHtml(message)}</p>
        <div class="modal-actions">
          <button class="cancel">إلغاء</button>
          <button class="ok danger">${escapeHtml(okLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const close = (val) => {
      overlay.remove();
      resolve(val);
    };

    overlay.querySelector('.ok').addEventListener('click', () => close(true));
    overlay.querySelector('.cancel').addEventListener('click', () => close(false));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(false);
    });
    document.addEventListener('keydown', function onKey(e) {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKey);
        close(false);
      }
    });
  });
}

// إغلاق الحوار أو الضغط على Escape يبقي المشروع الحالي كما هو.
export function askBeforeSwitch(projectName) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal';
    dialog.dir = 'rtl';
    dialog.innerHTML = `
      <form method="dialog">
        <p>توجد تغييرات غير محفوظة في «${escapeHtml(projectName)}».</p>
        <div class="modal-actions" style="flex-wrap: wrap">
          <button value="cancel">إلغاء</button>
          <button value="discard" class="danger">المتابعة دون حفظ</button>
          <button value="save" class="ok" autofocus>حفظ التغييرات</button>
        </div>
      </form>
    `;
    document.body.appendChild(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue || 'cancel');
    }, { once: true });
    dialog.showModal();
  });
}

export function showPrompt(message, defaultValue = '') {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal">
        <p>${escapeHtml(message)}</p>
        <input type="text" value="${escapeHtml(defaultValue)}" />
        <div class="modal-actions">
          <button class="cancel">إلغاء</button>
          <button class="ok">موافق</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('input');
    input.id = 'wb-dialog-input';
    input.name = 'wb-dialog-input';
    input.focus();
    input.select();

    const close = (val) => {
      overlay.remove();
      resolve(val);
    };

    overlay.querySelector('.ok').addEventListener('click', () => close(input.value));
    overlay.querySelector('.cancel').addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(null);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') close(input.value);
      if (e.key === 'Escape') close(null);
    });
  });
}

export function showSelect(message, options) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const opts = options
      .map(
        (opt, i) =>
          `<option value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</option>`
      )
      .join('');

    overlay.innerHTML = `
      <div class="modal">
        <p>${escapeHtml(message)}</p>
        <select>${opts}</select>
        <div class="modal-actions">
          <button class="cancel">إلغاء</button>
          <button class="ok">موافق</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

        const select = overlay.querySelector('select');
    select.id = 'wb-dialog-select';
    select.name = 'wb-dialog-select';
    select.focus();

    const close = (val) => {
      overlay.remove();
      resolve(val);
    };

    overlay.querySelector('.ok').addEventListener('click', () => close(select.value));
    overlay.querySelector('.cancel').addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(null);
    });
  });
}
/* ============ Sync Dialog ============ */

export function showSyncDialog({ summary, onExport, onImport }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const summaryHtml = summary
      ? `
        <div class="sync-summary">
          <div class="sync-stat"><strong>${summary.bookmarks}</strong><span>مواقع محفوظة</span></div>
          <div class="sync-stat"><strong>${summary.subscriptions}</strong><span>اشتراكات</span></div>
          <div class="sync-stat"><strong>${summary.api_keys}</strong><span>مفاتيح API</span></div>
          <div class="sync-stat"><strong>${summary.communities}</strong><span>مجتمعات</span></div>
        </div>
      `
      : '';

    overlay.innerHTML = `
      <div class="modal sync-modal">
        <h2 class="sync-title">مزامنة إعداداتك</h2>
        <p class="sync-hint">انسخ بياناتك إلى ملف، أو استعدها من نسخة سابقة.</p>

        ${summaryHtml}

        <button class="sync-action" id="sync-export">
          <span class="sync-action-icon">📤</span>
          <span class="sync-action-text">
            <strong>تصدير إعداداتي</strong>
            <small>ينزّل ملف webby-sync.json</small>
          </span>
        </button>

        <button class="sync-action" id="sync-import">
          <span class="sync-action-icon">📥</span>
          <span class="sync-action-text">
            <strong>استيراد من ملف</strong>
            <small>اختر ملف webby-sync.json</small>
          </span>
        </button>

        <div class="modal-actions" style="margin-top:16px;">
          <button class="cancel">إغلاق</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const close = () => {
      overlay.remove();
      resolve();
    };

    overlay.querySelector('#sync-export').addEventListener('click', async () => {
      try {
        await onExport();
        close();
      } catch (err) {
        console.error(err);
      }
    });

    overlay.querySelector('#sync-import').addEventListener('click', async () => {
      try {
        await onImport();
        close();
      } catch (err) {
        console.error(err);
      }
    });

    overlay.querySelector('.cancel').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    document.addEventListener('keydown', function onKey(e) {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKey);
        close();
      }
    });
  });
}

export function chooseSaveMode({ name, location, legacy, portable, creating }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal export-target save-mode';
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-labelledby', 'save-mode-title');
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="save-mode-title">حفظ الموقع</h2>
      <p class="save-location"><bdi>${escapeHtml(location || name)}</bdi></p>
      <button class="save-option" value="offline" autofocus>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18"/></svg>
        <span><strong>حفظ أوفلاين للتحرير</strong>
        <small>${portable ? 'حزمة .webby' : legacy ? 'مشروعك الخاص' : 'مجلد Offline'} مع كل الوسائط والمحتوى المخفي.</small></span>
      </button>
      <button class="save-option" value="online">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18"/></svg>
        <span><strong>حفظ أونلاين للنشر</strong>
        <small>يحفظ التحرير أولاً ثم يجهّز ${portable ? 'ملف ZIP' : legacy ? 'ملفات النشر' : 'مجلد Online'} بالمحتوى العام فقط.</small></span>
      </button>
      ${legacy ? '<label><input type="checkbox" name="unify"><span>جمع النسختين في مجلد جديد<small>يصبح مجلد العمل الأساسي وتبقى الملفات القديمة في مكانها.</small></span></label>' : ''}
      <p class="save-hint">${creating ? 'اختر مكانًا خارج مستودع النشر لإنشاء مجلد المشروع. ' : ''}الرفع إلى الاستضافة يدوي. ارفع ملفات النشر فقط.</p>
      <div class="modal-actions"><button value="cancel">إلغاء</button></div>
    </form>`;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => {
      const mode = dialog.returnValue;
      const unify = !!dialog.querySelector('[name="unify"]')?.checked;
      dialog.remove();
      resolve(['offline', 'online'].includes(mode) ? { mode, unify } : null);
    };
    dialog.showModal();
  });
}

export function choosePublicationTarget({ address, suggested }, folder = false) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal export-target';
    dialog.dir = 'rtl';
    dialog.setAttribute('aria-labelledby', 'export-target-title');
    dialog.innerHTML = `
      <form method="dialog">
        <h2 id="export-target-title">أين ستنشر موقعك؟</h2>
        <p class="export-address" dir="ltr"></p>
        <label>
          <input type="radio" name="hosting" value="github">
          <span><strong dir="ltr">GitHub Pages</strong>
            <small>ملفات الموقع مع <bdi dir="ltr">.nojekyll</bdi> في جذر المستودع.</small></span>
        </label>
        <label>
          <input type="radio" name="hosting" value="gitlab">
          <span><strong dir="ltr">GitLab Pages</strong>
            <small>مجلد <bdi dir="ltr">public/</bdi> وملف <bdi dir="ltr">.gitlab-ci.yml</bdi> للنشر من فرع <bdi>main</bdi>.</small></span>
        </label>
        <label>
          <input type="radio" name="hosting" value="static">
          <span><strong>استضافة عامة</strong>
            <small>${folder ? 'ارفع محتويات Online إلى مسار النشر.' : 'مجلد باسم الموقع. ارفع محتوياته إلى مسار النشر.'}</small></span>
        </label>
        <p class="export-hint" role="status"></p>
        <div class="modal-actions">
          <button type="button" class="cancel">إلغاء</button>
          <button type="submit" value="download" class="ok">${folder ? 'متابعة' : 'تنزيل ZIP'}</button>
        </div>
      </form>
    `;
    const link = dialog.querySelector('.export-address');
    link.textContent = address;
    link.hidden = !address;
    const options = dialog.querySelector('form').elements.namedItem('hosting');
    options.value = suggested;
    const updateHint = () => {
      const mismatch = suggested !== 'static' && options.value !== suggested;
      dialog.querySelector('.export-hint').textContent = !address
        ? 'لم يُحدّد رابط صالح للموقع. أضفه في الإعدادات قبل النشر.'
        : mismatch ? 'اخترت استضافة مختلفة عن الرابط أعلاه. تغيير الحزمة لا يغيّر رابط الموقع.'
        : options.value === 'gitlab' ? 'راجع ملف النشر قبل استبداله إذا كان لديك إعداد مخصّص.'
        : folder ? 'ستُجهّز الملفات محلياً داخل Online.' : 'سيُنزَّل الملف على جهازك لتقوم برفعه بنفسك.';
    };
    updateHint();
    dialog.addEventListener('change', updateHint);
    dialog.querySelector('.cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      const choice = dialog.returnValue === 'download' ? options.value : null;
      dialog.remove();
      resolve(choice);
    }, { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.querySelector('input:checked').focus();
  });
}

/* ============ GitLab Deploy Guide ============ */

export function showGitLabGuide({ username, project }) {
  return new Promise((resolve) => {
    const user = String(username || '').trim();
    const proj = String(project || '').trim();

    if (!user || !proj) {
      resolve();
      return;
    }

    const repo = user.split('/').map(encodeURIComponent).join('/') + '/' + encodeURIComponent(proj);
    const urls = {
      newProject: 'https://gitlab.com/projects/new',
      projectHome: `https://gitlab.com/${repo}`,
      pagesSettings: `https://gitlab.com/${repo}/-/deploy/pages`,
      pagesSettingsOld: `https://gitlab.com/${repo}/-/pages`,
      webIde: `https://gitlab.com/-/ide/project/${repo}/edit/main/-/`
    };

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    overlay.innerHTML = `
      <div class="modal gitlab-guide-modal">
        <button class="gitlab-guide-close" type="button" aria-label="Close">✕</button>
        <h2 class="gitlab-guide-title">📖 دليل النشر على GitLab</h2>
        <p class="gitlab-guide-sub">
          اتبع الخطوات بالترتيب. المسارات جاهزة بمعلوماتك.
        </p>

        <ol class="gitlab-steps">
          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">1</span>
              <strong>أنشئ مشروعًا جديدًا على GitLab</strong>
            </div>
            <a class="gitlab-step-link" href="${urls.newProject}" target="_blank" rel="noopener">
              ${urls.newProject}
            </a>
            <ul class="gitlab-step-notes">
              <li>اختر: <strong>Create blank project</strong></li>
              <li>Project name: <code>${escapeHtml(proj)}</code></li>
              <li>اختر <strong>Private</strong> إن أردت جعل المستودع خاصًا. اضبط وصول الزوار إلى الموقع في Pages.</li>
              <li>أزل علامة: Initialize repository with a README</li>
              <li>اضغط: <strong>Create project</strong></li>
            </ul>
          </li>

          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">2</span>
              <strong>افتح المشروع</strong>
            </div>
            <a class="gitlab-step-link" href="${urls.projectHome}" target="_blank" rel="noopener">
              ${urls.projectHome}
            </a>
          </li>

          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">3</span>
              <strong>افتح Web IDE</strong>
            </div>
            <a class="gitlab-step-link" href="${urls.webIde}" target="_blank" rel="noopener">
              ${urls.webIde}
            </a>
            <ul class="gitlab-step-notes">
              <li>سيُفتح محرر كود داخل المتصفح</li>
              <li>يعمل على الحاسوب والهاتف</li>
            </ul>
          </li>

          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">4</span>
              <strong>ارفع ملفات موقعك</strong>
            </div>
            <ul class="gitlab-step-notes">
              <li>في Webby اختر «تصدير للنشر» ثم <strong>GitLab Pages</strong> وفك ضغط الملف.</li>
              <li>ضع مجلد <code dir="ltr">public/</code> وملف <code dir="ltr">.gitlab-ci.yml</code> جنبًا إلى جنب في جذر المستودع.</li>
              <li>إذا كنت تحدّث موقعًا قائمًا، راجع إعدادات النشر المخصّصة قبل استبدالها وأزل الملفات العامة التي لم تعد تريد نشرها.</li>
            </ul>
          </li>

          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">5</span>
              <strong>اعمل Commit</strong>
            </div>
            <ul class="gitlab-step-notes">
              <li>في أسفل Web IDE: اكتب رسالة مثل <code>Initial commit</code></li>
              <li>اضغط: <strong>Commit</strong> (على الفرع <code>main</code>)</li>
            </ul>
          </li>

          <li class="gitlab-step">
            <div class="gitlab-step-head">
              <span class="gitlab-step-num">6</span>
              <strong>راجع حالة النشر</strong>
            </div>
            <a class="gitlab-step-link" href="${urls.pagesSettings}" target="_blank" rel="noopener">
              ${urls.pagesSettings}
            </a>
            <ul class="gitlab-step-notes">
              <li>في الصفحة، ابحث عن حالة Pipeline (يجب أن يكون <strong>Passed</strong>)</li>
              <li>ستجد رابط موقعك بجانب <strong>Access pages</strong></li>
              <li>إذا رأيت واجهة قديمة: انتقل إلى <a href="${urls.pagesSettingsOld}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">Settings &gt; Pages</a></li>
              <li>إذا فشل Pipeline، انسخ الخطأ وأرسله لنا</li>
            </ul>
          </li>
        </ol>

        <div class="gitlab-final">
          <div class="gitlab-final-label">تحقّق من رابط موقعك</div>
          <a class="gitlab-final-url" href="${urls.pagesSettings}" target="_blank" rel="noopener">
            افتح إعدادات Pages
          </a>
          <div class="gitlab-final-note">
            قارن رابط الموقع الفعلي برابطه في Webby. إذا اختلفا، صحّح الرابط في إعدادات الموقع ثم أعد التصدير والرفع.
          </div>
        </div>

        <div class="modal-actions" style="margin-top:16px;">
          <button class="cancel">إغلاق</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const close = () => {
      overlay.remove();
      resolve();
    };

    overlay.querySelector('.gitlab-guide-close').addEventListener('click', close);
    overlay.querySelector('.cancel').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });
    document.addEventListener('keydown', function onKey(e) {
      if (e.key === 'Escape') {
        document.removeEventListener('keydown', onKey);
        close();
      }
    });
  });
}
