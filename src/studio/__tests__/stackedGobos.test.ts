import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { equipment, matchedPose } from '../equipment';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { goboSlots, previewWheels, projectedMasks, wheelSelector } from '../goboSlots';
import { blendPose, HeadDrive } from '../heads';
import { validateShow } from '../model';
import { extraTransmission, lightRig } from '../optics';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { vl3600 } from '../vl3600';

const lamp = (catalog = 'lucius-68') => applyPersonality(
  fixture('moving_head', 'truss', .5, .1, .4, { id:'lamp' }),
  touringModes().find(p => p.catalog === catalog)!, true,
);
const pose = {
  pan: 0, tilt: 15, gobo: 'prism' as const, indexedGobo: 'lucius-68:2@forward25',
  secondGobo: 'lucius-68:3@reverse50', fixedGobo: 'lucius-68:4',
};

describe('Gobos in series', () => {
  it('retains every simultaneous insert on all six reviewed modes, in the same order on every seek', () => {
    for (const mode of ['lucius-43','lucius-68','rivale-42','rivale-65','vl3600-49','vl3600-54']) {
      const f = lamp(mode);
      const wheels = previewWheels(f);
      const selected = { fixedGobo: mode+':1', indexedGobo: mode+':2', secondGobo: mode+':3' };
      const expected = mode.startsWith('rivale') ? ['indexedGobo','fixedGobo'] : ['indexedGobo','secondGobo','fixedGobo'];
      const images = projectedMasks(wheels,selected,3);
      expect(images.map(x=>x.wheel)).toEqual(expected);
      for (const image of images) {
        expect(image.value).toBe(selected[image.wheel]);
        expect(image.gobo).not.toBe('open');
        expect(projectedMasks(wheels,{ ...selected,[image.wheel]: mode+':0' },3))
          .toEqual(images.filter(x=>x.wheel!==image.wheel));
      }
      expect(projectedMasks(wheels,selected,19)).toEqual(images);
    }
  });

  it('resolves patch defaults and explicit opens on a per-wheel basis without treating generic shapes as glass', () => {
    const f = lamp();
    for (const key of ['fixedGobo','indexedGobo','secondGobo'] as const) {
      f.personality!.channels[wheelSelector(f.personality!,key)].value = goboSlots(f,key)[2].byte;
    }
    const spec = equipment(f);
    const all = matchedPose(f,{pan:0,tilt:0},spec);
    expect(all.extraGobos?.map(x=>x.wheel)).toEqual(['secondGobo','fixedGobo']);
    const opened = matchedPose(f,{ ...all, indexedGobo:'lucius-68:0', secondGobo:'lucius-68:0' },spec);
    expect(opened.gobo).toBe('bars');
    expect(opened.extraGobos).toBeUndefined();
    const generic = fixture('moving_head','truss');
    const blank = matchedPose(generic,all,equipment(generic));
    expect(blank.gobo).toBeUndefined();
    expect(blank.extraGobos).toBeUndefined();
    expect(extraTransmission(all)).toBeLessThan(extraTransmission(opened));
    expect(extraTransmission(opened)).toBe(1);
  });

  it('keeps independent rotational clocks through smoothing, per-wheel fades and out-of-order seeks', () => {
    const f = lamp(), spec = equipment(f);
    const at = (t:number) => matchedPose(f,pose,spec,t);
    const first = at(0), next = at(1);
    expect(next.rotation! - first.rotation!).toBeCloseTo(Math.PI/2);
    expect(next.extraGobos![0].rotation-first.extraGobos![0].rotation).toBeCloseTo(-Math.PI);
    expect(next.extraGobos![1]).toEqual(first.extraGobos![1]);
    const drive = new HeadDrive(first);
    drive.update(first,0);
    const smoothed = drive.update({...next, pan:45},.05);
    expect(smoothed.pan).toBeLessThan(45);
    expect(smoothed.extraGobos).toEqual(next.extraGobos);
    expect(at(0)).toEqual(first);
    const mixed = blendPose(f, pose, { ...pose, fixedGobo:'lucius-68:0', secondGobo:'lucius-68:0' },
      .5,.5,{pan:.5,tilt:.5,zoom:.5,frost:.5,iris:.5,framing:.5,gobo:.5,fixedGobo:.5,secondGobo:.49});
    expect(matchedPose(f,mixed,spec,1).extraGobos).toEqual([next.extraGobos![0]]);
    expect(extraTransmission(matchedPose(f,mixed,spec,1))).toBeGreaterThan(extraTransmission(next));
  });

  it('freezes VLFX between steps and declines unsupported motor commands on static profiles', () => {
    const mode = 'vl3600-54';
    const wheels = previewWheels(lamp(mode));
    const inserts = { fixedGobo:mode+':1', indexedGobo:mode+':2@index50', secondGobo:mode+':3@stepreverse100' };
    const at = (t:number) => projectedMasks(wheels, inserts, t);
    expect(at(.08)).toEqual(at(0));
    expect(at(.09)[1].rotation-at(0)[1].rotation).toBeCloseTo(-Math.PI/6);
    expect(at(.09)[0]).toEqual(at(0)[0]);
    const legacy = applyPersonality(fixture('moving_head','truss'),vl3600(true,true),true);
    const images = projectedMasks(previewWheels(legacy),inserts,.09);
    expect(images.map(x=>x.wheel)).toEqual(['fixedGobo']);
  });

  it('clips the Canvas projection with both additional inserts before painting the primary mask', () => {
    const f = lamp();
    const aim = matchedPose(f,{ ...pose, fixedGobo:'lucius-68:1', tilt:-90 },equipment(f),.2);
    const events: unknown[] = [];
    const g = new Proxy({
      createRadialGradient: () => ({ addColorStop() {} }),
      clip: (rule: unknown) => events.push(rule),
      rotate: (angle: number) => events.push(angle),
      fill: () => events.push('fill'),
    }, { get: (obj,k) => Reflect.get(obj,k) ?? (()=>{}) }) as unknown as CanvasRenderingContext2D;
    const wall = {} as Path2D;
    lightRig(g, (x,y) => ({x:x*400,y:y*300}), {width:12,height:8,depth:6},
      [{f, p:{x:200,y:30}, b:Uint8Array.of(255,225,200), aim}],
      1, false, false, {} as Path2D, wall);
    const [secondary,fixed] = aim.extraGobos!;
    expect(events.slice(0,9)).toEqual([wall,secondary.rotation,undefined,-secondary.rotation,
      fixed.rotation,'evenodd',-fixed.rotation,aim.rotation,'fill']);
  });

  it('mixes playback and cue wheels while keeping output and unmatched artwork independent', () => {
    const show = createShow('blank'), f = lamp(), q = show.cues[0];
    show.fixtures = [f];
    show.master = show.levels.truss = 1;
    q.layers = [makeLayer({target:'all',movement:'hold',gobo:'prism',level:1})];
    q.tracking = {lamp:{
      fixedGobo:{kind:'move',owner:'operator',value:pose.fixedGobo},
      indexedGobo:{kind:'move',owner:'operator',value:pose.indexedGobo},
    }};
    const bus = { ...makeExecutor(1,[q]), trackingPriority:30, attack:0, release:0 };
    bus.steps[0].fade = 0;
    bus.steps[0].tracking = {lamp:{secondGobo:{kind:'move',owner:'operator',value:pose.secondGobo}}};
    show.executors = [bus];
    validateShow(show);
    const rack = new PlaybackRack(), engine = new ShowEngine(), patch = buildPatch(show.fixtures);
    engine.prepare(show.fixtures);
    rack.change(bus,'go',1,show.bpm);
    const executors = rack.advance(1,show.bpm);
    function render(matched:boolean, motors:boolean) {
      show.equipmentPreview = matched;
      show.outputAimPreview = motors;
      const frame = engine.render({show, cue:q, time:1, audio, blackout:false, mix:1, executors});
      const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
      expect(engine.outputAim.get('lamp')!.extraGobos).toBeUndefined();
      return {wire, aim:frame.aim.get('lamp')!};
    }
    const generic=render(false,false), matched=render(true,false), motor=render(false,true);
    expect(generic.aim.gobo).toBe('prism');
    expect(generic.aim.extraGobos).toBeUndefined();
    for (const frame of [matched,motor]) {
      expect(frame.wire).toEqual(generic.wire);
      expect(frame.aim.gobo).toBe('bars');
      expect(frame.aim.extraGobos?.map(x=>x.value)).toEqual([pose.secondGobo, pose.fixedGobo]);
    }
  });
});
