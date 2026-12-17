import { fps, formatCode, framesPerDay, parseCode, type Rate } from '../studio/timecode';
import { limit, readWallList } from './scoreData';
import { recordingHash, recordingLength } from '../studio/nightfallRecording';
import { exitFade, lookPresets, loadScore, looks, sceneAt, transitionAt, type Scene, type Score } from './score';

// Record out is exclusive and always equals the next record in. Keeping the
// first cut at zero makes a seek a pure lookup without replaying prior edits.
export { limit };
export const endOf = (cuts: Scene[], i: number, length: number) => cuts[i + 1]?.time ?? length;
export const sourceTime = (cut: Scene, t: number) => (cut.inPoint ?? 0) + Math.max(0, t - cut.time);
// The original timeline uses index-dependent entrances. Resolve only the
// defaults that would change after an insert/delete, including pinned shots.
// Never turn a hit into a cut: that would also remove its neighbour's exit.
export function movedShot(scene: Scene, from: number, to: number): Scene {
  const transition = transitionAt(scene, from);
  return transition === transitionAt(scene, to) ? scene : { ...scene, transition };
}
export function spliceEdges(before: Scene[], after: Scene[]) {
  const old = new Map(before.map((s, i) => [s.time, i]));
  return after.map((s, i) => {
    const from = old.get(s.time);
    return from === undefined ? s : movedShot(s, from, i);
  });
}

// A manual edit may change its own pinned shot. Changes to the preceding
// pinned shot's out point or dip length need an explicit release first.
export function checkBoundary(cuts: Scene[], i: number, next?: Scene) {
  const prev = cuts[i - 1];
  if (prev?.pinned && (!next || next.time !== cuts[i].time || exitFade(prev, next) !== exitFade(prev, cuts[i])))
    throw Error('Cue ' + i + ' is pinned. Unpin it before changing its ending.');
}
export function removeCut(cuts: Scene[], i: number, release = false) {
  if (!i || !cuts[i]) throw Error('The opening shot starts at zero.');
  if (cuts[i].pinned && !release) throw Error('This shot is pinned. Unpin it before deleting it.');
  checkBoundary(cuts, i);
  return spliceEdges(cuts, cuts.filter((_, j) => j !== i));
}

// Permit exact decimal tenths despite floating-point subtraction.
const minimum = 0.1 - 1e-10;
export function insert(cuts: Scene[], t: number, duration: number, take?: Scene): Scene[] {
  if (!Number.isFinite(t) || t < 0 || t >= duration) throw Error('Choose a time inside the song.');
  const index = sceneAt(cuts, t),
    previous = cuts[index];
  const replace = t - previous.time < 0.001;
  if (previous.pinned) throw Error('This cue is pinned. Unpin it to split or record here.');
  if (replace && !take) throw Error('There is already a cut here.');
  if (
    !replace &&
    (cuts.length >= limit || t - previous.time < minimum || endOf(cuts, index, duration) - t < minimum)
  )
    throw Error('Leave at least 0.1 s between cuts. A list holds up to 512 cues.');
  const item = take
    ? { ...take, time: replace ? previous.time : t, pinned: true, transition: 'cut' as const }
    : {
        ...previous,
        time: t,
        generated: false,
        inPoint: sourceTime(previous, t),
        transition: 'cut' as const,
        pinned: true,
      };
  if ((item.inPoint ?? 0) > 86400) throw Error('Move the source in point earlier before splitting.');
  if (replace) checkBoundary(cuts, index, item);
  const next = cuts.slice();
  next.splice(index + (replace ? 0 : 1), replace ? 1 : 0, item);
  return replace ? next : spliceEdges(cuts, next);
}
export function retime(cuts: Scene[], i: number, t: number, length: number) {
  if (!i || !cuts[i] || !Number.isFinite(t) || t < cuts[i - 1].time + minimum || t > endOf(cuts, i, length) - minimum)
    throw Error('The cut needs 0.1 s of space on each side.');
  const next = { ...cuts[i], time: t, pinned: true };
  checkBoundary(cuts, i, next);
  cuts[i] = next;
}

// Identical recordings can decode to slightly different sample counts in
// Wall Studio's 32 kHz analysis and the desk's native-rate audio context.
// Accept two 32 kHz samples on file import only. Never retime a cut.
export function matchingWallDuration(saved: unknown, duration: number) {
  return typeof saved === 'number' && saved > 0 && Math.abs(saved - duration) <= 2 / 32000;
}

export function saveList(score: Score, music: string, duration?: number) {
  return JSON.stringify({ ...score, format: 'open-ambilight/walls-2', music, duration }, null, 2);
}
export function loadList(input: unknown, music: string, duration: number): Score {
  const x = input as Omit<Score, 'format'> & { format: string; music: string; duration?: number };
  if (x?.format === 'open-ambilight/walls-1' && music === recordingHash && duration === recordingLength)
    return loadScore(input);
  if (x?.format !== 'open-ambilight/walls-2') throw Error('Choose a valid wall score saved for this music.');
  if (x.music !== music)
    throw Error(
      'Load the matching song first. The score identifies the exact audio file by its SHA-256 hash.',
    );
  if (x.duration !== undefined && !matchingWallDuration(x.duration, duration))
    throw Error('Restore the matching timeline length before opening this wall score.');
  return readWallList(x, duration);
}

