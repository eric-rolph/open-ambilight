import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { festivalNightfall } from '../../walls/rig';
import { counterpoint } from '../counterpoint';
import { ShowEngine } from '../engine';
import { type Show, validateShow } from '../model';
import { neutralArc } from '../arcLook';
import { pixelSteps, readPixels, scoredPixels } from '../pixelCommands';
import { paintPixels, patterns, pixelBrush, pixelDefaults, pixelMaps, type PixelPattern } from '../pixelLook';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { encodeDmx, buildPatch } from '../patch';

const pos = { cue: 0, layer: 0, fixture: -1 };

it('keeps the optional Counterpoint mix in step with the original Nightfall rig, music and cue ids', () => {
  const original = festivalNightfall(), mix = validateShow(counterpoint());
  expect(mix.cues).toHaveLength(32);
  expect(new Set(mix.cues.map(c => c.pixels?.pattern))).toEqual(new Set(Object.keys(patterns)));
  expect(mix.cues[21].name).toBe('Hold the breath');
  expect(mix.cues[22].name).toBe('Firebreak');
  expect(mix.cues[27].name).toBe('Full spectrum');
  expect(mix.cues.every(c => c.pixels?.target === 'matrix')).toBe(true);
  expect(original.cues.every(c => !c.pixels)).toBe(true);
  expect(mix.cues.map(c => c.time)).toEqual(original.cues.map(c => c.time));
  expect(mix.cues.map(c => c.id)).toEqual(original.cues.map(c => c.id));
  expect(mix.beatSha256).toEqual(original.beatSha256);
  expect(mix.fixtures.map(f => f.id)).toEqual(original.fixtures.map(f => f.id));
});

function setup(show: Show) {
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  return (time: number, index = 0, mix = 1, blackout = false) => engine.render({
    show, time, cue: show.cues[index], previous: show.cues[index - 1], mix, blackout, audio,
  });
}

it('substitutes only the assembled 128-tile matrix before encoding the festival patch', () => {
  const before = festivalNightfall();
  const plan = buildPlan(before, pos, 'cue 7 pixels matrix chevrons ember level 80 speed -60 detail 4 response 40');
  expect(plan.changes).toHaveLength(1);
  expect(plan.changes[0].fields.filter(f => f.label.startsWith('Pixels'))).toHaveLength(7);
  expect(before.cues[6].pixels).toBeUndefined();
  const show = validateShow(JSON.parse(JSON.stringify(plan.show)));
  const a = setup(before)(32.15, 6), run = setup(show), b = run(32.15, 6);
  expect(b.matrixImage).toBe(true);
  for (const f of before.fixtures) {
    const same = a.rgb.get(f.id)!.every((v, i) => b.rgb.get(f.id)![i] === v);
    expect(same).toBe(f.kind !== 'matrix');
  }
  const patch = buildPatch(show.fixtures);
  const first = encodeDmx(patch, b.rgb, false, b.aim);
  const original = encodeDmx(patch, a.rgb, false, a.aim);
  expect(first.some((v, i) => v !== original[i])).toBe(true);
  run(34, 6);
  const seek = run(32.15, 6), fresh = setup(show)(32.15, 6);
  for (const f of show.fixtures.filter(f => f.kind === 'matrix'))
    expect(seek.rgb.get(f.id)).toEqual(fresh.rgb.get(f.id));
  expect(Array.from(run(32.15, 6, 1, true).rgb.values()).every(bytes => bytes.every(v => v === 0))).toBe(true);
});


it('uses projected coordinates across tile seams, including reversed cabling', () => {
  const fixtures = [fixture('matrix', 'center', .2, .3, .8), fixture('matrix', 'center', .8, .3, .8)];
  const maps = pixelMaps(fixtures, 'matrix', f =>
    (f === fixtures[0] ? [0,.25,.5] : [1,.75,.5]).map(x => ({ x, y: .5 })));
  const cue = createShow().cues[0];
  const images = new Set();
  for (const pattern of Object.keys(patterns) as PixelPattern[]) {
    const brush = pixelBrush(cue, { ...pixelDefaults, palette: 'prism', pattern }, 2.75, audio);
    const [left, right] = fixtures.map(f => {
      const bytes = new Uint8Array(9);
      paintPixels(bytes, maps.get(f.id)!, brush);
      return bytes;
    });
    expect(left.subarray(6)).toEqual(right.subarray(6));
    images.add([...left, ...right].join());
  }
  expect(images.size).toBe(Object.keys(patterns).length);
});

