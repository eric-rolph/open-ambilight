import { ShowEngine } from './engine';
import { clamp, validateShow, type Show } from './model';
import { NIGHTFALL_LENGTH, Nightfall } from './nightfall';
import { buildPatch, encodeDmx, MAX_UNIVERSE, type Patch } from './patch';
import { cueDuration } from './transition';

/** An offline timeline sample with the same demo analysis as Studio's cue
 * previews. No live overrides, recorded playbacks or prior motor history. */
export function previewCue(
  show: Show,
  patch: Patch,
  cueIndex: number,
  fraction: number,
  blackout: boolean,
  universe: number,
): Uint8Array {
  if (!Number.isInteger(universe) || universe < 1 || universe > MAX_UNIVERSE)
    throw Error('Select a universe from 1 to ' + MAX_UNIVERSE + '.');
  return previewPatch(show, patch, cueIndex, fraction, blackout).get(universe) ?? new Uint8Array(512);
}

/** One render for a whole-patch comparison, even for sparse or split fixtures. */
export function previewPatch(
  show: Show, patch: Patch, cueIndex: number, fraction: number, blackout: boolean,
) {
  if (!patch?.valid) throw Error(patch?.errors?.[0] ?? 'Resolve the patch before sampling a cue.');
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1 || typeof blackout !== 'boolean')
    throw Error('Check the cue position and blackout setting.');
  validateShow(show);
  if (!Number.isInteger(cueIndex) || !show.cues[cueIndex]) throw Error('Select a cue from this show.');

  // A patch retains references to the original editable fixtures. Recompile
  // to catch a stale layout even after in-place edits, and use current mutes.
  const draft = buildPatch(show.fixtures);
  if (!draft.valid) throw Error(draft.errors[0]);
  if (draft.layoutKey !== patch.layoutKey) throw Error('The patch has changed. Refresh the draft.');

  const cue = show.cues[cueIndex],
    previous = show.cues[cueIndex - 1];
  const end = show.cues[cueIndex + 1]?.time ?? show.duration;
  const cueAge = (end - cue.time) * fraction,
    time = cue.time + cueAge;
  const duration = cueDuration(cue);
  const song = new Nightfall(Math.round(show.bpm));
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const frame = engine.render({
    show,
    cue,
    previous,
    time,
    cueAge,
    mix: previous && duration ? clamp(cueAge / duration) : 1,
    audio: song.analysis((time * NIGHTFALL_LENGTH) / show.duration, 1),
    // Blackout means cutting the sampled frame, retaining its current aim.
    blackout: false,
  });
  // Use the physical path, never the audience-facing preview. A muted fixture
  // has no previously held position in an isolated offline sample.
  for (const f of show.fixtures) {
    if (!f.enabled) engine.outputAim.delete(f.id);
    else {
      const aim = engine.outputAim.get(f.id)!;
      aim.zoom ??= f.zoom;
      aim.iris ??= f.iris;
      aim.frost ??= f.frost;
      aim.framing ??= f.framing;
      aim.focusDistance ??= f.focusDistance;
    }
  }
  const packet = encodeDmx(draft, frame.rgb, blackout, engine.outputAim);
  // Offsets come from the encoder's patch compiler for both OAD formats,
  // including sparse universes and pixels carried from an earlier universe.
  const result = new Map<number,Uint8Array>();
  for (const row of draft.rows) {
    for (const span of row.spans) {
      if (result.has(span.universe)) continue;
      const start = span.offset - (span.channel - 1);
      result.set(span.universe, packet.slice(start, start + 512));
    }
  }
  return result;
}
