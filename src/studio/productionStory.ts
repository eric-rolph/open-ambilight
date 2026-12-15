import type { Show } from './model';
import type { ArcEvidence } from './arcMusic';
import { type Part, percent } from './arcDesign';
import { arcEnd, sectionOf } from './arcPlan';

export type StoryRole = 'introduce' | 'develop' | 'withhold' | 'impact' | 'return' | 'release';
export type StoryBeat = {
  role: StoryRole;
  reason: string;
  /** Earlier cue index, never a reference to a future or invented phrase. */
  anchor?: number;
  /** Whole percent of the cue's available light, before the master. */
  target: number;
  /** Percentage points relative to the preceding cue. Zero at the opening. */
  contrast: number;
  /** Absolute seconds. A cue entry is the fallback when no onset was observed. */
  accent: number;
};

type Passage = {
  e: ArcEvidence;
  part: Part;
  beat: number;
  beats: number;
  body: number;
  accent: number;
  anchor?: number;
};

function passages(show: Show, meters: readonly ArcEvidence[]): Passage[] {
  if (meters.length !== show.cues.length) throw Error('Review the music analysis for the current cue list.');
  const rate = show.bpm / 60;
  const families = new Map<number, number>();
  const roots: number[] = [];
  return show.cues.map((cue, i) => {
    const e = meters[i],
      end = arcEnd(show, i);
    if (!e || ![e.energy, e.bass, e.air, e.attacks, e.tone, e.rise].every(Number.isFinite))
      throw Error('Missing musical evidence for cue ' + (i + 1) + '.');
    const family = cue.phraseFamily;
    let anchor: number | undefined;
    if (e.energy > 0) {
      // Resolve chains back to the original statement so successive variations
      // don't inherit cumulative shifts. Stored phrase IDs survive cue renames.
      const j = e.repeat;
      if (j !== undefined && Number.isInteger(j) && j >= 0 && j < i && meters[j].energy > 0)
        anchor = roots[j];
      else if (family !== undefined) anchor = families.get(family);
      if (family !== undefined && !families.has(family)) families.set(family, anchor ?? i);
    }
    roots.push(anchor ?? i);
    const onset = e.peak;
    return {
      e,
      part: sectionOf(cue),
      anchor,
      beat: cue.time * rate,
      beats: (end - cue.time) * rate,
      body: e.energy > 0 ? 0.62 * e.energy + 0.16 * e.bass + 0.14 * e.attacks + 0.08 * e.air : 0,
      accent:
        e.energy > 0 && typeof onset === 'number' && onset >= cue.time && onset < end ? onset : cue.time,
    };
  });
}

// Prefer entrances over sustained loudness. Integrate the preceding eight beats
// by duration so splitting a steady phrase into tiny cues cannot bias it.
function entrance(rows: Passage[], i: number, reference: number) {
  const { e, part, body, beats } = rows[i],
    prev = rows[i - 1];
  const finale = part === 'finale',
    marked = part === 'drop' || finale;
  if (e.energy < Math.max(32, 0.54 * reference) || (!marked && beats < 0.5)) return 0;
  let total = 0,
    span = 0;
  for (let j = i - 1; j >= 0 && span < 8; j--) {
    const weight = Math.min(rows[j].beats, 8 - span);
    total += weight * rows[j].body;
    span += weight;
  }
  const lift = span ? body - total / span : 0;
  const jump = prev ? body - prev.body : 0;
  const bass = prev ? e.bass - prev.e.bass : 0;
  const entry = marked && prev?.part !== part;
  if (!entry && !(lift >= 12 && jump >= 7) && !(bass >= 26 && jump >= 5)) return 0;
  if (!entry && (part === 'intro' || part === 'outro' || part === 'breakdown' || part === 'suspense'))
    return 0;
  // A crescendo still climbing into the next phrase gets to finish first.
  if (!marked && (part === 'build' || (rows[i + 1]?.body ?? 0) > body + 5)) return 0;
  const attack = Math.max(0, jump) * 0.5 + Math.max(0, lift) * 0.36 + Math.max(0, bass) * 0.18;
  const weight = 0.34 * body + attack + (entry ? 24 : 0) + (finale ? 25 : 0);
  return weight >= 35 ? weight : 0;
}

// Choose a spaced set of entrances across the entire score. A greedy pass can
// spend two adjacent choruses' worth of contrast on a single middle hit.
// Each DP cell is the best score for a prefix with at most k full accents.
function schedule(rows: Passage[]) {
  const selected = new Set<number>();
  const n = rows.length;
  if (!n) return selected;
  const reference = Math.max(...rows.map((r) => r.e.energy * Math.min(1, Math.sqrt(r.beats))));
  const scores = rows.map((_, i) => entrance(rows, i, reference));
  // Allow one main entrance per 48 beats of audible material, leaving at
  // least 16 beats and a complete intervening cue to reset the eye.
  const sounding = rows.reduce((sum, r) => sum + (r.e.energy > 0 ? r.beats : 0), 0);
  const limit = Math.min(scores.filter(Boolean).length, Math.max(1, Math.ceil(sounding / 48)));
  const prefix = rows.map((row, i) => {
    let j = Math.max(-1, i - 2);
    while (j >= 0 && row.beat - rows[j].beat < 16 - 1e-6) j--;
    return j + 1;
  });
  const best = Array.from({ length: limit + 1 }, () => new Float64Array(n + 1));
  for (let k = 1; k <= limit; k++)
    for (let i = 0; i < n; i++) {
      best[k][i + 1] = Math.max(best[k][i], scores[i] + best[k - 1][prefix[i]]);
    }
  for (let i = n - 1, k = limit; i >= 0 && k > 0;) {
    if (best[k][i + 1] > best[k][i]) {
      selected.add(i);
      i = prefix[i] - 1;
      k--;
    } else i--;
  }
  return selected;
}