// One continuous V track. A logical reel identifies a generator or media slot.
export function reel(c: Scene) {
  return c.slot ? 'SLOT000' + c.slot : 'LOOK' + String(c.look + 1).padStart(4, '0');
}
export function cmx(cuts: Scene[], duration: number, rate: Rate = '30') {
  const hz = fps(rate);
  const rows = ['TITLE: OPEN AMBILIGHT', 'FCM: ' + (rate === '29.97df' ? 'DROP' : 'NON-DROP') + ' FRAME', ''];
  for (const [i, c] of cuts.entries()) {
    const start = Math.round((c.inPoint ?? 0) * hz),
      time = Math.round(c.time * hz);
    const out = Math.round(endOf(cuts, i, duration) * hz);
    const span = out - time;
    if (span < 1 || (i + 1 < cuts.length && span / hz < 0.09999))
      throw Error('Frame rounding leaves a cut too short. Use OTIO to keep subframes.');
    if (start < 0 || Math.max(start + span, out) >= framesPerDay(rate))
      throw Error('CMX cannot wrap midnight. Use OTIO for longer material.');
    rows.push(
      [
        String(i + 1).padStart(3, '0'),
        reel(c),
        'V',
        'C       ',
        ...[start, start + span, time, out].map((n) => formatCode(n, rate)),
      ].join('  '),
      ...(i === 0 ? ['* OA RATE ' + rate] : []),
      '',
    );
  }
  return rows.join('\r\n');
}
export type Cut = { time: number; inPoint: number; reel: string; label?: string; key?: string };
export function cmxRate(text: string) {
  return (
    text.match(/^\*\s+OA RATE\s+(\S+)\s*$/im)?.[1] ??
    (/^FCM:\s*DROP FRAME\s*$/im.test(text) ? '29.97df' : undefined)
  );
}
export function cmxCuts(text: string, duration: number, rate: Rate) {
  const bad = Error(
    'Use a continuous single V track with straight cuts, equal source and record spans and a matching frame rate.',
  );
  const hz = fps(rate);
  const cuts: Cut[] = [];
  const expected = cmxRate(text);
  if (expected && expected !== rate) throw Error('Select the EDL rate of ' + expected.slice(0, 12) + ' fps.');
  let last = 0,
    origin = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    const row = line.trim();
    if (!row || /^TITLE:/i.test(row)) continue;
    if (row.startsWith('*')) {
      const name = row.match(/^\*\s*FROM CLIP NAME:\s*(.+)$/i)?.[1];
      const file = row.match(/^\*\s*(?:FROM FILE|SOURCE FILE):\s*(.+)$/i)?.[1];
      const prior = cuts.at(-1);
      if (prior && name) prior.label = name;
      if (prior && file) prior.key = file;
      continue;
    }
    if (/^FCM:\s*(NON-DROP|DROP) FRAME$/i.test(row)) {
      if (/NON-DROP/i.test(row) === (rate === '29.97df')) throw bad;
      continue;
    }
    const fields = row.split(/\s+/);
    if (
      fields.length !== 8 ||
      !/^\d{1,6}$/.test(fields[0]) ||
      fields[2] !== 'V' ||
      fields[3] !== 'C' ||
      !/^[\w.-]{1,64}$/.test(fields[1]) ||
      cuts.length >= limit
    )
      throw bad;
    const [src, srcOut, start, end] = fields
      .slice(4)
      .map((s) => parseCode(rate === '29.97df' ? s.replace(/:(\d\d)$/, ';$1') : s, rate));
    if (!cuts.length) origin = last = start;
    if (
      start !== last ||
      end <= start ||
      srcOut - src !== end - start ||
      src / hz > 86400 ||
      (cuts.length && (start - origin) / hz - cuts.at(-1)!.time < 0.09999) ||
      (start - origin) / hz >= duration
    )
      throw bad;
    cuts.push({ reel: fields[1], time: (start - origin) / hz, inPoint: src / hz });
    last = end;
  }
  if (!cuts.length || last - origin !== Math.round(duration * hz))
    throw Error('Choose the correct EDL rate. Cuts must span the entire song.');
  return { cuts, origin: origin / hz };
}
export function logicalCut(cut: Cut): Scene | undefined {
  if (!/^(LOOK[0-9]{4}|SLOT000[1-6])$/.test(cut.reel)) return;
  const n = Number(cut.reel.slice(4)),
    slot = cut.reel.startsWith('SLOT') ? n : 0;
  const preset = (logicalPresets ??= lookPresets())[slot ? 0 : n - 1];
  if (!preset) return;
  return {
    ...preset,
    time: cut.time,
    slot,
    inPoint: cut.inPoint,
    pinned: true,
    transition: 'cut',
    flash: 0,
    name: slot ? 'Source ' + slot : looks[n - 1],
  };
}
let logicalPresets: Scene[] | undefined;
// The main stage preview accepts only unambiguous, zero-origin logical reels.
export function readCmx(text: string, duration: number): Scene[] {
  const { cuts, origin } = cmxCuts(text, duration, '30');
  return cuts.map((cut) => {
    const scene = logicalCut(cut);
    if (origin || cut.key || !scene)
      throw Error(
        `Use a continuous 30 fps non-drop V cut list starting at zero with LOOK0001–LOOK${String(looks.length).padStart(4, '0')} or SLOT0001–SLOT0006 reels.`,
      );
    return scene;
  });
}
