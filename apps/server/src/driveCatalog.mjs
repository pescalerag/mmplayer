import { basename, extname } from "node:path";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { parseBuffer, parseStream } from "music-metadata";
import { buffer } from "node:stream/consumers";
import { audioTypes, digest, taggedCover, taggedTrack } from "./catalog.mjs";
import { createDriveClient, driveFolderLink as parseFolderLink } from "../../../packages/core/src/driveClient.ts";
import { readDriveMetadataRanges } from "../../../packages/core/src/driveMetadataRanges.ts";

export function driveFolderLink(link) {
  try { return parseFolderLink(link); } catch {
    throw new Error("Use a public Google Drive folder link");
  }
}

export async function createDriveCatalog({ folder, apiKey, fetcher = fetch, cachePath }, name, id) {
  const drive = createDriveClient(folder, apiKey, (url, options) => fetcher(new URL(url), options));
  const root = await drive.root();
  const library = { id, name: name?.trim() || root.name || "Google Drive" };
  let snapshot = { revision: "", tracks: [], files: new Map() };
  let scan;
  let savedTracks = new Map();
  if (cachePath) {
    try {
      const cache = JSON.parse(await readFile(cachePath, "utf8"));
      if (cache.version === 1 && cache.library === id && Array.isArray(cache.tracks)) {
        savedTracks = new Map(cache.tracks.map(track => [track.id, track]));
      }
    } catch {
      // The remote listing remains authoritative if a local cache is missing or unreadable.
    }
  }

  async function persist(tracks) {
    if (!cachePath) return;
    const temporary = `${cachePath}.${randomUUID()}.pending`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, library: id, tracks }), { flag: "wx", mode: 0o600 });
      await rename(temporary, cachePath);
    } catch {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  async function stream(entry, range, signal) {
    const { url, headers } = drive.media(root, entry.parent, entry.file);
    if (range) headers.Range = `bytes=${range.start}-${range.end}`;
    const timeout = signal && new AbortController();
    const timer = timeout && setTimeout(() => timeout.abort(), 15000);
    let response;
    try {
      response = await fetcher(new URL(url), {
        headers, redirect: "error",
        signal: timeout ? AbortSignal.any([timeout.signal, signal]) : AbortSignal.timeout(15000),
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Google Drive request failed (HTTP ${response.status}). Check the API key, permissions and quota.`);
    }
    const partial = range && `bytes ${range.start}-${range.end}/${entry.size}`;
    if (!response.body ||
        (partial && (response.status !== 206 || response.headers.get("content-range") !== partial)) ||
        (!partial && response.status !== 200)) {
      await response.body?.cancel();
      throw new Error("Google Drive returned an unexpected audio range");
    }
    return Readable.fromWeb(response.body);
  }

  async function tags(entry) {
    const signal = AbortSignal.timeout(15000);
    let transferFailed = false;
    try {
      const { prefix, legacyTag } = await readDriveMetadataRanges(entry.format,
        entry.size, async (start, end) => {
          try {
            const range = start === 0 && end === entry.size ? null : { start, end: end - 1 };
            const data = await buffer(await stream(entry, range, signal));
            if (data.length !== end - start) throw new Error("Invalid metadata range length");
            return data;
          } catch (error) {
            transferFailed = true;
            throw error;
          }
        });
      const metadata = entry.format === "m4a"
        ? await parseBuffer(prefix, { mimeType: entry.type })
        : await parseStream(Readable.from([prefix], { objectMode: false }),
          { mimeType: entry.type, size: entry.size - (legacyTag?.length ?? 0) },
          { skipPostHeaders: prefix.length !== entry.size });
      if (legacyTag) metadata.common = (await parseBuffer(legacyTag, { mimeType: entry.type })).common;
      return metadata;
    } catch (error) {
      if (transferFailed) throw error;
      // Tags outside the bounded prefix or invalid tags fall back to the file name.
      return undefined;
    }
  }

  async function index() {
    const files = new Map();
    async function add({ file, parent }) {
      const extension = extname(file.name);
      const format = extension.slice(1).toLowerCase();
      const type = audioTypes.get(`.${format}`);
      const size = Number(file.size);
      if (!type || !Number.isSafeInteger(size) || size <= 0 || file.capabilities?.canDownload === false) return;
      const trackId = digest(library.id, file.id);
      const revision = digest(file.version, file.modifiedTime, size);
      const entry = { file, parent, size, type, format };
      const previous = snapshot.files.get(trackId)?.track ?? savedTracks.get(trackId);
      const track = previous?.revision === revision && previous.folderId === parent.id && previous.folderName === parent.name
        ? previous : taggedTrack({
          id: trackId, revision, folderId: parent.id, folderName: parent.name,
          fallbackTitle: basename(file.name, extension),
        }, await tags(entry));
      files.set(trackId, { ...entry, track: { ...track, format } });
    }
    let pending = [];
    for await (const entry of drive.entries(root)) {
      pending.push(entry);
      if (pending.length === 4) {
        await Promise.all(pending.map(add));
        pending = [];
      }
    }
    await Promise.all(pending.map(add));
    const tracks = [...files.values()].map(entry => entry.track).sort((a, b) => a.id.localeCompare(b.id));
    const catalogRevision = digest(tracks);
    if (snapshot.revision !== catalogRevision) await persist(tracks);
    snapshot = { revision: catalogRevision, tracks, files };
    savedTracks.clear();
    return snapshot;
  }

  return {
    library,
    refresh() { return scan ??= index().finally(() => { scan = undefined; }); },
    current: () => snapshot,
    async openAudio(trackId) {
      const entry = snapshot.files.get(trackId);
      return entry ? {
        size: entry.size, type: entry.type,
        stream: (range, signal) => stream(entry, range, signal),
      } : null;
    },
    async cover(trackId) {
      const entry = snapshot.files.get(trackId);
      return entry?.track.coverId ? taggedCover(await tags(entry), entry.track.coverId) : null;
    },
  };
}
