import { evidence } from './agentDraft';
import { artistReason, neutralArc, validateArc } from './arcLook';
import { arcOf } from './arcPlan';
import {
  artistLimit,
  checkedSample,
  checkedSamples,
  type ArtistField,
  type ArtistSample,
} from './artistBook';
import { applyArtist, captureArtist } from './artistMatch';
import { inventory } from './equipment';
import { serializeNative } from './fixtureStorage';
import { lightFields, lightSteps, type LightField } from './lightDirection';
import type { Show } from './model';
import { planSteps } from './planSteps';
import { compatibleArc, directProduction } from './productionScore';
import { productionStory } from './productionStory';
import { fieldKept, recordEdits } from './programFields';
import type { SongMap } from './songScan';

const fields = Object.keys(lightFields) as LightField[];
const supported = (key: ArtistField): key is LightField => Object.hasOwn(lightFields, key);

function selection(show: Show, cues: readonly number[]) {
  if (
    !Array.isArray(cues) ||
    !cues.length ||
    cues.length > artistLimit ||
    new Set(cues).size !== cues.length ||
    Array.from(cues).some((c) => !Number.isInteger(c) || c < 1 || c > show.cues.length)
  )
    throw Error('Choose 1–48 distinct cue numbers from this show.');
  return cues.map((c) => c - 1).sort((a, b) => a - b);
}

/** Capture is an explicit comparison of two versions on the same timeline.
 * Keep only song arc edits. A new rig must never count as a style change. */
export function captureDirection(before: Show, after: Show, cues: readonly number[], map?: SongMap) {
  const ids = selection(before, cues);
  if (
    before.duration !== after.duration ||
    before.bpm !== after.bpm ||
    before.beatOffset !== after.beatOffset ||
    before.beatSha256 !== after.beatSha256 ||
    before.cues.length !== after.cues.length ||
    before.cues.some((c, i) => c.id !== after.cues[i].id || c.time !== after.cues[i].time)
  )
    throw Error('Compare versions with the same cue identities, order and music timing.');

  const meters = evidence(before, map),
    story = productionStory(before, meters);
  const from = directProduction(before, meters, before, undefined, []);
  const to = directProduction(before, meters, after, undefined, []);
  const revised = inventory(after.fixtures);
  const enabled = before.fixtures.some((f) => f.enabled) && revised.enabled.length;
  const samples: ArtistSample[] = [],
    sources: number[] = [];
  const skipped: { cue: number; reason: string }[] = [];
  const unique = new Set<string>();
  for (const i of ids) {
    const cue = i + 1,
      a = before.cues[i],
      b = after.cues[i];
    const skip = (reason: string) => skipped.push({ cue, reason });
    if (!enabled) {
      skip('No enabled fixtures.');
      continue;
    }
    try {
      validateArc(arcOf(a));
      validateArc(arcOf(b));
    } catch {
      skip('Invalid song arc.');
      continue;
    }
    if (a.arc?.level === 0 || b.arc?.level === 0) {
      skip('Kept a blackout.');
      continue;
    }
    if (a.arc?.locked || b.arc?.locked || a.arc?.reason === artistReason || b.arc?.reason === artistReason) {
      skip('Kept a locked or personalized cue.');
      continue;
    }
    // Each correction must remain observable on both rigs. Discard a
    // protected value even when a different field in the cue is usable.
    const oldLook = compatibleArc(arcOf(a), revised),
      newLook = compatibleArc(arcOf(b), revised);
    const light = { ...to[i].light };
    for (const key of fields)
      if (oldLook[key] === newLook[key] || fieldKept(a, 'arc.' + key) || fieldKept(b, 'arc.' + key))
        Reflect.set(light, key, from[i].light[key]);
    const raw = captureArtist(from[i], { ...to[i], light, origin: 'Edited' }, story[i], meters[i]);
    if (!raw) {
      skip('No eligible song arc correction. Check protection, blackout, equipment and audio.');
      continue;
    }
    const sample = checkedSample(raw),
      key = JSON.stringify(sample);
    if (unique.has(key)) {
      skip('Duplicate example.');
      continue;
    }
    unique.add(key);
    samples.push(sample);
    sources.push(cue);
  }
  return { samples, sources, skipped };
}

