import { cadence, framesPerDay, parseCode } from './timecode';

// Art-Net 4, Protocol 1.4dp, OpTimeCode and ArtTimeCode, pp. 21, 54–55.
// https://art-net.org.uk/downloads/art-net.pdf#page=65
const types = ['24', '25', '29.97df', '30'] as const;
const header = [0x41, 0x72, 0x74, 0x2d, 0x4e, 0x65, 0x74, 0, 0, 0x97];
const fields = ['version', 'protocol', 'bind', 'source', 'stream', 'rate', 'start'];

export type ArtClockConfig = {
  version: 1;
  protocol: 'artnet';
  bind: string;
  source: string;
  stream: number;
  rate: (typeof types)[number];
  start: string;
};

function address(ip: unknown): ip is string {
  if (typeof ip !== 'string' || ip.length > 15) return false;
  const octets = ip.split('.');
  if (octets.length !== 4 || octets.some((o) => !/^(0|[1-9]\d{0,2})$/.test(o) || Number(o) > 255))
    return false;
  const [first, , , last] = octets.map(Number);
  return first >= 1 && first <= 223 && last >= 1 && last <= 254;
}

/** Keep field order stable when binding the reviewed configuration to a show. */
export function validateArtClock(value: unknown): ArtClockConfig {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Reflect.ownKeys(value).length !== fields.length ||
    fields.some((key) => !Object.hasOwn(value, key))
  )
    throw Error(
      'Expected a timecode file with only version, protocol, bind, source, stream, rate and start.',
    );
  const { version, protocol, bind, source, stream, rate, start } = value as ArtClockConfig;
  if (version !== 1 || protocol !== 'artnet')
    throw Error('Use an Art-Net timecode file with version 1 and protocol “artnet”.');
  if (!address(bind)) throw Error('Use the local adapter’s IPv4 address for timecode input.');
  if (!address(source)) throw Error('Use the timecode sender’s IPv4 address.');
  if (!Number.isInteger(stream) || stream < 0 || stream > 255)
    throw Error('Use an ArtTimeCode stream number from 0 through 255.');
  if (!types.includes(rate)) throw Error('Choose 24, 25, 29.97df or 30 for ArtTimeCode.');
  parseCode(start, rate);
  return { version, protocol, bind, source, stream, rate, start };
}

export function parseArtClock(raw: string): ArtClockConfig {
  if (typeof raw !== 'string' || raw.length > 4096 || new TextEncoder().encode(raw).length > 4096)
    throw Error('Choose a timecode file of 4 KiB or less.');
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw Error('Choose a valid UTF-8 JSON timecode file.');
  }
  const config = validateArtClock(value);
  // The validated structure is flat. Count separators outside strings to detect
  // fields overwritten during parsing, including escaped spellings of the same key.
  const syntax = raw.replace(/"(?:[^"\\]|\\.)*"/g, '');
  if (syntax.split(':').length - 1 !== fields.length)
    throw Error('Remove duplicate keys from the timecode file.');
  if (/[.eE]/.test(syntax)) throw Error('Use integer notation for the timecode version and stream.');
  return config;
}

function durationFrames(seconds: number, rate: ArtClockConfig['rate']) {
  const [n, d] = cadence(rate);
  return Math.ceil((seconds * n) / d);
}

/** Reserve a gap between the run's end and the next day's pre-roll. */
export function validateChaseDuration(duration: number, rate: ArtClockConfig['rate']): void {
  if (
    !types.includes(rate) ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    durationFrames(duration, rate) >= framesPerDay(rate) - durationFrames(1, rate)
  )
    throw Error('Allow more than one second between the show end and the next ArtTimeCode day.');
}

export type ArtClockSample = {
  state: 'waiting' | 'locking' | 'locked' | 'lost' | 'jump' | 'rate';
  locked: boolean;
  generation: number;
  position: number | null;
  code: string;
  ageMs: number | null;
  accepted: number;
  rejected: number;
};

