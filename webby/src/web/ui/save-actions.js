import { readerHome } from '../../core/site-home.js';
import { libraryKey } from '../../core/user-data.js';
import { linkEntry, postEntry, personalList, changeEntry, requestAtHome, isGuest } from '../../core/library.js';
import { previewLookup } from '../core/post-index.js';
import { sourceRecord } from '../core/source-directory.js';
import { syncSite, removeSite } from '../core/webby-sites.js';

const icon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1Z"/></svg>';
let toastTimer, saved;

function message(text) {
  let el = document.querySelector('.wb-library-toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'wb-library-toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

function paint(button) {
  if (!saved) {
    try { saved = new Set(isGuest(readerHome) ? [] : personalList('bookmarks').map(libraryKey)); }
    catch { saved = new Set(); }
  }
  const on = saved.has(button.dataset.key);
  button.setAttribute('aria-pressed', String(on));
  button.title = on ? 'إزالة من المحفوظات' : 'حفظ في المفضلة';
  button.setAttribute('aria-label', button.title);
}

export function refreshSaveButtons(root = document) {
  saved = null;
  root.querySelectorAll('.wb-save').forEach(paint);
}
export function refreshCardSave(card) {
  const button = card.querySelector('.wb-save');
  if (button) paint(button);
}
window.addEventListener('webby:library-changed', e => {
  if (e.detail === 'bookmarks') refreshSaveButtons();
});
window.addEventListener('storage', e => {
  if (!e.key || e.key === 'webby_user_data_v1') refreshSaveButtons();
});
window.addEventListener('pageshow', () => refreshSaveButtons());

function saveButton(entry) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wb-save';
  button.innerHTML = icon;
  button.dataset.key = libraryKey(entry);
  paint(button);
  button.onclick = event => {
    event.stopPropagation();
    try {
      if (isGuest(readerHome)) {
        if (entry.source) requestAtHome(readerHome, 'post', entry.source, entry.id);
        else message('انسخ الرابط واحفظه من «المفضلة» في موقعك الأساسي.');
        return;
      }
      const adding = !personalList('bookmarks').some(item => libraryKey(item) === button.dataset.key);
      const card = button.closest('.web-card');
      entry.kind = card.dataset.type || entry.kind;
      changeEntry('bookmarks', entry, adding, card.querySelector('.web-card-thumb img'), entry.source ? {
        logo: card.querySelector('.wb-site-link img'),
        avatar: card.querySelector('.wb-publisher-link img'),
        creator: entry.creator_id || entry.creator
      } : null);
      message(adding ? 'تم الحفظ في المفضلة' : 'أُزيل من المحفوظات');
    } catch (error) { message(error.message); }
  };
  return button;
}

export function addLinkSave(card, item) {
  for (const url of [item.original_url, item.media_url]) {
    if (!url) continue;
    try {
      card.append(saveButton(linkEntry(url, item.title, item.source?.name)));
      break;
    } catch { /* Skip local previews and unsupported schemes. */ }
  }
}

export function publisherEntry(address, post, name) {
  const lookup = previewLookup(address, [post]);
  const { key, name: creator } = lookup.publishers.values().next().value;
  return key === 'unknown' ? null : { type: 'wddp-publisher', url: address, publisher: key,
    name, creator: creator || key.slice(3) };
}

export async function followPublisher(entry) {
  const record = await sourceRecord(entry.url).catch(() => null);
  if (record?.directDescriptor) entry.directDescriptor = true;
  changeEntry('subscriptions', entry, true);
}

function chooseFollow(entry, author, confirmWarning) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wb-follow-dialog';
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-label', 'خيارات المتابعة');
  dialog.innerHTML = '<header><strong>خيارات المتابعة</strong><button type="button" aria-label="إغلاق">×</button></header>' +
    '<bdi dir="ltr"></bdi><div></div><p role="status"></p>';
  dialog.querySelector('bdi').textContent = entry.source;
  const panel = dialog.querySelector('div');
  const status = dialog.querySelector('p');
  const controller = new AbortController();
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclose = () => { controller.abort(); dialog.remove(); };
  const list = isGuest(readerHome) ? [] : personalList('subscriptions');
  for (const item of [{ type: 'wddp', url: entry.source, name: entry.name }, author]) {
    if (!item) continue;
    const active = list.some(s => libraryKey(s) === libraryKey(item));
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.follow = item.publisher ? 'publisher' : 'site';
    button.textContent = (active ? 'إلغاء متابعة ' : 'متابعة ') +
      (item.publisher ? 'الناشر · ' + item.creator : 'الموقع · ' + entry.name);
    if (item.publisher?.startsWith('name:')) status.textContent = 'هذا الموقع يميّز الناشر بالاسم فقط. قد يتشابه اسمان.';
    button.onclick = async () => {
      if (requestAtHome(readerHome, button.dataset.follow, entry.source, item.publisher ? entry.id : null)) return;
      panel.querySelectorAll('button').forEach(b => { b.disabled = true; });
      status.textContent = 'جارٍ التحديث…';
      try {
        if (item.publisher) {
          if (active) changeEntry('subscriptions', item, false);
          else await followPublisher(item);
        } else if (active) await removeSite(item.url);
        else await syncSite(item.url, { adding: true, signal: controller.signal, confirmWarning });
        dialog.close();
        message(active ? 'أُلغيت المتابعة' : 'تمت المتابعة');
      } catch (error) {
        status.textContent = error.message;
        panel.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    panel.append(button);
  }
  document.body.append(dialog);
  dialog.showModal();
}

export function addPostActions(card, site, post, name, nav, confirmWarning) {
  const entry = postEntry(site.href, post, name, nav?.enabled === true && nav.home_fragment === true);
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'wb-follow';
  more.title = 'خيارات المتابعة';
  more.setAttribute('aria-haspopup', 'dialog');
  more.textContent = 'متابعة';
  more.onclick = event => {
    event.stopPropagation();
    try { chooseFollow(entry, publisherEntry(site.href, post, name), confirmWarning); }
    catch (error) { message(error.message); }
  };
  card.append(saveButton(entry), more);
}
