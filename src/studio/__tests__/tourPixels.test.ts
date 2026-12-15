import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { threeVoices } from '../counterpoint';
import { measureLook } from '../balanceMeter';
import { cueChecks } from '../tourAudit';
import { isolatedBackground, isolatedExecutor } from '../executorRuntime';
import { ShowEngine } from '../engine';
import { exportCsv, importCsv } from '../exchange';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Show } from '../model';
import { pixelSurfaces } from '../pixelCommands';
import { physicalBank, pixelInput, pixelLooks } from '../pixelLook';
import { createShow } from '../presets';
import { compatibleRig } from '../setlist';
import { buildPatch } from '../patch';
import { applyTourCommands } from '../tourCommands';
import { freshTransfer, loadTransfer, serializeTransfer, tourCsv } from '../tourData';
import { recoverPixels } from '../tourPixels';
import { applyTour } from '../tourShow';

function plan(source: Show, destination = createShow('strip120'), commands = '') {
  const t = freshTransfer(source,destination);
  if (commands) t.rules = applyTourCommands(source,destination,t.rules,commands);
  return {t,...applyTour(source,destination,t.rules,t.aim,t.selection)};
}
function at(show: Show, time = 32.62, blackout = false) {
  const e = new ShowEngine();
  e.prepare(show.fixtures);
  return e.render({show, cue:show.cues[6], previous:show.cues[5], time, audio, mix:1, blackout});
}
const rgb = (show: Show, time?: number, blackout?: boolean) => at(show,time,blackout).rgb.get(show.fixtures[0].id)!;

it('projects the matched wall onto all 120 emitters and retains the silent tracks', () => {
  const source = threeVoices(), d = createShow('strip120');
  const before = JSON.stringify([source,d]);
  const {show,pixels,warnings} = plan(source,d);
  expect(JSON.stringify([source,d])).toBe(before);
  expect(show.fixtures[0].pixelFeed).toBe('matrix-center');
  expect(pixels).toMatchObject({total:96,projected:120,lost:[
    {target:'strip-rim',count:32},{target:'strip-ambient',count:32}
  ]});
  expect(warnings.some(w => w.includes('Programming retained'))).toBe(true);
  expect(pixelSurfaces(show)).toMatchObject({matrix:120,strip:0});
  expect(show.cues.map(pixelLooks)).toEqual(source.cues.map(pixelLooks));
  const frame = rgb(show);
  expect(frame).toHaveLength(360);
  expect(new Set(frame).size).toBeGreaterThan(10);
  expect(rgb(show,32.84)).not.toEqual(frame);
  expect(rgb(show,32.62,true).some(Boolean)).toBe(false);
  expect(rgb({...show,master:0}).some(Boolean)).toBe(false);
  expect(rgb({...show,levels:{...show.levels,center:0}}).some(Boolean)).toBe(false);
});

it('recovers the missing wall on a duplicate feed, leaving unique tracks, locks and pins alone', () => {
  const s = threeVoices(), d = createShow('arena');
  const {pixels,t} = plan(s,d);
  expect(pixels!.lost).toEqual([{target:'matrix',count:32}]);
  const steps = recoverPixels(pixels!,t.rules);
  expect(steps).toEqual(['feed strip-center from matrix-center']);
  expect(recoverPixels(pixels!,t.rules,k => k === 'strip-center' || k === 'strip-ambient')).toEqual([]);
  const next = plan(s,d,steps.join('\n'));
  expect(next.pixels!.lost).toEqual([]);
  expect(next.pixels!.projected).toBe(64);
  expect(next.show.fixtures.filter(f => physicalBank(f) === 'strip-center').every(f => pixelInput(f) === 'matrix-center')).toBe(true);
  const fixed = plan(s,d,'feed strip-center from layers');
  expect(recoverPixels(fixed.pixels!,fixed.t.rules)).toEqual([]);
  const strip = plan(s);
  expect(recoverPixels(strip.pixels!,strip.t.rules)).toEqual([]);
  const pinned = plan(s,createShow('strip120'),'clone 1 to 1');
  expect(pinned.pixels!.banks[0].pinned).toBe(true);
  expect(recoverPixels(pinned.pixels!,pinned.t.rules)).toEqual([]);
});

it('applies per-bank changes atomically and preserves wiring in show, patch and map exports', () => {
  const s = threeVoices(), d = createShow('strip120');
  const {show,t,links} = plan(s,d,'FEED strip-center FROM strip-ambient');
  expect(rgb(show)).not.toEqual(rgb(plan(s,d).show));
  expect(validateShow(JSON.parse(JSON.stringify(show))).fixtures[0].pixelFeed).toBe('strip-ambient');
  expect(importCsv(exportCsv(show.fixtures))[0].pixelFeed).toBe('strip-ambient');
  expect(tourCsv(s,d,links,t.selection,show.fixtures)).toContain('"strip-ambient"');
  const data = JSON.parse(serializeTransfer(s,t));
  const copy = loadTransfer(s,data);
  expect(copy.rules).toEqual(t.rules);
  expect(rgb(applyTour(s,copy.destination,copy.rules,copy.aim,copy.selection).show)).toEqual(rgb(show));
  const cmd = (x: string) => applyTourCommands(s,d,t.rules,x);
  expect(cmd('feed strip-center from auto').feeds).toBeUndefined();
  expect(cmd('clear overrides').feeds).toBeUndefined();
  expect(() => cmd('feed strip-center from layers\nfeed strip-center from auto')).toThrow(/one pixel/);
  expect(() => cmd('feed strip-floor from layers')).toThrow(/destination/);
  expect(() => cmd('feed strip-center from matrix-floor')).toThrow(/source/);
  for (const feeds of [null,{'strip-floor':'layers'},{'strip-center':'matrix-floor'},{'strip-center':42},[]])
    expect(() => loadTransfer(s,{...data,feeds})).toThrow();
  expect(t.rules.feeds).toEqual({'strip-center':'strip-ambient'});
  const bypass = plan(s,d,'feed strip-center from layers');
  expect(bypass.pixels!.lost).toHaveLength(3);
  const copyShow = structuredClone(bypass.show);
  for (const c of copyShow.cues) { delete c.pixels; delete c.pixelTracks; }
  expect(rgb(bypass.show)).toEqual(rgb(copyShow));
});

