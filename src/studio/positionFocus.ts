import { clamp, type Show, type Cue } from './model';
import { pointAim } from './heads';
import { type Point3 } from './scenic';
import { makeLayer } from './presets';
import { type Plot, type View } from './scenicPlot';

export function focusPlot(
  s: Show,
  view: View,
  plot: Plot,
  from: Point3,
  x: number,
  y: number,
  snap: number,
): Point3 {
  const v = s.venue;
  const read = (n: number, max: number) => clamp(snap ? Math.round(n / snap) * snap : n, 0, max);
  const a = (x - plot.left) / plot.scale,
    b = (plot.bottom - y) / plot.scale;
  return [
    view === 'side' ? from[0] : read(a, v.width),
    view === 'plan' ? from[1] : read(b, v.height),
    view === 'front' ? from[2] : read(view === 'plan' ? b : a, v.depth),
  ];
}

// Private diagnostic cue. Never return the test look through Apply set.
export function checkPosition(s: Show, i: number, xyz: Point3) {
  const v = s.venue;
  const point = { x: xyz[0] / v.width, y: 1 - xyz[1] / v.height, depth: xyz[2] / v.depth };
  const ids = new Set(s.set?.[i]?.hung);
  const focus: Cue['focus'] = Object.create(null),
    mask: string[] = [];
  for (const f of s.fixtures) {
    if (!ids.has(f.id)) continue;
    const aim = pointAim(f, v, point);
    if (!aim) continue;
    focus[f.id] = aim;
    mask.push(f.id);
  }
  const levels = { ...s.levels };
  for (const k of Object.keys(levels) as (keyof typeof levels)[]) levels[k] = 1;
  const layers = mask.length
    ? [
        makeLayer({
          name: 'Check focus',
          mask,
          effect: 'solid',
          movement: 'hold',
          signal: 'off',
          amount: 0,
          zoom: 9,
          level: 0.87,
          gobo: 'open',
          colors: ['#fff0ce', '#fff0ce', '#fff0ce'],
        }),
      ]
    : [];
  const cue: Cue = { id: 'temporary-focus', name: 'Check focus', time: 0, fade: 0, focus, layers, notes: '' };
  return {
    show: { ...s, cues: [cue], levels, master: 1, effects: [], executors: [], take: [] },
    total: ids.size,
    aimed: mask.length,
  };
}
