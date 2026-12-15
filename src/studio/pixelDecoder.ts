import type { Personality } from './personalities';

/**
 * A logical span of ENTTEC Pixelator Mini (70067) input, in cable order.
 * The show supplies the surface geometry. See docs/pixel-decoder.md for
 * controller settings, port sharing and the source of the RGB layout.
 */
export function pixelDecoder(cells: 8 | 64): Personality {
  if (cells !== 8 && cells !== 64) throw Error('Choose an 8- or 64-pixel RGB segment.');
  const rgb = ['red', 'green', 'blue'] as const;
  return {
    manufacturer: 'ENTTEC',
    name: 'Pixelator Mini 70067 · port segment',
    mode: `${cells} pixels · 8-bit RGB · group 1`,
    cells,
    // The schema requires positive ranges. No movement channels are mapped.
    panRange: 1,
    tiltRange: 1,
    channels: Array.from({ length: cells * 3 }, (_, i) => {
      const cell = Math.floor(i / 3) + 1;
      const role = rgb[i % 3];
      return { name: `Pixel ${cell} ${role}`, role, cell };
    }),
  };
}
