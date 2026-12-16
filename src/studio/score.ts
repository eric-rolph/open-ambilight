import { scoreDynamics, type Horizon } from './songDynamics';
import { hexToRgb } from '../engine/math';
import { scoreAccents, type AccentStyle } from './accentScore';
import { scoreBeams, scoreFrames, type framingStyles, type beamStyles } from './beamScore';
import { clamp, effects, roles, type Layer, type Cue, type Colors, type Fixture, uid } from './model';
import type { StageGroupRole } from '../types';
import { performMoment } from './arcDesign';
import { makeLayer } from './presets';
import { harmony, hue, pigment, shift, type Rule } from './harmony';
import { leadOf, scoreFigure } from './figures';
import { motifParts } from './motif';
import { scoreTiming } from './timingPlan';
import type { Scene, Moment, SongMap } from './songScan';

export const sceneNames = {
  intro: 'Opening',
  groove: 'Groove',
  build: 'Build',
  suspense: 'Suspension',
  drop: 'Drop',
  breakdown: 'Breakdown',
  finale: 'Climax',
  outro: 'Afterglow',
} satisfies Record<Scene, string>;
export const chapters = Object.keys(sceneNames) as Scene[];
export const styles = {
  prism: 'Prism · euphoric EDM',
  nocturne: 'Nocturne · cinematic',
  inferno: 'Embers · bass music',
  chrome: 'Chrome · techno',
  lagoon: 'Tidal · organic house',
  candy: 'Kaleidoscope · rainbow',
  velvet: 'Velvet · intimate',
  ice: 'Halation · dream pop',
};
export type Style = keyof typeof styles;
export type Look = {
  scene: Scene;
  name: string;
  colors: Colors;
  effect: Layer['effect'];
  lead: StageGroupRole;
  level: number;
  speed: number;
};
export interface Concept {
  model: string;
  title: string;
  story: string;
  looks: Look[];
}
export const theme: Record<Style, [number, Rule, string, Layer['effect'], Layer['effect']]> = {
  prism: [
    243,
    'split',
    'A sliver of cool light grows into a warm horizon. The second peak opens into the full spectrum.',
    'vortex',
    'rainbow',
  ],
  nocturne: [
    216,
    'ember',
    'Start with a distant blue veil. Answer each return of the drums with a widening fan of gold.',
    'fan',
    'constellation',
  ],
  inferno: [
    350,
    'complement',
    'A low red pulse contracts into shadow. A cold shockwave cuts through the heat on the return.',
    'impact',
    'cascade',
  ],
  chrome: [
    188,
    'tonal',
    'Keep a cold steel edge. Introduce a single opposing hue when the rhythm breaks open.',
    'mirror',
    'tunnel',
  ],
  lagoon: [
    166,
    'analogous',
    'Sea glass reflections move across the floor. Warm arcs break through the surface at the peaks.',
    'aurora',
    'tunnel',
  ],
  candy: [
    298,
    'triad',
    'Color arrives in fragments, then spills out in moving bands. Leave a quiet violet echo.',
    'rainbow',
    'vortex',
  ],
  velvet: [
    326,
    'jewel',
    'Draw attention to a single intimate pool of light before revealing the room in amber.',
    'aurora',
    'fan',
  ],
  ice: [
    211,
    'pearl',
    'Soft ice and lavender drift apart. The high notes leave fine trails of white.',
    'constellation',
    'aurora',
  ],
};
const defaultStrength = [0.48, 0.77, 0.88, 0.17, 0.98, 0.53, 1, 0.41];
const speed = [0.47, 1, 1.35, 0.27, 1.64, 0.55, 1.76, 0.29];
const lead: StageGroupRole[] = ['center', 'wings', 'truss', 'center', 'center', 'ambient', 'truss', 'rim'];
const effect: Layer['effect'][] = [
  'constellation',
  'mirror',
  'cascade',
  'radial',
  'impact',
  'aurora',
  'rainbow',
  'wash',
];
export function builtIn(style: Style, seed = 0): Concept {
  const [h, rule, story, peak, finish] = theme[style];
  const root = h + seed * 47;
  const colors: Colors[] = [
    harmony(root, 'tonal'),
    harmony(root, rule),
    harmony(root + 50, 'analogous'),
    harmony(root + 52, 'tonal'),
    harmony(root + 173, rule === 'tonal' ? 'split' : rule),
    harmony(root - 36, 'pearl'),
    harmony(root + 9, 'triad'),
    harmony(root, 'analogous'),
  ];
  return {
    model: '',
    title: styles[style].split(' · ')[0],
    story,
    looks: chapters.map((scene, i) => ({
      scene,
      name: [
        'First light',
        'Counterpoint',
        'Gathering speed',
        'Held breath',
        'Break open',
        'A quiet line',
        'Wide release',
        'Last reflection',
      ][i],
      colors: colors[i],
      effect: i === 4 ? peak : i === 6 ? finish : effect[i],
      lead: lead[i],
      level: defaultStrength[i],
      speed: speed[i],
    })),
  };
}
/** Compose one repeatable palette and movement vocabulary from the sound. Keep
 * the selected art direction recognizable as tempo, timbre and dynamics change. */
