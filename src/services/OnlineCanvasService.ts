import * as FileSystem from 'expo-file-system/legacy';
import type Artist from '../database/models/Artist';
import type Track from '../database/models/Track';
import { MediaAssetService } from './MediaAssetService';

const CATALOG = 'https://www.canvasdownloader.com';
const MUSICBRAINZ = 'https://musicbrainz.org/ws/2';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const CLIENT_AGENT = 'MMPlayer/3.1 (https://github.com/pescalerag/mmplayer)';
const MAX_ARTIST_PAGES = 3;
const ALBUM_CACHE_TTL = 10 * 60 * 1000;
let downloadSequence = 0;
let nextMusicBrainzRequest = 0;

type ArtistMatch = { name: string; slug: string };
type ListedCanvas = { trackId: string; url: string };
type Download = { url: string; bytes: number; tracks: Track[] };
export type CanvasDownloadPlan = { downloads: Download[]; bytes: number; found: number };
type CanvasStatus = 'searching' | 'checking' | 'catalog' | 'found' | 'missing' | 'error' | 'downloading' | 'downloaded' | 'download_failed';
export type CanvasProgress = { track: Track; status: CanvasStatus; artist?: string };
type ReportProgress = (progress: CanvasProgress) => void;

function matchKey(value: string) {
    return value.normalize('NFC').replace(/[‘’]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase();
}

async function read<T>(url: string, consume: (response: Response) => Promise<T>, method = 'GET', headers?: HeadersInit) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch(url, { method, signal: controller.signal, credentials: 'omit', headers });
        if (!response.ok) throw new Error(`Canvas lookup returned HTTP ${response.status}`);
        return await consume(response);
    } finally {
        clearTimeout(timeout);
    }
}

async function musicBrainz<T>(url: string, active: () => boolean): Promise<T | undefined> {
    const start = Math.max(Date.now(), nextMusicBrainzRequest);
    nextMusicBrainzRequest = start + 1100;
    if (start > Date.now()) await new Promise(resolve => setTimeout(resolve, start - Date.now()));
    if (!active()) return undefined;
    return read(url, response => response.json(), 'GET', { 'User-Agent': CLIENT_AGENT });
}

type MusicBrainzEntity = {
    id: string;
    title: string;
    'artist-credit'?: { name: string; artist?: { name: string } }[];
};

type Recording = MusicBrainzEntity & { length?: number };
type Release = MusicBrainzEntity & { media?: { format?: string }[] };
type SpotifyAlbumTrack = { uri: string; title: string; duration: number };
type SpotifyEmbed = { title?: string; subtitle?: string; trackList?: SpotifyAlbumTrack[]; artists?: { name: string; uri: string }[] };
type ArtistCatalogue = { pathname: string; firstPage: string };
const recentAlbums = new Map<string, { tracks: SpotifyAlbumTrack[]; expiresAt: number }>();

function songTitle(title: string) {
    return matchKey(title.replace(/\s*\((?:feat\.|ft\.)[^)]+\)\s*$/i, ''));
}

function albumKey(title: string) {
    return matchKey(title).replace(/:$/, '').trim();
}

function matchesArtist(entity: MusicBrainzEntity, artist: string) {
    return entity['artist-credit']?.some(credit =>
        [credit.name, credit.artist?.name].some(name => name && matchKey(name) === matchKey(artist)));
}

function matchesDuration(milliseconds: number | undefined, seconds: number) {
    return !milliseconds || !seconds || Math.abs(milliseconds / 1000 - seconds) <= 5;
}

async function spotifyLinks(entity: 'recording' | 'release', id: string, active: () => boolean) {
    const data = await musicBrainz<{ relations?: { url?: { resource?: string } }[] }>(
        `${MUSICBRAINZ}/${entity}/${id}?inc=url-rels&fmt=json`, active,
    );
    return (data?.relations ?? []).map(relation => relation.url?.resource ?? '');
}

