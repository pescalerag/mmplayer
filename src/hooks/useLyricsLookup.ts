import { useEffect, useState } from 'react';
import type Track from '../database/models/Track';
import { LyricsService } from '../services/LyricsService';
import { usePlayerStore } from '../store/usePlayerStore';

export function useLyricsLookup(track: Track | null) {
    const [searchFailure, setSearchFailure] = useState<{ trackId: string; error: unknown } | null>(null);
    const [isLocalLoading, setIsLocalLoading] = useState(false);
    const isFetchingLyrics = usePlayerStore(state => state.isFetchingLyrics);

    useEffect(() => {
        if (!track || track.lyricsLRC || track.lyricsFetchFailed) {
            setIsLocalLoading(false);
            return;
        }

        let current = true;
        setIsLocalLoading(true);
        setSearchFailure(null);
        void LyricsService.fetchLyrics(track)
            .catch(error => {
                if (current) setSearchFailure({ trackId: track.id, error });
            })
            .finally(() => {
                if (current) setIsLocalLoading(false);
            });

        return () => { current = false; };
    }, [track, track?.lyricsLRC, track?.lyricsFetchFailed]);

    const searchError = searchFailure && searchFailure.trackId === track?.id && !track.lyricsLRC && !track.lyricsFetchFailed
        ? searchFailure.error : null;
    return { isLoading: isLocalLoading || isFetchingLyrics, searchError };
}