// Replaying a whole draft attributes changes relative to its original source.
// Recompute only the affected cues. Keep every other field and owner intact.
function proof(candidate: Show, base: Show, affected: Set<number>) {
  const originals = new Map(base.cues.map((c) => [c.id, c]));
  const cues = [...affected].map((i) => {
    const cue = structuredClone(candidate.cues[i]),
      original = originals.get(cue.id);
    candidate.cues[i] = cue;
    if (original?.program) cue.program = structuredClone(original.program);
    else delete cue.program;
    return cue;
  });
  recordEdits({ cues: base.cues }, { cues }, 'assistant');
  // The insertion order of these optional properties depends on the parent draft.
  const snapshot = (show: Show) =>
    serializeNative({
      ...show,
      cues: show.cues.map((cue, i) => {
        if (!affected.has(i)) return cue;
        const { arc, program, ...rest } = cue;
        if (arc) validateArc(arc);
        return {
          ...rest,
          arc: arc && { ...neutralArc(), locked: undefined, reason: undefined, ...arc },
          program,
        };
      }),
    });
  const expected = snapshot(candidate);
  return (next: Show) => {
    if (snapshot(next) !== expected)
      throw Error('The replay differs from the reviewed artist changes. Start a new draft.');
  };
}

/** Produce absolute, bounded commands over the chosen baseline. No scores,
 * effects or simulated equipment are compiled as a side effect of this tool. */
export function personalizeDirection(
  before: Show,
  samples: readonly ArtistSample[],
  cues: readonly number[] | undefined,
  prior = '',
  map?: SongMap,
  base = before,
) {
  const ids = cues === undefined ? before.cues.map((_, i) => i) : selection(before, cues);
  const examples = checkedSamples(samples);
  const supplied = examples.flatMap((s) => Object.keys(s.edits) as ArtistField[]);
  const unsupported = [...new Set(supplied.filter((key) => !supported(key)))];
  const meters = evidence(before, map),
    story = productionStory(before, meters);
  const rows = directProduction(before, meters, before, undefined, []);
  const result = applyArtist(before, rows, story, meters, ids, examples, {
    lighting: true,
    pixels: false,
    replacePixels: false,
    optics: false,
    effects: false,
    projection: false,
  });
  const { changes, skipped } = result;
  const review = { changes, skipped, unsupported };
  if (!changes.length)
    return {
      ...review,
      lines: [] as string[],
      summary: 'No eligible song arc changes.',
      verify: (_next: Show) => {
        throw Error('There are no artist changes to replay.');
      },
    };

  const eligible = new Set(ids),
    affected = new Set<number>();
  const candidate = { ...before, cues: before.cues.slice() };
  for (const { cue, field, before: from, after } of changes) {
    const i = cue - 1,
      c = candidate.cues[i];
    if (
      !eligible.has(i) ||
      !supported(field) ||
      c.arc?.locked ||
      fieldKept(c, 'arc.' + field) ||
      before.cues[i].arc?.reason === artistReason ||
      arcOf(c)[field] !== from ||
      result.rows[i].light[field] !== after ||
      from === after
    )
      throw Error('Invalid or protected artist adjustment. Review the cue selection.');
    const arc = { ...arcOf(c), [field]: after, reason: artistReason };
    validateArc(arc);
    candidate.cues[i] = { ...c, arc };
    affected.add(i);
  }
  const step = lightSteps(before, candidate, { label: 'Artist direction', ids }, prior, undefined, 'artist');
  const lines = planSteps(step.text).slice(prior.trim() ? planSteps(prior).length : 0);
  return { ...review, lines, summary: step.summary, verify: proof(candidate, base, affected) };
}
