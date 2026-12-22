import type { Database } from '@nozbe/watermelondb';
import type { CloudPage } from '../../core/src/cloudLibrary';
import { getRemoteRevisions, markMissingRemoteTracks, upsertRemoteTracks } from './remoteCatalog';
import type { RemoteCatalogTrack } from './remoteCatalog';

export interface CloudRefreshOptions {
  signal?: AbortSignal;
  onProgress?: (count: number) => void;
}

export function createCloudRefresh(database: Database, page: (id: string, cursor: string | null, revisions?: Readonly<Record<string, string>>) => Promise<CloudPage>,
    prepareTracks?: (id: string, tracks: CloudPage['tracks']) => Promise<RemoteCatalogTrack[]>) {
  const running = new Map<string, Promise<number>>();
  return (id: string, reuseMetadata = false, options: CloudRefreshOptions = {}) => {
    const active = running.get(id);
    if (active) return active;
    const task = (async () => {
      const seen = new Set<string>();
      const cursors = new Set<string | null>();
      let cursor: string | null = null;
      let retried = false;
      const checkCancelled = () => {
        if (options.signal?.aborted) throw new Error('cloud.refresh_cancelled');
      };
      do {
        checkCancelled();
        if (cursors.has(cursor)) throw new Error('cloud.invalid_catalog');
        cursors.add(cursor);
        const revisions: Readonly<Record<string, string>> | undefined =
          cursor === null && reuseMetadata ? await getRemoteRevisions(database, id) : undefined;
        const result: CloudPage | null = await page(id, cursor, revisions).catch((error: unknown) => {
          checkCancelled();
          if (cursor === null || retried || !(error instanceof Error) || error.message !== 'cloud.catalog_changed') throw error;
          return null;
        });
        if (!result) {
          retried = true;
          cursor = null;
          cursors.clear();
          seen.clear();
          options.onProgress?.(0);
          continue;
        }
        checkCancelled();
        const tracks = prepareTracks ? await prepareTracks(id, result.tracks) : result.tracks;
        checkCancelled();
        await upsertRemoteTracks(database, id, tracks);
        for (const track of result.tracks) seen.add(track.id);
        options.onProgress?.(seen.size);
        cursor = result.nextCursor;
        if (cursor === null) break;
      } while (true);
      checkCancelled();
      await markMissingRemoteTracks(database, id, seen);
      return seen.size;
    })().finally(() => running.delete(id));
    running.set(id, task);
    return task;
  };
}
