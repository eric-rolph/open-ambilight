import type { ColorAudition, ColorCandidate, ColorGoal, ColorIntent, ColorSample } from './colorAudition';
import { type ArcPalette, arcPalettes } from './arcLook';
import { PLAYER_RATE } from './playerPackage';
import { frameViews } from './pairedFrames';
import { check } from './replayInput';
import { arcEnd, arcOf } from './arcPlan';
import { fieldKept } from './programFields';
import type { Show } from './model';

export const colorBriefs = {
  warmer: 'Warmer', cooler: 'Cooler', richer: 'More colorful', softer: 'Less colorful',
} as const;
export const colorChoices: Record<ColorGoal['intent'], ArcPalette[]> = {
  warmer: ['ember', 'gold', 'citrus', 'rose'],
  cooler: ['glacier', 'lagoon', 'moon', 'ultraviolet'],
  richer: ['prism', 'rainbow', 'ember', 'glacier'],
  softer: ['moon', 'rose', 'lagoon', 'source'],
};

export function paletteProtected(show: Show, n: number) {
  const cue = show.cues[n - 1];
  return !cue || !!cue.arc?.locked || fieldKept(cue, 'arc.palette');
}

export function paletteStep(show: Show, n: number, palette: ArcPalette) {
  if (paletteProtected(show, n)) throw Error('This cue or its color is protected.');
  if (!Object.hasOwn(arcPalettes, palette)) throw Error('Choose a known song arc palette.');
  if (palette === arcOf(show.cues[n - 1]).palette) throw Error('That palette is already on this cue.');
  return 'cue ' + n + ' arc palette ' + palette;
}

// Three midpoints, snapped to distinct ticks relative to the GO. A short
// accent with fewer than three frames uses every available frame exactly once.
export function sampleTimes(start: number, end: number) {
  check(Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start,
    'Choose a cue with a valid start and end.');
  const length = (end - start) * PLAYER_RATE;
  const frames = Math.max(1, Math.ceil(length - 1e-9));
  const count = Math.min(3, frames);
  return Array.from({ length: count }, (_, i) => {
    const midpoint = Math.round((i + .5) * length / count);
    const tick = Math.max(i, Math.min(frames - count + i, midpoint));
    return (start * 1000 + tick * (1000 / PLAYER_RATE)) / 1000;
  });
}

type Points = Pick<ColorSample, 'warmthPoints' | 'colorfulnessPoints' | 'lumaPoints'>;
const round = (value: number) => Math.round(value * 1e6) / 1e6 || 0;
function average(points: Points[]): Points {
  const mean = (key: keyof Points) => round(points.reduce((sum, p) => sum + p[key], 0) / points.length);
  return { warmthPoints: mean('warmthPoints'), colorfulnessPoints: mean('colorfulnessPoints'),
    lumaPoints: mean('lumaPoints') };
}

function gain(p: Points, intent: ColorIntent) {
  switch (intent) {
    case 'warmer': return p.warmthPoints;
    case 'cooler': return -p.warmthPoints;
    case 'richer': return p.colorfulnessPoints;
    case 'softer': return -p.colorfulnessPoints;
  }
}

// A camera cannot compensate for a failure in another seat. Rank successful
// choices by the smallest gain across cameras. Break ties by overall gain,
// then smaller luma drift and stable palette key, independent of list order.
export function order(intent: ColorIntent) {
  const worst = (row: ColorCandidate) => Math.min(...row.views.map(view => gain(view, intent)));
  return (a: ColorCandidate, b: ColorCandidate) =>
    Number(b.status === 'met') - Number(a.status === 'met') ||
    worst(b) - worst(a) || gain(b, intent) - gain(a, intent) || a.peakLumaShift - b.peakLumaShift ||
    (a.palette < b.palette ? -1 : a.palette > b.palette ? 1 : 0);
}

