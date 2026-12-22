import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createLibraryServer } from "./server.mjs";
import { driveFolderLink } from "./driveCatalog.mjs";

export async function readServerOptions(env) {
  const {
    MMPLAYER_SERVER_ROOT: directory,
    MMPLAYER_SERVER_DRIVE_URL: driveUrl,
    MMPLAYER_SERVER_DRIVE_API_KEY: driveApiKey,
    MMPLAYER_SERVER_TOKEN: token,
    MMPLAYER_SERVER_NAME: name,
    MMPLAYER_SERVER_HOST: host = "127.0.0.1",
    MMPLAYER_SERVER_PORT: port = "4788",
    MMPLAYER_SERVER_TLS_CERT: certPath,
    MMPLAYER_SERVER_TLS_KEY: keyPath,
    MMPLAYER_SERVER_STATE_DIRECTORY: stateDirectory = join(homedir(), ".mmplayer-server"),
  } = env;
  if (!directory && !driveUrl) throw new Error("Set the music directory or a public Google Drive folder link");
  if (directory && driveUrl) throw new Error("Configure one library source per instance");
  if (driveUrl && !/^[\w-]{10,200}$/.test(driveApiKey ?? "")) {
    throw new Error("Set MMPLAYER_SERVER_DRIVE_API_KEY to a Google Drive API key");
  }
  const source = driveUrl ? { drive: { folder: driveFolderLink(driveUrl), apiKey: driveApiKey } } : { directory };
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("MMPLAYER_SERVER_PORT must be a valid TCP port");
  }
  if (Boolean(certPath) !== Boolean(keyPath)) throw new Error("Set both TLS paths");
  if (!certPath && host !== "127.0.0.1" && host !== "::1") {
    throw new Error("TLS is required for access outside loopback");
  }
  const tls = certPath
    ? { cert: await readFile(certPath), key: await readFile(keyPath) }
    : undefined;
  return { ...source, name, token, tls, host, port: Number(port), stateDirectory };
}

export async function loadLibraryId(directory, stateDirectory, drive) {
  const identity = drive ? `google-drive:${drive.folder.id}` : await realpath(directory);
  const key = createHash("sha256").update(identity).digest("hex");
  await mkdir(stateDirectory, { recursive: true });
  const path = join(stateDirectory, `${key}.id`);
  try {
    const id = randomUUID();
    await writeFile(path, id, { flag: "wx" });
    return id;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const id = (await readFile(path, "utf8")).trim();
    if (!/^[\da-f-]{36}$/.test(id)) throw new Error("Invalid library ID in the server state directory");
    return id;
  }
}

async function start() {
  const { directory, drive, name, token, tls, host, port, stateDirectory } = await readServerOptions(process.env);
  const id = await loadLibraryId(directory, stateDirectory, drive);
  const server = await createLibraryServer({
    directory, drive: drive && { ...drive, cachePath: join(stateDirectory, `${id}.drive-index.json`) }, id, name, token, tls,
  });
  server.once("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    console.log(`MMPlayer library listening on ${tls ? "HTTPS" : "HTTP"} port ${port}`);
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
