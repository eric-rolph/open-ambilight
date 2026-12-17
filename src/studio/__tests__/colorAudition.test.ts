import { expect, it, vi } from 'vitest';
import { neutralArc, type ArcPalette } from '../arcLook';
import { arcOf } from '../arcPlan';
import { auditionColor, type ColorGoal, type ColorOptions } from '../colorAudition';
import { confirmColor, verifiedColorStep } from '../colorProposal';
import { makeExecutor } from '../executorDesign';
import { cueAt, type Cue, type Show } from '../model';
import { fixture, makeLayer, createShow } from '../presets';
import { setKept } from '../programFields';
import type { RehearsalCamera, RehearsalRenderer } from '../rehearsalRender';
import { replaySamples, type PlaybackPair } from '../replayFrames';
import { buildPlan } from '../showPlan';

const goal: ColorGoal = {
  cue: 2, intent: 'warmer', maxLumaShift: 100, wall: 'show',
  palettes: ['ember', 'glacier', 'source'], cameras: ['front', 'wide'],
};
const clock = { audio: 'clock' as const, sensitivity: 1 };
const start = 1.037;
const cool = [44, 93, 220], warm = [220, 96, 41];
const blank = [0, 0, 0], neutral = [138, 138, 138];
const rgb = (p: PlaybackPair, side: 'before' | 'after') => Array.from(p[side].rgb.get('a')!.slice(12, 15));

function rig() {
  const show = createShow('blank');
  show.fixtures = [fixture('strip', 'center', .5, .5, .5, { id: 'a', ledCount: 120 })];
  show.duration = 4;
  show.master = show.levels.center = 1;
  show.cues = [0, start, 2.037].map((time, i): Cue => ({
    time, id: 'cue' + i, name: 'Private marker', notes: '', fade: 0, focus: {},
    layers: [makeLayer({ effect: 'solid', target: 'all', signal: 'off', level: 1, colors: ['#285988', '#285988', '#285988'] })],
  }));
  show.cues[1].arc = { ...neutralArc(), level: 85, motion: 61, width: 48 };
  return show;
}

// Exercise the real timeline, frame sampling, metric extraction and ranking.
// Replace the GPU boundary with a known display response or actual emitter RGB.
type Display = (palette: ArcPalette, camera: RehearsalCamera, time: number, pair: PlaybackPair,
  side: 'before' | 'after') => number[];
const light: Display = palette => palette === 'ember' ? warm : cool;
function renderer(display: Display = light) {
  const pair = vi.fn<RehearsalRenderer['pair']>((a, b, time, camera, _measured, _audio, _wall, playback) => {
    function frame(show: Show, side: 'before' | 'after') {
      const swatch = display(arcOf(show.cues[cueAt(show.cues, time)]).palette, camera, time, playback!, side);
      const width = 64, height = 36, data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) data.set([...swatch, 255], i);
      return { getContext: () => ({ getImageData: () => ({ width, height, data }) }) } as unknown as HTMLCanvasElement;
    }
    return { before: frame(a, 'before'), after: frame(b, 'after'), source: 'RGB rows' as const };
  });
  return { pair } as unknown as RehearsalRenderer & { pair: typeof pair };
}

it('replays three cue-relative ticks once per choice and changes only the selected palette', async () => {
  const show = rig(), camera = renderer(), progress = vi.fn(), onFrame = vi.fn();
  setKept(show.cues[1], 'arc.level', true);
  const before = structuredClone(show);
  const sample = vi.fn<NonNullable<ColorOptions['sample']>>(async (a, b, times, replay, update) => {
    const pairs: PlaybackPair[] = [];
    replaySamples(a, b, times, replay, p => pairs.push(structuredClone(p)), update);
    return pairs;
  });
  const result = await auditionColor(camera, show, goal, clock, { sample, progress, onFrame });
  expect(result).toMatchObject({ status: 'met', palette: 'ember', previousPalette: 'source',
    start, rate: 40, line: 'cue 2 arc palette ember', take: false, audio: 'clock', sensitivity: 1 });
  expect(result.times).toEqual([1.212, 1.537, 1.862]);
  expect(result.candidates[0].views.map(v => v.support)).toEqual([3, 3]);
  expect(result.candidates[0].reason).toMatch(/Front view.*warmth.*\+/);
  expect(result.candidates.find(c => c.palette === 'source')?.reason).toMatch(/already/);
  expect(result.candidates.find(c => c.palette === 'glacier')?.reason).toMatch(/visible/);
  expect(sample).toHaveBeenCalledTimes(3);
  expect(camera.pair).toHaveBeenCalledTimes(18);
  expect(onFrame).toHaveBeenCalledTimes(18);
  expect(onFrame.mock.calls[0].slice(0, 3)).toEqual(['ember', 'front', 1.212]);
  expect(progress).toHaveBeenLastCalledWith(120, 120);
  const counts = progress.mock.calls.map(([done]) => done);
  expect(counts).toEqual([...counts].sort((a, b) => a - b));
  expect(show).toEqual(before);
  expect(JSON.stringify(result)).not.toMatch(/Private marker|bins|canvas|ImageData/);
  const step = verifiedColorStep(show, goal, result)!;
  const draft = buildPlan(show, { cue: 0, fixture: 0, layer: 0 }, step).show;
  confirmColor(show, draft, 2, 'ember');
  expect(draft.cues[1].arc).toEqual({ ...show.cues[1].arc, palette: 'ember' });
  expect(draft.cues[1].layers).toEqual(show.cues[1].layers);
  expect(draft.cues[0]).toEqual(show.cues[0]);
  expect(draft.cues[2]).toEqual(show.cues[2]);
  expect(draft.fixtures).toEqual(show.fixtures);
});

