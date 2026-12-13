import { type Colors, type Layer, type Show } from './model';
import { type Choreography, validateChoreography } from './choreography';
import { boundedLength, cueBeats, leadOf, roleFor } from './figures';
import type { Index } from './motionEdit';
import type { Scene } from './songScan';
import { unlinkLayer } from './library';

type Pattern = {
  title: string;
  effect: Layer['effect'];
  beats: number;
  width: number;
  // Fraction of phrase, intensity multiplier, hue offset
  points: [number, number, number][];
  signal?: Layer['signal'];
  once?: boolean;
};

export const patterns = {
  lantern: {
    title: 'Lantern glow',
    effect: 'wash',
    beats: 16,
    width: 0.36,
    points: [
      [0, 0.72, 0],
      [0.35, 0.93, 5],
      [0.55, 0.87, 3],
      [0.77, 1, -3],
      [1, 0.72, 0],
    ],
  },
  key: {
    title: 'Warm special',
    effect: 'solid',
    beats: 8,
    width: 0,
    points: [
      [0, 0.76, 0],
      [0.6, 1, 0],
      [1, 0.94, 0],
    ],
    once: true,
  },
  veil: {
    title: 'Long dissolve',
    effect: 'aurora',
    beats: 32,
    width: 0.8,
    points: [
      [0, 0.45, -8],
      [0.38, 0.82, 0],
      [0.66, 0.92, 20],
      [1, 0.45, -8],
    ],
  },
  stars: {
    title: 'Star field',
    effect: 'constellation',
    beats: 16,
    width: 0.46,
    points: [
      [0, 0.6, 0],
      [0.3, 0.97, -12],
      [0.55, 0.77, 8],
      [0.85, 1, 0],
      [1, 0.6, 0],
    ],
  },
  sparkle: {
    title: 'Fine sparkle',
    effect: 'spark',
    beats: 8,
    width: 0.54,
    signal: 'treble',
    points: [
      [0, 0.7, 0],
      [0.2, 1, 12],
      [0.5, 0.66, -8],
      [0.65, 0.96, -12],
      [1, 0.7, 0],
    ],
  },
  echo: {
    title: 'Pulse & answer',
    effect: 'pulse',
    beats: 4,
    width: 0.36,
    signal: 'bass',
    points: [
      [0, 1, 0],
      [0.18, 0.66, -5],
      [0.38, 0.82, 12],
      [0.5, 0.6, 5],
      [0.76, 0.96, -12],
      [0.9, 0.56, 0],
      [1, 1, 0],
    ],
  },
  bulbs: {
    title: 'Chasing bulbs',
    effect: 'marquee',
    beats: 8,
    width: 0.57,
    points: [
      [0, 0.77, 0],
      [0.25, 1, 0],
      [0.48, 0.65, 4],
      [0.75, 0.94, -4],
      [1, 0.77, 0],
    ],
  },
  comet: {
    title: 'Comet tails',
    effect: 'cascade',
    beats: 8,
    width: 0.36,
    signal: 'snareOnset',
    points: [
      [0, 1, 0],
      [0.32, 0.5, 5],
      [0.5, 0.93, 12],
      [0.77, 0.67, 16],
      [1, 1, 0],
    ],
  },
  split: {
    title: 'Mirror race',
    effect: 'mirror',
    beats: 4,
    width: 0.44,
    signal: 'kickOnset',
    points: [
      [0, 1, 0],
      [0.38, 0.65, -15],
      [0.5, 0.94, 0],
      [0.86, 0.63, 16],
      [1, 1, 0],
    ],
  },
  tide: {
    title: 'Rolling curtain',
    effect: 'curtain',
    beats: 16,
    width: 0.73,
    points: [
      [0, 0.54, 0],
      [0.36, 1, -10],
      [0.72, 0.82, 8],
      [1, 0.54, 0],
    ],
  },
  prism: {
    title: 'Rainbow ribbon',
    effect: 'rainbow',
    beats: 16,
    width: 0.84,
    points: [
      [0, 0.82, 0],
      [0.24, 1, 16],
      [0.62, 0.85, -4],
      [0.8, 1, -18],
      [1, 0.82, 0],
    ],
  },
  neon: {
    title: 'Neon steps',
    effect: 'blocks',
    beats: 8,
    width: 0.48,
    signal: 'mid',
    points: [
      [0, 0.88, 0],
      [0.24, 0.62, -8],
      [0.35, 1, 5],
      [0.64, 0.73, 0],
      [0.84, 0.95, 8],
      [1, 0.88, 0],
    ],
  },
  trace: {
    title: 'Twin tracers',
    effect: 'tracer',
    beats: 8,
    width: 0.42,
    points: [
      [0, 0.73, 0],
      [0.4, 0.89, 12],
      [0.5, 1, 20],
      [0.85, 0.57, -12],
      [1, 0.73, 0],
    ],
  },
  spiral: {
    title: 'Spiral lift',
    effect: 'vortex',
    beats: 8,
    width: 0.72,
    signal: 'buildTension',
    points: [
      [0, 0.43, -36],
      [0.48, 0.65, -12],
      [0.75, 0.72, 0],
      [0.94, 1, 15],
      [1, 0.61, 15],
    ],
    once: true,
  },
  swell: {
    title: 'Swell',
    effect: 'wash',
    beats: 8,
    width: 0.8,
    points: [
      [0, 0.38, -6],
      [0.48, 0.65, -3],
      [0.88, 0.99, 0],
      [1, 0.92, 0],
    ],
    once: true,
  },
  burst: {
    title: 'Impact rings',
    effect: 'impact',
    beats: 4,
    width: 0.55,
    signal: 'dropImpact',
    points: [
      [0, 1, 0],
      [0.27, 0.65, 12],
      [0.4, 0.96, 0],
      [0.73, 0.84, -15],
      [1, 1, 0],
    ],
  },
  hush: {
    title: 'Pull back',
    effect: 'wash',
    beats: 4,
    width: 0.25,
    points: [
      [0, 0.7, 0],
      [0.6, 0.45, -6],
      [1, 0.18, -12],
    ],
    once: true,
  },
  // Only selected by hand. Two intensity accents, no repeat or shutter channel.
  double: {
    title: 'Double strobe accent',
    effect: 'wash',
    beats: 4,
    width: 0.64,
    points: [
      [0, 1, 0],
      [0.12, 0.44, 0],
      [0.45, 0.44, 0],
      [0.5, 1, 0],
      [0.62, 0.44, 0],
      [1, 0.44, 0],
    ],
    once: true,
  },
} satisfies Record<string, Pattern>;
export type Look = keyof typeof patterns;
type Recipe = {
  title: string;
  description: string;
  opening: Colors;
  peak: Colors;
  // Intro, groove, build, release, finale
  sequence: [Look, Look, Look, Look, Look];
};
export const styles = {
  canyon: {
    title: 'Live · Bass concert',
    description: 'Cobalt stars gather into a violet spiral. Amber rings answer the downbeat.',
    opening: ['#161a79', '#713cff', '#27e8ff'],
    peak: ['#ff9825', '#ff4166', '#fff3be'],
    sequence: ['stars', 'split', 'spiral', 'burst', 'comet'],
  },
  band: {
    title: 'Live · Rock band',
    description: 'Copper front light, indigo shadows and pearl accents follow the snare.',
    opening: ['#ef7d40', '#483d99', '#ba335e'],
    peak: ['#ffe4b6', '#e64b22', '#fbb75e'],
    sequence: ['lantern', 'echo', 'swell', 'comet', 'split'],
  },
  musical: {
    title: 'Theatre · Musical',
    description: 'A steady, warm entrance moves through curtain folds to a marquee bow.',
    opening: ['#ffe1b1', '#ac495b', '#663073'],
    peak: ['#ffc857', '#f86f54', '#fff2d2'],
    sequence: ['key', 'lantern', 'swell', 'tide', 'bulbs'],
  },
  drama: {
    title: 'Theatre · Drama',
    description: 'Muted blue scenic washes give way to a held amber special.',
    opening: ['#2a425c', '#62799a', '#908cac'],
    peak: ['#ffcf99', '#ef9066', '#bf6552'],
    sequence: ['veil', 'lantern', 'swell', 'key', 'lantern'],
  },
  snow: {
    title: 'Holiday · Snow garden',
    description: 'Icy stars, glinting pixels and soft gold over a winter blue base.',
    opening: ['#174a99', '#65d5fe', '#f4ffff'],
    peak: ['#ffcf6d', '#ffefce', '#97e9ff'],
    sequence: ['stars', 'sparkle', 'veil', 'comet', 'bulbs'],
  },
  candy: {
    title: 'Holiday · Candy lights',
    description: 'Peppermint chases with emerald bulbs and a twinkling finale.',
    opening: ['#e12b39', '#fff1cd', '#09915d'],
    peak: ['#13c986', '#ffd95a', '#ff324a'],
    sequence: ['lantern', 'bulbs', 'trace', 'neon', 'sparkle'],
  },
  harvest: {
    title: 'Holiday · Haunted porch',
    description: 'An amethyst fog of light rolls into pumpkin orange and acid green.',
    opening: ['#481284', '#3d3fab', '#ae58ff'],
    peak: ['#ff790c', '#8edb23', '#ef3c1b'],
    sequence: ['veil', 'stars', 'tide', 'trace', 'spiral'],
  },
  stone: {
    title: 'Architecture · Limestone',
    description: 'A slow dusk-to-dawn wash for walls and columns. No audio dependency.',
    opening: ['#294663', '#52798c', '#b8947c'],
    peak: ['#fbb685', '#ffd39d', '#fef2d9'],
    sequence: ['lantern', 'veil', 'swell', 'lantern', 'swell'],
  },
  gallery: {
    title: 'Architecture · Glass',
    description: 'Silver, jade and ocean blue trace the edges of a façade.',
    opening: ['#164368', '#44b0be', '#b8ddea'],
    peak: ['#38dfae', '#a2f5de', '#8764fc'],
    sequence: ['veil', 'tide', 'swell', 'trace', 'veil'],
  },
  arcade: {
    title: 'Pixels · Arcade',
    description: 'High-contrast color blocks and mirrored races resolve into a spectrum.',
    opening: ['#ff2a98', '#3b2cff', '#21e5ed'],
    peak: ['#eaff2e', '#ff3873', '#47d1ff'],
    sequence: ['trace', 'neon', 'spiral', 'split', 'prism'],
  },
  reef: {
    title: 'Pixels · Coral reef',
    description: 'Aqua ribbons recede into a field of pink and orange sparks.',
    opening: ['#007d9e', '#2af9c1', '#4051be'],
    peak: ['#ff6d69', '#ef228b', '#ffb346'],
    sequence: ['veil', 'comet', 'tide', 'sparkle', 'stars'],
  },
  gala: {
    title: 'Event · First dance',
    description: 'An intimate rose and champagne entrance opens into floating stars.',
    opening: ['#e596ac', '#c8a7ed', '#8a7ab6'],
    peak: ['#ffdfa0', '#feadc9', '#fff5dd'],
    sequence: ['lantern', 'veil', 'swell', 'stars', 'sparkle'],
  },
} satisfies Record<string, Recipe>;
export type Style = keyof typeof styles;
export type LookOptions = {
  style: Style;
  pattern: Look | 'score';
  palette: 'style' | 'current' | Colors;
  localColor?: boolean;
  pace: 'fit' | 'normal' | 'slow' | 'fast';
};

