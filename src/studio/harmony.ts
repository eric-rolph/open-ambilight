import { hexToRgb, hsvToRgb } from '../engine/math';
import type { Colors } from './model';

export const schemes = {
  analogous: 'Analogous',
  complement: 'Complementary',
  split: 'Split complementary',
  triad: 'Triadic',
  jewel: 'Jewel tones',
  pearl: 'Pastels',
  tonal: 'Monochromatic',
  ember: 'Warm & cool',
};
export type Rule = keyof typeof schemes;
export function hue(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  const hi = Math.max(r, g, b),
    d = hi - Math.min(r, g, b);
  if (!d) return 0;
  return ((hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360;
}
export function pigment(deg: number, s = 0.92, v = 1) {
  return (
    '#' +
    hsvToRgb(deg / 360, s, v)
      .map((x) =>
        Math.round(x * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
export function shift(hex: string, degrees: number) {
  const rgb = hexToRgb(hex),
    v = Math.max(...rgb);
  return pigment(hue(hex) + degrees, v ? 1 - Math.min(...rgb) / v : 0, v);
}
// Value and chroma are deliberately unequal. Keep a shadow, a body color
// and a brighter accent so the three parts still read from a distance.
export function harmony(h: number, rule: Rule): Colors {
  const c = (a: number, s: number, v = 1) => pigment(h + a, s, v);
  switch (rule) {
    case 'analogous':
      return [c(-32, 0.98, 0.73), c(0, 0.92), c(32, 0.62)];
    case 'complement':
      return [c(0, 0.98, 0.69), c(0, 0.62), c(180, 0.93)];
    case 'split':
      return [c(0, 0.97, 0.89), c(148, 0.88), c(212, 0.7)];
    case 'triad':
      return [c(0, 0.96, 0.84), c(120, 0.86), c(240, 0.93)];
    case 'jewel':
      return [c(-52, 0.99, 0.42), c(0, 0.97, 0.83), c(84, 0.89)];
    case 'pearl':
      return [c(-30, 0.56, 0.88), c(15, 0.35), c(128, 0.32)];
    case 'tonal':
      return [c(0, 0.98, 0.24), c(0, 0.96, 0.93), c(0, 0.21)];
    case 'ember':
      return [c(-16, 0.98, 0.48), c(35, 0.93), c(175, 0.52)];
  }
}
const names = [
  'Ruby',
  'Tangerine',
  'Citron',
  'Lime',
  'Emerald',
  'Mint',
  'Cyan',
  'Azure',
  'Indigo',
  'Iris',
  'Orchid',
  'Rose',
];
export const library = (Object.keys(schemes) as Rule[]).flatMap((rule) =>
  names.map((name, i) => ({
    name: name + ' · ' + schemes[rule],
    colors: harmony(i * 30, rule),
    rule,
  })),
);
export const collections: { name: string; colors: Colors }[] = [
  { name: 'Electric orchard', colors: ['#3914ab', '#ff1877', '#d2ff2d'] },
  { name: 'Sun on ice', colors: ['#1633bb', '#00eaff', '#ffbc51'] },
  { name: 'Tokyo rain', colors: ['#3c087a', '#fe1885', '#23ffe8'] },
  { name: 'Oil slick', colors: ['#072257', '#06f49a', '#cc32ff'] },
  { name: 'Garnet sky', colors: ['#5f0025', '#ff4021', '#74baff'] },
  { name: 'Fireflies', colors: ['#052c27', '#05e19e', '#ffef70'] },
  { name: 'Late summer', colors: ['#a62779', '#ff7629', '#ffe3ae'] },
  { name: 'Polar bloom', colors: ['#142392', '#5efadb', '#e4a3ff'] },
  { name: 'Mercury', colors: ['#121634', '#5783a5', '#e2fbff'] },
  { name: 'Foil & flame', colors: ['#fa3216', '#ffb609', '#39e4ff'] },
  { name: 'Acid glass', colors: ['#4d18ff', '#bbff09', '#03ffd5'] },
  { name: 'Vermilion', colors: ['#40031c', '#ec0c32', '#ff623e'] },
];
