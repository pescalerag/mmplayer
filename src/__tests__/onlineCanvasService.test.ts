import * as FileSystem from 'expo-file-system/legacy';
import type Track from '../database/models/Track';
import { MediaAssetService } from '../services/MediaAssetService';
import { OnlineCanvasService } from '../services/OnlineCanvasService';

jest.mock('expo-file-system/legacy', () => ({
    cacheDirectory: 'file:///cache/',
    downloadAsync: jest.fn(),
    getInfoAsync: jest.fn(),
    getFreeDiskStorageAsync: jest.fn(),
}));
jest.mock('../services/MediaAssetService', () => ({
    MediaAssetService: {
        saveNewCanvasVideo: jest.fn(),
        assignCanvasToTracks: jest.fn(),
        cleanupTempSource: jest.fn(),
    },
}));

const video = 'https://canvaz.scdn.co/clip.mp4';
const otherVideo = 'https://canvaz.scdn.co/other.mp4';
const trackId = '2ownDSIYHvydbtauGZW4ln';
const otherId = '4FXQibsmo2XbStLEBtmIAd';
const catalog = 'https://www.canvasdownloader.com';
const card = (id: string, url: string) => `<div class="artist-page__canvas-container"><video><source src="${url}" type="video/mp4" /></video><a href="spotify:track:${id}">Track link</a></div>`;
const page = (contents: string) => `<div id="canvas-list">${contents}</div>`;
const track = (id: string, title: string, artist = 'The Smile', collaborators: string[] = []) => ({
    id, title,
    artist: { fetch: async () => ({ name: artist }) },
    queryCollaborators: { fetch: async () => collaborators.map(name => ({ name })) },
}) as unknown as Track;
const search = () => Response.json({ artists: [{ name: 'The Smiler', slug: 'wrong' }, { name: 'The Smile', slug: 'the-smile' }] });
const size = (bytes: number, type = 'video/mp4') => new Response(null, {
    headers: { 'content-length': String(bytes), 'content-type': type },
});
const embed = (entity: unknown) => new Response(`<script id="__NEXT_DATA__">${JSON.stringify({
    props: { pageProps: { state: { data: { entity } } } },
})}</script>`);

const musicBrainzResponse = jest.fn();
const wikidataResponse = jest.fn();
jest.setTimeout(12000);
function mockCanvasProvider() {
    const provider = jest.fn();
    jest.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
        const hostname = new URL(String(url)).hostname;
        if (hostname === 'musicbrainz.org') return musicBrainzResponse(url, options);
        if (hostname === 'www.wikidata.org') return wikidataResponse(url, options);
        return provider(url, options);
    });
    return provider;
}

beforeEach(() => jest.clearAllMocks());
beforeEach(() => musicBrainzResponse.mockReset().mockImplementation(async () => Response.json({ recordings: [] })));
beforeEach(() => wikidataResponse.mockReset().mockImplementation(async () => Response.json({ query: { search: [] } })));
afterEach(() => jest.restoreAllMocks());

it('matches title and primary artist, shares pagination and counts a shared video once before download', async () => {
    const first = track('a', 'Pana-vision', 'Various Artists', ['The Smile']);
    const second = track('b', 'You Will Never Work In Television Again');
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(search())
        .mockResolvedValueOnce(new Response(page(card(otherId, video) + '<a href="/artists/the-smile?page=2">Next</a>')))
        .mockResolvedValueOnce(Response.json({ title: 'Pana-vision' }))
        .mockResolvedValueOnce(new Response(page(card(trackId, `${video}#t=0.001`))))
        .mockResolvedValueOnce(Response.json({ title: 'You Will Never Work in Television Again' }))
        .mockResolvedValueOnce(size(383946));

    const plan = await OnlineCanvasService.find([first, first, second]);
    expect(plan).toEqual({ bytes: 383946, found: 2, downloads: [{ url: video, bytes: 383946, tracks: [first, second] }] });
    expect(fetch).toHaveBeenNthCalledWith(1, `${catalog}/api/search?q=The%20Smile`, expect.objectContaining({ method: 'GET' }));
    expect(fetch).toHaveBeenNthCalledWith(4, `${catalog}/artists/the-smile?page=2`, expect.any(Object));
    expect(fetch).toHaveBeenLastCalledWith(video, expect.objectContaining({ method: 'HEAD' }));
    expect(FileSystem.downloadAsync).not.toHaveBeenCalled();

    jest.mocked(FileSystem.getFreeDiskStorageAsync).mockResolvedValue(1000000);
    jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({ exists: true, size: plan.bytes } as FileSystem.FileInfo);
    jest.mocked(FileSystem.downloadAsync).mockResolvedValue({ status: 200 } as FileSystem.FileSystemDownloadResult);
    jest.mocked(MediaAssetService.saveNewCanvasVideo).mockResolvedValue('file:///saved.mp4');
    await expect(OnlineCanvasService.download(plan)).resolves.toBe(2);
    expect(FileSystem.downloadAsync).toHaveBeenCalledTimes(1);
    expect(MediaAssetService.assignCanvasToTracks).toHaveBeenCalledWith([first, second], 'file:///saved.mp4');
    expect(MediaAssetService.cleanupTempSource).toHaveBeenCalledWith(expect.stringMatching(/online_canvas_.*\.mp4$/));
});

