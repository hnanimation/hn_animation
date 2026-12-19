export const SCHEMA_VERSION = 1;

export function createEmptyProject(name = 'My Artist Website') {
  return {
    schemaVersion: SCHEMA_VERSION,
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
