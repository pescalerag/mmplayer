import { decoder, demuxASF, type AudioData } from "@audio/decode-wma";
import { createHash } from "node:crypto";
import { type FileHandle, mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";

export function pcmHeader(rate: number, channels: number, bytes: number) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(bytes + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return header;
}

async function readHeader(input: FileHandle) {
  // Include artwork and the 50-byte ASF data object header before feeding packets.
  const prefix = Buffer.alloc(24);
  await input.read(prefix, 0, prefix.length, 0);
  const size = Number(prefix.readBigUInt64LE(16));
  if (size < 30 || size > 16 * 1024 * 1024) throw Error("Invalid ASF header");
  const header = Buffer.alloc(size + 50);
  const first = await input.read(header);
  if (first.bytesRead !== header.length) throw Error("Truncated ASF header");
  const info = demuxASF(header);
  if (!info.blockAlign || !info.packetSize || info.packetSize > 1024 * 1024 ||
      !info.channels || info.channels > 8 || !info.sampleRate)
    throw Error("Invalid WMA stream");
  return header;
}

function interleave(channels: Float32Array[]) {
  const samples = new Int16Array(channels[0].length * channels.length);
  for (let c = 0; c < channels.length; c++) {
    const values = channels[c];
    for (let i = 0; i < values.length; i++) {
      const sample = Math.round(values[i] * 32768);
      samples[i * channels.length + c] = Math.max(-32768, Math.min(32767, sample));
    }
  }
  return samples;
}

async function convert(source: string, destination: string) {
  await using input = await open(source, "r");
  const header = await readHeader(input);
  await using output = await open(destination, "wx");
  const wma = await decoder();
  let bytes = 0, rate = 0, channels = 0;
  async function append({ channelData, sampleRate }: AudioData) {
    if (!channelData.length) return;
    channels = channelData.length;
    rate = sampleRate;
    const samples = interleave(channelData);
    await output.writeFile(samples);
    bytes += samples.byteLength;
  }
  try {
    await output.writeFile(Buffer.alloc(44));
    await append(wma.decode(header));
    const stream = input.createReadStream({ autoClose: false, highWaterMark: 32768 });
    for await (const chunk of stream) await append(wma.decode(chunk));
    await append(wma.flush());
    if (!bytes) throw Error("No WMA audio");
    await output.write(pcmHeader(rate, channels, bytes), 0, 44, 0);
  } finally {
    wma.free();
  }
}

async function prune(cache: string, files: string[]) {
  const old = await Promise.all(files.filter(name => /^[a-f0-9]{64}\.wav$/.test(name))
    .map(async name => ({ name, time: (await stat(join(cache, name))).mtimeMs })));
  const stale = files.filter(name => /^[a-f0-9]{64}\.wav\.part$/.test(name));
  // Retain one previous track for crossfade.
  for (const file of old.sort((a, b) => b.time - a.time).slice(1)) stale.push(file.name);
  for (const name of stale) await rm(join(cache, name), { force: true });
}

// Serialize conversions in the library worker. Seeks reuse the finished file.
let pending = Promise.resolve();
export function wmaPlaybackPath(source: string, directory: string) {
  const task = pending.then(async () => {
    const { size, mtimeMs } = await stat(source);
    const key = createHash("sha256").update(`${source}:${size}:${mtimeMs}`).digest("hex");
    const cache = join(directory, "app-cache", "wma");
    await mkdir(cache, { recursive: true });
    const target = join(cache, key + ".wav");
    const files = await readdir(cache);
    if (files.includes(key + ".wav")) return target;
    const temp = target + ".part";
    await prune(cache, files);
    try {
      await convert(source, temp);
      await rename(temp, target);
      return target;
    } finally {
      await rm(temp, { force: true });
    }
  });
  pending = task.then(() => {}, () => {});
  return task;
}