it('ignores images, unrelated titles, unsupported hosts and videos without a verified size', async () => {
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(search())
        .mockResolvedValueOnce(new Response(page([
            card(trackId, 'https://example.org/clip.mp4'),
            card(otherId, 'https://canvaz.scdn.co/clip.jpg'),
            card(trackId, video),
            card(otherId, otherVideo),
        ].join(''))))
        .mockResolvedValueOnce(Response.json({ title: 'Different song' }))
        .mockResolvedValueOnce(Response.json({ title: 'Requested song' }))
        .mockResolvedValueOnce(size(0));
    await expect(OnlineCanvasService.find([track('a', 'Requested song')])).resolves.toEqual({ bytes: 0, found: 0, downloads: [] });
    expect(fetch).toHaveBeenCalledTimes(5);
});

it('reports provider errors and skips title lookups after cancellation', async () => {
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const report = jest.fn();
    await expect(OnlineCanvasService.find([track('a', 'Song')], undefined, report)).resolves.toMatchObject({ found: 0 });
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' }));
    let active = true;
    fetch.mockResolvedValueOnce(search()).mockImplementationOnce(async () => {
        active = false;
        return new Response(page(card(trackId, video)));
    });
    await expect(OnlineCanvasService.find([track('a', 'Song')], () => active)).resolves.toMatchObject({ found: 0 });
    expect(fetch).toHaveBeenCalledTimes(3);
});

it('rejects an invalid provider page and accepts a genuine miss', async () => {
    mockCanvasProvider().mockResolvedValueOnce(Response.json({ artists: [] }))
        .mockResolvedValueOnce(search()).mockResolvedValueOnce(new Response('<html>Challenge</html>'));
    const report = jest.fn();
    await expect(OnlineCanvasService.find([track('a', 'Song')], undefined, report)).resolves.toMatchObject({ found: 0 });
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'missing' }));
    await expect(OnlineCanvasService.find([track('a', 'Song')], undefined, report)).resolves.toMatchObject({ found: 0 });
    expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'error' }));
});

it('passes Spotify links to Canvas Downloader, tries another edition and reports each stage', async () => {
    const song = track('a', 'Song (feat. Guest)');
    song.duration = 201;
    const recording = {
        id: '60bd9d53-01ff-4562-8058-eb44b3940317', title: 'Song', length: 201000,
        'artist-credit': [{ name: 'The Smile' }],
    };
    musicBrainzResponse.mockResolvedValueOnce(Response.json({ recordings: [
        { ...recording, length: 240000 }, recording,
    ] })).mockResolvedValueOnce(Response.json({ relations: [
        { url: { resource: 'https://wrong.invalid/track/' + trackId } },
        { url: { resource: 'https://open.spotify.com/track/' + otherId } },
        { url: { resource: 'https://open.spotify.com/track/' + trackId } },
    ] }));
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(new Response('<title>Canvas not found</title>'))
        .mockResolvedValueOnce(new Response(card(trackId, video)))
        .mockResolvedValueOnce(size(200));
    const report = jest.fn();
    await expect(OnlineCanvasService.find([song], undefined, report)).resolves.toMatchObject({ found: 1, bytes: 200 });
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(url))).toEqual([
        `${catalog}/canvas?link=https://open.spotify.com/track/${otherId}`,
        `${catalog}/canvas?link=https://open.spotify.com/track/${trackId}`,
        video,
    ]);
    expect(report.mock.calls.map(([entry]) => entry.status)).toEqual(['searching', 'checking', 'checking', 'found']);
});

