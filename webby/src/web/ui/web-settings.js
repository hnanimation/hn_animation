// src/web/ui/web-settings.js

import { getUserData, updateUserData } from '../../core/user-data.js';
import { readerHome } from '../../core/site-home.js';
import { browserIndexUsage, chooseIndex, disconnectIndex, expandIndex, indexStatus, renewIndex, visitingSite } from '../core/site-index.js';

let modalEl = null;

const inviteKey = here => 'webby.index.invite.v1:' + here;
// A profile transfer can reload the reader or return via the old site.
// Only a local hint survives that trip, never the directory handle.
window.addEventListener('webby:home-changed', ({ detail: { here, home } }) => {
  try {
    if (home === here) sessionStorage.setItem(inviteKey(here), 'relink');
    else sessionStorage.removeItem(inviteKey(here));
  } catch {}
  if (modalEl?.open) showIndexStatus();
});

export function initIndexNotice(root) {
  if (!readerHome || !document.head.hasAttribute('data-webby-site') ||
      typeof window.showDirectoryPicker !== 'function') return;
  const key = inviteKey(readerHome.here);
  const box = document.createElement('aside');
  box.className = 'wb-index-invite';
  box.hidden = true;
  box.dir = 'rtl';
  box.innerHTML = '<div aria-live="polite"><strong></strong><span></span></div>' +
    '<button type="button"></button><button type="button">متابعة في المتصفح</button>';
  root.querySelector('.web-toolbar').after(box);
  const [pick, skip] = box.querySelectorAll('button');
  const message = box.querySelector('span');
  const active = () => root.classList.contains('active') && !root.classList.contains('wb-sites-open') &&
    !visitingSite() && !document.hidden;
  let generation = 0, visible = '', busy = false;
  function hide() {
    visible = '';
    box.hidden = true;
  }
  function finish() {
    ++generation;
    try {
      sessionStorage.removeItem(key);
      localStorage.setItem(key, visible === 'full' ? 'full' : 'seen');
    } catch {}
    hide();
  }
  async function check() {
    const run = ++generation;
    if (!active()) {
      if (!document.hidden || visitingSite()) hide();
      return;
    }
    if (busy) return;
    try {
      const seen = localStorage.getItem(key);
      const relink = sessionStorage.getItem(key) === 'relink';
      if (seen === 'full' && !relink && !visible) return;
      const usage = await browserIndexUsage();
      if (run !== generation || !active()) return;
      if (!usage) {
        sessionStorage.removeItem(key);
        return hide();
      }
      const { count, capacity } = usage;
      const near = count >= Math.ceil(capacity * 0.9);
      const mode = relink ? 'relink' : near ? 'full' : 'first';
      if (visible !== mode && !relink && (seen === 'full' || (seen && !near))) return hide();
      const title = relink ? 'هل تريد ربط فهرسك السابق بهذا الموقع الأساسي؟' :
        near ? 'فهرس المتصفح · ' + count + ' من ' + capacity + ' موقعًا' :
        'احفظ فهرس المواقع على جهازك · حتى 10,000 موقع';
      box.querySelector('strong').textContent = title;
      if (visible === mode) return;
      message.textContent = (relink ? 'اختر مجلد الفهرس السابق وحده. ' :
        near ? 'عند الامتلاء يحلّ الأحدث مكان الأقدم. ' : 'يتّسع المتصفح لـ ' + capacity + ' موقعًا. ') +
        'امنح هذا الموقع حق القراءة والكتابة في مجلد خاص بالفهرس فقط إذا كنت تثق به.';
      pick.textContent = relink ? 'ربط الفهرس السابق' : 'اختيار مجلد الفهرس';
      visible = mode;
      box.hidden = false;
      if (!relink) localStorage.setItem(key, near ? 'full' : 'seen');
    } catch { hide(); } // A storage failure must not block browsing.
  }
  pick.onclick = async () => {
    if (!active() || busy || !visible) return;
    busy = pick.disabled = skip.disabled = true;
    try {
      await chooseIndex({ existingOnly: visible === 'relink' });
      finish();
    } catch (error) {
      if (error.name !== 'AbortError') message.textContent = error.code === 'index_folder' ?
        error.message : 'تعذّر ربط المجلد. يمكنك المحاولة مجددًا من إعدادات المصادر.';
    } finally { busy = pick.disabled = skip.disabled = false; }
  };
  skip.onclick = finish;
  new MutationObserver(check).observe(root, { attributes: true, attributeFilter: ['class'] });
  for (const event of ['webby:index-size', 'webby:index-changed', 'webby:home-changed', 'pageshow']) {
    window.addEventListener(event, check);
  }
  document.addEventListener('visibilitychange', check);
  check();
}

