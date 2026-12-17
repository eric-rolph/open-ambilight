import type { Colors } from './model';

// Persist the opt-in origin on the look, including after version replay and
// native show reload. The message never identifies an artist or example.
export const artistReason = 'Artist direction applied. To try another preference, start with the unpersonalized version.';

// Editing one parameter invalidates the old explanation. Keep the provenance
// of a personalized look so another pass cannot stack the numeric adjustments.
export function clearArcExplanation(arc: ArcLook) {
  if (arc.reason !== artistReason) delete arc.reason;
}

export type ArcPalette =
  | 'source'
  | 'ember'
  | 'glacier'
  | 'orchid'
  | 'citrus'
  | 'lagoon'
  | 'rose'
  | 'gold'
  | 'prism'
  | 'moon'
  | 'jade'
  | 'ultraviolet'
  | 'rainbow';
export type ArcShape = 'steady' | 'rise' | 'fall' | 'strike' | 'swell' | 'echo' | 'breathe';
export type ArcLook = {
  level: number;
  motion: number;
  width: number;
  palette: ArcPalette;
  shape: ArcShape;
  locked?: boolean;
  reason?: string;
};

export const arcPalettes: Record<ArcPalette, string> = {
  source: 'Source',
  ember: 'Ember',
  glacier: 'Glacier',
  orchid: 'Orchid',
  citrus: 'Citrus',
  lagoon: 'Lagoon',
  rose: 'Rose',
  gold: 'Gold',
  prism: 'Prism',
  moon: 'Moon',
  jade: 'Jade',
  ultraviolet: 'Ultraviolet',
  rainbow: 'Rainbow',
};
export const arcShapes: Record<ArcShape, string> = {
  steady: 'Steady',
  rise: 'Rise',
  fall: 'Fall',
  strike: 'Strike',
  swell: 'Swell',
  echo: 'Echo',
  breathe: 'Breathe',
};

// Shadow, body and accent. Adjacent layers rotate the roles so highlights
// land on different fixtures without altering linked source swatches.
const colors: Record<Exclude<ArcPalette, 'source'>, Colors> = {
  ember: ['#ca0738', '#ff5213', '#ffd778'],
  glacier: ['#2849ff', '#12cdff', '#d6fffc'],
  orchid: ['#632bea', '#ff32c6', '#ffb59c'],
  citrus: ['#ff5416', '#ffd513', '#bcff3d'],
  lagoon: ['#1745bc', '#04d1c0', '#a9ffda'],
  rose: ['#bd1257', '#ff5276', '#ffe0ca'],
  gold: ['#cc5310', '#ffae15', '#fff3bc'],
  prism: ['#ff237b', '#612fff', '#15efda'],
  moon: ['#29359a', '#7d99ff', '#fff7e8'],
  jade: ['#006a6a', '#0ee783', '#dcff85'],
  ultraviolet: ['#401ad7', '#9c29ff', '#5cd5ff'],
  rainbow: ['#ff2345', '#29f474', '#644aff'],
};
export function arcColors(palette: ArcPalette): Colors | undefined {
  return palette === 'source' ? undefined : [...colors[palette]];
}
export function neutralArc(): ArcLook {
  return { level: 100, motion: 100, width: 100, palette: 'source', shape: 'steady' };
}

const fields = new Set(['level', 'motion', 'width', 'palette', 'shape', 'locked', 'reason']);
export function validateArc(value: unknown): asserts value is ArcLook {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw Error('Use plain song arc settings.');
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !fields.has(key) || !field?.enumerable || !('value' in field))
      throw Error('Unexpected song arc field.');
  }
  const a = value as ArcLook;
  for (const key of ['level', 'motion', 'width'] as const) {
    const n = a[key];
    if (!Object.hasOwn(a, key) || !Number.isInteger(n) || n < 0 || n > 100)
      throw Error('Song arc ' + key + ' must be a whole percentage from 0 to 100.');
  }
  if (
    !Object.hasOwn(a, 'palette') ||
    typeof a.palette !== 'string' ||
    !Object.hasOwn(arcPalettes, a.palette) ||
    !Object.hasOwn(a, 'shape') ||
    typeof a.shape !== 'string' ||
    !Object.hasOwn(arcShapes, a.shape)
  )
    throw Error('Choose a known song arc palette and shape.');
  if (Object.hasOwn(a, 'locked') && typeof a.locked !== 'boolean')
    throw Error('Song arc lock must be true or false.');
  if (
    Object.hasOwn(a, 'reason') &&
    (typeof a.reason !== 'string' ||
      !a.reason ||
      a.reason !== a.reason.trim() ||
      a.reason.length > 160 ||
      /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(a.reason))
  )
    throw Error('Use a single line of 1–160 characters for the song arc reason.');
}

/** Envelopes are evaluated at cue age. Hold the last value through the
 * outgoing fade, including when a GO happens after the nominal cue end. */
export function arcLevel(arc: ArcLook, beat: number, durationBeats: number): number {
  const level = arc.level / 100;
  if (!level || arc.shape === 'steady') return level;
  const length = Number.isFinite(durationBeats) && durationBeats > 0 ? durationBeats : 1;
  const t = Number.isFinite(beat) ? Math.max(0, Math.min(beat, length)) : 0;
  const u = t / length;
  const smooth = u * u * (3 - 2 * u);
  switch (arc.shape) {
    case 'rise':
      return level * (0.18 + 0.82 * smooth);
    case 'fall':
      return level * (1 - 0.82 * smooth);
    case 'strike': {
      // Punch the downbeat, briefly duck for contrast, then sustain the drop.
      const p = Math.min(1, t / Math.min(2, length));
      const hit = Math.max(0, 1 - p / 0.18);
      const tail = Math.max(0, (p - 0.18) / 0.82);
      return level * (0.55 + 0.45 * hit ** 2 + 0.31 * tail * tail * (3 - 2 * tail));
    }
    case 'swell':
      return level * (0.2 + 0.8 * Math.sin(Math.PI * u) ** 2);
    case 'echo': {
      const pulse = Math.cos((Math.PI * t) / Math.min(1, length)) ** 4;
      return level * (0.56 + 0.44 * pulse * Math.exp(-2.6 * u));
    }
    case 'breathe':
      return level * (0.52 + 0.48 * Math.sin((Math.PI * t) / Math.min(4, length)) ** 2);
  }
}
