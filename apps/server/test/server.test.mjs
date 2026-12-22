import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import test from "node:test";
import { createCloudConnections } from "../../../packages/core/src/cloudLibrary.ts";
import { loadLibraryId, readServerOptions } from "../src/cli.mjs";
import { createLibraryServer } from "../src/server.mjs";
import { createDriveCatalog, driveFolderLink } from "../src/driveCatalog.mjs";

const testToken = "integration-test-token-at-least-32-chars";
const driveLink = "https://drive.google.com/drive/u/0/folders/root-id?resourcekey=0-root-key&usp=sharing";
const picture = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLWQAAAAASUVORK5CYII=", "base64");

function withEmbeddedTags(original) {
  const values = { TIT2: "Tagged title", TPE1: "Performer", TPE2: "Album artist", TALB: "Tagged album", TYER: "2024", TRCK: "4/12", TPOS: "2/2" };
  const tagEntries = Object.entries(values).map(([name, value]) => [name, Buffer.from(`\0${value}`, "ascii")]);
  tagEntries.push(["APIC", Buffer.concat([Buffer.from("\0image/png\0\x03\0", "ascii"), picture])]);
  const tags = Buffer.concat(tagEntries.map(([name, data]) => {
    const header = Buffer.alloc(10);
    header.write(name);
    header.writeUInt32BE(data.length, 4);
    return Buffer.concat([header, data]);
  }));
  const id3 = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, tags.length >> 7, tags.length & 127]);
  const audioStart = original.toString("ascii", 0, 3) === "ID3"
    ? 10 + original.subarray(6, 10).reduce((size, byte) => (size << 7) | byte, 0)
    : 0;
  return Buffer.concat([id3, tags, original.subarray(audioStart)]);
}

