import TrackPlayer, { Event, Track } from 'react-native-track-player';
import { QueueActionsService } from '../services/QueueActionsService';
import { usePlayerStore } from '../store/usePlayerStore';
import {
    beginQueueMutation, refreshQueueSnapshot, setQueueSnapshot, subscribeToQueueSnapshot, useQueueSnapshotStore,
} from '../store/useQueueSnapshotStore';

jest.mock('../store/usePlayerStore', () => ({
    usePlayerStore: { getState: jest.fn(), setState: jest.fn() },
}));
jest.mock('react-native-track-player', () => ({
    __esModule: true,
    Event: { PlaybackActiveTrackChanged: 'track-changed' },
    default: {
        getQueue: jest.fn(), getActiveTrackIndex: jest.fn(), addEventListener: jest.fn(),
        skip: jest.fn(), play: jest.fn(), remove: jest.fn(), add: jest.fn(), move: jest.fn(),
    },
}));

const settle = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
};

describe('QueueSheet responsiveness and reconciliation', () => {
    let nativeQueue: Track[];
    let activeId: string;
    let playerState: any;
    let listener: (event: any) => void;
    let removeListener: jest.Mock;
    let stop: (() => void) | undefined;

    const ids = () => useQueueSnapshotStore.getState().queue.map(track => track.id);
    const entry = (id: string) => useQueueSnapshotStore.getState().queue.find(track => track.id === id)!;

    beforeEach(() => {
        jest.clearAllMocks();
        nativeQueue = ['a', 'b', 'c', 'd'].map((id, index) => ({ id, title: id, url: id, isManual: id === 'b' || id === 'c', duration: 60 * (index + 1) }));
        activeId = 'a';
        playerState = {
            userQueueSize: 2,
            updateQueueStatus: jest.fn().mockResolvedValue(undefined),
            savePlaybackState: jest.fn().mockResolvedValue(undefined),
            cancelQueueLoading: jest.fn().mockResolvedValue(undefined),
            clearPlayer: jest.fn().mockImplementation(async () => { nativeQueue = []; }),
        };
        (usePlayerStore.getState as jest.Mock).mockReturnValue(playerState);
        (usePlayerStore.setState as jest.Mock).mockImplementation(update => {
            Object.assign(playerState, typeof update === 'function' ? update(playerState) : update);
        });
        (TrackPlayer.getQueue as jest.Mock).mockImplementation(async () => [...nativeQueue]);
        (TrackPlayer.getActiveTrackIndex as jest.Mock).mockImplementation(async () => nativeQueue.findIndex(track => track.id === activeId));
        (TrackPlayer.skip as jest.Mock).mockImplementation(async index => { activeId = nativeQueue[index].id; });
        (TrackPlayer.play as jest.Mock).mockResolvedValue(undefined);
        (TrackPlayer.remove as jest.Mock).mockImplementation(async indices => {
            const positions = Array.isArray(indices) ? indices : [indices];
            for (const index of [...positions].sort((a, b) => b - a)) nativeQueue.splice(index, 1);
        });
        (TrackPlayer.add as jest.Mock).mockImplementation(async (tracks, index) => { nativeQueue.splice(index, 0, ...tracks); });
        (TrackPlayer.move as jest.Mock).mockImplementation(async (from, to) => {
            const [track] = nativeQueue.splice(from, 1);
            nativeQueue.splice(to, 0, track);
        });
        removeListener = jest.fn();
        (TrackPlayer.addEventListener as jest.Mock).mockImplementation((_event, callback) => {
            listener = callback;
            return { remove: removeListener };
        });
        setQueueSnapshot([...nativeQueue], 0);
    });

    afterEach(async () => {
        await settle();
        stop?.();
        stop = undefined;
    });

    it('suppresses intermediate reset reads and publishes a replaced queue only once', async () => {
        stop = subscribeToQueueSnapshot();
        await settle();
        (TrackPlayer.getQueue as jest.Mock).mockClear();
        const published = jest.fn();
        const unsubscribe = useQueueSnapshotStore.subscribe(published);
        const finish = beginQueueMutation();
        listener({ track: undefined, index: undefined });
        listener({ track: { id: 'new' }, index: 0 });
        await refreshQueueSnapshot();
        expect(TrackPlayer.getQueue).not.toHaveBeenCalled();
        expect(published).not.toHaveBeenCalled();
        finish();
        const nextQueue = [{ id: 'new', url: 'new.mp3' }];
        setQueueSnapshot(nextQueue, 0);
        setQueueSnapshot(nextQueue, 0);
        expect(published).toHaveBeenCalledTimes(1);
        expect(ids()).toEqual(['new']);
        unsubscribe();
    });

    it('uses event data immediately and ignores an old initial read on reopening', async () => {
        let resolve!: (queue: Track[]) => void;
        (TrackPlayer.getQueue as jest.Mock).mockReturnValueOnce(new Promise(done => { resolve = done; }));
        stop = subscribeToQueueSnapshot();
        expect(useQueueSnapshotStore.getState().ready).toBe(true);
        listener({ type: Event.PlaybackActiveTrackChanged, track: nativeQueue[2], index: 2 });
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(2);
        resolve([...nativeQueue]);
        await settle();
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(2);
        expect(TrackPlayer.getQueue).toHaveBeenCalledTimes(1);
        stop();
        stop = undefined;
        expect(removeListener).toHaveBeenCalledTimes(1);
    });

    it('updates the upcoming duration immediately when playback advances or goes back', async () => {
        const duration = () => useQueueSnapshotStore.getState().totalDuration;
        stop = subscribeToQueueSnapshot();
        await settle();
        (TrackPlayer.getQueue as jest.Mock).mockClear();
        expect(duration()).toBe(540);

        listener({ track: nativeQueue[1], index: 1 });
        expect(duration()).toBe(420);
        listener({ track: nativeQueue[3], index: 3 });
        expect(duration()).toBe(0);

        // A shifted event index still identifies the entry by its unique ID.
        listener({ track: nativeQueue[1], index: 2 });
        expect(duration()).toBe(420);
        expect(TrackPlayer.getQueue).not.toHaveBeenCalled();
    });

    it('shows a selected song before the native skip or persistence finishes', async () => {
        let finishSkip!: () => void;
        (TrackPlayer.skip as jest.Mock).mockImplementationOnce(index => new Promise<void>(done => {
            finishSkip = () => { activeId = nativeQueue[index].id; done(); };
        }));
        playerState.updateQueueStatus.mockReturnValue(new Promise(() => {}));
        playerState.savePlaybackState.mockReturnValue(new Promise(() => {}));
        const first = QueueActionsService.play(entry('c'));
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(2);
        await settle();
        const second = QueueActionsService.play(entry('b'));
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(1);
        finishSkip();
        await Promise.all([first, second]);
        await settle();
        expect(activeId).toBe('b');
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(1);
    });

    it('does not overwrite an instant deletion with a stale bridge read', async () => {
        let resolveRead!: (queue: Track[]) => void;
        let finishRemove!: () => void;
        (TrackPlayer.getQueue as jest.Mock).mockReturnValueOnce(new Promise(done => { resolveRead = done; }));
        const oldRead = refreshQueueSnapshot();
        (TrackPlayer.remove as jest.Mock).mockImplementationOnce(index => new Promise<void>(done => {
            finishRemove = () => { nativeQueue.splice(index, 1); done(); };
        }));
        QueueActionsService.remove(entry('b'), true);
        expect(ids()).toEqual(['a', 'c', 'd']);
        expect(playerState.userQueueSize).toBe(1);
        resolveRead([...nativeQueue]);
        await oldRead;
        expect(ids()).toEqual(['a', 'c', 'd']);
        await settle();
        finishRemove();
        await settle();
        expect(ids()).toEqual(['a', 'c', 'd']);
    });

    it('serializes rapid deletions by identity and restores them instantly in original order', async () => {
        const b = QueueActionsService.remove(entry('b'), true)!;
        const c = QueueActionsService.remove(entry('c'), true)!;
        expect(ids()).toEqual(['a', 'd']);
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(240);
        const undo = QueueActionsService.undo([b, c]);
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(540);
        expect(playerState.userQueueSize).toBe(2);
        await undo;
        await settle();
        expect(nativeQueue.map(track => track.id)).toEqual(['a', 'b', 'c', 'd']);
        expect(TrackPlayer.remove).toHaveBeenNthCalledWith(1, 1);
        expect(TrackPlayer.remove).toHaveBeenNthCalledWith(2, 1);
        // One read per native edit plus one reconciliation, instead of rereading each undo entry.
        expect(TrackPlayer.getQueue).toHaveBeenCalledTimes(4);
        expect(playerState.savePlaybackState).toHaveBeenCalledTimes(1);
    });

    it('preserves the playing entry when undo inserts songs before it', async () => {
        const removed = QueueActionsService.remove(entry('b'), true)!;
        await QueueActionsService.play(entry('c'));
        await settle();
        const undo = QueueActionsService.undo([removed]);
        expect(useQueueSnapshotStore.getState().queue[useQueueSnapshotStore.getState().activeIndex].id).toBe('c');
        await undo;
        await settle();
        expect(activeId).toBe('c');
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(2);
    });

    it('reconciles a failed deletion without duplicating it when undo was already pressed', async () => {
        (TrackPlayer.remove as jest.Mock).mockRejectedValueOnce(new Error('Native removal failed'));
        const removed = QueueActionsService.remove(entry('b'), true)!;
        const undo = QueueActionsService.undo([removed]);
        await undo;
        await settle();
        expect(removed.failed).toBe(true);
        expect(TrackPlayer.add).not.toHaveBeenCalled();
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(playerState.userQueueSize).toBe(2);
    });

    it('restores the true queue and manual count after undo fails', async () => {
        const removed = QueueActionsService.remove(entry('b'), true)!;
        await settle();
        (TrackPlayer.add as jest.Mock).mockRejectedValueOnce(new Error('Native add failed'));
        await QueueActionsService.undo([removed]);
        await settle();
        expect(ids()).toEqual(['a', 'c', 'd']);
        expect(playerState.userQueueSize).toBe(1);
    });

    it('does not duplicate a restored queue entry on a repeated undo', async () => {
        const removed = QueueActionsService.remove(entry('b'), true)!;
        await QueueActionsService.undo([removed]);
        await settle();
        await QueueActionsService.undo([removed]);
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(TrackPlayer.add).toHaveBeenCalledTimes(1);
        expect(playerState.userQueueSize).toBe(2);
    });

    it('removes only the requested instance of a duplicated song', async () => {
        nativeQueue[1].id = 'song-instance1';
        nativeQueue[2].id = 'song-instance2';
        setQueueSnapshot([...nativeQueue], 0);
        QueueActionsService.remove(entry('song-instance2'), true);
        await settle();
        expect(ids()).toEqual(['a', 'song-instance1', 'd']);
    });

    it('keeps reorder targets correct after an earlier queued removal', async () => {
        QueueActionsService.remove(entry('b'), true);
        const d = entry('d');
        await QueueActionsService.move(d, entry('c'));
        await settle();
        expect(ids()).toEqual(['a', 'd', 'c']);
        expect(nativeQueue.map(track => track.id)).toEqual(['a', 'd', 'c']);
    });

    it('keeps the playing entry intact when playback advances before a drag finishes', async () => {
        const c = entry('c');
        activeId = 'c';
        setQueueSnapshot([...nativeQueue], 2);
        await QueueActionsService.move(c, entry('d'));
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(TrackPlayer.move).not.toHaveBeenCalled();

        const move = QueueActionsService.move(entry('d'), undefined);
        activeId = 'd';
        await move;
        await settle();
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
        expect(useQueueSnapshotStore.getState().activeIndex).toBe(3);
        expect(TrackPlayer.move).not.toHaveBeenCalled();
    });

    it('stops playback and publishes an empty queue immediately', async () => {
        const stopped = QueueActionsService.stop();
        expect(ids()).toEqual([]);
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(0);
        await stopped; await settle();
        expect(playerState.clearPlayer).toHaveBeenCalledTimes(1);
        expect(nativeQueue).toEqual([]);
    });

    it('adds duplicate entries and ignores invalid durations in an initialized or replaced queue', async () => {
        const song = { id: 'song', url: 'song', duration: 42.5 };
        nativeQueue = [song, { ...song, id: 'same-song' }, ...[undefined, -5, Infinity, NaN].map((duration, index) => ({
            id: `unknown-${index}`, url: 'unknown', duration,
        }))];
        activeId = 'song';
        useQueueSnapshotStore.setState({ ready: false });
        await refreshQueueSnapshot();
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(42.5);
        setQueueSnapshot(nativeQueue, -1);
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(85);
        setQueueSnapshot([{ ...song, duration: 20 }], 0);
        expect(useQueueSnapshotStore.getState().totalDuration).toBe(0);
    });

    it('ignores missing queue entries and refuses to remove the playing entry', async () => {
        const missing = { id: 'missing', url: 'missing' };
        await QueueActionsService.play(missing);
        expect(QueueActionsService.remove(missing, true)).toBeNull();
        expect(QueueActionsService.remove(entry('a'), true)).toBeNull();
        expect(TrackPlayer.skip).not.toHaveBeenCalled();
        const play = QueueActionsService.play(entry('b'));
        nativeQueue = nativeQueue.filter(track => track.id !== 'b');
        await play; await settle();
        expect(TrackPlayer.skip).not.toHaveBeenCalled();
        expect(ids()).toEqual(['a', 'c', 'd']);
    });

    it('restores manual counts when clearing fails and keeps the true native queue', async () => {
        (TrackPlayer.remove as jest.Mock).mockRejectedValueOnce(new Error('Native unavailable'));
        await expect(QueueActionsService.clear('manual')).rejects.toThrow('Native unavailable');
        await settle();
        expect(playerState.userQueueSize).toBe(2);
        expect(ids()).toEqual(['a', 'b', 'c', 'd']);
    });

    it('rolls back the undo count if reading the native queue fails', async () => {
        const removed = QueueActionsService.remove(entry('b'), true)!;
        await settle();
        (TrackPlayer.getQueue as jest.Mock).mockRejectedValueOnce(new Error('Native unavailable'));
        await expect(QueueActionsService.undo([removed])).rejects.toThrow('Native unavailable');
        await settle();
        expect(playerState.userQueueSize).toBe(1);
        expect(ids()).toEqual(['a', 'c', 'd']);
    });

    it('clears the manual or context section immediately while keeping the playing entry', async () => {
        const clearManual = QueueActionsService.clear('manual');
        expect(ids()).toEqual(['a', 'd']);
        expect(playerState.userQueueSize).toBe(0);
        await clearManual;
        await settle();
        const clearContext = QueueActionsService.clear('context');
        expect(ids()).toEqual(['a']);
        await clearContext;
        await settle();
        expect(playerState.cancelQueueLoading).toHaveBeenCalledTimes(1);
        expect(nativeQueue.map(track => track.id)).toEqual(['a']);
    });
});
