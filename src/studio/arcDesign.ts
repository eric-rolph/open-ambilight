import type { ArcLook, ArcShape, ArcPalette } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import type { Moment, Scene } from './songScan';

export const arcStyles = {
  festival: 'Festival',
  noir: 'Midnight',
  spectrum: 'Full spectrum',
  intimate: 'Acoustic',
  pulse: 'After hours',
  tide: 'Tidal',
};
export type ArcStyle = keyof typeof arcStyles;
export type Part = Scene | 'other';
export type Dimension = 'level' | 'motion' | 'width';
export const dimensions: Record<Dimension, string> = { level: 'Light', motion: 'Motion', width: 'Width' };
export const percent = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
const stories: Record<ArcStyle, ArcPalette[]> = {
  festival: ['glacier', 'orchid', 'rose', 'ember', 'citrus', 'moon', 'gold', 'rainbow'],
  noir: ['moon', 'ultraviolet', 'glacier', 'orchid', 'moon', 'jade', 'rose', 'gold'],
  spectrum: ['orchid', 'jade', 'rose', 'citrus', 'rainbow', 'lagoon', 'prism', 'rainbow'],
  intimate: ['ember', 'rose', 'gold', 'moon', 'ember', 'orchid', 'citrus', 'gold'],
  pulse: ['ultraviolet', 'jade', 'glacier', 'rose', 'citrus', 'moon', 'ember', 'prism'],
  tide: ['lagoon', 'jade', 'glacier', 'moon', 'orchid', 'ultraviolet', 'citrus', 'gold'],
};

