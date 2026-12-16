import { renderPreviewHTML } from './vfs.js';

// The builder and "this site" can be open at the same time. Each frame owns
// its navigation and reads only the current project's live media URLs.
const previews = new WeakMap();

function render(state) {
  const { iframe, project, page } = state;
  if (!iframe.isConnected) return;
  const html = renderPreviewHTML(project, { page, onMissingPage: () => { state.page = 'index.html'; } });
  if (iframe.srcdoc !== html) iframe.srcdoc = html;
}

window.addEventListener('message', event => {
  if (event.data?.source !== 'webby-preview') return;
  const state = previews.get(event.source);
  if (!state?.iframe.isConnected || event.origin !== location.origin) return;
  const { kind, value } = event.data;
  if (kind === 'action') state.onAction?.(value);
  if (kind === 'navigate' && typeof value === 'string' && value.endsWith('.html')) {
    navigatePreviewTo(state.iframe, value);
  }
});

export function updatePreview(iframe, project, options = {}) {
  if (!iframe?.contentWindow || !project) return;
  const previous = previews.get(iframe.contentWindow);
  const state = {
    iframe, project,
    page: options.page || (previous?.project === project ? previous.page : 'index.html'),
    onAction: options.onAction
  };
  previews.set(iframe.contentWindow, state);
  render(state);
}

export function navigatePreviewTo(iframe, page) {
  const state = previews.get(iframe.contentWindow);
  if (!state) return;
  state.page = page;
  render(state);
}

