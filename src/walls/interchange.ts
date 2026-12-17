import { fps, type Rate } from '../studio/timecode';
import { cmxCuts, type Cut, endOf, limit, loadList, logicalCut, matchingWallDuration, reel } from './edl';
import type { Score, Scene } from './score';

const ns = 'org.openambilight.walls';
const version = 'open-ambilight/wall-otio-1';
export const maxTimeline = 4 * 1024 * 1024;
export type Conform = {
  score: Score;
  origin: number;
  slots: { number: number; label: string }[];
  native: boolean;
  audio: number;
  rate: number;
};

export function writeTimeline(score: Score, music: string, duration: number, rate: Rate = '30') {
  // Validate the score and only serialize recognized, portable fields.
  const { scenes, format, ...settings } = loadList(
    { ...score, format: 'open-ambilight/walls-2', music },
    music,
    duration,
  );
  const hz = fps(rate);
  const time = (s: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: hz, value: s * hz });
  const span = (s: number, d: number) => ({
    OTIO_SCHEMA: 'TimeRange.1',
    start_time: time(s),
    duration: time(d),
  });
  const base = { effects: [], markers: [], enabled: true, color: null, metadata: {}, source_range: null };
  const children = scenes.map((scene, i) => {
    const start = scene.inPoint ?? 0,
      length = endOf(scenes, i, duration) - scene.time;
    return {
      ...base,
      OTIO_SCHEMA: 'Clip.2',
      name: scene.name,
      source_range: span(start, length),
      metadata: { [ns]: { version, scene }, cmx_3600: { reel: reel(scene) } },
      active_media_reference_key: 'DEFAULT_MEDIA',
      media_references: {
        DEFAULT_MEDIA: {
          OTIO_SCHEMA: 'MissingReference.1',
          name: reel(scene),
          metadata: {},
          available_range: null,
          available_image_bounds: null,
        },
      },
    };
  });
  const text = JSON.stringify({
    OTIO_SCHEMA: 'Timeline.1',
    name: 'Open Ambilight · Wall Studio',
    global_start_time: time(0),
    metadata: { [ns]: { version, music, duration, settings } },
    tracks: {
      ...base,
      OTIO_SCHEMA: 'Stack.1',
      name: 'Wall Studio',
      children: [{ ...base, OTIO_SCHEMA: 'Track.1', kind: 'Video', name: 'Wall', children }],
    },
  });
  if (new TextEncoder().encode(text).length > maxTimeline)
    throw Error('OTIO exceeds 4 MiB. Save a native score instead.');
  return text;
}

