/** Camera-space observables from a cropped sRGB reference or a rendered stage.
 * The same extractor must run on both. These are display values, not lux, a
 * fixture inventory, or absolute beam angles. */
type Trio = [string, string, string];
export type Visual = {
  colors: Trio;
  level: number;
  coverage: number;
  peak: number;
  x: number;
  y: number;
  width: number;
  grid: number[];
  zones: Trio;
  angle: number;
  coherence: number;
};
export type Sample = { time: number; visual: Visual };
export type Gap = { level: number; color: number; space: number; coverage: number; loss: number };

const columns = 6,
  rows = 4;
const fields: (keyof Visual)[] = [
  'colors',
  'level',
  'coverage',
  'peak',
  'x',
  'y',
  'width',
  'grid',
  'zones',
  'angle',
  'coherence',
];
const unit = (n: number) => Math.min(1, Math.max(0, n));
const ratio = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1;
const swatch = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
function own(o: object, key: string | number) {
  const prop = Object.getOwnPropertyDescriptor(o, key);
  return !!prop?.enumerable && 'value' in prop;
}
function vector(v: unknown, n: number, test: (x: unknown) => boolean) {
  if (
    !Array.isArray(v) ||
    Object.getPrototypeOf(v) !== Array.prototype ||
    v.length !== n ||
    Reflect.ownKeys(v).length !== n + 1
  )
    return false;
  for (let i = 0; i < n; i++) if (!own(v, i) || !test(v[i])) return false;
  return true;
}

/** Validate the complete numeric snapshot before merging a reference file. */
export function validVisual(v: unknown): v is Visual {
  if (
    !v ||
    typeof v !== 'object' ||
    ![null, Object.prototype].includes(Object.getPrototypeOf(v)) ||
    Reflect.ownKeys(v).length !== fields.length ||
    !fields.every((k) => own(v, k))
  )
    return false;
  const a = v as Visual;
  return (
    ratio(a.level) &&
    ratio(a.peak) &&
    ratio(a.coverage) &&
    ratio(a.x) &&
    ratio(a.y) &&
    ratio(a.width) &&
    ratio(a.coherence) &&
    Number.isFinite(a.angle) &&
    Math.abs(a.angle) <= 90 &&
    vector(a.grid, columns * rows, ratio) &&
    vector(a.colors, 3, swatch) &&
    vector(a.zones, 3, swatch)
  );
}

// Twenty-four hue bins and an achromatic bin. Keep the original channel
// means inside each bin so a flat source color survives a round trip.
const hues = 24,
  stride = 5;
function bin(r: number, g: number, b: number, m: number) {
  const d = m - Math.min(r, g, b);
  if (d < 0.14 * m) return hues;
  const sector = m === r ? (g - b) / d : m === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return (Math.round(4 * sector) + hues) % hues;
}
function accumulate(
  bank: Float64Array,
  k: number,
  weight: number,
  r: number,
  g: number,
  b: number,
  luma: number,
) {
  const i = k * stride;
  bank[i] += weight;
  bank[i + 1] += weight * r;
  bank[i + 2] += weight * g;
  bank[i + 3] += weight * b;
  bank[i + 4] += weight * luma;
}
function strongest(bank: Float64Array, apart = -1) {
  let best = -1,
    max = 0;
  for (let k = 0; k <= hues; k++) {
    if (k === apart) continue;
    if (k < hues && apart >= 0 && apart < hues) {
      const d = Math.abs(k - apart);
      if (Math.min(d, hues - d) < 3) continue;
    }
    // A neutral highlight should not overwhelm a colored wash.
    const score = bank[k * stride] * (k === hues ? 0.42 : 1);
    if (score > max) {
      max = score;
      best = k;
    }
  }
  return best;
}
function hex(bank: Float64Array, k: number) {
  if (k < 0) return '#000000';
  const i = k * stride;
  let text = '#';
  for (let c = 1; c <= 3; c++)
    text += Math.round(bank[i + c] / bank[i])
      .toString(16)
      .padStart(2, '0');
  return text;
}
function palette(bank: Float64Array, highlights: Float64Array): Trio {
  const a = strongest(bank),
    b = strongest(bank, a);
  if (a < 0) return ['#000000', '#000000', '#000000'];
  let accent = a,
    peak = 0;
  for (let i = 0; i <= hues; i++) {
    const j = i * stride;
    // Require some support for the accent to avoid a single bright sensor
    // pixel taking precedence over an entire bank of white spotlights.
    if (!highlights[j] || bank[j] < bank[a * stride] * 0.002) continue;
    const value = highlights[j + 4] / highlights[j];
    if (value > peak) {
      peak = value;
      accent = i;
    }
  }
  return [hex(bank, a), hex(bank, b < 0 ? a : b), hex(highlights, accent)];
}

/** Input is top-left RGBA with unassociated alpha. Use the stage crop and
 * preserve the aspect ratio on reduction. A 160x90 frame is usually ample. */
