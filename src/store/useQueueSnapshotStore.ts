import { create } from 'zustand';
import TrackPlayer, { Event, Track } from 'react-native-track-player';

export const useQueueSnapshotStore = create<{
    queue: Track[];
    activeIndex: number;
    totalDuration: number;
    ready: boolean;
}>(() => ({ queue: [], activeIndex: -1, totalDuration: 0, ready: false }));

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

function updateDuration(previous: Track[], queue: Track[], total: number) {
    if (queue.length === 0) return 0;
    if (previous === queue) return total;
    let start = 0;
    let oldEnd = previous.length;
    let newEnd = queue.length;
    // A batch can be appended or inserted before the playing entry. Keep the
    // contribution of the unchanged prefix and suffix in either case.
    while (start < oldEnd && start < newEnd && previous[start].duration === queue[start].duration) start++;
    while (oldEnd > start && newEnd > start && previous[oldEnd - 1].duration === queue[newEnd - 1].duration) {
        oldEnd--;
        newEnd--;
    }
    return Math.max(0, total - sumDuration(previous, start, oldEnd) + sumDuration(queue, start, newEnd));
}

function publishQueue(queue: Track[], activeIndex: number) {
    const previous = useQueueSnapshotStore.getState();
    if (previous.ready && previous.queue === queue && previous.activeIndex === activeIndex) return;
    const totalDuration = previous.ready
        ? updateDuration(previous.queue, queue, previous.totalDuration)
        : sumDuration(queue, 0, queue.length);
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
        const index = trackId ? queue.findIndex(track => track.id === trackId) : -1;
        if (index >= 0) {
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
