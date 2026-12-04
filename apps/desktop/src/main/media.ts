import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { parseByteRange } from "../../../../packages/core/src/byteRange";

export { parseByteRange };
export async function mediaResponse(
  request: Request,
  locate: (
    id: string,
    kind: "track" | "cover" | "asset",
  ) => Promise<string | null>,
  locateRemote?: (id: string) => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  if (
    !["GET", "HEAD"].includes(request.method) ||
    !["track", "cover", "asset"].includes(url.hostname)
  )
    return new Response(null, { status: 404 });
  let id: string;
  try {
    id = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (url.hostname === "asset") {
    const segments = id.split("/").filter(Boolean);
    if (
      segments.length === 0 ||
      segments.some(
        (seg) =>
          seg === "." || seg === ".." || !/^[\w.-]{1,200}$/.test(seg),
      )
    )
      return new Response(null, { status: 404 });
    id = segments.join("/");
  } else if (!/^[\w-]{1,200}$/.test(id)) {
    return new Response(null, { status: 404 });
  }
  const path = await locate(id, url.hostname as "track" | "cover" | "asset");
  if (!path) {
    if (url.hostname === "track" && locateRemote) return locateRemote(id);
    return new Response(null, { status: 404 });
  }
  try {
    const { size } = await stat(path);
    let range;
    try {
      range = parseByteRange(request.headers.get("range"), size);
    } catch {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      });
    }
    const types: Record<string, string> = {
      ".mp3": "audio/mpeg",
      ".flac": "audio/flac",
      ".ogg": "audio/ogg",
      ".opus": "audio/ogg",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".wav": "audio/wav",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".png": "image/png",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".bmp": "image/bmp",
      ".mp4": "video/mp4",
      ".m4v": "video/mp4",
      ".webm": "video/webm",
      ".mov": "video/quicktime",
      ".mkv": "video/x-matroska",
      ".3gp": "video/3gpp",
    };
    const headers: Record<string, string> = {
      "Access-Control-Allow-Origin": "mmplayer://app",
      "Accept-Ranges": "bytes",
      "Content-Type":
        types[extname(path).toLowerCase()] || "application/octet-stream",
      "Content-Length": String(range ? range.end - range.start + 1 : size),
    };
    if (range)
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
    const stream =
      request.method === "HEAD" || size === 0
        ? null
        : (Readable.toWeb(
            createReadStream(path, range || {}),
          ) as ReadableStream<Uint8Array>);
    return new Response(stream, { status: range ? 206 : 200, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}
