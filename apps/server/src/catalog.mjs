import { createHash } from "node:crypto";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { parseFile, parseStream, selectCover } from "music-metadata";
import { Buffer } from "node:buffer";

export const audioTypes = new Map([
  [".mp3", "audio/mpeg"],
  [".flac", "audio/flac"],
  [".m4a", "audio/mp4"],
]);

export function digest(...parts) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function belongsTo(root, path) {
  const name = relative(root, path);
  return name !== ".." && !name.startsWith(`..${sep}`) && !isAbsolute(name);
}

async function* walk(root, directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const resolved = await realpath(path);
      if (resolved === path && belongsTo(root, resolved)) yield* walk(root, resolved);
    } else if (entry.isFile() && audioTypes.has(extname(path).toLowerCase())) {
      yield path;
    }
  }
}

function fileIdentity(info) {
  return `${info.dev}:${info.ino}`;
}

function revision(info) {
  return digest(String(info.size), String(info.mtimeNs), String(info.ctimeNs));
}

function albumPicture(tags) {
  const picture = selectCover(tags?.picture?.filter(item =>
    ["image/jpeg", "image/png", "image/webp"].includes(item.format) &&
    item.data.length > 0 && item.data.length <= 2 * 1024 * 1024));
  if (!picture) return null;
  const id = createHash("sha256").update(picture.format).update(picture.data).digest("hex");
  return { id, picture };
}

async function readTrack(path, root, id, info) {
  const format = extname(path);
  const folder = dirname(path);
  let metadata;
  try {
    metadata = await parseFile(path, { duration: true });
  } catch {
    // An unreadable tag block does not make an otherwise playable track disappear.
  }
  return taggedTrack({
    id,
    fallbackTitle: basename(path, format),
    folderId: digest(relative(root, folder)),
    folderName: basename(folder),
    format: format.slice(1).toLowerCase(),
    revision: revision(info),
  }, metadata);
}

export function taggedTrack({ fallbackTitle, ...entry }, metadata) {
  const tags = metadata?.common;
  return {
    ...entry,
    title: tags?.title || fallbackTitle,
    artist: tags?.artist || tags?.artists?.[0] || "",
    artists: tags?.artists?.filter(name => name.trim()) || [],
    albumArtist: tags?.albumartist || "",
    album: tags?.album || "",
    duration: metadata?.format.duration || 0,
    genre: tags?.genre?.join("; ") || null,
    year: tags?.year || null,
    trackNumber: tags?.track?.no ?? null,
    discNumber: tags?.disk?.no ?? null,
    coverId: albumPicture(tags)?.id ?? null,
  };
}

export function taggedCover(metadata, coverId) {
  const result = albumPicture(metadata?.common);
  return result?.id === coverId && result
    ? { id: coverId, type: result.picture.format, base64: Buffer.from(result.picture.data).toString("base64") }
    : null;
}

export async function createCatalog(directory, name, id) {
  const root = await realpath(directory);
  if (!(await stat(root)).isDirectory()) throw new Error("Music root must be a directory");
  const library = { id, name: name?.trim() || basename(root) || "MMPlayer" };
  let snapshot = { revision: "", tracks: [], files: new Map() };
  let scan;

  async function index() {
    const files = new Map();
    const tracks = [];
    const paths = [];
    for await (const path of walk(root, root)) paths.push(path);
    paths.sort();
    for (const path of paths) {
      const resolved = await realpath(path);
      if (resolved !== path || !belongsTo(root, resolved)) continue;
      const info = await stat(resolved, { bigint: true });
      if (!info.isFile()) continue;
      const identity = fileIdentity(info);
      const primaryId = info.ino ? digest(library.id, identity) : digest(library.id, relative(root, path));
      const id = files.has(primaryId) ? digest(primaryId, relative(root, path)) : primaryId;
      const previous = snapshot.files.get(id);
      const track = previous?.path === path && previous.track.revision === revision(info)
        ? previous.track
        : await readTrack(path, root, id, info);
      tracks.push(track);
      files.set(id, { path, identity, track });
    }
    tracks.sort((a, b) => a.id.localeCompare(b.id));
    snapshot = { revision: digest(tracks), tracks, files };
    return snapshot;
  }

  function refresh() {
    scan ??= index().finally(() => { scan = undefined; });
    return scan;
  }

  async function openAudio(id) {
    const entry = snapshot.files.get(id);
    if (!entry) return null;
    const type = audioTypes.get(extname(entry.path).toLowerCase());
    let handle;
    try {
      const resolved = await realpath(entry.path);
      if (resolved !== entry.path || !belongsTo(root, resolved)) return null;
      handle = await open(resolved, "r");
      const info = await handle.stat({ bigint: true });
      if (info.isFile() && fileIdentity(info) === entry.identity && revision(info) === entry.track.revision) {
        return {
          size: Number(info.size), type,
          async stream(range) { return handle.createReadStream(range ?? {}); },
          close: () => handle.close(),
          metadataStream: () => handle.createReadStream({ autoClose: false }),
        };
      }
    } catch {
      // The indexed path may have disappeared or changed permissions.
    }
    await handle?.close();
    return null;
  }

  async function cover(trackId) {
    const coverId = snapshot.files.get(trackId)?.track.coverId;
    if (!coverId) return null;
    const audio = await openAudio(trackId);
    if (!audio) return null;
    const stream = audio.metadataStream();
    try {
      const metadata = await parseStream(stream, audio.type);
      return taggedCover(metadata, coverId);
    } finally {
      stream.destroy();
      await audio.close();
    }
  }

  return { library, refresh, current: () => snapshot, openAudio, cover };
}
