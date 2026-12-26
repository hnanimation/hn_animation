import { PROFILE_FILE, makeProfile, readProfile, restoreProfile } from '../core/personal-profile.js';
import { downloadBlob } from '../exporter/html-exporter.js';
import { showConfirm, showSelect } from './dialogs.js';

const hasFolders = () => typeof window.showDirectoryPicker === 'function';
const folder = mode => window.showDirectoryPicker({id: 'webby-personal', mode});
const hint = '#wb-personal';
const displayAddress = url => '\u2066' + url.replace(/(.{26})/g, '$1\u200b') + '\u2069';
const privacy = 'الملف خاص وغير مشفّر. يتضمن اهتماماتك وسجلّك ومفضلتك واشتراكاتك وإعداداتك دون مفاتيح API. احفظه خارج مجلدات النشر والفهرس.';

const pendingKey = home => 'webby.transfer.v1:' + home.here;
const reader = root => new URL('webby/index.html?view=web', root).href;
const receipt = '#wb-restored=';

export function takeProfileHint(home) {
  const hash = location.hash;
  if (hash !== hint && !hash.startsWith(receipt)) return null;
  history.replaceState(history.state, '', location.pathname + location.search);
  if (hash === hint) return () => importProfile(home, true);
  return async () => {
    // Only the initiating tab knows the destination. Never accept it from a link.
    const key = pendingKey(home);
    let pending;
    try { pending = JSON.parse(sessionStorage.getItem(key)); } catch {}
    if (!pending || !pending.id || pending.id !== hash.slice(receipt.length)) return;
    sessionStorage.removeItem(key);
    if (!(pending.expires > Date.now()) || home.home !== home.here ||
        home.pinned !== pending.pinned || !pending.target || home.address(pending.target) !== pending.target) {
      return showConfirm('انتهت مهلة النقل أو تغيّر اختيارك. لم يتغيّر الأساسي هنا.', 'حسنًا');
    }
    home.save(pending.target);
    location.replace(reader(pending.target));
  };
}

