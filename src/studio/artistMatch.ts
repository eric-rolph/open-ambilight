import type { ArtistSample, ArtistField, ArtistChange } from './artistBook';
import { arcPalettes, arcShapes, artistReason } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import { inventory } from './equipment';
import type { Show } from './model';
import { patterns, pixelKind, pixelLooks } from './pixelLook';
import { chapters, inserts } from './productionDirection';
import { opticalInventory, orchestrateOptics } from './productionOptics';
import { availableSurfaces, type Proposal, type Policies } from './productionScore';
import type { StoryBeat } from './productionStory';
import { fieldKept, scoreArc } from './programFields';

const percent = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;
const positive = (v: number) => percent(v) && v > 0;
const choice = (options: object, value: unknown) =>
  typeof value === 'string' && Object.hasOwn(options, value);
const backing = { ...arcPalettes, follow: '', contrast: '' };

export function artistContext(beat: StoryBeat, meter: ArcEvidence) {
  if (
    !beat ||
    !meter ||
    !choice(chapters, beat.role) ||
    !positive(beat.target) ||
    !positive(meter.energy) ||
    ![meter.bass, meter.attacks, meter.tone, meter.air].every(percent) ||
    ![meter.rise, beat.contrast].every((x) => Number.isInteger(x) && Math.abs(x) <= 100)
  )
    return;
  const { role, target, contrast } = beat;
  const { energy, bass, attacks, tone, air, rise } = meter;
  return {
    role,
    target,
    contrast,
    energy,
    bass,
    attacks,
    tone,
    air,
    rise,
    live: meter.source === 'Live input',
  };
}

function excluded(row: Proposal) {
  if (!row.use) return 'Cue excluded from this draft.';
  if (row.light.locked) return 'Kept a locked cue.';
  if (!positive(row.light.level)) return 'Kept the blackout.';
  if (row.origin === 'Learned' || row.light.reason === artistReason)
    return 'Already personalized. Start from an unpersonalized draft.';
}

/** Explicit, portable human corrections only. A cue number, timestamp, raw
 * text, recording, rig identity or simulated effect has no role in a vote. */
export function captureArtist(
  before: Proposal,
  after: Proposal,
  beat: StoryBeat,
  meter: ArcEvidence,
): ArtistSample | undefined {
  const music = artistContext(beat, meter);
  if (!music || excluded(before) || excluded(after) || after.origin !== 'Edited') return;
  const edits: ArtistSample['edits'] = {};
  const delta = (x: number, y: number) => Math.max(-20, Math.min(20, y - x));
  const a = before.light,
    b = after.light;
  for (const k of ['level', 'motion', 'width'] as const)
    if (percent(a[k]) && percent(b[k]) && a[k] !== b[k]) edits[k] = delta(a[k], b[k]);
  if (a.palette !== b.palette && choice(arcPalettes, b.palette)) edits.palette = b.palette;
  if (a.shape !== b.shape && choice(arcShapes, b.shape)) edits.shape = b.shape;
  const optic = after.optic ?? 'inherit';
  if ((before.optic ?? 'inherit') !== optic && choice(inserts, optic)) edits.optic = optic;
  const surface = before.surface;
  if (
    (surface === 'strip' || surface === 'matrix') &&
    surface === after.surface &&
    choice(patterns, before.pattern) &&
    choice(patterns, after.pattern)
  ) {
    if (before.pattern !== after.pattern) edits.pattern = after.pattern;
    const color = after.backing ?? 'follow';
    if ((before.backing ?? 'follow') !== color && choice(backing, color)) edits.backing = color;
    // Implicit following is not a second adjustment to the pixel channel.
    const level = before.pixelLevel ?? a.level;
    if (
      after.pixelLevel !== undefined &&
      positive(level) &&
      positive(after.pixelLevel) &&
      level !== after.pixelLevel
    )
      edits.pixelLevel = delta(level, after.pixelLevel);
    if (edits.pattern || edits.backing || edits.pixelLevel) return { ...music, surface, edits };
  }
  if (Object.keys(edits).length) return { ...music, edits };
}