export async function openWebSettings({ addSite } = {}) {
  buildModal();
  const sitesButton = modalEl.querySelector('#ws-add-site');
  sitesButton.hidden = !addSite;
  sitesButton.onclick = addSite ? () => {
    closeWebSettings();
    addSite();
  } : null;
  await fillValues();
  showIndexStatus();
  if (typeof modalEl.showModal === 'function') modalEl.showModal();
  else modalEl.setAttribute('open', '');
}

export function closeWebSettings() {
  if (!modalEl) return;
  if (typeof modalEl.close === 'function') modalEl.close();
  else modalEl.removeAttribute('open');
}

/* =========================================================
   Build modal
   ========================================================= */

function buildModal() {
  if (modalEl) return;

  modalEl = document.createElement('dialog');
  modalEl.className = 'web-settings-modal';
  modalEl.innerHTML = `
    <div class="ws-header">
      <h3 class="ws-title">إعدادات المصادر</h3>
      <button class="ws-close" type="button" aria-label="إغلاق">✕</button>
    </div>
    <div class="ws-section">
  <h4 class="ws-section-title">سجل المشاهدة</h4>
  <p class="ws-hint">
    يمنع تكرار عرض المحتوى الذي شاهدته في <code>web view</code>.
    حاليًا: <strong id="ws-seen-count">0</strong> عنصر.
  </p>
  <button type="button" id="ws-clear-seen" class="ws-btn-cancel" style="width:100%;">
    🗑️ مسح سجل المشاهدة بالكامل
  </button>
    </div>
    <div class="ws-body">
      <button id="ws-add-site" class="ws-btn-cancel" type="button" hidden>+ إضافة موقع Webby</button>

      <section class="ws-section ws-index" aria-labelledby="ws-index-title">
        <h4 class="ws-section-title" id="ws-index-title">مجلد فهرس المواقع · index</h4>
        <p id="ws-index-status" class="ws-hint" role="status"></p>
        <p class="ws-hint">اختر مجلداً فارغاً خاصاً بالفهرس، أو افتح فهرس Webby سابقاً.
          ينسخ Webby دليل المواقع الحالي وتقدّم الاكتشاف وفهارس المنشورات المحفوظة إلى المجلد الفارغ.
          يتّسع المجلد الجديد لما يصل إلى 10,000 موقع. يمكنك فتح فهرس الإصدار الثاني وتوسيعه لاحقًا.</p>
        <p class="ws-hint">تبقى الاشتراكات في المتصفح. يحفظ المجلد عناوين المواقع وآخر أربعة فهارس منشورات كاملة.
          عند قراءة فهرس كامل يبقى لكل موقع سجل مختصر للمنشورات والناشرين، يشمل المعرّفات وأسماء الناشرين وعلامات التغيير. قد تكشف هذه البيانات اهتماماتك.
          امنح الإذن لموقع موثوق فقط. يستطيع الموقع قراءة ملفات المجلد وتعديلها.
          أبقِه خارج مجلدات البناء والنشر.</p>
        <div class="ws-index-actions">
          <button type="button" id="ws-index-pick" class="ws-btn-cancel" hidden>اختيار مجلد الفهرس</button>
          <button type="button" id="ws-index-renew" class="ws-btn-cancel" hidden>تجديد الإذن</button>
          <button type="button" id="ws-index-expand" class="ws-btn-cancel" hidden>توسيع الفهرس</button>
          <button type="button" id="ws-index-disconnect" class="ws-btn-cancel" hidden>فصل المجلد</button>
        </div>
        <p class="ws-hint" id="ws-index-result" aria-live="polite"></p>
      </section>

      <div class="ws-section">
        <h4 class="ws-section-title">Pexels</h4>
        <p class="ws-hint">
          مفتاح API مجاني. احصل عليه من
          <a href="https://www.pexels.com/api/key/" target="_blank" rel="noopener">pexels.com/api/key</a>.
        </p>
        <label class="ws-field">
          <span>مفتاح Pexels</span>
          <input type="password" id="ws-pexels-key" placeholder="أدخل المفتاح" autocomplete="off" dir="ltr" style="text-align: left;" />
        </label>
      </div>

      <div class="ws-section">
        <h4 class="ws-section-title">Openverse (اختياري)</h4>
        <p class="ws-hint">
          بدون مفتاح: Openverse معطّل تلقائيًا (يُصاب بـ429 مع الـanon).<br>
          مع مفتاح مجاني: يعمل بكفاءة 100%. احصل عليه من
          <a href="https://api.openverse.org/v1/auth_tokens/register/" target="_blank" rel="noopener">api.openverse.org/v1/auth_tokens/register</a>.
        </p>
        <label class="ws-field">
          <span>مفتاح Openverse</span>
          <input type="password" id="ws-openverse-key" placeholder="أدخل المفتاح" autocomplete="off" dir="ltr" style="text-align: left;" />
        </label>
      </div>

      <div class="ws-section">
        <h4 class="ws-section-title">Bluesky — بحث موسّع (اختياري)</h4>
        <p class="ws-hint">
          بدون App Password: بحث محدود (50 منشور كحد أقصى، لا فلتر فيديو/صورة).<br>
          مع App Password: بحث كامل + ترقيم بلا حدود.
          <br>
          للحصول عليه: افتح
          <a href="https://bsky.app/settings/app-passwords" target="_blank" rel="noopener">bsky.app/settings/app-passwords</a>
          → "Add App Password" → انسخ الكلمة.
        </p>

        <label class="ws-field">
          <span>Handle (بدون @، مثل: yourname.bsky.social)</span>
          <input type="text" id="ws-bsky-handle" placeholder="yourname.bsky.social" autocomplete="off" dir="ltr" style="text-align: left;" />
        </label>

        <label class="ws-field">
          <span>App Password (xxxx-xxxx-xxxx-xxxx)</span>
          <input type="password" id="ws-bsky-pass" placeholder="xxxx-xxxx-xxxx-xxxx" autocomplete="off" dir="ltr" style="text-align: left;" />
        </label>

        <div id="ws-bsky-status" class="ws-bsky-status"></div>

        <div style="display:flex;gap:8px;margin-top:8px;">
          <button type="button" id="ws-bsky-test" class="ws-btn-cancel" style="flex:1;">
            اختبار
          </button>
          <button type="button" id="ws-bsky-clear" class="ws-btn-cancel" style="flex:1;">
            حذف
          </button>
        </div>
      </div>

      <div class="ws-section">
        <h4 class="ws-section-title">PeerTube</h4>
        <p class="ws-hint">
          PeerTube شبكة لامركزية. اختر instance (افتراضيًا tilvids.com).
          قائمة الـ instances: <a href="https://joinpeertube.org/instances" target="_blank" rel="noopener">joinpeertube.org</a>.
        </p>
        <label class="ws-field">
          <span>عنوان Instance</span>
          <input type="text" id="ws-peertube-instance" placeholder="https://tilvids.com" autocomplete="off" dir="ltr" style="text-align: left;" />
        </label>
      </div>

    </div>
    <div class="ws-actions">
      <button type="button" class="ws-btn-cancel">إلغاء</button>
      <button type="button" class="ws-btn-save">حفظ</button>
    </div>
  `;

  document.body.appendChild(modalEl);

  modalEl.querySelector('.ws-close').addEventListener('click', closeWebSettings);
  modalEl.querySelector('.ws-actions .ws-btn-cancel').addEventListener('click', closeWebSettings);
  modalEl.querySelector('.ws-btn-save').addEventListener('click', saveValues);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) closeWebSettings();
  });

  attachBlueskyHandlers();
  modalEl.querySelector('#ws-index-pick').onclick = () => changeIndex(chooseIndex);
  modalEl.querySelector('#ws-index-renew').onclick = () => changeIndex(renewIndex);
  modalEl.querySelector('#ws-index-expand').onclick = () => changeIndex(expandIndex);
  modalEl.querySelector('#ws-index-disconnect').onclick = () => changeIndex(disconnectIndex);
  window.addEventListener('webby:index-changed', () => {
    if (modalEl.open) showIndexStatus();
  });

  modalEl.querySelector('#ws-clear-seen').addEventListener('click', () => {
  if (!confirm('مسح سجل المشاهدة بالكامل؟')) return;
  import('../../core/user-data.js').then(({ clearAllSeen }) => {
    clearAllSeen();
    const el = modalEl.querySelector('#ws-seen-count');
    if (el) el.textContent = '0';
    window.dispatchEvent(new CustomEvent('webby:sources-changed'));
  });
});
}

