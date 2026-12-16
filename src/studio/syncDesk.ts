import { cueDuration } from './transition';
import { type Show, clamp, validateShow } from './model';
import { validateEffects, fxKinds } from './fx';
import { validateExecutors } from './executors';
import { attributeLabel } from './tracking';
import { designSongPage } from './songPlaybacks';
import { scoreFx } from './fxScore';
import { timingStudy } from './timingDesk';
import { atCode, defaultClock, getClock, validateClock, type Mark, type ClockSettings } from './syncClock';
import { fps } from './timecode';
import { scene, shiftCues, syncTakeIndices, type SyncOptions } from './syncEdit';

export type Kind = 'cue' | 'fx' | 'take' | 'mark';
export type Picked = { kind: Kind; index: number };
export type Edit = Picked & { ids: number[] };
export type Strip = Picked & {
  label: string;
  at: number;
  end: number;
  color: string;
  hint: string;
  enabled: boolean;
};
export const names = { cue: 'Lighting cues', fx: 'Visual FX', take: 'Playbacks', mark: 'Markers' };
export const markColors = ['#f4c875', '#fb9dca', '#93c8ff', '#84e4bd', '#c5a5ff', '#f4947b'];
export const stamp = (t: number) => String(+t.toFixed(6));

export function syncStudy(s: Show) {
  const show = timingStudy(s);
  const strip = show.fixtures.length === 1;
  show.name = strip ? 'Nightfall · Pixel sync' : 'Nightfall · Festival sync';
  const bank = designSongPage(show, strip ? 1 : 2);
  show.executors = [...(show.executors ?? []), ...bank.executors];
  show.take = bank.take;
  show.effects = scoreFx(show, 'festival');
  show.timecode = {
    ...defaultClock(),
    markers: [
      { at: 15, name: 'Band in', color: markColors[2] },
      { at: 37.5, name: 'Build', color: markColors[4] },
      { at: 45, name: 'Drop A', color: markColors[0] },
      { at: 75, name: 'Piano', color: markColors[3] },
      { at: 105, name: 'Drop B', color: markColors[1] },
    ],
  };
  return validateShow(show);
}
function cueInk(c: Show['cues'][number]) {
  const colors = c.layers.filter((l) => l.enabled).flatMap((l) => l.colors);
  const chroma = (hex: string) => {
    const rgb = [1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16));
    return Math.max(...rgb) - Math.min(...rgb);
  };
  return colors.reduce(
    (best, sample) => (chroma(best) >= chroma(sample) ? best : sample),
    colors[0] ?? '#838199',
  );
}
export function events(s: Show, kind: Kind): Strip[] {
  if (kind === 'cue')
    return s.cues.map((c, index) => ({
      kind,
      index,
      at: c.time,
      end: s.cues[index + 1]?.time ?? s.duration,
      label: c.name,
      color: cueInk(c),
      hint: cueDuration(c) ? stamp(cueDuration(c)) + ' s fade' : 'Cut',
      enabled: true,
    }));
  if (kind === 'fx')
    return (s.effects ?? []).map((c, index) => ({
      kind,
      index,
      label: c.name,
      hint: fxKinds[c.kind] + ' · ' + stamp(c.duration) + ' s' + (c.enabled ? '' : ' · Muted'),
      color: c.color,
      at: c.start,
      end: c.start + c.duration,
      enabled: c.enabled,
    }));
  if (kind === 'mark')
    return getClock(s).markers.map((m, index) => ({
      kind,
      index,
      label: m.name,
      color: m.color,
      at: m.at,
      end: m.at,
      enabled: true,
      hint: 'Reference',
    }));
  const slots = new Map(s.executors?.map((x) => [x.id, x]));
  return (s.take ?? []).map((e, index) => {
    const slot = slots.get(e.executor);
    return {
      kind,
      index,
      label: slot?.name ?? 'Playback',
      hint:
        e.action.toUpperCase() +
        (e.target ? ' · ' + s.fixtures.find((f) => f.id === e.target!.fixture)?.name +
          ' · ' + (e.target.attr === 'all' ? 'All tracked' : attributeLabel(e.target.attr)) : '') +
        (e.value === undefined ? '' : ' ' + Math.round(e.value * 100) + '%') +
        ' · Slot ' +
        slot?.slot,
      at: e.at,
      end: e.at,
      color: { go: '#7ddfc4', assert: '#75d6ff', reclaim: '#8ae5da', off: '#ef958f', level: '#99bfff', bump: '#ffbf6b', temp: '#fecc8c', swop: '#ff88bf', release: '#cd91fd' }[
        e.action
      ],
      enabled: true,
    };
  });
}
export function withClock(s: Show, timecode: ClockSettings): Show {
  validateClock(timecode, s.duration);
  if (JSON.stringify(s.timecode) === JSON.stringify(timecode)) return s;
  return { ...s, timecode };
}
// Remember which reference was edited through deletions and renames, without
// persisting an ID or mutating source objects.
const references = new WeakMap<Mark, Mark>();
export function markerBase(source: Show, m: Mark) {
  const origin = references.get(m) ?? m;
  return getClock(source).markers.find((x) => x === m || (references.get(x) ?? x) === origin);
}
const inks = {
  intro: '#93c8ff',
  groove: '#84e4bd',
  build: '#c5a5ff',
  suspense: '#f4947b',
  drop: '#f4c875',
  breakdown: '#87c8f5',
  finale: '#fb9dca',
  outro: '#84e4bd',
};
export function markSections(s: Show) {
  const c = getClock(s),
    markers = [...c.markers],
    rate = fps(c.rate);
  const occupied = new Set(markers.map((m) => Math.round(m.at * rate)));
  let prev: ReturnType<typeof scene>;
  const counts = new Map<string, number>();
  for (const q of s.cues) {
    const part = scene(q),
      changed = part !== prev;
    prev = part;
    if (!part || !changed) continue;
    const n = (counts.get(part) ?? 0) + 1;
    counts.set(part, n);
    const frame = Math.round(q.time * rate);
    if (occupied.has(frame)) continue;
    occupied.add(frame);
    markers.push({ name: part[0].toUpperCase() + part.slice(1) + ' ' + n, at: q.time, color: inks[part] });
  }
  return markers.length === c.markers.length ? s : withClock(s, { ...c, markers });
}
export function withMarker(s: Show, i: number, label: string, at: number, color: string) {
  const c = getClock(s),
    markers = c.markers.slice();
  if (!Number.isInteger(i) || i < 0 || i > markers.length) throw Error('Choose a marker.');
  const old = markers[i];
  markers[i] = { name: label.trim(), at, color };
  if (old) references.set(markers[i], references.get(old) ?? old);
  return withClock(s, { ...c, markers });
}
export function eventAt(s: Show, p: Picked) {
  return p.kind === 'cue'
    ? s.cues[p.index].time
    : p.kind === 'fx'
      ? s.effects![p.index].start
      : p.kind === 'take'
        ? s.take![p.index].at
        : getClock(s).markers[p.index].at;
}
export function moveEvent(s: Show, p: Edit, at: number, options: SyncOptions) {
  if (!Number.isFinite(at) || at < 0 || at > s.duration) throw Error('Keep this event within the song.');
  const delta = at - eventAt(s, p);
  if (Math.abs(delta) < 1e-10) return s;
  const i = p.index;
  if (p.kind === 'cue') return shiftCues(s, p.ids, delta, options);
  if (p.kind === 'mark') {
    const m = getClock(s).markers[i];
    return withMarker(s, i, m.name, at, m.color);
  }
  if (p.kind === 'fx') {
    const effects = s.effects!.slice();
    if (at + effects[i].duration > s.duration + 1e-7) throw Error('The effect would extend past the song.');
    effects[i] = { ...effects[i], start: at };
    validateEffects(effects, s.duration);
    return { ...s, effects };
  }
  const take = s.take!.slice();
  if (at < (take[i - 1]?.at ?? 0) || at > (take[i + 1]?.at ?? s.duration))
    throw Error('Keep the playback action between its neighbors to preserve the order of calls.');
  take[i] = { ...take[i], at };
  const next = { ...s, take };
  validateExecutors(next);
  return next;
}
export function deltaCounts(a: Show, b: Show) {
  const takeIndices = syncTakeIndices(a, b);
  const edits = {
    cues: b.cues.filter((c, i) => c.time !== a.cues[i].time).length,
    effects: b.effects?.filter((e, i) => e.start !== a.effects?.[i].start).length ?? 0,
    actions: b.take?.filter((e, i) => e.at !== a.take?.[takeIndices[i]]?.at).length ?? 0,
    clock: Number(JSON.stringify(a.timecode) !== JSON.stringify(b.timecode)),
  };
  return edits;
}
export function syncCsv(s: Show) {
  const c = getClock(s),
    rate = fps(c.rate);
  const list = (['mark', 'cue', 'fx', 'take'] as const)
    .flatMap((k) => events(s, k))
    .sort((a, b) => a.at - b.at);
  function csv(x: string | number) {
    if (typeof x === 'number') return stamp(x);
    return (
      '"' + (/^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(x) ? "'" : '') + x.replaceAll('"', '""') + '"'
    );
  }
  return (
    '\uFEFF' +
    [
      'Track,Index,Name,Timecode,Seconds,Relative frame,Frame offset ms,End seconds,Details,Rate,Origin,Enabled',
      ...list.map((e) =>
        [
          names[e.kind],
          e.index + 1,
          e.label,
          atCode(c, e.at),
          e.at,
          Math.round(e.at * rate),
          (e.at - Math.round(e.at * rate) / rate) * 1000,
          e.end,
          e.hint,
          c.rate,
          atCode(c, 0),
          e.enabled ? 'Yes' : 'No',
        ]
          .map(csv)
          .join(','),
      ),
    ].join('\r\n') +
    '\r\n'
  );
}
/** Find sharp rises in 4 ms power with a 24 ms trailing baseline. Search
 * around the anchor in file time, then refine the onset at sample scale. */
