import { cueAt, clamp, type Show } from './model';
import type { AudioAnalysisFrame } from '../types';
import { cueDuration } from './transition';
import { ShowEngine } from './engine';
import { buildPatch, encodeDmx } from './patch';
import { packCadChannels, cadChannel } from './cadChannels';
import { callLabel } from './callNumbers';
import type { ReviewFrame } from './cadChannelReview';
import { inventory, layerLimits } from './equipment';

// Score preview is a deterministic seek. Both sides use the same sample,
// including the previous look during a fade and the design's stored tracking.
// Never encode the preview aim. It can contain simulated audience sweeps.
export function renderScoreSample(engine: ShowEngine, show: Show, time: number, audio: AudioAnalysisFrame) {
  if (!Number.isFinite(time) || time < 0 || time >= show.duration)
    throw Error('Choose a point inside the score.');
  const index = cueAt(show.cues, time);
  const cue = show.cues[index], previous = show.cues[index - 1];
  const age = time - cue.time, fade = cueDuration(cue);
  const frame = engine.render({
    show, cue, previous, time, fxTime: time, cueAge: age,
    previousAge: previous ? time - previous.time : undefined,
    mix: previous && fade ? clamp(age / fade) : 1, audio, blackout: false,
  });
  return { frame, index, age };
}

/** One immutable show per side of a moving comparison. The frame is
 * borrowed until the next call. The worker clones it before advancing. */
export function scoreSampler(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  return (time: number, audio: AudioAnalysisFrame) => {
    engine.resetScoreHistory();
    return renderScoreSample(engine, show, time, audio).frame;
  };
}

function snapshot(show: Show, time: number, audio: AudioAnalysisFrame) {
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0] ?? 'Check the patch.');
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const { frame, index, age } = renderScoreSample(engine, show, time, audio);
  return { patch, index, age, wire: encodeDmx(patch, frame.rgb, false, engine.outputAim) };
}

export function compareScoreSample(
  before: Show, after: Show, time: number, audio: AudioAnalysisFrame, source: string,
) {
  const left = snapshot(before, time, audio), right = snapshot(after, time, audio);
  const packet = packCadChannels(left.patch, right.patch, left.wire, right.wire, time);
  const changed = new Set<number>();
  let slots = 0;
  for (let i = 0; i < packet.count; i++) {
    const row = cadChannel(packet, i);
    if (row.changed) {
      slots++;
      changed.add(row.afterOwner);
    }
  }
  const { index, age } = right;
  const cue = after.cues[index];
  const frame: ReviewFrame = {
    before, after, packet, age, beforeIndex: left.index,
    row: { index, name: 'Cue ' + callLabel(cue, index) + ' · ' + cue.name },
    proposal: source + ' · score preview at ' + time.toFixed(3) + ' s',
  };
  return { frame, slots, changed };
}

// Return durable fixture numbers, not a list of HTML labels. The handoff
// resolves these through the accompanying fixture table, including muted rows.
export function scoreLimits(show: Show) {
  const rig = inventory(show.fixtures);
  const numbers = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  return (index: number) => show.cues[index].layers.flatMap((layer, i) =>
    layer.enabled ? layerLimits(rig, layer).map(limit => ({
      layer: i + 1, name: layer.name, label: limit.label,
      fixtures: limit.ids.map(id => numbers.get(id)!),
    })) : [],
  );
}
