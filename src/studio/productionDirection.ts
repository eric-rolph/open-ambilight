import type { Show } from './model';
import { arcOf, composeArc } from './arcPlan';
import type { ArcStyle } from './arcDesign';
import { validateArc, arcPalettes, artistReason, type ArcLook } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import { type PixelKind, patterns, type PixelPattern } from './pixelLook';
import type { StoryBeat } from './productionStory';
import { opticalInventory, type OpticalIntent } from './productionOptics';
import { inventory } from './equipment';
import {
  availableSurfaces,
  compatibleArc,
  directProduction,
  type Proposal,
  type Sim,
} from './productionScore';

export const scopeNames = {
  song: 'Whole song',
  cue: 'This cue',
  family: 'Linked cues',
  arrivals: 'Impacts & lead-ins',
};
export type Scope = keyof typeof scopeNames;
export const treatments = { build: 'Cinematic', rhythm: 'Percussive', space: 'Minimal' };
export type Treatment = keyof typeof treatments;
export const inserts = {
  inherit: 'Keep tracking',
  texture: 'Gobo texture',
  fan: 'Linear prism',
  halo: 'Circular prism',
  clear: 'Open wheels',
};
export const chapters = {
  introduce: 'Opening',
  develop: 'Development',
  withhold: 'Pullback',
  impact: 'Impact',
  return: 'Reprise',
  release: 'Release',
};
type Lenses = ReturnType<typeof opticalInventory>;
export function draftTargets(
  show: Show,
  story: StoryBeat[],
  pinned: ReadonlySet<number>,
  current: Proposal[] | undefined,
  scope: Scope,
  index: number,
) {
  function root(i: number) {
    while (story[i]?.anchor !== undefined && story[i].anchor! < i) i = story[i].anchor!;
    return i;
  }
  return show.cues.flatMap((c, i) => {
    if (c.arc?.locked || pinned.has(i) || current?.[i].use === false) return [];
    if (scope === 'cue' && index !== i) return [];
    if (scope === 'family' && root(index) !== root(i)) return [];
    if (scope === 'arrivals' && !['impact', 'withhold'].includes(story[i].role)) return [];
    return [i];
  });
}

// Let the rig carry the downbeat. Give the screen more visual weight during
// a melodic release, and leave it dark through the pre-impact pullback.
export function frameScreen(d: Proposal, beat: StoryBeat) {
  const role = beat.role;
  d.backing = role === 'impact' || role === 'return' ? 'contrast' : 'follow';
  const ratio = role === 'impact' ? 0.48 : role === 'withhold' ? 0.18 : role === 'develop' ? 0.65 : 0.85;
  d.pixelLevel = Math.round(d.light.level * ratio);
  return d;
}