it('widens the album search and keeps the artist catalogue available when the resolver fails', async () => {
    const song = { ...track('a', 'Song'), album: { fetch: async () => ({ title: 'Album' }) } } as Track;
    musicBrainzResponse.mockResolvedValueOnce(Response.json({ releases: [] }))
        .mockResolvedValueOnce(Response.json({ recordings: [] })).mockRejectedValueOnce(new Error('offline'));
    mockCanvasProvider().mockResolvedValueOnce(search())
        .mockResolvedValueOnce(new Response(page(card(trackId, video))))
        .mockResolvedValueOnce(embed({ artists: [] }))
        .mockResolvedValueOnce(Response.json({ title: 'Song' }))
        .mockResolvedValueOnce(size(200));
    const report = jest.fn();
    await expect(OnlineCanvasService.find([song], undefined, report)).resolves.toMatchObject({ found: 1 });
    expect(decodeURIComponent(musicBrainzResponse.mock.calls[1][0])).toContain('release:"Album"');
    expect(decodeURIComponent(musicBrainzResponse.mock.calls[2][0])).not.toContain('release:');
    expect(report.mock.calls.map(([entry]) => entry.status)).toEqual(['searching', 'catalog', 'found']);
});

it('reuses the exact Spotify album and uses its track IDs even when recording relationships are absent', async () => {
    const artist = 'Sabrina Carpenter';
    const album = "emails i can't send fwd";
    const edition = '6a55CzD7q7fcHz9B8IGO0p';
    const sabrinaTrack = '5poc3yPkhKwWC9ld4UNLSk';
    const featherId = '2Zo1PcszsT9WQ0ANntJbID';
    const makeTrack = (id: string, title: string, duration: number) => ({
        ...track(id, title, artist), duration, album: { fetch: async () => ({ title: album }) },
    }) as Track;
    const titleTrack = makeTrack('title', 'emails i can’t send', 104);
    const feather = makeTrack('feather', 'Feather', 185);
    musicBrainzResponse.mockResolvedValueOnce(Response.json({ releases: [{
        id: '133377a0-d9bd-461a-ba48-9867962bbd05',
        title: 'emails i can’t send fwd:',
        'artist-credit': [{ name: artist }],
        media: [{ format: 'Digital Media' }],
    }] })).mockResolvedValueOnce(Response.json({ relations: [
        { url: { resource: 'https://open.spotify.com/album/' + edition } },
        { url: { resource: 'https://open.spotify.com/album/' + edition } },
    ] }));
    const payload = { props: { pageProps: { state: { data: { entity: {
        title: 'emails i can’t send fwd:',
        subtitle: artist,
        trackList: [
            { uri: 'spotify:track:' + otherId, title: titleTrack.title, duration: 245000 },
            { uri: 'spotify:track:' + sabrinaTrack, title: "emails i can't send", duration: 104408 },
            { uri: 'spotify:track:' + featherId, title: 'Feather', duration: 185000 },
        ],
    } } } } } };
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>`))
        .mockResolvedValueOnce(new Response(card(sabrinaTrack, video)))
        .mockResolvedValueOnce(size(296908))
        .mockResolvedValueOnce(new Response(card(featherId, otherVideo)))
        .mockResolvedValueOnce(size(800))
        .mockResolvedValueOnce(new Response(card(sabrinaTrack, video)))
        .mockResolvedValueOnce(size(296908));
    await expect(OnlineCanvasService.find([titleTrack, feather])).resolves.toMatchObject({ found: 2, bytes: 297708 });
    await expect(OnlineCanvasService.find([titleTrack])).resolves.toMatchObject({ found: 1, bytes: 296908 });
    expect(musicBrainzResponse).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(url))).toEqual([
        'https://open.spotify.com/embed/album/' + edition,
        `${catalog}/canvas?link=https://open.spotify.com/track/${sabrinaTrack}`, video,
        `${catalog}/canvas?link=https://open.spotify.com/track/${featherId}`, otherVideo,
        `${catalog}/canvas?link=https://open.spotify.com/track/${sabrinaTrack}`, video,
    ]);
});