test("configures a public Google Drive link and keeps its library identity separate", async (t) => {
  const state = await mkdtemp(join(tmpdir(), "mmplayer-drive-config-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  assert.deepEqual(driveFolderLink(driveLink), { id: "root-id", resourceKey: "0-root-key" });
  assert.deepEqual(driveFolderLink("https://drive.google.com/open?id=other"), { id: "other", resourceKey: null });
  for (const link of ["https://drive.google.com.evil.test/drive/folders/x", "https://drive.google.com/file/d/file/view", "https://drive.google.com/drive/folders/x?resourcekey=bad%2Fkey"]) {
    assert.throws(() => driveFolderLink(link), /public Google Drive folder link/);
  }
  const env = { MMPLAYER_SERVER_DRIVE_URL: driveLink, MMPLAYER_SERVER_TOKEN: testToken, MMPLAYER_SERVER_DRIVE_API_KEY: "fixture-api-key" };
  await assert.rejects(readServerOptions({ ...env, MMPLAYER_SERVER_ROOT: "music" }), /one library source/);
  await assert.rejects(readServerOptions({ ...env, MMPLAYER_SERVER_DRIVE_API_KEY: "" }), /API_KEY/);
  const setup = await readServerOptions(env);
  const libraryId = await loadLibraryId(setup.directory, state, setup.drive);
  assert.equal(libraryId, await loadLibraryId(undefined, state, { folder: { ...setup.drive.folder, resourceKey: "new-key" } }));
  assert.notEqual(libraryId, await loadLibraryId(undefined, state, { folder: { id: "other-id" } }));
});

test("serves a public Drive folder with recursion, stable IDs, tags, and range playback", async (t) => {
  const mp3 = Buffer.concat([
    withEmbeddedTags(await readFile(new URL("../../desktop/test/fixtures/tone.mp3", import.meta.url))),
    Buffer.alloc(3 * 1024 * 1024, 0x42),
  ]);
  const flac = await readFile(new URL("../../desktop/test/fixtures/tone.flac", import.meta.url));
  const m4a = await readFile(new URL("../../desktop/test/fixtures/tone.m4a", import.meta.url));
  const folderType = "application/vnd.google-apps.folder";
  const nested = { id: "nested", name: "Disco", mimeType: folderType, resourceKey: "nested-key" };
  const audio = { id: "mp3", name: "Pista #1.mp3", size: String(mp3.length), version: "1", resourceKey: "file-key" };
  const requests = [];
  let failList = false;
  let wrongRange = false;
  let includeM4a = false;
  const fetcher = async (url, options) => {
    requests.push({ url, ...options });
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(options.headers["X-Goog-Api-Key"], "fixture-api-key");
    assert.equal(options.redirect, "error");
    const keys = options.headers["X-Goog-Drive-Resource-Keys"];
    assert.match(keys, /root-id\/0-root-key/);
    const path = url.pathname.split("/").at(-1);
    if (path === "root-id") return Response.json({ id: "root-id", name: "Drive público", mimeType: folderType });
    if (path === "files") {
      assert.equal(url.searchParams.get("includeItemsFromAllDrives"), "true");
      if (failList) return Response.json({ files: [], incompleteSearch: true });
      if (url.searchParams.get("q").includes("'nested'")) {
        assert.match(keys, /nested\/nested-key/);
        const added = { id: "m4a", name: "Added.M4A", size: String(m4a.length), version: "1" };
        return Response.json({ files: includeM4a ? [audio, added] : [audio] });
      }
      return Response.json(url.searchParams.has("pageToken") ? {
        files: [{ id: "flac", name: "Archivo.flac", size: String(flac.length), version: "1" },
          { id: "blocked", name: "Privada.mp3", size: "100", capabilities: { canDownload: false } }],
      } : { files: [nested], nextPageToken: "next" });
    }
    assert.equal(url.searchParams.get("alt"), "media");
    const data = { mp3, m4a, flac }[path];
    assert.ok(data);
    if (path === "mp3") assert.match(keys, /mp3\/file-key/);
    const range = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range ?? "");
    if (!range || wrongRange) return new Response(data);
    const start = Number(range[1]);
    const end = Number(range[2]);
    return new Response(data.subarray(start, end + 1), { status: 206, headers: { "Content-Range": `bytes ${start}-${end}/${data.length}` } });
  };
  const folder = driveFolderLink(driveLink);
  const state = await mkdtemp(join(tmpdir(), "mmplayer-drive-index-"));
  t.after(() => rm(state, { recursive: true, force: true }));
  const drive = { folder, apiKey: "fixture-api-key", fetcher, cachePath: join(state, "index.json") };
  const id = "cache-test-library";
  const server = await createLibraryServer({ drive, id, token: testToken });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const client = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    headers: { Authorization: `Bearer ${testToken}`, ...headers },
  });
  assert.equal((await (await client("/v1/library")).json()).name, "Drive público");
  const { tracks } = await (await client("/v1/tracks")).json();
  assert.equal(tracks.length, 2);
  const song = tracks.find(track => track.folderId === "nested");
  assert.equal(song.title, "Tagged title");
  assert.equal(song.artist, "Performer");
  assert.equal(song.trackNumber, 4);
  const mp3Reads = requests.filter(request => request.url.pathname.endsWith("/mp3"));
  assert.equal(mp3Reads.length, 2);
  assert.equal(mp3Reads[0].headers.Range, "bytes=0-9");
  assert.match(mp3Reads[1].headers.Range, /^bytes=10-\d{4}$/);
  const firstRestartRequest = requests.length;
  const restarted = await createDriveCatalog(drive, undefined, id);
  assert.deepEqual((await restarted.refresh()).tracks, tracks);
  assert.equal(requests.slice(firstRestartRequest).some(request => request.url.searchParams.has("alt")), false);
  const cache = await readFile(drive.cachePath, "utf8");
  assert.doesNotMatch(cache, /fixture-api-key|0-root-key/);
  const route = `/v1/tracks/${song.id}`;
  const partial = await client(route + "/audio", { Range: "bytes=-12" });
  assert.equal(partial.status, 206);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), mp3.subarray(mp3.length - 12));
  const cover = await (await client(route + "/cover")).json();
  assert.equal(cover.base64, picture.toString("base64"));
  assert.equal((await client(`/v1/tracks/${tracks.find(track => track.id !== song.id).id}/cover`)).status, 404);
  includeM4a = true;
  const { tracks: refreshed } = await (await client("/v1/tracks")).json();
  assert.equal(refreshed.length, tracks.length + 1);
  const added = refreshed.find(track => track.format === "m4a");
  assert.equal(added.title, "Fixture M4A");
  assert.equal(added.artist, "Fixture artist");
  assert.ok(added.duration > 0);
  const metadataReads = requests.filter(request => request.url.pathname.endsWith("/m4a"));
  const metadataBytes = metadataReads.reduce((total, request) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.Range);
    return total + Number(end) - Number(start) + 1;
  }, 0);
  assert.ok(metadataBytes < m4a.length);
  const addedAudio = await client(`/v1/tracks/${added.id}/audio`, { Range: "bytes=0-7" });
  assert.equal(addedAudio.status, 206);
  assert.equal(addedAudio.headers.get("Content-Type"), "audio/mp4");
  assert.deepEqual(Buffer.from(await addedAudio.arrayBuffer()), m4a.subarray(0, 8));
  wrongRange = true;
  assert.equal((await client(route + "/audio", { Range: "bytes=0-10" })).status, 503);
  audio.version = "2";
  assert.equal((await client("/v1/tracks")).status, 503);
  audio.version = "1";
  wrongRange = false;
  failList = true;
  assert.equal((await client("/v1/tracks")).status, 503);
  assert.equal((await client(route + "/audio", { Range: "bytes=0-10" })).status, 206);
});

