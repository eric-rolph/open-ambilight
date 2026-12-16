import { unzipSync, zipSync } from 'fflate';
import type { Review } from './fileExchange';
import { scanMaObjects } from './maObjects';
import { reviewMaPair, saveMaPair, scanMaPair } from './maPair';
import { checksumReader, verify } from './mvrArchive';
import type { Show } from './model';
import { guardProtectedTracking } from './trackingCommands';

const sequenceKey = 'paired-sequence.xml';
const timecodeKey = 'paired-timecode.xml';
const limit = 16 * 1024 * 1024;
const required =
  'Choose a Sequence XML and its matching Timecode XML. Each must be non-empty and at most 16 MiB.';

function paired(show: Show, seq: Uint8Array, tc: Uint8Array): Review {
  const { tracks, warnings, count } = scanMaPair(seq, tc);
  return {
    title: 'grandMA3 · Sequence & Timecode',
    info: count + ' paired cues · ' + show.cues.length + ' Studio cues',
    tracks,
    warnings,
    requireMatch: true,
    paired: true,
    timing: true,
    trackLabel: 'Track & clock',
    compare: (track) => reviewMaPair(show, seq, tc, track),
    copy: (track, source = show) => {
      guardProtectedTracking(show, source);
      const result = saveMaPair(source, seq, tc, track);
      return zipSync({ [sequenceKey]: result.sequence, [timecodeKey]: result.timecode }, { level: 3 });
    },
    copyLabel: 'Save both XML copies in a ZIP',
  };
}

async function pairFiles(files: File[]) {
  if (files.length !== 2 || files.some((f) => !f.size || f.size > limit)) throw Error(required);
  const [a, b] = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
  const first = scanMaObjects(a);
  if (!first) throw Error(required);
  return first.kind === 'sequence' ? ([a, b] as const) : ([b, a] as const);
}
export async function inspectPair(show: Show, files: File[]): Promise<Review> {
  const [seq, tc] = await pairFiles(files);
  return paired(show, seq, tc);
}
export async function packPair(files: File[]) {
  const [sequence, timecode] = await pairFiles(files);
  scanMaPair(sequence, timecode);
  return new File(
    [zipSync({ [sequenceKey]: sequence, [timecodeKey]: timecode }, { level: 3 }).slice()],
    'Sequence and timecode.zip',
  );
}

export function inspectPairZip(show: Show, bytes: Uint8Array): Review {
  const { sequence, timecode } = readPairZip(bytes);
  return paired(show, sequence, timecode);
}
export function readPairZip(bytes: Uint8Array) {
  // A dedicated return package, never an extractor for arbitrary ZIP content.
  // Validate all entries and expanded sizes before allocating either XML.
  if (!bytes.length || bytes.length > 34 * 1024 * 1024) throw Error('Choose a paired ZIP up to 34 MiB.');
  const entries = new Map<string, { originalSize: number; crc: number }>();
  const invalid =
    'Expected an intact paired ZIP containing only ' + sequenceKey + ' and ' + timecodeKey + '.';
  let contents: Record<string, Uint8Array>;
  try {
    const next = checksumReader(bytes);
    unzipSync(bytes, {
      filter: ({ name, originalSize, size, compression, attrs }) => {
        const kind = attrs >>> 28;
        if (
          (name !== sequenceKey && name !== timecodeKey) ||
          entries.has(name) ||
          !originalSize ||
          originalSize > limit ||
          !size ||
          size > bytes.length ||
          (compression !== 0 && compression !== 8) ||
          (compression === 0 && size !== originalSize) ||
          (kind && kind !== 8) ||
          attrs & 0x10
        )
          throw Error(invalid);
        entries.set(name, { originalSize, crc: next() });
        return false;
      },
    });
    if (entries.size !== 2) throw Error(invalid);
    contents = unzipSync(bytes);
    for (const [name, entry] of entries) verify(name, contents[name], entry);
  } catch {
    throw Error(invalid);
  }
  return { sequence: contents[sequenceKey], timecode: contents[timecodeKey] };
}
