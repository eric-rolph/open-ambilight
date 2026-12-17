// The six slot identities belong to the portable edit list. Live mixes refer
// to *instances*, so reusing a slot never takes its replacement to Program.
export const layouts = {
  single: ['Full'],
  split: ['Left', 'Right'],
  inset: ['Main', 'Inset'],
  triple: ['Left', 'Centre', 'Right'],
  quad: ['Top left', 'Top right', 'Lower left', 'Lower right'],
  six: ['Upper left', 'Upper mid', 'Upper right', 'Lower left', 'Lower mid', 'Lower right'],
};
export type Layout = keyof typeof layouts;
export type Route<T> = { layout: Layout; feeds: T[]; spare?: T };

export function assign<T>(layout: Layout, slots: T[], preferred: T[] = []): T[] {
  return [...new Set([...preferred.filter((x) => slots.includes(x)), ...slots])].slice(
    0,
    layouts[layout].length,
  );
}

export function sameRoute<T>(a: Route<T> | undefined, b: Route<T>) {
  return (
    !!a &&
    a.layout === b.layout &&
    a.spare === b.spare &&
    a.feeds.length === b.feeds.length &&
    a.feeds.every((x, i) => x === b.feeds[i])
  );
}

export function lose<T>(route: Route<T>, feed: T): Route<T> | undefined {
  if (route.spare === feed) return { layout: route.layout, feeds: route.feeds };
  if (!route.feeds.includes(feed)) return route;
  const spare = route.spare;
  if (spare === undefined || route.feeds.includes(spare)) return;
  return { layout: route.layout, feeds: route.feeds.map((x) => (x === feed ? spare : x)) };
}

export function panes(layout: Layout, width: number, height: number) {
  if (layout === 'inset')
    return [
      { x: 0, y: 0, width, height },
      {
        x: Math.round(0.65 * width),
        y: Math.round(0.6 * height),
        width: Math.round(0.32 * width),
        height: Math.round(0.34 * height),
      },
    ];
  const count = layouts[layout].length;
  const rows = count > 3 ? 2 : 1,
    columns = count / rows;
  return layouts[layout].map((_, i) => {
    const col = i % columns,
      row = Math.floor(i / columns);
    const x = Math.round((col * width) / columns),
      y = Math.round((row * height) / rows);
    return {
      x,
      y,
      width: Math.round(((col + 1) * width) / columns) - x,
      height: Math.round(((row + 1) * height) / rows) - y,
    };
  });
}

// Mirror is applied once by the wall shader. Fit keeps transparent margins
// through which the underlying generator (or main picture) remains visible.
export function compose(
  target: HTMLCanvasElement,
  layout: Layout,
  inputs: (HTMLVideoElement | ImageBitmap)[],
  fit: boolean,
) {
  const { width, height } = target;
  const g = target.getContext('2d')!;
  g.clearRect(0, 0, width, height);
  panes(layout, width, height).forEach(({ x, y, width: w, height: h }, i) => {
    const src = inputs[i];
    if (!src) return;
    const v = src instanceof HTMLVideoElement;
    if (v && src.readyState < 2) return;
    const sw = v ? src.videoWidth : src.width,
      sh = v ? src.videoHeight : src.height;
    if (!sw || !sh) return;
    if (fit) {
      const scale = Math.min(w / sw, h / sh);
      g.drawImage(src, x + (w - sw * scale) / 2, y + (h - sh * scale) / 2, sw * scale, sh * scale);
    } else {
      const scale = Math.max(w / sw, h / sh);
      g.drawImage(src, (sw - w / scale) / 2, (sh - h / scale) / 2, w / scale, h / scale, x, y, w, h);
    }
  });
}
