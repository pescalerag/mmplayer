import { Q, type Database, type Model } from '@nozbe/watermelondb';
import type Album from '../../../src/database/models/Album';
import type Artist from '../../../src/database/models/Artist';
import type Track from '../../../src/database/models/Track';
import type TrackCollaborator from '../../../src/database/models/TrackCollaborator';
import { remoteTrackUrl } from '../../core/src/remoteTrackUrl';
import { createPlaybackTagSnapshotService } from './history';
import {
    getAlbumStorageTitle,
    getArtistStorageName,
    UNKNOWN_ALBUM,
    UNKNOWN_ARTIST,
} from '../../../src/utils/libraryMetadata';

export interface RemoteCatalogTrack {
    readonly id: string;
    readonly title: string;
    readonly artist: string;
    readonly artists?: readonly string[];
    readonly albumArtist?: string;
    readonly album: string;
    readonly duration: number;
    readonly genre?: string | null;
    readonly year?: number | null;
    readonly trackNumber?: number | null;
    readonly discNumber?: number | null;
    readonly folderId?: string | null;
    readonly folderName?: string | null;
    readonly format?: string | null;
    readonly revision?: string | null;
    readonly coverUrl?: string;
    readonly metadataStatus?: 'unchanged' | 'pending';
}

const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, '');
const albumKey = (artistId: string, title: string) => JSON.stringify([artistId, title.trim().toLowerCase()]);

export async function getRemoteRevisions(database: Database, sourceId: string): Promise<Record<string, string>> {
    const tracks = await database.get<Track>('tracks').query(Q.where('source_id', sourceId)).fetch();
    return Object.fromEntries(tracks.flatMap(track =>
        track.remoteId && track.remoteRevision ? [[track.remoteId, track.remoteRevision]] : []));
}