/* =========================================================
   Site index folder
   ========================================================= */

let indexRequest = 0;
async function showIndexStatus() {
  const request = ++indexRequest;
  const section = modalEl.querySelector('.ws-index');
  section.hidden = visitingSite();
  if (section.hidden) return;
  const status = modalEl.querySelector('#ws-index-status');
  const pick = modalEl.querySelector('#ws-index-pick');
  const renew = modalEl.querySelector('#ws-index-renew');
  const disconnect = modalEl.querySelector('#ws-index-disconnect');
  modalEl.querySelector('#ws-index-result').textContent = '';
  try {
    const state = await indexStatus();
    if (request !== indexRequest) return;
    pick.hidden = !state.supported;
    pick.textContent = state.connected ? 'تغيير المجلد' : 'اختيار مجلد الفهرس';
    renew.hidden = !state.error || !state.supported;
    modalEl.querySelector('#ws-index-expand').hidden = !state.canExpand || !!state.error;
    renew.textContent = state.upgrade ? 'ترقية الفهرس' : 'تجديد الإذن';
    disconnect.hidden = !state.connected;
    if (!state.connected) {
      const usage = state.supported && await browserIndexUsage();
      if (request !== indexRequest) return;
      status.textContent = usage ? 'فهرس المتصفح · ' + usage.count + ' من ' + usage.capacity + ' موقعًا. يسري اختيار المجلد فورًا.' :
        'يُحفظ الفهرس في المتصفح. اختيار مجلد على الجهاز غير متاح هنا.';
      return;
    }
    status.textContent = '📁 ' + state.name + ' · ' + (state.error ||
      'المواقع ' + state.count + ' من ' + state.capacity.toLocaleString('en-US') + ' · فهارس المنشورات ' + state.catalogs);
  } catch {
    if (request === indexRequest) status.textContent = 'تعذّر قراءة إعدادات الفهرس في هذا المتصفح.';
  }
}