test("CLI defaults to loopback and requires TLS on a network interface", async () => {
  const env = { MMPLAYER_SERVER_ROOT: "music", MMPLAYER_SERVER_TOKEN: testToken };
  assert.deepEqual(await readServerOptions(env), {
    directory: "music", token: testToken, name: undefined,
    tls: undefined, host: "127.0.0.1", port: 4788,
    stateDirectory: join(homedir(), ".mmplayer-server"),
  });
  await assert.rejects(readServerOptions({}), /music directory/);
  await assert.rejects(readServerOptions({ ...env, MMPLAYER_SERVER_PORT: "65536" }), /port/);
  await assert.rejects(readServerOptions({ ...env, MMPLAYER_SERVER_TLS_CERT: "cert.pem" }), /both TLS/);
  await assert.rejects(readServerOptions({ ...env, MMPLAYER_SERVER_HOST: "0.0.0.0" }), /TLS is required/);
  const path = new URL("./server.test.mjs", import.meta.url);
  const options = await readServerOptions({
    ...env, MMPLAYER_SERVER_HOST: "0.0.0.0", MMPLAYER_SERVER_PORT: "4789",
    MMPLAYER_SERVER_TLS_CERT: path, MMPLAYER_SERVER_TLS_KEY: path,
  });
  assert.equal(options.host, "0.0.0.0");
  assert.equal(options.port, 4789);
  assert.deepEqual(options.tls.cert, await readFile(path));
});