it('obeys cue fades, master and group gains on a strip while preserving beat phase across a cue boundary', () => {
  const show = createShow('strip120');
  const f = show.fixtures[0];
  show.master = show.levels[f.group] = 1;
  show.cues[0].pixels = { ...pixelDefaults, target: 'strip', palette: 'ember', pattern: 'ripple' };
  show.cues[1].pixels = { ...show.cues[0].pixels };
  const run = setup(show);
  const snapshot = (mix: number, index = 1) => run(show.cues[1].time + .2, index, mix).rgb.get(f.id)!.slice();
  const lit = snapshot(1);
  expect(lit.length).toBe(360);
  expect(lit.some(v => v > 90)).toBe(true);
  expect(snapshot(1, 0)).toEqual(lit);
  show.cues[1].pixels.level = 0;
  expect(snapshot(0)).toEqual(lit);
  expect(snapshot(.5)).toEqual(lit.map(v => Math.round(v / 2)));
  expect(snapshot(1).every(v => v === 0)).toBe(true);
  show.master = .25;
  show.levels[f.group] = .5;
  expect(snapshot(0)).toEqual(lit.map(v => Math.round(v / 8)));
  show.master = 0;
  expect(snapshot(0).every(v => v === 0)).toBe(true);
});

it('keeps independent colors stable while linked patterns follow an AI or manual arc change', () => {
  const s = createShow('strip120');
  const f = s.fixtures[0];
  const run = setup(s);
  const read = () => run(2).rgb.get(f.id)!.slice();
  const c = s.cues[0];
  c.arc = { ...neutralArc(), palette: 'glacier' };
  c.pixels = { ...pixelDefaults, target: 'strip' };
  const blue = read();
  c.arc.palette = 'ember';
  expect(read()).not.toEqual(blue);
  c.pixels.palette = 'glacier';
  expect(read()).toEqual(blue);
});

it('respects locked cues, validates target availability and packs editable per-cue plans', () => {
  const s = festivalNightfall();
  s.cues[4].arc = { ...neutralArc(), locked: true };
  const step = pixelSteps(s, s.cues.map((_, i) => i),
    i => ({ ...scoredPixels(s.cues[i], 'matrix'), level: 50 + i }));
  expect(step.locked).toBe(1);
  expect(step.text.split('\n').length).toBeLessThanOrEqual(24);
  const proposal = buildPlan(s, pos, step.text).show;
  expect(proposal.cues[4].pixels).toBeUndefined();
  expect(proposal.cues[31].pixels?.level).toBe(81);
  const revised = buildPlan(proposal, pos, 'cue 32 pixels speed 0').show;
  expect(revised.cues[31].pixels).toEqual({ ...proposal.cues[31].pixels, speed: 0 });
  expect(buildPlan(revised, pos, 'cue 32 pixels clear').show.cues[31].pixels).toBeUndefined();
  expect(() => buildPlan(createShow('strip120'), pos, 'cue 1 pixels matrix ripple')).toThrow(/matrix/);
  for (const bad of ['speed 210', 'detail 9', 'level -1', 'moon jade', 'orbit script', 'response 101'])
    expect(() => readPixels(bad, pixelDefaults)).toThrow();
  revised.cues[0].pixels!.level = NaN;
  expect(() => validateShow(revised)).toThrow(/level/);
});

it('leaves room before a release and keeps a whole song editable after one pass', () => {
  const s = festivalNightfall();
  const ids = s.cues.map((_,i) => i);
  const score = ids.map(i => scoredPixels(s.cues[i], 'matrix', s.cues[i+1]));
  expect(score[5].speed).toBe(0);
  expect(score[5].level).toBeLessThan(score[6].level / 5);
  expect(score[16].level).toBeLessThan(score[15].level);
  expect(score[31].level).toBeLessThan(score[30].level);
  const draft = pixelSteps(s, ids, i => score[i]);
  expect(draft.text.split('\n').length).toBeLessThanOrEqual(12);
  const edited = buildPlan(s, pos, draft.text).show;
  expect(edited.cues.map(c => c.pixels)).toEqual(score);
  let text = draft.text;
  for (let level = 20; level <= 45; level++) {
    text = pixelSteps(edited, [6], i => ({ ...score[i], level }), text, true).text;
  }
  expect(text.split('\n').length).toBe(draft.text.split('\n').length + 1);
  expect(buildPlan(s,pos,text).show.cues[6].pixels).toEqual({...score[6], level:45});
});

it('links the lighting only to unprogrammed cues and can restore the original layers', () => {
  const s = festivalNightfall();
  const keep = { ...pixelDefaults, palette:'ember' as const, speed:-80 };
  s.cues[7].pixels = keep;
  const linked = buildPlan(s, pos, 'cue 7-8 pixels link matrix').show;
  expect(linked.cues[6].pixels?.palette).toBe('source');
  expect(linked.cues[7].pixels).toEqual(keep);
  const clear = pixelSteps(linked, [6,7], () => undefined);
  const reset = buildPlan(linked,pos,clear.text).show;
  expect(reset.cues.slice(6,8).every(c => !c.pixels)).toBe(true);
});
