import { festivalScreen } from '../walls/panelPlot';
import { arrange, type Score } from '../walls/score';
import { sampleChoreography } from './choreography';
import { PlaybackRack } from './executorRuntime';
import { validateShow, type Cue, type Fixture, type Layer, type Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { buildPatch } from './patch';
import { hasMatrix } from './pixelLook';
import { playbackClaims } from './playbackTracking';
import { fieldKept } from './programFields';
import { layerPreserves } from './programming';
import { projectWall } from './projectWall';
import { cook } from './recipeDesk';
import { rowAttributes } from './tracking';
import { cueDuration } from './transition';

// Only the recording demo has a complete implicit procedural score on a
// physical RGB wall. Never silently substitute it for a detached project edit.
function proceduralScore(show: Show, start: number, end: number): Score {
  if (show.wallScore) {
    const score = projectWall(show);
    if (!score) throw Error('The wall belongs to another recording or duration. Restore its music first.');
    if (
      score.mix ||
      score.scenes.some(
        (s, i) => s.slot && s.time < end && (score.scenes[i + 1]?.time ?? show.duration) > start,
      )
    )
      throw Error('This interval uses external media. Set wall media mix to zero and clear its media slots.');
    return score;
  }
  if (
    show.name !== 'Nightfall' ||
    show.beatSha256 !== recordingHash ||
    show.duration !== recordingLength ||
    show.fixtures.length !== 400 ||
    show.fixtures[0].id !== 'night-amphitheatre-1' ||
    !festivalScreen(show)
  )
    throw Error('Save a video wall score linked to this recording first.');
  return { format: 'open-ambilight/walls-1', scenes: arrange(), mix: 0, mask: 0, mesh: false };
}

// buildPatch validates the cell range and uniqueness of every role. Allow
// exact component permutations but never invent missing colours or a master.
function rgbMatrix(f: Fixture) {
  if (f.profile !== 'rgb') return false;
  const channels = f.personality?.channels;
  if (!channels) return true;
  if (channels.length !== 3 * f.ledCount) return false;
  if (f.ledCount === 1 && new Set(channels.map((c) => c.role)).size !== 3) return false;
  return channels.every(
    (c) =>
      (f.ledCount === 1 || c.cell !== undefined) &&
      (c.role === 'red' || c.role === 'green' || c.role === 'blue'),
  );
}

const paint = [
  'enabled',
  'target',
  'mask',
  'effect',
  'colors',
  'level',
  'speed',
  'spread',
  'signal',
  'amount',
  'blend',
  'phaser',
  'choreography',
  'keepColor',
  'liveOverlay',
];

function ownership(show: Show, panels: Fixture[], start: number, end: number) {
  // Even a muted cabinet can own a native frame in ShowEngine.
  const ids = new Set(show.fixtures.filter((f) => f.kind === 'matrix').map((f) => f.id));
  const groups = new Set(panels.map((f) => f.group));
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  const hits = (id: string) => ids.has(id);
  const reaches = (layer: Layer) =>
    layer.mask ? layer.mask.some(hits) : layer.target === 'all' || groups.has(layer.target);
  const recipe = (cue: Cue) =>
    cue.recipes?.some((r) => cook(show.desk!, r, patch).members.some((m) => hits(m.id)));

  // A single cabinet claim reserves the shared image. A released channel
  // stops owning subsequent cues unless the release itself was protected.
  const tracked = new Set<string>();
  const keyed = new Map<number, Layer[][]>();
  // Match DemoWallSource's authored cuts after attaching a custom score
  // to the second demo. Its white screen is a lighting cue.
  const tell = show.cues[0].id === 'tell-q1' && show.duration === 207.16;
  const held = show.cues.map((cue, index) => {
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      if (!hits(id)) continue;
      for (const attr of rowAttributes(row)) {
        const key = JSON.stringify([id, attr]),
          move = row[attr]!;
        if (move.value !== null || move.protected || move.kind === 'block') tracked.add(key);
        else tracked.delete(key);
      }
    }
    if (tracked.size) return 'Tracked matrix or cell';
    if (recipe(cue)) return 'Matrix recipe';
    if (hasMatrix(cue)) return 'Programmed matrix pixels';
    if (fieldKept(cue, 'pixels') || fieldKept(cue, 'pixelTracks')) return 'Protected pixel controls';
    if (cue.videoCall || fieldKept(cue, 'videoCall')) return 'Reserved video call';
    if (
      tell &&
      (cue.name === 'White screen' ||
        !cue.layers.some(
          (l) => l.enabled && l.target === 'center' && l.level && l.name.startsWith('Screen · '),
        ))
    )
      return 'Authored screen cut';
    if (
      cue.arc?.locked ||
      ['layers', 'arc.level', 'arc.palette', 'arc.shape', 'arc.width', 'balance'].some((k) =>
        fieldKept(cue, k),
      )
    )
      return 'Protected lighting';
    if (cue.arc?.level === 0) return 'Dark cue';
    for (const zone of ['all', 'pixels', 'matrix', ...groups] as const) {
      const grade = cue.balance?.[zone];
      if (grade && (grade.gain !== 1 || grade.hue !== 0 || grade.saturation !== 1))
        return grade.gain === 0 ? 'Dark matrix bank' : 'Graded matrix lighting';
    }
    const active: Layer[] = [];
    for (const layer of cue.layers) {
      if (!reaches(layer)) continue;
      const kept = layerPreserves(layer);
      if (paint.some((k) => kept.has(k))) return 'Protected lighting layer';
      if (!layer.enabled) continue;
      if (layer.mask) return 'Fixture-specific matrix layer';
      if (layer.level) active.push(layer);
    }
    // Inspect the stack from the top. Multiply cannot light an empty
    // bank, and an opaque black wash can conceal a bright layer below it.
    const timed: Layer[][] = [];
    for (const group of groups) {
      const sources: Layer[] = [];
      for (const l of active) {
        if (l.target !== 'all' && l.target !== group) continue;
        const blank =
          l.effect === 'solid' || l.effect === 'rainbow'
            ? l.colors[0] === '#000000'
            : l.colors.every((c) => c === '#000000');
        if (!blank && l.blend !== 'multiply') sources.push(l);
        if (
          blank &&
          (l.blend === 'normal' || l.blend === 'multiply') &&
          l.level === 1 &&
          !l.choreography &&
          (l.signal === 'off' || !l.amount)
        )
          break;
      }
      if (!sources.length) return 'Dark matrix bank';
      if (sources.every((l) => l.choreography)) timed.push(sources);
    }
    if (timed.length) keyed.set(index, timed);
  });
  function darkAt(index: number, time: number) {
    const beat = ((time - show.cues[index].time) * show.bpm) / 60;
    return keyed.get(index)?.some((bank) => bank.every((l) => sampleChoreography(l, beat).level === 0));
  }
  const fade = show.cues.map((cue, i) => {
    const t = cue.transition;
    if (
      i &&
      (held[i - 1] ||
        darkAt(i - 1, cue.time) ||
        fieldKept(cue, 'fade') ||
        fieldKept(cue, 'transition') ||
        t?.parts?.some((p) => p.fixtures.some(hits)) ||
        Object.keys(t?.individual ?? {}).some(hits))
    )
      return cueDuration(cue);
    return 0;
  });

  // Only recorded playbacks can run in a detached timeline. Ask the same
  // rack and sparse claim resolver as PlayerCore, including release tails.
  const takes = show.take?.length ? new PlaybackRack() : undefined;
  const cache = new Map<Cue, boolean>();
  function affectsWall(c: Cue) {
    if (!cache.has(c))
      cache.set(
        c,
        !!(c.videoCall || hasMatrix(c) || recipe(c) || c.layers.some((l) => l.enabled && reaches(l))),
      );
    return cache.get(c);
  }
  const accents = (show.lyrics ?? []).filter(
    ({ accent: a, time }) => time !== undefined && a?.level && (a.target === 'all' || groups.has(a.target)),
  );
  function reasonAt(index: number, seconds: number) {
    const cue = show.cues[index];
    if (seconds < start || seconds >= end) return 'Outside the export interval';
    if (
      !Number.isInteger(index) ||
      !cue ||
      !Number.isFinite(seconds) ||
      seconds < cue.time ||
      seconds >= (show.cues[index + 1]?.time ?? show.duration)
    )
      return 'Outside this cue';
    if (held[index]) return held[index];
    if (seconds - cue.time < fade[index]) return 'Protected lighting fade';
    if (darkAt(index, seconds)) return 'Dark matrix keyframe';
    if (accents.some((l) => l.time! <= seconds && seconds < l.time! + l.accent!.duration))
      return 'Lyric accent';
    const buses = takes?.read(show, seconds);
    if (buses?.length) {
      if (
        buses.some(
          (b) =>
            !b.tracking &&
            b.level > 0 &&
            (affectsWall(b.cue) || (b.mix < 1 && b.previous && affectsWall(b.previous))),
        )
      )
        return 'Recorded playback';
      if (buses.some((b) => b.tracking) && [...playbackClaims(buses).keys()].some(hits))
        return 'Recorded matrix tracking';
    }
  }
  return { held, reasonAt, eligible: (index: number, seconds: number) => !reasonAt(index, seconds) };
}