/** Commit one page without replacing the model IDs used by playlists, tags and history. */
export async function upsertRemoteTracks(database: Database, sourceId: string, page: readonly RemoteCatalogTrack[]): Promise<void> {
    if (!sourceId || page.some(item => !item.id || !Number.isFinite(item.duration) || item.duration < 0)) {
        throw new Error('Invalid remote catalog page');
    }
    if (page.length === 0) return;

    const tracks = database.get<Track>('tracks');
    const artists = database.get<Artist>('artists');
    const albums = database.get<Album>('albums');
    const credits = database.get<TrackCollaborator>('track_collaborators');
    const items = new Map(page.map(item => [item.id, item]));

    await database.write(async () => {
        const current = await tracks.query(Q.where('source_id', sourceId), Q.where('remote_id', Q.oneOf([...items.keys()]))).fetch();
        const operations: Model[] = [];
        for (const track of current) {
            const item = track.remoteId && items.get(track.remoteId);
            if (!item || !item.metadataStatus) continue;
            items.delete(item.id);
            const folderId = item.folderId ?? null;
            const folderName = item.folderName ?? null;
            const format = item.format ?? null;
            if (track.remoteUnavailable || track.remoteFolderId !== folderId || track.remoteFolderName !== folderName || track.remoteFormat !== format) {
                operations.push(track.prepareUpdate(record => {
                    record.remoteUnavailable = false;
                    record.remoteFolderId = folderId;
                    record.remoteFolderName = folderName;
                    record.remoteFormat = format;
                }));
            }
        }
        if (!items.size) {
            if (operations.length) await database.batch(operations);
            return;
        }
        const artistName = (name: string) => getArtistStorageName(name.trim() || UNKNOWN_ARTIST);
        const performers = (item: RemoteCatalogTrack) => item.artists?.length
            ? item.artists : item.artist.split(';').map(name => name.trim()).filter(Boolean);
        const primary = (item: RemoteCatalogTrack) => performers(item)[0] ?? item.artist;
        const artistNames = [...new Set([...items.values()].flatMap(item => [
            ...performers(item).map(artistName), artistName(primary(item)),
            artistName(item.albumArtist?.trim() || primary(item)),
        ]))];
        const [knownArtists, knownAlbums] = await Promise.all([
            artists.query(Q.where('name', Q.oneOf(artistNames))).fetch(),
            albums.query(Q.where('source_id', sourceId)).fetch(),
        ]);
        const updating = current.filter(track => track.remoteId && items.has(track.remoteId));
        const knownCredits = updating.length ? await credits.query(Q.where('track_id', Q.oneOf(updating.map(track => track.id)))).fetch() : [];
        const creditsByTrack = new Map<string, TrackCollaborator[]>();
        for (const credit of knownCredits) {
            const group = creditsByTrack.get(credit.track.id) ?? [];
            group.push(credit);
            creditsByTrack.set(credit.track.id, group);
        }
        const byRemoteId = new Map(current.map(track => [track.remoteId, track]));
        const byArtist = new Map(knownArtists.map(artist => [artist.storedName, artist]));
        const byAlbum = new Map(knownAlbums.map(album => [albumKey(album.artist.id, album.storedTitle), album]));

        function resolveArtist(name: string) {
            const storedName = artistName(name);
            let artist = byArtist.get(storedName);
            if (!artist) {
                artist = artists.prepareCreate(record => {
                    record.storedName = storedName;
                    record.normalizedName = normalize(storedName);
                });
                operations.push(artist);
                byArtist.set(storedName, artist);
            }
            return artist;
        }

        const pendingAlbums = new Map<Album, { year?: number; cover?: string }>();
        const detailsByAlbum = new Map<string, { year?: number; cover?: string }>();
        for (const item of items.values()) {
            const title = getAlbumStorageTitle(item.album.trim() || UNKNOWN_ALBUM);
            const key = albumKey(artistName(item.albumArtist?.trim() || primary(item)), title);
            const details = detailsByAlbum.get(key);
            detailsByAlbum.set(key, { year: details?.year ?? item.year ?? undefined, cover: details?.cover ?? item.coverUrl });
        }
        for (const item of items.values()) {
            const artistId = resolveArtist(primary(item)).id;
            const albumArtist = resolveArtist(item.albumArtist?.trim() || primary(item));
            const title = getAlbumStorageTitle(item.album.trim() || UNKNOWN_ALBUM);
            const key = albumKey(albumArtist.id, title);
            const { year, cover } = detailsByAlbum.get(albumKey(albumArtist.storedName, title)) ?? {};
            let album = byAlbum.get(key);
            if (!album) {
                album = albums.prepareCreate(record => {
                    record.storedTitle = title;
                    record.normalizedTitle = normalize(title);
                    record.artist.id = albumArtist.id;
                    record.sourceId = sourceId;
                    record.year = year ?? null;
                    record.coverUrl = cover ?? null;
                });
                operations.push(album);
                byAlbum.set(key, album);
            } else if ((year && !album.year) || (cover && !album.coverUrl)) {
                pendingAlbums.set(album, { year, cover });
            }

            const albumId = album.id;
            const existing = byRemoteId.get(item.id);
            const update = (record: Track) => {
                record.title = item.title;
                record.normalizedTitle = normalize(item.title);
                record.artist.id = artistId;
                record.album.id = albumId;
                if (item.duration > 0 || record.remoteRevision !== (item.revision ?? null)) {
                    record.duration = item.duration;
                }
                record.genre = item.genre ?? null;
                record.trackNumber = item.trackNumber ?? null;
                record.discNumber = item.discNumber ?? null;
                record.sourceId = sourceId;
                record.remoteId = item.id;
                record.remoteFolderId = item.folderId ?? null;
                record.remoteFolderName = item.folderName ?? null;
                record.remoteFormat = item.format ?? null;
                record.remoteRevision = item.metadataStatus ? null : item.revision ?? null;
                record.remoteUnavailable = false;
                record.fileUrl = remoteTrackUrl(record.id);
            };
            const track = existing ? existing.prepareUpdate(update) : tracks.prepareCreate(update);
            operations.push(track);
            const desired = new Set([artistId, ...performers(item).map(name => resolveArtist(name).id)]);
            for (const link of creditsByTrack.get(track.id) ?? []) {
                if (!desired.delete(link.artist.id)) operations.push(link.prepareDestroyPermanently());
            }
            for (const id of desired) {
                operations.push(credits.prepareCreate(link => {
                    link.track.id = track.id;
                    link.artist.id = id;
                }));
            }
        }
        for (const [album, { year, cover }] of pendingAlbums) {
            operations.push(album.prepareUpdate(record => {
                if (year && !record.year) record.year = year;
                if (cover && !record.coverUrl) record.coverUrl = cover;
            }));
        }
        await database.batch(operations);
    });
}