export function musicScore(
  style: Style,
  variation: number,
  bpm: number,
  passages: Moment[],
  groups: StageGroupRole[],
  profile?: SongMap['profile'],
): Concept {
  const concept = builtIn(style, variation);
  if (!passages.length) return concept;
  const mean = (key: 'energy' | 'bass' | 'brightness') =>
    passages.reduce((s, m) => s + m[key], 0) / passages.length;
  const energy = mean('energy');
  const low = profile?.low ?? mean('bass');
  const air = profile?.air ?? mean('brightness');
  const tone = profile?.tone ?? clamp(air - low + 0.23);
  const dynamics = Math.max(...passages.map((m) => m.energy)) - Math.min(...passages.map((m) => m.energy));
  const rhythm = profile?.attacks ?? clamp(low * 0.9 + energy * 0.25);
  const fast = clamp((bpm - 75) / 96);
  const drive = clamp(0.46 * rhythm + 0.3 * low + 0.24 * fast);
  const melodic = tone > 0.43 && drive < 0.54;
  const heavy = !melodic && low > air + 0.16;
  const base = (air - low) * 34 + 26 * (fast - 0.5) + (profile ? (profile.pitch - 5.5) * 2 * tone : 0);
  const names = melodic
    ? ['Silk', 'Floating lines', 'Tendrils', 'Still water', 'Bloom', 'Soft focus', 'Open sky', 'Dusk']
    : heavy
      ? ['Ignition', 'Bassline', 'Pressure', 'Vacuum', 'Shockwave', 'Undertow', 'Overdrive', 'Embers']
      : ['Dawn', 'Crossfade', 'Overtones', 'Suspension', 'Burst', 'Reflection', 'Full spectrum', 'Twilight'];
  const grooves: Layer['effect'][] = melodic
    ? ['aurora', 'fan', 'constellation']
    : heavy
      ? ['tunnel', 'mirror', 'radial']
      : ['mirror', 'cascade', 'sweep'];
  const cycle = variation % grooves.length;
  concept.title += ' · ' + (melodic ? 'Silk' : heavy ? 'Pulse' : 'Reflections') + ' ' + (variation + 1);
  concept.story = melodic
    ? 'Sustained notes lead slow layers of color. Brighter passages open into a fan.'
    : heavy
      ? 'Low frequencies drive the lead. Each returning bass phrase opens a second wave across the rig.'
      : 'Bright accents answer the rhythm. Repeated phrases trade colors across the stage.';
  for (const [i, look] of concept.looks.entries()) {
    const rows = passages.filter((m) => m.scene === look.scene);
    const body = rows.length ? rows.reduce((sum, m) => sum + m.energy, 0) / rows.length : energy;
    const lift = look.scene === 'drop' || look.scene === 'finale';
    const turn = base + (body - energy) * (16 + 30 * dynamics) + (lift ? 12 * drive : 0);
    look.colors = look.colors.map((v, j) => shift(v, turn + j * (air - tone) * 9)) as Colors;
    look.name = names[i];
    if (look.scene === 'groove') look.effect = grooves[cycle];
    if (look.scene === 'intro') look.effect = melodic ? 'aurora' : heavy ? 'radial' : 'constellation';
    if (look.scene === 'build') look.effect = drive > 0.56 ? 'tunnel' : 'cascade';
    if (look.scene === 'breakdown' && variation % 2) look.effect = 'constellation';
    if (look.scene === 'drop' && variation % 2 && style !== 'candy') look.effect = heavy ? 'impact' : 'fan';
    if (groups.length && (!groups.includes(look.lead) || look.scene === 'groove' || variation > 0)) {
      const index = Math.floor((heavy ? low : tone + air) * groups.length);
      look.lead = groups[(i + index + variation) % groups.length];
    }
    look.level = clamp(look.level * (0.7 + 0.25 * body + 0.18 * dynamics + (lift ? 0.13 : 0)), 0.08, 1);
    look.speed = clamp(
      look.speed * (0.45 + fast * 0.43 + drive * 0.39 + body * 0.24) * (melodic ? 0.76 : 1),
      0.12,
      3,
    );
  }
  return concept;
}
function clean(x: unknown, n = 72) {
  return typeof x === 'string'
    ? x
        .replace(/[\u0000-\u001f]/g, ' ')
        .trim()
        .slice(0, n)
    : '';
}
export function validateConcept(input: any, allowed: readonly StageGroupRole[] = roles): Concept {
  if (!Array.isArray(input?.looks) || !clean(input.title) || !clean(input.model))
    throw Error('The model returned an incomplete concept.');
  const scenes = new Set(input.looks.map((look: any) => look?.scene));
  if (input.looks.length !== chapters.length || !chapters.every((scene) => scenes.has(scene)))
    throw Error('Expected exactly eight distinct chapters from Opening to Afterglow. Try another variation.');
  const looks = chapters.map((scene) => {
    const v = input.looks.find((l: any) => l?.scene === scene);
    if (
      !v ||
      !Array.isArray(v.colors) ||
      v.colors.length !== 3 ||
      [...v.colors].some((s: any) => typeof s !== 'string' || !/^#[a-f\d]{6}$/i.test(s)) ||
      typeof v.effect !== 'string' ||
      !Object.hasOwn(effects, v.effect) ||
      !roles.includes(v.lead) ||
      !Number.isFinite(v.speed) ||
      !Number.isFinite(v.level)
    )
      throw Error('Invalid ' + scene + ' design. Try another variation.');
    if (!allowed.includes(v.lead))
      throw Error(sceneNames[scene] + ' calls for an unavailable lead group (' + v.lead + '). Check the rig or compose again.');
    return {
      scene,
      colors: [...v.colors] as Colors,
      effect: v.effect,
      lead: v.lead,
      name: clean(v.name, 48) || sceneNames[scene],
      level: clamp(v.level, 0.08, 1),
      speed: clamp(v.speed, 0.2, 3),
    };
  });
  return { title: clean(input.title), model: clean(input.model), story: clean(input.story, 360), looks };
}

export type Direction = {
  horizon?: Horizon;
  accents?: AccentStyle;
  style: Style;
  rule: 'auto' | 'arc' | Rule;
  quality: 'quick' | 'deep' | 'offline';
  articulation?: 'song' | 'sections';
  beams?: keyof typeof beamStyles;
  framing?: keyof typeof framingStyles;
  contrast: number;
  motion: number;
  rainbow: 'story' | 'peaks' | 'finale' | 'none';
};
export const initialDirection: Direction = {
  horizon: 'long',
  accents: 'concert',
  style: 'prism',
  rule: 'auto',
  quality: 'quick',
  articulation: 'song',
  beams: 'sections',
  contrast: 0.78,
  motion: 1,
  rainbow: 'story',
};
// The second color carries the body of the lead. Ignore very dark or near-gray
// swatches. A change of value alone should never count as another hue.
function visibleHue(hex: string) {
  const rgb = hexToRgb(hex);
  return Math.max(...rgb) - Math.min(...rgb) < 0.12 ? undefined : hue(hex);
}
export function hueCount(looks: readonly Look[]) {
  const angles = looks.map((l) => visibleHue(l.colors[1])).filter((h) => h !== undefined);
  // At most eight sections. Try each starting point to avoid splitting the
  // reds at 0 degrees and to remove any dependence on cue ordering.
  return Math.max(
    0,
    ...angles.map((first) => {
      let last = 0,
        count = 1;
      for (const a of angles.map((h) => (h - first + 360) % 360).sort((a, b) => a - b)) {
        if (a - last >= 35 && a <= 325) {
          last = a;
          count++;
        }
      }
      return count;
    }),
  );
}
const colorPath: Record<Scene, [number, number, number, string]> = {
  intro: [-20, 0, 21, 'First light'],
  groove: [-6, 46, 176, 'Counterpoint'],
  build: [40, 94, 130, 'Gathering speed'],
  suspense: [90, 103, 114, 'Held breath'],
  drop: [150, 180, 8, 'Inversion'],
  breakdown: [-58, -42, -14, 'Afterimage'],
  finale: [4, 120, 240, 'Wide return'],
  outro: [-19, 0, 22, 'Last reflection'],
};
export function colorRoot(looks: readonly Look[]) {
  for (const l of looks) {
    for (const i of [1, 0, 2]) {
      const h = visibleHue(l.colors[i]);
      if (h !== undefined) return h;
    }
  }
  return 0;
}
/** Grade the whole score from the light designer's original colors.
 * A harmony change is reversible. It never mutates the generated palette. */
export function grade(look: Look, dir: Direction, root = colorRoot([look])): Look {
  const hit = look.scene === 'drop' || look.scene === 'finale';
  const [shadow, body, accent, name] = colorPath[look.scene];
  const colors =
    dir.rule === 'auto'
      ? look.colors
      : dir.rule === 'arc'
        ? (look.colors.map((hex, i) => {
            // Preserve the model's value and saturation, including neutral
            // highlights. Rotate chromatic swatches only.
            const h = visibleHue(hex);
            return h === undefined ? hex : shift(hex, root + [shadow, body, accent][i] - h);
          }) as Colors)
        : harmony(hue(look.colors[1]), dir.rule);
  const release = (dir.rainbow === 'peaks' && hit) || (dir.rainbow === 'finale' && look.scene === 'finale');
  const restrict = dir.rainbow !== 'story' && look.effect === 'rainbow';
  const effect = release ? 'rainbow' : restrict ? (hit ? 'vortex' : 'aurora') : look.effect;
  return { ...look, name: dir.rule === 'arc' ? name : look.name, colors, effect };
}
export function activeRoles(fixtures: Fixture[]) {
  return roles.filter((r) => fixtures.some((f) => f.group === r && f.enabled));
}
// Expand a concept into independently addressed parts. One lead, a response and a
// low shadow share the same color vocabulary. The rest of the rig can stay dark.
export function orchestrate(
  m: Moment,
  concept: Concept,
  dir: Direction,
  available: StageGroupRole[],
  repeat = 0,
  length = 8,
  family?: number,
  cueIndex = repeat,
): Cue {
  const scene = m.scene;
  const look = grade(concept.looks[chapters.indexOf(scene)], dir, dir.rule === 'arc' ? colorRoot(concept.looks) : 0);
  const isHit = scene === 'drop' || scene === 'finale';
  const soft = scene === 'breakdown' || scene === 'outro' || scene === 'intro';
  const hush = scene === 'suspense';
  const lift = scene === 'build';
  const turn = (m.motif % 5) * 3 + (repeat % 4) * 7;
  const colors = look.colors.map((v, i) => (dir.rule === 'auto' && i === 0 ? v : shift(v, turn))) as Colors;
  const airy = m.brightness > m.bass + 0.14;
  const bassLed = m.bass > m.brightness + 0.16;
  const [a, b, c] = colors;
  const back: Colors = [a, a, b],
    edge: Colors = [b, c, b],
    counter: Colors = [c, b, a];
  const contrast = dir.contrast;
  const bright = clamp((0.38 + 0.62 * m.energy) * 0.26 + look.level * 0.74, 0.2, 1);
  const power = hush
    ? clamp(look.level * (1.1 - 0.75 * contrast), 0.015, 0.2)
    : isHit
      ? 0.65 + 0.35 * bright
      : soft
        ? bright * (0.98 - 0.34 * contrast)
        : bright;
  const pace = soft ? 0.7 + 0.5 * m.brightness : 0.89 + 0.23 * m.brightness;
  const tempo = clamp(look.speed * dir.motion * pace, 0.04, 3);
  const real = available.length ? available : [...roles];
  const origin = real.includes(look.lead) ? look.lead : real[m.motif % real.length] || real[0];
  // Answer a repeated phrase from a new part of the rig. Keep the first
  // entrance and climactic gesture where the model placed them.
  const trade = repeat % 2 === 1 && (scene === 'groove' || scene === 'build');
  const front = trade
    ? real[(real.indexOf(origin) + 1 + (m.motif % Math.max(1, real.length - 1))) % real.length]
    : origin;
  const others = real.filter((r) => r !== front);
  const next = (wants: StageGroupRole[], avoid: StageGroupRole[] = []) =>
    wants.concat(others).find((g) => others.includes(g) && !avoid.includes(g));
  const wing = next(['truss', 'wings', 'floor']);
  const rim = next(['rim', 'center', 'ambient'], wing ? [wing] : []);
  // Build the musical vocabulary before assigning each aerial bank.
  const travel = hush ? 0 : lift ? 0.32 : isHit ? 0.92 : soft ? 0.27 : 0.62;
  const phase = hush ? 0 : lift ? 0.16 : isHit ? (repeat % 2 ? 0.8 : 0.4) : soft ? 0.7 : 0.52;
  const width = hush ? 3 : lift ? 5 : scene === 'finale' ? 15 : isHit ? 11 : soft ? 18 : 8;
  const texture: Layer['gobo'] =
    scene === 'breakdown'
      ? airy
        ? 'petals'
        : 'dots'
      : lift
        ? 'bars'
        : hush
          ? 'iris'
          : scene === 'finale'
            ? 'prism'
            : 'open';
  const layers: Layer[] = [];
  const put = (
    name: string,
    target: Layer['target'] | undefined,
    fx: Layer['effect'],
    tints: Colors,
    level: number,
    pace: number,
    signal: Layer['signal'],
    amount: number,
    blend: Layer['blend'] = 'screen',
    spread = 0.75,
  ) => {
    if (!target) return;
    if (fx === 'rainbow' && dir.rainbow === 'none') fx = 'aurora';
    layers.unshift(
      makeLayer({
        name,
        target,
        effect: fx,
        colors: [...tints],
        level: clamp(level * power),
        speed: clamp(tempo * pace, 0, 4),
        signal,
        amount,
        blend,
        spread: clamp(spread),
        travel: clamp(
          travel * (target === front ? 1 : 0.86) * (0.9 + 0.2 * m.energy) * Math.min(1, dir.motion),
        ),
        phase: clamp(phase + (target === front || hush ? 0 : 0.09)),
        zoom: clamp(width * (target === 'wings' ? 1.3 : target === 'floor' ? 0.85 : 1), 2, 60),
        gobo: texture,
      }),
    );
  };
  if (!hush)
    put(
      'Shadow',
      'all',
      soft ? 'aurora' : 'wash',
      back,
      isHit ? 0.24 : soft ? 0.21 : 0.31,
      0.35,
      'overall',
      0.42,
      'normal',
    );
  // Give the aerial bank a continuous color underneath the moving pattern.
  // Separate its body from the kick chase so a dark gap in the chase doesn't
  // erase the shape of the entire fan. Leave solo rigs and rests untouched.
  const aerial = 'Aerial color';
  if (!hush && !soft && real.length > 1 && real.includes('truss')) {
    const strength = scene === 'finale' ? 0.97 : isHit ? 0.83 : lift ? 0.58 : 0.39;
    put(aerial, 'truss', 'solid', edge, strength, 0.5, 'bass', isHit ? 0.14 : 0.3);
  }
  const primary = look.effect;
  if (hush) {
    put('Hold the line', front, primary, back, 0.97, 0.4, 'off', 0);
  } else if (isHit) {
    // Leave the lead color readable during the impact and bring out a different
    // counter-rhythm on subsequent returns of the same figure.
    put('Lead · ' + look.name, front, primary, colors, 1, 1, 'bass', 0.28, 'screen', 0.94);
    put('Open the room', wing, 'fan', edge, 0.97, 0.7, 'kickOnset', 0.46);
    const side = next(['wings', 'floor', 'ambient'], [wing, rim].filter(Boolean) as StageGroupRole[]);
    put(
      'Stereo answer',
      side,
      scene === 'finale' ? 'cascade' : 'mirror',
      counter,
      0.94,
      0.94,
      'snareOnset',
      0.56,
    );
    put(
      'Counter rhythm',
      rim,
      repeat % 2 ? 'mirror' : scene === 'finale' ? 'vortex' : 'cascade',
      counter,
      0.87,
      0.86,
      'treble',
      0.44,
    );
    put('Downbeat wave', 'all', 'impact', [c, b, c], 0.69, 0.83, 'kickOnset', 0.52, 'screen', 0.91);
    const scriptedRainbow =
      dir.rainbow === 'story' &&
      (dir.style === 'candy' || (!concept.model && dir.style === 'prism' && scene === 'finale'));
    if (primary === 'rainbow' || scriptedRainbow) {
      // A dark shadow color should never obscure the payoff. Keep its hue
      // and let the master, signal and cue envelope determine brightness.
      put(
        'Spectrum release',
        'all',
        'rainbow',
        [pigment(hue(a)), b, c],
        0.7,
        0.65,
        'overall',
        0.35,
        'normal',
      );
    }
    put('High sparks', 'all', 'constellation', [c, c, b], 0.73, 0.91, 'hihatOnset', 0.87, 'add');
  } else if (lift) {
    put('Gather · ' + look.name, front, primary, colors, 0.99, 1, 'buildTension', 0.37);
    put('Narrow the fan', wing, 'fan', back, 0.82, 0.87, 'mid', 0.58, 'screen', 0.36);
    put('Snare ladder', rim ?? front, 'cascade', edge, 0.86, 1.42, 'snareOnset', 0.69);
    put('Rising overtones', 'all', 'tunnel', counter, 0.58, 0.93, 'buildTension', 0.69);
  } else if (soft) {
    put('Lead · ' + look.name, front, primary, colors, 1, 0.86, 'mid', 0.4);
    put('Far reflection', rim ?? wing, 'aurora', counter, 0.58, 0.64, 'mid', 0.44);
    put('Suspended lights', 'all', 'constellation', edge, 0.58, 0.6, 'treble', 0.68);
    if (wing && rim) put('Sidelight', wing, 'sweep', back, 0.4, 0.48, 'mid', 0.68);
  } else {
    put('Lead · ' + look.name, front, primary, colors, 0.97, 1, airy ? 'mid' : 'bass', 0.52);
    put(
      'Answer',
      wing,
      airy ? 'aurora' : repeat % 2 ? 'mirror' : 'fan',
      counter,
      0.79,
      0.81,
      airy ? 'treble' : 'snareOnset',
      0.63,
    );
    put('Percussion', rim, repeat % 2 ? 'cascade' : 'tunnel', edge, 0.85, 0.89, 'hihatOnset', 0.68);
    put(
      'Kick echo',
      real.length === 1
        ? 'all'
        : (next(['floor', 'ambient'], [wing, rim].filter(Boolean) as StageGroupRole[]) ?? front),
      bassLed ? 'tunnel' : 'radial',
      colors,
      bassLed ? 0.91 : 0.78,
      0.8,
      'kickOnset',
      0.86,
    );
  }
  // Start with the deck. Send an answer over the audience on the
  // second phrase. The break pulls back to the stage before a wider return.
  if (!soft && !hush && dir.motion > 0) {
    for (const l of layers) {
      if (l.name === aerial) continue;
      const top = l.target === 'truss',
        side = l.target === 'wings';
      if (!top && !side && !(l.target === 'floor' && isHit)) continue;
      if (lift) l.movement = top ? (repeat % 2 ? 'wavefront' : 'lattice') : 'pendulum';
      else if (isHit)
        l.movement = top
          ? scene === 'finale'
            ? 'flyout'
            : repeat % 2
              ? 'rake'
              : 'canopy'
          : side
            ? scene === 'finale'
              ? 'search'
              : 'lattice'
            : 'zipper';
      else if (repeat % 2 === 1) l.movement = top ? 'rake' : 'diamond';
      if (l.movement && l.movement !== 'pendulum' && l.movement !== 'diamond') {
        if (lift && top) {
          l.spread = repeat % 2 ? 0.92 : 0.72;
          l.level = Math.max(0.91, l.level);
          l.amount = Math.min(l.amount, 0.28);
        }
        l.zoom = lift ? 2.5 : scene === 'finale' ? 3.9 : 3.15;
        l.travel = clamp((lift ? 0.6 : isHit ? 0.97 : 0.8) * Math.min(1, dir.motion));
      }
    }
  }
  // Live entrances use a short musical phrase until the next detected cue.
  // A scanned song can use the exact measured distance to the next event.
  if (dir.motion > 0) {
    layers.forEach((layer) => {
      const lead = /^(Lead|Gather) ·/.test(layer.name);
      if (layer.name === 'Shadow' || layer.name === 'High sparks' || layer.name === aerial) return;
      const depth = clamp((0.48 + dir.contrast * 0.45) * Math.min(1, dir.motion));
      layer.choreography = scoreFigure(layer, scene, length, lead, family ?? repeat, depth);
    });
  }
  scoreBeams(layers, m, dir.beams ?? 'rig', dir.contrast, repeat);
  scoreFrames(layers, m, dir.framing ?? 'rig', dir.contrast, repeat);
  const cue: Cue = {
    arc: performMoment(m, repeat, length, dir.contrast),
    name: look.name,
    time: m.time,
    id: uid(),
    layers,
    focus: {},
    fade: m.time === 0 || isHit ? 0 : hush ? 0.13 : soft ? 1.45 : lift ? 0.45 : 0.67,
    notes: sceneNames[scene] + ' · ' + m.reason + '\n' + concept.title + ' · ' + concept.story,
  };
  if (family !== undefined) cue.phraseFamily = family;
  const timing = scoreTiming(cue, cueIndex);
  if (Object.keys(timing).length) cue.transition = timing;
  return cue;
}
export function stageMap(
  map: SongMap, concept: Concept, dir: Direction, available: StageGroupRole[], fixtures?: Fixture[],
) {
  const counts = new Map<string, number>();
  const phrases = motifParts(map),
    identities = new Map<number, string>();
  const cues = map.moments.map((m, i) => {
    const count = counts.get(m.scene) ?? 0;
    counts.set(m.scene, count + 1);
    const phrase = phrases[i];
    const length = (((map.moments[i + 1]?.time ?? map.duration) - m.time) * map.bpm) / 60;
    const cue = orchestrate(m, concept, dir, available, phrase?.visit ?? count, length, phrase?.family, i);
    if (phrase) {
      const lead = cue.layers[leadOf(cue)];
      const lane = dir.rule === 'arc' ? 2 : 1;
      const first = identities.get(phrase.family) ?? shift(lead.colors[lane], (phrase.family * 67) % 360);
      identities.set(phrase.family, first);
      lead.colors[lane] = first;
      // Carry one recognizable accent into the new orchestration and let
      // the model keep its two remaining colors for this particular scene.
      const tag =
        String.fromCharCode(65 + (phrase.family % 26)) +
        (phrase.family >= 26 ? String(1 + Math.floor(phrase.family / 26)) : '');
      const continuation =
        i > 0 && phrases[i - 1]?.family === phrase.family && phrases[i - 1]?.visit === phrase.visit;
      cue.notes +=
        '\nPhrase ' +
        tag +
        (continuation
          ? ' · Continuation'
          : phrase.visit
            ? ' · Return ' + phrase.visit + ' from cue ' + (phrase.first + 1)
            : ' · First statement');
    }
    cue.fade = Math.min(cue.fade, ((map.moments[i + 1]?.time ?? map.duration) - m.time) * 0.6);
    return cue;
  });
  if (fixtures) scoreAccents(cues, map, fixtures, dir.accents ?? 'concert', dir.motion, dir.contrast, dir.rule === 'auto');
  if (fixtures && (dir.accents ?? 'concert') === 'concert')
    scoreDynamics(cues, map, fixtures, dir.horizon ?? 'long', dir.motion, dir.contrast);
  return cues;
}
export function demoMap(duration: number, bpm: number): SongMap {
  const bar = 240 / bpm;
  const grid = (t: number) => Math.round(t / bar) * bar;
  const times = [
    0,
    4 * bar,
    grid(15),
    grid(30),
    grid(45) - bar / 8,
    grid(45),
    grid(60),
    grid(75),
    grid(90),
    grid(105) - bar / 8,
    grid(105),
  ];
  const scenes: Scene[] = [
    'intro',
    'groove',
    'groove',
    'build',
    'suspense',
    'drop',
    'groove',
    'breakdown',
    'build',
    'suspense',
    'finale',
  ];
  const reasons = [
    'Keys enter over a partial kick pattern.',
    'The four-beat kick settles.',
    'Answer the repeated chord figure.',
    'Snare subdivisions tighten.',
    'The last two sixteenths fall away.',
    'The bass returns at full weight.',
    'Pass the rhythm to the opposite side.',
    'The drum part falls away.',
    'A second snare roll climbs.',
    'A final intake of breath.',
    'Bring the opening colors back at full width.',
  ];
  const moments: Moment[] = [];
  times.forEach((t, i) => {
    if (t < 0 || t >= 120 || (t * duration) / 120 <= (moments.at(-1)?.time ?? -1)) return;
    const e = [0.36, 0.56, 0.61, 0.74, 0.05, 0.98, 0.83, 0.29, 0.76, 0.04, 1][i];
    moments.push({
      time: (t * duration) / 120,
      scene: scenes[i],
      energy: e,
      bass: e * (i === 3 || i === 8 ? 0.31 : 0.95),
      brightness: e,
      confidence: 1,
      reason: reasons[i],
      motif: i % 4,
    });
  });
  return { duration, bpm, offset: 0, moments };
}