const pair = (n: number) => String(n).padStart(2, '0');
function decode(packet: Uint8Array, stream: number) {
  if (
    !(packet instanceof Uint8Array) ||
    packet.length !== 19 ||
    header.some((n, i) => packet[i] !== n) ||
    packet[10] * 256 + packet[11] < 14 ||
    packet[13] !== stream
  )
    return;
  // Byte 12 is filler. The protocol asks receivers to ignore it.
  const rate = types[packet[18]];
  if (!rate) return;
  const code =
    pair(packet[17]) +
    ':' +
    pair(packet[16]) +
    ':' +
    pair(packet[15]) +
    (rate === '29.97df' ? ';' : ':') +
    pair(packet[14]);
  try {
    return { code, rate, frame: parseCode(code, rate) };
  } catch {
    return;
  }
}

/**
 * Follow complete frames on one selected input. Timestamps guard continuity
 * only. The clock never extrapolates between labels or opens an output.
 */
export class ArtClock {
  private readonly config: ArtClockConfig;
  private readonly origin: number;
  private readonly day: number;
  private readonly preRollFrom: number;
  private readonly period: number;
  private state: ArtClockSample['state'] = 'waiting';
  private generation = 0;
  private code = '';
  private frame = -1;
  private received = -Infinity;
  private now = -Infinity;
  private accepted = 0;
  private rejected = 0;
  private streak = 0;
  private predicted = 0;
  private firstArrival = 0;

  constructor(config: ArtClockConfig, duration = 0) {
    this.config = validateArtClock(config);
    const { start, rate } = this.config;
    validateChaseDuration(duration, rate);
    this.origin = parseCode(start, rate);
    this.day = framesPerDay(rate);
    // Time outside the running show belongs to the nearer boundary. Split
    // the unused part of each day equally between post-roll and pre-roll.
    this.preRollFrom = (this.day + durationFrames(duration, rate)) / 2;
    const [n, d] = cadence(rate);
    this.period = (1000 * d) / n;
  }

  private tick(nowMs: number) {
    if (!Number.isFinite(nowMs) || nowMs < 0 || nowMs < this.now) return false;
    this.now = nowMs;
    if (this.streak && nowMs - this.received >= 250) {
      this.streak = 0;
      this.state = 'lost';
      this.generation++;
    }
    return true;
  }

  receive(packet: Uint8Array, source: string, nowMs: number): void {
    const label =
      this.tick(nowMs) && source === this.config.source ? decode(packet, this.config.stream) : undefined;
    if (!label) {
      this.rejected++;
      return;
    }
    if (label.rate !== this.config.rate) {
      if (this.state !== 'rate') this.generation++;
      this.state = 'rate';
      this.streak = 0;
      this.rejected++;
      return;
    }
    const delta = (label.frame - this.frame + this.day) % this.day;
    if (this.frame >= 0 && !delta) {
      this.rejected++;
      return;
    }

    let jump = false;
    if (this.streak) {
      const due = this.predicted + delta * this.period;
      const error = nowMs - due;
      // Allow packet jitter. Bound the accumulated phase error too, so a
      // sustained flood of plausible consecutive labels cannot drive playback.
      // Three packets queued by the OS must not instantly establish a lock.
      jump =
        delta > 3 ||
        Math.abs(error) > 2 * this.period ||
        (this.streak === 2 && nowMs - this.firstArrival < (due - this.firstArrival) * 0.6);
      if (jump) {
        this.generation++;
        this.streak = 0;
      } else {
        this.predicted = due + error / 120;
      }
    }
    if (!this.streak) this.firstArrival = this.predicted = nowMs;
    this.streak++;
    this.state = jump ? 'jump' : this.streak >= 3 ? 'locked' : 'locking';
    this.accepted++;
    this.frame = label.frame;
    this.code = label.code;
    this.received = nowMs;
  }

  sample(nowMs: number): ArtClockSample {
    if (!this.tick(nowMs)) throw Error('Timecode samples need a finite, nonnegative monotonic timestamp.');
    const offset = (this.frame - this.origin + this.day) % this.day;
    const distance = offset >= this.preRollFrom ? offset - this.day : offset;
    const [n, d] = cadence(this.config.rate);
    return {
      state: this.state,
      locked: this.state === 'locked',
      generation: this.generation,
      position: this.frame < 0 ? null : (distance * d) / n,
      code: this.code,
      ageMs: this.frame < 0 ? null : nowMs - this.received,
      accepted: this.accepted,
      rejected: this.rejected,
    };
  }
}
