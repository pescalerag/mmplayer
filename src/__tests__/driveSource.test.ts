/** @jest-environment node */
import { createCloudConnections, type CloudSource } from '../../packages/core/src/cloudLibrary';
import { driveFolderLink } from '../../packages/core/src/driveClient';
import { readDriveMetadataRanges } from '../../packages/core/src/driveMetadataRanges';

function m4aBox(name: string, body: Buffer) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(header.length + body.length);
    header.write(name, 4);
    return Buffer.concat([header, body]);
}

test('adds Drive directly, indexes subfolders and reloads playback credentials after a restart', async () => {
    let sources: CloudSource[] = [];
    const tokens = new Map<string, string>();
    const storage = {
        read: async () => [...sources],
        write: async (value: CloudSource[]) => { sources = value; },
        getToken: async (id: string) => tokens.get(id) ?? null,
        setToken: async (id: string, token: string) => { tokens.set(id, token); },
        deleteToken: async (id: string) => { tokens.delete(id); },
    };
    const link = 'https://drive.google.com/drive/u/2/folders/root-id?resourcekey=root-key';
    const folder = 'application/vnd.google-apps.folder';
    const cover = { id: 'a'.repeat(64), type: 'image/png' as const, base64: 'AQ==' };
    const files = Array.from({ length: 9 }, (_, index) => ({
        id: `track-${index}`, name: `Song ${index}.mp3`, size: '2', version: '1', resourceKey: 'file-key',
    }));
    let incomplete = false;
    let denied = false;
    let updatedFiles = files;
    const m4a = Buffer.concat([m4aBox('ftyp', Buffer.from('M4A ')), m4aBox('moov', Buffer.from('metadata'))]);
    const fetcher = jest.fn(async (input: string, options: RequestInit) => {
        const url = new URL(input);
        const headers = new Headers(options.headers);
        expect(url.origin).toBe('https://www.googleapis.com');
        expect(url.searchParams.has('key')).toBe(false);
        expect(headers.get('X-Goog-Api-Key')).toBe('fixture-secret');
        expect(headers.get('X-Goog-Drive-Resource-Keys')).toContain('root-id/root-key');
        if (denied) return new Response(null, { status: 403 });
        if (url.pathname.endsWith('/root-id')) return Response.json({ id: 'root-id', name: 'Test folder', mimeType: folder });
        if (url.pathname.endsWith('/track-new')) {
            const [start, end] = headers.get('Range')!.slice(6).split('-').map(Number);
            return new Response(Uint8Array.from(m4a.subarray(start, end + 1)), {
                status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${m4a.length}` },
            });
        }
        if (url.searchParams.get('alt') === 'media') return new Response(new Uint8Array([1, 2]));
        if (incomplete) return Response.json({ incompleteSearch: true, files: [] });
        if (url.searchParams.get('q')?.includes("'nested'")) {
            return Response.json({ files: headers.get('Cache-Control') === 'no-cache' ? updatedFiles : files });
        }
        if (url.searchParams.get('pageToken')) return Response.json({ files: [{ id: 'blocked', name: 'blocked.mp3', size: '2', capabilities: { canDownload: false } }] });
        return Response.json({ files: [{ id: 'nested', name: 'Disc', mimeType: folder, resourceKey: 'nested-key' }], nextPageToken: 'page-2' });
    });
    const reader = jest.fn(async () => ({ tags: { artist: 'Performer', album: 'Album', duration: 8 }, cover }));
    const client = createCloudConnections(storage, fetcher as typeof fetch, reader);
    expect(() => driveFolderLink('https://example.test/drive/folders/root-id')).toThrow('cloud.invalid_drive_url');
    const source = await client.add(link, 'fixture-secret', 'drive');
    expect(source).toMatchObject({ id: 'drive-root-id', provider: 'drive', label: 'Test folder' });
    expect(JSON.stringify(await client.list())).not.toContain('fixture-secret');
    expect(await client.probe(source.id)).toBe(true);
    await expect(client.page(source.id, '1')).rejects.toThrow('cloud.invalid_catalog');
    const first = await client.page(source.id, null);
    expect(first.tracks).toHaveLength(8);
    expect(first.tracks[0]).toMatchObject({ id: 'track-0', artist: 'Performer', coverId: cover.id });
    expect(await client.cover(source.id, 'track-0')).toEqual(cover);
    const next = await client.page(source.id, first.nextCursor);
    expect(next.tracks.map(track => track.id)).toEqual(['track-8']);
    expect(await client.cover(source.id, 'track-0')).toEqual(cover);
    expect(await client.cover(source.id, 'blocked')).toBeNull();
    expect((await client.page(source.id, null)).tracks[0].artist).toBe('Performer');
    expect(reader).toHaveBeenCalledTimes(10);
    const restored = createCloudConnections(storage, fetcher as typeof fetch);
    const playback = await restored.media(source.id, 'track-8');
    expect(playback?.url).toContain('/track-8?alt=media');
    expect(playback?.headers['X-Goog-Drive-Resource-Keys']).toBe('root-id/root-key,nested/nested-key,track-8/file-key');
    expect(await restored.media(source.id, 'blocked')).toBeNull();
    const reopened = createCloudConnections(storage, fetcher as typeof fetch, reader);
    const reuse = await reopened.page(source.id, null, { 'track-0': '1:2', 'track-1': 'older:2' });
    expect(reuse.tracks[0].metadataStatus).toBe('unchanged');
    expect(reuse.tracks[1]).toMatchObject({ artist: 'Performer', revision: '1:2' });
    expect(reader).toHaveBeenCalledTimes(17);
    updatedFiles = [...files, { ...files[0], id: 'track-new', name: 'New song.M4A', size: String(m4a.length) }];
    const revisions = Object.fromEntries(files.map(file => [file.id, '1:2']));
    const refreshed = await client.page(source.id, null, revisions);
    expect(refreshed.tracks.every(track => track.metadataStatus === 'unchanged')).toBe(true);
    expect((await client.page(source.id, refreshed.nextCursor)).tracks).toMatchObject([
        { id: 'track-8', metadataStatus: 'unchanged' }, { id: 'track-new', title: 'New song', artist: 'Performer', format: 'm4a' },
    ]);
    expect(reader).toHaveBeenCalledTimes(18);
    incomplete = true;
    await expect(restored.page(source.id, null)).rejects.toThrow('cloud.invalid_catalog');
    expect(await restored.media(source.id, 'track-8')).toEqual(playback);
    denied = true;
    expect(await client.probe(source.id)).toBe(false);
    await client.disconnect(source.id, true);
    expect(await client.media(source.id, 'track-8')).toBeNull();
});

test('walks M4A boxes by range and skips audio before a trailing movie box', async () => {
    const fileType = m4aBox('ftyp', Buffer.from('M4A '));
    const audio = m4aBox('mdat', Buffer.alloc(4 * 1024 * 1024));
    audio.writeUInt32BE(1);
    audio.writeBigUInt64BE(BigInt(audio.length), 8);
    const movie = m4aBox('moov', Buffer.from('track metadata'));
    const file = Buffer.concat([fileType, audio, movie]);
    const movieOffset = fileType.length + audio.length;
    const read = jest.fn(async (start: number, end: number) => Uint8Array.from(file.subarray(start, end)));
    const { prefix } = await readDriveMetadataRanges('m4a', file.length, read);
    expect(Buffer.from(prefix)).toEqual(Buffer.concat([fileType, movie]));
    expect(read.mock.calls).toEqual([
        [0, 8], [8, fileType.length], [fileType.length, fileType.length + 8],
        [fileType.length + 8, fileType.length + 16], [movieOffset, movieOffset + 8], [movieOffset + 8, file.length],
    ]);
    await expect(readDriveMetadataRanges('m4a', movieOffset, read)).rejects.toThrow('M4A movie metadata');
    await expect(readDriveMetadataRanges('m4a', fileType.length + 10, read)).rejects.toThrow('M4A movie metadata');
    await expect(readDriveMetadataRanges('m4a', file.length - 1, read)).rejects.toThrow('M4A movie metadata');
    file.writeUInt32BE(0, movieOffset);
    expect((await readDriveMetadataRanges('m4a', file.length, read)).prefix).toHaveLength(prefix.length);
    file.writeUInt32BE(4, movieOffset);
    await expect(readDriveMetadataRanges('m4a', file.length, read)).rejects.toThrow('M4A movie metadata');
    file.write('moov', 4);
    file.writeUInt32BE(4 * 1024 * 1024, 0);
    await expect(readDriveMetadataRanges('m4a', file.length, read)).rejects.toThrow('read limit');
});

test('reads MP3 tags and a short audio prefix, including a legacy tag at the end', async () => {
    const file = Buffer.alloc(10 * 1024 * 1024);
    const read = jest.fn(async (start: number, end: number) => Uint8Array.from(file.subarray(start, end)));
    file.set([0x49, 0x44, 0x33, 4, 0, 0x10, 0, 0, 4, 0]);
    const modern = await readDriveMetadataRanges('mp3', file.length, read);
    expect(modern.prefix.length).toBe(512 + 20 + 4096);
    expect(read.mock.calls).toEqual([[0, 10], [10, 4628]]);

    file.fill(0, 0, 10);
    file.write('TAG', file.length - 128);
    read.mockClear();
    const legacy = await readDriveMetadataRanges('mp3', file.length, read);
    expect(legacy.legacyTag).toHaveLength(128);
    expect(read.mock.calls).toEqual([[0, 10], [10, 4096], [file.length - 128, file.length]]);
    file.write('ID3');
    file[6] = 128;
    await expect(readDriveMetadataRanges('mp3', file.length, read)).rejects.toThrow('Invalid ID3');
    file[6] = 127;
    await expect(readDriveMetadataRanges('mp3', file.length, read)).rejects.toThrow('exceeds');
});

test('reads FLAC comments and artwork while skipping the padding and audio', async () => {
    const padding = 1024 * 1024;
    const file = Buffer.alloc(5 * padding);
    file.write('fLaC');
    file[7] = 34;
    file.set([1, 16, 0, 0], 42);
    const next = 46 + padding;
    file.set([4, 0, 0, 4, 1, 2, 3, 4, 0x86, 0, 0, 2, 5, 6], next);
    const read = jest.fn(async (start: number, end: number) => Uint8Array.from(file.subarray(start, end)));
    const { prefix } = await readDriveMetadataRanges('flac', file.length, read);
    expect(read.mock.calls).toEqual([
        [0, 42], [42, 46], [next, next + 4], [next + 4, next + 8], [next + 8, next + 12], [next + 12, next + 14],
    ]);
    expect(Array.from(prefix.subarray(42))).toEqual([4, 0, 0, 4, 1, 2, 3, 4, 0x86, 0, 0, 2, 5, 6]);

    file[next + 8] = 0x81;
    const noPicture = await readDriveMetadataRanges('flac', file.length, read);
    expect(noPicture.prefix[42]).toBe(0x84);
    await expect(readDriveMetadataRanges('flac', next + 6, read)).rejects.toThrow('Invalid FLAC metadata length');
    await expect(readDriveMetadataRanges('flac', 42, read)).rejects.toThrow('Invalid FLAC metadata blocks');
    file[0] = 0;
    await expect(readDriveMetadataRanges('flac', file.length, read)).rejects.toThrow('Invalid FLAC stream');
});