export function assess(goal: ColorGoal, palette: ArcPalette, prior: ArcPalette, samples: ColorSample[]): ColorCandidate {
  const { cameras, intent, maxLumaShift } = goal;
  let reason = palette === prior ? 'This palette is already active.' : '';
  const views = cameras.map(camera => {
    const rows = samples.filter(p => p.camera === camera);
    const peakLumaShift = Math.max(...rows.map(p => Math.abs(p.lumaPoints)));
    const support = rows.filter(p => p.direction === intent && p.changedPct > 0).length;
    const contrary = rows.find(p => p.direction !== intent && p.direction !== 'similar' && p.direction !== 'uncertain');
    const uncertain = rows.find(p => p.direction === 'uncertain' || p.confidence === 'none' || p.confidence === 'low');
    const name = frameViews[camera];
    if (!rows.some(p => p.changedPct > 0)) reason ||= name + ' shows no visible palette change.';
    else if (peakLumaShift > maxLumaShift)
      reason ||= name + ' exceeds the ' + maxLumaShift + ' point luma limit.';
    else if (contrary)
      reason ||= name + ' moves ' + contrary.direction + ' at ' + round(contrary.time) + ' s.';
    else if (uncertain)
      reason ||= name + ' has uncertain color at ' + round(uncertain.time) + ' s.';
    else if (support <= rows.length / 2)
      reason ||= name + ' supports the change in only ' + support + ' of ' + rows.length + ' samples.';
    return { camera, support, peakLumaShift, ...average(rows) };
  });
  const status = reason ? 'rejected' : 'met';
  if (!reason) {
    const weakest = views.reduce((a, b) => gain(a, intent) <= gain(b, intent) ? a : b);
    const warm = intent === 'warmer' || intent === 'cooler';
    const value = warm ? weakest.warmthPoints : weakest.colorfulnessPoints;
    reason = 'Every view fits. ' + frameViews[weakest.camera] + ' had the smallest average ' +
      (warm ? 'warmth' : 'colorfulness') + ' change (' + (value > 0 ? '+' : '') + value.toFixed(1) + ' points).';
  }
  return {
    palette, status,
    reason,
    peakLumaShift: Math.max(...views.map(v => v.peakLumaShift)), views, samples, ...average(samples),
  };
}

// A rendering result can nominate only the single palette it actually tested.
// The planner still enforces all authorship, targeting and patch protections.
export function verifiedColorStep(show: Show, goal: ColorGoal, result: ColorAudition) {
  const { cue, palettes, cameras, wall, intent, maxLumaShift } = goal;
  const { palette, status, line, candidates } = result;
  const invalid = () => Error('Unexpected color result. No changes were made.');
  if (cue !== result.cue || intent !== result.intent || wall !== result.wall ||
      result.previousPalette !== arcOf(show.cues[cue - 1]).palette ||
      !['met', 'locked', 'unreachable'].includes(status) ||
      result.maxLumaShift !== maxLumaShift || !Array.isArray(candidates) ||
      !Array.isArray(result.cameras) || cameras.join('|') !== result.cameras.join('|')) throw invalid();
  const start = show.cues[cue-1].time;
  const times = sampleTimes(start, arcEnd(show, cue-1));
  if (result.start !== start || result.rate !== PLAYER_RATE || times.length !== result.times.length ||
      times.some((t,i) => result.times[i] !== t) || result.palettes.join('|') !== palettes.join('|')) throw invalid();
  if (status !== 'met') {
    if (line !== undefined || result.previousPalette !== palette) throw invalid();
    return;
  }
  // Re-score the evidence outside the renderer before a command can enter a draft.
  if (candidates.length !== palettes.length) throw invalid();
  const ranked = palettes.map(key => {
    const row = candidates.find(c => c.palette === key);
    if (!row || row.samples.length !== times.length * cameras.length) throw invalid();
    for (const camera of cameras) for (const time of times) {
      const p = row.samples.find(x => x.camera === camera && x.time === time);
      if (!p || ![p.changedPct,p.lumaPoints,p.colorfulnessPoints,p.warmthPoints].every(Number.isFinite) ||
          !['none','low','medium','high'].includes(p.confidence)) throw invalid();
    }
    const checked = assess(goal,key,result.previousPalette,row.samples);
    if (row.status !== checked.status || row.peakLumaShift !== checked.peakLumaShift ||
        row.views.length !== checked.views.length ||
        row.views.some((v,i) => v.camera !== cameras[i] || v.support !== checked.views[i].support)) throw invalid();
    return checked;
  }).sort(order(intent));
  if (ranked[0].status !== 'met' || palette !== ranked[0].palette ||
      ranked.some((row,i) => row.palette !== candidates[i].palette) ||
      line !== paletteStep(show, cue, palette)) throw invalid();
  return line;
}

export function confirmColor(base: Show, next: Show, n: number, palette: ArcPalette) {
  if (paletteProtected(base, n) || base.cues.length !== next.cues.length)
    throw Error('The cue list or its protections changed. Audition again.');
  for (const [i, cue] of base.cues.entries()) {
    const a = arcOf(cue), b = arcOf(next.cues[i]);
    if (next.cues[i].id !== cue.id || next.cues[i].time !== cue.time ||
        b.palette !== (i === n - 1 ? palette : a.palette) || b.level !== a.level ||
        b.width !== a.width || b.motion !== a.motion || b.shape !== a.shape || !!a.locked !== !!b.locked)
      throw Error('The new draft differs from the tested look at cue ' + (i + 1) + '. Audition again.');
  }
}
