import { expect, it } from 'vitest';
import { assign, layouts, lose, panes, sameRoute, type Layout, type Route } from './switcher';

it('assigns windows in priority order without duplicate feeds or stale instances', () => {
  const a = { slot: 1 },
    b = { slot: 2 },
    c = { slot: 3 },
    retired = { slot: 1 };
  expect(assign('split', [a, b, c], [retired, b, b])).toEqual([b, a]);
  expect(assign('triple', [a, b, c], [b, c])).toEqual([b, c, a]);
  expect(sameRoute({ layout: 'single', feeds: [a] }, { layout: 'single', feeds: [retired] })).toBe(false);
});

it('preserves the original take and other panes while consuming the backup only once', () => {
  const original: Route<number> = { layout: 'split', feeds: [1, 2], spare: 3 };
  const recovered = lose(original, 2)!;
  expect(recovered).toEqual({ layout: 'split', feeds: [1, 3] });
  expect(original).toEqual({ layout: 'split', feeds: [1, 2], spare: 3 });
  expect(lose(recovered, 1)).toBeUndefined();
  expect(lose(original, 3)).toEqual({ layout: 'split', feeds: [1, 2] });
  expect(lose(original, 4)).toBe(original);
  expect(sameRoute(original, { ...original, feeds: [1, 2] })).toBe(true);
  expect(sameRoute(original, { ...original, feeds: [2, 1] })).toBe(false);
  expect(sameRoute(original, { ...original, layout: 'inset' })).toBe(false);
  expect(sameRoute(original, { ...original, spare: 6 })).toBe(false);
});

it('covers non-divisible wall dimensions exactly with no seam between panes', () => {
  for (const layout of Object.keys(layouts) as Layout[]) {
    const rects = panes(layout, 1792, 896);
    expect(rects.length).toBe(layouts[layout].length);
    if (layout === 'inset') expect(rects.pop()!.x).toBeGreaterThan(896);
    expect(rects.reduce((area, r) => area + r.width * r.height, 0)).toBe(1792 * 896);
    for (let i = 1; i < rects.length; i++)
      if (rects[i - 1].y === rects[i].y) expect(rects[i - 1].x + rects[i - 1].width).toBe(rects[i].x);
  }
});
