import { bundleFormat, maxJson, validateBundle, type ProductionBundle } from './bundleData';
import { fxKinds, fxLimit, retimeFx, validateEffects, type EffectClip, type EffectKind } from './fx';
import { uid, validateShow, numberIn, type Show } from './model';
import { cueDuration } from './transition';

// v0.18 OTIO JSON schemas. An edit may change ordinary OTIO fields, but the
// application metadata remains the immutable source for each simulated look.
const namespace = 'org.openambilight.studio';
const format = 'open-ambilight/otio-fx/1';
type EffectsBundle = Extract<ProductionBundle, { kind: 'effects' }>;
type Obj = Record<string, unknown>;
type Row = { end: number; items: Obj[]; name: string };

function checkSize(text: string) {
  if (text.length > maxJson || new TextEncoder().encode(text).length > maxJson)
    throw Error('Choose an OTIO timeline of up to 32 MiB.');
}

/** Write the same first-available row per effect type as the Studio FX editor. */
export function exportOtio(show: Show, rate = 30): string {
  validateShow(show);
  if (!numberIn(rate, 1, 240)) throw Error('Choose an OTIO rate from 1 to 240 frames per second.');
  const { name, bpm, duration, effects = [] } = show;
  validateBundle({ format: bundleFormat, name, kind: 'effects', bpm, duration, effects });
  const time = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value: seconds * rate });
  const range = (start: number, length: number) => ({
    OTIO_SCHEMA: 'TimeRange.1',
    start_time: time(start),
    duration: time(length),
  });
  const item = (schema: string, title = '', length?: number) => ({
    OTIO_SCHEMA: schema,
    name: title,
    enabled: true,
    color: null,
    metadata: {},
    effects: [],
    markers: [],
    source_range: length === undefined ? null : range(0, length),
  });
  const rows: Row[] = [];
  for (const kind of Object.keys(fxKinds) as EffectKind[]) {
    const lanes: Row[] = [];
    const group = effects
      .map((clip, index) => ({ clip, index }))
      .filter((x) => x.clip.kind === kind)
      .sort((a, b) => a.clip.start - b.clip.start);
    for (const { clip, index } of group) {
      let lane = lanes.find((r) => r.end <= clip.start);
      if (!lane) {
        lane = { name: fxKinds[kind] + ' ' + (lanes.length + 1), end: 0, items: [] };
        lanes.push(lane);
      }
      if (clip.start > lane.end) lane.items.push(item('Gap.1', '', clip.start - lane.end));
      lane.items.push({
        ...item('Clip.2', clip.name, clip.duration),
        enabled: clip.enabled,
        metadata: { [namespace]: { format, index, clip } },
        active_media_reference_key: 'DEFAULT_MEDIA',
        media_references: {
          DEFAULT_MEDIA: {
            OTIO_SCHEMA: 'MissingReference.1',
            metadata: {},
            name: '',
            available_range: range(0, clip.duration),
            available_image_bounds: null,
          },
        },
      });
      lane.end = clip.start + clip.duration;
    }
    rows.push(...lanes);
  }
  if (!rows.length) rows.push({ name: 'Visual previews', end: 0, items: [] });
  const tracks = rows.map((row) => {
    if (row.end < duration) row.items.push(item('Gap.1', '', duration - row.end));
    return {
      ...item('Track.1', row.name),
      kind: 'Video',
      metadata: { [namespace]: { format } },
      children: row.items,
    };
  });
  const markers = show.cues.map((cue, i) => ({
    OTIO_SCHEMA: 'Marker.2',
    name: 'Cue ' + (i + 1) + ' · ' + cue.name,
    marked_range: range(cue.time, 0),
    color: 'BLUE',
    comment: '',
    metadata: {
      [namespace]: {
        number: i + 1,
        fade: cue.fade,
        trigger: cue.trigger,
        ...(cue.transition?.parts
          ? {
              transitionDuration: cueDuration(cue),
              parts: cue.transition.parts.map(({ number, name, delay, duration }) => ({
                number,
                name,
                delay,
                duration,
              })),
            }
          : {}),
      },
    },
  }));
  const text = JSON.stringify({
    OTIO_SCHEMA: 'Timeline.1',
    name,
    global_start_time: time(0),
    metadata: { [namespace]: { format, bpm, duration } },
    tracks: { ...item('Stack.1', 'Studio visual effects'), children: tracks, markers },
  });
  checkSize(text);
  return text;
}

