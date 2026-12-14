import { laserPatterns } from '../studio/fx';
import { flashNames, type Flash } from '../studio/flashScore';
import { recordingHash } from '../studio/nightfallRecording';
import { lookPresets, loadScore, looks, sceneAt, type Scene, type Score } from './score';

// Record out is exclusive and always equals the next record in. Keeping the
// first cut at zero makes a seek a pure lookup without replaying prior edits.
export const limit = 512;
export const endOf = (cuts: Scene[], i: number, length: number) => cuts[i + 1]?.time ?? length;
export const sourceTime = (cut: Scene, t: number) => (cut.inPoint ?? 0) + Math.max(0, t - cut.time);
const minimum = 0.1;
export function insert(cuts: Scene[], t: number, duration: number, take?: Scene): Scene[] {
  if (!Number.isFinite(t) || t < 0 || t >= duration) throw Error('Choose a time inside the song.');
  const index = sceneAt(cuts, t),
    previous = cuts[index];
  const replace = t - previous.time < 0.001;
  if (take && previous.pinned) throw Error('This cue is pinned. Unpin it to record here.');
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
  const next = cuts.slice();
  next.splice(index + (replace ? 0 : 1), replace ? 1 : 0, item);
  return next;
}
export function retime(cuts: Scene[], i: number, t: number, length: number) {
  if (!i || !Number.isFinite(t) || t < cuts[i - 1].time + minimum || t > endOf(cuts, i, length) - minimum)
    throw Error('The cut needs 0.1 s of space on each side.');
  cuts[i] = { ...cuts[i], time: t, pinned: true };
}

export function saveList(score: Score, music: string) {
  return JSON.stringify({ ...score, format: 'open-ambilight/walls-2', music }, null, 2);
}
export function loadList(input: unknown, music: string, duration: number): Score {
  const x = input as Omit<Score, 'format'> & { format: string; music: string };
  if (x?.format === 'open-ambilight/walls-1' && music === recordingHash) return loadScore(input);
  const valid = (n: number, max = 100) => Number.isInteger(n) && n >= 0 && n <= max;
  const color = (s: string) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
  const bad = Error('Choose a valid wall score saved for this music.');
  if (
    x?.format !== 'open-ambilight/walls-2' ||
    !Array.isArray(x.scenes) ||
    !x.scenes.length ||
    x.scenes.length > limit ||
    x.scenes[0]?.time !== 0 ||
    !valid(x.mask, 2) ||
    !valid(x.mix) ||
    typeof x.mesh !== 'boolean' ||
    !valid(x.blend ?? 0, 3) ||
    !valid(x.fit ?? 0, 2)
  )
    throw bad;
  if (x.music !== music)
    throw Error(
      'Load the matching song first. The score identifies the exact audio file by its SHA-256 hash.',
    );
  const scenes = x.scenes.map((s, i): Scene => {
    if (
      !s ||
      !Number.isFinite(s.time) ||
      s.time >= duration ||
      (i && s.time - x.scenes[i - 1].time < 0.09999) ||
      !valid(s.look, looks.length - 1) ||
      !valid(s.speed, 200) ||
      !valid(s.detail) ||
      !valid(s.amount) ||
      !valid(s.gain) ||
      !valid(s.flash, flashNames.length - 1) ||
      !valid(s.power) ||
      !color(s.ink) ||
      !color(s.flare) ||
      typeof s.name !== 'string' ||
      !s.name.trim() ||
      s.name.length > 80 ||
      /[\x00-\x1f]/.test(s.name) ||
      !valid(s.slot ?? 0, 6) ||
      !Number.isFinite(s.inPoint ?? 0) ||
      (s.inPoint ?? 0) < 0 ||
      (s.inPoint ?? 0) > 86400 ||
      (s.reverse !== undefined && typeof s.reverse !== 'boolean') ||
      (s.generated !== undefined && typeof s.generated !== 'boolean') ||
      (s.pinned !== undefined && typeof s.pinned !== 'boolean') ||
      (s.transition !== undefined && !['cut', 'dip'].includes(s.transition)) ||
      !['score', 'off', ...laserPatterns].includes(s.laser ?? 'score')
    )
      throw bad;
    const {
      time,
      name,
      look,
      ink,
      flare,
      speed,
      detail,
      amount,
      gain,
      flash,
      power,
      pinned,
      generated,
      reverse,
      slot,
      inPoint,
      transition,
      laser,
    } = s;
    return {
      time,
      name,
      look,
      ink,
      flare,
      speed,
      detail,
      amount,
      gain,
      flash,
      power,
      pinned,
      generated,
      reverse,
      slot,
      inPoint,
      transition,
      laser,
    };
  });
  const events = x.events;
  if (
    events !== undefined &&
    (!Array.isArray(events) ||
      events.length > 1 + duration / 1.29 ||
      events.some(
        (e, i) =>
          !e ||
          !Number.isFinite(e.time) ||
          e.time < 0 ||
          e.time >= duration ||
          (i && e.time - events[i - 1].time < 1.29999) ||
          !valid(e.kind, flashNames.length - 1) ||
          e.kind < 2 ||
          !Number.isFinite(e.strength) ||
          e.strength <= 0 ||
          e.strength > 1,
      ))
  )
    throw bad;
  return {
    format: 'open-ambilight/walls-1',
    mask: x.mask,
    mix: x.mix,
    mesh: x.mesh,
    blend: x.blend,
    fit: x.fit,
    scenes,
    events: events?.map(({ time, kind, strength }: Flash) => ({ time, kind, strength })),
  };
}

