const driveOrigin = 'https://www.googleapis.com/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';
const fields = 'id,name,mimeType,size,version,modifiedTime,resourceKey,capabilities(canListChildren,canDownload)';

export const driveId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,190}$/.test(value);

export interface DriveReference { id: string; resourceKey?: string | null }
interface DriveItem extends DriveReference {
  name: string;
  mimeType: string;
  size?: string;
  version?: string;
  modifiedTime?: string;
  capabilities?: { canListChildren?: boolean; canDownload?: boolean };
}

export function driveFolderLink(input: string) {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error('cloud.invalid_drive_url'); }
  const match = /^\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)\/?$/.exec(url.pathname);
  const id = match?.[1] ?? (url.pathname === '/open' ? url.searchParams.get('id') : null);
  const resourceKey = url.searchParams.get('resourcekey');
  if (url.origin !== 'https://drive.google.com' || url.username || url.password ||
      !driveId(id) || (resourceKey !== null && !driveId(resourceKey))) {
    throw new Error('cloud.invalid_drive_url');
  }
  return { id, resourceKey };
}

export function createDriveClient(folder: DriveReference, key: string, fetcher: typeof fetch) {
  function headers(refs: DriveReference[]): Record<string, string> {
    const keys = new Map(refs.filter(item => driveId(item.resourceKey)).map(item => [item.id, item.resourceKey]));
    const result: Record<string, string> = { 'X-Goog-Api-Key': key };
    if (keys.size) result['X-Goog-Drive-Resource-Keys'] = [...keys].map(([id, resourceKey]) => `${id}/${resourceKey}`).join(',');
    return result;
  }

  async function request(path: string, params: Record<string, string>, refs: DriveReference[]) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 15000);
    try {
      const response = await fetcher(`${driveOrigin}${path}?${new URLSearchParams(params)}`, {
        headers: { ...headers(refs), 'Cache-Control': 'no-cache' },
        signal: abort.signal, redirect: 'error',
      });
      if ([401, 403, 404].includes(response.status)) throw new Error('cloud.access_denied');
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

  async function root(): Promise<DriveItem> {
    const item = await request(`/${folder.id}`, { fields, supportsAllDrives: 'true' }, [folder]);
    if (item?.id !== folder.id || item.mimeType !== folderType || item.capabilities?.canListChildren === false) {
      throw new Error('cloud.access_denied');
    }
    return { ...item, resourceKey: folder.resourceKey ?? item.resourceKey };
  }

  async function* entries(top: DriveItem): AsyncGenerator<{ file: DriveItem; parent: DriveItem }> {
    const visited = new Set<string>();
    async function* walk(parent: DriveItem): AsyncGenerator<{ file: DriveItem; parent: DriveItem }> {
      if (visited.has(parent.id)) return;
      visited.add(parent.id);
      if (parent.capabilities?.canListChildren === false) throw new Error('cloud.access_denied');
      const tokens = new Set<string>();
      let pageToken: string | undefined;
      do {
        const params = {
          q: `'${parent.id}' in parents and trashed = false`,
          fields: `nextPageToken,incompleteSearch,files(${fields})`,
          pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
          ...(pageToken ? { pageToken } : {}),
        };
        const page = await request('', params, [top, parent]);
        if (page.incompleteSearch || !Array.isArray(page.files)) throw new Error('cloud.invalid_catalog');
        for (const file of page.files) {
          if (!driveId(file?.id) || typeof file.name !== 'string') throw new Error('cloud.invalid_catalog');
          if (file.mimeType === folderType) yield* walk(file);
          else yield { file, parent };
        }
        pageToken = page.nextPageToken;
        if (pageToken) {
          if (typeof pageToken !== 'string' || tokens.has(pageToken)) throw new Error('cloud.invalid_catalog');
          tokens.add(pageToken);
        }
      } while (pageToken);
    }
    yield* walk(top);
  }

  return {
    root, entries,
    media(top: DriveReference, parent: DriveReference, file: DriveReference) {
      return {
        url: `${driveOrigin}/${file.id}?alt=media&supportsAllDrives=true`,
        headers: headers([top, parent, file]),
      };
    },
  };
}