export function measure(data: Uint8ClampedArray, width: number, height: number): Visual {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    data.length !== 4 * width * height
  )
    throw Error('Use a complete RGBA image with positive integer dimensions.');
  const pixels = width * height;
  const bucket = () => new Float64Array((hues + 1) * stride);
  const overall = bucket(),
    highlights = bucket(),
    zones = [bucket(), bucket(), bucket()];
  const grid = new Array<number>(columns * rows).fill(0);
  const counts = new Uint32Array(grid.length);
  const lines = [new Float32Array(width), new Float32Array(width), new Float32Array(width)];
  let sum = 0,
    peak = 0,
    lit = 0,
    energy = 0,
    sx = 0,
    sy = 0,
    sxx = 0;
  let xx = 0,
    xy = 0,
    yy = 0,
    support = 0;

  for (let y = 0, ptr = 0; y < height; y++) {
    const row = lines[y % 3],
      cy = (y + 0.5) / height;
    const start = Math.floor(cy * rows) * columns;
    for (let x = 0; x < width; x++, ptr += 4) {
      const alpha = data[ptr + 3] / 255,
        r = data[ptr] * alpha,
        g = data[ptr + 1] * alpha,
        b = data[ptr + 2] * alpha;
      // BT.709 luma weights on encoded display values. Coverage uses the
      // strongest channel, since a saturated blue source has very low luma.
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const m = Math.max(r, g, b);
      const cx = (x + 0.5) / width,
        cell = start + Math.floor(cx * columns);
      grid[cell] += luma;
      counts[cell]++;
      sum += luma;
      peak = Math.max(peak, luma);
      if (m >= 46) lit++;
      const brightness = 0.55 * luma + (0.45 * m) / 255;
      row[x] = brightness;
      if (m < 16) continue;
      const w = brightness * brightness;
      energy += w;
      sx += w * cx;
      sy += w * cy;
      sxx += w * cx * cx;
      const k = bin(r, g, b, m);
      const weight = (m / 255) ** 2;
      accumulate(overall, k, weight, r, g, b, luma);
      accumulate(zones[Math.floor(3 * cx)], k, weight, r, g, b, luma);
      accumulate(highlights, k, weight * w * w, r, g, b, luma);
    }

    if (y < 2) continue;
    const a = lines[(y + 1) % 3],
      mid = lines[(y + 2) % 3];
    for (let x = 1; x + 1 < width; x++) {
      // Scharr gradient tensor. Opposite edges add, crossing directions
      // cancel. Ignore gradients at the noise floor.
      const dx = 3 * (a[x + 1] - a[x - 1] + row[x + 1] - row[x - 1]) + 10 * (mid[x + 1] - mid[x - 1]);
      const dy = 3 * (row[x - 1] - a[x - 1] + row[x + 1] - a[x + 1]) + 10 * (row[x] - a[x]);
      if (dx * dx + dy * dy < 0.25) continue;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
      support++;
    }
  }

  // A tiny input may not cover every grid cell. Extend its nearest sample.
  for (let i = 0; i < grid.length; i++) if (counts[i]) grid[i] = unit(grid[i] / counts[i]);
  if (width < columns || height < rows)
    for (let i = 0; i < grid.length; i++) {
      if (counts[i]) continue;
      const nearest = (i: number, size: number, n: number) =>
        Math.floor(((Math.floor(((i + 0.5) * size) / n) + 0.5) * n) / size);
      grid[i] =
        grid[nearest(Math.floor(i / columns), height, rows) * columns + nearest(i % columns, width, columns)];
    }

  const x = energy ? unit(sx / energy) : 0.5;
  // Normalize std deviation so a uniform band spanning half the frame has
  // width 0.5. Include the variance of a pixel to retain thin bands.
  const spread = energy ? unit(Math.sqrt(Math.max(0, 12 * (sxx / energy - x * x) + 1 / (width * width)))) : 0;
  const coherence =
    xx + yy
      ? unit(Math.hypot(xx - yy, 2 * xy) / (xx + yy)) *
        unit(support / Math.max(24, Math.sqrt(pixels))) *
        unit((xx + yy) / (16 * Math.sqrt(pixels)))
      : 0;
  const angle = coherence < 0.12 ? 0 : (Math.atan2(2 * xy, xx - yy) * 90) / Math.PI;
  const prominent = (k: number) => hex(zones[k], strongest(zones[k]));
  return {
    colors: palette(overall, highlights),
    level: unit(sum / pixels),
    peak: unit(peak),
    coverage: lit / pixels,
    x,
    y: energy ? unit(sy / energy) : 0.5,
    width: spread,
    grid,
    zones: [prominent(0), prominent(1), prominent(2)],
    angle,
    coherence,
  };
}

