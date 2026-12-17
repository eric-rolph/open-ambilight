import { SYNTH_STUDY } from './nightfall';
import { validateShow, type Show } from './model';
import { buildPatch } from './patch';

/** OAP1: two big-endian lengths, UTF-8 JSON, raw 40 Hz spectrum frames,
 * then SHA-256 of all preceding bytes. No archive paths, URLs or device settings. */
const MAGIC = 0x4f415031;
const HEADER = 12,
  HASH = 32;
const JSON_LIMIT = 32 * 1024 * 1024;
const MUSIC_LIMIT = 128 * 1024 * 1024;
export const PLAYER_LIMIT = HEADER + JSON_LIMIT + MUSIC_LIMIT + HASH;
export const PLAYER_RATE = 40;

export type PlayerPlan = {
  mode: 'timeline' | 'stack';
  audio: 'clock' | 'nightfall' | 'recording';
  sensitivity: number;
  show: Show;
};

function verify(plan: PlayerPlan, length: number) {
  if (
    !plan ||
    !['timeline', 'stack'].includes(plan.mode) ||
    !['clock', 'nightfall', 'recording'].includes(plan.audio) ||
    !Number.isFinite(plan.sensitivity) ||
    plan.sensitivity < 0.2 ||
    plan.sensitivity > 3 ||
    Object.keys(plan).some((k) => !['mode', 'audio', 'show', 'sensitivity'].includes(k))
  )
    throw Error('Invalid player settings.');
  const s = validateShow(plan.show);
  const patch = buildPatch(s.fixtures);
  if (!patch.valid || !patch.universes.length) throw Error(patch.errors[0] || 'Patch at least one fixture.');
  if (length > MUSIC_LIMIT || length % 256 || (plan.audio === 'recording') !== length > 0)
    throw Error('Invalid recording analysis.');
  if (plan.audio === 'recording' && Math.abs(length / (256 * PLAYER_RATE) - s.duration) > 0.13)
    throw Error(
      'Recording length does not match the show. Match the timeline duration or use the show clock.',
    );
  if (
    plan.audio === 'clock' &&
    plan.mode === 'stack' &&
    s.cues.slice(1).some((c) => c.trigger?.kind === 'hit')
  )
    throw Error(
      'Audio triggers need a recording or ' + SYNTH_STUDY + '. Edit these triggers before using a silent stack.',
    );
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  if (!globalThis.crypto?.subtle)
    throw Error('Use HTTPS, the local launcher or Node 22 or later for playback exports.');
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function packPlayer(plan: PlayerPlan, bins: Uint8Array = new Uint8Array()) {
  verify(plan, bins.length);
  const doc = new TextEncoder().encode(JSON.stringify(plan));
  if (doc.length > JSON_LIMIT) throw Error('Player show data exceeds 32 MiB.');
  const bytes = new Uint8Array(HEADER + doc.length + bins.length + HASH);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC);
  view.setUint32(4, doc.length);
  view.setUint32(8, bins.length);
  bytes.set(doc, HEADER);
  bytes.set(bins, HEADER + doc.length);
  const sha = await checksum(bytes.subarray(0, -HASH));
  bytes.set(sha, bytes.length - HASH);
  return { bytes, digest: hex(sha) };
}

export async function unpackPlayer(input: Uint8Array) {
  if (input.byteLength < HEADER + HASH || input.byteLength > PLAYER_LIMIT)
    throw Error('Invalid player file size.');
  // The caller may overwrite its input while the checksum runs. Take a real copy even for a Node Buffer.
  const bytes = new Uint8Array(input);
  const v = new DataView(bytes.buffer);
  const n = v.getUint32(4),
    m = v.getUint32(8);
  if (v.getUint32(0) !== MAGIC || n > JSON_LIMIT || m > MUSIC_LIMIT || HEADER + n + m + HASH !== bytes.length)
    throw Error('Choose an intact Open Ambilight player file (.oap).');
  const sha = await checksum(bytes.subarray(0, -HASH));
  if (!sha.every((b, i) => b === bytes[bytes.length - HASH + i]))
    throw Error('Player checksum mismatch. Export a fresh copy from Studio.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(HEADER, HEADER + n));
  const plan: PlayerPlan = JSON.parse(text);
  verify(plan, m);
  return { plan, bins: bytes.subarray(HEADER + n, -HASH), digest: hex(sha) };
}