/** Reconcile absences only after the provider finished listing the entire source. */
export async function markMissingRemoteTracks(database: Database, sourceId: string, seenIds: ReadonlySet<string>): Promise<void> {
    await database.write(async () => {
        const tracks = await database.get<Track>('tracks').query(Q.where('source_id', sourceId)).fetch();
        const missing = tracks.filter(track => track.remoteId && !seenIds.has(track.remoteId) && !track.remoteUnavailable);
        if (missing.length) await database.batch(missing.map(track => track.prepareUpdate(record => {
            record.remoteUnavailable = true;
        })));
    });
}

export async function deleteRemoteCatalog(database: Database, sourceId: string) {
    return database.write(async () => {
        const [tracks, albums] = await Promise.all([
            database.get<Track>('tracks').query(Q.where('source_id', sourceId)).fetch(),
            database.get<Album>('albums').query(Q.where('source_id', sourceId)).fetch(),
        ]);
        const trackIds = tracks.map(track => track.id);
        const albumIds = albums.map(album => album.id);
        const removedTrackIds = new Set(trackIds);
        const candidateArtistIds = new Set([...tracks, ...albums].map(model => model.artist.id).filter(Boolean));
        for (let start = 0; start < trackIds.length; start += 300) {
            const credits = await database.get<TrackCollaborator>('track_collaborators')
                .query(Q.where('track_id', Q.oneOf(trackIds.slice(start, start + 300)))).fetch();
            for (const credit of credits) candidateArtistIds.add(credit.artist.id);
        }
        const candidateArtists = [...candidateArtistIds];
        const removedArtists: Artist[] = [];
        for (let start = 0; start < candidateArtists.length; start += 300) {
            const keys = Q.oneOf(candidateArtists.slice(start, start + 300));
            const [artists, remainingTracks, remainingAlbums, credits] = await Promise.all([
                database.get<Artist>('artists').query(Q.where('id', keys)).fetch(),
                database.get<Track>('tracks').query(Q.where('artist_id', keys), Q.where('source_id', Q.notEq(sourceId))).fetch(),
                database.get<Album>('albums').query(Q.where('artist_id', keys), Q.where('source_id', Q.notEq(sourceId))).fetch(),
                database.get<TrackCollaborator>('track_collaborators').query(Q.where('artist_id', keys)).fetch(),
            ]);
            const retained = new Set([...remainingTracks, ...remainingAlbums].map(model => model.artist.id));
            for (const credit of credits) {
                if (!removedTrackIds.has(credit.track.id)) retained.add(credit.artist.id);
            }
            removedArtists.push(...artists.filter(artist => !retained.has(artist.id)));
        }
        const artistIds = removedArtists.map(artist => artist.id);
        const history = createPlaybackTagSnapshotService(database);
        const operations: Model[] = [...tracks, ...albums, ...removedArtists].map(model => model.prepareDestroyPermanently());
        for (const [kind, ids, links] of [
            ['track', trackIds, ['playlist_tracks', 'track_tags', 'track_collaborators']],
            ['album', albumIds, ['album_tags']],
            ['artist', artistIds, []],
        ] as const) {
            for (let start = 0; start < ids.length; start += 300) {
                const keys = Q.oneOf(ids.slice(start, start + 300));
                const [relations, listens] = await Promise.all([
                    Promise.all(links.map(table => database.get(table).query(Q.where(`${kind}_id`, keys)).fetch())),
                    database.get('playback_history').query(Q.where('item_type', kind), Q.where('item_id', keys)).fetch(),
                ]);
                operations.push(...relations.flat().map(row => row.prepareDestroyPermanently()));
                for (let offset = 0; offset < listens.length; offset += 300) {
                    operations.push(...await history.prepareHistoryDeletion(listens.slice(offset, offset + 300)));
                }
            }
        }
        if (operations.length) await database.batch(operations);
        return { trackIds, albumIds, artistIds };
    });
}