function direction(scene: Scene, recipe: Recipe, variant: number, lead: boolean): Look {
  const [open, body, rise, drop, bow] = recipe.sequence;
  switch (scene) {
    case 'intro':
      return open;
    case 'groove':
      return !lead && variant % 2 ? open : body;
    case 'build':
      return lead ? rise : body;
    case 'suspense':
    case 'outro':
      return 'hush';
    case 'breakdown':
      return open;
    case 'drop':
      return lead ? drop : variant % 2 ? body : rise;
    case 'finale':
      return lead ? bow : drop;
  }
}
function sectionFor(show: Show, i: number): Scene {
  const c = show.cues[i];
  const scene = roleFor(c);
  if (
    scene !== 'groove' ||
    show.cues.length === 1 ||
    [c.name, c.notes.split(' · ')[0]].some((t) => t.trim().toLowerCase() === 'groove')
  )
    return scene;
  // Untagged scripts still get a distinct opening, a rise into a brighter
  // cue, and a final return. The source cues and GO times remain unmodified.
  if (!i) return 'intro';
  if (i === show.cues.length - 1) return 'finale';
  const energy = (n: number) => Math.max(0, ...show.cues[n].layers.map((l) => (l.enabled ? l.level : 0)));
  const here = energy(i);
  if (here - energy(i - 1) > 0.18) return 'drop';
  if (energy(i + 1) - here > 0.18) return 'build';
  if (energy(i - 1) - here > 0.18) return 'breakdown';
  return 'groove';
}
export function lookFor(show: Show, index: Index, options: LookOptions) {
  const cue = show.cues[index.cue],
    layer = cue.layers[index.layer];
  const scene = sectionFor(show, index.cue),
    recipe = styles[options.style],
    variant = cue.phraseFamily ?? index.cue;
  const lead = leadOf(cue) === index.layer;
  const kind =
    options.pattern === 'score' ? direction(scene, recipe, variant + index.layer, lead) : options.pattern;
  const pattern: Pattern = patterns[kind];
  const peak = scene === 'drop' || scene === 'finale';
  const base = peak ? recipe.peak : recipe.opening;
  const other = peak ? recipe.opening : recipe.peak;
  const steady = options.palette === 'current' || (!!layer.links?.color && !options.localColor);
  const palette: Colors = steady
    ? layer.colors
    : Array.isArray(options.palette)
      ? options.palette
      : scene === 'build'
        ? [base[0], base[1], other[0]]
        : !lead
          ? [base[1], base[2], base[0]]
          : base;
  const length = cueBeats(show, index.cue);
  const fit =
    options.pace === 'fit' || (options.pattern === 'score' && pattern.once && options.pace === 'normal');
  const desired = pattern.beats * (options.pace === 'fast' ? 0.5 : options.pace === 'slow' ? 2 : 1);
  const beats = boundedLength(
    kind === 'double' ? Math.max(4, fit ? length : desired) : fit ? length : Math.min(length, desired),
  );
  const choreography: Choreography = {
    beats,
    loop: !pattern.once && !fit && length > beats,
    keys: pattern.points.map(([t, level, hue]) => ({
      at: +(beats * t).toFixed(6),
      level,
      ease: 'smooth',
      spread: pattern.width,
      ...(steady ? {} : { hue }),
      ...(!layer.links?.move && (!layer.movement || layer.movement === 'auto') ? { travel: 0 } : {}),
    })),
  };
  return { scene, kind, pattern, colors: [...palette] as Colors, choreography, steady };
}

