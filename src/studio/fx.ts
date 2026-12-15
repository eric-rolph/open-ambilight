export const fxKinds = {
  laser: 'Laser',
  flame: 'Flame',
  spark: 'Sparks',
  fog: 'Low fog',
  haze: 'Haze',
  jet: 'Plume',
  confetti: 'Confetti',
  snow: 'Snow',
  bubbles: 'Bubbles',
  firework: 'Firework',
} as const;
export type EffectKind = keyof typeof fxKinds;
export const fxPatterns = ['fan', 'cone', 'sheet', 'wave', 'burst'] as const;
export const laserPatterns = [...fxPatterns, 'tunnel', 'braid', 'liquid'] as const;
export const patternsFor = (kind: EffectKind): readonly string[] => kind === 'laser' ? laserPatterns : fxPatterns;
export const laserPhrases = { flow: 'Flow', fold: 'Beat fold', chase: 'Chase', trade: 'Trade banks' };
export const laserControls = { rays: 13, opening: .76, incline: .5, spectrum: 0 } as const;
// Shared by the WebGL allocator, the FX monitor and the offline control report.
export const laserPreviewLimit = 48;
export type EffectClip = {
  id: string;
  name: string;
  kind: EffectKind;
  start: number;
  duration: number;
  fadeIn: number;
  fadeOut: number;
  intensity: number;
  volume: number;
  spread: number;
  speed: number;
  color: string;
  x: number;
  y: number;
  depth: number;
  count: number;
  enabled: boolean;
  pattern: (typeof laserPatterns)[number];
  // Optional visual controls keep older scores playable. Incline moves the
  // projected image down as the slider increases. It never addresses hardware.
  phrasing?: keyof typeof laserPhrases;
  rays?: number;
  opening?: number;
  incline?: number;
  spectrum?: number;
  seed: number;
};
export const fxLimit = 2048;
export function fxSourceX(f: EffectClip, i: number, count = f.count) {
  const row = count > 1 ? (2 * i) / (count - 1) - 1 : 0;
  return f.x + Math.min(f.x, 1 - f.x) * f.spread * row;
}

export function fxLevel(c: EffectClip, t: number) {
  const elapsed = t - c.start;
  if (!c.enabled || elapsed < 0 || elapsed >= c.duration) return 0;
  return (
    c.intensity *
    Math.min(1, c.fadeIn ? elapsed / c.fadeIn : 1, c.fadeOut ? (c.duration - elapsed) / c.fadeOut : 1)
  );
}
const defaults: Record<
  EffectKind,
  [string, EffectClip['pattern'], number, number, number, number, number, number]
> = {
  // Color, pattern, row count, height from grid, depth, attack, release, default beats.
  laser: ['#4dfbcc', 'fan', 4, 0.34, 0.78, 0.08, 0.32, 16],
  flame: ['#ff813a', 'burst', 6, 0.98, 0.1, 0.025, 0.3, 2],
  spark: ['#ffce83', 'cone', 6, 0.98, 0.16, 0.04, 0.55, 6],
  fog: ['#accfff', 'sheet', 4, 0.9, 0.65, 1.4, 2.6, 32],
  haze: ['#b5a7ff', 'wave', 3, 0.9, 0.82, 2, 3, 48],
  jet: ['#f2f7ff', 'cone', 6, 0.98, 0.17, 0.05, 0.58, 3],
  confetti: ['#ffd45a', 'burst', 4, 0.98, 0.14, 0.03, 1.4, 14],
  snow: ['#def3ff', 'sheet', 5, 0.06, 0.4, 1.8, 3, 48],
  bubbles: ['#9adeff', 'cone', 3, 0.9, 0.3, 1, 2, 24],
  firework: ['#ffbb67', 'burst', 3, 0.24, 0.92, 0.02, 0.86, 5],
};
export function retimeFx(c: EffectClip, start: number, duration: number) {
  c.start = start;
  c.duration = duration;
  const factor = duration / Math.max(duration, c.fadeIn + c.fadeOut);
  c.fadeIn *= factor;
  c.fadeOut *= factor;
  return c;
}
export function makeFx(
  kind: EffectKind,
  start: number,
  end: number,
  bpm: number,
  seconds?: number,
): EffectClip {
  const [color, pattern, count, y, depth, fadeIn, fadeOut, beats] = defaults[kind];
  const duration = Math.min(end - start, seconds ?? (beats * 60) / bpm);
  const seed = Math.floor(Math.random() * 65536);
  return retimeFx(
    {
      id: crypto.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
      name: fxKinds[kind],
      kind,
      color,
      pattern,
      count,
      x: 0.5,
      y,
      depth,
      start,
      duration,
      fadeIn,
      fadeOut,
      intensity: ['fog', 'haze'].includes(kind) ? 0.42 : 0.88,
      volume: 0.68,
      spread: 0.82,
      speed: 1,
      enabled: true,
      seed,
    },
    start,
    duration,
  );
}
export function validateEffects(clips: EffectClip[], duration: number): void {
  if (!Array.isArray(clips) || clips.length > fxLimit) throw Error(`Choose up to ${fxLimit} visual effects.`);
  const ids = new Set<string>();
  const label = (v: unknown) =>
    typeof v === 'string' && v.trim() && v.length <= 128 && !/[\x00-\x1f]/.test(v);
  const range = (v: number, limit = 1) => Number.isFinite(v) && v >= 0 && v <= limit;
  for (const [i, c] of clips.entries()) {
    if (
      !c ||
      !label(c.id) ||
      ids.has(c.id) ||
      !label(c.name) ||
      typeof c.kind !== 'string' ||
      !Object.hasOwn(fxKinds, c.kind) ||
      !patternsFor(c.kind).includes(c.pattern) ||
      (c.phrasing !== undefined && (typeof c.phrasing !== 'string' || !Object.hasOwn(laserPhrases, c.phrasing))) ||
      (c.rays !== undefined && (!Number.isInteger(c.rays) || c.rays < 3 || c.rays > 24)) ||
      [c.opening, c.incline, c.spectrum].some(v => v !== undefined && !range(v)) ||
      typeof c.enabled !== 'boolean' ||
      typeof c.color !== 'string' ||
      !/^#[a-f\d]{6}$/i.test(c.color) ||
      !range(c.start, duration) ||
      !range(c.duration, duration) ||
      !(c.duration > 0) ||
      c.start >= duration ||
      c.start + c.duration > duration + 1e-7 ||
      !range(c.fadeIn, duration) ||
      !range(c.fadeOut, duration) ||
      c.fadeIn + c.fadeOut > c.duration + 1e-7 ||
      ![c.intensity, c.volume, c.spread, c.x, c.y, c.depth].every((v) => range(v)) ||
      !range(c.speed, 4) ||
      !Number.isInteger(c.count) ||
      c.count < 1 ||
      c.count > 32 ||
      !Number.isInteger(c.seed) ||
      !range(c.seed, 65535)
    )
      throw Error(
        `Check visual effect ${i + 1}. Use unique IDs, valid geometry and fades within the clip and show.`,
      );
    ids.add(c.id);
  }
}
export function scaleEffects(clips: EffectClip[] | undefined, scale: number) {
  return clips?.map((c) => ({
    ...c,
    start: c.start * scale,
    duration: c.duration * scale,
    fadeIn: c.fadeIn * scale,
    fadeOut: c.fadeOut * scale,
  }));
}