export function nearestTransient(
  audio: Pick<AudioBuffer, 'duration' | 'numberOfChannels' | 'getChannelData' | 'sampleRate' | 'length'>,
  showSeconds: number,
  at: number,
  radius = 0.24,
) {
  if (
    !Number.isFinite(showSeconds) ||
    showSeconds <= 0 ||
    !Number.isFinite(at) ||
    at < 0 ||
    at > showSeconds ||
    !Number.isFinite(radius) ||
    radius <= 0
  )
    throw Error('Choose a position within the song and a positive search radius.');
  const scale = audio.duration / showSeconds,
    rate = audio.sampleRate;
  // Align bins to the search boundary. Earlier samples can inform the
  // baseline, but only samples within the window can supply an onset.
  const begin = Math.max(0, Math.ceil((at - radius) * scale * rate));
  const end = Math.min(audio.length, Math.floor((at + radius) * scale * rate) + 1);
  const bin = Math.max(2, Math.round(rate * 0.004)),
    first = begin - bin * 7;
  const chans = Array.from({ length: Math.min(audio.numberOfChannels, 8) }, (_, i) =>
    audio.getChannelData(i),
  );
  const power = (i: number) => {
    let e = 0;
    for (const a of chans) e = Math.max(e, a[i] * a[i]);
    return e;
  };
  const history: number[] = [];
  let score = 0,
    start = -1,
    thresh = 0;
  for (let i = first; i < end; i += bin) {
    const left = Math.max(0, i),
      right = Math.min(i + bin, end);
    if (left >= right) continue;
    let sum = 0;
    for (let j = left; j < right; j++) sum += power(j);
    const v = Math.sqrt(sum / (right - left));
    const base = history.reduce((a, v) => a + v, 0) / Math.max(1, history.length);
    const rise = v - Math.max(base, history.at(-1) ?? 0);
    const d = Math.abs((left + right - 1) / 2 / rate / scale - at);
    if (i >= begin && v > 0.003 && rise > Math.max(0.002, base * 0.28)) {
      const strength = rise / (1 + (4 * d) / radius);
      if (strength > score) {
        score = strength;
        start = i;
        thresh = Math.max(0.002, base * 1.8, v * 0.22);
      }
    }
    history.push(v);
    if (history.length > 6) history.shift();
  }
  if (start < 0)
    throw Error(
      'No clear attack within ' + Math.round(radius * 1000) + ' ms. Try another spot or snap to a beat.',
    );
  for (let i = Math.max(begin, start - bin); i < Math.min(start + bin, end); i++)
    if (power(i) > thresh * thresh) return clamp(i / rate / scale, 0, showSeconds);
  throw Error('No clear attack at this position.');
}
