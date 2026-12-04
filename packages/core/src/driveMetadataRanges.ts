type ReadRange = (start: number, end: number) => Promise<Uint8Array>;
export type DriveAudioFormat = 'mp3' | 'flac' | 'm4a';

const mp3ProbeSize = 4096;
const tagLimit = 3 * 1024 * 1024;
const pictureLimit = 2 * 1024 * 1024 + 8192;

function startsWith(bytes: Uint8Array, ...signature: number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

function concatenate(parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

async function readM4aMetadata(size: number, read: ReadRange) {
  let fileType: Uint8Array | undefined;
  let offset = 0;
  // Walk top-level boxes by size so a trailing moov never requires reading mdat.
  for (let count = 0; count < 64 && offset + 8 <= size; count++) {
    const header = await read(offset, offset + 8);
    const size32 = new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(0);
    let length = size32 || size - offset;
    let headerSize = 8;
    let extended: Uint8Array | undefined;
    if (size32 === 1) {
      if (offset + 16 > size) break;
      extended = await read(offset + 8, offset + 16);
      const view = new DataView(extended.buffer, extended.byteOffset, extended.byteLength);
      length = view.getUint32(0) * 2 ** 32 + view.getUint32(4);
      headerSize = 16;
    }
    if (!Number.isSafeInteger(length) || length < headerSize || length > size - offset) break;
    const kind = String.fromCharCode(...header.subarray(4));
    if (kind === 'ftyp' || kind === 'moov') {
      if (length > tagLimit - (fileType?.length ?? 0) || length === headerSize) break;
      const body = await read(offset + headerSize, offset + length);
      const box = concatenate(extended ? [header, extended, body] : [header, body]);
      if (kind === 'moov') return fileType ? concatenate([fileType, box]) : box;
      fileType = box;
    }
    offset += length;
  }
  throw new Error('M4A movie metadata is missing or exceeds the read limit');
}

export async function readDriveMetadataRanges(
  extension: DriveAudioFormat, size: number, read: ReadRange,
): Promise<{ prefix: Uint8Array; legacyTag?: Uint8Array }> {
  if (extension === 'm4a') return { prefix: await readM4aMetadata(size, read) };
  if (extension === 'mp3') {
    const header = await read(0, Math.min(size, 10));
    let tagSize = 0;
    if (header.length === 10 && startsWith(header, 0x49, 0x44, 0x33)) {
      const length = header.subarray(6);
      if (length.some(byte => byte > 127)) throw new Error('Invalid ID3 tag size');
      tagSize = 10 + length.reduce((size, byte) => size * 128 + byte, 0);
      if (header[3] === 4 && (header[5] & 0x10)) tagSize += 10;
      if (tagSize > tagLimit || tagSize > size) throw new Error('ID3 tag exceeds metadata read limit');
    }
    const end = Math.min(size, tagSize + mp3ProbeSize);
    const prefix = end === header.length ? header : concatenate([header, await read(header.length, end)]);
    if (tagSize || size < 128) return { prefix };
    const tail = end === size ? prefix.subarray(size - 128) : await read(size - 128, size);
    if (startsWith(tail, 0x54, 0x41, 0x47)) {
      return end === size ? { prefix } : { prefix, legacyTag: tail };
    }
    return { prefix };
  }

  const first = await read(0, Math.min(size, 42));
  if (first.length < 42 || !startsWith(first, 0x66, 0x4c, 0x61, 0x43, first[4] & 0x80, 0, 0, 34)) {
    throw new Error('Invalid FLAC stream information');
  }
  const parts = [first.subarray(0, 4), first.subarray(4, 8), first.subarray(8)];
  let offset = first.length;
  let remaining = tagLimit;
  let last = Boolean(first[4] & 0x80);
  for (let count = 0; !last; count++) {
    if (count === 64 || offset + 4 > size) throw new Error('Invalid FLAC metadata blocks');
    const header = await read(offset, offset + 4);
    const type = header[0] & 0x7f;
    const length = (header[1] << 16) | (header[2] << 8) | header[3];
    offset += 4;
    last = Boolean(header[0] & 0x80);
    if (offset + length > size) throw new Error('Invalid FLAC metadata length');
    if (length > 0 && length <= remaining && (type === 4 || (type === 6 && length <= pictureLimit))) {
      parts.push(header, await read(offset, offset + length));
      remaining -= length;
    }
    offset += length;
  }
  // The existing parsers can consume the selected metadata as a compact FLAC prefix.
  for (let index = 1; index < parts.length; index += 2) {
    parts[index][0] = (parts[index][0] & 0x7f) | (index === parts.length - 2 ? 0x80 : 0);
  }
  return { prefix: concatenate(parts) };
}
