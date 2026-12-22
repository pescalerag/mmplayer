import { create } from 'zustand';

export const useCloudAvailability = create<Record<string, boolean>>(() => ({}));

export function setCloudAvailable(id: string, available: boolean) {
    if (useCloudAvailability.getState()[id] !== available) {
        useCloudAvailability.setState({ [id]: available });
    }
}

type PlayableTrack = { sourceId?: string | null; remoteUnavailable?: boolean | null };

export function isCloudTrackPlayable(track: PlayableTrack) {
    return !track.sourceId || (!track.remoteUnavailable && useCloudAvailability.getState()[track.sourceId] !== false);
}

export function filterCloudQueue<T extends PlayableTrack>(tracks: T[], index: number, instances?: string[]) {
    if (!tracks.some(track => !isCloudTrackPlayable(track))) return { tracks, index, instances };
    if (tracks[index] && !isCloudTrackPlayable(tracks[index])) return null;
    return {
        tracks: tracks.filter(isCloudTrackPlayable),
        index: tracks.slice(0, index).filter(isCloudTrackPlayable).length,
        instances: instances?.filter((_, position) => isCloudTrackPlayable(tracks[position])),
    };
}