type Match = { sample: ArtistSample; index: number; weight: number };

// Use the same gates in both directions. A hidden, disabled or reserved
// control cannot stand in for a visible correction made by the operator.
function channels(show: Show, policy: Partial<Policies>) {
  const rig = inventory(show.fixtures);
  const surfaces = availableSurfaces(rig);
  const optics = policy.optics !== false && opticalInventory(show);
  const pixels = (i: number, surface: ArtistSample['surface']) => {
    const cue = show.cues[i];
    return (
      policy.pixels !== false &&
      surface &&
      surfaces.includes(surface) &&
      !fieldKept(cue, 'pixels') &&
      !fieldKept(cue, 'pixelTracks') &&
      (policy.replacePixels || !pixelLooks(cue).some((p) => pixelKind(p.target) === surface))
    );
  };
  const lighting = (i: number, field: ArtistField) =>
    policy.lighting !== false &&
    !fieldKept(show.cues[i], 'arc.' + field) &&
    !(field === 'motion' && !rig.counts.pan && !rig.counts.tilt) &&
    !(field === 'width' && !rig.counts.zoom) &&
    !(field === 'palette' && !rig.counts.color);
  return { enabled: rig.enabled.length, lighting, pixels, optics };
}

const lightFields = ['level', 'motion', 'width', 'shape', 'palette'] as const;

export function filterArtistCapture(
  show: Show,
  i: number,
  sample: ArtistSample | undefined,
  policy: Partial<Policies> = {},
): ArtistSample | undefined {
  const cue = show.cues[i];
  if (!sample || !cue || cue.arc?.locked || cue.arc?.level === 0 || cue.arc?.reason === artistReason) return;
  const controls = channels(show, policy);
  if (!controls.enabled) return;
  const copy = { ...sample, edits: { ...sample.edits } };
  for (const field of lightFields) if (!controls.lighting(i, field)) delete copy.edits[field];
  if (!controls.pixels(i, sample.surface)) {
    delete copy.surface;
    delete copy.edits.pattern;
    delete copy.edits.backing;
    delete copy.edits.pixelLevel;
  }
  const optic = copy.edits.optic;
  if (optic) {
    if (!controls.optics || !controls.optics.clear) delete copy.edits.optic;
    else if (
      optic !== 'inherit' &&
      (!controls.optics[optic] ||
        !orchestrateOptics(
          show,
          show.cues.map((_, j) => (i === j ? optic : 'inherit')),
        ).rows[i].applied)
    )
      delete copy.edits.optic;
  }
  return Object.keys(copy.edits).length ? copy : undefined;
}

// Same acoustic scale as in-show corrections. Local phrase indices cannot
// identify related passages across songs. Keep live and recorded takes apart.
export function artistSimilarity(a: Omit<ArtistSample, 'edits'>, b: ArtistSample) {
  if (a.role !== b.role || a.live !== b.live) return 0;
  const energy = Math.abs(a.energy - b.energy),
    bass = Math.abs(a.bass - b.bass),
    attacks = Math.abs(a.attacks - b.attacks),
    tone = Math.abs(a.tone - b.tone),
    air = Math.abs(a.air - b.air),
    target = Math.abs(a.target - b.target);
  if (energy > 24 || target > 22 || Math.max(bass, attacks, tone, air) > 36) return 0;
  const distance =
    (3 * energy +
      2 * bass +
      2 * attacks +
      tone +
      air +
      2 * target +
      Math.abs(a.rise - b.rise) +
      Math.abs(a.contrast - b.contrast) / 2) /
    13;
  const weight = Math.max(0, 1 - distance / 18) ** 2;
  return weight >= 0.1 ? weight : 0;
}

