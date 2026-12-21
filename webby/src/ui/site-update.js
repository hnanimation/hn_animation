import { getCurrentProject } from '../core/project.js';
import { BUILDER_RELEASE, compareRelease } from '../core/schema.js';
import { pickFolder, isFsAccessSupported } from '../fs/file-system-access.js';
import { ensurePermission, loadDestination, loadProjectForSite, rememberDestination, siteAddress } from '../fs/handle-store.js';
import { inspectFolder, hasProjectSource } from '../fs/project-io.js';
import { readDestination, workspaceDestination, checkDestination, inheritedSettings, planUpdate, applyUpdate } from '../fs/site-update.js';
import { workspaceOf, recordWorkspace, onlineFolder, readWorkspace, ONLINE } from '../fs/workspace.js';
import { showConfirm, showSelect, choosePublicationTarget } from './dialogs.js';
import { showProgress } from './progress.js';

function review(plan, dirty) {
  const { target, removed, steps, kept, count, release, project } = plan;
  const dialog = document.createElement('dialog');
  dialog.className = 'modal wb-update-review';
  dialog.dir = 'rtl';
  dialog.innerHTML = '<form method="dialog"><h2>تحديث مجلد النشر</h2><strong></strong>' +
    '<bdi dir="ltr"></bdi><p></p><details><summary></summary><ul></ul></details>' +
    '<p>لن يتغيّر مجلد التحرير. راجع الفروق في Git قبل الرفع. أبقِ النافذة مفتوحة حتى يكتمل التحديث.</p>' +
    '<div class="modal-actions"><button value="cancel" autofocus>إلغاء</button>' +
    '<button class="ok" value="update">تحديث الملفات محلياً</button></div></form>';
  dialog.querySelector('strong').textContent = project.meta.name + ' · ' + target.label;
  if (target.initial) {
    dialog.querySelector('h2').textContent = target.pending ? 'استئناف تجهيز النشر' : 'تجهيز نسخة النشر';
    dialog.querySelector('[value="update"]').textContent = target.pending ? 'استئناف التجهيز' : 'تجهيز Online';
    dialog.querySelectorAll('p')[1].textContent =
      'قد يستغرق التجهيز الأول عدة دقائق. أبقِ النافذة مفتوحة حتى تظهر رسالة «جاهز للرفع اليدوي».\n' +
      'ارفع محتويات Online فقط. أبقِ المجلد الرئيسي وOffline على جهازك.';
  }
  dialog.querySelector('bdi').textContent = target.address;
  dialog.querySelector('p').textContent = [
    target.pending ? 'ملفات مطابقة ستُستخدم دون إعادة كتابتها · ' + plan.reused + ' من ' + plan.first.output.size :
    target.initial ? 'أول تجهيز محلي · Webby ' + release :
    target.version === release ? 'إصدار المجلد مطابق. سيُعاد بناء ملفات النشر من المشروع الحالي.' :
      'من ' + (target.version || 'إصدار سابق') + ' إلى ' + release,
    target.initial ? 'المنشورات العامة · ' + count : 'المنشورات العامة قبل التحديث ' + target.count + ' وبعده ' + count,
    'ملفات ستُكتب ' + (steps.length - removed.length) + ' · ملفات أصول مطابقة ' + kept,
    dirty ? 'يتضمن التحديث التعديلات التي لم تحفظها في مشروع التحرير بعد.' : '',
    removed.length ? 'ستُزال ' + removed.length + ' من ملفات النشر السابقة التي لم تعد مستخدمة. راجع القائمة أدناه.' : ''
  ].filter(Boolean).join('\n');
  const details = dialog.querySelector('details');
  details.open = !!removed.length;
  details.querySelector('summary').textContent = 'الملفات المتغيّرة (' + steps.length + ')';
  const list = details.querySelector('ul');
  for (const row of [...steps.filter(s => !s.next), ...steps.filter(s => s.next)]) {
    const li = document.createElement('li');
    li.textContent = (!row.next ? 'إزالة' : row.old ? 'تحديث' : 'إضافة') + ' · ' + row.path;
    list.append(li);
  }
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === 'update'); };
    dialog.showModal();
  });
}

