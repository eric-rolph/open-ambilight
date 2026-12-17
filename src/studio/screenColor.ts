/**
 * A signed comparison of rendered sRGB colors. Warmth projects chromatic
 * pixels onto an orange to blue axis in Oklab. It's an artistic convention,
 * independent of lamp color temperature and the camera white balance.
 */
type Confidence = 'high' | 'medium' | 'low' | 'none';

export type ScreenColor = {
  hue: string;
  hex: string;
  tone: 'warm' | 'cool' | 'neutral' | 'mixed' | 'unknown';
  /** -100 blue, +100 orange. Observe confidence before using this score. */
  warmth: number;
  /** 0..100, energy-weighted display chroma over the lit region. */
  colorfulness: number;
  /** Percentage of the whole image supporting a chromatic reading. */
  coveragePct: number;
  confidence: Confidence;
  colorfulnessConfidence: Confidence;
  reason: string;
};

export type ColorChange = {
  direction: 'warmer' | 'cooler' | 'similar' | 'uncertain';
  colorfulnessDirection: 'richer' | 'softer' | 'similar' | 'uncertain';
  warmthPoints: number;
  colorfulnessPoints: number;
  confidence: Confidence;
  colorfulnessConfidence: Confidence;
  reason: string;
};

const round = (n: number) => Math.round(n * 100) / 100 || 0;
const hex = (r: number, g: number, b: number) =>
  '#' + [r,g,b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
const linear = (u: number) => u <= .04045 ? u / 12.92 : ((u + .055) / 1.055) ** 2.4;
const warmA = Math.cos(52 * Math.PI / 180), warmB = Math.sin(52 * Math.PI / 180);

function hueName(a: number, b: number) {
  const h = (Math.atan2(b,a) * 180 / Math.PI + 360) % 360;
  if (h >= 12 && h < 42) return 'red';
  if (h < 12) return 'pink';
  if (h < 66) return 'orange';
  if (h < 91) return 'amber';
  if (h < 119) return 'yellow';
  if (h < 160) return 'green';
  if (h < 186) return 'teal';
  if (h < 221) return 'cyan';
  if (h < 275) return 'blue';
  if (h < 307) return 'violet';
  if (h < 340) return 'magenta';
  return 'pink';
}

export function validateScreen(image: ImageData) {
  const { data, width, height } = image;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
      data.length !== 4 * width * height)
    throw Error('Use a complete RGBA image with positive integer dimensions.');
  if (!(data instanceof Uint8ClampedArray) || (image.colorSpace && image.colorSpace !== 'srgb'))
    throw Error('Use 8-bit sRGB frames for rehearsal comparison.');
}

/** Share the existing bright/clipping pass. A fixed 4-bit RGB histogram
 * gives exact support and retains the actual mean channels per bin. Only
 * occupied bins need a perceptual transform, never the full image. */
export function screenStats(image: ImageData) {
  validateScreen(image);
  const { data, width, height } = image;
  const pixels = width * height;
  const bins = new Float64Array(4096 * 4);
  let bright = 0, clipped = 0, blown = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i+1], b = data[i+2], alpha = data[i+3];
    // Integer weights preserve the existing display-luma boundary at 204.
    if ((2126*r + 7152*g + 722*b) * alpha >= 204 * 10000 * 255) bright++;
    const peak = Math.max(r,g,b);
    if (alpha === 255 && peak === 255) clipped++;
    if (peak * alpha < 46 * 255) continue;
    // A saturated primary is meaningful. A white flash can erase chroma.
    if (Math.min(r,g,b) * alpha >= 250 * 255) blown += 255 * 255;
    if (alpha === 255) {
      const j = ((r & 240) << 6) | ((g & 240) << 2) | ((b & 240) >> 2);
      bins[j]++; bins[j+1] += r; bins[j+2] += g; bins[j+3] += b;
    } else {
      const x = r * alpha / 255, y = g * alpha / 255, z = b * alpha / 255;
      const j = ((x & 240) << 6) | ((y & 240) << 2) | ((z & 240) >> 2);
      bins[j]++; bins[j+1] += x; bins[j+2] += y; bins[j+3] += z;
    }
  }
  return { bright, clipped, color: summarize(bins, pixels, blown) };
}

