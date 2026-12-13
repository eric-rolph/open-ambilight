import { leadOf, roleFor } from './figures';
import { clamp, type Show } from './model';
import type { CuePart, DetailLane, Window } from './transition';

// Work in musical time before rounding the endpoints, so adjacent parts still
// meet at odd tempos and none of the generated changes crosses the next GO.
export function scoreParts(s: Show, index: number): CuePart[] {
  const q = s.cues[index];
  if (!q) throw Error('Choose a cue to score.');
  const beat = 60 / s.bpm;
  const span = Math.min(120, (s.cues[index + 1]?.time ?? s.duration) - q.time);
  const head = s.fixtures.filter((f) => f.kind === 'moving_head' || f.kind === 'spot');
  const all = s.fixtures.map((f) => f.id);
  const movers = head.map((f) => f.id);
  const scene = roleFor(q);
  const live = q.live;
  const lead = q.layers[leadOf(q)];
  const hit =
    live &&
    live.peak !== undefined &&
    live.peak >= live.start &&
    live.peak - live.start < 0.2 * beat &&
    live.attacks >= 65 &&
    Math.max(live.energy, live.bass) >= 70;
  const release = scene === 'drop' || scene === 'finale' || hit;
  const breath = scene === 'breakdown' || scene === 'outro' || scene === 'intro';
  const power = live
    ? clamp((live.energy * 0.5 + live.attacks * 0.25 + live.bass * 0.25) / 100)
    : clamp((lead?.level ?? 0.6) * 0.55 + (lead?.speed ?? 0.5) * 0.45);
  const count = release
    ? 2
    : scene === 'suspense'
      ? 1
      : breath
        ? 12
        : scene === 'build'
          ? 8
          : power > 0.66
            ? 4
            : 6;
  const length = Math.min(span, count * beat);
  const rows: CuePart[] = [];
  function add(
    name: string,
    ids: string[],
    lanes: DetailLane[],
    from: number,
    to: number,
    ease: Window['ease'],
  ) {
    if (!ids.length) return;
    const start = Math.round(from * length * 1e6);
    const end = Math.round(to * length * 1e6);
    rows.push({
      number: rows.length + 1,
      name,
      fixtures: ids.slice(),
      lanes,
      delay: start / 1e6,
      duration: (end - start) / 1e6,
      ease,
    });
  }
  if (release) {
    add('Downbeat', all, ['color', 'up', 'down'], 0, 0, 'hold');
    add('Beam reveal', movers, ['beam'], 0, 0.25, 'out');
    add('Follow through', movers, ['position'], 0, 1, 'out');
  } else if (scene === 'suspense') {
    add('Pull back', all, ['down'], 0, 0.25, 'out');
    add('Refocus', movers, ['position', 'beam'], 0.1, 0.8, 'smooth');
    add('Pickup', all, ['color', 'up'], 0.75, 1, 'in');
  } else {
    const build = scene === 'build';
    const slow = build || breath;
    const swap = (q.phraseFamily ?? index) % 2 === 1;
    add(breath ? 'Settle' : 'Release', all, ['down'], 0, breath ? 0.75 : 0.375, 'smooth');
    add(swap ? 'Lift' : 'Sweep', movers, swap ? ['tilt'] : ['pan'], 0, slow ? 0.75 : 0.5, 'smooth');
    add(
      swap ? 'Sweep' : 'Lift',
      movers,
      swap ? ['pan'] : ['tilt'],
      0.125,
      slow ? 1 : 0.75,
      build ? 'in' : 'smooth',
    );
    add(
      'Change color',
      all,
      ['color'],
      breath ? 0 : 0.125,
      build ? 1 : breath ? 0.875 : 0.5,
      slow ? 'smooth' : 'out',
    );
    add('Shape beams', movers, ['beam'], 0.25, 0.875, build ? 'in' : 'smooth');
    add(
      build ? 'Crescendo' : 'Bring up',
      all,
      ['up'],
      build ? 0.5 : breath ? 0.125 : 0.25,
      1,
      slow ? 'in' : 'out',
    );
  }
  if (!rows.length) throw Error('Add fixtures before scoring parts.');
  return rows;
}
