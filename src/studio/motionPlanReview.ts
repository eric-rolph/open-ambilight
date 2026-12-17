import { axes, parameters } from './figures';
import type { Layer, Venue } from './model';

type Row = { label: string; before?: string; after?: string };
const number = (n: number) => String(+n.toFixed(6));
const title = (s: string) => s[0].toUpperCase() + s.slice(1);

// A key has no persistent ID. Edits that retain the count can retime a whole
// phrase. On insertion/removal match by timestamp so unchanged keys after the
// edit don't look like a cascade of retiming and value changes.
export function compareKeys<T>(
  left: T[], right: T[], time: (key: T) => number,
  visit: (index: number, before?: T, after?: T) => void,
) {
  if (left === right) return;
  let i = 0, j = 0;
  while (i < left.length || j < right.length) {
    const a = left[i], b = right[j];
    if (!b || (a && left.length !== right.length && time(a) < time(b))) visit(i++, a);
    else if (!a || (left.length !== right.length && time(a) > time(b))) visit(j++, undefined, b);
    else {
      if (a !== b) visit(j, a, b);
      i++;
      j++;
    }
  }
}

/** Compare authored values, including a return to an unkeyed lane. The
 * fixtures' resolved movement and channel output are reviewed separately. */
export function motionChanges(before: Layer, after: Layer, venue: Venue): Row[] {
  const rows: Row[] = [];
  function text(label: string, a?: string, b?: string) {
    if (a !== b) rows.push({ label, before: a, after: b });
  }
  function value(label: string, a: number | undefined, b: number | undefined,
    unit: string, scale = 1, height = false) {
    if (a === b) return;
    const convert = (n: number) => (height ? 1 - n : n) * scale;
    const format = (n?: number) => n === undefined ? 'Unkeyed' : number(convert(n)) + unit;
    let from = format(a), to = format(b);
    // Never hide a real edit behind rounding, even if conversion into stage
    // units itself rounded adjacent floating-point values to the same number.
    if (a !== undefined && b !== undefined && from === to) {
      from = convert(a) + unit;
      to = convert(b) + unit;
      if (from === to) {
        const delta = (height ? a - b : b - a) * scale;
        to += ' (' + (delta > 0 ? '+' : '') + delta + unit + ')';
      }
    }
    rows.push({ label, before: from, after: to });
  }

  const path = before.focusPath, nextPath = after.focusPath;
  if (path !== nextPath) {
    const state = (p: Layer['focusPath']) => p && (p.active ? 'Active' : 'Inactive');
    text('Focus path', state(path), state(nextPath));
    compareKeys(path?.keys ?? [], nextPath?.keys ?? [], k => k.time, (index, a, b) => {
      const name = 'Focus mark ' + (index + 1);
      const at = name + ' · ' + number((b ?? a)!.time) + ' s';
      if (!a || !b) {
        const k = (b ?? a)!;
        const point = 'Across ' + number(k.x * venue.width) + ' m · Height ' + number((1 - k.y) * venue.height) +
          ' m · Upstage ' + number(k.depth * venue.depth) + ' m · ' + title(k.curve);
        text(at, a && point, b && point);
        return;
      }
      value(name + ' · Time', a.time, b.time, ' s');
      value(at + ' · Across', a.x, b.x, ' m', venue.width);
      value(at + ' · Height', a.y, b.y, ' m', venue.height, true);
      value(at + ' · Upstage', a.depth, b.depth, ' m', venue.depth);
      text(at + ' · Curve', title(a.curve), title(b.curve));
    });
  }

  const motion = before.choreography, nextMotion = after.choreography;
  if (motion !== nextMotion) {
    const mode = (m: Layer['choreography']) => m && (m.loop ? 'Loop' : 'Once');
    text('Motion · Playback', mode(motion), mode(nextMotion));
    if (motion && nextMotion) value('Motion · Length', motion.beats, nextMotion.beats, ' beats');
    else text('Motion · Length', motion && number(motion.beats) + ' beats', nextMotion && number(nextMotion.beats) + ' beats');
    compareKeys(motion?.keys ?? [], nextMotion?.keys ?? [], k => k.at, (index, a, b) => {
      const name = 'Motion key ' + (index + 1);
      const at = name + ' · Beat ' + number((b ?? a)!.at);
      if (!a || !b) {
        const k = (b ?? a)!;
        const settings = [title(k.ease)];
        for (const axis of axes) {
          const n = k[axis];
          if (n === undefined) continue;
          const display = axis === 'zoom' || axis === 'hue' ? number(n) + '°' : number(n * 100) + '%';
          settings.push(parameters[axis][0] + ' ' + display);
        }
        text(at, a && settings.join(' · '), b && settings.join(' · '));
        return;
      }
      value(name + ' · Beat', a.at, b.at, ' beats');
      text(at + ' · Easing', title(a.ease), title(b.ease));
      for (const axis of axes) {
        const degrees = axis === 'zoom' || axis === 'hue';
        value(at + ' · ' + parameters[axis][0], a[axis], b[axis], degrees ? '°' : '%', degrees ? 1 : 100);
      }
    });
  }
  return rows;
}
