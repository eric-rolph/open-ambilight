import type { GoboWheel, Rotation } from './goboSlots';

// VL3600 Profile IP DMX map pp. 2–6. The selector picks the drive's
// interpretation. No part of the 16-bit word alone indicates index vs spin.
export const isVl = (catalog?: string) => catalog === 'vl3600-49' || catalog === 'vl3600-54';

export const vlNames = {
  fixedGobo: 'Fixed gobo', indexedGobo: 'Gobo 2', secondGobo: 'VLFX',
  prism1: 'Triangular prism', prism2: 'Flat prism',
};

// The prisms are cue-only. They are never passive patch defaults.
export const vlInserts: Record<string, Record<number, string>> = {
  'Triangular prism': { 0: 'Open', 8: 'Three facets' },
  'Flat prism': { 0: 'Open', 8: 'Four facets' },
};

const stride = (key: GoboWheel) => key === 'indexedGobo' ? 40 : key === 'secondGobo' ? 80 : 5;
export function vlSelector(key: GoboWheel, detent: number, motion?: Rotation) {
  if (!detent || !motion || motion.kind === 'index') return detent;
  return detent + stride(key) * (motion.stepped ? 2 : 1);
}

export const vlHome = 32767;
export function vlWord(motion?: Rotation) {
  if (!motion) return vlHome;
  if (motion.kind === 'index') return Math.round(65535 * motion.percent / 100);
  const speed = (motion.percent - 1) / 99;
  return motion.kind === 'forward'
    ? 32781 + Math.round(32754 * speed)
    : 32756 - Math.round(32756 * speed);
}

// Accept the entire chart interval, even when an external console chooses
// a different in-band byte. Return undefined for reserved selectors.
export function readVl(key: GoboWheel, selector: number, word: number) {
  if (key === 'fixedGobo')
    return { slot: selector >= 231 ? 0 : Math.floor(selector / 21), suffix: '' };
  const prism = key === 'prism1' || key === 'prism2';
  if (prism && selector > 20) return;
  const step = stride(key);
  const start = prism ? 6 : key === 'secondGobo' ? 0 : 1;
  const bank = Math.min(2, Math.floor(Math.max(0, selector - start) / step));
  const local = selector - bank * step;
  const first = key === 'secondGobo' ? 11 : 6;
  if (local < first || (!prism && local >= (key === 'secondGobo' ? 80 : 41)))
    return { slot: 0, suffix: '' };
  const slot = 1 + Math.floor((local - first) / (key === 'secondGobo' ? 23 : 5));
  if (!bank) return { slot, suffix: word === vlHome ? '' : '@index' + Math.round(word * 100 / 65535) };
  if (word >= 32757 && word <= 32780) return { slot, suffix: undefined };
  const rate = word < 32757 ? (32756 - word) / 32756 : (word - 32781) / 32754;
  const suffix = (bank === 2 ? '@step' : '@') + (word < 32757 ? 'reverse' : 'forward') +
    (1 + Math.round(rate * 99));
  return { slot, suffix };
}
