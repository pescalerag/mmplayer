import { filterCloudQueue, isCloudTrackPlayable, setCloudAvailable } from '../store/useCloudAvailability';
import { createCloudCatalogController } from '../services/cloudCatalogController';
import { deleteRemoteCatalog } from '../../packages/data/src/remoteCatalog';
import { usePlayerStore } from '../store/usePlayerStore';
import type { CloudSource } from '../../packages/core/src/cloudLibrary';

jest.mock('../database', () => ({
    database: { get: () => ({ query: () => ({ fetchIds: async () => ['queued'] }) }) },
}));
jest.mock('../../packages/data/src/remoteCatalog', () => ({
    upsertRemoteTracks: jest.fn(), markMissingRemoteTracks: jest.fn(), deleteRemoteCatalog: jest.fn(),
}));
jest.mock('../store/usePlayerStore', () => ({
    usePlayerStore: { getState: () => ({ handleDeletedEntities: mockEvict }) },
}));
const mockEvict = jest.fn();

test('keeps a mixed queue aligned and prevents an unreachable track from becoming active', () => {
    const local = { sourceId: null };
    const remote = { sourceId: 'offline' };
    const missing = { sourceId: 'reachable', remoteUnavailable: true };
    setCloudAvailable('offline', false);
    expect(filterCloudQueue([remote, local, missing], 0)).toBeNull();
    expect(filterCloudQueue([remote, local, missing], 1, ['a', 'b', 'c']))
        .toEqual({ tracks: [local], index: 0, instances: ['b'] });
    setCloudAvailable('offline', true);
    expect(isCloudTrackPlayable(remote)).toBe(true);
    expect(filterCloudQueue([remote, local], 1)?.index).toBe(1);
});

test('watches reachability, waits for refresh and distinguishes disconnecting and removal', async () => {
    const source: CloudSource = { id: 'source', label: 'Music', url: 'https://music.test', connected: true };
    let sources = [source];
    const ports = {
        list: jest.fn(async () => sources),
        add: jest.fn(async () => source),
        probe: jest.fn(async () => false),
        disconnect: jest.fn(async (_id: string, remove?: boolean) => {
            sources = remove ? [] : [{ ...source, connected: false }];
        }),
        page: jest.fn(),
    };
    const controller = createCloudCatalogController(ports);
    const stop = controller.watchSources();
    try {
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(isCloudTrackPlayable({ sourceId: source.id })).toBe(false);
        await controller.addSource(source.url, 'fixture');
        ports.page.mockRejectedValueOnce(Error('cloud.connection_failed'));
        await expect(controller.refreshSource(source.id)).rejects.toThrow('cloud.connection_failed');
        expect(isCloudTrackPlayable({ sourceId: source.id })).toBe(false);
        ports.page.mockResolvedValueOnce({ tracks: [], nextCursor: null });
        const refresh = controller.refreshSource(source.id);
        expect(controller.refreshSource(source.id)).toBe(refresh);
        await expect(refresh).resolves.toBe(0);
        expect(isCloudTrackPlayable({ sourceId: source.id })).toBe(true);
        await controller.disconnectSource(source.id);
        expect(isCloudTrackPlayable({ sourceId: source.id })).toBe(false);
        expect(usePlayerStore.getState().handleDeletedEntities).toHaveBeenCalledWith(['queued'], [], [], true);
        expect(deleteRemoteCatalog).not.toHaveBeenCalled();
        jest.mocked(deleteRemoteCatalog).mockResolvedValue({ trackIds: ['track'], albumIds: ['album'], artistIds: ['artist'] });
        await controller.removeSourceMusic(source.id);
        expect(await controller.listSources()).toHaveLength(1);
        await controller.removeSource(source.id);
        expect(await controller.listSources()).toHaveLength(0);
        expect(mockEvict).toHaveBeenCalledWith(['track'], ['album'], ['artist'], false);
    } finally {
        stop();
    }
});
