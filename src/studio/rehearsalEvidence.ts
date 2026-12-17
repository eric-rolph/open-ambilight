import { screenStats, compareScreenColor, validateScreen } from './screenColor';
import { measure, type Visual } from './referenceMetrics';

const pct = (ratio: number) => Math.round(ratio * 1e8) / 1e6 || 0;

// Same near-black heuristic as referenceDirector.
const nearBlack = (coverage: number, level: number, peak: number) =>
  coverage < .001 && level < .008 && peak < .08;

function describe(image: ImageData, visual: Visual) {
  const { bright, clipped, color } = screenStats(image);
  const pixels = image.width * image.height;
  return {
    color,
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
    nearBlack: nearBlack(visual.coverage, visual.level, visual.peak),
  };
}

function checkPair(before: ImageData, after: ImageData) {
  const { width, height } = before;
  if (width !== after.width || height !== after.height)
    throw Error('Compare frames with the same width and height.');
  validateScreen(before);
  validateScreen(after);
}

function differences(before: ImageData, after: ImageData) {
  const a = before.data, b = after.data;
  let changedPixels = 0, sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const alphaA = a[i + 3], alphaB = b[i + 3];
    const r = Math.abs(a[i] * alphaA - b[i] * alphaB);
    const g = Math.abs(a[i + 1] * alphaA - b[i + 1] * alphaB);
    const blue = Math.abs(a[i + 2] * alphaA - b[i + 2] * alphaB);
    if (Math.max(r, g, blue) >= 8 * 255) changedPixels++;
    sum += r + g + blue;
  }
  const pixels = before.width * before.height;
  return {
    changedPixels,
    changedPct: pct(changedPixels / pixels),
    meanAbsRGB: Math.round((sum / (3 * pixels * 255)) * 1e6) / 1e6,
  };
}

// Brightness fitting can draw 54 pairs per cue. Skip the palette,
// orientation and color histograms. Keep the exact compositing order and
// BT.709 display weights used by referenceMetrics.measure.
function luma(image: ImageData) {
  const { data, width, height } = image;
  const pixels = width * height;
  let sum = 0, lit = 0, peak = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i+3] / 255;
    const r = data[i] * alpha, g = data[i+1] * alpha, b = data[i+2] * alpha;
    const level = (.2126 * r + .7152 * g + .0722 * b) / 255;
    peak = Math.max(peak, level);
    if (Math.max(r,g,b) >= 46) lit++;
    sum += level;
  }
  const mean = sum / pixels;
  return { lumaPct: pct(mean), nearBlack: nearBlack(lit / pixels, mean, peak) };
}

export function lumaEvidence(before: ImageData, after: ImageData) {
  checkPair(before, after);
  return { before: luma(before), after: luma(after), delta: differences(before, after) };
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
  checkPair(before, after);
  const { width, height } = before;
  const left = describe(before, measure(before.data, width, height));
  const right = describe(after, measure(after.data, width, height));
  const points = (from: number, to: number) => Math.round((to - from) * 1e6) / 1e6 || 0;
  return {
    before: left, after: right,
    delta: {
      color: compareScreenColor(left.color, right.color),
      ...differences(before, after),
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
