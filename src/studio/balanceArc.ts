import { hexToRgb } from '../engine/math';
import { rgbToHsv } from '../driver/postProcess';
import type { RGB } from '../types';
import { balanceZones, inZone, neutralGrade, type BalanceZone } from './balance';
import type { BalanceLook } from './balanceMeter';
import { applyBalanceCommand, balancePlan, balanceTarget, cueFor } from './balancePlan';
import { pigment } from './harmony';
import type { Cue, Fixture, Show } from './model';
import { section } from './revision';
import { chapters, sceneNames } from './score';
import type { Scene } from './songScan';

export type ArcPalette = Record<Scene, number>;
export const sceneOrder: Scene[] = [...chapters];

export const arcs: Record<string, string> = {
  polar: 'Polar fire',
  prism: 'Prism',
  orchid: 'Midnight orchid',
  ember: 'Ember & gold',
};

// A complementary release, triadic changes, split accents and a warm analogous
// sequence. Keep the opening family recognizable when the last phrase settles.
export const anchors: Record<string, ArcPalette> = {
  polar: {
    intro: 222,
    groove: 193,
    build: 236,
    suspense: 205,
    drop: 23,
    breakdown: 195,
    finale: 44,
    outro: 222,
  },
  prism: {
    intro: 268,
    groove: 150,
    build: 210,
    suspense: 88,
    drop: 330,
    breakdown: 198,
    finale: 30,
    outro: 270,
  },
  orchid: {
    intro: 253,
    groove: 282,
    build: 308,
    suspense: 275,
    drop: 139,
    breakdown: 255,
    finale: 52,
    outro: 286,
  },
  ember: { intro: 355, groove: 15, build: 35, suspense: 348, drop: 47, breakdown: 341, finale: 56, outro: 9 },
};
const chroma: Record<Scene, number> = {
  intro: 0.88,
  groove: 1.02,
  build: 1.1,
  suspense: 0.68,
  drop: 1.18,
  breakdown: 0.76,
  finale: 1.13,
  outro: 0.81,
};
const aliases: [RegExp, Scene][] = [
  [/\b(opening|intro|overture|prelude)\b/i, 'intro'],
  [/\b(breakdown|bridge|interlude|solo)\b/i, 'breakdown'],
  [/\b(climax|finale|encore)\b/i, 'finale'],
  [/\b(drop|chorus|hook)\b/i, 'drop'],
  [/\b(suspense|suspension|pause|hold)\b/i, 'suspense'],
  [/\b(build|rise|riser|ascent|crescendo)\b/i, 'build'],
  [/\b(verse|groove|rhythm)\b/i, 'groove'],
  [/\b(outro|afterglow|curtain|coda)\b/i, 'outro'],
];
function scene(c: Cue, index: number, length: number) {
  // Prefer the Director tag to the operator's name or a note about a future cue.
  for (const label of [section(c), c.name, c.notes.split('\n', 1)[0]]) {
    const match = aliases.find(([pattern]) => pattern.test(label));
    if (match) return match[1];
  }
  return chapters[Math.round((index * (chapters.length - 1)) / Math.max(1, length - 1))];
}

type Profile = { fixture: Fixture; count: number; zones: BalanceZone[] };
const keys = Object.keys(balanceZones) as BalanceZone[];
const radians = Math.PI / 180;
const wrap = (angle: number) => (((angle % 360) + 540) % 360) - 180;

// Fixtures of the same type and group share grades. Index those routes once,
// then visit only explicit mask members and the small set of distinct profiles.
function projection(show: Show, zone: BalanceZone) {
  if (typeof zone !== 'string' || !Object.hasOwn(balanceZones, zone)) throw Error('Choose a balance zone.');
  const profiles = new Map<string, Profile>();
  const ids = new Map<string, Profile>();
  for (const f of show.fixtures) {
    if (!f.enabled || !show.levels[f.group] || !inZone(f, zone)) continue;
    const key = f.group + '/' + f.kind;
    let profile = profiles.get(key);
    if (!profile) {
      profile = { fixture: f, count: 0, zones: keys.filter((z) => inZone(f, z)) };
      profiles.set(key, profile);
    }
    profile.count++;
    ids.set(f.id, profile);
  }
  return { profiles: [...profiles.values()], ids };
}

// Estimate the three swatches at nominal signal strength. Fold layers from
// back to front so an opaque black or white cover hides the earlier color.
function mix(base: RGB, color: RGB, level: number, mode: string) {
  for (let k = 0; k < 3; k++) {
    const x = base[k],
      y = color[k] * level;
    base[k] =
      mode === 'add'
        ? Math.min(1, x + y)
        : mode === 'screen'
          ? x + (1 - x) * y
          : mode === 'multiply'
            ? x * (1 - level + y)
            : x * (1 - level) + y;
  }
}