function summarize(bins: Float64Array, pixels: number, blown: number): ScreenColor {
  let energy = 0, available = 0, colorful = 0, support = 0, lit = 0, chromatic = 0;
  let da = 0, db = 0, weight = 0, positive = 0, negative = 0;
  let sr = 0, sg = 0, sb = 0, gray = 0;
  for (let j = 0; j < bins.length; j += 4) {
    const n = bins[j];
    if (!n) continue;
    const r = bins[j+1]/n, g = bins[j+2]/n, b = bins[j+3]/n;
    const R = linear(r/255), G = linear(g/255), B = linear(b/255);
    // Oklab matrices by Björn Ottosson, https://bottosson.github.io/posts/oklab/
    const l = Math.cbrt(.4122214708*R + .5363325363*G + .0514459929*B);
    const m = Math.cbrt(.2119034982*R + .6806995451*G + .1073969566*B);
    const s = Math.cbrt(.0883024619*R + .2817188376*G + .6299787005*B);
    const a = 1.9779984951*l - 2.428592205*m + .4505937099*s;
    const t = .0259040371*l + .7827717662*m - .808675766*s;
    const c = Math.sqrt(a*a + t*t);
    const peak = Math.max(r,g,b), power = n * peak * peak;
    // Strongest-channel weighting retains saturated blues and thin RGB bars.
    // A clipped white pixel has full energy, but gives no direction.
    energy += power;
    gray += power * (r+g+b)/3;
    lit += n;
    colorful += power * c;
    const mass = n * Math.min(peak*peak, 120*120);
    available += mass;
    if (c < .02) continue;
    support += power;
    chromatic += n;
    // The center of an LED screen or a clipped highlight can be much
    // brighter than the surrounding wash. Let brightness influence the
    // vote up to midtones, and let equally strong opposing RGB bars cancel.
    const vote = mass * Math.min(1, (c-.015)/.03);
    weight += vote;
    sr += vote*r; sg += vote*g; sb += vote*b;
    da += vote * a/c;
    db += vote * t/c;
    const projection = (a*warmA + t*warmB)/c;
    if (projection > .3) positive += vote;
    if (projection < -.3) negative += vote;
  }

  const minimum = Math.max(4, Math.ceil(pixels * .0005));
  const small = lit < minimum;
  const dim = energy < lit * 56 * 56;
  const flash = blown >= energy * .8;
  const weakColor = chromatic < minimum || support < energy * .03 || weight < available * .015;
  const split = Math.min(positive, negative) > weight * .35;
  const agreement = weight > 0 ? Math.sqrt(da*da + db*db)/weight : 0;
  const mixed = split || agreement < .45;
  const direction = weight ? (da*warmA + db*warmB)/weight : 0;
  const warmth = round(100 * direction);
  const neutral = energy ? gray / energy : 0;
  const colorfulnessConfidence: Confidence = !lit ? 'none' : small || dim || flash ? 'low' :
    lit < pixels * .015 || blown >= energy * .35 ? 'medium' : 'high';
  const confidence: Confidence = !weight || !lit ? 'none' :
    colorfulnessConfidence === 'low' || weakColor || mixed ? 'low' :
    colorfulnessConfidence === 'medium' || agreement < .75 || weight < available * .2 ? 'medium' : 'high';
  return {
    hue: !lit ? 'black' : !weight ? 'gray' : mixed ? 'mixed' : hueName(da,db),
    hex: weight ? hex(sr/weight,sg/weight,sb/weight) : hex(neutral,neutral,neutral),
    tone: !lit || small || dim || flash ? 'unknown' : !weight || weakColor ? 'neutral' : mixed ? 'mixed' :
      warmth > 16 ? 'warm' : warmth < -16 ? 'cool' : 'neutral',
    warmth, colorfulness: energy ? round(Math.min(100, colorful / energy * 320)) : 0,
    coveragePct: round(100 * chromatic / pixels), confidence, colorfulnessConfidence,
    reason: !lit ? 'No visible light' : small ? 'Too few lit pixels' : dim ? 'Too dim' : flash ? 'White clipping' :
      !weight || weakColor ? 'Little chroma' : mixed ? 'Opposing hues' :
      confidence === 'medium' ? 'Partial color support' : 'Consistent hue',
  };
}

export function measureScreenColor(image: ImageData): ScreenColor {
  return screenStats(image).color;
}

function weaker(a: Confidence, b: Confidence): Confidence {
  const scale = ['none','low','medium','high'];
  return scale.indexOf(a) < scale.indexOf(b) ? a : b;
}

export function compareScreenColor(before: ScreenColor, after: ScreenColor): ColorChange {
  const confidence = weaker(before.confidence, after.confidence);
  const colorfulnessConfidence = weaker(before.colorfulnessConfidence, after.colorfulnessConfidence);
  const warmthPoints = round(after.warmth - before.warmth);
  const colorfulnessPoints = round(after.colorfulness - before.colorfulness);
  const direction = confidence === 'low' || confidence === 'none' ? 'uncertain' :
    warmthPoints >= 8 ? 'warmer' : warmthPoints <= -8 ? 'cooler' : 'similar';
  const colorfulnessDirection = colorfulnessConfidence === 'low' || colorfulnessConfidence === 'none' ? 'uncertain' :
    colorfulnessPoints >= 5 ? 'richer' : colorfulnessPoints <= -5 ? 'softer' : 'similar';
  return {
    direction, warmthPoints, colorfulnessPoints, confidence, colorfulnessDirection, colorfulnessConfidence,
    reason: direction === 'uncertain' ? (before.confidence === confidence ? before : after).reason :
      direction === 'similar' ? 'Similar warmth' : 'B is ' + direction + ' than A',
  };
}