async function changeIndex(action) {
  if (action === disconnectIndex && !confirm('سيعود Webby إلى بيانات المتصفح السابقة. ستبقى ملفات المجلد على جهازك. هل تريد الفصل؟')) return;
  const actions = modalEl.querySelector('.ws-index-actions');
  const result = modalEl.querySelector('#ws-index-result');
  actions.inert = true;
  result.textContent = 'جارٍ فتح الفهرس…';
  try {
    await action();
    await showIndexStatus();
    result.textContent = action === disconnectIndex ? 'فُصل المجلد دون حذف ملفاته.' :
      action === expandIndex ? 'اكتمل توسيع الفهرس.' : 'الفهرس مرتبط بهذا الموقع.';
  } catch (error) {
    result.textContent = error.name === 'AbortError' ? 'أُلغي الاختيار.' :
      error.code === 'index_folder' ? error.message : 'تعذّر فتح الفهرس. تحقّق من الإذن والمساحة المتاحة.';
  } finally { actions.inert = false; }
}

// Bluesky credentials stay in the browser.
function attachBlueskyHandlers() {
  const testBtn = modalEl.querySelector('#ws-bsky-test');
  const clearBtn = modalEl.querySelector('#ws-bsky-clear');
  const status = modalEl.querySelector('#ws-bsky-status');

  const setStatus = (text, kind = '') => {
    if (!status) return;
    status.textContent = text;
    status.className = 'ws-bsky-status' + (kind ? ' ' + kind : '');
  };

  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      const handle = modalEl.querySelector('#ws-bsky-handle').value.trim();
      const pass = modalEl.querySelector('#ws-bsky-pass').value.trim();

      if (!handle || !pass || pass.startsWith('•')) {
        setStatus('⚠️ املأ الحقلين', 'warn');
        return;
      }

      setStatus('⏳ جاري الاختبار...');

      try {
        const { testCredentials, saveCredentials } = await import('../core/bluesky-auth.js');
        const result = await testCredentials(handle, pass);

        if (result.ok) {
          saveCredentials(handle, pass);
          setStatus(`✅ تم الحفظ — ${result.handle}`, 'ok');

          // ← إشعار Webby بتغيير الـ auth
          window.dispatchEvent(new CustomEvent('webby:auth-changed'));
        } else {
          setStatus(`❌ فشل: ${result.error}`, 'error');
        }
      } catch (err) {
        setStatus(`❌ خطأ: ${err.message}`, 'error');
      }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      try {
        const { clearCredentials } = await import('../core/bluesky-auth.js');
        clearCredentials();
        modalEl.querySelector('#ws-bsky-handle').value = '';
        modalEl.querySelector('#ws-bsky-pass').value = '';
        setStatus('🗑️ تم الحذف');

        // ← إشعار Webby بتغيير الـ auth
        window.dispatchEvent(new CustomEvent('webby:auth-changed'));
      } catch (err) {
        setStatus(`❌ خطأ: ${err.message}`, 'error');
      }
    });
  }
}

