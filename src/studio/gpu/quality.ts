import { clamp } from '../model';
export const modes = {
  auto: 'Adaptive · 60 fps',
  low: 'Performance',
  high: 'High',
  cinema: 'Cinema',
  canvas: 'Canvas 2D',
};
export type Quality = keyof typeof modes;
export interface Settings {
  quality: Quality;
  exposure: number;
  room: number;
  bloom: number;
  haze: number;
  reflection: number;
}
export const defaults: Settings = {
  quality: 'auto',
  exposure: 0,
  room: 1,
  bloom: 0.5,
  haze: 0.64,
  reflection: 0.52,
};
const storageKey = 'open-ambilight-visualizer-v1';
export function preferences(): Settings {
  const result = { ...defaults };
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (typeof v.quality === 'string' && Object.hasOwn(modes, v.quality)) result.quality = v.quality;
    for (const k of ['bloom', 'exposure', 'haze', 'reflection', 'room'] as const)
      if (Number.isFinite(v[k])) result[k] = k === 'exposure' ? clamp(v[k], -2, 2) : clamp(v[k]);
  } catch {
    /* private browsing */
  }
  return result;
}
export function remember(settings: Settings) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    /* session only */
  }
}

// Bound pixel traffic on high-DPI screens independently of the physical patch.
// Only visual sampling changes, never fixture positions, colors or output.
export const tiers = [
  { label: 'Performance', pixels: 455000, dpr: 1, light: 0.5, steps: 0, samples: 1 },
  { label: 'Balanced', pixels: 800000, dpr: 1.2, light: 0.58, steps: 8, samples: 2 },
  { label: 'High', pixels: 1260000, dpr: 1.55, light: 0.66, steps: 12, samples: 3 },
  { label: 'Cinema', pixels: 2400000, dpr: 2, light: 0.85, steps: 18, samples: 4 },
];
export function resolution(width: number, height: number, ratio: number, tier: number, maxDimension = 4096) {
  const quality = tiers[tier];
  const scale = Math.min(
    ratio,
    quality.dpr,
    Math.sqrt(quality.pixels / (width * height)),
    maxDimension / Math.max(width, height),
  );
  const w = Math.max(1, Math.floor(width * scale)),
    h = Math.max(1, Math.floor(height * scale));
  return {
    w,
    h,
    lw: Math.max(1, Math.round(w * quality.light)),
    lh: Math.max(1, Math.round(h * quality.light)),
  };
}
// Budget the number of potential beam intersections separately from scene
// detail. Plan for the whole patch so a dark breakdown cannot cause a huge
// burst of pixel work when every head opens at the drop.
export function rayBudget(lw: number, lh: number, tier: number, lamps: number, adaptive: boolean) {
  const samples = tiers[tier].samples;
  if (!adaptive || lamps <= 64) return { lw, lh, samples };
  const area = ([114000, 155000, 215000, 340000][tier] * 192) / lamps;
  const scale = Math.min(1, Math.sqrt(Math.max(84000, area) / (lw * lh)));
  return {
    lw: Math.max(1, Math.round(lw * scale)),
    lh: Math.max(1, Math.round(lh * scale)),
    samples: lamps >= 128 ? Math.max(1, samples - 1) : samples,
  };
}
// Use sustained frame intervals, not the CPU time needed to submit a WebGL draw.
// Ignore suspension and avoid oscillating around 59.94 Hz displays.
export class AdaptiveQuality {
  tier = 2;
  private stamp = 0;
  private elapsed = 0;
  private late = 0;
  private missed = 0;
  private severe = 0;
  private frames = 0;
  private fast = 0;
  private cooldown = 0;
  private retryDelay = 8;
  private settleUntil = 0;
  private previous: Quality = 'auto';
  reset() {
    this.stamp = this.elapsed = this.late = this.missed = this.severe = this.frames = this.fast = 0;
    this.cooldown = 0;
    this.retryDelay = 8;
    this.settleUntil = 0;
    this.tier = 2;
  }
  sample(now: number, mode: Quality) {
    if (this.previous !== mode) {
      this.previous = mode;
      this.reset();
    }
    if (mode !== 'auto') return (this.tier = mode === 'cinema' ? 3 : mode === 'high' ? 2 : 0);
    if (!now) {
      this.stamp = 0;
      return this.tier;
    }
    const dt = this.stamp ? now - this.stamp : 0;
    this.stamp = now;
    if (now < this.settleUntil || dt > 220 || dt < 2) return this.tier;
    this.elapsed += dt;
    this.frames++;
    if (dt > 17) this.missed++;
    if (dt > 20) this.late++;
    if (dt > 32) this.severe++;
    // A sudden lighting hit can double the frame time. Respond before a
    // complete averaging window if several frames miss by a whole refresh.
    if (this.elapsed >= 900 || this.severe >= 3) {
      const previous = this.tier;
      const mean = this.elapsed / this.frames;
      // Keep repeated small misses visible even on a 120+ Hz display where the
      // mean can be very low. Leave room for fractional-refresh timestamps.
      const uneven = this.missed >= 4 && this.missed > this.frames * 0.05;
      if (uneven || this.severe >= 3 || mean > 17.05 || (this.late >= 3 && this.late > this.frames * 0.025)) {
        if (this.tier > 0) {
          this.tier--;
          this.cooldown = this.retryDelay;
          this.retryDelay = Math.min(60, this.retryDelay * 2);
        }
        this.fast = 0;
      } else if (this.cooldown > 0) {
        this.cooldown--;
      } else if ((mean < 13.8 || (this.tier < 2 && mean < 16.87)) && this.late <= 1 && this.missed <= 2) {
        // Recover from transient load on refresh-limited displays. Cinema
        // needs measured headroom. Delay repeat upgrades on weaker devices.
        if (++this.fast >= 4) {
          this.tier = Math.min(3, this.tier + 1);
          this.fast = 0;
        }
      } else this.fast = 0;
      // Exclude the render-target reallocation that follows a tier change.
      if (this.tier !== previous) this.settleUntil = now + 180;
      this.elapsed = this.frames = this.late = this.missed = this.severe = 0;
    }
    return this.tier;
  }
}
export function statistics(intervals: number[]) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const sum = intervals.reduce((a, b) => a + b, 0);
  const percentile = (p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
  return {
    fps: sum ? (1000 * intervals.length) / sum : 0,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    worst: percentile(1),
    overBudget: intervals.filter((t) => t > 16.8).length,
    late: intervals.filter((t) => t > 20).length,
    frames: intervals.length,
  };
}