type Obj = Record<string, unknown>;
function obj(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Incomplete OTIO data.');
  return value as Obj;
}
function schema(value: unknown, ...names: string[]) {
  const item = obj(value);
  if (typeof item.OTIO_SCHEMA !== 'string' || !names.includes(item.OTIO_SCHEMA))
    throw Error('Expected ' + names.join(' or ') + '. Flatten nested tracks and remove gaps or transitions.');
  return item;
}
function meta(item: Obj) {
  const data = obj(item.metadata ?? {})[ns];
  if (data === undefined) return;
  const result = obj(data);
  if (result.version !== version) throw Error('Unsupported wall timeline version.');
  return result;
}
function seconds(value: unknown) {
  const { value: v, rate } = schema(value, 'RationalTime.1');
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    typeof rate !== 'number' ||
    !Number.isFinite(rate) ||
    rate < 1 ||
    rate > 384000 ||
    Math.abs(v / rate) > 1e7
  )
    throw Error('Invalid timeline time or frame rate.');
  return v / rate;
}
function range(value: unknown) {
  const span = schema(value, 'TimeRange.1');
  const duration = seconds(span.duration);
  if (duration <= 0) throw Error('Each clip must have positive duration.');
  return { start: seconds(span.start_time), duration, rate: obj(span.duration).rate as number };
}
function check(item: Obj) {
  if (
    (item.enabled !== undefined && item.enabled !== true) ||
    (item.effects !== undefined && (!Array.isArray(item.effects) || item.effects.length))
  )
    throw Error('Flatten effects, retimes and disabled items before importing.');
}
function label(value: unknown) {
  if (typeof value !== 'string') return '';
  return value
    .split(/[?#]/)[0]
    .split(/[\\/]/)
    .at(-1)!
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, 80);
}

// Keep private media URLs in memory only while assigning distinct deck slots.
// Repeated cuts from the same reference use one slot, even when renamed.
function assemble(cuts: Cut[]) {
  const scenes = cuts.map((c) => (!c.key ? logicalCut(c) : undefined));
  const slots = new Map<number, string>();
  const assigned = new Map<string, number>();
  for (const scene of scenes) if (scene?.slot) slots.set(scene.slot, 'Slot ' + scene.slot);
  const result = cuts.map((c, i) => {
    if (scenes[i]) return scenes[i]!;
    if (!c.key && /^(?:LOOK|SLOT)\d+$/i.test(c.reel)) throw Error('Unknown generator or media slot number.');
    if (!c.key && /^(?:BL|BLACK|BLK)$/i.test(c.reel)) {
      return { ...logicalCut({ ...c, reel: 'LOOK0001' })!, name: 'Black', gain: 0, laser: 'off' as const };
    }
    const key = c.key ?? (c.reel === 'AX' ? c.label : c.reel);
    if (!key) throw Error('Give each anonymous source a clip name or media reference.');
    const title = label(c.label) || label(c.key) || label(c.reel) || 'Offline source';
    let slot = assigned.get(key);
    if (!slot) {
      slot = [1, 2, 3, 4, 5, 6].find((n) => !slots.has(n));
      if (!slot) throw Error('Use up to six distinct media sources. Consolidate or render the track first.');
      assigned.set(key, slot);
      slots.set(slot, label(c.key) || title);
    }
    return { ...logicalCut({ ...c, reel: 'SLOT000' + slot })!, name: title, laser: 'off' as const };
  });
  return { scenes: result, slots };
}

function finish(
  cuts: Cut[],
  music: string,
  duration: number,
  rate: number,
  origin: number,
  audio = 0,
  native?: { settings: Obj; scenes: Scene[] },
): Conform {
  const { scenes, slots } = native
    ? { scenes: native.scenes, slots: new Map<number, string>() }
    : assemble(cuts);
  const score = loadList(
    {
      mask: 0,
      mix: 100,
      mesh: false,
      events: native ? undefined : [],
      ...native?.settings,
      format: 'open-ambilight/walls-2',
      music,
      scenes,
    },
    music,
    duration,
  );
  for (const s of score.scenes) if (s.slot && !slots.has(s.slot)) slots.set(s.slot, 'Slot ' + s.slot);
  return {
    score,
    origin,
    rate,
    audio,
    native: !!native,
    slots: [...slots].sort(([a], [b]) => a - b).map(([number, label]) => ({ number, label })),
  };
}
export function conformEdl(text: string, music: string, duration: number, rate: Rate) {
  const { cuts, origin } = cmxCuts(text, duration, rate);
  return finish(cuts, music, duration, fps(rate), origin);
}

export function readTimeline(text: string, music: string, duration: number): Conform {
  if (text.length > maxTimeline) throw Error('Choose an OTIO file up to 4 MiB.');
  const root = schema(JSON.parse(text), 'Timeline.1');
  const own = meta(root);
  if (own && (own.music !== music || !matchingWallDuration(own.duration, duration)))
    throw Error('Load the matching song and restore its duration first.');
  const stack = schema(root.tracks, 'Stack.1');
  check(stack);
  if (stack.source_range != null || !Array.isArray(stack.children))
    throw Error('Remove stack trims and flatten to one video track.');
  const tracks = stack.children.map((x) => schema(x, 'Track.1'));
  const video = tracks.filter((x) => x.kind === 'Video'),
    audio = tracks.filter((x) => x.kind === 'Audio').length;
  if (video.length !== 1 || tracks.length !== 1 + audio)
    throw Error('Export exactly one video track. Audio is ignored.');
  const track = video[0];
  check(track);
  if (!Array.isArray(track.children) || !track.children.length || track.children.length > limit)
    throw Error('Use 1–512 clips on the video track.');
  const origin = root.global_start_time == null ? 0 : seconds(root.global_start_time);
  const cuts: Cut[] = [],
    scenes: Scene[] = [];
  let cursor = 0,
    rate = 30;
  for (const child of track.children) {
    const clip = schema(child, 'Clip.1', 'Clip.2');
    check(clip);
    const ref =
      clip.OTIO_SCHEMA === 'Clip.1'
        ? clip.media_reference
        : obj(clip.media_references)[String(clip.active_media_reference_key ?? 'DEFAULT_MEDIA')];
    const media = schema(ref, 'MissingReference.1', 'ExternalReference.1');
    const available = media.available_range == null ? undefined : range(media.available_range);
    const span = clip.source_range == null ? available : range(clip.source_range);
    if (!span) throw Error('Each clip needs a source range or known media duration.');
    const offset = span.start - (available?.start ?? 0);
    if (offset < -1e-7 || offset > 86400 || (available && offset + span.duration > available.duration + 1e-7))
      throw Error('A source trim is outside the available media.');
    const start = Math.max(0, offset);
    rate = span.rate;
    const data = meta(clip);
    if (!!own !== !!data)
      throw Error('Incomplete wall metadata. Restore it or export a plain cuts-only timeline.');
    if (data) {
      if (media.OTIO_SCHEMA !== 'MissingReference.1')
        throw Error('A wall cue was relinked externally. Restore the logical reference before opening.');
      const original = obj(data.scene);
      const name = clip.name;
      const n = original.time;
      const i = original.inPoint ?? 0;
      // Restore native subframe precision when editorial coordinates did not move.
      const time = typeof n === 'number' && Math.abs(n - cursor) < 1e-9 ? n : cursor;
      const inPoint = typeof i === 'number' && Math.abs(i - start) < 1e-9 ? original.inPoint : start;
      scenes.push({ ...original, name, time, inPoint } as Scene);
    } else {
      const key = media.target_url;
      const cmx = obj(obj(clip.metadata ?? {}).cmx_3600 ?? {});
      const id = typeof cmx.reel === 'string' ? cmx.reel : label(media.name) || label(clip.name);
      if (media.OTIO_SCHEMA === 'ExternalReference.1' && (typeof key !== 'string' || !key.trim()))
        throw Error('An external media reference has no source.');
      cuts.push({
        time: cursor,
        inPoint: start,
        reel: id,
        label: label(clip.name),
        key: typeof key === 'string' ? key : undefined,
      });
    }
    cursor += span.duration;
  }
  if (track.source_range != null) {
    const trim = range(track.source_range);
    if (Math.abs(trim.start) > 1e-7 || Math.abs(trim.duration - cursor) > 1e-7)
      throw Error('Remove the video track trim and export the full sequence.');
  }
  // Check the returned edit against its own declared clock. Decoder rounding
  // is not an allowance for a trimmed or incomplete timeline.
  const expected = own ? Number(own.duration) : duration;
  if (Math.abs(expected - cursor) > (own ? 1e-6 : 0.5 / rate + 1e-7))
    throw Error(
      'Timeline runs ' + cursor.toFixed(3) + ' s. Match the song length of ' + duration.toFixed(3) + ' s.',
    );
  return finish(
    cuts,
    music,
    duration,
    rate,
    origin,
    audio,
    own ? { settings: obj(own.settings), scenes } : undefined,
  );
}