// Keep a distinct musical theme across reprises. The rig constrains each
// realization independently, so a return can be bigger without new colors.
export function directStory(
  s: Show,
  meters: ArcEvidence[],
  story: StoryBeat[],
  ids: number[],
  style: ArcStyle,
  treatment: Treatment,
  surface: PixelKind | undefined,
  kit: Sim[],
  lenses: Lenses,
  old?: Proposal[],
) {
  const rig = inventory(s.fixtures);
  const target = new Set(ids);
  const scored = composeArc(s, meters, ids, style);
  const rows = directProduction(s, meters, scored, surface, kit);
  const minimal = treatment === 'space',
    kinetic = treatment === 'rhythm';
  const impacts = story.flatMap((b, i) => (b.role === 'impact' ? [i] : []));
  const pct = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  let last = -Infinity;
  for (const [i, d] of rows.entries()) {
    if (!target.has(i)) {
      if (old) rows[i] = old[i];
      else d.use = false;
      if (rows[i].effect && rows[i].use) last = rows[i].peak;
      continue;
    }
    const b = story[i],
      m = meters[i],
      impact = b.role === 'impact',
      quiet = b.role === 'withhold',
      soft = b.role === 'release' || b.role === 'introduce';
    const rank = impacts.indexOf(i),
      apex = impact && rank === impacts.length - 1;
    const anchor = b.anchor;
    const theme =
      anchor === undefined ? undefined : rows[anchor].use ? rows[anchor].light : arcOf(s.cues[anchor]);
    const l = d.light;
    if (theme) l.palette = theme.palette;
    l.level = pct(b.target * (minimal && !impact ? 0.63 : kinetic && !quiet ? 1.04 : 1));
    l.motion = pct(
      quiet
        ? 6
        : minimal
          ? 0.35 * l.motion
          : impact
            ? 61 + Math.min(27, rank * 6) + +kinetic * 10
            : l.motion * (soft ? 0.55 : kinetic ? 1.3 : 0.88),
    );
    l.width = pct(quiet ? 15 : impact ? (apex ? 100 : 64 + rank * 10) : soft ? 44 : 0.8 * l.width);
    l.shape = quiet
      ? 'fall'
      : impact
        ? minimal
          ? 'swell'
          : 'strike'
        : soft
          ? 'breathe'
          : kinetic && m.attacks > 45
            ? 'echo'
            : minimal
              ? 'steady'
              : l.shape;
    d.reason = b.reason;
    l.reason = d.reason.slice(0, 160);
    d.light = compatibleArc(l, rig);
    d.origin = 'Score';
    const first = (...options: Exclude<OpticalIntent, 'inherit'>[]) =>
      options.find((k) => lenses[k] > 0) ?? 'inherit';
    d.optic =
      impact && (!minimal || apex)
        ? (rank + Number(kinetic)) % 2
          ? first('halo', 'fan', 'texture')
          : first('fan', 'halo', 'texture')
        : !minimal &&
            (b.role === 'return' ||
              (b.role === 'introduce' && i === 0) ||
              (kinetic && m.attacks >= 74 && !quiet))
          ? first('texture')
          : 'inherit';
    if (surface) {
      frameScreen(d, b);
      const hits: PixelPattern[] = kinetic
        ? ['blades', 'chevrons', 'facets', 'ripple']
        : ['chevrons', 'orbit', 'blades', 'facets'];
      d.pattern = impact
        ? hits[rank % hits.length]
        : quiet || minimal
          ? 'silk'
          : soft
            ? 'ripple'
            : kinetic && m.attacks > 52
              ? 'blades'
              : d.pattern;
    }
    if (impact) {
      d.motif = rank % 2 ? 'diamond' : 'star';
      d.formation = rank % 2 ? 'arc' : 'wings';
    }
    if (
      (minimal && !apex) ||
      (!impact && !(b.role === 'release' && d.effect === 'fog')) ||
      d.peak - last < 480 / s.bpm
    )
      d.effect = undefined;
    if (d.effect) last = d.peak;
  }
  return rows;
}