/** Plan a saved score. Live rows are past observations, never predictions of
 * a future performance. The director decides which channels to apply. */
export function productionStory(show: Show, meters: readonly ArcEvidence[]): StoryBeat[] {
  const rows = passages(show, meters);
  const hits = schedule(rows);
  const result: StoryBeat[] = [];
  const opening = rows.findIndex((r) => r.e.energy > 0);
  const order = [...hits].sort((a, b) => a - b);
  const themes: number[] = [];
  let arrived = 0;
  for (const [i, r] of rows.entries()) {
    const { e, part, body, accent } = r;
    const prior = rows[i - 1],
      previous = result[i - 1];
    const arc = show.cues[i].arc;
    let anchor = r.anchor;
    const next = order[arrived];
    const ahead = next === undefined ? Infinity : rows[next].beat - r.beat;
    const quiet = e.energy <= 23 || part === 'breakdown' || part === 'outro';
    let target: number, role: StoryRole, reason: string;
    if (hits.has(i)) {
      arrived++;
      role = 'impact';
      target = 78 + 0.1 * body + (10 * arrived) / hits.size;
      // Some recordings only have section annotations. A visual callback to
      // an earlier drop with similar timbre does not assert a melodic match.
      // Never override an explicit family or extrapolate from a live take.
      if (
        anchor === undefined &&
        show.cues[i].phraseFamily === undefined &&
        !e.source &&
        (part === 'drop' || part === 'finale')
      ) {
        anchor = themes.find((j) => {
          const from = rows[j].e;
          return (
            Math.abs(from.bass - e.bass) <= 18 &&
            Math.abs(from.attacks - e.attacks) <= 18 &&
            Math.abs(from.tone - e.tone) <= 20 &&
            Math.abs(from.air - e.air) <= 20
          );
        });
        if (anchor === undefined && part === 'drop' && !arc?.locked) themes.push(i);
      }
      reason =
        anchor !== undefined
          ? part === 'finale'
            ? 'Reprise cue ' + (anchor + 1) + ' at the widest scale for the finale.'
            : 'Bring back the colors of cue ' + (anchor + 1) + ' with a stronger entrance.'
          : part === 'finale'
            ? 'Spend the remaining headroom on the finale.'
            : prior && e.bass - prior.e.bass >= 20
              ? 'Open the rig as the bass returns.'
              : 'Give this entrance room above the surrounding phrases.';
    } else if (part === 'suspense' || (next === i + 1 && ahead <= 16.01 && i !== opening)) {
      role = 'withhold';
      target = part === 'suspense' ? 7 + 0.14 * body : 17 + 0.34 * body;
      reason =
        next !== undefined && ahead <= 16.01
          ? 'Pull back before cue ' + (next + 1) + ' to make its entrance read.'
          : 'Keep the stage narrow through the pause.';
    } else if (i === opening || (part === 'intro' && !quiet && anchor === undefined)) {
      role = 'introduce';
      target = 21 + 0.48 * body;
      reason = 'Introduce one color and leave the widest look in reserve.';
    } else if (quiet || (prior && body - prior.body < -22 && part !== 'build')) {
      role = 'release';
      target = 14 + 0.39 * body;
      if (part === 'outro' && opening >= 0 && i > opening) {
        anchor ??= opening;
        target = Math.min(previous.target, target * (i === rows.length - 1 ? 0.48 : 0.85));
        reason = 'Let the colors of cue ' + (anchor + 1) + ' recede into the ending.';
      } else
        reason =
          e.tone > e.attacks + 20
            ? 'Leave the sustained line exposed.'
            : 'Give the quieter phrase room to breathe.';
    } else if (anchor !== undefined) {
      role = 'return';
      target = 0.35 * result[anchor].target + 0.65 * (32 + 0.55 * body);
      reason = 'Recall cue ' + (anchor + 1) + ' with a new scale and the same color family.';
    } else {
      role = 'develop';
      const building = part === 'build' || e.rise >= 20;
      target = Math.min(78, 30 + 0.54 * body + (building ? 9 : 0));
      reason =
        building && ahead <= 32.01
          ? 'Gather movement toward cue ' + (next + 1) + ' and keep brightness in reserve.'
          : building
            ? 'Build motion first and let the light follow.'
            : e.tone > e.attacks + 20
              ? 'Carry the sustained notes with slow movement.'
              : e.air > e.bass + 16
                ? 'Trace the upper rhythm with small details.'
                : 'Keep the pulse moving below the main accents.';
    }
    if (e.energy <= 0) {
      target = 0;
      reason =
        role === 'withhold'
          ? 'Leave a dark gap before the next entrance.'
          : 'Rest through this empty passage.';
      if (role !== 'withhold') role = 'release';
      anchor = undefined;
    }
    if (arc?.locked) {
      target = arc.level;
      reason = 'Keep the locked look at ' + arc.level + '%.';
    }
    target = percent(target);
    result.push({
      role,
      reason,
      ...(anchor === undefined ? {} : { anchor }),
      target,
      contrast: previous ? target - previous.target : 0,
      accent,
    });
  }
  return result;
}
