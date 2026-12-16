import { renderIndexPage } from '../renderer/page-renderer.js';
import { getMedia } from '../core/media.js';

function inlineMedia(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportAsSingleHtml(project) {
  // جمع مراجع الصفحة الأولى فقط، ثم تضمينها كي تعمل بعد إغلاق المحرّر.
  const urls = new Map();
  const options = {
    inlineCss: true,
    author: project.meta.username || project.meta.name,
    admins: project.meta.admins,
    siteLogo: project.meta.logo,
    resolveMedia(id) {
      if (!urls.has(id) && getMedia(id)) urls.set(id, '');
      return urls.get(id) || '';
    }
  };
  renderIndexPage(project, options);
  for (const id of urls.keys()) {
    urls.set(id, await inlineMedia(getMedia(id).blob));
  }
  const html = renderIndexPage(project, options);
  downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'index.html');
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