async function spotifyEmbed(type: 'album' | 'track', id: string): Promise<SpotifyEmbed> {
    const html = await read(`https://open.spotify.com/embed/${type}/${id}`, response => response.text());
    const json = html.match(/<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
    const entity = json && JSON.parse(json).props?.pageProps?.state?.data?.entity;
    if (!entity) throw new Error('Unexpected Spotify embed page');
    return entity;
}

async function fetchAlbumTracks(id: string, album: string, artist: string) {
    const entity = await spotifyEmbed('album', id);
    if (!Array.isArray(entity.trackList)) throw new Error('Unexpected Spotify album page');
    if (albumKey(entity.title ?? '') !== albumKey(album) || matchKey(entity.subtitle ?? '') !== matchKey(artist)) return [];
    return entity.trackList;
}

async function searchMusicBrainzAlbumTracks(album: string, artist: string, active: () => boolean) {
    const query = encodeURIComponent(`release:${JSON.stringify(album)} AND artist:${JSON.stringify(artist)}`);
    const data = await musicBrainz<{ releases?: Release[] }>(`${MUSICBRAINZ}/release?query=${query}&fmt=json&limit=8`, active);
    const releases = (data?.releases ?? []).filter(release =>
        albumKey(release.title) === albumKey(album) && matchesArtist(release, artist)
        && release.media?.some(medium => medium.format === 'Digital Media') && /^[0-9a-f-]{36}$/i.test(release.id));
    const albums = new Set<string>();
    const tracks: SpotifyAlbumTrack[] = [];
    let failed = false;
    for (const release of releases.slice(0, 5)) {
        if (!active() || albums.size >= 2) break;
        const links = await spotifyLinks('release', release.id, active).catch(() => { failed = true; return []; });
        for (const link of links) {
            if (!active() || albums.size >= 2) break;
            const id = link.match(/^https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?album\/([a-z0-9]{22})(?:[?#].*)?$/i)?.[1];
            if (!id || albums.has(id)) continue;
            albums.add(id);
            const entries = await fetchAlbumTracks(id, album, artist).catch(() => { failed = true; return []; });
            tracks.push(...entries);
        }
    }
    return { tracks, failed };
}

async function wikidata<T>(query: string): Promise<T> {
    return read(`${WIKIDATA}?${query}&format=json&origin=*`, async response => {
        const data = await response.json();
        if (data.error) throw new Error('Wikidata lookup failed');
        return data;
    }, 'GET', { 'Api-User-Agent': CLIENT_AGENT });
}

type WikidataEntity = { claims?: { P2205?: { rank?: string; mainsnak?: { datavalue?: { value?: unknown } } }[] } };

async function searchWikidataAlbumTracks(album: string, artist: string, active: () => boolean) {
    const query = encodeURIComponent(`${album} ${artist}`);
    const search = await wikidata<{ query?: { search?: { title: string }[] } }>(
        `action=query&list=search&srsearch=${query}&srnamespace=0&srlimit=5`,
    );
    const entities = (search.query?.search ?? []).map(item => item.title).filter(id => /^Q\d+$/.test(id));
    if (!entities.length || !active()) return { tracks: [], failed: false };
    const ids = encodeURIComponent(entities.join('|'));
    const data = await wikidata<{ entities?: Record<string, WikidataEntity> }>(`action=wbgetentities&ids=${ids}&props=claims`);
    const spotifyAlbums = new Set<string>();
    for (const entity of entities) {
        for (const claim of data.entities?.[entity]?.claims?.P2205 ?? []) {
            const id = claim.mainsnak?.datavalue?.value;
            if (claim.rank !== 'deprecated' && typeof id === 'string' && /^[a-z0-9]{22}$/i.test(id)) spotifyAlbums.add(id);
        }
    }

    const tracks: SpotifyAlbumTrack[] = [];
    let failed = false;
    for (const id of [...spotifyAlbums].slice(0, 4)) {
        if (!active()) break;
        const entries = await fetchAlbumTracks(id, album, artist).catch(() => { failed = true; return []; });
        tracks.push(...entries);
    }
    return { tracks, failed };
}

async function searchSpotifyArtistAlbums(album: string, artist: string, page: string, active: () => boolean) {
    const seedId = page.match(/href="spotify:track:([a-z0-9]{22})"/i)?.[1];
    if (!seedId || !active()) return [];
    const seed = await spotifyEmbed('track', seedId);
    const artistUri = seed.artists?.find(entry => matchKey(entry.name) === matchKey(artist))?.uri;
    const artistId = artistUri?.match(/^spotify:artist:([a-z0-9]{22})$/i)?.[1];
    if (!artistId || !active()) return [];

    const profile = await read(`https://open.spotify.com/artist/${artistId}`, response => response.text());
    const albums = new Set<string>();
    for (const [, id, contents] of profile.matchAll(/<a\b[^>]*\bhref="\/(?:intl-[\w-]+\/)?album\/([a-z0-9]{22})"[^>]*>([\s\S]*?)<\/a>/gi)) {
        const labels = [...contents.matchAll(/>([^<>]+)</g)].map(match =>
            match[1].replace(/&amp;/g, '&').replace(/&#x27;|&#39;|&apos;/gi, "'"));
        if (labels.some(label => albumKey(label) === albumKey(album))) albums.add(id);
        if (albums.size >= 2) break;
    }

    const tracks: SpotifyAlbumTrack[] = [];
    for (const id of albums) {
        if (!active()) break;
        tracks.push(...await fetchAlbumTracks(id, album, artist));
    }
    return tracks;
}

async function searchAlbumTracks(
    album: string, artist: string, active: () => boolean, getCatalogue: () => Promise<ArtistCatalogue | undefined>,
) {
    const primary = await searchMusicBrainzAlbumTracks(album, artist, active).catch(() => ({ tracks: [], failed: true }));
    if (primary.tracks.length || !active()) return primary;
    const fallback = await searchWikidataAlbumTracks(album, artist, active).catch(() => ({ tracks: [], failed: true }));
    if (fallback.tracks.length || !active()) return fallback;
    try {
        const catalogue = await getCatalogue();
        const tracks = catalogue ? await searchSpotifyArtistAlbums(album, artist, catalogue.firstPage, active) : [];
        return { tracks, failed: !tracks.length && (primary.failed || fallback.failed) };
    } catch {
        return { tracks: [], failed: true };
    }
}

async function* spotifyTrackIds(track: Track, artist: string, album: string | undefined, active: () => boolean) {
    const title = songTitle(track.title);
    const baseQuery = `recording:${JSON.stringify(title)} AND artist:${JSON.stringify(artist)}`;
    const queries = album ? [`${baseQuery} AND release:${JSON.stringify(album)}`, baseQuery] : [baseQuery];
    const checkedRecordings = new Set<string>();
    const checkedTracks = new Set<string>();
    for (const query of queries) {
        const search = await musicBrainz<{ recordings?: Recording[] }>(`${MUSICBRAINZ}/recording?query=${encodeURIComponent(query)}&fmt=json&limit=8`, active);
        const recordings = (search?.recordings ?? []).filter(recording =>
            songTitle(recording.title) === title
            && matchesArtist(recording, artist)
            && matchesDuration(recording.length, track.duration));
        for (const recording of recordings) {
            if (!active()) return;
            if (!/^[0-9a-f-]{36}$/i.test(recording.id) || checkedRecordings.has(recording.id)) continue;
            if (checkedRecordings.size >= 3) return;
            checkedRecordings.add(recording.id);
            const links = await spotifyLinks('recording', recording.id, active);
            for (const link of links) {
                const id = link.match(/^https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/([a-z0-9]{22})(?:[?#].*)?$/i)?.[1];
                if (!id || checkedTracks.has(id)) continue;
                checkedTracks.add(id);
                yield id;
                if (checkedTracks.size >= 4) return;
            }
        }
    }
}

function videoSource(html: string) {
    return html.match(/<source\s+src="(https:\/\/canvaz\.scdn\.co\/[\w./-]+\.mp4)(?:#[^"]*)?"\s+type="video\/mp4"/i)?.[1];
}

async function canvasForSpotifyTrack(id: string) {
    const link = encodeURIComponent(`https://open.spotify.com/track/${id}`);
    const html = await read(`${CATALOG}/canvas?link=${link}`, response => response.text());
    const video = videoSource(html);
    if (video || /Canvas not found|class="canvas__stack"/i.test(html)) return video;
    throw new Error('Unexpected Canvas track page');
}

function listCanvases(html: string): ListedCanvas[] {
    const entries: ListedCanvas[] = [];
    for (const card of html.split('<div class="artist-page__canvas-container">').slice(1)) {
        const url = videoSource(card);
        const trackId = card.match(/href="spotify:track:([a-zA-Z0-9]{22})"/)?.[1];
        if (url && trackId) entries.push({ url, trackId });
    }
    return entries;
}

async function loadArtistCatalogue(artist: string): Promise<ArtistCatalogue | undefined> {
    const result = await read(`${CATALOG}/api/search?q=${encodeURIComponent(artist)}`, async response => response.json());
    if (!Array.isArray(result?.artists)) throw new Error('Unexpected Canvas search response');
    const match = (result.artists as ArtistMatch[]).find(item =>
        typeof item.name === 'string' && matchKey(item.name) === matchKey(artist)
        && typeof item.slug === 'string' && /^[\w-]+$/.test(item.slug));
    if (!match) return undefined;

    const pathname = `/artists/${match.slug}`;
    const firstPage = await read(`${CATALOG}${pathname}?page=1`, response => response.text());
    return { pathname, firstPage };
}

async function collectArtistCanvases(catalogue: ArtistCatalogue | undefined, titles: Set<string>, active: () => boolean) {
    const canvases = new Map<string, string>();
    if (!catalogue) return canvases;

    const { pathname, firstPage } = catalogue;
    for (let page = 1; page <= MAX_ARTIST_PAGES && active(); page++) {
        const html = page === 1 ? firstPage : await read(`${CATALOG}${pathname}?page=${page}`, response => response.text());
        if (!html.includes('id="canvas-list"')) throw new Error('Unexpected Canvas artist page');
        for (const { trackId, url } of listCanvases(html)) {
            if (!active()) return canvases;
            const trackUrl = encodeURIComponent(`https://open.spotify.com/track/${trackId}`);
            const metadata = await read(`https://open.spotify.com/oembed?url=${trackUrl}`, async response => response.json());
            const title = typeof metadata?.title === 'string' ? matchKey(metadata.title) : '';
            if (titles.has(title) && !canvases.has(title)) canvases.set(title, url);
            if (canvases.size === titles.size) return canvases;
        }
        if (!html.includes(`href="${pathname}?page=${page + 1}"`)) break;
    }
    return canvases;
}

async function videoSize(url: string) {
    return read(url, async response => {
        const size = Number(response.headers.get('content-length'));
        const type = response.headers.get('content-type');
        return Number.isSafeInteger(size) && size > 0 && type?.split(';')[0] === 'video/mp4' ? size : 0;
    }, 'HEAD');
}

async function findBySpotifyLink(
    track: Track,
    artist: string,
    active: () => boolean,
    report: ReportProgress,
    addCandidate: (url: string, track: Track) => Promise<boolean>,
    getAlbumTracks: (album: string, artist: string) => ReturnType<typeof searchAlbumTracks>,
) {
    report({ track, artist, status: 'searching' });
    const album = (await track.album?.fetch().catch(() => null))?.title as string | undefined;
    const albumResult = album && await getAlbumTracks(album, artist).catch(() => ({ tracks: [], failed: true }));
    let failed = Boolean(albumResult && albumResult.failed);
    const checked = new Set<string>();
    const candidates = async function* () {
        if (albumResult) {
            for (const entry of albumResult.tracks) {
                if (songTitle(entry.title) !== songTitle(track.title) || !matchesDuration(entry.duration, track.duration)) continue;
                const id = entry.uri.match(/^spotify:track:([a-z0-9]{22})$/i)?.[1];
                if (id) yield id;
            }
        }
        yield* spotifyTrackIds(track, artist, album, active);
    };
    try {
        for await (const id of candidates()) {
            if (!active()) break;
            if (checked.has(id)) continue;
            checked.add(id);
            report({ track, artist, status: 'checking' });
            const url = await canvasForSpotifyTrack(id);
            if (url && await addCandidate(url, track).catch(() => {
                failed = true;
                return false;
            })) return 'found';
        }
    } catch {
        failed = true;
    }
    return failed ? 'error' : 'missing';
}

export const OnlineCanvasService = {
    async find(tracks: Track[], active = () => true, report: ReportProgress = () => {}): Promise<CanvasDownloadPlan> {
        const artists = new Map<string, Track[]>();
        for (const track of new Map(tracks.map(item => [item.id, item])).values()) {
            if (!active()) break;
            const collaborators = await track.queryCollaborators.fetch().catch(() => []) as Artist[];
            const artist = collaborators[0]?.name || (await track.artist.fetch().catch(() => null))?.name;
            if (!artist || !track.title.trim()) {
                report({ track, status: 'missing' });
                continue;
            }
            const group = artists.get(artist) ?? [];
            group.push(track);
            artists.set(artist, group);
        }

        const downloads = new Map<string, Download>();
        const sizes = new Map<string, Promise<number>>();
        const catalogues = new Map<string, ReturnType<typeof loadArtistCatalogue>>();
        const getCatalogue = (artist: string) => {
            const key = matchKey(artist);
            const catalogue = catalogues.get(key) ?? loadArtistCatalogue(artist);
            catalogues.set(key, catalogue);
            return catalogue;
        };
        const albums = new Map<string, ReturnType<typeof searchAlbumTracks>>();
        const getAlbumTracks = (album: string, artist: string) => {
            const key = JSON.stringify([albumKey(album), matchKey(artist)]);
            const existing = albums.get(key);
            if (existing) return existing;
            const cached = recentAlbums.get(key);
            if (cached && cached.expiresAt > Date.now()) return Promise.resolve({ tracks: cached.tracks, failed: false });
            recentAlbums.delete(key);
            const result = searchAlbumTracks(album, artist, active, () => getCatalogue(artist)).then(result => {
                if (active() && result.tracks.length) {
                    if (recentAlbums.size >= 24) recentAlbums.delete(recentAlbums.keys().next().value!);
                    recentAlbums.set(key, { tracks: result.tracks, expiresAt: Date.now() + ALBUM_CACHE_TTL });
                }
                return result;
            });
            albums.set(key, result);
            return result;
        };
        const addCandidate = async (url: string, track: Track) => {
            const size = sizes.get(url) ?? videoSize(url);
            sizes.set(url, size);
            const bytes = await size;
            if (!bytes || !active()) return false;
            const download = downloads.get(url) ?? { url, bytes, tracks: [] };
            download.tracks.push(track);
            downloads.set(url, download);
            return true;
        };
        for (const [artist, group] of artists) {
            if (!active()) break;
            const unresolved = new Map<Track, CanvasStatus>();
            for (const track of group) {
                if (!active()) break;
                const status = await findBySpotifyLink(track, artist, active, report, addCandidate, getAlbumTracks);
                if (status === 'found') report({ track, artist, status });
                else unresolved.set(track, status);
            }

            if (!active() || !unresolved.size) continue;
            const pending = [...unresolved.keys()];
            for (const track of pending) report({ track, artist, status: 'catalog' });
            const titles = new Set(pending.map(track => matchKey(track.title)));
            const matches = await getCatalogue(artist).then(catalogue => collectArtistCanvases(catalogue, titles, active)).catch(() => null);
            for (const [track, previousStatus] of unresolved) {
                if (!active()) break;
                const url = matches?.get(matchKey(track.title));
                try {
                    const found = url && await addCandidate(url, track);
                    const status = found ? 'found' : matches ? previousStatus : 'error';
                    report({ track, artist, status });
                } catch {
                    report({ track, artist, status: 'error' });
                }
            }
        }

        return [...downloads.values()].reduce<CanvasDownloadPlan>((plan, download) => {
            plan.downloads.push(download);
            plan.bytes += download.bytes;
            plan.found += download.tracks.length;
            return plan;
        }, { downloads: [], bytes: 0, found: 0 });
    },

    async download(plan: CanvasDownloadPlan, report: ReportProgress = () => {}) {
        if (!FileSystem.cacheDirectory) throw new Error('Canvas cache unavailable');
        if (await FileSystem.getFreeDiskStorageAsync() < plan.bytes) throw new Error('Insufficient Canvas storage');
        let assigned = 0;
        for (const item of plan.downloads) {
            const temporaryUri = `${FileSystem.cacheDirectory}online_canvas_${Date.now()}_${++downloadSequence}.mp4`;
            for (const track of item.tracks) report({ track, status: 'downloading' });
            try {
                const result = await FileSystem.downloadAsync(item.url, temporaryUri);
                const file = await FileSystem.getInfoAsync(temporaryUri);
                if (result.status !== 200 || !file.exists || file.size !== item.bytes) throw new Error('Canvas size changed');
                const videoUri = await MediaAssetService.saveNewCanvasVideo(temporaryUri);
                await MediaAssetService.assignCanvasToTracks(item.tracks, videoUri);
                assigned += item.tracks.length;
                for (const track of item.tracks) report({ track, status: 'downloaded' });
            } catch (error) {
                console.warn('[OnlineCanvasService] Canvas download failed:', error);
                for (const track of item.tracks) report({ track, status: 'download_failed' });
            } finally {
                await MediaAssetService.cleanupTempSource(temporaryUri);
            }
        }
        return assigned;
    },
};
