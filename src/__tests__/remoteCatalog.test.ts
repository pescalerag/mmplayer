import LokiJSAdapter from '@nozbe/watermelondb/adapters/lokijs';
import { createLibraryDatabase, mySchema, myMigrations } from '../../packages/data/src/createDatabase';
import { deleteRemoteCatalog, getRemoteRevisions, markMissingRemoteTracks, upsertRemoteTracks } from '../../packages/data/src/remoteCatalog';
import { localOrigin } from '../database/localOrigin';
import { isRemoteFolder, libraryFolderQuery, trackFolderPath } from '../utils/libraryFolder';
import type Track from '../database/models/Track';
import type Album from '../database/models/Album';
import type Artist from '../database/models/Artist';
import type TrackCollaborator from '../database/models/TrackCollaborator';
import { mergeBackupData, validateBackupData } from '../utils/backupData';

jest.mock('@nozbe/watermelondb/decorators', () => ({
    ...jest.requireActual('@nozbe/watermelondb/decorators'),
    lazy: () => undefined,
}));

const media = { id: 'remote-1', title: 'Pista', album: 'Música', artist: 'Artista', duration: 90 };

it('migrates from v23 with additive nullable source fields and the lookup index', () => {
    const migration = myMigrations.sortedMigrations.find(step => step.toVersion === 24);
    expect(mySchema.version).toBe(25);
    expect(migration?.steps).toMatchObject([
        { type: 'add_columns', table: 'tracks', columns: expect.arrayContaining([
            { name: 'source_id', type: 'string', isOptional: true, isIndexed: true },
            { name: 'remote_id', type: 'string', isOptional: true },
        ]) },
        { type: 'add_columns', table: 'albums' },
    ]);
});

