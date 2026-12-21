import { attachSearchHistory } from '../web/ui/search-history.js';
import { attachIntentPicker } from '../web/ui/intent-picker.js';
import { addSearchHistory, getSearchHistory } from '../core/user-data.js';
import { initReaderHome } from '../core/site-home.js';
import { initLibrary } from '../web/ui/library.js';
import { initSiteUpdate } from './site-update.js';
import { checkDestination } from '../fs/site-update.js';
import { backupProfile, changeHome, importProfile, takeProfileHint } from './personal-profile.js';
import { inspectSite, publicationAddress, savedSites } from '../web/core/webby-sites.js';
import { requireCatalog } from '../web/safety/local-checks.js';
import { initWebView, showWebView, runSearch as runSearchFromWebView, clearWebFeed, removeFeedPool } from '../web/ui/view.js';
import { newProject, getCurrentProject, replaceProject } from '../core/project.js';
import { createSection, SECTION_TYPES, getSectionIcon } from '../core/sections.js';
import { updatePreview, navigatePreviewTo } from '../preview/preview.js';
import { collectUsedMediaIds, sharedHiddenMedia } from '../renderer/site-renderer.js';
import { getVisibleSections } from '../renderer/page-renderer.js';
import { exportAsSingleHtml } from '../exporter/html-exporter.js';
import { exportAsZip, publicationTarget } from '../exporter/zip-exporter.js';
import { renderSectionEditor } from '../editor/content-editor.js';
import { renderMediaManager } from '../editor/media-manager.js';
import { renderSettingsEditor } from '../editor/settings-editor.js';
import { showConfirm, showPrompt, showSelect, askBeforeSwitch, choosePublicationTarget, chooseSaveMode } from './dialogs.js';
import {
  workspaceName, workspaceOf, createWorkspace, attachWorkspace,
  readWorkspace, recordWorkspace, verifyWorkspace
} from '../fs/workspace.js';
import { showProgress } from './progress.js';
import { fillIcons, getIcon } from './icons.js';
import {
  saveProjectAsBundle,
  saveProjectAsJson,
  openProjectFromFile,
  saveProjectToFolder,
  openProjectFromFolder,
  projectFolder,
  inspectFolder
} from '../fs/project-io.js';
import { pickFolder, isFsAccessSupported } from '../fs/file-system-access.js';
import { saveHandle, loadHandle, ensurePermission, siteAddress } from '../fs/handle-store.js';
import { initSearchView, resetSearchView, showSearchView, runSearch as runSearchFromSearchView } from '../web/ui/search-view.js';

let selectedSectionId = null;
let currentTab = 'content';
let bundleMode = false;
let currentView = 'thisweb';
let thiswebOfflineMode = false;

/* ===== Unsaved Changes Indicator ===== */
let isDirty = false;

function updateDirtyUI() {
  const btn = document.getElementById('btn-save');
  if (!btn) return;
  if (isDirty) {
    btn.classList.add('btn-dirty');
    btn.title = 'توجد تغييرات غير محفوظة';
  } else {
    btn.classList.remove('btn-dirty');
    btn.title = '';
  }
}

function markDirty() {
  if (isDirty) return;
  isDirty = true;
  updateDirtyUI();
}

function markClean() {
  if (!isDirty) return;
  isDirty = false;
  updateDirtyUI();
}

function safe(label, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`[Webby] Error in ${label}:`, err);
    return null;
  }
}

