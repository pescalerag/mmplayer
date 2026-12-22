import { createCloudConnections, normalizeCloudUrl, type CloudSource } from '../../packages/core/src/cloudLibrary';
import { createCloudRefresh } from '../../packages/data/src/cloudRefresh';
import { markMissingRemoteTracks, upsertRemoteTracks } from '../../packages/data/src/remoteCatalog';
import { hydrateCloudTrack, serializeQueueSession } from '../services/cloudQueue';
import type { QueueSession } from '../store/useMultipleQueuesStore';

jest.mock('../../packages/data/src/remoteCatalog', () => ({
  markMissingRemoteTracks: jest.fn(),
  upsertRemoteTracks: jest.fn(),
}));

const track = { id: 'file', title: 'Song', artist: 'Artist', album: 'Album', duration: 200 };
const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data });

function registry() {
  let sources: CloudSource[] = [];
  const tokens = new Map<string, string>();
  const getToken = jest.fn(async (id: string) => tokens.get(id) ?? null);
  const fetcher = jest.fn();
  const service = createCloudConnections({
    read: async () => sources,
    write: async value => { sources = value; },
    getToken,
    setToken: async (id, token) => { tokens.set(id, token); },
    deleteToken: async id => { tokens.delete(id); },
  }, fetcher);
  return { service, fetcher, tokens, getToken };
}

test('validates server URL and keeps authorization out of source metadata', async () => {
  expect(normalizeCloudUrl('http://127.0.0.1:4788/')).toBe('http://127.0.0.1:4788');
  for (const url of ['invalid', 'http://remote.test', 'https://a:b@remote.test/', 'https://remote.test/?token=x']) {
    expect(() => normalizeCloudUrl(url)).toThrow('cloud.invalid_url');
  }
  const { service, fetcher, tokens } = registry();
  fetcher.mockResolvedValueOnce(json({ id: 'library', name: 'My music' }));
  await expect(service.add('https://music.test/path/', 'bad token')).rejects.toThrow('cloud.invalid_token');
  await service.add('https://music.test/path/', 'credential');
  expect(await service.list()).toEqual([{ id: 'library', label: 'My music', url: 'https://music.test/path', connected: true }]);
  expect(fetcher).toHaveBeenCalledWith('https://music.test/path/v1/library', expect.objectContaining({
    headers: { Authorization: 'Bearer credential' }, redirect: 'error',
  }));
  expect(await service.media('library', 'invalid/id')).toBeNull();
  expect(await service.media('library', 'file')).toEqual({
    url: 'https://music.test/path/v1/tracks/file/audio', headers: { Authorization: 'Bearer credential' },
  });
  fetcher.mockResolvedValueOnce(json({ id: 'library', name: 'Renamed' }));
  await service.add('https://music.test', 'new-credential');
  expect(await service.list()).toHaveLength(1);
  expect(tokens.get('library')).toBe('new-credential');
  await service.disconnect('library');
  expect(await service.media('library', 'file')).toBeNull();
  expect((await service.list())[0].connected).toBe(false);
  expect(tokens.has('library')).toBe(false);
});

test('validates paginated responses and reports connection and permission failures', async () => {
  const { service, fetcher } = registry();
  await expect(service.page('library', null)).rejects.toThrow('cloud.access_denied');
  fetcher.mockRejectedValueOnce(Error('unexpected network detail'));
  await expect(service.add('https://music.test', 'credential')).rejects.toThrow('cloud.connection_failed');
  for (const [response, error] of [
    [json({}, 401), 'cloud.access_denied'], [json({}, 500), 'cloud.server_error'], [json({}, 200), 'cloud.invalid_catalog'],
  ] as const) {
    fetcher.mockResolvedValueOnce(response);
    await expect(service.add('https://music.test', 'credential')).rejects.toThrow(error);
  }
  fetcher.mockResolvedValueOnce(json({ id: 'library', name: 'My music' }));
  await service.add('https://music.test', 'credential');
  fetcher.mockResolvedValueOnce(json({ tracks: [{ ...track, year: 2002, genre: 'Rock', revision: '1', folderId: 'folder' }], nextCursor: 'a&b' }));
  expect((await service.page('library', 'a&b')).tracks[0]).toEqual({ ...track, year: 2002, genre: 'Rock', revision: '1', folderId: 'folder' });
  expect(fetcher).toHaveBeenLastCalledWith('https://music.test/v1/tracks?cursor=a%26b', expect.anything());
  fetcher.mockResolvedValueOnce(json({ tracks: [{}], nextCursor: null })).mockResolvedValueOnce(json({}));
  await expect(service.page('library', null)).rejects.toThrow('cloud.invalid_catalog');
  await expect(service.page('library', null)).rejects.toThrow('cloud.invalid_catalog');
});