it('reuses track identities and organization, scopes reconciliation, and separates physical scanning', async () => {
    const database = createLibraryDatabase(new LokiJSAdapter({
        schema: mySchema,
        migrations: myMigrations,
        useWebWorker: false,
        useIncrementalIndexedDB: true,
        extraLokiOptions: { autosave: false },
        dbName: 'remote-catalog-test',
    }));
    const tracks = database.get<Track>('tracks');
    const albums = database.get<Album>('albums');
    await database.write(async () => {
        await albums.create(album => { album.title = media.album; });
        await tracks.create(track => { track.fileUrl = 'file:///Pista.mp3'; });
    });

    await expect(upsertRemoteTracks(database, 'source-a', [{ ...media, duration: -1 }])).rejects.toThrow();
    await upsertRemoteTracks(database, 'source-a', []);
    await upsertRemoteTracks(database, 'source-a', [
        media, { ...media, id: 'remote-2' }, { ...media, title: 'Otro título', revision: '2' },
        { ...media, id: 'remote-3', artist: '', album: '', revision: '4', metadataStatus: 'pending' },
    ]);
    await upsertRemoteTracks(database, 'source-b', [media]);

    const before = await tracks.query().fetch();
    const remote = before.find(track => track.sourceId === 'source-a' && track.remoteId === media.id)!;
    expect(remote).toMatchObject({ title: 'Otro título', remoteRevision: '2', fileUrl: `mmplayer-remote://track/${remote.id}` });
    const sibling = before.find(track => track.sourceId === 'source-a' && track.remoteId === 'remote-2')!;
    expect(sibling.album.id).toBe(remote.album.id);
    expect(await albums.query(localOrigin).fetchCount()).toBe(1);
    expect((await tracks.query(localOrigin).fetch()).map(track => track.fileUrl)).toEqual(['file:///Pista.mp3']);
    await remote.toggleLike();

    await markMissingRemoteTracks(database, 'source-a', new Set(['remote-2', 'remote-3']));
    const unrelated = before.find(track => track.sourceId === 'source-b')!;
    expect(unrelated.remoteUnavailable).toBe(false);
    await upsertRemoteTracks(database, 'source-b', [{ ...media, duration: 0 }]);
    expect(unrelated.duration).toBe(media.duration);
    await upsertRemoteTracks(database, 'source-b', [{ ...media, duration: 0, revision: 'replaced' }]);
    expect(unrelated.duration).toBe(0);
    expect(remote.remoteUnavailable).toBe(true);
    await markMissingRemoteTracks(database, 'source-a', new Set(['remote-2', 'remote-3']));

    expect(await getRemoteRevisions(database, 'source-a')).toEqual({ 'remote-1': '2' });
    await upsertRemoteTracks(database, 'source-a', [
        { ...media, title: 'fallback', duration: 0, revision: '2', folderId: 'moved', metadataStatus: 'unchanged' },
        { ...media, id: 'remote-2', revision: '3', metadataStatus: 'pending' },
        { ...media, id: 'remote-3', revision: '4', metadataStatus: 'pending' },
    ]);
    expect(remote).toMatchObject({ title: 'Otro título', duration: 90, isFavorite: true, remoteUnavailable: false, remoteFolderId: 'moved' });
    expect(sibling).toMatchObject({ title: media.title, remoteRevision: null });
    expect(await getRemoteRevisions(database, 'source-b')).toEqual({ 'remote-1': 'replaced' });
    expect(await getRemoteRevisions(database, 'source-a')).toEqual({ 'remote-1': '2' });

    await upsertRemoteTracks(database, 'source-a', [
        { ...media, folderId: 'folder-2', folderName: 'Disco 2', format: 'flac', genre: 'Pop', artists: [media.artist, 'Guest'], coverUrl: 'file:///cloud-cover.png', albumArtist: 'Various Artists', trackNumber: 4, discNumber: 2 },
        { ...media, id: 'remote-2', artist: 'Another artist', albumArtist: 'Various Artists', year: 2022 },
    ]);
    expect(await tracks.find(remote.id)).toMatchObject({
        title: media.title, isFavorite: true, remoteUnavailable: false, remoteFolderId: 'folder-2', genre: 'Pop',
        trackNumber: 4, discNumber: 2,
    });
    expect(remote.album.id).toBe(sibling.album.id);
    expect(remote).toMatchObject({ remoteFolderName: 'Disco 2', remoteFormat: 'flac' });
    const folder = trackFolderPath(remote)!;
    expect(isRemoteFolder(folder)).toBe(true);
    expect(await tracks.query(...libraryFolderQuery(folder)).fetchIds()).toEqual([remote.id]);
    expect(await tracks.query(...libraryFolderQuery('mmplayer-folder://missing')).fetchIds()).toEqual([]);
    expect(trackFolderPath(unrelated)).toBeNull();
    expect(trackFolderPath({ sourceId: null, remoteFolderId: null, fileUrl: 'song.mp3' })).toBeNull();
    expect(trackFolderPath({ sourceId: null, remoteFolderId: null, fileUrl: 'file:///Música/song.mp3' })).toBe('file:///Música');
    expect(await tracks.query(...libraryFolderQuery('file://')).fetchCount()).toBe(1);
    expect((await remote.album.fetch()).year).toBe(2022);
    expect((await remote.album.fetch()).coverUrl).toBe('file:///cloud-cover.png');
    expect((await database.get('track_collaborators').query().fetch()).filter(link =>
        (link as TrackCollaborator).track.id === remote.id)).toHaveLength(2);
    expect(await tracks.query().fetchCount()).toBe(5);
    await database.write(async () => {
        await database.get('playlist_tracks').create(row => { Object.assign(row._raw, { track_id: remote.id }); });
        await database.get('track_tags').create(row => { Object.assign(row._raw, { track_id: remote.id }); });
        await database.get('album_tags').create(row => { Object.assign(row._raw, { album_id: remote.album.id }); });
        await database.get('playback_history').create(row => { Object.assign(row._raw, { item_type: 'track', item_id: remote.id }); });
    });
    expect((await deleteRemoteCatalog(database, 'source-a')).trackIds).toContain(remote.id);
    expect((await tracks.query().fetch()).map(item => item.sourceId ?? null)).toEqual([null, 'source-b']);
    expect((await database.get<Artist>('artists').query().fetch()).map(item => item.name)).toEqual([media.artist]);
    for (const table of ['playlist_tracks', 'track_tags', 'album_tags', 'playback_history']) {
        expect(await database.get(table).query().fetchCount()).toBe(0);
    }
});

it('restores by source and external ID and remaps playlist entries and media URLs on collisions', () => {
    const local = { id: 'existing', file_url: 'file:///Pista.mp3', title: 'Pista' };
    const remote = { id: 'existing', file_url: 'https://example.com/private?key=secret', source_id: 'source-a', remote_id: media.id, title: 'Pista' };
    const imported = validateBackupData({ tracks: [remote], playlist_tracks: [{ id: 'membership', track_id: remote.id, playlist_id: 'list', order: 0 }] });
    expect(imported.tracks[0].file_url).toBe('mmplayer-remote://track/existing');
    const first = mergeBackupData({ tracks: [local] }, imported, 'imported');
    const added = first.tracks[1];
    expect(first.tracks[0]).toEqual(local);
    expect(added.id).not.toBe(local.id);
    expect(added.file_url).toBe(`mmplayer-remote://track/${added.id}`);
    expect(first.playlist_tracks[0].track_id).toBe(added.id);
    expect(mergeBackupData(first, imported, 'imported').tracks).toEqual(first.tracks);
});
