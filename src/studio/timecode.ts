// SMPTE ST 12-1 §§5–7. A frame count is elapsed pictures, not label ticks.
// Rates with fractional cadence still have 24 or 30 nominal labels/second.
export const rates = ['23.976', '24', '25', '29.97', '29.97df', '30'] as const;
export type Rate = (typeof rates)[number];

/** Exact rate for sample-accurate conversion. */
export function cadence(rate: Rate): readonly [number, number] {
  switch (rate) {
    case '23.976':
      return [24000, 1001];
    case '24':
      return [24, 1];
    case '25':
      return [25, 1];
    case '29.97':
    case '29.97df':
      return [30000, 1001];
    case '30':
      return [30, 1];
    default:
      throw Error('Choose a supported timecode frame rate.');
  }
}

export function fps(rate: Rate = '30') {
  const [n, d] = cadence(rate);
  return n / d;
}

const tenMinutes = 18000 - 18;
export function framesPerDay(rate: Rate = '30') {
  return rate === '29.97df' ? 144 * tenMinutes : 86400 * Math.round(fps(rate));
}

export function codeDigits(frames: number, rate: Rate): [number, number, number, number] {
  if (!Number.isSafeInteger(frames)) throw Error('Use a whole frame number.');
  const day = framesPerDay(rate);
  let label = ((frames % day) + day) % day;
  if (rate === '29.97df') {
    // Each ten-minute block starts with 1,800 frames. The other nine
    // minutes contain 1,798 frames, with no labels 00 or 01 at second 0.
    const blocks = Math.floor(label / tenMinutes);
    const shortMinutes = Math.max(0, Math.floor(((label % tenMinutes) - 2) / 1798));
    label += blocks * 18 + shortMinutes * 2;
  }
  const nominal = Math.round(fps(rate));
  const s = Math.floor(label / nominal);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, label % nominal];
}

const pair = (n: number) => String(n).padStart(2, '0');
export function formatCode(frames: number, rate: Rate = '30'): string {
  const [h, m, s, f] = codeDigits(frames, rate);
  return [h, m, s].map(pair).join(':') + (rate === '29.97df' ? ';' : ':') + pair(f);
}

export function parseCode(text: string, rate: Rate = '30'): number {
  const nominal = Math.round(fps(rate));
  const drop = rate === '29.97df';
  const match = typeof text === 'string' && /^(\d\d):(\d\d):(\d\d)([:;])(\d\d)$/.exec(text);
  if (!match || match[4] !== (drop ? ';' : ':'))
    throw Error(drop ? 'Use drop-frame timecode HH:MM:SS;FF.' : 'Use timecode HH:MM:SS:FF.');
  const h = +match[1],
    m = +match[2],
    s = +match[3],
    f = +match[5];
  if (h > 23 || m > 59 || s > 59 || f >= nominal)
    throw Error('Use 00–23 hours, 00–59 minutes and seconds, and frames 00–' + (nominal - 1) + '.');
  if (drop && m % 10 !== 0 && s === 0 && f < 2)
    throw Error('Drop-frame skips ;00 and ;01 at each minute except every tenth minute.');
  const minutes = h * 60 + m;
  const skipped = drop ? 2 * (minutes - Math.floor(minutes / 10)) : 0;
  return (minutes * 60 + s) * nominal + f - skipped;
}