async function saveFolder(home, target, transferId) {
  const dir = await folder('readwrite');
  let previous;
  for await (const [name, handle] of dir) {
    if (name !== PROFILE_FILE || handle.kind !== 'file') {
      throw new Error('اختر مجلدًا فارغًا خاصًا ببصمتك، أو مجلدًا يحتوي ملف البصمة وحده.');
    }
    previous = handle;
  }
  if (previous) {
    const file = await previous.getFile();
    // A failed first write may have left an empty file. Never replace a
    // non-empty, unrecognized file, or a file changed since confirmation.
    const old = file.size ? await readProfile(file, home) : null;
    const description = old ? 'بصمة من ' + displayAddress(old.from) + ' بتاريخ ' +
      new Date(old.savedAt).toLocaleString('ar') : 'ملف بصمة فارغ';
    if (!await showConfirm('يوجد ' + description +
        '. هل تريد استبداله بنسخة من هذا الموقع؟', 'استبدال الملف')) return false;
    const latest = await previous.getFile();
    if (latest.lastModified !== file.lastModified || latest.size !== file.size) {
      throw new Error('تغيّر ملف البصمة أثناء التأكيد. أعد المحاولة.');
    }
  }
  const data = makeProfile(home.here, target, transferId);
  const file = previous || await dir.getFileHandle(PROFILE_FILE, {create:true});
  const writer = await file.createWritable();
  try {
    await writer.write(data);
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
  if (await (await file.getFile()).text() !== await data.text()) {
    throw new Error('تعذّر التحقّق من حفظ الملف. لم يتغيّر الموقع الأساسي.');
  }
  return true;
}

async function saveCopy(home, target, method, transferId) {
  if (method === 'folder') return saveFolder(home, target, transferId);
  downloadBlob(makeProfile(home.here, target, transferId), PROFILE_FILE);
  if (!target) return true;
  return showConfirm('تأكّد من اكتمال تنزيل ' + PROFILE_FILE +
    ' ثم اختر الملف نفسه في الموقع الجديد. ستبقى النسخة الأصلية هنا.', 'تم التنزيل، متابعة');
}

function saveOptions() {
  return [
    ...(hasFolders() ? [{value:'folder', label:'حفظ في مجلد البصمة الشخصية'}] : []),
    {value:'file', label:'تنزيل ملف البصمة'}
  ];
}

export async function backupProfile(home) {
  const method = await showSelect(privacy, saveOptions());
  if (method && await saveCopy(home, '', method) && method === 'folder') {
    await showConfirm('حُفظت بصمتك. لاستعادتها افتح «تغيير الأساسي» في موقع تثق به واختر «استعادة بصمتي».', 'حسنًا');
  }
}

function chooseFile() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => resolve(input.files[0]);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function importProfile(home, transferring = false) {
  const method = await showSelect('استعادة بصمتي في ' + displayAddress(home.here) +
    ' ستتيح لهذا الموقع قراءة بياناتك الخاصة. تابع فقط إذا كنت تثق به. اختر ملف البصمة أو مجلده الخاص فقط.', [
    {value:'file', label:'اختيار ملف البصمة'},
    ...(hasFolders() ? [{value:'folder', label:'اختيار مجلد البصمة'}] : [])
  ]);
  if (!method) return;
  let file;
  if (method === 'folder') {
    const dir = await folder('read');
    try { file = await (await dir.getFileHandle(PROFILE_FILE)).getFile(); }
    catch { throw new Error('تعذّرت قراءة ملف البصمة من المجلد المحدد.'); }
  } else {
    file = await chooseFile();
  }
  if (!file) return;
  const profile = await readProfile(file, home);
  if (profile.to && profile.to !== home.here) throw new Error('هذه البصمة مخصّصة لموقع آخر.');
  const data = profile.data;
  const summary = 'بصمة من ' + displayAddress(profile.from) + ' بتاريخ ' + new Date(profile.savedAt).toLocaleString('ar') +
    ' · اهتمامات ' + data.search_history_web.length + ' · اشتراكات ' + data.subscriptions.length +
    ' · مفضلة ' + data.bookmarks.length + '. تُدمج القوائم ضمن حدود السجل وتُطبّق تفضيلات الملف. ' +
    'سيصبح ' + displayAddress(home.here) + ' موقعك الأساسي. مجلد الفهرس يحتاج إلى ربط منفصل. عند فتح Web تُستخدم اهتماماتك للبحث لدى المصادر المفعّلة.';
  if (!await showConfirm(summary, 'دمج البصمة واعتماد الموقع')) return;
  restoreProfile(profile, home);
  if (transferring && profile.transferId && profile.to === home.here && profile.from !== home.here &&
      await showConfirm('تم دمج بصمتك هنا. هل تريد اعتماد هذا الموقع أساسيًا أيضًا في ' +
        displayAddress(profile.from) + '؟ ستمرّ بالموقع السابق ثم تعود هنا. الإلغاء يُبقي اختياره السابق.',
        'تأكيد في الموقع السابق')) {
    location.replace(reader(profile.from) + receipt + profile.transferId);
    return;
  }
  location.reload();
}

export async function changeHome(home, target, dirty) {
  if (target === home.here) {
    if (home.home !== home.here && new URL(home.home).origin !== location.origin) {
      const action = await showSelect('استعد بصمتك من نسخة محفوظة أو تابع دونها. بعد اعتماد هذا الموقع يمكنك ربط مجلد الفهرس السابق من Web بإذن منفصل.', [
        {value:'restore', label:'استعادة بصمتي واعتماد هذا الموقع'},
        {value:'back', label:'العودة للأساسي لحفظ بصمتي أولًا'},
        {value:'only', label:'اعتماد هذا الموقع دون نقل'}
      ]);
      if (!action) return;
      if (action === 'restore') return importProfile(home);
      if (action === 'back') return home.visit('web');
    }
    return home.save(target);
  }
  if (target === home.home || home.home !== home.here || new URL(target).origin === location.origin) {
    if (await showConfirm('سيُفتح اكتشافي والمفضلة والنشر في ' + displayAddress(target) +
        '. سيُحفظ العنوان فقط.', 'اعتماد الموقع')) home.save(target);
    return;
  }
  const action = await showSelect('تغيير الأساسي إلى ' + displayAddress(target) +
    ' · لنقل بصمتك احفظ نسخة هنا ثم اخترها في الموقع الجديد. يمكنك ربط فهرسك السابق من Web هناك بإذن منفصل. ' + privacy, [
    ...saveOptions(), {value:'only', label:'تغيير الأساسي دون نقل البصمة'}
  ]);
  if (!action) return;
  if (action === 'only') return home.save(target);
  if (dirty) throw new Error('احفظ تعديلات مشروعك قبل الانتقال لنقل البصمة.');
  const id = crypto.randomUUID();
  if (!await saveCopy(home, target, action, id)) return;
  try {
    sessionStorage.setItem(pendingKey(home), JSON.stringify({
      id, target, pinned: home.pinned, expires: Date.now() + 30 * 60 * 1000
    }));
  } catch {
    throw new Error('حُفظ الملف وتعذّر بدء النقل في هذا التبويب. يمكنك استعادته يدويًا في الموقع الجديد.');
  }
  // A neutral hint only. No user data, source URL or file handle crosses origins.
  const link = document.createElement('a');
  link.href = reader(target) + hint;
  link.rel = 'noopener noreferrer';
  link.click();
}
