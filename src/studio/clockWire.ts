import { codeDigits, formatCode, framesPerDay, type Rate as ClockRate } from './timecode';
import { validateArtClock, type ArtClockConfig } from './artTimeCode';

type Rate = ArtClockConfig['rate'];
export const supported: Rate[] = ['24', '25', '29.97df', '30'];

export function timePackets(rate: Rate, frame: number, device: number, stream: number) {
  const type = supported.indexOf(rate);
  if (
    type < 0 ||
    !Number.isInteger(stream) ||
    stream < 0 ||
    stream > 255 ||
    !Number.isInteger(device) ||
    device < 0 ||
    device > 127
  )
    throw Error('Invalid clock destination or rate.');
  const [h, m, s, f] = codeDigits(frame, rate);
  const hr = h | (type << 5);
  const art = Uint8Array.of(65, 114, 116, 45, 78, 101, 116, 0, 0, 151, 0, 14, 0, stream, f, s, m, h, type);
  const locate = Uint8Array.of(240, 127, device, 1, 1, hr, m, s, f, 247);
  const quarter = Array.from({ length: 8 }, (_, i) => {
    const b = [f, s, m, hr][i >> 1];
    return Uint8Array.of(241, (i << 4) | (i & 1 ? b >> 4 : b & 15));
  });
  return { art, locate, quarter };
}

export function wireRate(rate: ClockRate): Rate {
  const match = supported.find((r) => r === rate);
  if (!match) throw Error('Choose 24, 25, 29.97 DF or 30 fps for MTC and ArtTimeCode.');
  return match;
}

export function playerClock(rate: ClockRate, origin: number, bind: string, source: string, stream: number) {
  return validateArtClock({
    version: 1,
    protocol: 'artnet',
    start: formatCode(origin, rate),
    rate: wireRate(rate),
    bind,
    source,
    stream,
  });
}

/** SMF type 0 with signed SMPTE division, 4 ticks/frame, no musical tempo.
 * Standalone MIDI system common bytes need an F7 escape event. The opening
 * full-frame SysEx ends explicitly so these events cannot be continuations.
 * Round odd lengths up to a whole 8-message cycle and retain its last tick.
 */
export function mtcTrack(rate: ClockRate, start: number, count: number, device: number, groups = '') {
  const r = wireRate(rate);
  if (!Number.isInteger(count) || count < 1 || count > framesPerDay(r))
    throw Error('Choose up to one day of MTC.');
  if (!Number.isInteger(start) || start < 0 || start >= framesPerDay(r))
    throw Error('Choose a valid MTC start within the day.');
  const first = timePackets(r, start, device, 0);
  const frames = Math.ceil(count / 2) * 2;
  if (groups && !/^[0-9a-f]{8}$/i.test(groups)) throw Error('Use eight hexadecimal digits for user bits.');
  const file = new Uint8Array(22 + 12 + (groups ? 17 : 0) + frames * 4 * 5 + 4);
  const division = [24, 25, 29, 30][supported.indexOf(r)];
  file.set([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 256 - division, 4, 77, 84, 114, 107]);
  new DataView(file.buffer).setUint32(18, file.length - 22);
  file.set([0, 0xf0, 9, ...first.locate.subarray(1)], 22);
  let p = 34;
  if (groups) {
    file.set([0, 0xf0, 14, 0x7f, device, 1, 2, ...Array.from(groups, (x) => parseInt(x, 16)), 0, 0xf7], p);
    p += 17;
  }
  for (let i = 0; i < frames; i += 2) {
    const quarter = timePackets(r, start + i, device, 0).quarter;
    for (let j = 0; j < 8; j++) {
      file[p++] = i || j ? 1 : 0;
      file[p++] = 0xf7;
      file[p++] = 2;
      file[p++] = 0xf1;
      file[p++] = quarter[j][1];
    }
  }
  file.set([1, 0xff, 0x2f, 0], p);
  return file;
}
