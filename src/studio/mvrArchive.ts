import { unzipSync, ZipPassThrough, zipSync, type UnzipFileInfo, type Zippable } from 'fflate';

const XML = 'GeneralSceneDescription.xml';
const MiB = 1024 * 1024;

// unzipSync visits entries in central-directory order without exposing their CRCs.
// Use the directory because streamed ZIPs can leave checksums out of local headers.
export function checksumReader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const u64 = (at: number) => Number(view.getBigUint64(at, true));
  const invalid = Error('Invalid MVR ZIP directory.');
  // The end record is 22 bytes followed by at most 65535 bytes of comment.
  const limit = Math.max(0, bytes.length - 22 - 65535);
  let end = bytes.length - 22;
  while (end >= limit && u32(end) !== 0x06054b50) end--;
  if (end < limit || end + 22 + u16(end + 20) !== bytes.length) throw invalid;
  let pos = u32(end + 16);
  if (end >= 20 && u32(end - 20) === 0x07064b50) {
    const zip64 = u64(end - 12);
    if (zip64 + 56 > end - 20 || u32(zip64) !== 0x06064b50) throw invalid;
    pos = u64(zip64 + 48);
    end = zip64;
  }
  return () => {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw invalid;
    const crc = u32(pos + 16);
    pos += 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
    if (pos > end) throw invalid;
    return crc;
  };
}

// MVR resources share the root with the scene. Keep vendor-specific extensions
// and Unicode filenames, but reject paths and aliases on common filesystems.
function checkName(name: string) {
  if (
    !name ||
    name.length > 512 ||
    /[\\/:*?"<>|\x00-\x1f\x7f\ufffd]|[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) ||
    name === 'prototype' ||
    Object.hasOwn(Object.prototype, name)
  )
    throw Error('Unsafe MVR filename. Keep all files at the root of the archive.');
}

function directory(bytes: Uint8Array, replacementSize = 0) {
  if (bytes.length > 128 * MiB) throw Error('The MVR file exceeds 128 MiB.');

  const names = new Set<string>();
  const nextChecksum = checksumReader(bytes);
  const entries = new Map<string, UnzipFileInfo & { crc: number }>();
  let resources = 0;
  // Check both expanded budgets before allocating buffers for any entry.
  unzipSync(bytes, {
    filter: (entry) => {
      const { name, originalSize, size, compression, attrs } = entry;
      if (names.size >= 8192) throw Error('The MVR archive exceeds 8192 files.');
      checkName(name);
      const key = name.normalize('NFC').toLowerCase();
      if (names.has(key)) throw Error('Duplicate filename in MVR archive: ' + name);
      names.add(key);
      const type = attrs >>> 28;
      if ((type && type !== 8) || (attrs & 0x10))
        throw Error('Only regular files are supported in the MVR archive.');
      if (compression === 0 && size !== originalSize) throw Error('Invalid MVR file size.');
      if (name === XML) {
        if (!originalSize || originalSize > 32 * MiB)
          throw Error('The original MVR scene must be non-empty and at most 32 MiB.');
      } else {
        resources += originalSize;
      }
      entries.set(name, { ...entry, crc: nextChecksum() });
      if (resources + Math.max(replacementSize, entries.get(XML)?.originalSize ?? 0) > 192 * MiB)
        throw Error('The expanded MVR archive exceeds 192 MiB.');
      return false;
    },
  });
  if (!entries.has(XML)) throw Error('No GeneralSceneDescription.xml in the MVR archive.');
  return entries;
}

export function verify(name: string, data: Uint8Array, entry: {originalSize:number,crc:number}) {
  if (data?.length !== entry.originalSize) throw Error('Incomplete file in MVR archive: ' + name);
  const stream = new ZipPassThrough(name);
  stream.ondata = () => {};
  stream.push(data, true);
  if ((stream.crc >>> 0) !== entry.crc) throw Error('MVR checksum mismatch for ' + name);
}

export function readModels(bytes: Uint8Array, names: Set<string>) {
  const entries = directory(bytes);
  const models = unzipSync(bytes,{filter:({name,originalSize}) =>
    names.has(name) && /\.(glb|3ds)$/i.test(name) && originalSize <= 12 * MiB});
  for (const [name, data] of Object.entries(models)) verify(name,data,entries.get(name)!);
  return models;
}

/** Read the selected fixture files without decompressing other resources. */
export function readEquipmentFiles(bytes: Uint8Array, names: Set<string>) {
  const entries = directory(bytes);
  let total = 0;
  const files = unzipSync(bytes, {filter:({name,originalSize}) => {
    if (!names.has(name) || !/\.gdtf$/i.test(name)) return false;
    if ((total += originalSize) > 64 * MiB) throw Error('Equipment exceeds 64 MiB. Export fewer profiles.');
    return true;
  }});
  for (const [name, data] of Object.entries(files)) verify(name,data,entries.get(name)!);
  return files;
}

/** Replace only the scene. Embedded profiles, models and other resources are opaque bytes. */
export function replaceScene(bytes: Uint8Array, scene: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!scene.length || scene.length > 32 * MiB)
    throw Error('Provide a non-empty MVR scene of up to 32 MiB.');
  const entries = directory(bytes,scene.length);

  const files = unzipSync(bytes);
  const output: Zippable = Object.create(null);
  for (const [name, entry] of entries) {
    verify(name,files[name],entry);
    const {mtime} = entry;
    // Use the ZIP epoch when a vendor omits its timestamp or exceeds fflate's date range.
    const year = mtime.getFullYear();
    output[name] = [
      name === XML ? scene : files[name],
      { mtime: year >= 1980 && year <= 2099 ? mtime : new Date(1980, 0, 1) },
    ];
  }
  return zipSync(output, { level: 3 });
}