function contrastLimit(
  show: Show,
  rows: Proposal[],
  output: Proposal[],
  story: StoryBeat[],
  i: number,
  level: number,
) {
  const actual = (j: number) => {
    const cue = show.cues[j];
    return !rows[j].use || cue.arc?.locked ? (cue.arc?.level ?? 100) : scoreArc(cue, rows[j].light).level;
  };
  const original = rows[i].light.level;
  // Keep at least 20 points into a strong entrance. For an already smaller
  // interval, leave its contrast intact. Either cue can be deselected later.
  if (story[i].role === 'withhold' && story[i + 1]?.role === 'impact')
    return Math.min(level, Math.max(original, actual(i + 1) - 20));
  if (story[i].role === 'impact' && story[i - 1]?.role === 'withhold') {
    const previous = actual(i - 1);
    const high = output[i - 1] === rows[i - 1] ? previous : Math.max(previous, output[i - 1].light.level);
    return Math.max(level, Math.min(original, high + 20));
  }
  return level;
}

// Choose neighbors separately per parameter. Keep all ties at the third
// neighbor so the order of an imported file cannot resolve a disagreement.
function decide(matches: Match[], field: ArtistField, before: string | number) {
  const votes = new Map<string | number, Match[]>();
  let count = 0,
    total = 0,
    cutoff = 0;
  for (const m of matches) {
    const value = m.sample.edits[field];
    if (value === undefined) continue;
    if (count >= 3 && m.weight < cutoff) break;
    cutoff = m.weight;
    total += m.weight;
    count++;
    const key = typeof value === 'number' ? Math.sign(value) : value;
    const group = votes.get(key) ?? [];
    group.push(m);
    votes.set(key, group);
  }
  for (const [key, group] of votes) {
    const support = group.reduce((sum, m) => sum + m.weight, 0);
    if (support < 0.6 * total) continue;
    let after = key;
    if (typeof before === 'number' && typeof key === 'number') {
      const delta = group.reduce((sum, m) => sum + m.weight * Number(m.sample.edits[field]), 0) / support;
      const minimum = field === 'level' || field === 'pixelLevel' ? 1 : 0;
      after = Math.max(minimum, Math.min(100, before + Math.round(delta)));
    }
    // Heuristic match strength, not a probability. A single remote neighbor
    // should never look as compelling as an exact acoustic match.
    const strength = Math.max(1, Math.round(100 * (support / total) * group[0].weight));
    return { field, before, after, strength, examples: group.map((m) => m.index + 1) };
  }
}