// One continuous V track, cuts only, 30 fps non-drop. Reels are logical
// references, never a network address or a private file path.
export function timecode(t: number) {
  const f = Math.round(t * 30);
  return [Math.floor(f / 108000), Math.floor(f / 1800) % 60, Math.floor(f / 30) % 60, f % 30]
    .map((x) => String(x).padStart(2, '0'))
    .join(':');
}
export function cmx(cuts: Scene[], duration: number) {
  const rows = ['TITLE: OPEN AMBILIGHT', 'FCM: NON-DROP FRAME', ''];
  for (const [i, c] of cuts.entries()) {
    const reel = c.slot ? 'SLOT000' + c.slot : 'LOOK' + String(c.look + 1).padStart(4, '0');
    const out = endOf(cuts, i, duration),
      start = Math.round((c.inPoint ?? 0) * 30);
    const span = Math.round(out * 30) - Math.round(c.time * 30);
    if (span < 1) throw Error('A cue is shorter than a frame. Move the final cut earlier.');
    rows.push(
      [
        String(i + 1).padStart(3, '0'),
        reel,
        'V',
        'C       ',
        timecode(start / 30),
        timecode((start + span) / 30),
        timecode(c.time),
        timecode(out),
      ].join('  '),
      '',
    );
  }
  return rows.join('\r\n');
}
export function readCmx(text: string, duration: number): Scene[] {
  const bad = Error(
    'Use a continuous 30 fps non-drop V cut list starting at zero with LOOK0001–LOOK0012 or SLOT0001–SLOT0006 reels.',
  );
  const frame = (s: string) => {
    if (!/^\d\d:[0-5]\d:[0-5]\d:[0-2]\d$/.test(s)) throw bad;
    const [h, m, sec, f] = s.split(':').map(Number);
    return ((h * 60 + m) * 60 + sec) * 30 + f;
  };
  const cuts: Scene[] = [],
    presets = lookPresets();
  let last = 0;
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row || /^(TITLE:|\*)/.test(row) || row === 'FCM: NON-DROP FRAME') continue;
    const fields = row.split(/\s+/);
    if (
      fields.length !== 8 ||
      !/^\d{1,3}$/.test(fields[0]) ||
      fields[2] !== 'V' ||
      fields[3] !== 'C' ||
      !/^(LOOK[0-9]{4}|SLOT000[1-6])$/.test(fields[1]) ||
      cuts.length >= limit
    )
      throw bad;
    const [src, srcOut, start, end] = fields.slice(4).map(frame);
    if (
      start !== last ||
      end <= start ||
      srcOut - src !== end - start ||
      src > 86400 * 30 ||
      (cuts.length && start / 30 - cuts.at(-1)!.time < 0.09999) ||
      start / 30 >= duration
    )
      throw bad;
    const n = Number(fields[1].slice(4)),
      slot = fields[1].startsWith('SLOT') ? n : 0;
    const preset = presets[slot ? 0 : n - 1];
    if (!preset) throw bad;
    cuts.push({
      ...preset,
      time: start / 30,
      slot,
      inPoint: src / 30,
      pinned: true,
      transition: 'cut',
      flash: 0,
      name: slot ? 'Source ' + slot : looks[n - 1],
    });
    last = end;
  }
  if (!cuts.length || last !== Math.round(duration * 30)) throw bad;
  return cuts;
}
