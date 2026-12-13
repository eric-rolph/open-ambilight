import type { Fixture, Show, Venue } from './model';
import type { Track, XY } from './followMath';
import { pointAim, type Aim, type Point } from './heads';
import { rateAxes } from './fixtureRates';

export type Coverage = 'single' | 'split' | 'group';
export type Setup = {
  mode: Coverage;
  height: number;
  diameter: number;
  level: number;
  inset: number;
  zoom: boolean;
};
export const setupDefault: Setup = {
  mode: 'split',
  height: 1.3,
  diameter: 2.4,
  level: 1,
  inset: 0.03,
  zoom: true,
};
export type Focus = { point: Point; diameter: number; gain: number; ids: number[] };
export type Pickup = { aim?: Aim; gain: number; focus?: Focus };
const bound = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export function eligible(f: Fixture) {
  const axes = rateAxes(f);
  return f.enabled && !f.optic && (f.kind === 'moving_head' || f.kind === 'spot') && axes.pan && axes.tilt;
}
export function solveFocus(venue: Venue, tracks: Track[], ids: number[], setup: Setup): Focus[] {
  const at = new Map(tracks.map((t) => [t.id, t]));
  const selected = ids.map((id) => at.get(id));
  const { height, diameter, inset, level } = setup;
  if (
    ![height, diameter, inset, level].every(Number.isFinite) ||
    height < 0 ||
    height >= venue.height ||
    diameter <= 0 ||
    inset < 0 ||
    inset >= 0.5
  )
    return [];
  const inside = (t: Track | undefined): t is Track =>
    !!t &&
    t.gain > 0 &&
    t.status !== 'lost' &&
    t.x >= inset &&
    t.y >= inset &&
    t.x <= 1 - inset &&
    t.y <= 1 - inset;
  const target = (t: XY, diameter: number, gain: number, ids: number[]): Focus => ({
    point: { x: t.x, y: 1 - height / venue.height, depth: t.y },
    diameter,
    gain: bound(gain * level, 0, 1),
    ids,
  });
  if (setup.mode === 'group') {
    const active = selected.filter(inside);
    if (!active.length) return [];
    const weight = active.reduce((n, t) => n + t.gain, 0);
    const center = active.reduce(
      (a, t) => ({ x: a.x + (t.x * t.gain) / weight, y: a.y + (t.y * t.gain) / weight }),
      { x: 0, y: 0 },
    );
    const radius = Math.max(
      ...active.map((t) => Math.hypot((t.x - center.x) * venue.width, (t.y - center.y) * venue.depth)),
    );
    return [
      target(
        center,
        diameter + radius * 2,
        Math.max(...active.map((t) => t.gain)),
        active.map((t) => t.id),
      ),
    ];
  }
  // Preserve the slot of a lost performer, including during hold and fade.
  // Never silently transfer their assigned heads onto someone else.
  return (setup.mode === 'single' ? selected.slice(0, 1) : selected).map((t, i) =>
    inside(t) ? target(t, diameter, t.gain, [ids[i]]) : target({ x: 0.5, y: 0.5 }, diameter, 0, [ids[i]]),
  );
}
export function routeFocus(
  show: Pick<Show, 'venue' | 'fixtures'>,
  assigned: number[],
  targets: Focus[],
  setup: Setup,
  previous?: ReadonlyMap<string, Pickup>,
) {
  const out = new Map<string, Pickup>();
  const v = show.venue;
  for (let n = 0; n < assigned.length; n++) {
    const f = show.fixtures[assigned[n]];
    if (!f || !eligible(f)) continue;
    const focus = targets[n % targets.length],
      old = previous?.get(f.id)?.aim;
    const aim = focus?.gain > 0 ? pointAim(f, v, focus.point) : undefined;
    if (!aim) {
      out.set(f.id, { gain: 0, aim: old, focus });
      continue;
    }
    if (old && Math.abs(old.pan - aim.pan) > 90) {
      const alternate = aim.pan + (old.pan > aim.pan ? 180 : -180);
      if (Math.abs(alternate) <= (f.personality?.panRange ?? 360) / 2) {
        aim.pan = alternate;
        aim.tilt = -aim.tilt;
      }
    }
    const p = focus.point;
    const distance = Math.hypot((p.x - f.x) * v.width, (p.y - f.y) * v.height, (p.depth - f.depth) * v.depth);
    if (setup.zoom) aim.zoom = bound((360 / Math.PI) * Math.atan2(focus.diameter / 2, distance), 1, 90);
    out.set(f.id, { aim, focus, gain: focus.gain });
  }
  return out;
}

// Called after cue, executor and dark-mark evaluation but before the two
// motor drives. The cue retains colour, optics other than zoom, and master.
export function overlayPickup(f: Fixture, pickup: Pickup, rgb: Uint8Array, preview: Aim, output: Aim) {
  if (!eligible(f)) return;
  const { aim } = pickup;
  const valid = aim && [aim.pan, aim.tilt, aim.zoom ?? 0, pickup.gain].every(Number.isFinite);
  const gain = valid ? bound(pickup.gain, 0, 1) : 0;
  if (gain !== 1) for (let i = 0; i < rgb.length; i++) rgb[i] = Math.round(rgb[i] * gain);
  if (valid)
    for (const pose of [preview, output]) {
      pose.pan = aim.pan;
      pose.tilt = aim.tilt;
      if (aim.zoom !== undefined) pose.zoom = aim.zoom;
    }
}
export function parseHeads(text: string, fixtures: Fixture[]) {
  if (!text.trim()) return [];
  const indices = new Set<number>();
  for (const item of text.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(item);
    if (!match) throw Error('Use fixture numbers or ranges, such as 1-3, 5.');
    const a = +match[1],
      b = +(match[2] ?? a);
    if (a < 1 || b > fixtures.length || a > b)
      throw Error('Choose fixture numbers between 1 and ' + fixtures.length + '.');
    for (let i = a; i <= b; i++) {
      if (!eligible(fixtures[i - 1])) throw Error('Fixture ' + i + ' needs enabled pan and tilt.');
      indices.add(i - 1);
    }
  }
  return [...indices];
}
