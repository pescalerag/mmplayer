import React from 'react';
import type Track from '../database/models/Track';
import * as lookup from '../hooks/useLyricsLookup';
import { useSyncedLyrics } from '../hooks/useSyncedLyrics';
import { LyricsService } from '../services/LyricsService';
import { LyricsApiError } from '../services/lyricsRequests';

jest.mock('../services/LyricsService', () => ({ LyricsService: { fetchLyrics: jest.fn() } }));
jest.mock('../hooks/usePlaybackState', () => ({ usePlaybackState: () => ({ state: 'paused' }) }));
jest.mock('react-native-track-player', () => ({ State: { Playing: 'playing' } }));
jest.mock('../store/usePlayerStore', () => ({
    usePlayerStore: (selector: (state: object) => unknown) => selector({ isFetchingLyrics: false, playbackSpeed: 1 }),
}));

const track = (id: string, metadata = {}) => ({ id, ...metadata }) as Track;
const fetchLyrics = jest.mocked(LyricsService.fetchLyrics);
let cursor: number;
let state: unknown[];
let effect: React.EffectCallback;
let cleanup: void | (() => void);

function render(song: Track | null) {
    cursor = 0;
    return lookup.useLyricsLookup(song);
}

function commit(song: Track | null) {
    cleanup?.();
    render(song);
    cleanup = effect();
}

async function settle() {
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

beforeEach(() => {
    jest.clearAllMocks();
    state = [];
    cleanup = undefined;
    jest.spyOn(React, 'useState').mockImplementation((initial?: unknown): [unknown, React.Dispatch<unknown>] => {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], value => { state[index] = value; }];
    });
    jest.spyOn(React, 'useEffect').mockImplementation(callback => { effect = callback; });
});

afterEach(() => {
    cleanup?.();
    jest.restoreAllMocks();
});

it('exposes the automatic lookup error for its own track and clears it when lyrics are available', async () => {
    const song = track('first');
    const error = new LyricsApiError(503);
    fetchLyrics.mockRejectedValueOnce(error);
    commit(song);
    expect(render(song).isLoading).toBe(true);
    await settle();
    expect(render(song)).toEqual({ isLoading: false, searchError: error });
    expect(render(track('second')).searchError).toBeNull();
    expect(render(track(song.id, { lyricsLRC: 'Imported' })).searchError).toBeNull();
    expect(render(track(song.id, { lyricsFetchFailed: true })).searchError).toBeNull();
});

it('ignores a late failure after switching tracks and treats an empty result as a completed search', async () => {
    let fail!: (error: Error) => void;
    fetchLyrics.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; })).mockResolvedValueOnce(null);
    commit(track('previous'));
    const next = track('next');
    commit(next);
    fail(new LyricsApiError());
    await settle();
    expect(render(next)).toEqual({ isLoading: false, searchError: null });
});

it('skips a new lookup for cached or previously missing lyrics', () => {
    commit(null);
    commit(track('cached', { lyricsLRC: 'Local' }));
    commit(track('missing', { lyricsFetchFailed: true }));
    expect(fetchLyrics).not.toHaveBeenCalled();
});

it('passes the search error through to lyrics screens along with the loading state', () => {
    const searchError = new LyricsApiError();
    jest.spyOn(lookup, 'useLyricsLookup').mockReturnValue({ isLoading: false, searchError });
    jest.spyOn(React, 'useMemo').mockImplementation(factory => factory());
    jest.spyOn(React, 'useRef').mockImplementation(current => ({ current }));
    cursor = 0;
    expect(useSyncedLyrics(track('failed'))).toMatchObject({ isLoading: false, searchError });
});
