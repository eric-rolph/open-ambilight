import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { equipment, matchedPose } from '../equipment';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { goboSlots, goboWheels, isPrism } from '../goboSlots';
import { patterns, validateShow } from '../model';
import { projectedName } from '../heads';
import { buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';

function lamp(id: string) {
  const profile = touringModes().find(p => p.catalog === id)!;
  return applyPersonality(fixture('moving_head', 'truss', 0.4, 0.4, 0.4, { id: 'lamp' }), profile, true);
}

describe('Matched stationary wheel preview', () => {
  it('uses a stationary shader approximation for every reviewed detent and leaves Open clear', () => {
    let positions = 0;
    for (const mode of ['rivale-42', 'rivale-65', 'lucius-43', 'lucius-68', 'vl3600-49', 'vl3600-54']) {
      const f = lamp(mode);
      const spec = equipment(f);
      for (const key of goboWheels.filter(k => !isPrism(k))) for (const slot of goboSlots(f, key)) {
        const input = { pan: 0, tilt: 0, gobo: 'prism' as const, rotation: 3, [key]: slot.value };
        const aim = matchedPose(f, input, spec);
        if (slot.label === 'Open') expect(aim.gobo).toBeUndefined();
        else {
          expect(['iris', 'prism', 'bars', 'dots', 'petals', 'triangles', 'squares']).toContain(aim.gobo);
          expect(aim.rotation).toBe(matchedPose(f, { ...input, rotation: 8 }, spec).rotation);
          expect(Number.isFinite(aim.rotation)).toBe(true);
        }
        expect(input).toMatchObject({ gobo: 'prism', rotation: 3, [key]: slot.value });
        positions++;
      }
    }
    expect(positions).toBe(128);
  });

  it.each(['rivale-42','rivale-65'])('previews the named geometry on %s without adding generic command choices', mode => {
    const f = lamp(mode), spec = equipment(f);
    for (const [slot, gobo, label] of [[3,'triangles','Nested triangle'], [6,'squares','Circle of squares']] as const) {
      const selected = { pan:0, tilt:0, indexedGobo:mode+':'+slot+'@forward25', fixedGobo:mode+':1' };
      const start = matchedPose(f,selected,spec,0), turn = matchedPose(f,selected,spec,1);
      expect(start.gobo).toBe(gobo);
      expect(projectedName(start.gobo)).toBe(label);
      expect(start.extraGobos?.[0].gobo).toBe('iris');
      expect(turn.rotation! - start.rotation!).toBeCloseTo(Math.PI/2);
      expect(patterns).not.toHaveProperty(gobo);
    }
  });

  it('prepares patched values once and never infers glass from another mode or an invalid map', () => {
    const f = lamp('rivale-42');
    const channel = f.personality!.channels.find(c => c.name === 'Fixed gobo')!;
    channel.value = 14;
    const spec = equipment(f);
    const idle = { pan: 0, tilt: 0 };
    expect(matchedPose(f, idle, spec).gobo).toBe('iris');
    expect(matchedPose(f, { ...idle, fixedGobo: 'lucius-43:3' }, spec).gobo).toBe('iris');
    expect(matchedPose(f, { ...idle, fixedGobo: 'rivale-42:0' }, spec).gobo).toBeUndefined();
    channel.value = 215;
    expect(matchedPose(f, idle, spec).gobo).toBe('iris');
    expect(matchedPose(f, idle, equipment(f)).gobo).toBeUndefined();
  });

  it('lets a playback take a single prism while the main stack keeps its other optics', () => {
    const show = createShow('blank');
    const f = lamp('lucius-68');
    show.fixtures = [f];
    show.master = show.levels.truss = 1;
    const q = show.cues[0];
    q.layers = [makeLayer({target:'all',level:1,movement:'hold',effect:'solid',colors:['#ffffff','#ffffff','#ffffff']})];
    q.tracking = { lamp: {
      prism1:{kind:'move',owner:'operator',value:'lucius-68:1@forward100'},
      prism2:{kind:'move',owner:'operator',value:'lucius-68:1@reverse100'},
      secondGobo:{kind:'move',owner:'operator',value:'lucius-68:5@index50'},
    }};
    const bus = { ...makeExecutor(1,[q,q]),trackingPriority:30,attack:0,release:0 };
    bus.steps[0].tracking = {lamp:{prism1:{kind:'move',owner:'operator',value:'lucius-68:macro16'}}};
    bus.steps[1].tracking = {lamp:{prism1:{kind:'move',owner:'operator',value:'lucius-68:0'}}};
    bus.steps.forEach(step=>step.fade=0);
    show.executors = [bus];
    validateShow(show);
    const rack = new PlaybackRack(), engine = new ShowEngine(), patch=buildPatch(show.fixtures);
    engine.prepare(show.fixtures);
    function check(time:number, circular:number[]){
      const executors = rack.advance(time, show.bpm);
      const frame = engine.render({show, cue:q, time, audio, blackout:false, mix:1, executors});
      const slots = encodeDmx(patch, frame.rgb, false, engine.outputAim).slice(10);
      expect(Array.from(slots.slice(17,20))).toEqual([54,64,0]);
      expect(Array.from(slots.slice(22,28))).toEqual([...circular,160,255,255]);
      expect(frame.aim.get('lamp')?.prism1).toBe(engine.outputAim.get('lamp')?.prism1);
    }
    check(0,[96,128,0]);
    rack.change(bus,'go',1,show.bpm);
    check(1,[252,0,0]);
    rack.change(bus,'go',2,show.bpm);
    check(2,[0,0,0]);
    rack.change(bus,'off',3,show.bpm);
    check(3,[96,128,0]);
  });

  it('follows main, playback, Open and release while keeping both physical wheels byte-identical', () => {
    const show = createShow('blank');
    const f = lamp('vl3600-49');
    show.fixtures = [f];
    show.master = show.levels.truss = 1;
    const q = show.cues[0];
    q.layers = [makeLayer({ target: 'all', level: 1, movement: 'hold', gobo: 'prism' })];
    q.tracking = { lamp: { fixedGobo: { kind: 'move', owner: 'operator', value: 'vl3600-49:1' } } };
    const bus = { ...makeExecutor(1, [q, q]), trackingPriority: 30, attack: 0, release: 0 };
    bus.steps[0].tracking = { lamp: { indexedGobo: { kind: 'move', owner: 'operator', value: 'vl3600-49:4' } } };
    bus.steps[1].tracking = { lamp: { indexedGobo: { kind: 'move', owner: 'operator', value: 'vl3600-49:0' } } };
    bus.steps.forEach(step => step.fade = 0);
    show.executors = [bus];
    validateShow(show);
    const rack = new PlaybackRack(), engine = new ShowEngine();
    const patch = buildPatch(show.fixtures);
    engine.prepare(show.fixtures);
    function check(time: number, pattern: string, indexed: number) {
      const executors = rack.advance(time, show.bpm);
      function render(matched: boolean) {
        show.equipmentPreview = matched;
        const frame = engine.render({ show, cue: q, time, audio, blackout: false, mix: 1, executors });
        const wire = encodeDmx(patch, frame.rgb, false, engine.outputAim);
        return { wire, aim: frame.aim.get(f.id)!, motor: engine.outputAim.get(f.id)! };
      }
      const off = render(false), on = render(true);
      expect(off.aim.gobo).toBe('prism');
      expect(on.aim.gobo).toBe(pattern);
      expect(on.motor).toEqual(off.motor);
      expect(on.wire).toEqual(off.wire);
      const slot = (name: string) => on.wire[10 + f.personality!.channels.findIndex(c => c.name === name)];
      expect(slot('Fixed gobo')).toBe(31);
      expect(slot('Indexed gobo')).toBe(indexed);
    }
    check(0, 'petals', 0);
    rack.change(bus, 'go', 1, show.bpm);
    check(1, 'bars', 23);
    rack.change(bus, 'go', 2, show.bpm);
    check(2, 'petals', 0);
    rack.change(bus, 'off', 3, show.bpm);
    check(3, 'petals', 0);
  });
});
