import { arcPalettes, arcShapes } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import { inventory } from './equipment';
import type { Show } from './model';
import { patterns } from './pixelLook';
import { opticalInventory } from './productionOptics';
import { availableSurfaces, compatibleArc, type Proposal } from './productionScore';
import type { StoryBeat } from './productionStory';

type Edit = { before: Proposal; after: Proposal };
type Match = Edit & { index: number; weight: number };
const percent = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;

/** Distance in percentage points. Match the dramatic job first, then the
 * sound. A phrase reference helps discriminate between similar passages but
 * cannot override the distance cutoff or transfer to an unheard passage. */
function affinity(i: number, j: number, story: StoryBeat[], meters: ArcEvidence[]) {
  const x = story[i],
    y = story[j],
    a = meters[i],
    b = meters[j];
  if (x.role !== y.role || a.source !== b.source) return 0;
  const energy = Math.abs(a.energy - b.energy);
  const bass = Math.abs(a.bass - b.bass);
  const attacks = Math.abs(a.attacks - b.attacks);
  const tone = Math.abs(a.tone - b.tone);
  const air = Math.abs(a.air - b.air);
  const target = Math.abs(x.target - y.target);
  if (energy > 24 || target > 22 || Math.max(bass, attacks, tone, air) > 36) return 0;
  const distance =
    (3 * energy +
      2 * bass +
      2 * attacks +
      tone +
      air +
      2 * target +
      Math.abs(a.rise - b.rise) +
      Math.abs(x.contrast - y.contrast) / 2) /
    13;
  if (distance >= 18) return 0;
  const related = (x.anchor ?? i) === (y.anchor ?? j);
  return (1 - distance / 18) ** 2 * (related ? 1.5 : 1);
}

// Each parameter has its own examples. Changing only the palette should
// neither cast a vote on motion nor displace the closest motion example.
function nearest(matches: Match[], valid: (m: Match) => boolean) {
  const neighbors: Match[] = [];
  for (const m of matches)
    if (valid(m)) {
      neighbors.push(m);
      if (neighbors.length === 3) break;
    }
  return neighbors;
}

/** In-memory, human examples only. Never turn a prediction into another
 * example, or apply a residual twice to the same draft. */
