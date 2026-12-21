export function isFsAccessSupported() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickFolder(id = 'webby-project', mode = 'readwrite') {
  if (!isFsAccessSupported()) {
    throw new Error(
      'متصفحك لا يدعم الوصول المباشر إلى المجلدات. استخدم Chrome أو Edge.'
    );
  }
  try {
    return await window.showDirectoryPicker({ id, mode });
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      throw new Error('لم يسمح المتصفح بفتح المجلد. افتح أداة البناء مباشرة في نافذة آمنة، ثم اختر المجلد واسمح بالوصول.');
    }
    throw err;
  }
}

export async function writeFile(dirHandle, filename, contents) {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  await writeToHandle(fileHandle, contents);
}

export async function writeToHandle(fileHandle, contents) {
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(contents);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
}

export async function readFileText(dirHandle, filename) {
  const fileHandle = await dirHandle.getFileHandle(filename);
  const file = await fileHandle.getFile();
  return await file.text();
}

export async function fileExists(dirHandle, filename) {
  try {
    await dirHandle.getFileHandle(filename);
    return true;
  } catch (err) {
    if (err.name !== 'NotFoundError') throw err;
    return false;
  }
}

export async function getOrCreateFolder(dirHandle, name) {
  return await dirHandle.getDirectoryHandle(name, { create: true });
}

export async function getFolder(dirHandle, name) {
  try {
    return await dirHandle.getDirectoryHandle(name);
  } catch (err) {
    if (err.name !== 'NotFoundError') throw err;
    return null;
  }
}

export async function listFiles(dirHandle) {
  const out = [];
  for await (const [name, entry] of dirHandle.entries()) {
    if (entry.kind === 'file') out.push(name);
  }
  return out;
}

export async function removeFile(dirHandle, filename) {
  try {
    await dirHandle.removeEntry(filename);
  } catch {
    /* ignore */
  }
}
