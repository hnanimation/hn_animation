export const SCHEMA_VERSION = 1;
// The builder release is independent of the private schema and WDDP version.
export const BUILDER_RELEASE = '6.3.42';

export function compareRelease(version) {
  if (version == null) return -1;
  if (typeof version !== 'string' || !/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(version)) {
    throw new Error('رقم إصدار أداة البناء غير معروف. تحقّق من النسخة قبل المتابعة.');
  }
  const current = BUILDER_RELEASE.split('.').map(Number);
  const parts = version.split('.').map(Number);
  for (let i = 0; i < current.length; i++) {
    if (parts[i] !== current[i]) return parts[i] - current[i];
  }
  return 0;
}

export function createEmptyProject(name = 'My Artist Website') {
  return {
    schemaVersion: SCHEMA_VERSION,
    builderRelease: BUILDER_RELEASE,
    webbyVersion: '0.1.0',
    meta: {
      name,
      username: name,
      description: '',
      link: '',
      publicMap: { listed: false, links: [] },
      announcementUrl: '',
      logo: '',
      banner: '',
      admins: [],
      gitlab: {
        username: '',
        project: ''
      },
      language: 'ar',
      direction: 'rtl'
    },
    template: 'minimal',
    sections: [],
    media: []
  };
}
