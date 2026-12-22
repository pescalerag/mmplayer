import { createDriveSource, type DriveMetadataReader } from './driveSource.ts';

export type CloudProvider = 'server' | 'drive';

export interface CloudSource {
  id: string;
  label: string;
  url: string;
  connected: boolean;
  provider?: CloudProvider;
}

export interface CloudTrack {
  id: string;
  title: string;
  artist: string;
  artists?: string[];
  albumArtist?: string;
  album: string;
  duration: number;
  folderId?: string;
  folderName?: string;
  format?: 'mp3' | 'flac' | 'm4a';
  revision?: string;
  genre?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  coverId?: string;
  metadataStatus?: 'unchanged' | 'pending';
}

export interface CloudCover { id: string; type: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }

export type CloudCommand =
  | { op: 'list' }
  | { op: 'add'; url: string; token: string; provider?: CloudProvider }
  | { op: 'disconnect'; id: string }
  | { op: 'remove' | 'probe'; id: string }
  | { op: 'page'; id: string; cursor: string | null; revisions?: Readonly<Record<string, string>> }
  | { op: 'cover'; id: string; trackId: string };

export interface CloudPage {
  tracks: CloudTrack[];
  nextCursor: string | null;
}

export interface CloudConnectionStorage {
  read(): Promise<CloudSource[]>;
  write(sources: CloudSource[]): Promise<void>;
  getToken(id: string): Promise<string | null>;
  setToken(id: string, token: string): Promise<void>;
  deleteToken(id: string): Promise<void>;
}

export function normalizeCloudUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error('cloud.invalid_url');
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('cloud.invalid_url');
  }
  return url.href.replace(/\/+$/, '');
}

const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,200}$/.test(value);
const coverIdentifier = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);

const positiveInteger = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;

function parsePage(data: CloudPage): CloudPage {
  if (!Array.isArray(data?.tracks) || data.tracks.length > 200 ||
      (data.nextCursor !== null && (typeof data.nextCursor !== 'string' || data.nextCursor.length > 1024))) {
    throw new Error('cloud.invalid_catalog');
  }
  const tracks = data.tracks.map(track => {
    if (!identifier(track?.id) || typeof track.title !== 'string' ||
        typeof track.album !== 'string' || typeof track.artist !== 'string' ||
        !Number.isFinite(track.duration) || track.duration < 0) {
      throw new Error('cloud.invalid_catalog');
    }
    return {
      id: track.id, title: track.title, album: track.album, artist: track.artist, duration: track.duration,
      artists: Array.isArray(track.artists) ? track.artists.filter(name => typeof name === 'string' && name.trim()).slice(0, 25) : undefined,
      albumArtist: typeof track.albumArtist === 'string' ? track.albumArtist : undefined,
      folderId: identifier(track.folderId) ? track.folderId : undefined,
      ...(typeof track.folderName === 'string' ? { folderName: track.folderName } : {}),
      ...(track.format === 'mp3' || track.format === 'flac' || track.format === 'm4a' ? { format: track.format } : {}),
      revision: typeof track.revision === 'string' ? track.revision.slice(0, 200) : undefined,
      genre: typeof track.genre === 'string' ? track.genre : undefined,
      year: positiveInteger(track.year),
      trackNumber: positiveInteger(track.trackNumber),
      discNumber: positiveInteger(track.discNumber),
      coverId: coverIdentifier(track.coverId) ? track.coverId : undefined,
    };
  });
  return { tracks, nextCursor: data.nextCursor };
}

async function catalogRequest(url: string, token: string, fetcher: typeof fetch) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    const response = await fetcher(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: abort.signal,
      redirect: 'error',
    });
    if (response.status === 401 || response.status === 403) throw new Error('cloud.access_denied');
    if (response.status === 409) throw new Error('cloud.catalog_changed');
    if (response.status === 429) throw new Error('cloud.rate_limited');
    if (!response.ok) throw new Error('cloud.server_error');
    return await response.json();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('cloud.')) throw error;
    throw new Error('cloud.connection_failed');
  } finally {
    clearTimeout(timer);
  }
}