it('compares actual recorded emitter control, keeps the signal private and rejects an obscured change', async () => {
  const show = rig();
  show.cues[1].arc!.width = 100;
  const camera = renderer((_palette, _view, _time, pair, side) => rgb(pair, side));
  const music = { audio: 'recording' as const, sensitivity: 1.75, bins: new Uint8Array(4 * 40 * 256).fill(87) };
  const visible = await auditionColor(camera, show, goal, music);
  expect(visible).toMatchObject({ status: 'met', palette: 'ember', take: false, sensitivity: 1.75 });
  const bus = { ...makeExecutor(3, [show.cues[0]]), attack: 0, release: 0, trackingPriority: 70 };
  bus.steps[0].tracking = { a: {
    'cell:5:color': { kind: 'move', value: '#007abb', owner: 'operator' },
    'cell:5:level': { kind: 'move', value: 1, owner: 'operator' },
  } };
  show.executors = [bus];
  show.take = [{ at: 1.1, executor: bus.id, action: 'go' }];
  const covered = await auditionColor(camera, show, goal, music);
  expect(covered).toMatchObject({ status: 'unreachable', take: true, audio: 'recording' });
  expect(covered.line).toBeUndefined();
  expect(covered.candidates.every(row => row.samples.every(p => p.changedPct === 0))).toBe(true);
  expect(JSON.stringify(covered)).not.toContain('bins');
  show.take = [];
  show.cues[1].layers[0].keepColor = true;
  expect((await auditionColor(camera, show, goal, clock)).status).toBe('unreachable');
});

it('rejects contrary or uncertain instants even if a different seat looks right', async () => {
  const trial: ColorGoal = { ...goal, palettes: ['ember'] };
  const result = await auditionColor(renderer((p, view, time) => {
    const conflict = view === 'wide' && time > 1.8;
    return (p === 'source') === conflict ? warm : cool;
  }), rig(), trial, clock);
  expect(result.status).toBe('unreachable');
  expect(result.candidates[0].reason).toMatch(/Wide view.*cooler/);
  expect(result.candidates[0].views.map(v => v.support)).toEqual([3, 2]);
  const dark = await auditionColor(renderer((p, view) => view === 'front' ? blank : lightColor(p)), rig(), trial, clock);
  expect(dark.status).toBe('unreachable');
  expect(dark.line).toBeUndefined();
  const neutralPoint = await auditionColor(renderer((p, _, t) => t > 1.8 ? neutral : lightColor(p)), rig(), trial, clock);
  expect(neutralPoint.status).toBe('unreachable');
  expect(neutralPoint.candidates[0].reason).toMatch(/uncertain/);
});

function lightColor(p: ArcPalette) {
  return p === 'source' ? cool : warm;
}

it('applies the luma guard at each instant instead of averaging across the cue', async () => {
  const camera = renderer((p, _, t) => p === 'source' ? cool : t > 1.8 ? [232, 190, 128] : [195, 66, 12]);
  const result = await auditionColor(camera, rig(), { ...goal, palettes: ['ember'], maxLumaShift: 20 }, clock);
  const [row] = result.candidates;
  expect(row.status).toBe('rejected');
  expect(row.reason).toMatch(/luma limit/);
  expect(row.peakLumaShift).toBeGreaterThan(20);
  expect(Math.abs(row.lumaPoints)).toBeLessThan(20);
  expect(result.line).toBeUndefined();
});

it('recognizes both colorfulness directions and ranks by rendered evidence rather than palette labels', async () => {
  const audition = async (a: number[], b: number[], intent: ColorGoal['intent']) =>
    auditionColor(renderer(p => p === 'source' ? a : b), rig(), { ...goal, intent, palettes: ['glacier'] }, clock);
  expect((await audition(cool, warm, 'warmer')).status).toBe('met');
  expect((await audition(warm, cool, 'cooler')).status).toBe('met');
  const rich = await audition(neutral, cool, 'richer');
  expect(rich.status).toBe('met');
  const soft = await audition(cool, neutral, 'softer');
  expect(soft.status).toBe('met');
  expect(rich.candidates[0].colorfulnessPoints).toBe(-soft.candidates[0].colorfulnessPoints);
  const same = renderer(lightColor);
  const a = await auditionColor(same, rig(), goal, clock);
  const b = await auditionColor(same, rig(), { ...goal, palettes: [...goal.palettes].reverse() }, clock);
  expect(a.palette).toBe('ember');
  expect(a.candidates).toEqual(b.candidates);
});

