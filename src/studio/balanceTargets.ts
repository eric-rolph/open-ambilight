import type { ArcStyle } from './arcDesign';
import { arcPalettes, type ArcPalette } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import { arcContext, arcOf, sectionOf } from './arcPlan';
import type { Show } from './model';
import { fieldKept } from './programFields';
import type { RehearsalCamera } from './rehearsalRender';
import type { LookSolution } from './lookSolver';

export type Target = { n: number; delta: number; palette: ArcPalette; note?: string };
export type BalanceRig = { enabled: number; pixels: number; color: number };
export const intensityHeld = (s: Show, n: number) => {
  const c = s.cues[n - 1];
  return !!c.arc?.locked || fieldKept(c, 'arc.level');
};
export const colorHeld = (s: Show, n: number, rig: BalanceRig) =>
  intensityHeld(s, n) || !rig.color || fieldKept(s.cues[n - 1], 'arc.palette');

export function targetFor(s: Show, n: number, delta = -3): Target {
  return { n, delta, palette: arcOf(s.cues[n - 1]).palette };
}

// First release, the space between drops and the later return. Use a
// section's entrance, never every cue that happens to share its name.
export function songMoments(s: Show, meters: ArcEvidence[]) {
  const sections = s.cues.map(sectionOf);
  const starts = (name: string) => sections.flatMap((p,i) => p === name && p !== sections[i-1] ? [i] : []);
  const hits = starts('drop');
  const last = hits.length > 1 ? hits.at(-1) : starts('finale').at(-1);
  const first = hits[0];
  if (first === undefined || last === undefined || last <= first) return [];
  const breaks = starts('breakdown').filter(n => n > first && n < last);
  const quiet = breaks.sort((a,b) => meters[a].energy - meters[b].energy)[0];
  const targets = [targetFor(s, first + 1, -5)];
  if (quiet !== undefined) targets.push(targetFor(s, quiet + 1, -1));
  // No automatic lift through a dimmer already at full. Operators and
  // models may request different colors at constant apparent brightness.
  targets.push(targetFor(s, last + 1, arcOf(s.cues[last]).level >= 97 ? 0 : 2));
  return targets;
}

export function balanceRequest(s: Show, meters: ArcEvidence[], targets: Target[], rig: BalanceRig,
  views: RehearsalCamera[], samples: Map<number, number[][]>, brief: string, style: ArcStyle) {
  const eligible = targets.filter(t => !intensityHeld(s,t.n));
  if (!eligible.length) throw Error('Choose a cue with an editable level.');
  if (!brief.trim()) throw Error('Describe what should change in the selected cues.');
  const ids = eligible.map(t => t.n - 1);
  const cues = arcContext(s, meters, ids).map(c =>
    intensityHeld(s, c.n) ? { ...c, locked: true } : c);
  const readings = eligible.map(({ n, delta, palette }) => ({
    n, delta, palette, keep: colorHeld(s,n,rig), samples: samples.get(n),
  }));
  return {
    task: 'balance', style, brief: brief.trim(), bpm: s.bpm, duration: s.duration, cues,
    targets: eligible.map(t => t.n), views, readings, rig,
  };
}

const intent = {
  introduce: 'Introduce the theme', gather: 'Build anticipation', withhold: 'Leave headroom',
  impact: 'Mark the accent', return: 'Recall an earlier look', release: 'Open the stage', sustain: 'Hold the look',
};
const feature = {
  energy: 'Energy', bass: 'Bass', air: 'Highs', attacks: 'Attacks', tone: 'Tone', rise: 'Rise',
};

export function readBalance(s: Show, meters: ArcEvidence[], targets: Target[], rig: BalanceRig, input: unknown): Target[] {
  const fail = 'The AI changed the selection or a protected value. Previous targets kept.';
  const rows = (input as { goals?: unknown })?.goals;
  const editable = targets.filter(t => !intensityHeld(s,t.n));
  if (!input || Object.keys(input).join() !== 'goals' || !Array.isArray(rows) || rows.length !== editable.length) throw Error(fail);
  let i = 0;
  return targets.map(t => {
    if (intensityHeld(s, t.n)) return t;
    const row = rows[i++];
    if (!row || Object.keys(row).sort().join() !== 'delta,intent,n,palette,signal' ||
        row.n !== t.n || !Number.isInteger(row.delta) || Math.abs(row.delta) > 30 ||
        typeof row.palette !== 'string' || !Object.hasOwn(arcPalettes,row.palette) ||
        typeof row.intent !== 'string' || !Object.hasOwn(intent,row.intent) ||
        typeof row.signal !== 'string' || !Object.hasOwn(feature,row.signal) ||
        (colorHeld(s,t.n,rig) && row.palette !== arcOf(s.cues[t.n-1]).palette)) throw Error(fail);
    const key = row.signal as keyof typeof feature;
    const note = intent[row.intent as keyof typeof intent] + ' · ' + feature[key] + ' ' + meters[t.n-1][key];
    return { n: t.n, palette: row.palette, delta: row.delta, note };
  });
}

// Check the actual command replay before a single step enters the Assistant.
export function confirmBalance(base: Show, next: Show, solutions: LookSolution[]) {
  if (new Set(solutions.map(x=>x.cue)).size !== solutions.length ||
      solutions.some(x=>!Number.isInteger(x.cue) || x.cue<1 || x.cue>base.cues.length))
    throw Error('Check the measured cue numbers before continuing.');
  const edits = new Map(solutions.filter(row => row.line).map(row => [row.cue,row]));
  if (next.cues.length !== base.cues.length) throw Error('The cue list changed. Rehearse again.');
  for (const [i,c] of base.cues.entries()) {
    const a = arcOf(c), b = arcOf(next.cues[i]), result = edits.get(i+1);
    if (next.cues[i].id !== c.id || next.cues[i].time !== c.time || b.level !== (result?.level ?? a.level) || b.palette !== (result?.palette ?? a.palette) ||
        a.shape !== b.shape || a.motion !== b.motion || a.width !== b.width ||
        !!a.locked !== !!b.locked || (result && intensityHeld(base,i+1)) ||
        (a.palette !== b.palette && fieldKept(c,'arc.palette')))
      throw Error('Cue ' + (i+1) + ' differs from the measured preview. Rehearse again.');
  }
}