export function learnDirection(
  examples: ReadonlyMap<number, Edit>,
  rows: Proposal[],
  story: StoryBeat[],
  meters: ArcEvidence[],
  targets: number[],
  show: Show,
): { rows: Proposal[]; changed: number } {
  const output = rows.slice();
  if (
    !examples.size ||
    !targets.length ||
    rows.length !== show.cues.length ||
    rows.length !== meters.length ||
    rows.length !== story.length
  )
    return { rows: output, changed: 0 };
  const rig = inventory(show.fixtures);
  if (!rig.enabled.length) return { rows: output, changed: 0 };
  const surfaces = availableSurfaces(rig);
  const optics = opticalInventory(show);
  const eligible = rows.map((row, i) => {
    const e = meters[i],
      b = story[i];
    return (
      row.use &&
      !row.light.locked &&
      !show.cues[i].arc?.locked &&
      e &&
      b &&
      e.energy > 0 &&
      [e.energy, e.bass, e.attacks, e.tone, e.air, b.target].every(percent) &&
      Number.isFinite(e.rise) &&
      Number.isFinite(b.contrast)
    );
  });
  const sources = [...examples.entries()].filter(
    ([i, { before, after }]) =>
      eligible[i] &&
      before.use &&
      after.use &&
      !before.light.locked &&
      !after.light.locked &&
      after.origin !== 'Learned',
  );
  let changed = 0;
  for (const i of new Set(targets)) {
    const row = rows[i];
    if (!eligible[i] || examples.has(i) || row.origin === 'Edited' || row.origin === 'Learned') continue;
    const matches: Match[] = [];
    for (const [index, edit] of sources) {
      const weight = affinity(i, index, story, meters);
      // A lone weak match cannot become decisive merely by normalization.
      if (weight >= 0.1) matches.push({ ...edit, index, weight });
    }
    if (!matches.length) continue;
    matches.sort((a, b) => b.weight - a.weight || a.index - b.index);
    const used = new Set<number>();
    const remember = (m: Match) => used.add(m.index + 1);
    function vote<T>(current: T, choice: (row: Proposal) => T, allowed: (v: T, edit: Edit) => boolean) {
      const voters = nearest(
        matches,
        (m) => choice(m.before) !== choice(m.after) && allowed(choice(m.after), m),
      );
      const votes = new Map<T, number>();
      let weight = 0;
      for (const m of voters) {
        const value = choice(m.after);
        votes.set(value, (votes.get(value) ?? 0) + m.weight);
        weight += m.weight;
      }
      for (const [value, total] of votes)
        if (total >= 0.6 * weight && value !== current) {
          voters.filter((m) => choice(m.after) === value).forEach(remember);
          return value;
        }
      return current;
    }
    const light = { ...row.light };
    for (const key of ['level', 'motion', 'width'] as const) {
      if (
        (key === 'motion' && !rig.counts.pan && !rig.counts.tilt) ||
        (key === 'width' && !rig.counts.zoom) ||
        (key === 'level' && !light.level)
      )
        continue;
      const voters = nearest(
        matches,
        ({ before, after }) =>
          percent(before.light[key]) && percent(after.light[key]) && before.light[key] !== after.light[key],
      );
      if (!voters.length) continue;
      let sum = 0,
        weight = 0;
      for (const m of voters) {
        const delta = m.after.light[key] - m.before.light[key];
        sum += m.weight * Math.max(-20, Math.min(20, delta));
        weight += m.weight;
      }
      // Apply a relative adjustment to the target's own look. Preserve
      // blackouts, avoid creating one, and limit extreme changes to 20 points.
      const shift = Math.round(sum / weight);
      const value = Math.max(key === 'level' ? 1 : 0, Math.min(100, light[key] + shift));
      if (value !== light[key]) {
        light[key] = value;
        voters.forEach(remember);
      }
    }
    if (rig.counts.color)
      light.palette = vote(
        light.palette,
        (r) => r.light.palette,
        (v) => Object.hasOwn(arcPalettes, v),
      );
    light.shape = vote(
      light.shape,
      (r) => r.light.shape,
      (v) => Object.hasOwn(arcShapes, v),
    );
    const next = { ...row };
    if (row.surface && row.pattern && surfaces.includes(row.surface))
      next.pattern = vote(
        row.pattern as Proposal['pattern'],
        (r) => r.pattern,
        (v, m) =>
          m.before.surface === row.surface &&
          m.after.surface === row.surface &&
          !!m.before.pattern &&
          !!v &&
          Object.hasOwn(patterns, v),
      );
    if (row.surface && row.pattern && surfaces.includes(row.surface)) {
      const same = (m: Edit) => m.before.surface === row.surface && m.after.surface === row.surface;
      next.backing = vote(
        row.backing,
        (r) => r.backing,
        (v, m) => same(m) && !!v && (v === 'contrast' || v === 'follow' || Object.hasOwn(arcPalettes, v)),
      );
      const changes = nearest(
        matches,
        (m) =>
          same(m) &&
          m.before.pixelLevel !== m.after.pixelLevel &&
          typeof m.before.pixelLevel === 'number' &&
          percent(m.before.pixelLevel) &&
          typeof m.after.pixelLevel === 'number' &&
          percent(m.after.pixelLevel),
      );
      if (changes.length && row.pixelLevel) {
        const weight = changes.reduce((s, m) => s + m.weight, 0);
        const diff =
          changes.reduce((s, m) => s + m.weight * (m.after.pixelLevel! - m.before.pixelLevel!), 0) / weight;
        next.pixelLevel = Math.max(
          0,
          Math.min(100, row.pixelLevel + Math.round(Math.min(20, Math.max(-20, diff)))),
        );
        if (next.pixelLevel !== row.pixelLevel) changes.forEach(remember);
      }
    }
    if (row.optic)
      next.optic = vote(
        row.optic,
        (r) => r.optic ?? 'inherit',
        (v) => v === 'inherit' || (['texture', 'fan', 'halo', 'clear'].includes(v) && optics[v] > 0),
      );
    if (!used.size) continue;
    const cues = [...used].sort((a, b) => a - b);
    const reason = `Learned from cue${cues.length > 1 ? 's' : ''} ${cues.join(', ')} · ${story[i].role}, similar energy and bass.`;
    output[i] = { ...next, light: compatibleArc(light, rig), origin: 'Learned', reason };
    changed++;
  }
  return { rows: output, changed };
}
