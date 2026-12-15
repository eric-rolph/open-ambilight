import { expect, it, vi } from 'vitest';
import { threeVoices } from '../counterpoint';
import { makeExecutor } from '../executorDesign';
import type { Cue, Show } from '../model';
import { channelName, layerCoverage, outside, slotLabel, traceCsv } from '../outputReview';
import { traceOutput, type TraceRequest } from '../outputTrace';
import { encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import { buildPlan } from '../showPlan';
import { vl3600 } from '../vl3600';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';

function rig() {
  const s = createShow('blank');
  s.fixtures = [fixture('strip','center',.5,.5,.5,{id:'a',ledCount:120,dmxUniverse:72,dmxChannel:508})];
  s.duration = 6;
  s.bpm = 120;
  s.master = s.levels.center = 1;
  s.cues = ['#ffffff','#0000ff'].map((color,i): Cue => ({
    time:i*3, id:'q'+i, name:'Cue '+i, notes:'', fade:i, focus:{},
    layers:[makeLayer({effect:'solid',signal:'off',level:1,colors:[color,color,color]})],
  }));
  return s;
}
function options(before: Show, after = structuredClone(before)): TraceRequest {
  return {before,after,scope:'frame',at:1,audio:'clock',sensitivity:1};
}
it('counts each physical channel once and skips headers and universe padding on a split strip', () => {
  const q = options(rig());
  q.after.master = 0;
  const r = traceOutput(q);
  expect(r).toMatchObject({slots:360, compared:360, changed:1, universes:[72,73], released:0, assigned:0});
  expect(r.rows[0]).toMatchObject({slots:360,frames:1,first:1,last:1,
    peak:{universe:72,channel:508,from:255,to:0,beforeSlot:0,afterSlot:0}});
  expect(slotLabel(q.before,q.after,r.rows[0])).toBe('LED 1 · Red');
  expect(Object.keys(r.rows[0].attributes)).toEqual(['color']);
  expect(q.before.master).toBe(1);
});

it('separates released, acquired and reassigned slots from value changes even when all values are black', () => {
  const s = rig();
  s.master = 0;
  const q = options(s);
  q.after.fixtures[0].dmxUniverse = 120;
  let r = traceOutput(q);
  expect(r).toMatchObject({changed:0,slots:0,compared:0,assigned:360,released:360,reassigned:0});
  expect(r.rows[0]).toMatchObject({patch:'repatched',frames:0});
  q.after.fixtures[0] = {...s.fixtures[0],id:'new'};
  r = traceOutput(q);
  expect(r).toMatchObject({changed:0,slots:0,compared:360,reassigned:360});
  expect(r.rows.map(x => x.patch).sort()).toEqual(['added','removed']);
  q.after.master = 1;
  r = traceOutput(q);
  expect(r).toMatchObject({changed:2,slots:360,reassigned:360});
  expect(r.rows.map(x => x.slots)).toEqual([360,360]);
});

it('finds staggered partial overlaps by universe rather than packet offset', () => {
  const s = rig();
  const q = options(s);
  q.after.fixtures.unshift(fixture('spot','ambient',0,0,0,{id:'extra',dmxUniverse:6}));
  expect(traceOutput(q)).toMatchObject({changed:0,assigned:3,compared:360,released:0});
  q.after.fixtures[1].dmxChannel = 505;
  q.after.master = 0;
  const r = traceOutput(q);
  expect(r).toMatchObject({compared:357,slots:357,assigned:6,released:3,reassigned:357});
  const row = r.rows.find(t => t.id === 'a')!;
  expect(slotLabel(q.before,q.after,row)).toBe('LED 1 · Red → LED 2 · Red');
  expect(outside(row,s,q.after,'center')).toBe(false);
  q.after.fixtures[1].group = 'rim';
  expect(outside(row,s,q.after,'center')).toBe(true);
});

it('reports a change bleeding through the next fade and keeps a bounded activity history', () => {
  const q = options(rig());
  q.scope = 'show';
  q.after.cues[0].layers[0].level = 0;
  const update = vi.fn();
  const r = traceOutput(q,update);
  expect(r).toMatchObject({frames:240,slots:360,changed:1});
  expect(r.cues).toHaveLength(2);
  expect(r.cues[1]).toMatchObject({first:3,changed:40,count:1});
  expect(r.rows[0]).toMatchObject({first:0,last:3.975,frames:160});
  expect(r.bins).toHaveLength(48);
  expect(update).toHaveBeenLastCalledWith({done:240,total:240});
  expect(traceOutput({...q,scope:'cue'})).toMatchObject({frames:120,start:0,end:3});
  expect(traceOutput({...q,scope:'frame',at:4})).toMatchObject({slots:0,changed:0,rows:[]});
});

it('includes the recorded playback mix and ignores a dormant executor', () => {
  const s = rig();
  const e = makeExecutor(2,[s.cues[1]]);
  s.executors = [e];
  const q = options(s);
  q.after.executors![0].level = 0;
  expect(traceOutput(q).slots).toBe(0);
  q.before.take = q.after.take = [{executor:e.id,at:0,action:'go'}];
  expect(traceOutput(q).slots).toBe(240);
});

it('compares the physical, fine-channel packet of a commercial profile without counting the hold mask', () => {
  const s = rig();
  s.fixtures = [applyPersonality(fixture('moving_head','center',.4,.2,.1,{id:'a'}),vl3600(true),true)];
  const q = options(s);
  q.after.cues[0].focus.a = {pan:61,tilt:2};
  const r = traceOutput(q);
  function raw(show: Show) {
    const p = new PlayerCore(show,'timeline',()=>EMPTY_AUDIO_ANALYSIS);
    p.command('go',0);
    p.command('seek',0,1);
    const frame = p.tick(0);
    return encodeDmx(p.patch,frame.rgb,false,frame.aim).slice(10,522);
  }
  const before = raw(q.before), after = raw(q.after);
  expect(r.compared).toBe(s.fixtures[0].personality!.channels.length);
  expect(r.slots).toBeGreaterThan(0);
  expect(r.slots).toBe(before.filter((v,i) => after[i] !== v).length);
  expect(r.rows[0].attributes.position).toBeDefined();
  const peak = r.rows[0].peak!;
  expect(peak.from).toBe(before[peak.channel-1]);
  expect(peak.to).toBe(after[peak.channel-1]);
  expect(slotLabel(q.before,q.after,r.rows[0])).toBe(channelName(s.fixtures[0],peak.channel-1));
});

it('retains the smaller shutter and fixed-channel changes under a larger dimmer change', () => {
  const s = rig();
  s.fixtures = [applyPersonality(fixture('spot','center',.5,.5,.5,{id:'a',dmxUniverse:1,dmxChannel:1}),{
    name:'Test',manufacturer:'Test',mode:'Three',panRange:180,tiltRange:90,cells:1,
    channels:[{name:'Dimmer',role:'dimmer'},{name:'Gate',role:'shutterOpen',value:10},
      {name:'Reserved',role:'fixed',value:2}],
  },true)];
  const q = options(s);
  q.after.fixtures[0].enabled = false;
  const r = traceOutput(q);
  expect(r.rows[0].peak).toMatchObject({channel:1,from:255,to:0});
  expect(r.rows[0].attributes.shutter).toMatchObject({channel:2,from:10,to:0});
  expect(r.rows[0].attributes.control).toMatchObject({channel:3,from:2,to:0});
  expect(traceCsv(s,q.after,r)).toContain('Dimmer, Shutter, Fixed / off');
});

it('distinguishes a layer hidden by the backline track from a 48-strip edit in the festival show', () => {
  const s = threeVoices(), pos = {cue:6,layer:0,fixture:-1};
  const layer = buildPlan(s,pos,'cue 7 layer 1 level 0%');
  const q = options(s,layer.show);
  q.at = 32;
  q.audio = 'measured';
  expect(traceOutput(q).rows).toHaveLength(0);
  expect(layerCoverage(layer.show,layer.steps,6)).toContain('Backline strips');
  q.after = buildPlan(s,pos,'cue 7 pixels strip-rim level 0').show;
  const r = traceOutput(q);
  expect(r).toMatchObject({changed:48,slots:2128,compared:29184});
  expect(r.rows.every(row => !outside(row,s,q.after,'rim'))).toBe(true);
  q.after = buildPlan(s,pos,'cue 7 pixels matrix level 0').show;
  expect(traceOutput(q)).toMatchObject({changed:128,slots:24576});
});

it('preserves evidence in spreadsheet-safe CSV and rejects overlapping patches', () => {
  const q = options(rig());
  q.after.fixtures[0].name = '=bad,"bar"';
  q.after.master = 0;
  const csv = traceCsv(q.before,q.after,traceOutput(q),'rim');
  expect(csv).toContain('"\'=bad,""bar"""');
  expect(csv).toContain('"yes"');
  expect(csv).toContain('"LED 1 · Red",255,0');
  expect(() => traceOutput({...q,at:Infinity})).toThrow(/position/);
  expect(() => traceOutput({...q,audio:'recording'})).toThrow(/analysis/);
  q.after.fixtures.push({...q.after.fixtures[0],id:'bad'});
  expect(() => traceOutput(q)).toThrow(/Overlap/);
});
