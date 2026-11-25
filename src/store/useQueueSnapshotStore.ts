import { create } from 'zustand';
import TrackPlayer, { Event, Track } from 'react-native-track-player';

type QueueSnapshot = {
    queue: Track[];
    activeIndex: number;
    totalDuration: number;
    ready: boolean;
};

export const useQueueSnapshotStore = create<QueueSnapshot>(() => ({
    queue: [], activeIndex: -1, totalDuration: 0, ready: false,
}));

let readRevision = 0;
let pendingMutations = 0;

export function beginQueueSnapshotRead() {
    return ++readRevision;
}

function sumDuration(queue: Track[], start: number, end: number) {
    let seconds = 0;
    for (let index = start; index < end; index++) {
        const duration = queue[index].duration;
        if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) seconds += duration;
    }
    return seconds;
}

function updateDuration(previous: QueueSnapshot, queue: Track[], start: number) {
    if (start === queue.length) return 0;
    if (!previous.ready) return sumDuration(queue, start, queue.length);
    const { queue: oldQueue, totalDuration } = previous;
    let oldStart = Math.min(Math.max(0, previous.activeIndex + 1), oldQueue.length);
    if (oldQueue === queue) {
        const unchangedStart = Math.max(oldStart, start);
        return Math.max(0, totalDuration - sumDuration(queue, oldStart, unchangedStart) + sumDuration(queue, start, unchangedStart));
    }

    let oldEnd = oldQueue.length;
    let newEnd = queue.length;
    // Preserve the unchanged parts of the upcoming queue, even when a batch
    // inserted before the playing entry shifts its start.
    while (oldStart < oldEnd && start < newEnd && oldQueue[oldStart].duration === queue[start].duration) {
        oldStart++;
        start++;
    }
    while (oldEnd > oldStart && newEnd > start && oldQueue[oldEnd - 1].duration === queue[newEnd - 1].duration) {
        oldEnd--;
        newEnd--;
    }
    return Math.max(0, totalDuration - sumDuration(oldQueue, oldStart, oldEnd) + sumDuration(queue, start, newEnd));
}

function publishQueue(queue: Track[], activeIndex: number) {
    const previous = useQueueSnapshotStore.getState();
    if (previous.ready && previous.queue === queue && previous.activeIndex === activeIndex) return;
    const start = Math.min(Math.max(0, activeIndex + 1), queue.length);
    const totalDuration = updateDuration(previous, queue, start);
    useQueueSnapshotStore.setState({ queue, activeIndex, totalDuration, ready: true });
}

export function publishNativeQueue(queue: Track[], index: number | null | undefined, revision: number) {
    if (revision !== readRevision || pendingMutations > 0) return;
    publishQueue(queue, index ?? -1);
}

export function setQueueSnapshot(queue: Track[], activeIndex: number) {
    readRevision++;
    publishQueue(queue, activeIndex);
}

export function beginQueueMutation() {
    pendingMutations++;
    readRevision++;
    let finished = false;
    return () => {
        if (finished) return false;
        finished = true;
        pendingMutations--;
        return pendingMutations === 0;
    };
}

export async function refreshQueueSnapshot() {
    if (pendingMutations > 0) return;
    const revision = beginQueueSnapshotRead();
    const [queue, index] = await Promise.all([
        TrackPlayer.getQueue(), TrackPlayer.getActiveTrackIndex(),
    ]);
    publishNativeQueue(queue, index, revision);
}

export function subscribeToQueueSnapshot() {
    const listener = TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, event => {
        if (pendingMutations > 0) return;
        const { queue } = useQueueSnapshotStore.getState();
        const trackId = event.track?.id;
        let index = event.index ?? -1;
        if (trackId && queue[index]?.id !== trackId) {
            index = queue.findIndex(track => track.id === trackId);
        }
        if (trackId && index >= 0) {
            // The event already identifies the playing row; don't wait for a bridge or DB read.
            setQueueSnapshot(queue, index);
        } else {
            void refreshQueueSnapshot().catch(error => console.error('[Queue] Could not refresh:', error));
        }
    });
    void refreshQueueSnapshot().catch(error => console.error('[Queue] Could not initialize:', error));
    return () => {
        readRevision++;
        listener.remove();
    };
}
