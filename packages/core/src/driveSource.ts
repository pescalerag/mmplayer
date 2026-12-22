import { createDriveClient, driveFolderLink } from './driveClient.ts';
import { readDriveMetadataRanges, type DriveAudioFormat } from './driveMetadataRanges.ts';
import type { CloudCover, CloudTrack } from './cloudLibrary';

type Media = { url: string; headers: Record<string, string> };
export type DriveMetadataReader = (audio: Uint8Array, extension: DriveAudioFormat, size: number, legacyTag?: Uint8Array) =>
  Promise<{ tags: Partial<CloudTrack>; cover?: CloudCover }>;

export function createDriveSource(url: string, key: string, fetcher: typeof fetch, readMetadata?: DriveMetadataReader) {
  const folder = driveFolderLink(url);
  const client = createDriveClient(folder, key, fetcher);
  type Top = Awaited<ReturnType<typeof client.root>>;
  type Item = { track: CloudTrack; size: number; extension: DriveAudioFormat; file: Top; parent: Top };
  let snapshot: { root: Top; items: Map<string, Item> } | undefined;
  let pending: Promise<NonNullable<typeof snapshot>> | undefined;
  const metadata = new Map<string, { revision?: string; tags: Partial<CloudTrack> }>();
  let covers = new Map<string, CloudCover>();
  let knownRevisions: Readonly<Record<string, string>> = {};

  async function index() {
    const root = await client.root();
    const items = new Map<string, Item>();
    for await (const { file, parent } of client.entries(root)) {
      const match = /\.(mp3|flac|m4a)$/i.exec(file.name);
      const size = Number(file.size);
      if (!match || !Number.isSafeInteger(size) || size <= 0 || file.capabilities?.canDownload === false) continue;
      const extension = match[1].toLowerCase() as Item['extension'];
      const track = {
        id: file.id, title: file.name.slice(0, -match[0].length), artist: '', album: '', duration: 0,
        folderId: parent.id, folderName: parent.name, format: extension, revision: `${file.version ?? file.modifiedTime ?? ''}:${size}`,
      };
      items.set(file.id, { track, size, extension, file, parent });
    }
    for (const id of metadata.keys()) {
      if (!items.has(id)) metadata.delete(id);
    }
    const ordered = new Map([...items].sort(([a], [b]) => a.localeCompare(b)));
    return snapshot = { root, items: ordered };
  }

  function load(refresh = false) {
    if (pending) return pending;
    if (snapshot && !refresh) return Promise.resolve(snapshot);
    return pending = index().finally(() => { pending = undefined; });
  }

  async function enrich(item: Item, media: Media, pictures: Map<string, CloudCover>, recheck = false): Promise<CloudTrack> {
    if (!readMetadata) return item.track;
    if (!recheck && Object.hasOwn(knownRevisions, item.track.id) && knownRevisions[item.track.id] === item.track.revision) {
      return { ...item.track, metadataStatus: 'unchanged' };
    }
    const existing = metadata.get(item.track.id);
    if (!recheck && existing && existing.revision === item.track.revision) {
      return { ...item.track, ...existing.tags };
    }
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 12000);
    try {
      const { prefix, legacyTag } = await readDriveMetadataRanges(item.extension, item.size, async (start, end) => {
        const partial = start !== 0 || end !== item.size;
        const range = `bytes=${start}-${end - 1}`;
        const response = await fetcher(media.url, {
          headers: { ...media.headers, ...(partial ? { Range: range } : {}) },
          signal: abort.signal, redirect: 'error',
        });
        if (response.status !== (partial ? 206 : 200) ||
            (partial && response.headers.get('content-range') !== `bytes ${start}-${end - 1}/${item.size}`)) {
          throw new Error('Unexpected Drive metadata range');
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length !== end - start) throw new Error('Unexpected Drive metadata length');
        return bytes;
      });
      const parsed = await readMetadata(prefix, item.extension, item.size, legacyTag);
      const tags = { ...parsed.tags, coverId: parsed.cover?.id };
      if (parsed.cover) pictures.set(item.track.id, parsed.cover);
      metadata.set(item.track.id, { revision: item.track.revision, tags });
      return { ...item.track, ...tags };
    } catch {
      return { ...item.track, metadataStatus: 'pending' };
    } finally {
      clearTimeout(timer);
      abort.abort();
    }
  }

  return {
    async info() {
      const root = await client.root();
      return { id: `drive-${folder.id}`, name: root.name || 'Google Drive' };
    },
    async page(cursor: string | null, revisions?: Readonly<Record<string, string>>) {
      const offset = cursor === null ? 0 : Number(cursor);
      if (!Number.isSafeInteger(offset) || offset < 0 || (cursor !== null && !snapshot)) throw new Error('cloud.invalid_catalog');
      const { root, items } = cursor === null ? await load(true) : snapshot!;
      if (cursor === null) knownRevisions = revisions ?? {};
      const selected = [...items.values()].slice(offset, offset + 8);
      const pictures = new Map<string, CloudCover>();
      const tracks: CloudTrack[] = [];
      for (let index = 0; index < selected.length; index += 4) {
        tracks.push(...await Promise.all(selected.slice(index, index + 4).map(item =>
          enrich(item, client.media(root, item.parent, item.file), pictures))));
      }
      covers = pictures;
      const next = offset + selected.length;
      return { tracks, nextCursor: next < items.size ? String(next) : null };
    },
    async cover(trackId: string) {
      const cached = covers.get(trackId);
      if (cached) return cached;
      const item = snapshot?.items.get(trackId);
      if (!snapshot || !item || !metadata.get(trackId)?.tags.coverId) return null;
      await enrich(item, client.media(snapshot.root, item.parent, item.file), covers, true);
      return covers.get(trackId) ?? null;
    },
    async media(trackId: string) {
      const { root, items } = await load();
      const item = items.get(trackId);
      return item ? client.media(root, item.parent, item.file) : null;
    },
  };
}