export function applyArtist(
  show: Show,
  rows: Proposal[],
  story: StoryBeat[],
  meters: ArcEvidence[],
  targets: number[],
  samples: readonly ArtistSample[],
  policy: Partial<Policies> = {},
) {
  const output = rows.slice();
  const skipped: { cue: number; reason: string }[] = [];
  const edits = new Map<number, ArtistChange[]>();
  const controls = channels(show, policy);
  const complete = [show.cues, story, meters].every((list) => list.length === rows.length);
  const plan = (i: number) => {
    const row = rows[i],
      cue = show.cues[i],
      beat = story[i];
    if (!complete || !row || !cue) return 'Refresh the current cue list and music analysis.';
    if (!controls.enabled) return 'No enabled fixtures.';
    if (cue.arc?.locked) return 'Kept a locked cue.';
    if (cue.arc?.level === 0) return 'Kept the blackout.';
    if (cue.arc?.reason === artistReason) return 'Already personalized. Start from an unpersonalized draft.';
    if (row.origin === 'Edited') return 'Kept a hand-edited cue.';
    const reason = excluded(row);
    if (reason) return reason;
    const music = artistContext(beat, meters[i]);
    if (!music) return 'No usable music evidence.';
    const matches = samples
      .map((sample, index) => ({ sample, index, weight: artistSimilarity(music, sample) }))
      .filter((m) => m.weight > 0)
      .sort((a, b) => b.weight - a.weight || a.index - b.index);
    if (!matches.length) return 'No close example for this musical role and sound.';
    const changes: ArtistChange[] = [];
    const next = { ...row, light: { ...row.light } };
    let conflict = false,
      same = false;
    function propose(field: ArtistField, before: string | number, voters = matches) {
      if (!voters.some((m) => m.sample.edits[field] !== undefined)) return;
      const vote = decide(voters, field, before);
      if (!vote) {
        conflict = true;
        return;
      }
      if (field === 'level' && typeof vote.after === 'number')
        vote.after = contrastLimit(show, rows, output, story, i, vote.after);
      if (vote.after === before) {
        same = true;
        return;
      }
      changes.push({ cue: i + 1, ...vote });
      return vote.after;
    }
    for (const field of lightFields) {
      if (!controls.lighting(i, field)) continue;
      const value = propose(field, row.light[field]);
      if (value !== undefined) Reflect.set(next.light, field, value);
    }
    if (row.pattern && controls.pixels(i, row.surface)) {
      const voters = matches.filter((m) => m.sample.surface === row.surface);
      const level = row.pixelLevel ?? row.light.level;
      if (positive(level)) {
        const pattern = propose('pattern', row.pattern, voters);
        const color = propose('backing', row.backing ?? 'follow', voters);
        const pixels = propose('pixelLevel', level, voters);
        if (pattern !== undefined) next.pattern = pattern as Proposal['pattern'];
        if (color !== undefined) next.backing = color as Proposal['backing'];
        if (pixels !== undefined) next.pixelLevel = pixels as number;
      }
    }
    if (controls.optics && controls.optics.clear) {
      const value = propose('optic', row.optic ?? 'inherit');
      if (value !== undefined) next.optic = value as Proposal['optic'];
    }
    if (!changes.length)
      return conflict
        ? 'Similar examples disagree.'
        : same
          ? 'Already matched or at a limit.'
          : 'Kept protected or disabled fields, existing pixels or unsupported equipment.';
    edits.set(i, changes);
    output[i] = next;
  };
  for (const i of [...new Set(targets)].sort((a, b) => a - b)) {
    if (!Number.isInteger(i) || i < 0 || i >= rows.length) continue;
    const reason = plan(i);
    if (reason) skipped.push({ cue: i + 1, reason });
  }
  // Hardware presence alone is insufficient. Use the compiler's reservation,
  // playback ownership, protected mark and writable restore checks in one pass.
  if ([...edits.values()].some((list) => list.some((c) => c.field === 'optic' && c.after !== 'inherit'))) {
    const excluded = new Set(output.flatMap((d, i) => (!d.use || show.cues[i].arc?.locked ? [i] : [])));
    const review = orchestrateOptics(
      show,
      output.map((d) => d.optic ?? 'inherit'),
      excluded,
    );
    for (const [i, list] of edits) {
      const pos = list.findIndex((c) => c.field === 'optic' && c.after !== 'inherit');
      if (pos < 0 || review.rows[i].applied) continue;
      list.splice(pos, 1);
      if (rows[i].optic === undefined) delete output[i].optic;
      else output[i].optic = rows[i].optic;
      if (!list.length) {
        output[i] = rows[i];
        edits.delete(i);
        skipped.push({
          cue: i + 1,
          reason: review.rows[i].detail || 'Optical controls reserved or unavailable.',
        });
      }
    }
  }
  const changes: ArtistChange[] = [];
  for (const [i, list] of edits) {
    const next = output[i];
    next.origin = 'Learned';
    if (next.effect) next.effectLight = { ...(rows[i].effectLight ?? rows[i].light) };
    next.light = { ...scoreArc(show.cues[i], next.light), reason: artistReason };
    next.reason =
      'Artist examples · ' +
      chapters[story[i].role] +
      ', ' +
      meters[i].energy +
      '% energy, ' +
      meters[i].bass +
      '% bass.';
    changes.push(...list);
  }
  return { rows: output, changes, skipped: skipped.sort((a, b) => a.cue - b.cue) };
}