export function createCloudConnections(storage: CloudConnectionStorage, fetcher = fetch, readDriveMetadata?: DriveMetadataReader) {
  let changes: Promise<unknown> = Promise.resolve();
  const tokens = new Map<string, Promise<string | null>>();
  const drives = new Map<string, ReturnType<typeof createDriveSource>>();

  function drive(source: CloudSource, token: string) {
    let client = drives.get(source.id);
    if (!client) {
      client = createDriveSource(source.url, token, fetcher, readDriveMetadata);
      drives.set(source.id, client);
    }
    return client;
  }

  function change<T>(operation: () => Promise<T>) {
    const result = changes.then(operation);
    changes = result.catch(() => {});
    return result;
  }

  async function connection(id: string) {
    const source = (await storage.read()).find(item => item.id === id && item.connected);
    if (!source) return null;
    let pending = tokens.get(id);
    if (!pending) {
      pending = storage.getToken(id).catch(error => {
        tokens.delete(id);
        throw error;
      });
      tokens.set(id, pending);
    }
    const token = await pending;
    return token ? { source, token } : null;
  }

  return {
    list: storage.read,
    async add(input: string, credential: string, provider: CloudProvider = 'server') {
      const url = provider === 'drive' ? input.trim() : normalizeCloudUrl(input);
      const token = typeof credential === 'string' ? credential.trim() : '';
      if (!/^[\x21-\x7e]{1,2048}$/.test(token)) throw new Error('cloud.invalid_token');
      const client = provider === 'drive' ? createDriveSource(url, token, fetcher, readDriveMetadata) : undefined;
      const info = client ? await client.info() : await catalogRequest(`${url}/v1/library`, token, fetcher);
      if (!identifier(info?.id) || typeof info.name !== 'string' || !info.name.trim()) {
        throw new Error('cloud.invalid_catalog');
      }
      return change(async () => {
        const source: CloudSource = { id: info.id, label: info.name.slice(0, 120), url, connected: true,
          ...(client ? { provider: 'drive' } : {}) };
        const sources = await storage.read();
        const index = sources.findIndex(item => item.id === source.id);
        if (index === -1) sources.push(source);
        else sources[index] = source;
        await storage.setToken(source.id, token);
        tokens.set(source.id, Promise.resolve(token));
        await storage.write(sources);
        if (client) drives.set(source.id, client);
        return source;
      });
    },
    disconnect(id: string, remove = false) {
      return change(async () => {
        if (!identifier(id)) throw new Error('cloud.invalid_catalog');
        const sources = (await storage.read()).flatMap(source =>
          source.id !== id ? [source] : remove ? [] : [{ ...source, connected: false }]);
        await storage.deleteToken(id);
        tokens.delete(id);
        drives.delete(id);
        await storage.write(sources);
      });
    },
    async probe(id: string) {
      const active = await connection(id);
      if (!active) return false;
      try {
        const info = active.source.provider === 'drive'
          ? await drive(active.source, active.token).info()
          : await catalogRequest(`${active.source.url}/v1/library`, active.token, fetcher);
        return info?.id === id;
      } catch {
        return false;
      }
    },
    async page(id: string, cursor: string | null, revisions?: Readonly<Record<string, string>>) {
      const active = await connection(id);
      if (!active) throw new Error('cloud.access_denied');
      if (active.source.provider === 'drive') return drive(active.source, active.token).page(cursor, revisions);
      const query = cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;
      return parsePage(await catalogRequest(`${active.source.url}/v1/tracks${query}`, active.token, fetcher));
    },
    async cover(id: string, trackId: string): Promise<CloudCover | null> {
      const active = await connection(id);
      if (!active || !identifier(trackId)) return null;
      if (active.source.provider === 'drive') return drive(active.source, active.token).cover(trackId);
      try {
        const image = await catalogRequest(`${active.source.url}/v1/tracks/${trackId}/cover`, active.token, fetcher);
        if (!coverIdentifier(image?.id) || !['image/jpeg', 'image/png', 'image/webp'].includes(image.type) ||
            typeof image.base64 !== 'string' || image.base64.length > 2796204 ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)) return null;
        return { id: image.id, type: image.type, base64: image.base64 };
      } catch {
        return null;
      }
    },
    async media(id: string, trackId: string) {
      const active = await connection(id);
      if (!active || !identifier(trackId)) return null;
      if (active.source.provider === 'drive') return drive(active.source, active.token).media(trackId);
      return {
        url: `${active.source.url}/v1/tracks/${trackId}/audio`,
        headers: { Authorization: `Bearer ${active.token}` },
      };
    },
  };
}