function estimate(show: Show, cue: Cue, rig: ReturnType<typeof projection>, fader: number) {
  const routes = new Map<string, number>();
  const colors = cue.layers.map((layer, i) => {
    if (!layer.enabled || !layer.level) return;
    // At most 24 layers. The bit set identifies all masked layers reaching a fixture.
    if (layer.mask)
      for (const id of layer.mask) {
        if (rig.ids.has(id)) routes.set(id, (routes.get(id) ?? 0) | (1 << i));
      }
    const rgb = layer.colors.map(hexToRgb);
    return layer.effect === 'solid' ? [rgb[0], rgb[0], rgb[0]] : rgb;
  });
  const counts = new Map(rig.profiles.map((p) => [p, new Map([[0, p.count]])]));
  for (const [id, mask] of routes) {
    const bin = counts.get(rig.ids.get(id)!)!;
    bin.set(0, bin.get(0)! - 1);
    bin.set(mask, (bin.get(mask) ?? 0) + 1);
  }

  let light = 0,
    weight = 0,
    x = 0,
    y = 0,
    strongest = 0,
    anchor = 0;
  for (const [{ fixture, zones }, masks] of counts) {
    let gain = show.master * fader * show.levels[fixture.group],
      hue = 0,
      saturation = 1;
    for (const z of zones) {
      const grade = cue.balance?.[z];
      if (!grade) continue;
      gain *= grade.gain;
      hue += grade.hue;
      saturation *= grade.saturation;
    }
    if (!gain) continue;
    for (const [mask, n] of masks) {
      if (!n) continue;
      const samples: RGB[] = [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ];
      for (let i = cue.layers.length - 1; i >= 0; i--) {
        const layer = cue.layers[i],
          rgb = colors[i];
        if (!rgb) continue;
        if (layer.mask ? !(mask & (1 << i)) : layer.target !== 'all' && layer.target !== fixture.group)
          continue;
        for (let k = 0; k < samples.length; k++) mix(samples[k], rgb[k], layer.level, layer.blend);
      }
      for (const rgb of samples) {
        const [h, s, v] = rgbToHsv(...rgb);
        if (v * gain <= 2 / 255) continue;
        const energy = n * Math.min(1, v * gain);
        light += energy;
        const amount = energy * Math.min(1, s * saturation);
        const angle = h * 360 + hue;
        weight += amount;
        x += amount * Math.cos(angle * radians);
        y += amount * Math.sin(angle * radians);
        if (amount > strongest) {
          strongest = amount;
          anchor = angle;
        }
      }
    }
  }
  // A complementary pair can cancel on the hue circle. Keep its lead color.
  const hue = Math.hypot(x, y) > weight * 0.15 ? Math.atan2(y, x) / radians : anchor;
  const saturation = light ? weight / light : 0;
  return { hue, colored: saturation > 0.02, color: light ? pigment(hue, saturation) : '#000000' };
}

/** A palette estimate, independent of animation phase or the audio transport. */
export function tint(show: Show, look: BalanceLook, zone: BalanceZone): string {
  const cue = cueFor(show, look);
  const level = show.executors?.find((x) => x.slot === look.slot)?.level ?? 1;
  return estimate(show, cue, projection(show, zone), level).color;
}

function selection(show: Show, look: BalanceLook) {
  const bank = show.executors?.find((x) => x.slot === look.slot);
  if (look.slot !== undefined && !bank) throw Error('Choose a programmed playback.');
  return { bank, cues: bank?.steps ?? show.cues };
}

/** One swatch per step in rail order, with a shared fixture index. */
export function railTints(show: Show, look: BalanceLook, zone: BalanceZone): string[] {
  const { bank, cues } = selection(show, look);
  const rig = projection(show, zone);
  return cues.map((cue) => estimate(show, cue, rig, bank?.level ?? 1).color);
}

function range(show: Show, look: BalanceLook, first: number, last: number) {
  const { bank, cues } = selection(show, look);
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || first > last || last >= cues.length)
    throw Error('Choose an ascending range within this cue list or playback.');
  return { bank, cues };
}

/** Local model context contains only aggregate colors, cue counts and tempo.
 * Count neutral cues in their phrase, but give them no vote on hue. */