test("lists, refreshes and streams the authorized catalog", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mmplayer-server-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const music = join(root, "music");
  const folder = join(music, "subfolder");
  await mkdir(folder, { recursive: true });
  const mp3 = join(music, "Tone #1.mp3");
  const flac = join(folder, "Töne.flac");
  const outside = join(root, "outside");
  await mkdir(outside);
  await copyFile(new URL("../../desktop/test/fixtures/tone.flac", import.meta.url), join(outside, "outside.flac"));
  await symlink(outside, join(music, "link"), "junction");
  await copyFile(new URL("../../desktop/test/fixtures/tone.mp3", import.meta.url), mp3);
  await writeFile(mp3, withEmbeddedTags(await readFile(mp3)));
  await copyFile(new URL("../../desktop/test/fixtures/tone.flac", import.meta.url), flac);
  await writeFile(join(music, "not a track.txt"), "ignored");
  await assert.rejects(createLibraryServer({ directory: music, token: "short" }), /token/);
  await assert.rejects(createLibraryServer({ directory: mp3, token: testToken }), /directory/);

  const state = join(root, "state");
  const libraryId = await loadLibraryId(music, state);
  assert.equal(await loadLibraryId(music, state), libraryId);
  assert.notEqual(await loadLibraryId(music, join(root, "another-server")), libraryId);
  const server = await createLibraryServer({ directory: music, id: libraryId, name: "Fixture", token: testToken });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, options = {}) => fetch(base + path, {
    ...options,
    headers: { Authorization: `Bearer ${testToken}`, ...options.headers },
  });
  let sources = [];
  const credentials = new Map();
  const connection = createCloudConnections({
    read: async () => sources,
    write: async value => { sources = value; },
    getToken: async id => credentials.get(id) ?? null,
    setToken: async (id, token) => { credentials.set(id, token); },
    deleteToken: async id => { credentials.delete(id); },
  });
  assert.equal((await fetch(base + "/v1/library")).status, 401);
  assert.equal((await request("/v1/library", { headers: { Authorization: "Bearer wrong" } })).status, 401);
  const library = await (await request("/v1/library")).json();
  assert.equal(library.id, libraryId);
  assert.equal(library.name, "Fixture");
  assert.equal((await request("/v1/library", { method: "POST" })).status, 404);
  assert.equal((await request("/v1/tracks?limit=0")).status, 400);
  assert.equal((await request("/v1/tracks?cursor=bad")).status, 400);
  const page = await (await request("/v1/tracks?limit=1")).json();
  const next = await (await request(`/v1/tracks?cursor=${page.nextCursor}`)).json();
  assert.equal(page.tracks.length, 1);
  assert.equal(next.tracks.length, 1);
  assert.equal(next.nextCursor, null);
  const tracks = [...page.tracks, ...next.tracks];
  await assert.rejects(connection.add(base, "other-token"), /cloud.access_denied/);
  const source = await connection.add(base, testToken);
  assert.deepEqual(source, { id: libraryId, label: "Fixture", url: base, connected: true });
  assert.deepEqual((await connection.page(source.id, null)).tracks.map(track => track.id), tracks.map(track => track.id));
  assert.equal((await connection.page(source.id, page.nextCursor)).tracks[0].id, next.tracks[0].id);
  const song = tracks.find((track) => track.folderName === "music");
  assert.ok(song.duration > 0);
  assert.deepEqual(
    [song.title, song.artist, song.albumArtist, song.album, song.year, song.trackNumber, song.discNumber],
    ["Tagged title", "Performer", "Album artist", "Tagged album", 2024, 4, 2],
  );
  const coverPath = `/v1/tracks/${song.id}/cover`;
  assert.equal((await fetch(base + coverPath)).status, 401);
  assert.deepEqual(await connection.cover(libraryId, song.id), { id: song.coverId, type: "image/png", base64: picture.toString("base64") });
  assert.equal(await connection.cover(libraryId, tracks.find(track => track.id !== song.id).id), null);
  assert.notEqual(tracks[0].folderId, tracks[1].folderId);
  const audioPath = `/v1/tracks/${song.id}/audio`;
  const bytes = await readFile(mp3);
  const media = await connection.media(source.id, song.id);
  const streamed = await fetch(media.url, { headers: { ...media.headers, Range: "bytes=0-9" } });
  assert.equal(streamed.status, 206);
  assert.deepEqual(Buffer.from(await streamed.arrayBuffer()), bytes.subarray(0, 10));
  await connection.disconnect(source.id);
  assert.equal(await connection.media(source.id, song.id), null);
  assert.equal(credentials.size, 0);
  const head = await request(audioPath, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String(bytes.length));
  assert.equal(head.headers.get("content-type"), "audio/mpeg");
  assert.equal((await request(audioPath, { method: "POST" })).status, 404);
  const full = await request(audioPath);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), bytes);
  for (const [range, start, end] of [
    ["bytes=2-6", 2, 6],
    ["bytes=2-", 2, bytes.length - 1],
    ["bytes=-10", bytes.length - 10, bytes.length - 1],
  ]) {
    const part = await request(audioPath, { headers: { Range: range } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes ${start}-${end}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(start, end + 1));
  }
  for (const range of [`bytes=${bytes.length}-`, "bytes=10-2", "invalid"]) {
    const invalid = await request(audioPath, { headers: { Range: range } });
    assert.equal(invalid.status, 416);
    assert.equal(invalid.headers.get("content-range"), `bytes */${bytes.length}`);
  }
  const moved = join(folder, "renamed.mp3");
  await rename(mp3, moved);
  assert.equal((await request(audioPath)).status, 404);
  const changed = await (await request("/v1/tracks")).json();
  assert.equal(changed.tracks.find((track) => track.id === song.id).folderName, "subfolder");
  assert.equal((await request(`/v1/tracks?cursor=${page.nextCursor}`)).status, 409);
  assert.equal((await request(audioPath, { method: "HEAD" })).status, 200);
  await rename(folder, join(outside, "moved"));
  await symlink(join(outside, "moved"), folder, "junction");
  assert.equal((await request(audioPath, { method: "HEAD" })).status, 404);
  const corrupt = join(music, "no metadata.MP3");
  await writeFile(corrupt, "");
  const withCorrupt = await (await request("/v1/tracks")).json();
  const fallback = withCorrupt.tracks.find((track) => track.title === "no metadata");
  assert.equal(fallback.duration, 0);
  const empty = await request(`/v1/tracks/${fallback.id}/audio`);
  assert.equal((await empty.arrayBuffer()).byteLength, 0);
  assert.equal((await request("/v1/tracks/../audio")).status, 404);
  await rename(music, join(root, "unmounted"));
  assert.equal((await request("/v1/tracks")).status, 503);
});
