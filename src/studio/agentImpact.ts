import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';
import { channelMatches, channelStatus, type ReviewFrame } from './cadChannelReview';
import { cadChannel, packCadChannels } from './cadChannels';
import { callNumber } from './callNumbers';
import { customChannels, wireRoles } from './controlPatch';
import { ShowEngine } from './engine';
import { fixtureNumbers, type Show } from './model';
import { recordingAnalysis, recordingHash, recordingLength } from './nightfallRecording';
import { buildPatch, encodeDmx } from './patch';
import { tracePlayer, type TraceMusicData } from './outputTrace';
import { renderScoreSample, scoreLimits } from './scoreSample';

const recorded = (show: Show) =>
  show.beatSha256 === recordingHash && show.duration === recordingLength;

// Give each enabled fixture equal weight so a long strip cannot dominate
// the comparison. Max RGB is a signal level, not measured photometry.
function previewSignal(show: Show, rgb: Map<string, Uint8Array>) {
  let count = 0, sum = 0, lit = 0;
  const channels = [0, 0, 0];
  for (const f of show.fixtures) {
    if (!f.enabled) continue;
    const pixels = rgb.get(f.id);
    if (!pixels?.length) continue;
    const cells = pixels.length / 3;
    let level = 0;
    for (let i = 0; i < pixels.length; i += 3) {
      level += Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
      for (let k = 0; k < 3; k++) channels[k] += pixels[i + k] / cells;
    }
    count++;
    sum += level / cells;
    if (level) lit++;
  }
  const mean = (value: number) => count ? Math.round(value / count * 10) / 10 : null;
  return { fixtures: count, lit, meanPeakRGB: mean(sum), meanRGB: channels.map(mean) };
}

function side(show: Show, music?: TraceMusicData) {
  const { fixtures } = show;
  const allocation = buildPatch(fixtures);
  // A draft may add the first or remove the last fixture. The empty side is
  // an empty address directory for this in-memory comparison only.
  const patch = fixtures.length ? allocation : { ...allocation, valid: true, errors: [] };
  if (!patch.valid) throw Error(patch.errors[0] ?? 'Check the patch.');
  const limits = scoreLimits(show);
  const modes = new Map<number, ReturnType<typeof customChannels>>();
  function ranges(ids: string[]) {
    const text = fixtureNumbers(ids, fixtures);
    return text.length <= 200 ? text : text.slice(0, text.lastIndexOf(',', 200)) + ', …';
  }
  return {
    patch,
    read(time: number, audio: AudioAnalysisFrame) {
      // Isolate seeks so motor history and the order of requested times cannot affect the sample.
      const { index, age, frame, wire } = (() => {
        if (music) {
          const seek = tracePlayer(show, music, time);
          const wire = seek.read(0);
          const { cue, age } = seek.player.status();
          return { index: cue - 1, age, frame: seek.output, wire };
        }
        const engine = new ShowEngine();
        engine.prepare(fixtures);
        const target = renderScoreSample(engine, show, time, audio);
        return { ...target, wire: encodeDmx(patch, target.frame.rgb, false, engine.outputAim) };
      })();
      const cue = show.cues[index];
      const issues = limits(index);
      const summary = (affected: Set<string>) => ({
        cue: index + 1, callNumber: callNumber(cue, index), age,
        preview: previewSignal(show, frame.rgb),
        affectedCount: affected.size, affectedFixtures: ranges([...affected]),
        limitCount: issues.length,
        limits: issues.slice(0, 4).map(({ layer, label, fixtures: units }) => ({
          layer, label, count: units.length, fixtures: ranges(units.map(n => fixtures[n - 1].id)),
        })),
      });
      return { index, age, wire, summary };
    },
    channel(owner: number, slot: number, value: number) {
      if (owner < 0) return null;
      const f = fixtures[owner];
      if (f.personality && !modes.has(owner)) modes.set(owner, customChannels(patch.rows[owner]));
      const mapped = modes.get(owner)?.[slot];
      const layout = wireRoles[f.profile];
      const role = mapped?.role ?? layout[slot % layout.length];
      const cell = mapped ? mapped.cell : f.ledCount > 1 ? Math.floor(slot / layout.length) + 1 : null;
      return {
        fixture: owner + 1, slot: slot + 1, role, value,
        ...(mapped?.control ? { control: mapped.control } : {}),
        ...(cell ? { cell } : {}),
      };
    },
  };
}

