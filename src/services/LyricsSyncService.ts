import { foregroundLyricsRequests, LyricsApiError, persistLyricsLookup, requestLyrics } from './lyricsRequests';
import { Q } from '@nozbe/watermelondb';
import { database } from '../database';
import Track from '../database/models/Track';
import { useLyricsSyncStore } from '../store/useLyricsSyncStore';

const INITIAL_DELAY_MS = 200;
const BACKOFF_INCREMENT_MS = 2000;
const RECOVERY_DECREMENT_MS = 100;
const PREFETCH_LOOKAHEAD = 3;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type FetchResult = 'ok' | 'not_found' | 'rate_limited' | 'network_error';
const pending = new Map<string, Promise<FetchResult>>();
function fetchAndPersistLyrics(track: Track): Promise<FetchResult> {
    const existing = pending.get(track.id);
    if (existing) return existing;
    const request = fetchAndPersistLyricsOnce(track).finally(() => pending.delete(track.id));
    pending.set(track.id, request);
    return request;
}

async function fetchAndPersistLyricsOnce(track: Track): Promise<FetchResult> {
    try {
        const lyrics = await requestLyrics(track);
        await persistLyricsLookup(track, lyrics, true);
        return lyrics ? 'ok' : 'not_found';
    } catch (error) {
        return error instanceof LyricsApiError && error.status === 429 ? 'rate_limited' : 'network_error';
    }
}

export const LyricsSyncService = {

    async startMassiveFetch(): Promise<void> {
        const store = useLyricsSyncStore.getState();
        if (store.isSyncing) return;

        try {
            const tracksToFetch = await database
                .get<Track>('tracks')
                .query(
                    Q.where('lyrics_lrc', null),
                    Q.or(
                        Q.where('lyrics_fetch_failed', false),
                        Q.where('lyrics_fetch_failed', null)
                    )
                )
                .fetch();

            if (tracksToFetch.length === 0) return;

            store.startSync(tracksToFetch.length);

            let dynamicDelay = INITIAL_DELAY_MS;
            let i = 0;

            while (i < tracksToFetch.length) {
                if (!useLyricsSyncStore.getState().isSyncing) break;

                const track = tracksToFetch[i];
                const result = await fetchAndPersistLyrics(track);

                if (result === 'rate_limited') {
                    dynamicDelay += BACKOFF_INCREMENT_MS;
                    await sleep(dynamicDelay);
                    continue;
                }

                if (result === 'ok') {
                    dynamicDelay = Math.max(INITIAL_DELAY_MS, dynamicDelay - RECOVERY_DECREMENT_MS);
                }

                store.updateProgress(i + 1);
                await sleep(dynamicDelay);
                i++;
            }

        } catch (error) {
            console.error('[LyricsSyncService] Error crítico:', error);
        } finally {
            useLyricsSyncStore.getState().stopSync();
        }
    },

    async prefetchForQueue(currentIndex: number, queueIds: string[], shouldContinue: () => boolean = () => true): Promise<void> {
        const slice = queueIds.slice(currentIndex, currentIndex + PREFETCH_LOOKAHEAD);
        for (const rawId of slice) {
            if (!shouldContinue()) break;
            try {
                const cleanId = rawId.toString().split('-')[0];
                const tracks = database.get<Track>('tracks');
                const track = await tracks.find(String(rawId)).catch(() => tracks.find(cleanId));
                if (!track.lyricsLRC && !track.lyricsFetchFailed && !foregroundLyricsRequests.has(track.id)) {
                    const result = await fetchAndPersistLyrics(track);
                    if (result === 'rate_limited') break;
                }
            } catch { }
        }
    },

    cancelSync(): void {
        useLyricsSyncStore.getState().stopSync();
    },
};
