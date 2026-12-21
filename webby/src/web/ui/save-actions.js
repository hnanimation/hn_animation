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

const optionsIcon = '<svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 12h.01M12 12h.01M16 12h.01"/></svg>';

function paint(button) {
  if (!saved) {
    try { saved = new Set(isGuest(readerHome) ? [] : personalList('bookmarks').map(libraryKey)); }
    catch { saved = new Set(); }
  }
  const on = saved.has(button.dataset.key);
  button.classList.toggle('has-bookmark', on);
  button.title = on ? 'خيارات · محفوظ في المفضلة' : 'خيارات';
  button.setAttribute('aria-label', button.title);
}

export function refreshSaveButtons(root = document) {
  saved = null;
  root.querySelectorAll('.wb-options').forEach(paint);
}
export function refreshCardSave(card) {
  const button = card.querySelector('.wb-options');
  if (button) paint(button);
}
window.addEventListener('webby:library-changed', e => {
  if (e.detail === 'bookmarks') refreshSaveButtons();
});
window.addEventListener('storage', e => {
  if (!e.key || e.key === 'webby_user_data_v1') refreshSaveButtons();
});
window.addEventListener('pageshow', () => refreshSaveButtons());

function addOptions(card, entry, follow) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'wb-options';
  trigger.innerHTML = optionsIcon;
  trigger.dataset.key = libraryKey(entry);
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  paint(trigger);
  trigger.onclick = event => {
    event.stopPropagation();
    try { showOptions(trigger, card, entry, follow); }
    catch (error) { message(error.message); }
  };
  card.append(trigger);
}

function saveButton(card, entry, dialog) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wb-save';
  button.innerHTML = icon;
  button.dataset.key = libraryKey(entry);
  const on = !isGuest(readerHome) && personalList('bookmarks').some(item => libraryKey(item) === button.dataset.key);
  button.setAttribute('aria-pressed', String(on));
  button.append(on ? 'إزالة من المحفوظات' : 'حفظ في المفضلة');
  button.onclick = () => {
    dialog.close();
    try {
      if (isGuest(readerHome)) {
        if (entry.source) requestAtHome(readerHome, 'post', entry.source, entry.id);
        else message('انسخ الرابط واحفظه من «المفضلة» في موقعك الأساسي.');
        return;
      }
      const adding = !personalList('bookmarks').some(item => libraryKey(item) === button.dataset.key);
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
      addOptions(card, linkEntry(url, item.title, item.source?.name));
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

function showOptions(trigger, card, entry, follow) {
  const dialog = document.createElement('dialog');
  dialog.className = 'wb-options-panel';
  dialog.dir = 'rtl';
  dialog.setAttribute('aria-label', 'خيارات البطاقة');
  dialog.innerHTML = '<div></div><p role="status"></p>';
  const panel = dialog.querySelector('div');
  const controller = new AbortController();
  panel.append(saveButton(card, entry, dialog));
  const details = follow?.();
  if (details) addFollowChoices(dialog, panel, entry, details, controller.signal);

  // A top-layer dialog avoids clipping by the card or its scrolling grid.
  let anchorTop;
  const position = () => {
    const rect = trigger.getBoundingClientRect();
    anchorTop = rect.top;
    const { offsetWidth: w, offsetHeight: h } = dialog;
    const below = rect.bottom + 5;
    const top = below + h <= innerHeight - 8 ? below : rect.top - h - 5;
    dialog.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + 'px';
    dialog.style.left = Math.max(8, Math.min(rect.left, innerWidth - w - 8)) + 'px';
  };
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right ||
        event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  };
  const observer = new ResizeObserver(position);
  dialog.onclose = () => {
    controller.abort();
    observer.disconnect();
    trigger.setAttribute('aria-expanded', 'false');
    dialog.remove();
  };
  document.body.append(dialog);
  trigger.setAttribute('aria-expanded', 'true');
  dialog.showModal();
  position();
  observer.observe(dialog);
  window.addEventListener('resize', position, { signal: controller.signal });
  window.addEventListener('scroll', event => {
    // Focus can enqueue a scroll event before the dialog opens.
    if (!dialog.contains(event.target) && Math.abs(trigger.getBoundingClientRect().top - anchorTop) > 4) {
      dialog.close();
    }
  }, { capture: true, signal: controller.signal });
}

function addFollowChoices(dialog, panel, entry, { author, confirmWarning }, signal) {
  const status = dialog.querySelector('p');
  const list = isGuest(readerHome) ? [] : personalList('subscriptions');
  for (const item of [{ type: 'wddp', url: entry.source, name: entry.name }, author]) {
    if (!item) continue;
    const active = list.some(s => libraryKey(s) === libraryKey(item));
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.follow = item.publisher ? 'publisher' : 'site';
    button.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (item.publisher ? '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>' :
        '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/>') +
      (item.publisher ? '<path d="M16 10h6' + (active ? '' : 'M19 7v6') + '"/>' : '') + '</svg>';
    const name = document.createElement('bdi');
    name.textContent = item.publisher ? item.creator : entry.name;
    button.append((active ? 'إلغاء متابعة ' : 'متابعة ') + (item.publisher ? 'الناشر' : 'الموقع'), name);
    button.title = name.textContent;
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
        else await syncSite(item.url, { adding: true, signal, confirmWarning });
        dialog.close();
        message(active ? 'أُلغيت المتابعة' : 'تمت المتابعة');
      } catch (error) {
        status.textContent = error.message;
        panel.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
    panel.append(button);
  }
}

export function addSavedOptions(card, entry, currentPost, confirmWarning) {
  addOptions(card, entry, () => {
    const post = currentPost();
    if (!post || !card.querySelector('.wb-site-link[href]')) return null;
    return { author: publisherEntry(entry.source, post, entry.name), confirmWarning };
  });
}

export function addPostActions(card, site, post, name, nav, confirmWarning) {
  const entry = postEntry(site.href, post, name, nav?.enabled === true && nav.home_fragment === true);
  addOptions(card, entry, () => ({ author: publisherEntry(site.href, post, name), confirmWarning }));
}