it('recovers the SOUR edition from Wikidata when MusicBrainz is unavailable', async () => {
    const artist = 'Olivia Rodrigo';
    const edition = '6s84u2TUpR3wdUv4NgKA2j';
    const sourId = '5CZ40GBx1sQ9agT82CLQCT';
    const song = { ...track('sour', 'traitor', artist), duration: 229, album: { fetch: async () => ({ title: 'SOUR' }) } } as Track;
    musicBrainzResponse.mockResolvedValueOnce(new Response(null, { status: 503 }));
    wikidataResponse.mockResolvedValueOnce(Response.json({ query: { search: [{ title: 'Q106316694' }, { title: 'not-an-entity' }] } }))
        .mockResolvedValueOnce(Response.json({ entities: { Q106316694: { claims: { P2205: [
            { rank: 'deprecated', mainsnak: { datavalue: { value: otherId } } },
            { rank: 'normal', mainsnak: { datavalue: { value: edition } } },
        ] } } } }));
    const payload = { props: { pageProps: { state: { data: { entity: {
        title: 'SOUR', subtitle: artist, trackList: [{ uri: 'spotify:track:' + sourId, title: 'traitor', duration: 229000 }],
    } } } } } };
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>`))
        .mockResolvedValueOnce(new Response(card(sourId, video)))
        .mockResolvedValueOnce(size(360000));

    await expect(OnlineCanvasService.find([song])).resolves.toMatchObject({ found: 1, bytes: 360000 });
    expect(musicBrainzResponse).toHaveBeenCalledTimes(1);
    expect(wikidataResponse.mock.calls[0][0]).toContain('srsearch=SOUR%20Olivia%20Rodrigo');
    expect(wikidataResponse.mock.calls[1][0]).toContain('ids=Q106316694&');
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(url))).toEqual([
        'https://open.spotify.com/embed/album/' + edition,
        `${catalog}/canvas?link=https://open.spotify.com/track/${sourId}`, video,
    ]);
});

it('recovers an album absent from both indexes through a single known track by the artist', async () => {
    const artist = 'Olivia Bay';
    const album = 'El amor no está de moda';
    const artistId = '1TCsZD6VL7dZpIdDXXjJfb';
    const albumId = '50mx2uCoGRi6O8T17m6vkx';
    const seed = '6E3agFbDhBDBkhKkNpbx1s';
    const target = '4HEI5dcVYgBAyIZZp0vKXa';
    const song = { ...track('olivia', album, artist), duration: 207, album: { fetch: async () => ({ title: album }) } } as Track;
    musicBrainzResponse.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const fetch = mockCanvasProvider()
        .mockResolvedValueOnce(Response.json({ artists: [{ name: artist, slug: 'olivia-bay-jJfb' }] }))
        .mockResolvedValueOnce(new Response(page(card(seed, video))))
        .mockResolvedValueOnce(embed({ artists: [{ name: artist, uri: 'spotify:artist:' + artistId }] }))
        .mockResolvedValueOnce(new Response(`<a href="/album/${trackId}"><span>Another album</span></a><a href="/album/${albumId}"><span>${album}</span></a>`))
        .mockResolvedValueOnce(embed({ title: album, subtitle: artist, trackList: [
            { uri: 'spotify:track:' + target, title: album, duration: 207000 },
        ] }))
        .mockResolvedValueOnce(new Response(card(target, otherVideo)))
        .mockResolvedValueOnce(size(6167365));

    await expect(OnlineCanvasService.find([song])).resolves.toMatchObject({ found: 1, bytes: 6167365 });
    expect(musicBrainzResponse).toHaveBeenCalledTimes(1);
    expect(wikidataResponse).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.map(([url]) => decodeURIComponent(url))).toEqual([
        `${catalog}/api/search?q=${artist}`, `${catalog}/artists/olivia-bay-jJfb?page=1`,
        'https://open.spotify.com/embed/track/' + seed, 'https://open.spotify.com/artist/' + artistId,
        'https://open.spotify.com/embed/album/' + albumId,
        `${catalog}/canvas?link=https://open.spotify.com/track/${target}`, otherVideo,
    ]);
});

it('keeps the assignment intact if the server sends a different size and checks space before transfer', async () => {
    const plan = { bytes: 300, found: 1, downloads: [{ url: video, bytes: 300, tracks: [track('a', 'Song')] }] };
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.mocked(FileSystem.getFreeDiskStorageAsync).mockResolvedValueOnce(1).mockResolvedValueOnce(1000);
    await expect(OnlineCanvasService.download(plan)).rejects.toThrow('Insufficient');
    expect(FileSystem.downloadAsync).not.toHaveBeenCalled();
    jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({ exists: true, size: 310 } as FileSystem.FileInfo);
    jest.mocked(FileSystem.downloadAsync).mockResolvedValue({ status: 200 } as FileSystem.FileSystemDownloadResult);
    await expect(OnlineCanvasService.download(plan)).resolves.toBe(0);
    expect(MediaAssetService.assignCanvasToTracks).not.toHaveBeenCalled();
    expect(MediaAssetService.cleanupTempSource).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalled();
});