function record(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid OTIO object.');
  return value as Obj;
}
function schema(value: unknown, ...allowed: string[]) {
  const obj = record(value);
  if (typeof obj.OTIO_SCHEMA !== 'string' || !allowed.includes(obj.OTIO_SCHEMA))
    throw Error('Unsupported OTIO structure. Expected ' + allowed.join(' or ') + '.');
  return obj;
}
function list(v: unknown, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) throw Error('Invalid or oversized OTIO list.');
  return v;
}
function metadata(item: Obj): Obj | undefined {
  if (item.metadata == null) return;
  const data = record(item.metadata)[namespace];
  if (data === undefined) return;
  const meta = record(data);
  if (meta.format !== format) throw Error('Unknown Studio FX metadata version.');
  return meta;
}
function enabled(item: Obj) {
  if (item.enabled === undefined) return true;
  if (typeof item.enabled !== 'boolean') throw Error('Invalid OTIO enabled flag.');
  return item.enabled;
}
function seconds(value: unknown) {
  const t = schema(value, 'RationalTime.1');
  if (!numberIn(t.rate, 1e-6, 1e6) || typeof t.value !== 'number' || !Number.isFinite(t.value))
    throw Error('Invalid OTIO time or rate.');
  const n = t.value / (t.rate as number);
  if (Math.abs(n) > 1e9) throw Error('OTIO timestamp is outside supported limits.');
  return n;
}
function range(value: unknown) {
  const r = schema(value, 'TimeRange.1');
  const start = seconds(r.start_time),
    duration = seconds(r.duration);
  if (duration < 0) throw Error('Negative OTIO duration.');
  return { start, duration };
}
function sourceRange(clip: Obj) {
  if (clip.source_range != null) return range(clip.source_range);
  // A compatible editor may remove the trim to request the whole source.
  // Read timing metadata only. Never load a URL, path or media payload.
  const ref =
    clip.OTIO_SCHEMA === 'Clip.1'
      ? clip.media_reference
      : record(clip.media_references)[String(clip.active_media_reference_key ?? 'DEFAULT_MEDIA')];
  return range(record(ref).available_range);
}
function speedFactor(item: Obj, allowWarp = false) {
  let factor = 1;
  for (const raw of list(item.effects ?? [], 16)) {
    const effect = record(raw);
    if (!enabled(effect)) continue;
    if (
      !allowWarp ||
      effect.OTIO_SCHEMA !== 'LinearTimeWarp.1' ||
      typeof effect.time_scalar !== 'number' ||
      !(effect.time_scalar > 0)
    )
      throw Error('Use positive linear speed changes on individual FX clips only.');
    factor *= effect.time_scalar;
    if (!Number.isFinite(factor) || factor <= 0) throw Error('Invalid OTIO speed change.');
  }
  return factor;
}
const snap = (n: number, original: number) => (Math.abs(n - original) < 1e-8 ? original : n);

/**
 * Read one editorial timeline as an FX module. Track gaps determine placement.
 * A source start is a media trim, never a second timeline offset.
 */
export function importOtio(json: string): EffectsBundle {
  checkSize(json);
  let root: unknown;
  try {
    root = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('Choose a valid .otio JSON file.');
  }
  const timeline = schema(root, 'Timeline.1');
  const info = metadata(timeline);
  if (
    !info ||
    typeof info.duration !== 'number' ||
    !numberIn(info.duration, 1, 86400) ||
    !numberIn(info.bpm, 40, 240)
  )
    throw Error('Export from Studio and keep its FX timeline metadata when editing.');
  const stack = schema(timeline.tracks, 'Stack.1');
  speedFactor(stack);
  const stackTrim = stack.source_range == null ? undefined : range(stack.source_range);
  const stackIn = stackTrim?.start ?? 0,
    stackOut = stackTrim ? stackIn + stackTrim.duration : Infinity;
  const seen = new Set<string>();
  const result: { index: number; clip: EffectClip }[] = [];
  let fullLength = 0,
    items = 0,
    tracks = 0,
    clips = 0;
  for (const child of list(stack.children, fxLimit + 128)) {
    const track = schema(child, 'Track.1');
    const children = list(track.children, 16384);
    items += children.length;
    if (items > 16384) throw Error('Too many timeline items in this OTIO file.');
    if (!metadata(track) && !children.some((c) => metadata(record(c)))) continue;
    tracks++;
    speedFactor(track);
    const trim = track.source_range == null ? undefined : range(track.source_range);
    const trackIn = trim?.start ?? 0,
      trackOut = trim ? trackIn + trim.duration : Infinity;
    const visible = enabled(stack) && enabled(track);
    let cursor = 0;
    for (const value of children) {
      const part = schema(value, 'Gap.1', 'Clip.1', 'Clip.2');
      if (part.OTIO_SCHEMA === 'Gap.1') {
        speedFactor(part);
        cursor += range(part.source_range).duration;
        continue;
      }
      if (++clips > fxLimit) throw Error('Too many FX clips in this timeline.');
      const data = metadata(part);
      if (
        !data ||
        typeof data.index !== 'number' ||
        !Number.isInteger(data.index) ||
        data.index < 0 ||
        data.index >= fxLimit
      )
        throw Error('An FX clip lost its Studio metadata. Keep other media on separate tracks.');
      const clip = record(data.clip) as unknown as EffectClip;
      validateEffects([clip], info.duration);
      const media = sourceRange(part);
      if (!(media.duration > 0)) throw Error('OTIO clips must have a positive duration.');
      const factor = speedFactor(part, true);
      const from = Math.max(cursor, trackIn, trackIn + stackIn);
      cursor += media.duration;
      const to = Math.min(cursor, trackOut, trackIn + stackOut);
      if (to <= from) continue;
      const start = snap(from - trackIn - stackIn, clip.start);
      const duration = snap(to - from, clip.duration);
      // Trims restart a procedural simulation. Retain the authored fades in
      // seconds and fit them proportionally if they exceed the new duration.
      const next = {
        ...clip,
        name: part.name as string,
        enabled: visible && enabled(part),
        speed: clip.speed * factor,
        start,
        duration,
      };
      if (clip.duration !== duration) retimeFx(next, start, duration);
      if (seen.has(next.id)) next.id = uid();
      seen.add(next.id);
      result.push({ index: data.index, clip: next });
    }
    fullLength = Math.max(fullLength, trim?.duration ?? cursor);
  }
  if (!tracks) throw Error('No Studio visual effects tracks were found.');
  const bundle: EffectsBundle = {
    format: bundleFormat,
    kind: 'effects',
    name: timeline.name as string,
    bpm: info.bpm as number,
    duration: Math.max(1, snap(stackTrim?.duration ?? fullLength, info.duration)),
    effects: result.sort((a, b) => a.index - b.index).map((x) => x.clip),
  };
  validateBundle(bundle);
  return bundle;
}