async function progress(message, task) {
  const bar = showProgress(message);
  try { return await task(({ phase, current, total }) => bar.update(phase, current, total)); }
  finally { bar.close(); }
}

export function initSiteUpdate({ action, loadPrivate, isDirty, confirmShared, onSettings, saveForUpdate, saveSettings }) {
  const button = document.getElementById('tool-update');
  const status = document.getElementById('update-state');
  let destination = null, generation = 0, connectedProject = null;

  function display(available, message, resume = false) {
    button.classList.toggle('has-update', available);
    button.querySelector('span').textContent = resume ? 'استئناف التجهيز' : 'تحديث الموقع';
    button.setAttribute('aria-label', (resume ? 'استئناف تجهيز النشر ' : available ? 'يتوفر تحديث للموقع ' : 'تحديث الموقع ') + BUILDER_RELEASE);
    button.querySelector('small').textContent = 'Webby ' + BUILDER_RELEASE;
    status.textContent = message || '';
  }

  function attach(target) {
    checkDestination(getCurrentProject(), target);
    generation++;
    destination = target;
    const project = getCurrentProject();
    connectedProject = project;
    const older = compareRelease(target.version) < 0 ||
      (project.siteRevision || 0) > (target.config.site_revision || 0);
    if (workspaceOf(project)) {
      display(older, versions(project, target.config) + (older ? '\nيتوفر تحديث محلي' : ''));
    } else display(older, target.label + ' · ' + (older ? 'يتوفر تحديث' : 'الإصدار الحالي'));
  }

  function versions(project, config) {
    return 'التحرير · ' + (project.siteRevision || '—') + ' · Webby ' + (project.builderRelease || '—') +
      '\nالنشر المحلي · ' + (config ? (config.site_revision || '—') + ' · Webby ' +
        (config.builder_release || '—') : 'لم يُجهّز بعد');
  }

  async function changed(project, { saving = false } = {}) {
    const run = ++generation;
    const chosen = saving && project === connectedProject ? destination : null;
    destination = null;
    const site = siteAddress(project.meta.link);
    const older = compareRelease(project.builderRelease) < 0;
    if (project.workspaceId) {
      const ws = workspaceOf(project);
      if (!ws) return display(older, 'افتح المجلد الرئيسي لربط Online.');
      if (site && project.copyOfSite === site) return display(false, 'نسخة تجريبية · غيّر رابط النشر لإنشاء موقع مستقل.');
      if (ws.info.pendingBuild) {
        return display(true, 'لم يكتمل تجهيز Online. استأنف التجهيز قبل رفع الملفات.', true);
      }
      display(true, versions(project));
      try {
        const dir = await onlineFolder(ws);
        if (!dir || run !== generation) return;
        if (!ws.info.publication) {
          // An interrupted first build may have empty subdirectories only.
          const first = await dir.keys().next();
          if (first.done) return;
        }
        const target = await readDestination(dir);
        if (run === generation) attach(target);
      } catch {
        if (run === generation) display(true, 'التحرير · ' + project.siteRevision + ' · تحقّق من مجلد Online');
      }
      return;
    }
    display(older, older ? 'مشروع بإصدار سابق' : '');
    if (!site || project.copyOfSite === site || !isFsAccessSupported()) return;
    try {
      const dir = chosen?.address === site ? chosen.handle : await loadDestination(site);
      if (!dir || run !== generation) return;
      if (await dir.queryPermission({ mode: 'read' }) !== 'granted') {
        if (run === generation) display(false, 'اختر مجلد النشر للتحقّق');
        return;
      }
      const target = await readDestination(dir);
      if (run === generation && siteAddress(project.meta.link) === site) attach(target);
    } catch {
      if (run === generation) display(false, 'أعد اختيار مجلد النشر للتحقّق');
    }
  }

  async function choose(id, mode) {
    try { return await pickFolder(id, mode); }
    catch (error) {
      if (error.name === 'AbortError') status.textContent = 'أُلغي اختيار المجلد. لم يتغيّر الارتباط.';
      throw error;
    }
  }

  async function connectPublic(dir) {
    const target = await readDestination(dir);
    const active = getCurrentProject();
    if (!hasProjectSource(active) || siteAddress(active.meta.link) !== target.address || active.copyOfSite === target.address) {
      const saved = await loadProjectForSite(target.address).catch(() => null);
      const message = 'اخترت مجلد نشر ' + target.label + ' للموقع ' + target.address +
        ' . ملفات التحرير والوسائط الخاصة تُحفظ في مجلد مستقل يحتوي على webby-project.json ومجلد media.';
      let source;
      if (saved?.handle) {
        const choice = await showSelect(message, [
          { value: 'saved', label: 'فتح مشروع التحرير المرتبط · ' + saved.handle.name },
          { value: 'choose', label: 'اختيار مجلد تحرير آخر' }
        ]);
        if (!choice) return false;
        if (choice === 'saved') {
          source = saved.handle;
          if (!await ensurePermission(source, 'read')) throw new Error('تعذّر الوصول إلى مشروع التحرير المرتبط. اختر مجلده يدوياً.');
        }
      } else if (!await showConfirm(message, 'اختيار مجلد التحرير')) return false;
      source ||= await choose('webby-open', 'read');
      if (!await loadPrivate(source, target)) return false;
    }
    const ws = workspaceOf(getCurrentProject());
    if (ws) {
      const online = await onlineFolder(ws);
      if (!online || !(await online.isSameEntry(target.handle) || await online.resolve(target.root) !== null)) {
        throw new Error('مشروع التحرير مرتبط بمجلد Online مختلف. افتح المجلد الرئيسي المطابق لتحديثه.');
      }
    }
    attach(target);
    return true;
  }

  async function openFolder() {
    const dir = await choose('webby-open', 'read');
    if (dir.name === ONLINE) {
      if (!await showConfirm('اختر المجلد الرئيسي الذي يضم Online وOffline لفتح نسخة التحرير الخاصة.', 'اختيار المجلد الرئيسي')) return false;
      const root = await choose('webby-workspace', 'read');
      const online = await onlineFolder(await readWorkspace(root));
      if (!online || !await online.isSameEntry(dir)) throw new Error('المجلد الرئيسي لا يخص نسخة النشر التي اخترتها.');
      return loadPrivate(root);
    }
    const found = await inspectFolder(dir);
    if (found.kind !== 'publication') return loadPrivate(found.handle);
    if (await connectPublic(found.handle)) {
      status.textContent = destination.label + ' · جاهز للتحديث المحلي';
      return true;
    }
    return false;
  }

  async function run(saved = false) {
    if (!isFsAccessSupported()) throw new Error('التحديث المباشر يحتاج متصفحاً يدعم المجلدات مثل Chrome أو Edge. يبقى تصدير ZIP متاحاً.');
    let project = getCurrentProject();
    if (destination && siteAddress(project.meta.link) !== destination.address) destination = null;
    if (!hasProjectSource(project)) {
      if (!await showConfirm('افتح مجلد مشروع التحرير أو مجلد الموقع المنشور لربطهما قبل التحديث.', 'اختيار المجلد')) return;
      if (!await openFolder()) return;
      project = getCurrentProject();
    }
    if (!saved && project.workspaceId) return saveForUpdate();
    if (!siteAddress(project.meta.link)) throw new Error('حدّد رابط الموقع في الإعدادات ثم اختر الحفظ أونلاين لتجهيز النشر.');
    const ws = workspaceOf(project);
    let target;
    if (ws) {
      target = await workspaceDestination(project);
      checkDestination(project, target);
      if (target.initial && !target.pending && target.hosting === 'static' && !ws.info.publication) {
        const hosting = await choosePublicationTarget({ address: target.address, suggested: 'static' }, true);
        if (!hosting) return false;
        target = await workspaceDestination(project, hosting);
      }
    } else if (destination) {
      const choice = await showSelect('مجلد النشر المحلي', [
        { value: 'use', label: 'تحديث ' + destination.label },
        { value: 'change', label: 'اختيار مجلد نشر آخر' }
      ]);
      if (!choice) return;
      if (choice === 'change') {
        const dir = await choose('webby-publish', 'read');
        attach(await readDestination(dir));
      }
    } else {
      if (!await showConfirm('اختر مجلد النشر المحلي للموقع ' + siteAddress(project.meta.link) +
        ' . اختر جذر مستودع GitHub أو GitLab أو مجلد public. لن يُرفع شيء إلى الإنترنت.', 'اختيار مجلد النشر')) return;
      const dir = await choose('webby-publish', 'read');
      attach(await readDestination(dir));
    }
    if (!ws) {
      target = await readDestination(destination.handle);
      attach(target);
    }
    let previous = target;
    if (target.initial && !target.pending && (project._legacyDiscovery?.map || project._legacyDiscovery?.fingerprint)) {
      const old = await loadDestination(target.address).catch(() => null);
      if (old && await old.queryPermission({ mode: 'read' }) === 'granted') {
        previous = await readDestination(old);
      } else {
        const choice = await showSelect('لم يسجّل المشروع القديم كل خيارات الاكتشاف. يمكنك قراءتها من مجلد نشر سابق.', [
          { value: 'choose', label: 'قراءة الإعدادات من مجلد النشر السابق' },
          { value: 'project', label: 'المتابعة بإعدادات المشروع فقط' }
        ]);
        if (!choice) return false;
        if (choice === 'choose') previous = await readDestination(await choose('webby-publish', 'read'));
      }
    }
    const settings = inheritedSettings(project, previous);
    let adopt = false;
    if (Object.keys(settings).length) {
      const info = [
        settings.publicMap && 'الظهور في الاكتشاف وروابط الخريطة (' + settings.publicMap.links.length + ')',
        settings.announcementUrl && 'بصمة الإعلان'
      ].filter(Boolean);
      const choice = await showSelect('المشروع القديم لا يسجّل هذه الخيارات الموجودة في مجلد النشر. ' + info.join('، ') +
        (settings.publicMap?.links.length ? ' · ' + settings.publicMap.links.join(' · ') : ''), [
        { value: 'preserve', label: 'الحفاظ على اختيارات الموقع المنشور' },
        { value: 'project', label: 'استخدام إعدادات المشروع الحالي فقط' }
      ]);
      if (!choice) return;
      adopt = choice === 'preserve';
    }
    if (!await confirmShared(project)) return;
    if (saved && Object.keys(settings).length) {
      if (adopt) Object.assign(project.meta, settings);
      delete project._legacyDiscovery;
      onSettings();
      await saveSettings();
      adopt = false;
    }
    const source = adopt ? { ...project, meta: { ...project.meta, ...settings } } : project;
    const plan = await progress('إعداد التحديث…', report => planUpdate(project, target, report, source));
    if (!await review(plan, isDirty())) return;
    if (!await ensurePermission(target.handle)) throw new Error('لم يُمنح إذن الكتابة في مجلد النشر. لم يُطبّق التحديث.');
    try {
      await progress('تحديث الموقع…', report => applyUpdate(plan, report));
    } catch (error) {
      if (ws) await changed(project);
      throw error;
    }
    if (adopt) {
      Object.assign(project.meta, settings);
      onSettings();
    }
    delete project._legacyDiscovery;
    if (ws) {
      const publication = { siteRevision: source.siteRevision, builderRelease: BUILDER_RELEASE,
        hosting: target.hosting || ws.info.publication?.hosting || (target.nested ? 'gitlab' : 'static') };
      try { await recordWorkspace(project, ws, publication); }
      catch (error) {
        throw new Error('تم تجهيز Online محلياً لكن تعذّر تحديث سجل النسخ. راجع المجلد قبل الرفع. ' + error.message);
      }
      await changed(project);
      status.textContent += '\nجاهز للرفع اليدوي · ارفع محتويات Online فقط.';
      return true;
    }
    destination = null;
    display(false, 'اكتمل التحديث المحلي · ' + target.label);
    const linked = await rememberDestination(target.address, target.handle).then(() => true, () => false);
    try { attach(await readDestination(target.handle)); } catch { /* The files were verified during commit. */ }
    status.textContent = 'اكتمل التحديث المحلي · ' + target.label + (linked ? '' : ' · أعد اختيار المجلد في المرة القادمة') +
      (adopt ? ' · احفظ خيارات الاكتشاف في مشروعك.' : '') + ' · راجع التغييرات ثم ارفعها من Git.';
    return true;
  }

  button.addEventListener('click', () => action(() => run()));
  return { changed, openFolder, publish: () => run(true) };
}
