import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { validateShow, type Show } from '../model';
import { counterpoint } from '../counterpoint';
import { pixelLooks, pixelOn, pixelTargets } from '../pixelLook';
import { pixelSteps, pixelSurfaces } from '../pixelCommands';
import { initialPixels } from '../pixelDirection';
import { buildPlan } from '../showPlan';
import { createShow } from '../presets';
import { neutralArc } from '../arcLook';
import { buildPatch, encodeDmx } from '../patch';

const pos = {cue:6, layer:0, fixture:-1};
const apply = (show: Show, command: string) => buildPlan(show, pos, command).show;
function at(show: Show, mix = 1) {
  const e = new ShowEngine();
  e.prepare(show.fixtures);
  return e.render({show, cue: show.cues[6], previous:show.cues[5], time:32.62, audio, mix, blackout:false});
}

it('writes simultaneous surfaces without touching any other emitted RGB or the matrix image', () => {
  const s = counterpoint();
  expect(pixelSurfaces(s)).toMatchObject({matrix:8192,strip:1024,'strip-rim':768,'strip-ambient':256});
  const base = apply(s,'cue 7 pixels strip blades ember speed 45');
  const next = apply(base,'cue 7 pixels strip-rim ripple glacier speed -69');
  const restored = apply(next,'cue 7 pixels strip-rim clear');
  const a = at(base), b = at(next), c = at(restored);
  expect(b.matrixImage).toBe(true);
  for (const f of s.fixtures) {
    const original = a.rgb.get(f.id)!;
    expect(c.rgb.get(f.id)).toEqual(original);
    const same = original.every((v,i) => b.rgb.get(f.id)![i] === v);
    expect(same).toBe(f.kind !== 'strip' || f.group !== 'rim');
  }
  const patch = buildPatch(s.fixtures);
  const bytes = (frame: ReturnType<typeof at>) => encodeDmx(patch,frame.rgb,false,frame.aim).slice();
  const baseline = bytes(a);
  expect(bytes(b).some((v,i) => v !== baseline[i])).toBe(true);
  expect(bytes(c).every((v,i) => v === baseline[i])).toBe(true);
  expect(pixelLooks(restored.cues[6])).toEqual(pixelLooks(base.cues[6]));
  const half = at(next,.5), start = at(next,0);
  for (const f of next.fixtures.filter(f => f.kind === 'strip' || f.kind === 'matrix')) {
    const x = start.rgb.get(f.id)!, y = b.rgb.get(f.id)!;
    expect(half.rgb.get(f.id)!.every((v,i) => Math.abs(v - .5*(x[i]+y[i])) <= 1)).toBe(true);
  }
});

it('orders tracks independently of edits and rejects ambiguous or malformed commands', () => {
  const s = counterpoint();
  const commands = ['cue 7 pixels strip-rim silk ember', 'cue 7 pixels strip ripple gold',
    'cue 7 pixels strip-ambient facets jade speed -20'];
  const many = apply(s,commands.join('\n'));
  const loaded = validateShow(JSON.parse(JSON.stringify(many)));
  const shuffled = apply(s,[commands[2],commands[0],commands[1]].join('\n'));
  expect(pixelLooks(loaded.cues[6])).toEqual(pixelLooks(shuffled.cues[6]));
  expect(() => apply(many,'cue 7 pixels clear')).toThrow(/surface/);
  expect(() => apply(many,'cue 7 pixels speed 0')).toThrow(/surface/);
  expect(() => apply(many,'cue 7 pixels matrix-wings silk')).toThrow(/matrix-wings/);
  const cleared = apply(many,'cue 7 pixels matrix clear');
  expect(pixelLooks(cleared.cues[6])).toHaveLength(3);
  expect(at(cleared).matrixImage).toBe(false);
  expect(at(cleared,.5).matrixImage).toBe(true);
  for (const bad of [[],{},null,[loaded.cues[6].pixels], [{...loaded.cues[6].pixels,target:'matrix-arbitrary'}],
    [loaded.cues[6].pixelTracks![0],loaded.cues[6].pixelTracks![0]]]) {
    const tmp = structuredClone(loaded);
    Object.assign(tmp.cues[6],{pixelTracks:bad});
    expect(() => validateShow(tmp)).toThrow();
  }
  expect(pixelTargets.length).toBe(14);
});

it('keeps sibling edits on slider refinement and inherits parent settings for partial overrides', () => {
  const s = counterpoint();
  const edit = (show:Show, target:'matrix'|'strip'|'strip-rim', speed:number, previous='') =>
    pixelSteps(show,[6],i => ({ ...initialPixels(show,i,target), speed }), previous, true, target).text;
  const a = edit(s,'matrix',20);
  const b = edit(apply(s,a),'strip',-65,a);
  const c = edit(apply(s,b),'strip-rim',34,b);
  const d = edit(apply(s,c),'strip-rim',3,c);
  const plan = buildPlan(s,pos,d);
  expect(d.split('\n')).toHaveLength(3);
  expect(pixelLooks(plan.show.cues[6]).map(p=>p.speed)).toEqual([20,-65,3]);
  expect(plan.changes[0].fields.some(f=>f.label.includes('Backline strips'))).toBe(true);
  const mirrored = apply(s,b+'\ncue 7 pixels strip-rim detail 1');
  expect(pixelOn(mirrored.cues[6],'strip-rim')).toEqual({...pixelOn(mirrored.cues[6],'strip'),target:'strip-rim',detail:1});
});

it('scores missing tracks for an entire song, retaining existing choices and locks', () => {
  const s = counterpoint();
  s.cues[2].arc = {...neutralArc(),locked:true};
  const base = apply(s, 'cue 7 pixels strip-rim blades gold level 13');
  const result = apply(base,'cue 1-32 pixels ensemble');
  result.cues.forEach((c,i) => {
    expect(c.pixels).toEqual(s.cues[i].pixels);
    expect(pixelLooks(c)).toHaveLength(i === 2 ? 1 : 3);
  });
  expect(pixelOn(result.cues[6],'strip-rim')!.level).toBe(13);
  expect(pixelOn(result.cues[6],'strip-ambient')!.level).toBeLessThan(s.cues[6].pixels!.level);
  expect(() => apply(result,'cue 1-32 pixels ensemble')).toThrow(/unchanged/);
  const single = createShow('strip120');
  const one = buildPlan(single, { ...pos,cue:0 }, 'cue 1 pixels ensemble').show;
  expect(one.cues[0].pixels?.target).toBe('strip');
  expect(one.cues[0].pixelTracks).toBeUndefined();
});