it('rebinds feeds inside a bank without resetting the physical rig between songs', () => {
  const s = threeVoices(), d = createShow('arena');
  const a = plan(s,d,'feed strip-center from matrix-center').show;
  const b = structuredClone(a);
  const bar = b.fixtures.find(f => physicalBank(f) === 'strip-rim')!;
  bar.pixelFeed = 'matrix-center';
  expect(compatibleRig(a,b)).toBe(true);
  expect(buildPatch(a.fixtures).layoutKey).toBe(buildPatch(b.fixtures).layoutKey);
  const engine = new ShowEngine();
  engine.prepare(a.fixtures);
  const sample = (show: Show) => engine.render({show,cue:show.cues[6],previous:show.cues[5],time:32.62,
    audio,mix:1,blackout:false}).rgb.get(bar.id)!.slice();
  const first = sample(a);
  const second = sample(b);
  expect(second).not.toEqual(first);
  expect(second).toEqual(at(b).rgb.get(bar.id));
  expect(sample(a)).toEqual(first);
  bar.dmxChannel++;
  expect(compatibleRig(a,b)).toBe(false);
});

it('keeps all emitted channels unchanged on an identical rig', () => {
  const s = threeVoices();
  const {show,pixels} = plan(s,structuredClone(s));
  expect(pixels!.lost).toEqual([]);
  expect(show.fixtures.some(f => f.pixelFeed)).toBe(false);
  const a = at(s), b = at(show);
  for (const f of show.fixtures) expect(b.rgb.get(f.id)).toEqual(a.rgb.get(f.id));
});

it('retains disconnected cue and executor programming for a later transfer', () => {
  const s = threeVoices();
  s.executors = [makeExecutor(11,[structuredClone(s.cues[6])])];
  const noLED = plan(s,createShow('sandstone'));
  expect(noLED.pixels).toMatchObject({banks:[],total:99});
  expect(noLED.pixels!.lost.map(t => t.count)).toEqual([33,33,33]);
  const restored = plan(noLED.show,createShow('arena'),
    'feed strip-center from matrix-center\nfeed strip-rim from strip-rim\nfeed strip-ambient from strip-ambient');
  expect(restored.pixels).toMatchObject({total:99,lost:[]});
  expect(pixelLooks(restored.show.executors![0].steps[0])).toEqual(pixelLooks(s.cues[6]));
  expect(restored.warnings.some(w => w.includes('outside the fixture map'))).toBe(true);
});

it('isolates fixed-palette playback pixels at the saved fader in the preview, audit and balance meter', () => {
  const {show} = plan(threeVoices());
  const x = makeExecutor(1,[show.cues[6]]);
  show.executors = [x];
  x.steps[0].pixels!.palette = 'ember';
  const meter = (level: number) => {
    x.level = level;
    const value = measureLook(show,{cue:0,slot:1,step:0}).zones.all.peak;
    expect(cueChecks(show,show).run(32).after.peak).toBeCloseTo(value*255);
    return value;
  };
  expect(meter(0)).toBe(0);
  expect(meter(.5)).toBeCloseTo(meter(1)/2,2);
  const e = new ShowEngine();
  e.prepare(show.fixtures);
  const step = isolatedExecutor(x,show.bpm,1);
  const frame = e.render({show,cue:isolatedBackground(step.cue),time:1,audio,mix:1,blackout:false,executors:[step]});
  expect(frame.matrixImage).toBe(true);
  expect(frame.rgb.get(show.fixtures[0].id)!.some(Boolean)).toBe(true);
});

it('leaves disabled and unassigned LEDs out of coverage and treats converging group feeds as ambiguous', () => {
  const s = threeVoices(), d = createShow('strip120');
  d.fixtures[0].enabled = false;
  const disabled = plan(s,d);
  expect(disabled.pixels!.lost).toHaveLength(3);
  expect(disabled.pixels!.projected).toBe(0);
  d.fixtures[0].enabled = true;
  const t = freshTransfer(s,d);
  t.rules.roles = {ambient:'center',rim:'center'};
  const r = applyTour(s,d,t.rules,t.aim,'roles');
  expect(r.show.fixtures[0].pixelFeed).toBe('layers');
  expect(r.warnings.some(w => w.includes('converge'))).toBe(true);
  const result = plan(s,createShow('four'));
  expect(result.show.fixtures.filter(f => f.pixelFeed === 'layers')).toHaveLength(3);
  expect(result.pixels!.total).toBe(96);
  s.fixtures[0].pixelFeed = 'strip-center';
  expect(() => validateShow(s)).toThrow(/pixel feed/);
});