export function arcSummary(show: Show, look: BalanceLook, zone: BalanceZone, first: number, last: number) {
  const { bank, cues } = range(show, look, first, last);
  const rig = projection(show, zone);
  const bpm = Math.round(show.bpm);
  if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) throw Error('Choose a tempo from 40 to 240 BPM.');
  const bins = new Map(chapters.map((tag) => [tag, { count: 0, x: 0, y: 0 }]));
  for (let i = first; i <= last; i++) {
    const bin = bins.get(scene(cues[i], i, cues.length))!;
    bin.count++;
    const swatch = estimate(show, cues[i], rig, bank?.level ?? 1);
    if (swatch.colored) {
      bin.x += Math.cos(swatch.hue * radians);
      bin.y += Math.sin(swatch.hue * radians);
    }
  }
  const rows = chapters.map((scene) => {
    const { count, x, y } = bins.get(scene)!;
    // Red straddles zero. Antipodal colors with no net direction have no mean.
    const tint = Math.hypot(x, y) < 1e-9 ? null : (Math.round(Math.atan2(y, x) / radians) + 360) % 360;
    return { scene, count, tint };
  });
  return { zone, bpm, chapters: rows };
}
export function arcContext(show: Show, look: BalanceLook, zone: BalanceZone, first: number, last: number) {
  return 'Color arc v1\n' + JSON.stringify(arcSummary(show, look, zone, first, last));
}

function palette(arc: string | ArcPalette): ArcPalette {
  if (typeof arc === 'string') {
    if (!Object.hasOwn(anchors, arc)) throw Error('Choose a color progression.');
    return anchors[arc];
  }
  if (
    !arc ||
    typeof arc !== 'object' ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(arc)) ||
    Reflect.ownKeys(arc).length !== chapters.length ||
    chapters.some((tag) => {
      const field = Object.getOwnPropertyDescriptor(arc, tag);
      return !field?.enumerable || !Number.isInteger(field.value) || field.value < 0 || field.value > 359;
    })
  )
    throw Error('Choose one whole hue from 0 to 359 degrees for each of the eight sections.');
  return arc;
}

export function scoreArc(
  show: Show,
  look: BalanceLook,
  zone: BalanceZone,
  first: number,
  last: number,
  arc: string | ArcPalette,
  amount: number,
): { show: Show; steps: { index: number; chapter: string; color: string; line: string }[] } {
  const targets = palette(arc);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw Error('Choose a strength from 0 to 100%.');
  const { bank, cues } = range(show, look, first, last);
  const rig = projection(show, zone);
  const steps: { index: number; chapter: string; color: string; line: string }[] = [];
  if (!amount || !rig.ids.size || !show.master || bank?.level === 0) return { show, steps };
  const scenes = cues.map((c, i) => scene(c, i, cues.length));
  const visits = new Map<Scene, number>();
  let draft = show;
  // Phrase over the entire stack, so a correction on a short range has the
  // same musical direction as the corresponding part of a whole-show draft.
  for (let start = 0; start <= last;) {
    const tag = scenes[start];
    let end = start + 1;
    while (end < cues.length && scenes[end] === tag) end++;
    const visit = visits.get(tag) ?? 0;
    visits.set(tag, visit + 1);
    for (let index = Math.max(first, start); index < end && index <= last; index++) {
      const c = cues[index];
      const level = bank?.level ?? 1;
      const base = estimate(show, c, rig, level);
      if (!base.colored) continue;
      const prior = c.balance?.[zone] ?? neutralGrade;
      const phase = end === start + 1 ? 0 : (index - start) / (end - start - 1) - 0.5;
      const turn = tag === 'build' ? 44 : tag === 'drop' ? -24 : 18;
      const target = targets[tag] + turn * phase + [0, 12, -12][visit % 3];
      const hue = wrap(Math.round(prior.hue + amount * wrap(target - base.hue)));
      const strength = chroma[tag] + (tag === 'build' ? phase * 0.18 : 0);
      const sat = Math.min(200, Math.round(100 * prior.saturation * (1 + amount * (strength - 1))));
      if (hue === prior.hue && sat === 100 * prior.saturation) continue;
      const pos = bank ? { cue: 0, slot: bank.slot, step: index } : { cue: index };
      const line = 'balance ' + balanceTarget(pos) + ' ' + zone + ' hue ' + hue + ' saturation ' + sat;
      // Detach all cue shells just once, including for scores longer than
      // the assistant's 24-line batch. Apply only ordinary editor commands.
      if (draft === show) draft = balancePlan(show, [line], look.cue);
      else applyBalanceCommand(draft, line, look.cue);
      const color = estimate(draft, cueFor(draft, pos), rig, level).color;
      steps.push({ index, chapter: sceneNames[tag], color, line });
    }
    start = end;
  }
  return { show: draft, steps };
}
