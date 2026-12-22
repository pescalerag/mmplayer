import { Q } from '@nozbe/watermelondb';
import type { CloudCover, CloudPage, CloudProvider, CloudSource } from '../../packages/core/src/cloudLibrary';
import { cacheCloudCovers } from './cloudCovers';
import { createCloudRefresh, type CloudRefreshOptions } from '../../packages/data/src/cloudRefresh';
import { deleteRemoteCatalog } from '../../packages/data/src/remoteCatalog';
import { database } from '../database';
import type Track from '../database/models/Track';
import { setCloudAvailable } from '../store/useCloudAvailability';

type Connections = {
    list: () => Promise<CloudSource[]>;
    add: (url: string, token: string, provider?: CloudProvider) => Promise<CloudSource>;
    disconnect: (id: string, remove?: boolean) => Promise<void>;
    probe: (id: string) => Promise<boolean>;
    page: (id: string, cursor: string | null, revisions?: Readonly<Record<string, string>>) => Promise<CloudPage>;
    cover?: (id: string, trackId: string) => Promise<CloudCover | null>;
};

export function createCloudCatalogController(connections: Connections, checkImportNetwork?: () => Promise<void>) {
    const refresh = createCloudRefresh(database, async (id, cursor, revisions) => {
        await checkImportNetwork?.();
        return connections.page(id, cursor, revisions);
    }, (id, tracks) =>
        cacheCloudCovers(tracks, trackId => connections.cover?.(id, trackId) ?? Promise.resolve(null)));
    const jobs = new Map<string, Promise<number>>();
    const changing = new Set<string>();
    let monitoring = false;

    async function updateAvailability() {
        if (monitoring) return;
        monitoring = true;
        try {
            const sources = await connections.list();
            await Promise.all(sources.map(async source => {
                if (changing.has(source.id)) return;
                const available = source.connected && await connections.probe(source.id);
                if (changing.has(source.id)) return;
                // The user may have disconnected the source while the probe was in flight.
                const latest = (await connections.list()).find(entry => entry.id === source.id);
                setCloudAvailable(source.id, Boolean(latest?.connected && latest.url === source.url && available));
            }));
        } finally {
            monitoring = false;
        }
    }

    async function evict(trackIds: string[], albumIds: string[] = [], artistIds: string[] = [], preserveRecents = false) {
        if (!trackIds.length && !albumIds.length && !artistIds.length) return;
        const { usePlayerStore } = await import('../store/usePlayerStore');
        await usePlayerStore.getState().handleDeletedEntities(trackIds, albumIds, artistIds, preserveRecents);
    }

    async function remove(id: string, mode: 'disconnect' | 'music' | 'source') {
        changing.add(id);
        try {
            await jobs.get(id)?.catch(() => {});
            if (mode !== 'music') {
                await connections.disconnect(id);
                setCloudAvailable(id, false);
            }
            if (mode === 'disconnect') {
                const trackIds = await database.get<Track>('tracks').query(Q.where('source_id', id)).fetchIds();
                await evict(trackIds, [], [], true);
                return;
            }
            const deleted = await deleteRemoteCatalog(database, id);
            await evict(deleted.trackIds, deleted.albumIds, deleted.artistIds);
            if (mode === 'source') await connections.disconnect(id, true);
        } finally {
            changing.delete(id);
        }
    }

    return {
        listSources: connections.list,
        async addSource(url: string, token: string, provider?: CloudProvider) {
            await checkImportNetwork?.();
            const source = await connections.add(url, token, provider);
            setCloudAvailable(source.id, true);
            return source;
        },
        refreshSource(id: string, options?: CloudRefreshOptions) {
            if (changing.has(id)) return Promise.reject(new Error('cloud.refresh_error'));
            const active = jobs.get(id);
            if (active) return active;
            const task = connections.list().then(sources =>
                refresh(id, sources.some(source => source.id === id && source.provider === 'drive'), options)).then(count => {
                setCloudAvailable(id, true);
                return count;
            }).catch(error => {
                if (['cloud.access_denied', 'cloud.connection_failed'].includes(error.message)) setCloudAvailable(id, false);
                throw error;
            }).finally(() => jobs.delete(id));
            jobs.set(id, task);
            return task;
        },
        disconnectSource: (id: string) => remove(id, 'disconnect'),
        removeSourceMusic: (id: string) => remove(id, 'music'),
        removeSource: (id: string) => remove(id, 'source'),
        watchSources() {
            const tick = () => { void updateAvailability().catch(() => {}); };
            tick();
            const timer = setInterval(tick, 8000);
            return () => clearInterval(timer);
        },
    };
}
