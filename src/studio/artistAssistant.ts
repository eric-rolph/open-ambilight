import { evidence } from './agentDraft';
import { artistLayers } from './arcColor';
import { artistReason, neutralArc, validateArc } from './arcLook';
import { arcOf } from './arcPlan';
import {
  artistLimit,
  checkedSample,
  checkedSamples,
  type ArtistField,
  type ArtistSample,
} from './artistBook';
import { applyArtist, captureArtist, artistContext } from './artistMatch';
import { captureArtistOptics } from './artistOptics';
import { artistPixelEdits, artistPixelRow, pixelBacking } from './artistPixels';
import { applyDesigns, designSteps, type Design } from './designCommands';
import type { PixelKind } from './pixelLook';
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

export type ArtistScope = {
  lighting?: boolean;
  surface?: PixelKind;
  optics?: boolean;
  replacePixels?: boolean;
};

function checkScope(scope: ArtistScope) {
  if (scope.lighting === false && !scope.surface && !scope.optics)
    throw Error('Choose lighting, a pixel surface or optics.');
  if (scope.replacePixels && !scope.surface)
    throw Error('Choose a surface before allowing pixel replacement.');
  if (scope.surface !== undefined && scope.surface !== 'strip' && scope.surface !== 'matrix')
    throw Error('Choose matrix or strip.');
}

/** Compare two versions on the same timeline. A new rig must never count
 * as a style correction. Additional lanes are opt-in on both operations. */
export function captureDirection(
  before: Show,
  after: Show,
  cues: readonly number[],
  map?: SongMap,
  scope: ArtistScope = {},
) {
  checkScope(scope);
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
  const optics = scope.optics ? captureArtistOptics(before, after, ids) : undefined;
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
    const raw =
      scope.lighting === false
        ? undefined
        : captureArtist(from[i], { ...to[i], light, origin: 'Edited' }, story[i], meters[i]);
    const pixels = scope.surface ? artistPixelEdits(before, after, i, scope.surface) : {};
    const optic = optics?.get(i);
    const context = artistContext(story[i], meters[i]);
    const edits = { ...raw?.edits, ...pixels, ...(optic ? { optic } : {}) };
    if (!context || !Object.keys(edits).length) {
      skip('No eligible correction. Check scope, protection, blackout, equipment and audio.');
      continue;
    }
    const sample = checkedSample({
        ...context,
        edits,
        ...(Object.keys(pixels).length ? { surface: scope.surface } : {}),
      }),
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
        const { arc, program, tracking, pixels, pixelTracks, ...rest } = cue;
        if (arc) validateArc(arc);
        return {
          ...rest,
          arc: arc && { ...neutralArc(), locked: undefined, reason: undefined, ...arc },
          tracking:
            tracking &&
            (Object.fromEntries(
              Object.keys(tracking)
                .sort()
                .map((id) => [
                  id,
                  Object.fromEntries(
                    Object.entries(tracking[id]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
                  ),
                ]),
            ) as typeof tracking),
          pixels,
          pixelTracks,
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
  scope: ArtistScope = {},
) {
  checkScope(scope);
  const ids = cues === undefined ? before.cues.map((_, i) => i) : selection(before, cues);
  const examples = checkedSamples(samples).map((sample) =>
    sample.edits.backing === 'source'
      ? { ...sample, edits: { ...sample.edits, backing: 'follow' as const } }
      : sample,
  );
  if (new Set(examples.map((e) => JSON.stringify(e))).size !== examples.length)
    throw Error('Remove the duplicate artist example. Source and follow have the same meaning.');
  const { surface, replacePixels = false, lighting = true, optics = false } = scope;
  const unsupported = [
    ...new Set(
      examples.flatMap((s) =>
        (Object.keys(s.edits) as ArtistField[]).filter((key) =>
          supported(key) ? !lighting : key === 'optic' ? !optics : !surface || surface !== s.surface,
        ),
      ),
    ),
  ];
  const meters = evidence(before, map),
    story = productionStory(before, meters);
  const rows = directProduction(before, meters, before, undefined, []);
  if (surface) for (const i of ids) rows[i] = artistPixelRow(before, i, rows[i], surface, replacePixels);
  const result = applyArtist(before, rows, story, meters, ids, examples, {
    lighting,
    pixels: !!surface,
    replacePixels,
    optics,
    effects: false,
    projection: false,
  });
  const skipped = result.skipped.slice();
  const changes = result.changes.filter(({ cue, field, after, before: from }) => {
    if (field !== 'backing') return true;
    const palette = result.rows[cue - 1].light.palette;
    return (
      pixelBacking(after as NonNullable<Design['backing']>, palette) !==
      pixelBacking(from as NonNullable<Design['backing']>, palette)
    );
  });
  for (const cue of new Set(result.changes.map((c) => c.cue)))
    if (!changes.some((c) => c.cue === cue))
      skipped.push({ cue, reason: 'Already matched the resolved backing color.' });
  const review = { changes, skipped, unsupported, surface };
  if (!changes.length)
    return {
      ...review,
      optics: [],
      lines: [] as string[],
      summary: 'No eligible artist changes.',
      verify: (_next: Show) => {
        throw Error('There are no artist changes to replay.');
      },
    };

  const eligible = new Set(ids),
    affected = new Set<number>();
  const candidate = { ...before, cues: before.cues.slice() };
  const designs = new Map<number, Design>();
  for (const { cue, field, before: from, after } of changes) {
    const i = cue - 1,
      c = candidate.cues[i];
    if (
      !eligible.has(i) ||
      c.arc?.locked ||
      c.arc?.level === 0 ||
      before.cues[i].arc?.reason === artistReason ||
      from === after
    )
      throw Error('Invalid or protected artist adjustment. Review the cue selection.');
    if (supported(field)) {
      if (
        !lighting ||
        fieldKept(c, 'arc.' + field) ||
        arcOf(c)[field] !== from ||
        result.rows[i].light[field] !== after
      )
        throw Error('Invalid artist lighting adjustment.');
      const arc = { ...arcOf(c), [field]: after, reason: artistReason };
      validateArc(arc);
      candidate.cues[i] = { ...c, arc, layers: artistLayers(c, arc) };
      affected.add(i);
    } else {
      if (result.rows[i][field] !== after) throw Error('Invalid design adjustment.');
      const d = designs.get(i) ?? {};
      if (field === 'optic') {
        if (!optics || after === 'inherit') throw Error('Choose an eligible optic.');
        d.optic = after as Design['optic'];
      } else {
        if (!surface || rows[i].surface !== surface) throw Error('Choose an available surface.');
        d.surface = surface;
        if (replacePixels) d.replace = true;
        Reflect.set(d, field, after);
      }
      designs.set(i, d);
    }
  }
  const designLines = designSteps(designs);
  const step = affected.size
    ? lightSteps(
        before,
        candidate,
        { label: 'Artist direction', ids },
        prior,
        undefined,
        'artist',
        designLines.length,
      )
    : undefined;
  const lines = planSteps([step?.text ?? prior, ...designLines].join('\n')).slice(
    prior.trim() ? planSteps(prior).length : 0,
  );
  const final = applyDesigns(candidate, designs, true);
  for (const i of designs.keys()) affected.add(i);
  for (const r of final.reviews) if (r.restore) affected.add(r.restore - 1);
  const summary = designs.size
    ? changes.length + ' adjustments across ' + new Set(changes.map((c) => c.cue)).size + ' cues.'
    : step!.summary;
  return { ...review, lines, summary, optics: final.reviews, verify: proof(final.show, base, affected) };
}
