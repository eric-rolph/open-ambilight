import { calibrate, type XY } from './followMath';
import type { Fixture, Venue } from './model';
import { eligible, type Setup, type Focus } from './followRoute';

export function saveFollow(
  venue: Venue,
  fixtures: Fixture[],
  assigned: number[],
  corners: XY[],
  setup: Setup,
) {
  return JSON.stringify(
    {
      format: 'open-ambilight/follow/1',
      venue,
      fixtures: assigned.map((i) => fixtures[i].id),
      corners: corners.length === 4 ? corners : [],
      setup,
    },
    null,
    2,
  );
}
export function readFollow(json: string, fixtures: Fixture[], venue?: Venue) {
  if (json.length > 350000) throw Error('Choose a smaller followspot setup.');
  const data = JSON.parse(json);
  const fail = () => {
    throw Error('Choose a valid followspot setup for this stage and patch.');
  };
  if (
    data?.format !== 'open-ambilight/follow/1' ||
    !Array.isArray(data.fixtures) ||
    !Array.isArray(data.corners)
  )
    return fail();
  const byId = new Map(fixtures.map((f, i) => [f.id, i]));
  const assigned: number[] = data.fixtures.map((id: string) => {
    const i = byId.get(id);
    if (i === undefined || !eligible(fixtures[i])) return fail();
    return i;
  });
  if (new Set(assigned).size !== assigned.length || ![0, 4].includes(data.corners.length)) return fail();
  const corners: XY[] = data.corners.map(({ x, y }: XY) => ({ x, y }));
  if (corners.length) calibrate(corners);
  const { width, depth, height: h } = data.venue ?? {};
  const { mode, height, diameter, level, inset, zoom } = data.setup ?? {};
  const between = (n: number, a: number, b: number) => Number.isFinite(n) && n >= a && n <= b;
  if (
    venue
      ? width !== venue.width || depth !== venue.depth || h !== venue.height
      : !between(width, 1, 120) || !between(depth, 1, 100) || h !== 10
  )
    return fail();
  if (
    !['single', 'split', 'group'].includes(mode) ||
    !between(height, 0, Math.min(5, h - 0.01)) ||
    !between(diameter, 0.5, 8) ||
    !between(level, 0, 1) ||
    !between(inset, 0, 0.3) ||
    typeof zoom !== 'boolean'
  )
    return fail();
  return { assigned, corners, width, depth, setup: { mode, height, diameter, level, inset, zoom } as Setup };
}

export function direction(line: string, ids: number[]) {
  const words = line
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ');
  const who = /^(follow|solo|group|split)(?: (.+))?$/.exec(words);
  if (who) {
    const value = who[2] ?? '';
    const all = value === 'all' || value === 'everyone';
    const list = all
      ? ids
      : /^p?\d+(?:(?:, ?| and | )p?\d+)*$/.test(value)
        ? [...new Set(value.match(/\d+/g)!.map(Number))]
        : [];
    if (!list.length || list.length > 8 || list.some((i) => !ids.includes(i)))
      throw Error('Choose up to eight currently visible performer numbers.');
    const mode = who[1] === 'group' ? 'group' : who[1] === 'split' || list.length > 1 ? 'split' : 'single';
    return { mode, ids: list } as const;
  }
  const size = /^(beam|diameter|height|level|dim)(?: to)? (\d+(?:\.\d+)?)\s*(%|m|metres?|meters?)?$/.exec(
    words,
  );
  if (size) {
    const key = ['level', 'dim'].includes(size[1]) ? 'level' : size[1] === 'height' ? 'height' : 'diameter';
    const n = Number(size[2]);
    if (size[3] && (size[3] === '%') !== (key === 'level'))
      throw Error('Use metres for distances and percent for level.');
    if (n > (key === 'level' ? 100 : key === 'height' ? 5 : 8) || n < (key === 'diameter' ? 0.5 : 0))
      throw Error('Use 0–100% level, 0–5 m height or 0.5–8 m diameter.');
    return { key, value: key === 'level' ? n / 100 : n } as const;
  }
  throw Error('Try “Follow 1”, “Split 1 and 2”, “Group all”, “Height 1.4 m” or “Level 70%”.');
}

export function oscSession(onFailure: () => void) {
  let last = -Infinity,
    busy = false,
    released = false;
  async function send(targets: Focus[], height: number) {
    busy = true;
    try {
      const payload = targets
        .slice(0, 8)
        .map((f, i) => ({
          slot: i + 1,
          x: f.point.x,
          depth: f.point.depth,
          height,
          diameter: f.diameter,
          gain: f.gain,
        }));
      const r = await fetch('/api/follow/positions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ targets: payload }),
        signal: AbortSignal.timeout(500),
      });
      if (!r.ok) throw Error();
    } catch {
      if (!released) onFailure();
    } finally {
      busy = false;
      if (released && targets.length) void send([], 0);
    }
  }
  return {
    output(now: number, targets: Focus[], height: number) {
      if (!busy && !released && now - last >= 40) {
        last = now;
        void send(targets, height);
      }
    },
    stop() {
      released = true;
      if (!busy) void send([], 0);
    },
  };
}