type Signals = Pick<ArcEvidence, 'energy' | 'bass' | 'tone' | 'air' | 'attacks' | 'rise' | 'repeat'>;
type Context = {
  scene: Part;
  index: number;
  total: number;
  beatLength: number;
  visit: number;
  lastPeak: boolean;
  reprise?: ArcPalette;
};
// Separate the energy of a cue from the hit that starts it. A sparse breakdown
// should leave space even when a sustained vocal keeps RMS high.
export function paintArc(style: ArcStyle, e: Signals, ctx: Context): ArcLook {
  const { scene: s, index, total, beatLength, visit, lastPeak, reprise } = ctx;
  const ink = stories[style],
    turn = visit % 2;
  const hit = s === 'drop' || s === 'finale',
    hush = s === 'suspense',
    soft = s === 'intro' || s === 'outro' || s === 'breakdown';
  const airy = e.air > e.bass + 16,
    tonal = e.tone > e.attacks + 14;
  const force = style === 'pulse' || style === 'festival' || style === 'spectrum',
    quiet = style === 'intimate' || style === 'noir';
  const energy = 0.54 * e.energy + 0.23 * e.bass + 0.14 * e.attacks + 0.09 * e.air;
  let level = 47 + energy * 0.52,
    motion = 19 + e.attacks * 0.5 + e.energy * 0.24 + e.bass * 0.18,
    width = 38 + e.energy * 0.42 + e.air * 0.19;
  let shape: ArcShape = 'steady',
    n = 1,
    reason = '';
  if (hit) {
    const peak = lastPeak || s === 'finale';
    n = peak ? 7 : turn ? 6 : 4;
    level = peak ? 100 : 90 + energy * 0.09;
    motion = (peak ? 83 : 70) + 0.14 * energy + 0.16 * e.attacks;
    width = peak ? 100 : 84 + 0.16 * e.bass;
    shape = beatLength < 1 ? 'steady' : peak || e.bass > e.air ? 'strike' : turn ? 'steady' : 'echo';
    reason = peak
      ? 'Open the full picture for the final return.'
      : turn
        ? 'Answer the first impact in a second color.'
        : 'Let the bass bring the room back at once.';
  } else if (hush) {
    n = 3;
    level = 13 + 0.18 * e.energy;
    motion = 4;
    width = 15;
    shape = beatLength > 0.4 ? 'fall' : 'steady';
    reason = 'Withdraw before the next entrance.';
  } else if (s === 'build') {
    n = turn ? 2 : 3;
    level = 74 + 0.19 * energy;
    motion = 64 + 0.35 * e.attacks;
    width = turn ? 45 : 60;
    shape = 'rise';
    reason =
      e.rise > 12
        ? 'Follow the growing attack and hold back the widest beams.'
        : 'Gather the rig into a tighter rising figure.';
  } else if (soft) {
    n = s === 'breakdown' ? 5 : 0;
    level = (s === 'breakdown' ? 47 : 52) + 0.27 * e.energy;
    motion = 14 + 0.25 * e.attacks;
    width = (tonal ? 68 : 42) + 0.18 * e.air;
    shape = s === 'outro' ? 'fall' : s === 'intro' ? 'rise' : tonal ? 'breathe' : 'swell';
    reason =
      s === 'outro'
        ? 'Return to the opening color and let it recede.'
        : s === 'intro'
          ? 'Introduce the first color without revealing the whole rig.'
          : 'Leave space for the exposed melodic line.';
  } else {
    n = airy ? 2 : e.bass > e.air + 25 ? 1 : 1 + (visit % 3);
    shape =
      e.rise > 30
        ? 'rise'
        : e.rise < -30
          ? 'fall'
          : tonal
            ? 'breathe'
            : e.attacks > 56
              ? turn
                ? 'strike'
                : 'echo'
              : 'swell';
    if (s === 'other') {
      const horizon = total === 1 ? 1 : index / (total - 1);
      level *= 0.7 + 0.3 * horizon;
      n = energy > 72 && horizon > 0.65 ? 7 : n;
    }
    reason = tonal
      ? 'Carry the sustained notes with a slower movement.'
      : airy
        ? 'Answer the upper percussion with a brighter edge.'
        : 'Pass the rhythm from one color family to the next.';
  }
  if (style === 'noir') {
    level *= hit ? 1 : 0.74;
    width *= hit ? 0.92 : 0.68;
    motion *= 0.72;
  }
  if (style === 'intimate') {
    motion *= 0.36;
    level *= 0.82;
    width *= 0.78;
    if (shape === 'strike' || shape === 'echo') shape = 'swell';
  }
  if (style === 'tide') {
    motion *= 0.73;
    if (!hit && !hush && s !== 'build' && s !== 'outro') shape = tonal ? 'breathe' : 'swell';
  }
  if (style === 'pulse' && !soft && !hush) {
    motion += 10;
    if (!hit && e.attacks > 40 && s !== 'build') shape = 'echo';
  }
  if (beatLength < 0.55) shape = 'steady';
  let palette = ink[n];
  if (
    reprise &&
    reprise !== 'source' &&
    !hush &&
    !lastPeak &&
    s !== 'finale' &&
    s !== 'outro' &&
    s !== 'build'
  ) {
    palette = reprise;
    width += quiet ? 8 : 15;
    motion += force ? 12 : -7;
    reason = 'Recall cue ' + ((e.repeat ?? 0) + 1) + ' in the same colors with a wider frame.';
  }
  if (e.energy === 0 && e.attacks === 0 && e.bass === 0 && e.air === 0) {
    level = 0;
    motion = 0;
    shape = 'steady';
    reason = 'Leave the measured silence dark.';
  }
  return { level: percent(level), motion: percent(motion), width: percent(width), palette, shape, reason };
}

/** On first listen, let the Director keep its model/harmony colors and
 * movement. The editable performance layer adds contrast and articulation. */
export function performMoment(m: Moment, repeat: number, length: number, contrast: number): ArcLook {
  const energy = percent(m.energy * 100),
    bass = percent(m.bass * 100),
    air = percent(m.brightness * 100);
  const look = paintArc(
    'festival',
    { energy, bass, air, tone: 100 - air, attacks: percent((bass + air) * 0.5), rise: 0 },
    {
      scene: m.scene,
      index: repeat,
      total: repeat + 1,
      beatLength: length,
      visit: repeat,
      lastPeak: m.scene === 'finale',
    },
  );
  const trim = (value: number) => percent(100 - (100 - value) * contrast * 0.55);
  return {
    ...look,
    level: trim(look.level),
    motion: trim(look.motion),
    width: trim(look.width),
    shape: contrast < 0.1 ? 'steady' : look.shape,
    palette: 'source',
  };
}
