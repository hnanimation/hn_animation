import { createSiteHome } from '../core/site-home.js';

export const SITE_SCRIPT = `(function(){
  const siteHome = (${createSiteHome.toString()})(null);
  /* One post viewer for images, text and video. */
  var cardDialog = document.getElementById('webby-card-modal');
  var descDialog = document.getElementById('webby-desc-modal');
  var savedScrollY = 0;

  function lockScroll(){
    if (document.body.classList.contains('webby-modal-open')) return;
    savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
    document.body.style.top = '-' + savedScrollY + 'px';
    document.body.classList.add('webby-modal-open');
  }

  function unlockScroll(){
    document.body.classList.remove('webby-modal-open');
    document.body.style.top = '';
    window.scrollTo(0, savedScrollY);
  }

  if (cardDialog) {
    const post = cardDialog.querySelector('.wcm-post');
    const layout = cardDialog.querySelector('.wcm-layout');
    const stage = post.querySelector('.wcm-stage');
    const content = post.querySelector('.wcm-content');
    let loadingCover = null;
    const title = post.querySelector('.wcm-title');
    const meta = post.querySelector('.wcm-meta');
    const tags = post.querySelector('.wcm-tags');
    const section = cardDialog.querySelector('.wcm-section');
    const sidebar = cardDialog.querySelector('.wcm-related');
    const list = sidebar.querySelector('.wcm-list');
    const back = cardDialog.querySelector('.wcm-previous');
    const close = cardDialog.querySelector('.wcm-close');
    const previous = [];
    let active = null;
    let opener = null;

    const cards = Array.from(document.querySelectorAll('main [data-webby-card]'));
    const extra = document.getElementById('webby-other-posts');
    if (extra) cards.push(...extra.content.querySelectorAll('[data-webby-card]'));

    function readCard(card) {
      const video = card.querySelector('.card-video');
      const image = card.querySelector('.card-image');
      return {
        card,
        info: card.dataset,
        sectionId: card.closest('.section')?.id,
        video: video?.getAttribute('src') || '',
        thumbnail: video?.getAttribute('poster') || image?.getAttribute('src') || '',
        keywords: Array.from(card.querySelectorAll('.tag'), tag => tag.textContent.trim().toLowerCase())
      };
    }

    const published = !!document.querySelector('link[rel="wddp"]') && /^https?:$/.test(location.protocol);
    const params = new URLSearchParams(location.search);
    const allLink = document.querySelector('.site-all-posts');
    const filtering = published && allLink && (location.pathname.endsWith('/') || location.pathname.endsWith('/index.html')) &&
      (params.get('posts') === 'all' || params.has('publisher') || params.has('publisherOf'));
    const posts = cards.map(readCard);

    // The public index contains the remaining sections as inert templates.
    // Move only matching cards into the site's own layout, never into discovery.
    if (filtering) {
      const language = document.documentElement.lang;
      const [authorLabel, missing] = ({
        ar: ['الناشر', 'لم يعد هذا الناشر متاحًا.'],
        en: ['Publisher', 'This publisher is unavailable.'],
        fr: ['Auteur', 'Cet auteur est indisponible.'],
        es: ['Autor', 'Este autor no está disponible.']
      })[language] || ['الناشر', 'لم يعد هذا الناشر متاحًا.'];
      const authors = new Map();
      for (const { info } of posts) {
        if (info.creatorId && info.author) authors.set(info.creatorId, info.author);
      }
      const requested = params.has('publisher') || params.has('publisherOf');
      const by = params.has('publisher') ? params.get('publisher')
        : posts.find(item => item.info.postId === params.get('publisherOf'))?.info.creatorId;
      const missingAuthor = requested && !authors.has(by);
      const matches = posts.filter(({ info }) => !requested || (!missingAuthor && info.creatorId === by));
      matches.sort((a, b) => Number(b.info.postTime) - Number(a.info.postTime));
      const nav = document.querySelector('.site-nav');
      const current = nav.querySelector('[aria-current="page"]');
      current?.classList.remove('active');
      current?.removeAttribute('aria-current');
      allLink.classList.add('active');
      allLink.setAttribute('aria-current', 'page');
      const row = document.createElement('div');
      row.className = 'site-post-filter';
      const select = document.createElement('select');
      select.setAttribute('aria-label', authorLabel);
      select.append(new Option(allLink.textContent, ''));
      for (const [id, name] of authors) select.append(new Option(authorLabel + ' · ' + name, id));
      if (missingAuthor) {
        const unavailable = new Option(missing, 'unavailable');
        unavailable.disabled = true;
        select.append(unavailable);
      }
      const selection = missingAuthor ? 'unavailable' : by || '';
      select.value = selection;
      select.onchange = () => {
        location.assign(select.value ? './?publisher=' + encodeURIComponent(select.value) : allLink.href);
      };
      // Browsers can restore the control's last change when navigating back.
      window.addEventListener('pageshow', () => {
        select.value = selection;
      });
      const count = document.createElement('output');
      count.dir = missingAuthor ? 'auto' : 'ltr';
      count.textContent = missingAuthor ? missing : matches.length + ' / ' + posts.length;
      row.append(select, count);
      nav.after(row);
      const grid = document.createElement('div');
      grid.className = 'grid';
      for (const item of matches) grid.append(item.card);
      document.querySelector('main').replaceChildren(grid);
    }
    for (const item of posts) {
      const image = item.card.querySelector('.card-image[data-original]');
      if (image) {
        const useOriginal = () => {
          image.onerror = null;
          item.thumbnail = image.dataset.original;
          image.src = item.thumbnail;
        };
        image.onerror = useOriginal;
        if (image.complete && !image.naturalWidth && image.isConnected) useOriginal();
      }
      const video = item.card.querySelector('.card-video:not([poster])');
      if (video && video.isConnected) {
        // A metadata-only load can leave an empty still on mobile browsers.
        const showFrame = () => {
          if (video.readyState < 2 && video.duration > 0) {
            video.currentTime = Math.min(.1, video.duration / 2);
          }
        };
        if (video.readyState) showFrame();
        else video.addEventListener('loadedmetadata', showFrame, { once: true });
      }
    }
    const byCard = new Map(posts.map(item => [item.card, item]));

    const siteName = document.querySelector('.site-name')?.textContent.trim() || location.hostname;
    const siteLogo = document.querySelector('.site-logo');

    function siteLink() {
      const link = document.createElement('a');
      link.className = 'site-home-link';
      link.href = './';
      link.title = siteName;
      link.setAttribute('aria-label', 'الصفحة الرئيسية · ' + siteName);
      return link;
    }

    function publisherLink(item) {
      const link = document.createElement('a');
      const dest = new URL('./', location.href);
      if (item.info.creatorId) dest.searchParams.set('publisher', item.info.creatorId);
      else dest.searchParams.set('publisherOf', item.info.postId);
      link.href = dest.href;
      link.className = 'card-author';
      link.title = 'منشورات ' + item.info.author;
      link.setAttribute('aria-label', link.title);
      return link;
    }

    let siteIdentity;
    if (published) {
      const brand = document.querySelector('.site-brand-row');
      if (brand) {
        const home = siteLink();
        home.classList.add('site-brand-row');
        home.append(...brand.childNodes);
        brand.replaceWith(home);
      }
      const name = cardDialog.querySelector('.wcm-location bdi');
      const home = siteLink();
      name.replaceWith(home);
      if (siteLogo) home.append(siteLogo.cloneNode(true));
      home.append(name);
      siteIdentity = home.cloneNode(true);

      for (const item of posts) {
        const author = item.card.querySelector('.card-author');
        if (!author) continue;
        const link = publisherLink(item);
        link.append(...author.childNodes);
        author.replaceWith(link);
        // Sibling controls keep the identity link out of the post button.
        item.card.removeAttribute('role');
        item.card.removeAttribute('tabindex');
        item.card.removeAttribute('aria-haspopup');
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'card-open';
        open.setAttribute('aria-haspopup', 'dialog');
        open.setAttribute('aria-label', item.info.title || item.info.description.slice(0, 96) || cardDialog.dataset.defaultTitle);
        item.card.prepend(open);
      }
    }

    function suggestionsFor(current) {
      const keywords = new Set(current.keywords);
      return posts.filter(item => item !== current).map(item => {
        const common = item.keywords.filter(tag => keywords.has(tag)).length;
        const sameSection = item.sectionId === current.sectionId;
        return { item, score: common * 2 + Number(sameSection) };
      }).sort((a, b) => b.score - a.score).slice(0, 12).map(match => match.item);
    }

    function makeSpan(className, label) {
      const span = document.createElement('span');
      span.className = className;
      if (label) {
        span.textContent = label;
        span.dir = 'auto';
      }
      return span;
    }

    function makeSuggestion(item) {
      const info = item.info;
      const choice = document.createElement('div');
      choice.className = 'wcm-choice';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'wcm-choice-open';
      const thumb = makeSpan('wcm-thumb');
      thumb.setAttribute('aria-hidden', 'true');
      thumb.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="4" y="2" width="16" height="20" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>';
      if (item.thumbnail) {
        const img = new Image();
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.onerror = () => {
          const original = item.card.querySelector('.card-image')?.dataset.original;
          if (original && img.getAttribute('src') !== original) img.src = original;
          else img.remove();
        };
        img.src = item.thumbnail;
        thumb.appendChild(img);
      } else if (item.video) {
        // Previews may not have an exported poster yet.
        const preview = document.createElement('video');
        preview.preload = 'metadata';
        preview.muted = true;
        preview.playsInline = true;
        preview.src = item.video;
        thumb.appendChild(preview);
      }
      if (item.video) {
        const badge = makeSpan('wcm-play');
        badge.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor"><path d="M3 1l12 7-12 7z"/></svg>';
        thumb.appendChild(badge);
      }

      const caption = makeSpan('wcm-caption');
      const label = info.title || info.description.slice(0, 96) || cardDialog.dataset.defaultTitle;
      caption.appendChild(makeSpan('wcm-choice-title', label));
      button.setAttribute('aria-label', label);
      if (info.author && published) {
        const author = publisherLink(item);
        author.classList.add('wcm-byline');
        const avatar = item.card.querySelector('.card-author-avatar');
        if (avatar) author.append(avatar.cloneNode(true));
        author.append(makeSpan('author-name', info.author));
        caption.append(author);
      } else if (info.author) caption.appendChild(makeSpan('wcm-byline', info.author));
      const details = [info.section, info.date].filter(Boolean).join(' · ');
      if (details) caption.appendChild(makeSpan('wcm-byline', details));
      button.append(thumb);
      choice.append(button, caption);
      choice.addEventListener('click', event => {
        if (event.target.closest('a')) return;
        previous.push(active);
        if (previous.length > 50) previous.shift();
        displayPost(item);
      });
      return choice;
    }

    function clearMedia() {
      if (loadingCover) {
        loadingCover.onload = loadingCover.onerror = null;
        loadingCover = null;
      }
      for (const node of post.querySelectorAll('video, audio, .wcm-image')) {
        node.onerror = null;
        if (node.pause) node.pause();
        node.removeAttribute('src');
        if (node.load) node.load();
      }
      stage.replaceChildren();
      content.replaceChildren();
      stage.hidden = true;
    }

    // Only a leading image or video goes above the title. A paragraph or
    // audio track before the card's cover must keep its original position.
    function showMedia(item) {
      clearMedia();
      const body = document.importNode(item.card.querySelector('.card-content').content, true);
      const first = body.firstElementChild;
      const lead = first?.matches('img,video') ? first : null;
      for (const node of body.querySelectorAll('img, video, audio')) {
        const fromCard = node.hasAttribute('data-from-card');
        const src = fromCard ? item.video || item.thumbnail : node.dataset.src;
        const fail = () => {
          const error = makeSpan('wcm-error', content.dataset.error);
          error.setAttribute('role', 'status');
          node.replaceWith(error);
        };
        node.onerror = fail;
        if (node.tagName === 'IMG') {
          if (!node.alt) node.alt = title.textContent;
          if (node === lead && item.thumbnail && src && src !== item.thumbnail) {
            // Keep the smaller preview in place while the original arrives.
            node.onerror = null;
            node.src = item.thumbnail;
            loadingCover = new Image();
            loadingCover.onload = () => {
              node.onerror = fail;
              node.src = src;
              loadingCover = null;
            };
            loadingCover.onerror = () => {
              loadingCover = null;
              node.onerror = fail;
              if (node.complete && !node.naturalWidth) fail();
            };
            loadingCover.src = src;
            continue;
          }
          if (node !== lead) node.loading = 'lazy';
        } else {
          node.setAttribute('aria-label', title.textContent);
          if (fromCard && item.thumbnail) node.poster = item.thumbnail;
          node.addEventListener('play', () => {
            for (const other of post.querySelectorAll('video, audio')) {
              if (other !== node && !other.paused) other.pause();
            }
          });
        }
        if (src) node.src = src;
        else fail();
      }
      if (lead && lead.parentNode === body) {
        stage.appendChild(lead);
        stage.hidden = false;
      }
      content.appendChild(body);
      if (!stage.hidden && lead.tagName === 'VIDEO') lead.play()?.catch(() => {});
    }

    const share = cardDialog.querySelector('.wcm-share');
    const copy = cardDialog.querySelector('.wcm-copy-link');
    const panel = document.getElementById('wcm-link-panel');
    const field = document.getElementById('wcm-link');
    const notice = cardDialog.querySelector('.wcm-notice');
    const unavailable = document.querySelector('.wcm-unavailable');
    const hosted = location.protocol === 'https:' || location.protocol === 'http:';
    const pageUrl = new URL(location.href);
    pageUrl.hash = '';
    let noticeTimer;
    let missingTimer;
    let pushed = false;

    function resetSharing() {
      clearTimeout(noticeTimer);
      notice.textContent = '';
      panel.hidden = true;
      field.value = '';
    }

    function notify(message) {
      clearTimeout(noticeTimer);
      notice.textContent = message;
      noticeTimer = setTimeout(() => { notice.textContent = ''; }, 2800);
    }

    function shareUrl(item) {
      // Previews must never send a blob URL, a filesystem path or the editor's URL.
      const base = hosted ? pageUrl.href : cardDialog.dataset.siteBase;
      if (!base) return '';
      const target = new URL(item.info.postLink, base);
      target.search = '';
      target.username = '';
      target.password = '';
      return target.href;
    }

    const viewerHome = siteHome || (window.frameElement?.id === 'current-site-frame' && window.frameElement.webbyHome);
    const saveButton = cardDialog.querySelector('.wcm-save');
    let refreshSave, saveLoading;
    function prepareSave() {
      if (!hosted || !viewerHome || !saveButton) return;
      if (refreshSave) return refreshSave();
      if (saveLoading) return;
      saveLoading = import('./webby/src/core/library.js').then(({ initViewerSave, postEntry }) => {
        const name = cardDialog.querySelector('.wcm-location bdi').textContent;
        refreshSave = initViewerSave(saveButton, viewerHome, () => active && postEntry(viewerHome.here, {
          id: active.info.postId, url: shareUrl(active), title: active.info.title || active.info.description.slice(0, 96),
          creator: active.info.author, creator_id: active.info.creatorId
        }, name, true), notify);
      }).catch(() => { saveLoading = null; saveButton.hidden = true; });
    }

    function selectLink(url) {
      field.value = url;
      panel.hidden = false;
      field.focus();
      field.select();
    }

    async function sharePost(useDevice) {
      const item = active;
      if (!item) return;
      const url = shareUrl(item);
      if (!url) return notify(notice.dataset.noUrl);
      try {
        if (useDevice && navigator.share) {
          await navigator.share({ title: title.textContent, url });
          return;
        }
        if (!useDevice && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          if (active === item) {
            resetSharing();
            copy.focus({ preventScroll: true });
            notify(notice.dataset.copied);
          }
          return;
        }
      } catch (error) {
        if (useDevice && error.name === 'AbortError') return;
      }
      // Manual selection also works on HTTP or when clipboard access is denied.
      if (active === item) selectLink(url);
    }

    field.addEventListener('click', () => field.select());
    share.addEventListener('click', () => {
      if (!panel.hidden) resetSharing();
      else sharePost(true);
    });
    copy.addEventListener('click', () => sharePost(false));
    panel.querySelector('button').addEventListener('click', () => sharePost(false));

    function displayPost(item, fromAddress = false) {
      unavailable.hidden = true;
      resetSharing();
      // A single history entry for the viewer. Suggestions have their own back button.
      if (!fromAddress && hosted) {
        const target = new URL(item.info.postLink, pageUrl);
        // Keep a local filter through reload and Back. Share always uses the canonical post link.
        if (filtering) {
          target.pathname = pageUrl.pathname;
          target.search = pageUrl.search;
        }
        if (active) history.replaceState(history.state, '', target);
        else {
          history.pushState({ ...history.state, webbyLocalPost: true }, '', target);
          pushed = true;
        }
      }
      active = item;
      prepareSave();
      const info = item.info;
      section.textContent = info.section;
      title.textContent = info.title || info.description.slice(0, 96) || cardDialog.dataset.defaultTitle;
      meta.replaceChildren();
      if (siteIdentity) meta.append(siteIdentity);
      if (published && document.documentElement.lang === 'ar') {
        close.title = history.state?.webbyListEntry ? 'العودة إلى القائمة السابقة' :
          filtering ? 'العودة إلى المنشورات' : 'العودة إلى صفحة الموقع';
        close.setAttribute('aria-label', close.title);
      }
      tags.replaceChildren();
      item.card.querySelectorAll('.card-meta > *').forEach(node => meta.appendChild(node.cloneNode(true)));
      item.card.querySelectorAll('.card-tags > *').forEach(node => tags.appendChild(node.cloneNode(true)));

      const choices = suggestionsFor(item);
      sidebar.hidden = choices.length === 0;
      cardDialog.classList.toggle('wcm-solo', sidebar.hidden);
      back.hidden = previous.length === 0;
      list.replaceChildren(...choices.map(makeSuggestion));

      if (!cardDialog.open) {
        opener = item.card;
        lockScroll();
        if (cardDialog.showModal) cardDialog.showModal();
        else cardDialog.setAttribute('open', '');
      } else {
        post.focus({ preventScroll: true });
      }
      showMedia(item);
      post.scrollTop = sidebar.scrollTop = layout.scrollTop = 0;
    }

    function releasePost() {
      if (!active) return;
      resetSharing();
      if (hosted && location.hash === '#post-' + encodeURIComponent(active.info.postId)) {
        if (pushed || history.state?.webbyLocalPost || history.state?.webbyListEntry) history.back();
        else history.replaceState(history.state, '', pageUrl);
      }
      pushed = false;
      clearMedia();
      previous.length = 0;
      list.replaceChildren();
      active = null;
      unlockScroll();
      if (opener?.isConnected) (opener.querySelector('.card-open') || opener).focus({ preventScroll: true });
      opener = null;
    }

    function closePost() {
      if (cardDialog.close) cardDialog.close();
      else cardDialog.removeAttribute('open');
      releasePost();
    }

    function activateCard(event) {
      if (event.defaultPrevented || active || !event.target.closest || event.target.closest('a, button:not(.card-open)')) return;
      const item = byCard.get(event.target.closest('[data-webby-card]'));
      if (!item) return;
      event.preventDefault();
      displayPost(item);
    }

    function openFromAddress() {
      const hash = location.hash;
      const item = posts.find(entry => hash === '#post-' + encodeURIComponent(entry.info.postId));
      if (item === active) return;
      previous.length = 0;
      if (item) {
        displayPost(item, true);
        return;
      }
      if (active) closePost();
      clearTimeout(missingTimer);
      unavailable.hidden = !hash.startsWith('#post-');
      if (!unavailable.hidden) missingTimer = setTimeout(() => { unavailable.hidden = true; }, 4000);
    }

    window.addEventListener('hashchange', openFromAddress);
    window.addEventListener('popstate', openFromAddress);
    openFromAddress();
    document.addEventListener('click', activateCard);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && active && !cardDialog.showModal) closePost();
      if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) activateCard(event);
    });
    back.addEventListener('click', () => {
      if (previous.length) displayPost(previous.pop());
    });
    cardDialog.addEventListener('click', event => {
      const link = event.target.closest('a.card-author, a.site-home-link');
      if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (link.href === pageUrl.href && !history.state?.webbyListEntry) {
        event.preventDefault();
        closePost();
      }
    });
    close.addEventListener('click', closePost);
    cardDialog.addEventListener('close', () => {
      if (!cardDialog.open) releasePost();
    });
    cardDialog.addEventListener('click', event => {
      if (event.target !== cardDialog) return;
      const box = cardDialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) closePost();
    });
  }

  /* ===== Description modal ===== */
  if (descDialog) {
    var descBody = descDialog.querySelector('.wdm-body');
    var descClose = descDialog.querySelector('.wdm-close');

    var closeDesc = function(){
      if (typeof descDialog.close === 'function') descDialog.close();
      else descDialog.removeAttribute('open');
      unlockScroll();
    };

    const summary = document.querySelector('.site-description');
    const more = summary?.querySelector('.desc-more');
    if (more) {
      const label = summary.querySelector('.desc-text');
      const full = label.textContent;
      const preview = full.trim().replace(/\\s+/g, ' ');
      let lastWidth = 0;

      // Fit two lines including the button, even after rotation or font changes.
      function fitDescription() {
        lastWidth = summary.clientWidth;
        if (!lastWidth) return;
        const limit = parseFloat(getComputedStyle(summary).lineHeight) * 2 + 1;
        more.hidden = true;
        label.textContent = preview;
        if (summary.offsetHeight <= limit) return;

        more.hidden = false;
        const letters = Array.from(preview);
        let low = 0, high = letters.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          label.textContent = letters.slice(0, mid).join('').trimEnd();
          if (summary.offsetHeight <= limit) low = mid;
          else high = mid - 1;
        }
        let excerpt = letters.slice(0, low).join('');
        const lastSpace = excerpt.lastIndexOf(' ');
        if (letters[low] !== ' ' && lastSpace > excerpt.length * .85) {
          excerpt = excerpt.slice(0, lastSpace);
        }
        label.textContent = excerpt.trimEnd();
      }
      fitDescription();
      if (window.ResizeObserver) {
        new ResizeObserver(() => {
          if (summary.clientWidth !== lastWidth) fitDescription();
        }).observe(summary);
      } else {
        window.addEventListener('resize', fitDescription);
      }
      document.fonts?.ready.then(fitDescription);

      more.addEventListener('click', () => {
        lockScroll();
        descBody.textContent = full;
        if (descDialog.showModal) descDialog.showModal();
        else descDialog.setAttribute('open', '');
        descDialog.querySelector('.wcm-scroll').scrollTop = 0;
      });
    }

    if (descClose) descClose.addEventListener('click', closeDesc);
    descDialog.addEventListener('click', function(e){
      if (e.target === descDialog) closeDesc();
    });
    descDialog.addEventListener('close', unlockScroll);
  }

  /* ===== Environment detection ===== */
  var isInIframe = (function(){
    try { return window.self !== window.top; } catch(e){ return true; }
  })();
  var isWebbyApp = location.pathname.indexOf('/webby/') !== -1;

  /* ===== Lucide Icons (inline SVG) ===== */
  var ICON_SIZE = 24;
  function svgIcon(paths) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + ICON_SIZE + '" height="' + ICON_SIZE + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  }

  var ICONS = {
    close: svgIcon('<path d="M6 6l12 12M18 6 6 18"/>'),
    search: svgIcon('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
    earth: svgIcon('<path d="M21.54 15H17a2 2 0 0 0-2 2v4.54"/><path d="M7 3.34V5a3 3 0 0 0 3 3a2 2 0 0 1 2 2c0 1.1.9 2 2 2a2 2 0 0 0 2-2c0-1.1.9-2 2-2h3.17"/><path d="M11 21.95V18a2 2 0 0 0-2-2a2 2 0 0 1-2-2v-1a2 2 0 0 0-2-2H2.05"/><circle cx="12" cy="12" r="10"/>'),
    house: svgIcon('<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
    bookmark: svgIcon('<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>'),
    'sticky-note-plus': svgIcon('<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11l5-5V5a2 2 0 0 0-2-2Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/><path d="M9 13h6"/><path d="M12 10v6"/>')
  };

  // Search only the public cards on this page, without a network request.
  const nav = document.querySelector('.site-nav');
  const tabs = nav.querySelector('.site-nav-list');
  const find = nav.querySelector('.site-find');
  const field = nav.querySelector('#section-search');
  const empty = nav.querySelector('.section-no-results');
  const sectionCards = document.querySelectorAll('main [data-webby-card]');
  if (sectionCards.length) {
    find.hidden = false;
    find.innerHTML = ICONS.search;
  }
  const activeTab = tabs.querySelector('[aria-current="page"]');
  if (activeTab && tabs.scrollWidth > tabs.clientWidth) {
    const bounds = tabs.getBoundingClientRect();
    const tab = activeTab.getBoundingClientRect();
    if (tab.left < bounds.left || tab.right > bounds.right) {
      tabs.scrollLeft += tab.left + tab.width / 2 - bounds.left - bounds.width / 2;
    }
  }
  if (sectionCards.length) {
    function filterCards() {
      const query = field.value.trim().toLowerCase();
      let matches = 0;
      for (const card of sectionCards) {
        const { title, description, tags, author } = card.dataset;
        const show = !query || [title, description, tags, author].some(value => value.toLowerCase().includes(query));
        card.hidden = !show;
        if (show) matches++;
      }
      empty.hidden = matches > 0;
    }

    function setSearch(open) {
      tabs.hidden = open;
      field.hidden = !open;
      find.innerHTML = open ? ICONS.close : ICONS.search;
      find.setAttribute('aria-label', open ? find.dataset.close : field.placeholder);
      find.setAttribute('aria-expanded', String(open));
      if (open) field.focus();
      else {
        field.value = '';
        filterCards();
        find.focus();
      }
    }

    find.addEventListener('click', () => setSearch(field.hidden));
    field.addEventListener('input', filterCards);
    field.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSearch(false);
      }
    });
  }

  // The current-site pane already has the reader's navigation. Builder previews keep theirs.
  var inReader = isInIframe && window.frameElement?.id === 'current-site-frame';
  if (!isWebbyApp && !inReader) {
    injectBottomBar();
  }

  function injectBottomBar() {
    if (document.querySelector('.site-bottom-bar')) return;

    var bar = document.createElement('nav');
    bar.className = 'site-bottom-bar';

    var buttons = [
      { action: 'search',   icon: 'search',           label: 'بحث' },
      { action: 'web',      icon: 'earth',            label: 'Web' },
      { action: 'thisweb',  icon: 'house',            label: 'هذا الموقع', active: true },
      { action: 'bookmarks',icon: 'bookmark',         label: 'مفضلة' },
      { action: 'publish',  icon: 'sticky-note-plus', label: 'نشر' }
    ];

    buttons.forEach(function(b){
      var btn = document.createElement('button');
      btn.className = 'site-bottom-btn' + (b.active ? ' active' : '');
      btn.setAttribute('data-action', b.action);
      if (b.action === 'web') {
        btn.title = 'تصفّح المحتوى';
        btn.setAttribute('aria-label', 'Web، تصفّح المحتوى');
      }
      btn.type = 'button';
      if (b.active) btn.setAttribute('aria-current', 'page');
      btn.innerHTML =
        '<span class="site-bottom-icon">' + (ICONS[b.icon] || '') + '</span>' +
        '<span class="site-bottom-label">' + b.label + '</span>';
      bar.appendChild(btn);
    });

    document.body.appendChild(bar);
    document.body.classList.add('has-bottom-bar');

    bar.addEventListener('click', function(e){
      var btn = e.target.closest && e.target.closest('.site-bottom-btn');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      handleBottomBarAction(action);
    });
  }

  function handleBottomBarAction(action) {
    // في وضع المعاينة (iframe) → أرسل كل الأحداث للأب
    if (isInIframe) {
      try {
        parent.postMessage({ source: 'webby-preview', kind: 'action', value: action }, '*');
      } catch(e){ /* ignore */ }
      return;
    }

    // في موقع منشور (مستقل) → انتقال عادي
    if (action === 'thisweb') {
      if (siteHome) {
        window.location.href = 'webby/index.html?view=thisweb';
        return;
      }
      var here = location.pathname.split('/').pop() || 'index.html';
      if (here !== 'index.html' && here !== '') {
        window.location.href = 'index.html';
      }
      return;
    }

    if ((action === 'publish' || action === 'bookmarks') && siteHome?.visit(action)) return;
    if (action === 'publish') {
      window.location.href = 'webby/index.html?view=publish';
      return;
    }

    if (action === 'search' || action === 'web' || action === 'bookmarks') {
      window.location.href = 'webby/index.html?view=' + action;
      return;
    }
  }

  /* ===== PWA Install ===== */
  if ('serviceWorker' in navigator && !isWebbyApp && !isInIframe && document.querySelector('link[rel="manifest"]')) {
    window.addEventListener('load', function(){
      navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).catch(function(){});
    });
  }

  /* ===== Protections ===== */
  document.addEventListener('contextmenu', function(e){
    if (e.target && e.target.tagName === 'IMG') e.preventDefault();
  });
  document.addEventListener('dragstart', function(e){
    if (e.target && e.target.tagName === 'IMG') e.preventDefault();
  });
  document.addEventListener('touchstart', function(e){
    if (e.target && e.target.tagName === 'IMG' && !e.target.closest('a')) e.preventDefault();
  }, { passive: false });
})();`;
