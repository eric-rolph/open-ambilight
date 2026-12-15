import { fps, parseCode, type Rate } from './timecode';

export type LtcFrame = {
  frame: number;
  code: string;
  /** Zero-based sample positions on this channel. End is exclusive. */
  start: number;
  end: number;
  reverse: boolean;
  drop: boolean;
  /** Raw hexadecimal groups 1–8, without assuming a date or text encoding. */
  groups?: string;
};

export function checkSampleRate(hz: number) {
  if (!Number.isInteger(hz) || hz < 16000 || hz > 384000)
    throw Error('Use an LTC audio sample rate from 16 to 384 kHz.');
}

/** Streaming SMPTE ST 12-1 §9 biphase mark receiver. A fixed 80-bit ring
 * retains partial words across audio callbacks, including backwards playback.
 * Codeword labels cannot distinguish 23.976 from 24 or 29.97 NDF from 30.
 * Select the source rate explicitly. */
export class LtcDecoder {
  private readonly period: number;
  private readonly centerRate: number;
  private readonly decay: number;
  private readonly bits = new Uint8Array(80);
  private readonly times = new Float64Array(80);
  private sample = 0;
  private zeros = 0;
  private dc = 0;
  private peak = 0;
  private prior = 0;
  private sign = 0;
  private crossing = 0;
  private edge = -1;
  private half = -1;
  private cursor = 0;
  private total = 0;
  private sync = 0;
  private reverseAt = -1;

  constructor(
    private readonly rate: Rate,
    sampleRate: number,
    // Offline files may end a segment at a digital mute. Live followers
    // must wait for the next confirmed edge instead of advancing on loss.
    private readonly recoverMute = false,
  ) {
    checkSampleRate(sampleRate);
    this.period = sampleRate / (80 * fps(rate));
    this.centerRate = 1 / (sampleRate * 0.012);
    this.decay = Math.exp(-1 / (sampleRate * 0.008));
  }

  private loseSync() {
    this.edge = this.half = this.reverseAt = -1;
    this.cursor = this.total = this.sync = 0;
  }
  reset() {
    this.loseSync();
    this.sample = this.zeros = this.dc = this.peak = this.prior = this.sign = this.crossing = 0;
  }

  /** The first edge of the following bit confirms the current bit. */
  private transition(now: number, output: LtcFrame[]) {
    const previous = this.edge;
    this.edge = now;
    if (previous < 0) return;
    const gap = (now - previous) / this.period;
    if (gap < 0.27 || gap > 1.3) {
      this.loseSync();
      this.edge = now;
    } else if (gap < 0.75) {
      if (this.half < 0) {
        this.half = previous;
        return;
      }
      const start = this.half;
      this.half = -1;
      if (Math.abs((now - start) / this.period - 1) > 0.28) {
        this.loseSync();
        this.edge = now;
        return;
      }
      this.bit(1, start, now, output);
    } else {
      // A full cell after an unmatched half-cell reacquires the boundary.
      if (this.half >= 0) {
        this.loseSync();
        this.edge = now;
      }
      this.bit(0, previous, now, output);
    }
  }

  private bit(value: number, start: number, end: number, output: LtcFrame[]) {
    this.bits[this.cursor] = value;
    this.times[this.cursor] = start;
    this.cursor = (this.cursor + 1) % 80;
    this.total++;
    this.sync = ((this.sync << 1) | value) & 65535;
    if (this.sync === 0xbffc) this.reverseAt = this.total + 64;
    const reverse = this.total === this.reverseAt;
    if (this.total < 80 || (!reverse && this.sync !== 0x3ffd)) return;
    const first = this.times[this.cursor];
    // Allow line-clock drift and resampling jitter, but reject gross rate
    // mismatches or words assembled across a dropout.
    if (Math.abs((end - first) / (80 * this.period) - 1) > 0.03) return;
    const read = (offset: number, n: number) => {
      let x = 0;
      for (let i = 0; i < n; i++) {
        const k = reverse ? 79 - offset - i : offset + i;
        x |= this.bits[(this.cursor + k) % 80] << i;
      }
      return x;
    };
    // Bit 10 is reserved outside the 30-label family. The polarity
    // correction bit is optional and is not a payload checksum.
    const drop = this.rate === '29.97df';
    if (Math.round(fps(this.rate)) === 30 && Boolean(read(10, 1)) !== drop) return;
    const pair = (off: number, n: number) => String(read(off + 8, n)) + String(read(off, 4));
    const code = pair(48, 2) + ':' + pair(32, 3) + ':' + pair(16, 3) + (drop ? ';' : ':') + pair(0, 2);
    try {
      const frame = parseCode(code, this.rate);
      let groups = '';
      for (let i = 4; i < 64; i += 8) groups += read(i, 4).toString(16);
      output.push({
        frame,
        code,
        start: Math.round(first),
        end: Math.round(end),
        drop,
        reverse,
        ...(groups === '00000000' ? {} : { groups: groups.toUpperCase() }),
      });
    } catch {
      // Invalid BCD, reserved frame number, or illegal dropped label. Wait
      // for another in-band sync word instead of synthesizing a timestamp.
    }
  }

  /** PCM samples from a single channel, nominally in [-1,1]. */
  push(samples: Float32Array): LtcFrame[] {
    const output: LtcFrame[] = [];
    for (let i = 0; i < samples.length; i++, this.sample++) {
      const x = samples[i];
      // A digital mute can end a complete word without another polarity
      // change. Distinguish a run of exact zeroes from an ordinary crossing.
      this.zeros = x === 0 ? this.zeros + 1 : 0;
      if (this.zeros >= 4) {
        if (this.zeros === 4) this.finish(this.sample - 3, output, this.recoverMute);
        continue;
      }
      if (!Number.isFinite(x)) {
        this.loseSync();
        this.sign = this.dc = this.peak = this.prior = 0;
        continue;
      }
      // DC tracking and a leaky peak detector set Schmitt thresholds.
      // Time the zero crossing itself rather than the delayed threshold.
      const v = x - this.dc;
      this.dc += v * this.centerRate;
      this.peak = Math.max(Math.abs(v), this.peak * this.decay);
      const threshold = Math.max(0.001, this.peak * 0.22);
      if ((v > 0 && this.prior <= 0) || (v < 0 && this.prior >= 0))
        this.crossing = this.sample - 0.5 - this.prior / (v - this.prior);
      if ((this.sign <= 0 && v > threshold) || (this.sign >= 0 && v < -threshold)) {
        this.transition(this.sign ? this.crossing : this.sample, output);
        this.sign = v > 0 ? 1 : -1;
      }
      this.prior = v;
    }
    return output;
  }

  private finish(end: number, output: LtcFrame[], recover: boolean) {
    // Measure the 79 preceding cells to account for clock drift even at
    // high sample rates. Never extrapolate beyond the recorded signal.
    if (recover && this.total >= 79) {
      const at = this.half >= 0 ? this.half : this.edge;
      const period = (at - this.times[(this.cursor + 1) % 80]) / 79;
      if (Math.abs(end - at - period) <= 1.1) this.transition(end, output);
    }
    this.loseSync();
    this.sign = this.dc = this.peak = this.prior = 0;
  }

  /** Only at EOF: a complete final bit can end without a following edge. */
  flush(): LtcFrame[] {
    const output: LtcFrame[] = [];
    this.finish(this.sample, output, true);
    this.zeros = 0;
    return output;
  }
}
