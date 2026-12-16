import {
  renderIndexPage, renderSectionPage, getVisibleSections, getPageFilename
} from '../renderer/page-renderer.js';
import { getMedia } from '../core/media.js';

// The HTML stays in its frame. Blob URLs belong to the project's media store,
// so opening a lazy card or seeking a video never depends on worker lifetime.
export function renderPreviewHTML(project, options = {}) {
  const page = options.page || 'index.html';
  const opts = {
    inlineCss: true,
    preview: true,
    resolveMedia: id => getMedia(id)?.url || '',
    author: project.meta?.username || project.meta?.name || '',
    admins: project.meta?.admins || [],
    siteLogo: project.meta?.logo || ''
  };
  let section;
  if (page !== 'index.html') {
    section = getVisibleSections(project).find(s => getPageFilename(s, project.sections) === page);
    if (!section) options.onMissingPage?.();
  }
  const html = section ? renderSectionPage(project, section, opts) : renderIndexPage(project, opts);
  return html.replace('</body>', PREVIEW_LINK_INTERCEPTOR + '</body>');
}

const PREVIEW_LINK_INTERCEPTOR = `<script>
document.addEventListener('click', event => {
  const link = event.target.closest?.('.site-nav a');
  if (!link) return;
  const page = link.getAttribute('href');
  if (!page?.endsWith('.html')) return;
  event.preventDefault();
  parent.postMessage({ source: 'webby-preview', kind: 'navigate', value: page }, '*');
});
</script>`;