const format = 'open-ambilight.direction/1';
function portableLight({ level, width, motion, shape, palette }: ArcLook) {
  return { level, width, motion, shape, palette };
}
// Carry the artistic decisions, never project state, device references,
// protected flags, arbitrary code, model prompts or specialist permissions.
export function exportDirection(s: Show, plan: Proposal[]) {
  return {
    format,
    duration: s.duration,
    cues: plan.map((d, i) => ({
      time: s.cues[i].time,
      use: d.use && !s.cues[i].arc?.locked,
      light: portableLight(d.light),
      // Preserve the no-stacking marker without disclosing a profile,
      // and keep simulated clips independent of later artist changes.
      ...(d.light.reason === artistReason && { personalized: true }),
      ...(d.effect && d.effectLight && { effectLight: portableLight(d.effectLight) }),
      optic: d.optic ?? 'inherit',
      pattern: d.pattern,
      effect: d.effect,
      backing: d.backing,
      pixelLevel: d.pixelLevel,
      motif: d.motif,
      formation: d.formation,
      peak: d.peak,
    })),
  };
}
const strictObject = (v: unknown, fields: string[]): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some((k) => !fields.includes(k)))
    throw Error('Unexpected direction data.');
  return v as Record<string, unknown>;
};
function readLight(raw: unknown) {
  const light = strictObject(raw, ['level', 'motion', 'width', 'palette', 'shape']);
  validateArc(light);
  return light;
}
function option<T extends string>(v: unknown, options: readonly T[]): T {
  if (typeof v !== 'string' || !options.includes(v as T)) throw Error('Unknown direction choice.');
  return v as T;
}
export function importDirection(
  text: string,
  s: Show,
  plan: Proposal[],
  ids: number[],
  surface: PixelKind | undefined,
  kit: Sim[],
) {
  if (text.length > 2_000_000 || new TextEncoder().encode(text).length > 2_000_000)
    throw Error('Use a direction file under 2 MB.');
  const data = strictObject(JSON.parse(text), ['format', 'duration', 'cues']);
  if (
    data.format !== format ||
    typeof data.duration !== 'number' ||
    Math.abs(data.duration - s.duration) > 0.001 ||
    !Array.isArray(data.cues) ||
    data.cues.length !== s.cues.length
  )
    throw Error('Use a direction score with the same song duration and cue times.');
  const lenses = opticalInventory(s),
    rig = inventory(s.fixtures),
    target = new Set(ids);
  if (surface && !availableSurfaces(rig).includes(surface)) throw Error('Choose an enabled surface.');
  const fallback = { fan: 'chevrons', halo: 'orbit', texture: 'facets', clear: 'silk' } as const;
  let imported = 0;
  const next = data.cues.map((item, i): Proposal => {
    const d = strictObject(item, [
      'time',
      'use',
      'light',
      'personalized',
      'effectLight',
      'optic',
      'pattern',
      'effect',
      'motif',
      'formation',
      'peak',
      'backing',
      'pixelLevel',
    ]);
    const c = s.cues[i],
      end = s.cues[i + 1]?.time ?? s.duration;
    if (
      typeof d.use !== 'boolean' ||
      typeof d.time !== 'number' ||
      Math.abs(d.time - c.time) > 0.001 ||
      typeof d.peak !== 'number' ||
      d.peak < c.time ||
      d.peak >= end
    )
      throw Error('Check timing at cue ' + (i + 1) + '.');
    const intent = readLight(d.light);
    const light = compatibleArc(intent, rig);
    if (d.personalized !== undefined && typeof d.personalized !== 'boolean')
      throw Error('Invalid artist marker at cue ' + (i + 1) + '.');
    if (d.personalized) light.reason = artistReason;
    const motif = option(d.motif, ['diamond', 'wave', 'star'] as const);
    const formation = option(d.formation, ['line', 'arc', 'wings'] as const);
    const optic = option(d.optic, Object.keys(inserts) as OpticalIntent[]);
    const backing =
      d.backing === undefined
        ? undefined
        : option(d.backing, ['contrast', 'follow', ...Object.keys(arcPalettes)] as NonNullable<
            Proposal['backing']
          >[]);
    const pixelLevel = d.pixelLevel;
    if (
      pixelLevel !== undefined &&
      (typeof pixelLevel !== 'number' || !Number.isInteger(pixelLevel) || pixelLevel < 0 || pixelLevel > 100)
    )
      throw Error('Check the pixel level at cue ' + (i + 1) + '.');
    const effect =
      d.effect === undefined ? undefined : option(d.effect, ['laser', 'fog', 'confetti'] as const);
    const effectLight = d.effectLight === undefined ? undefined : readLight(d.effectLight);
    if (effectLight && !effect) throw Error('Missing simulated effect at cue ' + (i + 1) + '.');
    let pattern =
      d.pattern === undefined ? undefined : option(d.pattern, Object.keys(patterns) as PixelPattern[]);
    if (!d.use || !plan[i].use || c.arc?.locked || !target.has(i)) return plan[i];
    imported++;
    const notes: string[] = [];
    for (const name of ['palette', 'motion', 'width'] as const)
      if (light[name] !== intent[name]) notes.push(name + ' limited by rig');
    if (optic !== 'inherit' && !lenses[optic]) {
      if (surface && optic !== 'clear' && !pattern) {
        pattern = fallback[optic];
        notes.push(inserts[optic] + ' translated to ' + patterns[pattern]);
      } else notes.push(inserts[optic] + ' unavailable');
    }
    if (pattern && !surface) notes.push('No pixel feed');
    if (effect && !kit.includes(effect)) notes.push(effect + ' absent from virtual kit');
    return {
      use: true,
      light,
      optic: optic !== 'inherit' && !lenses[optic] ? 'inherit' : optic,
      pattern: surface ? pattern : undefined,
      surface,
      effect: effect && kit.includes(effect) ? effect : undefined,
      ...(effectLight && effect && kit.includes(effect) && { effectLight: compatibleArc(effectLight, rig) }),
      motif,
      formation,
      backing,
      pixelLevel,
      peak: d.peak,
      origin: 'Imported',
      reason: 'Portable direction · cue ' + (i + 1),
      adaptation: notes.join(' · '),
    };
  });
  if (!imported) throw Error('No included cues in this selection. Check pins and locks.');
  return next;
}