export function initApp(root) {
  root.innerHTML = `
        <header class="topbar">
      <h1 class="topbar-brand">Webby</h1>

      <div class="topbar-search" id="topbar-search">
        <input type="search" id="topbar-search-input" placeholder="ابحث..." autocomplete="off" />
        <button id="topbar-search-btn" type="button" title="بحث">
          <span data-icon="search" data-icon-size="18"></span>
        </button>
      </div>

      <div class="actions" id="topbar-actions">
        <button id="btn-new">جديد</button>
        <button id="btn-open">فتح</button>
        <button id="btn-save">حفظ</button>
        <button id="btn-save-as" data-hide-mobile="true">حفظ باسم</button>
        <button id="btn-export-html" data-hide-mobile="true" title="تصدير الصفحة الأولى فقط">HTML الصفحة الأولى</button>
        <button id="btn-export-zip">تصدير للنشر (ZIP)</button>
      </div>

      <div class="folder-status" id="folder-status">لا يوجد مجلد مرتبط</div>
    </header>

    <main class="app-content">
      <div class="view" data-view="search" id="search-view-root"></div>

      <div class="view" data-view="web" id="web-view-root"></div>

      <div class="view active" data-view="thisweb">
        <div class="thisweb-container">
          <div class="site-tools" dir="rtl">
            <div class="site-note">
              <span>يمكنك التصفّح دون إنشاء موقع.</span>
              <button type="button" data-welcome="never">لا تُظهر مجددًا</button>
            </div>
            <a class="site-direct" href="../index.html" hidden>فتح الموقع مباشرة</a>
            <button type="button" class="site-install" data-welcome="install">تثبيت التطبيق</button>
            <button type="button" class="site-create" data-welcome="create">أنشئ موقعك</button>
          </div>
          <div id="thisweb-content"></div>
        </div>
      </div>

      <div class="view" data-view="publish">
        <nav class="publish-tabs" aria-label="أدوات البناء">
          <button type="button" class="publish-tab active" data-tab="sidebar">الأقسام</button>
          <button type="button" class="publish-tab" data-tab="editor">المحرر</button>
          <button type="button" class="publish-tab" data-tab="preview">المعاينة</button>
        </nav>

        <aside class="sidebar tab-active" data-tab-view="sidebar">
          <h3>الأقسام</h3>
          <nav id="section-list"></nav>
          <button id="btn-add-section" class="add-section">+ قسم جديد</button>

          <h3 style="margin-top:20px;">أدوات</h3>
          <nav id="tool-list">
            <button id="tool-settings">الإعدادات</button>
            <button id="tool-media">الوسائط</button>
            <button type="button" id="tool-update" aria-describedby="update-state">
              <span>تحديث الموقع</span><small dir="ltr"></small>
            </button>
            <div id="update-state" role="status" dir="auto"></div>
          </nav>
        </aside>

        <section class="editor" data-tab-view="editor">
          <div class="editor-subtabs">
            <button type="button" class="editor-subtab active" data-editor-subtab="content">المحتوى</button>
            <button type="button" class="editor-subtab" data-editor-subtab="settings">الإعدادات</button>
            <button type="button" class="editor-subtab" data-editor-subtab="media">الوسائط</button>
          </div>
          <div id="editor-panel">
            <p>اختر قسمًا من القائمة.</p>
          </div>
        </section>

        <section class="preview" data-tab-view="preview">
          <div class="preview-header">
            <h2>Preview</h2>
            <div class="preview-sizes">
              <button data-size="desktop" class="size-btn active" title="Desktop">🖥️</button>
              <button data-size="tablet" class="size-btn" title="Tablet">📱</button>
              <button data-size="mobile" class="size-btn" title="Mobile">📱</button>
            </div>
            <div class="preview-label" id="preview-label">Desktop</div>
            <button id="btn-preview-fullscreen" class="fullscreen-btn" title="ملء الشاشة">⛶</button>
          </div>
          <div class="preview-stage" id="preview-stage">
            <iframe id="preview-frame" title="Preview"></iframe>
          </div>
        </section>
      </div>

      <div class="view" data-view="bookmarks"></div>
    </main>

    <nav class="bottom-bar">
      <button class="bottom-btn" data-view="search">
        <span class="bottom-icon" data-icon="search" data-icon-size="22"></span>
        <span class="bottom-label">بحث</span>
      </button>
      <button class="bottom-btn" data-view="web" title="تصفّح المحتوى" aria-label="Web، تصفّح المحتوى">
        <span class="bottom-icon" data-icon="earth" data-icon-size="22"></span>
        <span class="bottom-label">Web</span>
      </button>
      <button class="bottom-btn active" data-view="thisweb">
        <span class="bottom-icon" data-icon="house" data-icon-size="22"></span>
        <span class="bottom-label">هذا الموقع</span>
      </button>
      <button class="bottom-btn" data-view="bookmarks">
        <span class="bottom-icon" data-icon="bookmark" data-icon-size="22"></span>
        <span class="bottom-label">مفضلة</span>
      </button>
      <button class="bottom-btn" data-view="publish">
        <span class="bottom-icon" data-icon="sticky-note-plus" data-icon-size="22"></span>
        <span class="bottom-label">نشر</span>
      </button>
    </nav>

    <input type="file" id="file-input" accept=".webby,.zip,.json" style="display:none" />
  `;

  fillIcons(root);

  const home = initReaderHome(root);
  const library = initLibrary(root.querySelector('.view[data-view="bookmarks"]'), () => setView('web'));
  const incomingProfile = home && takeProfileHint(home);
  if (home) {
    root.querySelector('.wb-home-set').onclick = () => projectAction(async () => {
      const choices = [
        { value: 'auto', label: 'تلقائي · أول موقع في الجلسة' },
        { value: home.here, label: 'هذا الموقع · ' + home.here },
        ...savedSites().filter(s => s.url !== home.here).map(s => ({ value: s.url, label: s.url })),
        { value: 'manual', label: 'إدخال رابط موقع Webby آخر…' },
        ...(home.home === home.here ? [{value:'backup', label:'حفظ نسخة من بصمتي الشخصية…'}] : []),
        {value:'restore', label:'استعادة بصمتي واعتماد هذا الموقع…'}
      ];
      if (home.pinned && !choices.some(o => o.value === home.pinned)) {
        choices.splice(1, 0, { value: home.pinned, label: home.pinned });
      }
      const active = home.pinned || 'auto';
      choices.unshift(...choices.splice(choices.findIndex(o => o.value === active), 1));
      const choice = await showSelect('اختر موقعك الأساسي أو احفظ بصمتك واستعدها. يُحفظ اختيار الأساسي في هذا الموقع على هذا المتصفح فقط.', choices);
      if (!choice || choice === active) return;
      if (choice === 'auto') return home.save('');
      if (choice === 'backup') return backupProfile(home);
      if (choice === 'restore') return importProfile(home);
      if (choice === home.here) return changeHome(home, home.here, isDirty);
      const input = choice === 'manual' ? await showPrompt('رابط موقعك الأساسي', home.home) : choice;
      if (!input) return;
      const address = publicationAddress(input);
      if (!home.address(address)) throw new Error('تحقّق من عنوان الموقع الأساسي.');
      if (address !== home.here && address !== home.pinned) {
        const progress = showProgress('جارٍ التحقّق من الموقع الأساسي…');
        try {
          const { manifest } = await inspectSite(input);
          requireCatalog(manifest);
        } finally { progress.close(); }
      }
      await changeHome(home, address, isDirty);
    }).finally(() => library.homeChanged());
  }

  /* ===== Publish Tabs (mobile) ===== */
  function setPublishTab(tab) {
    const publishView = root.querySelector('.view[data-view="publish"]');
    if (!publishView) return;
    publishView.querySelectorAll('.publish-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    publishView.querySelectorAll('[data-tab-view]').forEach((viewEl) => {
      viewEl.classList.toggle('tab-active', viewEl.dataset.tabView === tab);
    });
    if (tab === 'preview') {
      requestAnimationFrame(applyPreviewScale);
    }
  }

  root.querySelectorAll('.publish-tab').forEach((btn) => {
    btn.addEventListener('click', () => setPublishTab(btn.dataset.tab));
  });

  /* ===== Editor sub-tabs (mobile) ===== */
  function syncEditorSubtabs() {
    root.querySelectorAll('.editor-subtab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.editorSubtab === currentTab);
    });
  }

  root.querySelectorAll('.editor-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.editorSubtab;
      currentTab = (tab === 'content') ? 'content' : tab;
      renderSidebar();
      renderEditor();
      syncEditorSubtabs();
    });
  });

  const previewFrame = document.getElementById('preview-frame');
  const sidebarList = document.getElementById('section-list');
  const editorPanel = document.getElementById('editor-panel');
  const fileInput = document.getElementById('file-input');
  const folderStatus = document.getElementById('folder-status');
  const thiswebContent = document.getElementById('thisweb-content');
  const siteTools = root.querySelector('.site-tools');
  root.classList.toggle('hosted-reader', !!home);
  const welcomeKey = 'webby.thisweb.welcome.v1:' + (home?.here || new URL('./', location.href).href);
  const welcome = document.createElement('dialog');
  welcome.className = 'site-welcome';
  welcome.dir = 'rtl';
  welcome.setAttribute('aria-labelledby', 'site-welcome-title');
  welcome.innerHTML = `
    <button type="button" class="welcome-close" data-welcome="close" aria-label="إغلاق">✕</button>
    <h2 id="site-welcome-title">تصفّح Webby بطريقتك</h2>
    <p>لا تحتاج إلى موقع شخصي للتصفّح. يبقى التنبيه العلوي حتى تربط موقعك أو تختار «لا تُظهر مجددًا».</p>
    <p class="welcome-install"></p>
    <div class="welcome-actions">
      <button type="button" class="site-create" data-welcome="create">أنشئ موقعك</button>
      <button type="button" class="site-install" data-welcome="install">تثبيت التطبيق</button>
      <button type="button" data-welcome="close" autofocus>متابعة التصفّح</button>
    </div>
    <button type="button" data-welcome="never">لا تُظهر مجددًا</button>`;
  root.appendChild(welcome);
  let welcomeState = '';
  let welcomeReady = false;
  let enteredSite = false;
  let linkedHere = false;

  function saveWelcome(value) {
    welcomeState = String(value);
    try { localStorage.setItem(welcomeKey, welcomeState); } catch {}
  }

  function showSiteWelcome() {
    if (!welcomeReady || root.dataset.currentView !== 'thisweb' || document.hidden) return;
    try {
      const stored = localStorage.getItem(welcomeKey);
      if (stored === 'hidden' || Number(stored) > Number(welcomeState)) welcomeState = stored;
    } catch {}
    const hide = linkedHere || welcomeState === 'hidden';
    siteTools.querySelector('.site-note').hidden = hide;
    siteTools.querySelector('.site-direct').hidden = !home || !hide;
    siteTools.querySelector('.site-create').textContent = linkedHere ? 'فتح أداة البناء' : 'أنشئ موقعك';
    if (hide) welcome.close();
    if (enteredSite) return;
    enteredSite = true;
    const visits = Number(welcomeState) || 0;
    if (hide || visits >= 5) return;
    const note = welcome.querySelector('.welcome-install');
    note.hidden = !home || home.standalone;
    note.textContent = home && home.home !== home.here
      ? 'ارجع إلى موقعك الأساسي وثبّت Webby من هناك. افتحه من أيقونته لتجد اهتماماتك ومفضّلتك في مكان واحد.'
      : 'ثبّت Webby وافتحه من أيقونته ليبقى هذا موقعك الأساسي. ترتبط اهتماماتك ومفضّلتك به على هذا الجهاز.';
    welcome.showModal();
    saveWelcome(visits + 1);
  }

  function handleWelcome(event) {
    const action = event.target.closest('[data-welcome]')?.dataset.welcome;
    if (!action) return;
    welcome.close();
    if (action === 'never') {
      saveWelcome('hidden');
      showSiteWelcome();
    } else if (action === 'create') {
      if (!home?.visit('publish')) setView('publish');
    } else if (action === 'install') {
      home?.install();
    }
  }
  welcome.addEventListener('click', handleWelcome);
  siteTools.addEventListener('click', handleWelcome);
  document.addEventListener('visibilitychange', showSiteWelcome);
  window.addEventListener('storage', e => {
    if (e.key === welcomeKey && e.newValue === 'hidden') showSiteWelcome();
  });

    function getLocalSiteUrl() {
    const host = location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    if (!isLocal) return '';

    let path = location.pathname;
    path = path.replace(/\/webby\/.*$/, '/');
    path = path.replace(/\/[^\/]*$/, '/');
    return location.origin + path + 'index.html';
  }

    /* ===== Offline Detection ===== */
  function showOfflineBanner() {
    if (document.getElementById('offline-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'offline-banner';
    banner.className = 'offline-banner';
    banner.textContent = '⚠️ لا يوجد اتصال بالإنترنت';
    banner.setAttribute('role', 'status');
    root.prepend(banner);
  }

  function hideOfflineBanner() {
    const b = document.getElementById('offline-banner');
    if (b) b.remove();
  }

  window.addEventListener('offline', showOfflineBanner);
  window.addEventListener('online', hideOfflineBanner);

  if (!navigator.onLine) showOfflineBanner();

    /* ===== Topbar Search ===== */
  const topbarSearchInput = document.getElementById('topbar-search-input');
  const topbarSearchBtn = document.getElementById('topbar-search-btn');
  const feedback = document.createElement('div');
  feedback.className = 'interest-toast';
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-atomic', 'true');
  root.appendChild(feedback);
  let toastTimer;
  function interestNotice(message) {
    clearTimeout(toastTimer);
    feedback.textContent = message;
    toastTimer = setTimeout(() => { feedback.textContent = ''; }, 2000);
  }

  const searchableViews = ['search', 'web', 'thisweb'];
  const viewSearchMemory = { search: '', web: '', thisweb: '' };

  function triggerTopbarSearch() {
  const q = topbarSearchInput.value.trim();
  if (!q) return;

  // اقرأ active intents (المستخدم اختار نيات من القائمة)
  const activeIntents = intentPickerUI ? intentPickerUI.getActiveIntents() : [];
  if (activeIntents.length > 0) {
    console.log('%c🔍 Search with intents:', 'color:#4f9dff', activeIntents);
  }

  if (currentView === 'web') {
    if (q.length < 2) {
      interestNotice('اكتب حرفين على الأقل');
      return;
    }
    const previous = getSearchHistory('web').find(item => item.toLowerCase() === q.toLowerCase());
    const interest = previous || q;
    addSearchHistory(interest, 'web');
    const saved = getSearchHistory('web')[0] === interest;
    interestNotice(!saved ? 'تعذّر حفظ الاهتمام على هذا الجهاز' :
      previous ? 'هذا الاهتمام مضاف بالفعل' : 'تم إضافة اهتمام جديد');
    if (saved) topbarSearchInput.value = '';
    runSearchFromWebView(interest, { activeIntents }).catch(() => {
      if (currentView === 'web') interestNotice('تعذّر تحديث المحتوى الآن');
    });
  } else {
    addSearchHistory(q, 'default');
  }

    if (currentView === 'search') {
    safe('search.runSearch', () => runSearchFromSearchView(q, { activeIntents }));
  } else if (currentView === 'thisweb') {
    setView('search');
    setTimeout(() => {
      safe('search.runSearch', () => runSearchFromSearchView(q, { activeIntents }));
    }, 50);
  }

  // حدّث السجل بعد البحث
  if (searchHistoryUI) searchHistoryUI.close();

  // ملاحظة: لا نمسح activeIntents — نحتفظ بها للبحث التالي
  // المستخدم يستطيع إزالتها يدوياً بالضغط على ✕ في الشريحة
}

  topbarSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      triggerTopbarSearch();
    }
  });

  topbarSearchBtn.addEventListener('click', () => {
    triggerTopbarSearch();
  });

    /* ===== Search History Dropdown ===== */
  let searchHistoryUI = null;
  let intentPickerUI = null;
  const topbarSearchWrapper = topbarSearchInput.parentElement;

  function getSearchScope() {
    if (currentView === 'search') return 'default';
    if (currentView === 'web') return 'web';
    return 'default';
  }

  function initSearchHistoryUI() {
  const scope = getSearchScope();
  if (searchHistoryUI && searchHistoryUI._scope === scope) return;

  // احذف القديم
  if (searchHistoryUI && searchHistoryUI._toggle) {
    searchHistoryUI._toggle.remove();
  }
  const oldDropdown = topbarSearchWrapper.querySelector('.search-history-dropdown');
  if (oldDropdown) oldDropdown.remove();

  searchHistoryUI = attachSearchHistory(topbarSearchInput, topbarSearchWrapper, {
    scope,
    onSelect: (query) => {
      triggerTopbarSearch();
    },
    onDelete: (query) => {
      if (scope === 'web') {
        safe('removeFeedPool', () => removeFeedPool(query));
      }
    },
    onClearAll: () => {
      if (scope === 'web') {
        safe('clearWebFeed', () => clearWebFeed());
      }
    }
  });
  searchHistoryUI._scope = scope;
  searchHistoryUI._toggle = topbarSearchWrapper.querySelector('.search-history-toggle');

  // ===== Intent Picker =====
  // احذف القديم إن وجد
  const oldPicker = topbarSearchWrapper.querySelector('.intent-picker-dropdown');
  if (oldPicker) oldPicker.remove();

  intentPickerUI = attachIntentPicker(topbarSearchInput, topbarSearchWrapper, {
    onChange: (active) => {
      console.log('🎯 Active intents:', active);
    },
  });
}

  function updateFolderStatus() {
    const project = getCurrentProject();
    const linkedFolderHandle = workspaceOf(project)?.root || projectFolder(project);
    if (linkedFolderHandle) {
      folderStatus.textContent = `📁 ${linkedFolderHandle.name}`;
      folderStatus.classList.add('linked');
    } else {
      folderStatus.textContent = bundleMode ? 'حزمة .webby' : 'لا يوجد مجلد مرتبط';
      folderStatus.classList.remove('linked');
    }
  }

  // منع تزامن الاستيراد أو تبديل المشروع مع الحفظ، مع إبقاء الحوارات متاحة.
  async function projectAction(action) {
    if (root.inert) return;
    root.inert = true;
    try {
      await action();
    } catch (err) {
      if (err.name !== 'AbortError') {
        console.error(err);
        await showConfirm(err.message || 'تعذّر إتمام العملية.', 'حسنًا');
      }
    } finally {
      root.inert = false;
    }
  }

  async function rememberProject(project, replaced) {
    const handle = projectFolder(project);
    if (!handle) return;
    try {
      await saveHandle(handle, project.meta.link, {
        replaced,
        copy: project.copyOfSite === siteAddress(project.meta.link)
      });
      const site = siteAddress(project.meta.link);
      if (site && (!home || home.here === site) && project.copyOfSite !== site) linkedHere = true;
    } catch (err) {
      console.warn('[Webby] folder link:', err);
      folderStatus.textContent += ' (الارتباط لهذه الجلسة فقط)';
    }
  }

  function showProject(project, { unsaved = false, bundle = false } = {}) {
    replaceProject(project);
    selectedSectionId = null;
    currentTab = 'content';
    bundleMode = bundle;
    updateFolderStatus();
    refreshAll();
    setPublishTab('sidebar');
    if (unsaved) markDirty();
    else markClean();
    updater.changed(project);
  }

  async function restoreLinkedFolder() {
    if (!isFsAccessSupported()) return;
    try {
      const saved = await loadHandle();
      if (!saved) return;
      const { handle, site } = saved;
      if (await handle.queryPermission({ mode: 'read' }) !== 'granted') {
        // A remembered path without permission is not an open editing project.
        linkedHere = false;
        folderStatus.textContent = 'استخدم «فتح» للسماح بقراءة مجلد المشروع';
        return;
      }
      // لا نربط مجلداً بمشروع فارغ. نستعيد محتواه أولاً بعد التحقق من الموقع.
      const project = await openProjectFromFolder(handle, {
        exact: true,
        accept: p => siteAddress(p.meta.link) === site && p.copyOfSite !== site,
        onMissing: () => false
      });
      if (project && projectFolder(project)) {
        linkedHere = !!site && (!home || home.here === site);
        showProject(project);
      }
      else folderStatus.textContent = 'تغيّر المشروع المرتبط. اختر مجلده من «فتح»';
    } catch (err) {
      console.warn('[Webby] restoreLinkedFolder:', err);
      folderStatus.textContent = 'تعذّرت الاستعادة. اختر مجلد المشروع من «فتح»';
    }
  }

    /* ===== هذا الموقع (thisweb) ===== */

  function normalizeUrl(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return 'https://' + s;
  }

  function exitOfflinePreview() {
    thiswebOfflineMode = false;
    renderThisWeb();
  }

  function renderThisWeb() {
    const project = getCurrentProject();
    if (!project) return;

    const meta = project.meta || {};
    const url = (meta.link || '').trim();
    const hasProject = !!project.sections?.length;

    // Use only the containing publication, never a user-supplied project URL.
    if (home) {
      if (root.dataset.currentView !== 'thisweb' || thiswebContent.firstElementChild) return;
      const frame = document.createElement('iframe');
      frame.id = 'current-site-frame';
      frame.webbyHome = home;
      frame.title = 'الموقع الحالي';
      frame.src = new URL('index.html', home.here).href;
      frame.allowFullscreen = true;
      thiswebContent.appendChild(frame);
      return;
    }
    thiswebContent.replaceChildren();

    /* ===== الحالة 3: Offline Preview ===== */
    if (thiswebOfflineMode && hasProject) {
      const offlineBar = document.createElement('div');
      offlineBar.className = 'thisweb-offline-bar';

      const badge = document.createElement('span');
      badge.className = 'thisweb-offline-badge';
      badge.textContent = '● OFFLINE';
      offlineBar.appendChild(badge);

      const label = document.createElement('span');
      label.className = 'thisweb-offline-label';
      label.textContent = 'معاينة محلية — لم تُنشر';
      offlineBar.appendChild(label);

      const exitBtn = document.createElement('button');
      exitBtn.className = 'thisweb-offline-exit';
      exitBtn.textContent = '✕ خروج من المعاينة';
      exitBtn.addEventListener('click', exitOfflinePreview);
      offlineBar.appendChild(exitBtn);

      thiswebContent.appendChild(offlineBar);

      const iframe = document.createElement('iframe');
      iframe.className = 'thisweb-offline-frame';
      iframe.title = 'معاينة محلية';
      thiswebContent.appendChild(iframe);

      requestAnimationFrame(() => {
        updatePreview(iframe, project, {
          onAction: (action) => {
            if (action === 'thisweb') {
              thiswebOfflineMode = false;
              renderThisWeb();
              return;
            }
            if (['search', 'web', 'bookmarks', 'publish'].includes(action)) {
              setView(action);
            }
          }
        });
      });

      return;
    }

    /* ===== الحالتان 1 و 2: Empty أو Card ===== */

    const wrap = document.createElement('div');
    wrap.className = 'thisweb-empty-wrap';

    const inner = document.createElement('div');
    inner.className = 'thisweb-empty-inner';

    inner.innerHTML = `
      <span class="thisweb-header-icon">${getIcon('house', 48)}</span>
      <h2>هذا الموقع</h2>
    `;

    const localUrl = getLocalSiteUrl();

    if (url) {
      /* ===== الحالة 2: رابط موجود ===== */
      const urlBox = document.createElement('div');
      urlBox.className = 'thisweb-url-box';
      urlBox.innerHTML = `
        <span class="thisweb-url-icon">${getIcon('earth', 18)}</span>
        <a class="thisweb-url-link" href="${url}" target="_blank" rel="noopener"></a>
      `;
      urlBox.querySelector('.thisweb-url-link').textContent = url;
      inner.appendChild(urlBox);

      const actions = document.createElement('div');
      actions.className = 'thisweb-actions';

      const openBtn = document.createElement('a');
      openBtn.className = 'thisweb-btn primary';
      openBtn.href = url;
      openBtn.target = '_blank';
      openBtn.rel = 'noopener';
      openBtn.innerHTML = `<span>${getIcon('earth', 16)}</span> افتح أونلاين`;
      actions.appendChild(openBtn);

      if (hasProject) {
        const offlineBtn = document.createElement('button');
        offlineBtn.className = 'thisweb-btn';
        offlineBtn.innerHTML = `<span>${getIcon('sticky-note-plus', 16)}</span> معاينة offline`;
        offlineBtn.addEventListener('click', () => {
          thiswebOfflineMode = true;
          renderThisWeb();
        });
        actions.appendChild(offlineBtn);
      }

      const editBtn = document.createElement('button');
      editBtn.className = 'thisweb-btn';
      editBtn.textContent = 'تعديل الرابط';
      editBtn.addEventListener('click', async () => {
        const input = await showPrompt('رابط موقعك:', url);
        if (input === null) return;
        project.meta.link = normalizeUrl(input);
        markDirty();
        refreshAll();
      });
      actions.appendChild(editBtn);

      inner.appendChild(actions);
    } else {
      /* ===== الحالة 1: لا رابط ===== */
      const emptyText = document.createElement('p');
      emptyText.className = 'thisweb-empty-title';
      emptyText.textContent = 'لا يوجد موقع مرتبط بعد.';
      inner.appendChild(emptyText);

      const hint = document.createElement('p');
      hint.className = 'thisweb-empty-hint';
      hint.textContent =
        'إذا نشرت موقعك، أضف رابطه هنا.';
      inner.appendChild(hint);

      if (localUrl && hasProject) {
        const localBox = document.createElement('div');
        localBox.className = 'thisweb-url-box thisweb-url-box-offline';
        localBox.innerHTML = `
          <span class="thisweb-url-icon">${getIcon('sticky-note-plus', 18)}</span>
          <a class="thisweb-url-link" href="${localUrl}" target="_blank" rel="noopener"></a>
        `;
        localBox.querySelector('.thisweb-url-link').textContent = localUrl;
        inner.appendChild(localBox);

        const label = document.createElement('p');
        label.className = 'thisweb-local-label';
        label.textContent = 'معاينة محلية (قبل النشر)';
        inner.appendChild(label);
      }

      const actions = document.createElement('div');
      actions.className = 'thisweb-actions';

      const addBtn = document.createElement('button');
      addBtn.className = 'thisweb-btn primary';
      addBtn.textContent = 'أضف رابط موقعك';
      addBtn.addEventListener('click', async () => {
        const input = await showPrompt('رابط موقعك:', 'https://');
        if (!input) return;
        project.meta.link = normalizeUrl(input);
        markDirty();
        refreshAll();
      });
      actions.appendChild(addBtn);

      if (hasProject) {
        const offlineBtn = document.createElement('button');
        offlineBtn.className = 'thisweb-btn';
        offlineBtn.innerHTML = `<span>${getIcon('sticky-note-plus', 16)}</span> معاينة offline`;
        offlineBtn.addEventListener('click', () => {
          thiswebOfflineMode = true;
          renderThisWeb();
        });
        actions.appendChild(offlineBtn);
      }

      inner.appendChild(actions);

    }

    wrap.appendChild(inner);
    thiswebContent.appendChild(wrap);
  }

  /* ===== View Switching ===== */

    function setView(viewName) {
    if (!['search', 'web', 'thisweb', 'publish', 'bookmarks'].includes(viewName)) {
      viewName = 'thisweb';
    }

    // احفظ نص البحث للـ view الحالي قبل التبديل
    if (searchableViews.includes(currentView)) {
      viewSearchMemory[currentView] = topbarSearchInput.value;
    }

    currentView = viewName;
    root.dataset.currentView = viewName;
    if (viewName !== 'bookmarks') library.hide();
    const adding = viewName === 'web';
    if (!adding) feedback.textContent = '';
    topbarSearchBtn.title = adding ? 'إضافة اهتمام' : 'بحث';
    topbarSearchBtn.setAttribute('aria-label', topbarSearchBtn.title);
    topbarSearchBtn.innerHTML = adding
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg>'
      : getIcon('search', 18);

    root.querySelectorAll('.view').forEach((v) => {
      v.classList.toggle('active', v.dataset.view === viewName);
    });

    root.querySelectorAll('.bottom-btn[data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === viewName);
      if (b.dataset.view === viewName) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });

    const previewSection = root.querySelector('.preview');
    if (previewSection?.classList.contains('fullscreen')) {
      setFullscreen(false);
    }

    if (viewName !== 'thisweb') {
      thiswebOfflineMode = false;
      enteredSite = false;
      welcome.close();
      if (home) thiswebContent.replaceChildren();
    }
    if (viewName === 'thisweb') {
      renderThisWeb();
      showSiteWelcome();
    }
    if (viewName === 'bookmarks') library.show();

    if (viewName === 'web') {
      const webRoot = document.getElementById('web-view-root');
      if (webRoot) safe('initWebView', () => initWebView(webRoot));
      safe('showWebView', () => showWebView());
    }

    if (viewName === 'publish') {
      refreshPreview();
      setTimeout(applyPreviewScale, 80);
    }

    if (viewName === 'search') {
      const searchRoot = document.getElementById('search-view-root');
      if (searchRoot) safe('initSearchView', () => initSearchView(searchRoot));
      safe('showSearchView', () => showSearchView());
      safe('initSearchHistoryUI', () => initSearchHistoryUI());
    } else {
      safe('resetSearchView', () => resetSearchView());
    }

    if (viewName === 'web') {
      safe('initSearchHistoryUI', () => initSearchHistoryUI());
    }

    // استعد نص البحث للـ view الجديد
    if (searchableViews.includes(viewName)) {
      topbarSearchInput.value = viewSearchMemory[viewName] || '';
      if (viewName === 'search') {
        topbarSearchInput.placeholder = 'ابحث مؤقتًا...';
      } else if (viewName === 'web') {
        topbarSearchInput.placeholder = 'أضف اهتمامًا…';
      } else {
        topbarSearchInput.placeholder = 'ابحث...';
      }
    } else {
      topbarSearchInput.value = '';
    }

    try {
      localStorage.setItem('webby-current-view', viewName);
    } catch {
      /* ignore */
    }
  }

  function refreshPreview() {
    const project = getCurrentProject();
    if (!project) return;
    safe('refreshPreview', () =>
      updatePreview(previewFrame, project, {
        onAction: (action) => {
          if (action === 'thisweb') {
            navigatePreviewTo(previewFrame, 'index.html');
            return;
          }
          if (['search', 'web', 'bookmarks', 'publish'].includes(action)) {
            setView(action);
          }
        }
      })
    );
    // إعادة التطبيق بعد تحديث الـiframe (المحتوى يغيّر الـscrollbar)
    requestAnimationFrame(applyPreviewScale);
  }

  function deleteSection(sectionId) {
    const project = getCurrentProject();
    if (!project) return;
    const idx = project.sections.findIndex((s) => s.id === sectionId);
    if (idx === -1) return;
    project.sections.splice(idx, 1);
    if (selectedSectionId === sectionId) selectedSectionId = null;
    markDirty();
    refreshAll();
  }

  function renderSidebar() {
    const project = getCurrentProject();
    if (!project) return;

    sidebarList.innerHTML = '';
    const sorted = project.sections.slice().sort((a, b) => a.order - b.order);
    const home = sorted.find(section => section.visible);

    sorted.forEach((section, index) => {
      const row = document.createElement('div');
      row.className = 'section-row';

      const btn = document.createElement('button');
      btn.className = 'section-btn';
      if (currentTab === 'content' && section.id === selectedSectionId) {
        btn.classList.add('active');
      }

      const isHome = section === home;
      if (isHome) {
        btn.classList.add('is-home');
        btn.title = 'الصفحة الرئيسية';
        btn.setAttribute('aria-label', section.title + '، الصفحة الرئيسية');
      }
      if (!section.visible) btn.classList.add('is-hidden-section');
      const iconName = isHome ? 'house' : getSectionIcon(section.type);
      btn.innerHTML = `
        <span class="section-btn-icon">${getIcon(iconName, 18)}</span>
        <span class="section-btn-label"></span>
      `;
      btn.querySelector('.section-btn-label').textContent = section.title;

      btn.addEventListener('click', () => {
        currentTab = 'content';
        selectedSectionId = section.id;
        renderSidebar();
        renderEditor();
        syncEditorSubtabs();
        setPublishTab('editor');
      });
      row.appendChild(btn);

      const del = document.createElement('button');
      del.textContent = '✕';
      del.className = 'delete-section-btn';
      del.title = 'حذف القسم';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await showConfirm(`حذف قسم "${section.title}"؟`, 'حذف');
        if (ok) deleteSection(section.id);
      });
      row.appendChild(del);

      const up = document.createElement('button');
      up.textContent = '▲';
      up.className = 'move-btn';
      up.disabled = index === 0;
      up.addEventListener('click', () => {
        if (index === 0) return;
        const tmp = section.order;
        section.order = sorted[index - 1].order;
        sorted[index - 1].order = tmp;
        markDirty();
        renderSidebar();
        refreshPreview();
      });
      row.appendChild(up);

      const down = document.createElement('button');
      down.textContent = '▼';
      down.className = 'move-btn';
      down.disabled = index === sorted.length - 1;
      down.addEventListener('click', () => {
        if (index === sorted.length - 1) return;
        const tmp = section.order;
        section.order = sorted[index + 1].order;
        sorted[index + 1].order = tmp;
        markDirty();
        renderSidebar();
        refreshPreview();
      });
      row.appendChild(down);

      sidebarList.appendChild(row);
    });

    document.getElementById('tool-media').classList.toggle('active', currentTab === 'media');
    document.getElementById('tool-settings').classList.toggle('active', currentTab === 'settings');
  }

  function renderEditor() {
    const project = getCurrentProject();
    if (!project) return;

    if (currentTab === 'settings') {
      editorPanel.innerHTML = '<h2>إعدادات الموقع</h2>';
      const wrap = document.createElement('div');
      editorPanel.appendChild(wrap);
      safe('renderSettingsEditor', () =>
        renderSettingsEditor(wrap, project, () => { markDirty(); refreshPreview(); })
      );
      return;
    }

    if (currentTab === 'media') {
      editorPanel.innerHTML = '<h2>الوسائط</h2>';
      const wrap = document.createElement('div');
      editorPanel.appendChild(wrap);
      safe('renderMediaManager', () =>
        renderMediaManager(wrap, () => { markDirty(); refreshPreview(); }, projectAction, project)
      );
      return;
    }

    const section = project.sections.find((s) => s.id === selectedSectionId);
    if (!section) {
      editorPanel.innerHTML = '<p>اختر قسمًا من القائمة.</p>';
      return;
    }

    editorPanel.innerHTML = '';

    const toolbar = document.createElement('div');
    toolbar.className = 'editor-toolbar';

    const typeLabel = document.createElement('span');
    typeLabel.className = 'type-label';
    typeLabel.textContent = `النوع: ${SECTION_TYPES[section.type]?.label || section.type}`;
    toolbar.appendChild(typeLabel);

    const delBtn = document.createElement('button');
    delBtn.textContent = 'حذف القسم';
    delBtn.className = 'danger';
    delBtn.addEventListener('click', async () => {
      const ok = await showConfirm(`حذف قسم "${section.title}"؟`, 'حذف');
      if (ok) deleteSection(section.id);
    });
    toolbar.appendChild(delBtn);

    editorPanel.appendChild(toolbar);

    const formWrapper = document.createElement('div');
    editorPanel.appendChild(formWrapper);

    safe('renderSectionEditor', () =>
      renderSectionEditor(formWrapper, section, ({ sidebar = false } = {}) => {
        markDirty();
        if (sidebar) renderSidebar();
        refreshPreview();
      }, project, projectAction)
    );
  }

  function refreshAll() {
    const project = getCurrentProject();
    if (!project) return;
    if (!selectedSectionId || !project.sections.find((s) => s.id === selectedSectionId)) {
      const sorted = project.sections.slice().sort((a, b) => a.order - b.order);
      selectedSectionId = (sorted.find(s => s.visible) || sorted[0])?.id || null;
    }
    refreshPreview();
    renderSidebar();
    renderEditor();
    renderThisWeb();
    syncEditorSubtabs();
  }

  /* ===== حفظ المشروع والتبديل بين المشاريع ===== */
  async function saveCurrent({ as = false, switching = false, update = false, settingsOnly = false } = {}) {
    const project = getCurrentProject();
    const active = projectFolder(project);
    const current = workspaceOf(project);
    const portable = !isFsAccessSupported();
    const legacy = !!active && !project.workspaceId;
    let choice = portable ? 'bundle' : 'folder';
    let online = update, migrate = false;
    if (as) {
      const options = [];
      if (!portable) {
        options.push({ value: 'folder', label: 'نسخة مستقلة في مجلد جديد للتحرير والنشر' });
        if (active && !current) options.push({ value: 'migrate', label: 'جمع النسختين في مجلد جديد واعتماده للتحرير مع إبقاء الأصل' });
      }
      options.push({ value: 'bundle', label: 'حزمة .webby مع الوسائط' });
      options.push({ value: 'json', label: 'تصدير .json فقط دون الوسائط' });
      choice = await showSelect('حفظ باسم', options);
      if (!choice) return false;
      if (choice === 'migrate') { migrate = true; choice = 'folder'; }
    } else if (!update && !settingsOnly) {
      const selected = await chooseSaveMode({
        name: project.meta.name, legacy, portable, creating: !active && !portable,
        location: current?.root.name || active?.name || (!portable && workspaceName(project.meta.name))
      });
      if (!selected) return false;
      online = selected.mode === 'online';
      migrate = selected.unify;
    }
    if (choice === 'json') {
      // لا يُغني تصدير البيانات وحدها عن حفظ المشروع ووسائطه.
      saveProjectAsJson(project);
      return false;
    }

    const site = siteAddress(project.meta.link);
    // لا ننقل الارتباط قبل نجاح الكتابة. تظل النسخة الأصلية كما هي عند الإلغاء.
    let target = as && active && !migrate ? { ...project, copyOfSite: site } : project;
    if (choice === 'folder') {
      if (project._missingMedia?.length) throw new Error('استعد الوسائط المفقودة قبل حفظ مجلد المشروع.');
      const creating = as || migrate || !active;
      let ws = current;
      if (creating) {
        let name = workspaceName(project.meta.name);
        if (as && !migrate) {
          const label = await showPrompt('اسم مجلد النسخة الجديدة', project.meta.name + ' - نسخة');
          if (!label?.trim()) return false;
          name = workspaceName(label);
        }
        const parent = await pickFolder('webby-workspace');
        if (!await ensurePermission(parent)) throw new Error('لم يُمنح إذن إنشاء مجلد المشروع.');
        while (!(ws = await createWorkspace(parent, name))) {
          if (parent.name === name) throw new Error('اختر مجلداً فارغاً أو افتح المشروع الموجود من «فتح».');
          const label = await showPrompt('المجلد «' + name + '» مستخدم. اختر اسماً آخر أو ألغِ لفتح المشروع الموجود.', project.meta.name + ' - 2');
          if (!label?.trim()) return false;
          name = workspaceName(label);
        }
        target = { ...target, workspaceId: ws.info.id };
        if (!migrate && as) delete target.siteRevision;
      } else if (online && project.workspaceId && !ws) {
        if (!await showConfirm('اختر المجلد الرئيسي الذي يجمع Offline وOnline للسماح بتجهيز النشر.', 'اختيار المجلد الرئيسي')) return false;
        ws = await readWorkspace(await pickFolder('webby-workspace'));
        await attachWorkspace(project, active, ws);
      }
      const folder = creating ? ws.offline : active;
      if (!await ensurePermission(ws?.root || folder) || !await ensurePermission(folder)) {
        throw new Error('لم يُمنح إذن الحفظ في المجلد.');
      }
      if (ws) await verifyWorkspace(ws);
      await saveProjectToFolder(target, folder, migrate ? project : null);
      if (ws) {
        try { await recordWorkspace(target, ws); }
        catch (error) {
          throw new Error('تم حفظ Offline داخل «' + ws.root.name + '» وتعذّر تسجيل الارتباط. افتح Offline مباشرةً للتحرير. ' + error.message);
        }
        if (creating) await attachWorkspace(target, folder, ws);
      }
    } else {
      const confirmed = await saveProjectAsBundle(target);
      if (!confirmed && switching && !(await showConfirm(
        'تأكّد من اكتمال تنزيل حزمة .webby قبل مغادرة المشروع.', 'اكتمل التنزيل، متابعة'
      ))) return false;
    }

    if (target !== project) {
      replaceProject(target);
      refreshAll();
    }
    bundleMode = choice === 'bundle';
    updateFolderStatus();
    if (!bundleMode) await rememberProject(target, migrate ? active : null);
    markClean();
    await updater.changed(target, { saving: true });
    if (online) {
      try { return bundleMode ? await exportZip() : await updater.publish(); }
      catch (err) {
        if (err.name === 'AbortError') return false;
        throw new Error('تم حفظ نسخة التحرير. ' + err.message);
      }
    }
    return true;
  }

  async function canLeaveProject() {
    if (!isDirty) return true;
    const action = await askBeforeSwitch(getCurrentProject().meta.name);
    if (action === 'save') return saveCurrent({ switching: true });
    return action === 'discard';
  }

  document.getElementById('btn-new').addEventListener('click', () => projectAction(async () => {
    if (!await canLeaveProject()) return;
    const name = await showPrompt('اسم المشروع', 'My Artist Website');
    if (name === null) return;
    showProject(newProject(name.trim() || 'My Artist Website'), { unsaved: true });
  }));

  const onMissing = message => showConfirm(message + ' هل تود فتح المشروع دونها؟', 'فتح دونها');

  const updater = initSiteUpdate({
    saveForUpdate: () => saveCurrent({ update: true }),
    saveSettings: () => saveCurrent({ settingsOnly: true }),
    action: projectAction, isDirty: () => isDirty, confirmShared: confirmSharedFiles,
    onSettings: () => { markDirty(); if (currentTab === 'settings') renderEditor(); },
    async loadPrivate(dir, target) {
      const found = await inspectFolder(dir);
      if (found.kind === 'publication') throw new Error('اختر مجلد التحرير الذي يحتوي على webby-project.json ومجلد media، وليس مجلد النشر مرة أخرى.');
      if (found.kind === 'mixed' && !await showConfirm(
        'هذا مجلد قديم يجمع ملفات المشروع الخاصة وملفات النشر. ستُفتح نسخة للتحرير دون ربط المجلد بالحفظ. احفظها في مجلد خاص مستقل قبل النشر.',
        'فتح نسخة للتحرير')) return false;
      if (!await canLeaveProject()) return false;
      const project = await openProjectFromFolder(found.handle, {
        exact: true, onMissing, accept(candidate) {
          if (target) checkDestination(candidate, target);
          return true;
        }
      });
      if (!project) return false;
      showProject(project, { unsaved: !projectFolder(project) });
      if (!projectFolder(project)) folderStatus.textContent = 'نسخة تحرير · احفظ في مجلد خاص';
      else await rememberProject(project);
      return true;
    }
  });

  document.getElementById('btn-open').addEventListener('click', async () => {
    const options = [];
    if (isFsAccessSupported()) {
      options.push({ value: 'folder', label: '📁 المجلد الرئيسي أو مجلد التحرير أو النشر' });
    }
    options.push({ value: 'file', label: 'ملف مشروع أو حزمة (.webby / .zip / .json)' });
    const choice = await showSelect('فتح من', options);
    if (!choice) return;
    if (choice === 'file') {
      fileInput.value = '';
      fileInput.click();
      return;
    }
    await projectAction(updater.openFolder);
  });

  fileInput.addEventListener('change', () => projectAction(async () => {
    const file = fileInput.files?.[0];
    if (!file || !await canLeaveProject()) return;
    const project = await openProjectFromFile(file, { onMissing });
    if (project) showProject(project, { bundle: true });
  }));

  document.getElementById('btn-save').addEventListener('click', () =>
    projectAction(() => saveCurrent()));
  document.getElementById('btn-save-as').addEventListener('click', () =>
    projectAction(() => saveCurrent({ as: true })));

  /* ===== Export ===== */
  async function confirmSharedFiles(project, firstPageOnly = false) {
    const target = firstPageOnly
      ? { ...project, sections: getVisibleSections(project).slice(0, 1) }
      : project;
    const files = sharedHiddenMedia(project, collectUsedMediaIds(target));
    if (!files.length) return true;
    return showConfirm(
      `بعض الملفات المخفية في موضع محدد ستبقى متاحة للزوار لأنها مستخدمة أيضاً في موضع ظاهر، ومنها ${files.slice(0, 3).join('، ')}. هل تريد المتابعة؟`,
      'متابعة التصدير'
    );
  }

  document.getElementById('btn-export-html').addEventListener('click', () => projectAction(async () => {
    const project = getCurrentProject();
    if (await confirmSharedFiles(project, true)) await exportAsSingleHtml(project);
  }));

  async function exportZip() {
    const project = getCurrentProject();
    const target = await choosePublicationTarget(publicationTarget(project.meta));
    if (!target || !await confirmSharedFiles(project)) return false;
    const progress = showProgress('جاري تجهيز التصدير...');
    try {
      await exportAsZip(project, ({ phase, current, total }) => {
        progress.update(phase, current, total);
      }, target);
    } finally {
      progress.close();
    }
    return true;
  }
  document.getElementById('btn-export-zip').addEventListener('click', () => projectAction(exportZip));

  /* ===== Add Section ===== */
  document.getElementById('btn-add-section').addEventListener('click', async () => {
    const project = getCurrentProject();
    if (!project) return;

    const options = Object.entries(SECTION_TYPES).map(([value, def]) => ({
      value,
      label: def.label || value
    }));

    const type = await showSelect('اختر نوع القسم:', options);
    if (!type) return;

    let customTitle = null;
    if (type === 'custom') {
      customTitle = await showPrompt('اسم القسم المخصص:', 'My Section');
      if (!customTitle) return;
    }

    const maxOrder = project.sections.reduce((m, s) => Math.max(m, s.order), 0);
    const newSec = createSection(type, maxOrder + 10);

    if (customTitle) {
      newSec.title = customTitle;
      newSec.content.title = customTitle;
    }

    let counter = 1;
    const baseId = newSec.id;
    while (project.sections.some((s) => s.id === newSec.id)) {
      newSec.id = `${baseId}-${counter++}`;
    }
    project.sections.push(newSec);
    selectedSectionId = newSec.id;
    currentTab = 'content';
    setView('publish');
    markDirty();
    refreshAll();
  });

  /* ===== Tools ===== */
  document.getElementById('tool-media').addEventListener('click', () => {
    currentTab = 'media';
    renderSidebar();
    renderEditor();
    syncEditorSubtabs();
    setPublishTab('editor');
  });

  document.getElementById('tool-settings').addEventListener('click', () => {
    currentTab = 'settings';
    renderSidebar();
    renderEditor();
    syncEditorSubtabs();
    setPublishTab('editor');
  });

  /* ===== Bottom Bar ===== */
  root.querySelectorAll('.bottom-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      if ((view === 'bookmarks' || view === 'publish') && home?.visit(view)) return;
      setView(view);
    });
  });

  /* ===== Preview size ===== */
  const previewSection = root.querySelector('.preview');
  const previewStage = document.getElementById('preview-stage');
  const previewLabel = document.getElementById('preview-label');
  const sizeButtons = root.querySelectorAll('.size-btn');
  const fsBtn = document.getElementById('btn-preview-fullscreen');

  const SIZES = {
    desktop: { width: '1280px', label: 'Desktop — 1280px' },
    tablet: { width: '768px', label: 'Tablet — 768px' },
    mobile: { width: '390px', label: 'Mobile — 390px' }
  };

  function setPreviewSize(size) {
    const cfg = SIZES[size] || SIZES.desktop;
    previewStage.style.setProperty('--preview-width', cfg.width);
    previewStage.dataset.size = size;
    previewLabel.textContent = cfg.label;
    sizeButtons.forEach((b) => {
      b.classList.toggle('active', b.dataset.size === size);
    });
    try {
      localStorage.setItem('webby-preview-size', size);
    } catch {
      /* ignore */
    }
  }

  /* ===== Auto-fit preview (zoom-based) ===== */
  const __PREVIEW_WIDTHS = { desktop: 1280, tablet: 768, mobile: 390 };
  const __ZOOM_SUPPORTED = (() => {
    const el = document.createElement('div');
    el.style.zoom = '0.5';
    return el.style.zoom === '0.5';
  })();

  function applyPreviewScale() {
    if (!previewStage || !previewFrame) return;

    // Reset previous inline styles
    previewFrame.style.zoom = '';
    previewFrame.style.transform = '';
    previewFrame.style.transformOrigin = '';
    previewFrame.style.width = '';
    previewFrame.style.height = '';
    previewFrame.style.marginLeft = '';

    const stageW = previewStage.clientWidth;
    const stageH = previewStage.clientHeight;
    if (stageW < 80 || stageH < 80) return; // hidden or too small

    const mode = previewStage.dataset.size || 'desktop';
    const targetW = __PREVIEW_WIDTHS[mode] || 1280;

    const stageStyle = getComputedStyle(previewStage);
    const availW = stageW - parseFloat(stageStyle.paddingLeft) - parseFloat(stageStyle.paddingRight);
    const availH = stageH - parseFloat(stageStyle.paddingTop) - parseFloat(stageStyle.paddingBottom);
    const scale = Math.min(1, availW / targetW);

    previewFrame.style.width = targetW + 'px';

    if (scale >= 0.999) {
      // Fits without scaling
      previewFrame.style.height = availH + 'px';
      return;
    }

    // Scale to fit both dimensions
    previewFrame.style.height = (availH / scale) + 'px';

    if (__ZOOM_SUPPORTED) {
      previewFrame.style.zoom = String(scale);
    } else {
      // Fallback for older browsers (Firefox <126)
      previewFrame.style.transform = `scale(${scale})`;
      previewFrame.style.transformOrigin = 'top center';
    }
  }

  // Re-apply automatically when the stage size changes
  // (tab switch, view switch, window resize, tablet layout, etc.)
  if (typeof ResizeObserver !== 'undefined' && previewStage) {
    let __roTimer = null;
    const __ro = new ResizeObserver(() => {
      clearTimeout(__roTimer);
      __roTimer = setTimeout(applyPreviewScale, 60);
    });
    __ro.observe(previewStage);
    window.__webbyPreviewRO = __ro; // for debugging
  }

  // Re-apply when the user changes the preview mode
  sizeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      setPreviewSize(btn.dataset.size);
      requestAnimationFrame(applyPreviewScale);
    });
  });

  // Initial apply
  requestAnimationFrame(applyPreviewScale);

  let savedSize = 'desktop';
  try {
    savedSize = localStorage.getItem('webby-preview-size') || 'desktop';
  } catch {
    /* ignore */
  }
  setPreviewSize(savedSize);

  /* ===== Fullscreen preview ===== */
  function setFullscreen(on) {
    requestAnimationFrame(applyPreviewScale);
    if (on) {
      previewSection.classList.add('fullscreen');
      fsBtn.textContent = '✕';
      fsBtn.title = 'خروج من وضع ملء الشاشة';
      document.body.classList.add('preview-fullscreen-open');
    } else {
      previewSection.classList.remove('fullscreen');
      fsBtn.textContent = '⛶';
      fsBtn.title = 'ملء الشاشة';
      document.body.classList.remove('preview-fullscreen-open');
    }
  }

  fsBtn.addEventListener('click', () => {
    setFullscreen(!previewSection.classList.contains('fullscreen'));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && previewSection.classList.contains('fullscreen')) {
      setFullscreen(false);
    }
  });

    /* ===== Web view ===== */
  const webViewRoot = document.getElementById('web-view-root');
  if (webViewRoot) {
    safe('initWebView', () => initWebView(webViewRoot));
  }

  /* ===== تشغيل أولي ===== */
  updater.changed(newProject('My Artist Website'));
  refreshAll();
  markClean();

  // استعد آخر view (مع تحويل "yourweb" القديم إلى "publish")
  let savedView = 'thisweb';
  try {
    savedView = localStorage.getItem('webby-current-view') || 'thisweb';
    if (savedView === 'yourweb') savedView = 'publish';
  } catch {
    /* ignore */
  }

  // ?view=... يأتي من الشريط السفلي في المواقع المُصدَّرة
  try {
    const urlParams = new URLSearchParams(location.search);
    const urlView = urlParams.get('view');
    if (urlView && ['search', 'web', 'thisweb', 'publish', 'bookmarks'].includes(urlView)) {
      savedView = urlView;
    }
  } catch {
    /* ignore */
  }

  setView(savedView);

  const restored = !home || home.home === home.here
    ? projectAction(restoreLinkedFolder) : Promise.resolve();
  restored.then(() => {
    welcomeReady = true;
    if (incomingProfile) return projectAction(incomingProfile);
    showSiteWelcome();
  });

    /* ===== قبل الإغلاق: تحذير إذا توجد تغييرات غير محفوظة ===== */
  window.addEventListener('beforeunload', (e) => {
    if (!isDirty) return;
    // يمكن تعطيل التحذير أثناء التطوير:
    // localStorage.setItem('webby-suppress-unload', '1') في الكونسول
    try {
      if (localStorage.getItem('webby-suppress-unload') === '1') return;
    } catch { /* ignore */ }
    e.preventDefault();
    e.returnValue = '';
  });
}
