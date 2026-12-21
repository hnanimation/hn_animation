// Shared by the embedded reader and exported script.js. Keep the function
// self-contained so a static publication needs no module loader.
export function createSiteHome(app) {
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return null;
  if (app && !/\/webby\/(?:index\.html)?$/i.test(location.pathname)) return null;
  const here = new URL(app ? '../' : './', location.href).href;
  const key = 'webby.home.v1:' + here;
  const local = host => ['localhost', '127.0.0.1', '[::1]'].includes(host);

  function address(value) {
    if (!value || value.length > 1500 || /[\\\u0000-\u001f\u007f]|%(?:2f|5c|25)/i.test(value)) return '';
    try {
      const url = new URL(value);
      const loopback = local(url.hostname) && local(location.hostname);
      if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return '';
      if (local(url.hostname) && !loopback) return '';
      if (url.username || url.password || url.search || url.hash) return '';
      url.pathname = url.pathname.replace(/\/index\.html$/i, '/').replace(/\/*$/, '/');
      return url.href;
    } catch { return ''; }
  }

  // A fragment is a temporary return address, not proof of identity. Strip it
  // before the post viewer reads the hash or constructs a share link.
  const incoming = location.hash.match(/^#(?:(post-[\w-]{1,128})&)?wb-home=([^&]*)$/);
  let carried = '';
  if (incoming) {
    try { carried = address(decodeURIComponent(incoming[2])); } catch {}
    const clean = new URL(location.href);
    clean.hash = incoming[1] || '';
    // Only an in-tab handoff to a post should make Close return to the list.
    // Shared canonical links have no handoff. Never navigate to a supplied return URL.
    const fromList = !!(carried && incoming[1] && history.length > 1);
    history.replaceState({ ...history.state, webbyListEntry: fromList }, '', clean);
  }

  function read(storage) {
    try { return address(window[storage].getItem(key)); } catch { return ''; }
  }
  function rememberTab() {
    try { sessionStorage.setItem(key, home); } catch {}
  }
  let pinned = read('localStorage');
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // An explicit return link remains valid when visiting a guest in an installed window.
  const launch = standalone && !app && !document.referrer && !location.hash &&
    location.pathname === new URL('index.html', here).pathname;
  let home = pinned || carried || (!launch && read('sessionStorage')) || here;
  rememberTab();

  // Install the containing site even when the reader is open under /webby/.
  const manifest = document.querySelector('link[rel="manifest"]');
  if (app && manifest) manifest.href = new URL('manifest.json', here).href;
  let invite;
  const dismissed = key + ':install-dismissed';
  function dismissInstall() {
    invite?.remove();
    invite = null;
    try { sessionStorage.setItem(dismissed, '1'); } catch {}
  }
  if (manifest && !standalone) {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      if (home !== here || invite) return;
      try { if (sessionStorage.getItem(dismissed)) return; } catch {}
      invite = document.createElement('aside');
      invite.className = 'wb-install';
      invite.dir = 'rtl';
      invite.setAttribute('aria-label', 'تثبيت Webby');
      invite.innerHTML =
        '<div><strong>ثبّت Webby ليبقى هذا موقعك الأساسي</strong>' +
        '<p>افتحه من أيقونته لتعود إلى اهتماماتك ومفضّلتك في مكان واحد. تبقى بياناتك مرتبطة بهذا الموقع على هذا الجهاز.</p></div>' +
        '<button type="button" class="wb-install-yes">تثبيت</button>' +
        '<button type="button" class="wb-install-close" aria-label="إغلاق">✕</button>';
      const style = document.createElement('style');
      style.textContent = [
        '.wb-install{position:fixed;z-index:2000;bottom:calc(82px + env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);width:min(490px,94vw);box-sizing:border-box;display:flex;gap:10px;align-items:center;padding:14px;background:#172131;color:#fff;border:1px solid #43556b;border-radius:16px;box-shadow:0 8px 28px #0006;text-align:right;font:14px/1.55 system-ui,sans-serif}',
        '.wb-install p{margin:4px 0 0;font-size:13px;color:#d7e4f7}',
        '.wb-install button{cursor:pointer;border:none;border-radius:10px;padding:0 12px;min-height:38px;background:#2468bf;color:white;font:600 14px system-ui}',
        '.wb-install .wb-install-close{background:#f03c5729;color:#ff8593;align-self:flex-start}',
        '#app:is([data-current-view="publish"],[data-current-view="thisweb"]) .wb-install{display:none}',
        '@media(max-width:480px){.wb-install{display:grid;grid-template-columns:1fr auto}.wb-install-close{grid-column:2;grid-row:1}.wb-install-yes{grid-column:1/-1}}'
      ].join('');
      invite.append(style);
      invite.querySelector('.wb-install-close').onclick = dismissInstall;
      invite.querySelector('.wb-install-yes').onclick = async () => {
        if (home !== here) return dismissInstall();
        try {
          await event.prompt();
          dismissInstall();
        } catch {
          if (invite) {
            invite.querySelector('p').textContent = 'جرّب التثبيت من قائمة المتصفح.';
            invite.querySelector('.wb-install-yes').remove();
          }
        }
      };
      (app || document.body).appendChild(invite);
    });
    window.addEventListener('appinstalled', dismissInstall);
  }

  // Only opt-in Webby destinations understand the suffix on a post link.
  // Modifier clicks and copied links keep the canonical public address.
  function carry(link) {
    const dest = new URL(link.href);
    if (local(new URL(home).hostname) && !local(dest.hostname)) return;
    if (dest.hash && !/^#post-[\w-]{1,128}$/.test(dest.hash)) return;
    const original = dest.href;
    dest.hash = (dest.hash ? dest.hash.slice(1) + '&' : '') + 'wb-home=' + encodeURIComponent(home);
    link.href = dest.href;
    setTimeout(() => { if (link.href === dest.href) link.href = original; }, 0);
  }

  function save(value) {
    const chosen = value ? address(value) : '';
    if (value && !chosen) throw new Error('عنوان الموقع الأساسي غير صالح.');
    try {
      if (chosen) localStorage.setItem(key, chosen);
      else localStorage.removeItem(key);
    } catch { throw new Error('تعذّر حفظ الاختيار في هذا المتصفح.'); }
    pinned = chosen;
    home = chosen || here;
    if (home !== here && invite) dismissInstall();
    rememberTab();
    render();
  }

  function visit(view) {
    if (home === here || !['web','bookmarks','publish'].includes(view)) return false;
    // Never send private tools to a URL supplied by another site silently.
    if (!pinned && view !== 'web' &&
        !window.confirm('ستنتقل إلى هذا العنوان. تأكّد أنه موقعك الأساسي قبل المتابعة.\n\n' + home)) return true;
    const a = document.createElement('a');
    a.href = new URL('webby/index.html?view=' + view, home).href;
    a.rel = 'noopener noreferrer';
    a.click();
    return true;
  }

  const bars = [];
  const label = url => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  function render() {
    for (const bar of bars) {
      bar.hidden = !app && home === here;
      const back = bar.querySelector('a');
      back.hidden = home === here;
      back.href = home;
      back.title = 'العودة إلى الأساسي · ' + home;
      back.querySelector('bdi').textContent = label(home);
      const current = bar.querySelector('.wb-here');
      current.title = here;
      current.querySelector('span').textContent = home === here ? 'موقعك الأساسي' : 'الموقع الحالي';
      current.querySelector('bdi').textContent = label(here);
      if (app) bar.querySelector('.wb-home-feeds').hidden = home === here;
    }
  }

  function makeBar() {
    const bar = document.createElement('nav');
    bar.className = 'wb-home-bar';
    bar.dir = 'rtl';
    bar.setAttribute('aria-label', 'الموقع الحالي والأساسي');
    bar.innerHTML = '<span class="wb-here"><span></span><bdi dir="ltr"></bdi></span>' +
      '<a class="wb-home-back" rel="noopener noreferrer"><strong>↩ العودة إلى الأساسي</strong><bdi dir="ltr"></bdi></a>';
    if (app) {
      bar.insertAdjacentHTML('beforeend',
        '<button type="button" class="wb-home-set" aria-label="إعداد الموقع الأساسي" aria-haspopup="dialog">تغيير الأساسي</button>' +
        '<div class="wb-home-feeds"><button type="button">اكتشافي</button><span aria-current="page">اكتشاف هذا الموقع</span></div>');
      bar.querySelector('.wb-home-feeds button').onclick = () => visit('web');
    }
    bars.push(bar);
    return bar;
  }

  if (app || home !== here) {
    const style = document.createElement('style');
    style.textContent = [
      '.wb-home-bar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;box-sizing:border-box;width:100%;padding:5px 12px;background:var(--bg-panel,#151619);color:var(--text,#eee);font:13px/1.45 system-ui,sans-serif;flex:none;border-block-end:1px solid #8884}',
      'body>.wb-home-bar{position:sticky;top:0;z-index:9}',
      '.wb-home-bar[hidden],.wb-home-bar [hidden],.wb-home-bar .wb-home-feeds{display:none}',
      '.wb-home-bar .wb-here,.wb-home-bar a{display:flex;align-items:center;gap:6px;flex:1;min-width:0}',
      '.wb-home-bar strong{white-space:nowrap}.wb-home-bar bdi{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
      '.wb-home-bar a,.wb-home-bar button{font:inherit;text-decoration:none;cursor:pointer;border:0;border-radius:8px;padding:6px 9px;background:#80baff19;color:#93c5fd}',
      '.wb-home-bar a{flex:0 1 auto;max-width:48%;color:#fff;background:#28599d}.wb-home-bar a:hover,.wb-home-bar button:hover{filter:brightness(1.17)}',
      '#app[data-current-view="web"] .wb-home-bar .wb-home-feeds:not([hidden]){display:flex;flex-basis:100%;justify-content:center;align-items:center;gap:6px}',
      '.wb-home-feeds>*{flex:1;text-align:center;max-width:230px}.wb-home-feeds span{font-weight:700;border-bottom:2px solid var(--accent,#fa527c);padding-block:5px}',
      '@media(max-width:620px){.wb-home-bar{padding:4px 8px;gap:4px;font-size:12px}.wb-home-bar a,.wb-home-bar button{padding:7px}.wb-home-bar .wb-here,.wb-home-bar a{flex-direction:column;gap:0;align-items:stretch;text-align:center}.wb-home-bar a{flex:1.4;min-width:112px}.wb-home-bar bdi{font-size:11px}}'
    ].join('\n');
    document.head.append(style);
    if (app) app.querySelector('.topbar').after(makeBar());
    else {
      document.body.prepend(makeBar());
      document.querySelector('#webby-card-modal .wcm-toolbar')?.after(makeBar());
    }
    render();
  }
  return {
    here, standalone, get home() { return home; }, get pinned() { return pinned; },
    install() { invite?.querySelector('.wb-install-yes')?.click(); },
    address, save, visit, carry
  };
}

export let readerHome = null;
export function initReaderHome(app) {
  readerHome = createSiteHome(app);
  return readerHome;
}
