import { cadence, codeDigits, fps, framesPerDay, type Rate } from './timecode';
import { checkSampleRate } from './ltcDecoder';
export { LtcDecoder, type LtcFrame } from './ltcDecoder';
export { inspectLtc, type LtcReport } from './ltcInspect';

// SMPTE ST 12-1:2014 §9, tables 2, 3 and 5.
// https://pub.smpte.org/latest/st12-1/st0012-1-2014.pdf
const sync = Uint8Array.from([0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1]);

/** Binary groups 1–8 in transmission order, BGF=000 (uninterpreted). */
export function ltcWord(frame: number, rate: Rate = '30', groups = '00000000'): Uint8Array {
  if (!/^[\da-f]{8}$/i.test(groups)) throw Error('Use eight hexadecimal digits for user bits.');
  const bits = new Uint8Array(80);
  for (let i = 0; i < 8; i++) {
    const nibble = parseInt(groups[i], 16);
    for (let b = 0; b < 4; b++) bits[8 * i + 4 + b] = (nibble >> b) & 1;
  }
  const digits = codeDigits(frame, rate);
  for (let pair = 0; pair < 4; pair++) {
    const value = digits[3 - pair];
    const units = value % 10,
      tens = Math.floor(value / 10);
    for (let i = 0; i < 4; i++) {
      bits[16 * pair + i] = (units >> i) & 1;
      bits[16 * pair + 8 + i] = (tens >> i) & 1;
    }
  }
  bits[10] = rate === '29.97df' ? 1 : 0;
  bits.set(sync, 64);
  // The complete word has even parity to stabilize sync polarity.
  let correction = 0;
  for (const bit of bits) correction ^= bit;
  bits[rate === '25' ? 59 : 27] = correction;
  return bits;
}

/** Limit export to one hour or the 48 kHz one-hour PCM byte budget. */
export function maxFrames(rate: Rate = '30', sampleRate = 48000) {
  checkSampleRate(sampleRate);
  return Math.floor(Math.min(3600, 172800000 / sampleRate) * fps(rate));
}

function header(samples: number, sampleRate: number) {
  const data = new DataView(new ArrayBuffer(44));
  data.setUint32(0, 0x52494646); // RIFF
  data.setUint32(4, 36 + samples * 2, true);
  data.setUint32(8, 0x57415645); // WAVE
  data.setUint32(12, 0x666d7420); // fmt
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, sampleRate, true);
  data.setUint32(28, sampleRate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461); // data
  data.setUint32(40, samples * 2, true);
  return data.buffer;
}

/** Non-playing mono PCM16 WAV. The count is frames, not seconds. Every
 * edge is located from the absolute half-bit index to avoid accumulated
 * rounding drift at e.g. 44.1 kHz / 30000:1001. */
export function ltcWav(
  startFrame: number,
  count: number,
  rate: Rate = '30',
  sampleRate = 48000,
  groups = '00000000',
): Blob {
  const max = maxFrames(rate, sampleRate);
  if (!Number.isSafeInteger(startFrame) || startFrame < 0 || startFrame >= framesPerDay(rate))
    throw Error('Choose a valid LTC start address within one day.');
  if (!Number.isInteger(count) || count < 1 || count > max)
    throw Error('Export 1 to ' + max + ' LTC frames at this sample rate.');
  const [numerator, denominator] = cadence(rate);
  const interval = (sampleRate * denominator) / (numerator * 160);
  const boundary = (frame: number) => Math.round((frame * sampleRate * denominator) / numerator);
  const parts: BlobPart[] = [header(boundary(count), sampleRate)];
  const amplitude = 8192;
  // 10–90% rise/fall of 40 µs, centered on the transition. Interpolate
  // fractional edges instead of snapping them to whole audio samples.
  const radius = sampleRate * 0.000025;
  for (let block = 0; block < count; block += 128) {
    const last = Math.min(block + 128, count);
    const offset = boundary(block),
      n = boundary(last) - offset;
    const buffer = new ArrayBuffer(n * 2);
    const pcm = new DataView(buffer);
    let level = -amplitude,
      cursor = 0;
    const edge = (halfBit: number) => {
      const x = halfBit * interval - offset;
      const first = Math.min(n, Math.ceil(x - radius - 0.5)),
        end = Math.min(n, Math.ceil(x + radius - 0.5));
      while (cursor < first) pcm.setInt16(2 * cursor++, level, true);
      level = -level;
      while (cursor < end) {
        pcm.setInt16(2 * cursor, Math.round((level * (cursor + 0.5 - x)) / radius), true);
        cursor++;
      }
    };
    for (let i = block; i < last; i++) {
      const bits = ltcWord(startFrame + i, rate, groups);
      for (let b = 0; b < 80; b++) {
        edge(160 * i + 2 * b);
        if (bits[b]) edge(160 * i + 2 * b + 1);
      }
    }
    // Include the first half of the next clock transition, even at block
    // boundaries. Correction parity gives each word the same initial sign.
    edge(160 * last);
    parts.push(new Blob([buffer]));
  }
  return new Blob(parts, { type: 'audio/wav' });
}