/** Explicit offline export only. The final player frame can still veto a
 * replacement via matrixImage. The ordinary lighting path never needs a wall. */
export function wallBakePlan(source: Show, start: number, end: number, stepMs = 25) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > source.duration)
    throw Error('Choose a nonempty interval inside this timeline.');
  if (![20, 25, 40, 50, 100].includes(stepMs))
    throw Error('Use a frame interval of 20, 25, 40, 50 or 100 ms.');
  const frames = Math.max(1, Math.ceil(((end - start) * 1000) / stepMs - 1e-9));
  if (frames > 500000) throw Error('Limit FSEQ exports to 500,000 frames. Choose a shorter interval.');

  // Validation may expand compact fixture declarations. Keep the plan
  // detached so a subsequent edit cannot silently change ownership.
  const show = validateShow(structuredClone(source));
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error('Check the lighting patch. ' + patch.errors[0]);
  const matrices = show.fixtures.filter((f) => f.kind === 'matrix');
  const panels = matrices.filter((f) => f.enabled);
  if (!panels.length) throw Error('Patch and enable at least one RGB matrix for the video wall.');
  if (
    matrices.some((f) => f.pixelFeed !== undefined) ||
    show.fixtures.some((f) => f.enabled && f.pixelFeed?.startsWith('matrix-'))
  )
    throw Error('Custom matrix pixel feeds own this wall.');
  if (panels.some((f) => 'projection' in f && f.projection))
    throw Error('Use rectangular matrix cabinets without custom projections.');
  if (!panels.every(rgbMatrix))
    throw Error('Use complete RGB channels for each matrix cell without auxiliary controls.');
  if (!show.master || !panels.some((f) => show.levels[f.group]))
    throw Error('The master or all matrix banks are down.');

  // Match FSEQ's half-open sample grid, including fractional starts. A
  // protected fade or take can occupy an excerpt of an otherwise open cue.
  const ms = start * 1000;
  const origin = Math.abs(ms - Math.round(ms)) < 1e-7 ? Math.round(ms) : ms;
  const lower = Math.min(start, origin / 1000);
  const score = proceduralScore(show, lower, end);
  const emitters = panels.reduce((n, f) => n + f.ledCount, 0);
  const policy = ownership(show, panels, lower, end);
  const blocked = new Set<number>(),
    open = new Set<number>();
  let index = 0,
    firstReason;
  for (let i = 0; i < frames; i++) {
    const t = (origin + i * stepMs) / 1000;
    while (show.cues[index + 1]?.time <= t) index++;
    if (blocked.has(index) && (open.has(index) || policy.held[index])) continue;
    const reason = policy.reasonAt(index, t);
    if (reason) {
      firstReason ??= reason;
      blocked.add(index);
    } else open.add(index);
  }
  if (!open.size) throw Error('No available wall frames in this interval. ' + firstReason + '.');
  const heldCues = [...blocked].filter((i) => !open.has(i));
  const partialCues = [...blocked].filter((i) => open.has(i));
  return { score, panels, emitters, ...policy, heldCues, partialCues };
}
