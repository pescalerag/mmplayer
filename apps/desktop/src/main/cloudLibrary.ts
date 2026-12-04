import { safeStorage } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createCloudConnections, type CloudCommand, type CloudCover, type CloudSource } from '../../../../packages/core/src/cloudLibrary';
import type { DriveMetadataReader } from '../../../../packages/core/src/driveSource';
import { replaceFile } from './atomicFile';

export function desktopCloudLibrary(directory: string) {
  const path = join(directory, 'cloud-connections.bin');
  let loaded: Promise<{ sources: CloudSource[]; tokens: Record<string, string> }> | undefined;
  const load = () => loaded ??= readFile(path).then(content => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('cloud.connection_failed');
    return JSON.parse(safeStorage.decryptString(content));
  }).catch(error => {
    if (error.code === 'ENOENT') return { sources: [], tokens: {} };
    throw error;
  });
  const readDriveMetadata: DriveMetadataReader = async (audio, extension, size, legacyTag) => {
    const { parseBuffer, parseStream, selectCover } = await import('music-metadata');
    const stream = Readable.from([audio], { objectMode: false });
    const mimeType = extension === 'mp3' ? 'audio/mpeg' : 'audio/flac';
    const { common, format } = extension === 'm4a'
      ? await parseBuffer(audio, { mimeType: 'audio/mp4' })
      : await parseStream(stream, { size: size - (legacyTag?.length ?? 0), mimeType },
        { skipPostHeaders: audio.byteLength !== size });
    const tags = legacyTag ? (await parseBuffer(legacyTag, { mimeType })).common : common;
    const image = selectCover(common.picture);
    const mime = image?.format;
    const cover: CloudCover | undefined = image && image.data.length && image.data.length <= 2 * 1024 * 1024 &&
      (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp')
      ? { id: createHash('sha256').update(mime).update(image.data).digest('hex'), type: mime,
        base64: Buffer.from(image.data).toString('base64') } : undefined;
    return {
      tags: {
        ...(tags.title ? { title: tags.title } : {}),
        artist: tags.artist ?? '', artists: tags.artists, albumArtist: tags.albumartist, album: tags.album ?? '',
        duration: format.duration ?? 0, year: tags.year, genre: tags.genre?.join('; '),
        trackNumber: tags.track.no ?? undefined, discNumber: tags.disk.no ?? undefined,
      },
      cover,
    };
  };
  const connections = createCloudConnections({
    read: async () => [...(await load()).sources],
    async write(sources) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('cloud.connection_failed');
      const state = await load();
      const pending = path + '.pending';
      await writeFile(pending, safeStorage.encryptString(JSON.stringify({ ...state, sources })));
      await replaceFile(pending, path);
      state.sources = sources;
    },
    getToken: async id => Object.hasOwn((await load()).tokens, id) ? (await load()).tokens[id] : null,
    async setToken(id, token) { (await load()).tokens[id] = token; },
    async deleteToken(id) { delete (await load()).tokens[id]; },
  }, fetch, readDriveMetadata);

  return {
    command(command: CloudCommand) {
      switch (command?.op) {
        case 'list': return connections.list();
        case 'add': return connections.add(command.url, command.token, command.provider);
        case 'page': return connections.page(command.id, command.cursor, command.revisions);
        case 'cover': return connections.cover(command.id, command.trackId);
        case 'disconnect': return connections.disconnect(command.id);
        case 'remove': return connections.disconnect(command.id, true);
        case 'probe': return connections.probe(command.id);
        default: throw new Error('cloud.invalid_catalog');
      }
    },
    async audio(request: Request, sourceId: string, trackId: string) {
      try {
        const media = await connections.media(sourceId, trackId);
        if (!media) return new Response(null, { status: 404 });
        const headers = new Headers(media.headers);
        const range = request.headers.get('range');
        if (range) headers.set('Range', range);
        const upstream = await fetch(media.url, {
          method: request.method, headers, signal: request.signal, redirect: 'error',
        });
        const output = new Headers({ 'Access-Control-Allow-Origin': 'mmplayer://app' });
        for (const name of ['accept-ranges', 'content-length', 'content-range', 'content-type']) {
          const value = upstream.headers.get(name);
          if (value) output.set(name, value);
        }
        return new Response(upstream.body, { status: upstream.status, headers: output });
      } catch {
        return new Response(null, { status: 502 });
      }
    },
  };
}