// Color is compared separately from exposure. Use chromatic ratios, with
// complete darkness handled by level and coverage rather than assigned a hue.
function chroma(hex: string) {
  const n = parseInt(hex.slice(1), 16),
    r = n >>> 16,
    g = (n >>> 8) & 255,
    b = n & 255;
  const max = Math.max(r, g, b);
  return max ? [r / max, g / max, b / max] : undefined;
}
function distance(a: number[], b: number[]) {
  return unit(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / Math.SQRT2);
}
function colorGap(a: Visual, b: Visual) {
  const left = a.colors.map(chroma),
    right = b.colors.map(chroma);
  if (!left[0] || !right[0]) return 0;
  const nearest = (from: typeof left, to: typeof right) => {
    let total = 0;
    for (let i = 0; i < from.length; i++) {
      const c = from[i];
      if (!c) continue;
      let d = 1;
      for (const other of to) if (other) d = Math.min(d, distance(c, other));
      total += d * (i === 0 ? 0.55 : i === 1 ? 0.3 : 0.15);
    }
    return total;
  };
  const palette = (nearest(left, right) + nearest(right, left)) / 2;
  let zone = 0,
    count = 0;
  for (let k = 0; k < 3; k++) {
    const l = chroma(a.zones[k]),
      r = chroma(b.zones[k]);
    if (l && r) {
      zone += distance(l, r);
      count++;
    }
  }
  return count ? 0.55 * palette + (0.45 * zone) / count : palette;
}

function spaceGap(a: Visual, b: Visual) {
  const massA = a.grid.reduce((x, y) => x + y, 0),
    massB = b.grid.reduce((x, y) => x + y, 0);
  if (!massA || !massB) return 0;
  let cell = 0;
  for (let i = 0; i < a.grid.length; i++) cell += Math.abs(a.grid[i] / massA - b.grid[i] / massB);
  const center = unit(Math.hypot(a.x - b.x, a.y - b.y));
  const direction =
    Math.abs(Math.sin(((a.angle - b.angle) * Math.PI) / 180)) * Math.min(a.coherence, b.coherence);
  const evidence = unit(Math.min(a.peak, b.peak) / 0.05);
  return unit(
    evidence * ((0.67 * cell) / 2 + 0.15 * center + 0.08 * Math.abs(a.width - b.width) + 0.1 * direction),
  );
}

// Preserve evidence of sparse, bright features. Scale down the contribution
// from indistinct chroma and normalized spatial noise close to black.
function visibility(v: Visual) {
  const peak = parseInt(v.colors[0].slice(1), 16);
  const value = Math.max(peak >>> 16, (peak >>> 8) & 255, peak & 255);
  return Math.max(unit(v.coverage / 0.04), unit(v.level / 0.03) * unit((value - 15) / 31));
}

/** Separate distances on a 0..1 scale. The weighted loss is useful for
 * ranking candidates for the same shot, not a percentage of accuracy. */
export function compareVisual(target: Visual, actual: Visual): Gap {
  const level = Math.abs(target.level - actual.level);
  const coverage = Math.abs(target.coverage - actual.coverage);
  const color = colorGap(target, actual);
  const space = spaceGap(target, actual);
  // Dark frames have no observed chroma or layout. Charge missing evidence
  // instead, so clipping the preview to black cannot improve a poor match.
  const a = visibility(target),
    b = visibility(actual);
  const appearance = Math.min(a, b) * (0.27 * color + 0.26 * space) + 0.53 * Math.abs(a - b);
  const loss = unit(0.25 * level + 0.22 * coverage + appearance);
  return { level, color, space, coverage, loss };
}

/** Report the change into each sample. A probable edit requires an abrupt
 * redistribution of light between two visible frames, with a new layout
 * surviving into the following sample. A lighting cut can look the same. */
export function changes(samples: Sample[]): { index: number; strength: number; cut: boolean }[] {
  const gaps = samples.map((s, i) => (i ? compareVisual(samples[i - 1].visual, s.visual) : undefined));
  return samples.map(({ visual: b, time }, index) => {
    const g = gaps[index];
    if (!g) return { index, strength: 0, cut: false };
    const { visual: a, time: t } = samples[index - 1];
    const strength = unit(g.loss * 1.65 + 0.15 * Math.abs(a.peak - b.peak));
    const next = gaps[index + 1];
    const cut =
      !!next &&
      time > t &&
      time - t <= 1.5 &&
      samples[index + 1].time > time &&
      samples[index + 1].time - time <= 1.5 &&
      Math.min(a.coverage, b.coverage) > 0.03 &&
      Math.min(a.peak, b.peak) > 0.06 &&
      g.space > 0.42 &&
      g.space > 2.2 * Math.max(gaps[index - 1]?.space ?? 0, next.space) &&
      Math.min(a.level, b.level) > 0.008 &&
      next.space < 0.2 &&
      samples[index + 1].visual.coverage > 0.02;
    return { index, strength, cut };
  });
}

/** Change in the picture between two observations, for continuous shots.
 * Compare signed changes so a rise and an equally large fall do not agree.
 * Unobserved movement between the two endpoints cannot be measured. */
export function transitionGap(a: Visual, b: Visual, x: Visual, y: Visual) {
  const delta = (k: 'level' | 'coverage' | 'x' | 'y') => Math.abs(b[k] - a[k] - (y[k] - x[k])) / 2;
  const level = delta('level'),
    coverage = delta('coverage');
  const center = Math.hypot(delta('x'), delta('y')) / Math.SQRT2;
  const color = Math.abs(colorGap(a, b) - colorGap(x, y));
  return { level, coverage, center, color, loss: (level + coverage + center + color) / 4 };
}
