import { PainterMotion, PcTelemetrySnapshot, PomodoroConfig, RGB } from '../types';
import { clamp01, hexToRgb, hsvToRgb } from './math';

/**
 * Render Interactive Per-LED Pixel Painter artwork with optional live motion
 * (static, scroll, breathe, twinkle, mirror bounce).
 */
export function renderPainterFrame(
  hexPixels: readonly string[],
  numLeds: number,
  motion: PainterMotion,
  speed: number,
  t: number
): RGB[] {
  const n = Math.max(1, numLeds);
  const base: RGB[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const hex = i < hexPixels.length ? hexPixels[i] : '#000000';
    base[i] = hexToRgb(hex || '#000000');
  }

  if (motion === 'static') return base;

  const spd = Math.max(0.1, speed || 1.0);
  const out: RGB[] = new Array(n);

  if (motion === 'scroll') {
    const shift = ((t * 14 * spd) % n + n) % n;
    const lo = Math.floor(shift);
    const frac = shift - lo;
    for (let i = 0; i < n; i++) {
      const a = base[(i - lo + n) % n];
      const b = base[(i - lo - 1 + n * 2) % n];
      out[i] = [
        a[0] * (1 - frac) + b[0] * frac,
        a[1] * (1 - frac) + b[1] * frac,
        a[2] * (1 - frac) + b[2] * frac,
      ];
    }
    return out;
  }

  if (motion === 'breathe') {
    const pulse = 0.22 + 0.78 * (0.5 + 0.5 * Math.sin(t * 2.0 * spd));
    for (let i = 0; i < n; i++) {
      out[i] = [base[i][0] * pulse, base[i][1] * pulse, base[i][2] * pulse];
    }
    return out;
  }

  if (motion === 'twinkle') {
    for (let i = 0; i < n; i++) {
      const phase = ((i * 2.39996) % (Math.PI * 2));
      const tw = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * (2.5 + (i % 5) * 0.4) * spd + phase));
      out[i] = [base[i][0] * tw, base[i][1] * tw, base[i][2] * tw];
    }
    return out;
  }

  // mirror bounce
  const half = Math.max(1, Math.floor(n / 2));
  const shift = Math.floor(Math.abs(Math.sin(t * 0.9 * spd)) * half);
  for (let i = 0; i < n; i++) {
    const dist = i < half ? i : n - 1 - i;
    const src = base[(dist + shift) % n];
    out[i] = [src[0], src[1], src[2]];
  }
  return out;
}

/**
 * Thermal color ramp: Cool Cyan (<=40°C / 0%) -> Emerald (55°C / 40%) -> Warm Amber (72°C / 70%) -> Crimson (88°C+ / 95%+).
 */
function thermalColor(ratio: number): RGB {
  const r = clamp01(ratio);
  // Hue from 0.54 (ice cyan) down to 0.0 (crimson red)
  const hue = 0.54 * (1 - r);
  return hsvToRgb(hue, 0.95, 0.95);
}

/**
 * Render PC Hardware Telemetry across the strips:
 *  - First `cpuStripCount` segments visualize CPU Load % (cool -> warm meter bar)
 *  - Remaining segments visualize GPU Temperature °C + GPU Load % thermal pulse!
 */