/* =========================================================
   Fill values
   ========================================================= */

async function fillValues() {
  const data = getUserData();
  const keys = data.api_keys || {};

  const pexelsEl = modalEl.querySelector('#ws-pexels-key');
  if (pexelsEl) pexelsEl.value = keys['pexels_key'] || '';

  const openverseEl = modalEl.querySelector('#ws-openverse-key');
  if (openverseEl) openverseEl.value = keys['openverse_key'] || '';

  const peerEl = modalEl.querySelector('#ws-peertube-instance');
  if (peerEl) peerEl.value = keys['peertube_instance'] || 'https://tilvids.com';

  try {
    const { hasStoredCredentials, getStoredIdentifier } = await import('../core/bluesky-auth.js');
    const bskyHandle = modalEl.querySelector('#ws-bsky-handle');
    const bskyPass = modalEl.querySelector('#ws-bsky-pass');
    const bskyStatus = modalEl.querySelector('#ws-bsky-status');

    if (hasStoredCredentials()) {
      if (bskyHandle) bskyHandle.value = getStoredIdentifier();
      if (bskyPass) bskyPass.value = '••••••••••••••••';
      if (bskyStatus) {
        bskyStatus.textContent = '✅ App Password محفوظ';
        bskyStatus.className = 'ws-bsky-status ok';
      }
    } else {
      if (bskyStatus) {
        bskyStatus.textContent = '';
        bskyStatus.className = 'ws-bsky-status';
      }
    }
  } catch (err) {
    console.warn('[web-settings] Bluesky load failed:', err);
  }
  const seenEl = modalEl.querySelector('#ws-seen-count');
if (seenEl) {
  const data = getUserData();
  seenEl.textContent = (data.seen_items || []).length;
}
}

/* =========================================================
   Save
   ========================================================= */

function saveValues() {
  const pexelsKey = modalEl.querySelector('#ws-pexels-key').value.trim();
  const peerInstance = modalEl.querySelector('#ws-peertube-instance').value.trim();
  const openverseKeyEl = modalEl.querySelector('#ws-openverse-key');
  const openverseKey = openverseKeyEl ? openverseKeyEl.value.trim() : '';

  const data = getUserData();
  const keys = { ...(data.api_keys || {}) };

  if (pexelsKey) keys['pexels_key'] = pexelsKey;
  else delete keys['pexels_key'];

  if (openverseKey) keys['openverse_key'] = openverseKey;
  else delete keys['openverse_key'];

  if (peerInstance) keys['peertube_instance'] = peerInstance;
  else keys['peertube_instance'] = 'https://tilvids.com';

  updateUserData({ api_keys: keys });

  closeWebSettings();

  window.dispatchEvent(new CustomEvent('webby:sources-changed'));
}
