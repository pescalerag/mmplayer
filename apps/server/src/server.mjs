import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer as httpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { pipeline } from "node:stream/promises";
import { parseByteRange } from "../../../packages/core/src/byteRange.ts";
import { createCatalog } from "./catalog.mjs";
import { createDriveCatalog } from "./driveCatalog.mjs";

function hash(value) {
  return createHash("sha256").update(value).digest();
}

function json(response, status, body, headers = {}) {
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(JSON.stringify(body));
}

async function serveAudio(request, response, catalog, id) {
  const audio = await catalog.openAudio(id);
  if (!audio) return json(response, 404, { error: "track_unavailable" });
  const { size, type } = audio;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  response.once("close", cancel);
  try {
    let range;
    try {
      range = parseByteRange(request.headers.range ?? null, size);
    } catch {
      response.writeHead(416, { "Content-Range": `bytes */${size}` });
      response.end();
      return;
    }
    const headers = {
      "Accept-Ranges": "bytes",
      "Content-Type": type,
      "Content-Length": String(range ? range.end - range.start + 1 : size),
    };
    if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
    if (request.method === "HEAD" || size === 0) {
      response.writeHead(range ? 206 : 200, headers);
      response.end();
      return;
    }
    const stream = await audio.stream(range, controller.signal);
    response.writeHead(range ? 206 : 200, headers);
    await pipeline(stream, response, { signal: controller.signal });
  } finally {
    response.off("close", cancel);
    await audio.close?.();
  }
}

async function serveTracks(response, catalog, params) {
  const limit = Number(params.get("limit") ?? "200");
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    return json(response, 400, { error: "invalid_limit" });
  }
  const cursor = params.get("cursor");
  if (cursor !== null && !/^[a-f0-9]{64}\.[1-9]\d{0,14}$/.test(cursor)) {
    return json(response, 400, { error: "invalid_cursor" });
  }
  const snapshot = cursor === null ? await catalog.refresh() : catalog.current();
  const [revision, offset] = cursor?.split(".") ?? [snapshot.revision, "0"];
  if (revision !== snapshot.revision || (cursor !== null && Number(offset) >= snapshot.tracks.length)) {
    return json(response, 409, { error: "catalog_changed" });
  }
  const start = Number(offset);
  const end = start + limit;
  return json(response, 200, {
    tracks: snapshot.tracks.slice(start, end),
    nextCursor: end < snapshot.tracks.length ? `${snapshot.revision}.${end}` : null,
  });
}

export async function createLibraryServer({ directory, drive, id = randomUUID(), name, token, tls }) {
  if (!/^[\w.~+/=-]{32,256}$/.test(token ?? "")) throw new Error("A valid server token of at least 32 characters is required");
  const expectedToken = hash(`Bearer ${token}`);
  const catalog = drive ? await createDriveCatalog(drive, name, id) : await createCatalog(directory, name, id);
  await catalog.refresh();

  async function route(request, response) {
    response.setHeader("Cache-Control", "private, no-store");
    if (!timingSafeEqual(expectedToken, hash(request.headers.authorization ?? ""))) {
      return json(response, 401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
    }
    const path = new URL(request.url, "http://localhost");
    if (request.method === "GET" && path.pathname === "/v1/library") {
      return json(response, 200, catalog.library);
    }
    if (request.method === "GET" && path.pathname === "/v1/tracks") {
      return serveTracks(response, catalog, path.searchParams);
    }
    const coverMatch = /^\/v1\/tracks\/([a-f0-9]{64})\/cover$/.exec(path.pathname);
    if (coverMatch && request.method === "GET") {
      const cover = await catalog.cover(coverMatch[1]);
      return cover ? json(response, 200, cover) : json(response, 404, { error: "cover_unavailable" });
    }
    const audioMatch = /^\/v1\/tracks\/([a-f0-9]{64})\/audio$/.exec(path.pathname);
    if (audioMatch && (request.method === "GET" || request.method === "HEAD")) {
      return serveAudio(request, response, catalog, audioMatch[1]);
    }
    return json(response, 404, { error: "not_found" });
  }

  function listener(request, response) {
    void route(request, response).catch(() => {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else json(response, 503, { error: "library_unavailable" });
    });
  }

  return tls ? httpsServer(tls, listener) : httpServer(listener);
}