/** Only fields the choreography desk can edit. Skip large pixel masks and maps. */
export function sameLook(a: Layer, b: Layer) {
  return (
    a === b ||
    (a.effect === b.effect &&
      a.speed === b.speed &&
      a.signal === b.signal &&
      a.amount === b.amount &&
      a.keepColor === b.keepColor &&
      a.links?.color === b.links?.color &&
      a.colors.every((c, i) => c === b.colors[i]) &&
      JSON.stringify(a.choreography) === JSON.stringify(b.choreography))
  );
}

export function scoreLooks(show: Show, indices: Index[], options: LookOptions) {
  if (
    !Object.hasOwn(styles, options.style) ||
    (options.pattern !== 'score' && !Object.hasOwn(patterns, options.pattern))
  )
    throw Error('Choose a show style and pattern.');
  if (options.pattern === 'double' && new Set(indices.map((row) => row.cue)).size > 1)
    throw Error('Choose one cue for the double accent.');
  if (
    Array.isArray(options.palette) &&
    (options.palette.length !== 3 || options.palette.some((c) => !/^#[a-f0-9]{6}$/i.test(c)))
  )
    throw Error('Choose three valid colors.');
  const saved = new Set(show.referencePassages?.flatMap((p) => p.ids));
  const cues = show.cues.slice();
  let skipped = 0,
    changed = 0;
  for (const index of indices) {
    const { cue: i, layer: j } = index,
      cue = show.cues[i],
      layer = cue?.layers[j];
    if (!layer) throw Error('Choose an existing layer.');
    if (
      cue.arc?.locked ||
      saved.has(cue.id) ||
      cue.marks ||
      layer.liveOverlay ||
      !layer.enabled ||
      !layer.level ||
      layer.blend === 'multiply' ||
      layer.colors.every((c) => c.toLowerCase() === '#000000')
    ) {
      skipped++;
      continue;
    }
    const { pattern, colors, choreography, steady } = lookFor(show, index, options);
    validateChoreography(choreography);
    const next: Layer = {
      ...layer,
      effect: pattern.effect,
      choreography,
      ...(layer.links?.move ? {} : { speed: 1 }),
      ...(layer.links?.level ? {} : { signal: pattern.signal ?? 'off', amount: pattern.signal ? 0.28 : 0 }),
      ...(steady ? {} : { colors, keepColor: true }),
    };
    if (!steady && layer.links?.color) unlinkLayer(next, 'color');
    if (sameLook(next, layer)) continue;
    if (cues[i] === cue) cues[i] = { ...cue, layers: cue.layers.slice() };
    cues[i].layers[j] = next;
    changed++;
  }
  return { show: changed ? { ...show, cues } : show, changed, skipped };
}