it('chooses the best worst camera even if another palette has a larger overall gain', async () => {
  const camera = renderer((p, view) => {
    if (p === 'source') return cool;
    if (p === 'glacier') return [200, 65, 145];
    return view === 'wide' ? [192, 74, 172] : warm;
  });
  const result = await auditionColor(camera, rig(), goal, clock);
  expect(result.status).toBe('met');
  const [first, second] = result.candidates;
  expect(second.status).toBe('met');
  expect(first.warmthPoints).toBeLessThan(second.warmthPoints);
  expect(first.views[1].warmthPoints).toBeGreaterThan(second.views[1].warmthPoints);
  expect(result.palette).toBe('glacier');
});

it('handles short cues without stepping into the next cue or creating duplicate evidence', async () => {
  for (const frames of [1, 2, 3, 4, 6]) {
    const show = rig();
    show.cues[2].time = start + frames / 40;
    const result = await auditionColor(renderer(), show, { ...goal, palettes: ['ember'] }, clock);
    expect(result.status).toBe('met');
    expect(result.times).toHaveLength(Math.min(frames, 3));
    expect(new Set(result.times).size).toBe(result.times.length);
    for (const t of result.times) expect(cueAt(show.cues, t)).toBe(1);
  }
});

it('protects operator edits, explicit locks and pins without touching a renderer', async () => {
  const camera = renderer();
  const show = rig();
  const cue = show.cues[1];
  cue.arc!.locked = true;
  expect((await auditionColor(camera, show, goal, clock)).status).toBe('locked');
  delete cue.arc!.locked;
  cue.program = { fields: { 'arc.palette': 'operator' } };
  expect((await auditionColor(camera, show, goal, clock)).status).toBe('locked');
  setKept(cue, 'arc.palette', true);
  expect((await auditionColor(camera, show, goal, clock)).status).toBe('locked');
  expect(camera.pair).not.toHaveBeenCalled();
  setKept(cue, 'arc.palette', false);
  expect((await auditionColor(camera, show, goal, clock)).status).toBe('met');
});

it('rejects invalid inputs and stale replay frames and honors cancellation during replay and rendering', async () => {
  const show = rig(), camera = renderer();
  for (const invalid of [
    { cue: 0 }, { cue: 4 }, { cue: 1.5 }, { intent: 'blue' }, { cameras: [] }, { cameras: ['front', 'front'] },
    { cameras: ['__proto__'] }, { cameras: ['side','audience','rear','front'] }, { palettes: [] },
    { palettes: ['ember','ember'] }, { palettes: ['__proto__'] }, { palettes: ['ember', 'glacier', 'source', 'rose', 'jade', 'moon', 'gold'] },
    { wall: 'nothing' }, { maxLumaShift: NaN }, { maxLumaShift: 101 }, { maxLumaShift: -.1 },
  ]) await expect(auditionColor(camera, show, { ...goal, ...invalid } as ColorGoal, clock)).rejects.toThrow();
  await expect(auditionColor(camera, show, goal, { audio: 'recording', sensitivity: 1 })).rejects.toThrow(/analysis/);
  await expect(auditionColor(camera, show, goal, clock, { sample: async () => [] })).rejects.toThrow(/Playback/);
  const during = new AbortController();
  await expect(auditionColor(camera, show, goal, clock, { signal: during.signal, progress(n) {
    if (n) during.abort();
  } })).rejects.toMatchObject({ name: 'AbortError' });
  expect(camera.pair).not.toHaveBeenCalled();
  const controller = new AbortController();
  await expect(auditionColor(camera, show, goal, clock, { signal: controller.signal, onFrame: () => controller.abort() }))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(camera.pair).toHaveBeenCalledTimes(1);
});

it('checks the sampled views, confidence, order, luma and exact command before accepting a render', async () => {
  const show = rig(), result = await auditionColor(renderer(), show, goal, clock);
  expect(verifiedColorStep(show,goal,result)).toBe('cue 2 arc palette ember');
  for (const field of [{time:0}, {camera:'rear'}, {confidence:'low'}, {direction:'cooler'}, {lumaPoints:101}]) {
    const copy = structuredClone(result);
    Object.assign(copy.candidates[0].samples[0],field);
    expect(() => verifiedColorStep(show,goal,copy)).toThrow(/Unexpected/);
  }
  for (const change of [{line:'cue 2 arc palette ember\ncue 2 arc level 5'}, {start:0},
    {candidates:result.candidates.slice(0,1)}, {times:result.times.slice(1)}])
    expect(() => verifiedColorStep(show,goal,{...result,...change})).toThrow(/Unexpected/);
});
