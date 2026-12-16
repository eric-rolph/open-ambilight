import { measure, type Visual } from './referenceMetrics';

const pct = (ratio: number) => Math.round(ratio * 1e8) / 1e6 || 0;

function describe(image: ImageData, visual: Visual) {
  const { data, width, height } = image;
  const pixels = width * height;
  let bright = 0, clipped = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    // BT.709 weights as integers preserve the boundary at neutral RGB 204.
    if ((2126 * r + 7152 * g + 722 * b) * a >= 204 * 10000 * 255) bright++;
    if (a === 255 && (r === 255 || g === 255 || b === 255)) clipped++;
  }
  return {
    lumaPct: pct(visual.level),
    peakLumaPct: pct(visual.peak),
    coveragePct: pct(visual.coverage),
    brightPct: pct(bright / pixels),
    clippedPct: pct(clipped / pixels),
    // A dark frame has no measured center. Do not present the extractor's
    // default (0.5, 0.5) as movement to the middle of the screen.
    centerPct: visual.width ? { x: pct(visual.x), y: pct(visual.y) } : null,
    widthPct: pct(visual.width),
    colors: visual.colors,
    zones: visual.zones,
    // The same near-black heuristic used in referenceDirector.
    nearBlack: visual.coverage < 0.001 && visual.level < 0.008 && visual.peak < 0.08,
  };
}

/**
 * Compare matching sRGB crops at the same show instant. All measurements
 * describe encoded screen pixels composited over black, never fixture output.
 * Reference studies and rehearsals share palette, luma and composition math.
 *
 * Coverage uses max RGB >= 46, bright uses luma >= 80%, clipped counts any
 * channel at 255 (including saturated colors). Center uses weighted pixel
 * centers from the top left, width is horizontal spread. Colors are primary,
 * secondary and highlight. Zones run left to right across thirds of the screen.
 * Signed deltas are after minus before in percentage points. Changed pixels
 * differ by >= 8 in any channel. Mean absolute RGB error uses all components
 * on the 0–255 scale, including differences below the changed-pixel threshold.
 */
export function frameEvidence(before: ImageData, after: ImageData) {
  const { width, height } = before;
  if (width !== after.width || height !== after.height)
    throw Error('Compare frames with the same width and height.');
  for (const frame of [before, after])
    if (!(frame.data instanceof Uint8ClampedArray) || (frame.colorSpace && frame.colorSpace !== 'srgb'))
      throw Error('Use 8-bit sRGB frames for rehearsal comparison.');
  const a = before.data, b = after.data;
  const left = describe(before, measure(a, width, height));
  const right = describe(after, measure(b, width, height));
  let changedPixels = 0, sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const alphaA = a[i + 3], alphaB = b[i + 3];
    const r = Math.abs(a[i] * alphaA - b[i] * alphaB);
    const g = Math.abs(a[i + 1] * alphaA - b[i + 1] * alphaB);
    const blue = Math.abs(a[i + 2] * alphaA - b[i + 2] * alphaB);
    if (Math.max(r, g, blue) >= 8 * 255) changedPixels++;
    sum += r + g + blue;
  }
  const pixels = width * height;
  const points = (from: number, to: number) => Math.round((to - from) * 1e6) / 1e6 || 0;
  return {
    before: left, after: right,
    delta: {
      changedPixels,
      changedPct: pct(changedPixels / pixels),
      meanAbsRGB: Math.round((sum / (3 * pixels * 255)) * 1e6) / 1e6,
      lumaPoints: points(left.lumaPct, right.lumaPct),
      coveragePoints: points(left.coveragePct, right.coveragePct),
      brightPoints: points(left.brightPct, right.brightPct),
      clippedPoints: points(left.clippedPct, right.clippedPct),
      centerShiftPct: left.centerPct && right.centerPct ? {
        x: points(left.centerPct.x, right.centerPct.x),
        y: points(left.centerPct.y, right.centerPct.y),
      } : null,
    },
  };
}

export type FrameEvidence = ReturnType<typeof frameEvidence>;