test('refreshes once per source and only confirms absences after successful paging', async () => {
  const database = {} as Parameters<typeof createCloudRefresh>[0];
  const page = jest.fn()
    .mockResolvedValueOnce({ tracks: [track], nextCursor: 'next' }).mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ tracks: [track], nextCursor: 'repeat' })
    .mockResolvedValueOnce({ tracks: [track], nextCursor: 'repeat' })
    .mockResolvedValueOnce({ tracks: [track], nextCursor: null });
  const refresh = createCloudRefresh(database, page);
  const first = refresh('source');
  expect(refresh('source')).toBe(first);
  await expect(first).rejects.toThrow('offline');
  await expect(refresh('source')).rejects.toThrow('cloud.invalid_catalog');
  expect(markMissingRemoteTracks).not.toHaveBeenCalled();
  await expect(refresh('source')).resolves.toBe(1);
  expect(upsertRemoteTracks).toHaveBeenCalledWith(database, 'source', [track]);
  expect(markMissingRemoteTracks).toHaveBeenCalledWith(database, 'source', new Set(['file']));
});

test('restarts paging once after a changed catalog and cancels without reconciling a partial catalog', async () => {
  const database = {} as Parameters<typeof createCloudRefresh>[0];
  const firstPage = { tracks: [track], nextCursor: 'next' };
  const page = jest.fn()
    .mockResolvedValueOnce(firstPage)
    .mockRejectedValueOnce(new Error('cloud.catalog_changed'))
    .mockResolvedValueOnce({ tracks: [{ ...track, id: 'replacement' }], nextCursor: null })
    .mockResolvedValueOnce(firstPage);
  const refresh = createCloudRefresh(database, page);
  const progress = jest.fn();
  await expect(refresh('source', false, { onProgress: progress })).resolves.toBe(1);
  expect(page.mock.calls.map((call) => call[1])).toEqual([null, 'next', null]);
  expect(progress.mock.calls).toEqual([[1], [0], [1]]);
  expect(markMissingRemoteTracks).toHaveBeenLastCalledWith(database, 'source', new Set(['replacement']));
  const abort = new AbortController();
  await expect(refresh('cancelled', false, {
    signal: abort.signal,
    onProgress: () => abort.abort(),
  })).rejects.toThrow('cloud.refresh_cancelled');
  expect(markMissingRemoteTracks).not.toHaveBeenCalledWith(database, 'cancelled', expect.anything());
});

test('hydrates references at playback time and never serializes their credentials', async () => {
  const local = { id: 'local', url: 'file:///local', title: 'Local', artist: 'A' };
  const remote = { ...local, id: 'remote-instance', cloudReference: { sourceId: 's', trackId: 'r', uri: 'mmplayer-remote://track/remote' } };
  const resolve = jest.fn().mockResolvedValueOnce({ url: 'https://music.test/audio', headers: { Authorization: 'secret' } }).mockRejectedValueOnce(Error('offline'));
  expect(await hydrateCloudTrack(local, resolve)).toBe(local);
  const hydrated = await hydrateCloudTrack(remote, resolve);
  expect(await hydrateCloudTrack(hydrated, resolve)).toEqual({ ...remote, url: remote.cloudReference.uri });
  const serialized = serializeQueueSession({ queue: [local, hydrated], shuffleOriginalQueue: [hydrated] } as QueueSession);
  expect(serialized).not.toMatch(/secret|https:/);
  expect(JSON.parse(serialized).queue[1]).toMatchObject({ id: 'remote-instance', url: remote.cloudReference.uri });
  expect(serializeQueueSession(null)).toBe('null');
});