/** Compare physical addresses across independent score seeks. The optional fixture
 * selects detail by original one-based number, following its ID through edits.
 * Full-rig totals remain visible even when detail focuses on one fixture. */
export function agentImpact(before: Show, after: Show, times: number[], fixture?: number, music?: TraceMusicData) {
  const end = Math.min(before.duration, after.duration);
  if (!Array.isArray(times) || !times.length || times.length > 8)
    throw RangeError('Choose 1–8 sample times in seconds.');
  for (const t of times)
    if (!Number.isFinite(t) || t < 0 || t >= end) throw RangeError('Choose a time inside both scores.');
  if (fixture !== undefined && (!Number.isInteger(fixture) || fixture < 1 || fixture > before.fixtures.length))
    throw RangeError('Choose a one-based fixture number from the original show.');

  const left = side(before, music), right = side(after, music);
  const target = fixture === undefined ? undefined : before.fixtures[fixture - 1];
  const next = target ? after.fixtures.findIndex(f => f.id === target.id) : -1;
  const measured = recorded(before) && recorded(after);
  // Limit the combined result across times, with room for a full moving head at one instant.
  const budget = Math.floor((target ? 96 : 32) / times.length);
  const samples = times.map(time => {
    const audio = measured ? recordingAnalysis(time, 1) : EMPTY_AUDIO_ANALYSIS;
    const a = left.read(time, audio), b = right.read(time, audio);
    const packet = packCadChannels(left.patch, right.patch, a.wire, b.wire, time);
    const review: ReviewFrame = {
      before, after, packet, beforeIndex: a.index, age: b.age,
      row: { index: b.index, name: after.cues[b.index].name }, proposal: 'Draft',
    };
    // The same assignment filter as Studio catches mode changes at the same
    // address, even when the replacement happens to send the same byte.
    const assignments = channelMatches(review, 'assignment', '');
    let cursor = 0;
    const affectedBefore = new Set<string>(), affectedAfter = new Set<string>();
    let changed = 0, added = 0, released = 0, reassigned = 0, differences = 0;
    let detailCount = 0, detailDifferences = 0;
    const edits: number[] = [], unchanged: number[] = [];
    for (let i = 0; i < packet.count; i++) {
      const row = cadChannel(packet, i);
      const from = before.fixtures[row.beforeOwner], to = after.fixtures[row.afterOwner];
      const assigned = assignments[cursor] === i;
      if (assigned) cursor++;
      const different = assigned || row.changed || !from || !to;
      if (different) {
        differences++;
        if (from) affectedBefore.add(from.id);
        else added++;
        if (to) affectedAfter.add(to.id);
        else released++;
        if (row.changed) changed++;
        if (row.reassigned) reassigned++;
      }
      if (target ? from !== target && to?.id !== target.id : !different) continue;
      detailCount++;
      if (different) detailDifferences++;
      const entries = different ? edits : unchanged;
      if (entries.length < budget) entries.push(i);
    }
    const channels = edits.concat(unchanged).slice(0, budget).map(i => {
      const row = cadChannel(packet, i);
      return {
        universe: row.universe, channel: row.channel, status: channelStatus(review, row),
        before: left.channel(row.beforeOwner, row.beforeSlot, row.from),
        after: right.channel(row.afterOwner, row.afterSlot, row.to),
      };
    });
    return {
      time, before: a.summary(affectedBefore), after: b.summary(affectedAfter),
      addresses: packet.count, differences, changed, added, released, reassigned,
      remapped: assignments.length - reassigned,
      detailDifferences, channels, omittedChannels: detailCount - channels.length,
    };
  });
  return {
    playback: music ? 'take' : 'score',
    scope: (music ? 'Recorded playbacks at independent point seeks. No live inputs, motor history, ' :
      'Offline encoded cue targets at sampled seconds only. No live inputs, motor history, executors, ') +
      'stage-only visuals or equipment output. Rig totals include all fixtures. Changed bytes can overlap ' +
      'assignment changes. Layer limits precede tracking and fades. Detail prioritizes differences. ' +
      'Preview = per-fixture mean RGB and max-component levels (0–255), not photometry.',
    audio: music?.audio ?? (measured ? 'measured' : 'neutral'),
    signal: music ? `Take using ${music.audio} at ${music.sensitivity}x sensitivity` : measured ? 'Nightfall analysis at unit sensitivity' : 'No shared verified Nightfall recording. Neutral input on both sides.',
    ...(target ? { fixture: { before: fixture, after: next === -1 ? null : next + 1 } } : {}),
    samples,
  };
}
