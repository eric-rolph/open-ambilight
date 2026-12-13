import { AlertOverlay, ColorGradingConfig, RGB } from '../types';
import { clamp01, hexToRgb, hsvToRgb } from '../engine/math';

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  const v = max;

  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return [h, s, v];
}

/**
 * Apply global post-processing stack:
 *  1) Hue Shift (-180..+180 deg)
 *  2) Saturation / Pastel scaling (0..1.5)
 *  3) Beat-Reactive brightness modulation (when beatBoost > 0)
 *  4) Temporal Motion Blending / EMA smoothing (0..0.85)
 */
export function applyPostProcessing(
  pixels: readonly RGB[],
  prevFrame: RGB[] | null,
  grading: ColorGradingConfig,
  beatBoost = 0
): RGB[] {
  const n = pixels.length;
  const hueNorm = ((grading.hueShift || 0) / 360 + 1) % 1;
  const satScale = Math.max(0, Math.min(1.5, grading.saturation ?? 1.0));
  const smooth = Math.max(0, Math.min(0.88, grading.temporalSmoothing ?? 0));
  const needsColorGrade = Math.abs(grading.hueShift || 0) > 0.5 || Math.abs(satScale - 1.0) > 0.01;
  const beatMul = beatBoost > 0 ? 0.65 + 0.65 * clamp01(beatBoost) : 1.0;

  const canBlend = smooth > 0.005 && prevFrame !== null && prevFrame.length === n;
  const alpha = 1.0 - smooth;

  if (!needsColorGrade && beatBoost <= 0 && !canBlend) {
    return pixels.map((p) => [p[0], p[1], p[2]] as RGB);
  }

  const out: RGB[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let [r, g, b] = pixels[i];

    if (needsColorGrade) {
      const [h, s, v] = rgbToHsv(r, g, b);
      const nh = (h + hueNorm) % 1;
      const ns = clamp01(s * satScale);
      [r, g, b] = hsvToRgb(nh, ns, v);
    }

    if (beatMul !== 1.0) {
      r = clamp01(r * beatMul);
      g = clamp01(g * beatMul);
      b = clamp01(b * beatMul);
    }

    if (canBlend && prevFrame) {
      const prev = prevFrame[i];
      r = prev[0] + (r - prev[0]) * alpha;
      g = prev[1] + (g - prev[1]) * alpha;
      b = prev[2] + (b - prev[2]) * alpha;
    }

    out[i] = [r, g, b];
  }
  return out;
}

/**
 * Blend a temporary notification / webhook / Pomodoro alert pulse seamlessly over any active scene.
 */
export function applyAlertOverlay(pixels: RGB[], alert: AlertOverlay | null, nowMs: number): RGB[] {
  if (!alert) return pixels;
  const elapsed = nowMs - alert.startedAtMs;
  if (elapsed < 0 || elapsed >= alert.durationMs) return pixels;

  const p = elapsed / alert.durationMs; // 0..1
  const alertCol = hexToRgb(alert.color);
  const n = pixels.length;
  const out: RGB[] = new Array(n);

  for (let i = 0; i < n; i++) {
    let mix = 0;
    if (alert.style === 'flash') {
      mix = Math.pow(Math.abs(Math.sin(p * Math.PI * 4)), 1.5) * (1 - p * 0.4);
    } else if (alert.style === 'wipe') {
      const u = n > 1 ? i / (n - 1) : 0;
      const wavePos = p * 1.4 - 0.2;
      const dist = Math.abs(u - wavePos);
      mix = Math.exp(-Math.pow(dist / 0.14, 2)) * (1 - p * 0.2);
    } else {
      // Smooth 3-pulse theatrical chime
      mix = Math.pow(Math.sin(p * Math.PI * 3), 2) * (1 - p * 0.25) * 0.88;
    }
    const base = pixels[i];
    out[i] = [
      base[0] * (1 - mix) + alertCol[0] * mix,
      base[1] * (1 - mix) + alertCol[1] * mix,
      base[2] * (1 - mix) + alertCol[2] * mix,
    ];
  }
  return out;
}
