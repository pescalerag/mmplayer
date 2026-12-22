import type { CloudCover, CloudPage, CloudSource } from '../../../../../packages/core/src/cloudLibrary';
import { createCloudCatalogController } from '../../../../../src/services/cloudCatalogController';

export const CloudLibraryService = createCloudCatalogController({
  list: () => window.mmplayer.invoke('cloud', { op: 'list' }) as Promise<CloudSource[]>,
  add: (url, token, provider) =>
    window.mmplayer.invoke('cloud', { op: 'add', url, token, provider }) as Promise<CloudSource>,
  disconnect: async (id, remove) => { await window.mmplayer.invoke('cloud', { op: remove ? 'remove' : 'disconnect', id }); },
  probe: async id => (await window.mmplayer.invoke('cloud', { op: 'probe', id })) === true,
  page: (id, cursor, revisions) => window.mmplayer.invoke('cloud', { op: 'page', id, cursor, revisions }) as Promise<CloudPage>,
  cover: (id, trackId) => window.mmplayer.invoke('cloud', { op: 'cover', id, trackId }) as Promise<CloudCover | null>,
});
