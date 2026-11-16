import { database } from '../database';
import type Artist from '../database/models/Artist';
import type Track from '../database/models/Track';

export const foregroundLyricsRequests = new Map<string, Promise<string | null>>();

export class LyricsApiError extends Error {
    constructor(readonly status?: number, cause?: unknown) {
        super('Lyrics API request failed', { cause });
    }
}

async function resolveArtistName(track: Track): Promise<string> {
    try {
        const collaborators = await track.queryCollaborators.fetch() as Artist[];
        if (collaborators.length > 0) return collaborators[0].name;
        const artist = await (track.artist?.fetch?.() ?? track.artist);
        return artist?.name ?? '';
    } catch {
        return '';
    }
}

export async function requestLyrics(track: Track): Promise<string | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const title = encodeURIComponent(track.title);
        const artist = encodeURIComponent(await resolveArtistName(track));
        const response = await fetch(`https://lrclib.net/api/get?track_name=${title}&artist_name=${artist}`, {
            headers: { 'User-Agent': 'MMPlayer V3.0.0 (https://github.com/pescalerag/mmplayer)' },
            signal: controller.signal,
        });

        if (response.status === 404) return null;
        if (!response.ok) throw new LyricsApiError(response.status);

        const data = await response.json();
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new LyricsApiError();
        const { syncedLyrics, plainLyrics } = data;
        if (typeof syncedLyrics === 'string' && syncedLyrics.trim()) return syncedLyrics;
        return typeof plainLyrics === 'string' && plainLyrics.trim() ? plainLyrics : null;
    } catch (error) {
        if (error instanceof LyricsApiError) throw error;
        throw new LyricsApiError(undefined, error);
    } finally {
        clearTimeout(timeout);
    }
}

export async function persistLyricsLookup(track: Track, lyrics: string | null, onlyIfMissing: boolean) {
    await database.write(async () => {
        if (onlyIfMissing && (track.lyricsLRC || track.lyricsFetchFailed)) return;
        await track.update(row => {
            if (lyrics) row.lyricsLRC = lyrics;
            row.lyricsFetchFailed = lyrics === null;
        });
    });
}
