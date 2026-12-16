import { validateShow, type Show } from './model';
import { serializeTourShow } from './tourShow';

export type Revision = { text: string; hash: string };
export type Clock = { cue: number; seconds: number; playing: boolean };
type Header = { hash: string; base: string; bytes: number };
export type Received = Revision & { base: string };
const encoder = new TextEncoder();
const limit = 16 * 1024 * 1024;
const validHash = (hash: unknown) => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash);

async function fingerprint(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('');
}
export function parseRevision(text: string) {
  const show = validateShow(JSON.parse(text));
  if (serializeTourShow(show) !== text)
    throw Error('The stations use different show representations. Check both Studio builds.');
  return show;
}
export async function snapshot(show: Show): Promise<Revision> {
  const text = serializeTourShow(show);
  parseRevision(text);
  return { text, hash: await fingerprint(encoder.encode(text)) };
}

// Only an explicitly adopted copy is a common ancestor. A station cannot
// silently publish from a new head when the local copy has diverged.
export function reviewConflict(
  host: boolean,
  ancestor: Revision | undefined,
  local: string,
  incoming: Received,
) {
  if (host && (!ancestor || incoming.base !== ancestor.hash))
    return 'Stale proposal. Send the latest host revision and request a new proposal.';
  if (ancestor && local !== ancestor.text && local !== incoming.text)
    return 'Local edits conflict. Export both versions and reconcile them before applying a replacement.';
  return '';
}
export function checkReview(
  host: boolean,
  ancestor: Revision | undefined,
  local: Show,
  earlier: string,
  incoming: Received,
  pending?: Received,
) {
  if (incoming !== pending || serializeTourShow(local) !== earlier)
    throw Error('The show or incoming revision changed. Review again.');
  const conflict = reviewConflict(host, ancestor, earlier, incoming);
  if (conflict) throw Error(conflict);
  return parseRevision(incoming.text);
}

const chunk = 16 * 1024;
export function sendRevision(channel: RTCDataChannel, rev: Revision, base = '') {
  const bytes = encoder.encode(rev.text);
  let offset = 0;
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      channel.removeEventListener('close', closed);
      channel.removeEventListener('bufferedamountlow', pump);
      if (error) reject(error);
      else resolve();
    };
    const closed = () => finish(Error('Station disconnected during transfer.'));
    function pump() {
      try {
        while (offset < bytes.length && channel.bufferedAmount < 256 * 1024) {
          channel.send(bytes.subarray(offset, offset + chunk));
          offset += chunk;
        }
        if (offset >= bytes.length) finish();
      } catch (e) {
        finish(e);
      }
    }
    channel.bufferedAmountLowThreshold = 64 * 1024;
    channel.addEventListener('close', closed);
    channel.addEventListener('bufferedamountlow', pump);
    try {
      channel.send(JSON.stringify({ hash: rev.hash, base, bytes: bytes.length }));
      pump();
    } catch (e) {
      finish(e);
    }
  });
}

export class Receiver {
  private frame?: { header: Header; data: Uint8Array<ArrayBuffer>; offset: number };
  private checking = false;
  constructor(
    private host: boolean,
    private clock: (c: Clock) => void,
  ) {}

  async accept(packet: unknown): Promise<Received | undefined> {
    if (typeof packet === 'string' && packet.length <= 256) {
      const msg = JSON.parse(packet);
      if (
        msg &&
        typeof msg.playing === 'boolean' &&
        Number.isInteger(msg.cue) &&
        msg.cue >= 1 &&
        msg.cue <= 512 &&
        Number.isFinite(msg.seconds) &&
        msg.seconds >= 0 &&
        msg.seconds <= 86401
      ) {
        this.clock({ cue: msg.cue, seconds: msg.seconds, playing: msg.playing });
        return;
      }
      if (
        !msg ||
        this.frame ||
        this.checking ||
        !validHash(msg.hash) ||
        !(this.host ? validHash(msg.base) : msg.base === '') ||
        !Number.isInteger(msg.bytes) ||
        msg.bytes < 1 ||
        msg.bytes > limit
      )
        throw Error('Invalid rehearsal transfer header.');
      this.frame = { header: msg, data: new Uint8Array(msg.bytes), offset: 0 };
      return;
    }
    const frame = this.frame;
    if (
      !frame ||
      !(packet instanceof ArrayBuffer) ||
      packet.byteLength !== Math.min(chunk, frame.data.length - frame.offset)
    )
      throw Error('Invalid rehearsal transfer chunk.');
    frame.data.set(new Uint8Array(packet), frame.offset);
    frame.offset += packet.byteLength;
    if (frame.offset < frame.data.length) return;
    this.frame = undefined;
    this.checking = true;
    try {
      const hash = await fingerprint(frame.data);
      if (hash !== frame.header.hash) throw Error('Show fingerprint mismatch.');
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(frame.data);
      parseRevision(text);
      return { hash, text, base: frame.header.base };
    } finally {
      this.checking = false;
    }
  }
}

export function description(code: string, type: 'offer' | 'answer'): RTCSessionDescriptionInit {
  const invalid = () =>
    Error(
      'Paste the complete Studio ' + (type === 'offer' ? 'invitation' : 'reply') + ' from a trusted station.',
    );
  if (!code || code.length > 32768) throw invalid();
  let packet;
  try {
    packet = JSON.parse(code);
  } catch {
    throw invalid();
  }
  if (
    packet?.format !== 'oa-room/1' ||
    packet.type !== type ||
    typeof packet.sdp !== 'string' ||
    packet.sdp.split(/^m=/m).length !== 2 ||
    !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\r?$/m.test(packet.sdp) ||
    !/^a=candidate:.* typ host\b/m.test(packet.sdp) ||
    /^a=candidate:(?!.* typ host\b)/m.test(packet.sdp)
  )
    throw invalid();
  return { type, sdp: packet.sdp };
}
