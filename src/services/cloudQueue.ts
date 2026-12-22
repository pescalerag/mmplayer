import type { Track } from 'react-native-track-player';
import type { QueueSession } from '../store/useMultipleQueuesStore';

interface CloudReference { sourceId: string; trackId: string; uri: string }
type CloudQueueTrack = Track & { cloudReference?: CloudReference };
type ResolveMedia = (sourceId: string, trackId: string) => Promise<{ url: string; headers: Record<string, string> } | null>;

export async function hydrateCloudTrack(track: CloudQueueTrack, resolve: ResolveMedia): Promise<Track> {
  const reference = track.cloudReference;
  if (!reference) return track;
  const media = await resolve(reference.sourceId, reference.trackId).catch(() => null);
  return media ? { ...track, ...media } : persistableTrack(track);
}

function persistableTrack(track: CloudQueueTrack): CloudQueueTrack {
  if (!track.cloudReference) return track;
  const copy = { ...track, url: track.cloudReference.uri };
  delete copy.headers;
  return copy;
}

export function serializeQueueSession(session: QueueSession | null): string {
  if (!session) return 'null';
  return JSON.stringify({
    ...session,
    queue: session.queue.map(persistableTrack),
    shuffleOriginalQueue: session.shuffleOriginalQueue?.map(persistableTrack),
  });
}