export function renderTelemetryFrame(
  numLeds: number,
  telemetry: PcTelemetrySnapshot,
  t: number,
  totalSegments = 5,
  cpuSegments = 2
): RGB[] {
  const n = Math.max(1, numLeds);
  const segs = Math.max(1, totalSegments);
  const cpuSegs = Math.max(1, Math.min(segs - (segs > 1 ? 1 : 0), cpuSegments));
  const splitIdx = Math.floor((n * cpuSegs) / segs);

  const cpuRatio = clamp01(telemetry.cpuLoad / 100);
  const gpuTempRatio = clamp01((telemetry.gpuTemp - 32) / 55); // 32°C idle -> 87°C hot
  const gpuLoadRatio = clamp01(telemetry.gpuLoad / 100);

  const cpuCol = thermalColor(cpuRatio);
  const gpuCol = thermalColor(Math.max(gpuTempRatio, gpuLoadRatio * 0.85));

  const out: RGB[] = new Array(n);

  // CPU Section (0 .. splitIdx-1)
  const cpuLen = Math.max(1, splitIdx);
  const cpuFill = Math.max(1, cpuRatio * cpuLen);
  for (let i = 0; i < splitIdx; i++) {
    const pulse = 0.82 + 0.18 * Math.sin(t * (1.8 + cpuRatio * 4.0) - i * 0.2);
    if (i < cpuFill) {
      out[i] = [cpuCol[0] * pulse, cpuCol[1] * pulse, cpuCol[2] * pulse];
    } else {
      // Soft ambient backdrop so unlit portion still glows subtly with current thermal hue
      out[i] = [cpuCol[0] * 0.12, cpuCol[1] * 0.12, cpuCol[2] * 0.12];
    }
  }

  // GPU Section (splitIdx .. n-1)
  const gpuLen = Math.max(1, n - splitIdx);
  const gpuFill = Math.max(1, Math.max(gpuLoadRatio, gpuTempRatio * 0.6) * gpuLen);
  for (let i = splitIdx; i < n; i++) {
    const localIdx = i - splitIdx;
    const pulse = 0.82 + 0.18 * Math.sin(t * (1.6 + gpuTempRatio * 4.5) - localIdx * 0.18);
    if (localIdx < gpuFill) {
      out[i] = [gpuCol[0] * pulse, gpuCol[1] * pulse, gpuCol[2] * pulse];
    } else {
      out[i] = [gpuCol[0] * 0.14, gpuCol[1] * 0.14, gpuCol[2] * 0.14];
    }
  }

  return out;
}

/**
 * Render Pomodoro Focus / Break ambient bar with subtle peripheral progress indicator.
 */
export function renderPomodoroFrame(
  numLeds: number,
  phase: 'work' | 'break',
  progressRatio: number, // 0..1 elapsed
  config: PomodoroConfig,
  t: number
): RGB[] {
  const n = Math.max(1, numLeds);
  const out: RGB[] = new Array(n);
  const p = clamp01(progressRatio);
  const baseCol = hexToRgb(phase === 'work' ? config.workColor : config.breakColor);

  if (phase === 'break') {
    // Refreshing serene breathing wave during break
    const breath = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.1));
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) : 0;
      const ripple = 0.82 + 0.18 * Math.sin(u * 6.0 - t * 0.8);
      out[i] = [
        clamp01(baseCol[0] * breath * ripple),
        clamp01(baseCol[1] * breath * ripple),
        clamp01(baseCol[2] * breath * ripple),
      ];
    }
    return out;
  }

  // Focus phase: calm progress bar with soft glowing leading bead
  const headPos = (1 - p) * (n - 1); // counts down smoothly
  for (let i = 0; i < n; i++) {
    const dist = Math.abs(i - headPos);
    const bead = Math.exp(-Math.pow(dist / 2.2, 2));
    const shimmer = 0.92 + 0.08 * Math.sin(t * 0.7 + i * 0.12);
    if (i <= headPos) {
      out[i] = [
        clamp01(baseCol[0] * 0.55 * shimmer + bead * 0.5),
        clamp01(baseCol[1] * 0.55 * shimmer + bead * 0.5),
        clamp01(baseCol[2] * 0.55 * shimmer + bead * 0.5),
      ];
    } else {
      // Completed portion fades softly into warm restful dim ambient
      out[i] = [baseCol[0] * 0.08 + bead * 0.4, baseCol[1] * 0.08 + bead * 0.4, baseCol[2] * 0.08 + bead * 0.4];
    }
  }
  return out;
}
