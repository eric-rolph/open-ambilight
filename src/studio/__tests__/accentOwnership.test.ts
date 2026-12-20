import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { neutralArc } from '../arcLook';
import { cadChannelSource } from '../cadChannelSource';
import { productionContext } from '../cadProduction';
import { ShowEngine } from '../engine';
import { bindSequence, makeExecutor } from '../executorDesign';
import { auditionExecutor } from '../executorRuntime';
import { resolveSequence } from '../executors';
import { sampleCadCue } from '../mvrCadPreview';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { setKept } from '../programFields';
import { assertProgramKept, guardProgram, rebuildProgram, reviewProgram } from '../programming';
import { buildPlan } from '../showPlan';

function rig() {
  const s = createShow('blank');
  const cobra = factory.find(p => p.catalog === 'ayrton-cobra-39')!;
  s.fixtures = ['left', 'right'].map((id, i) => applyPersonality(
    fixture('moving_head', 'truss', .2 + i * .6, .3, .4, { id, name:id, dmxChannel:1 + i * 100 }), cobra, true,
  ));
  s.cues[0].layers = [makeLayer({
    name:'Hold', mask:['left'], panSpin:0, tiltSpin:0, strobe:{mode:'open',rate:0},
    program:{origin:'assistant',fields:{panSpin:'operator',tiltSpin:'operator',strobe:'operator'}},
  })];
  return s;
}

describe('effective ownership of a protected shutter or motor', () => {
  it.each(['panSpin', 'tiltSpin', 'strobe'] as const)('refuses a new higher layer that takes over %s after regeneration', (field) => {
    const s = rig();
    const draft = structuredClone(s);
    draft.cues[0].layers.unshift(makeLayer({
      name:'Burst', target:'truss', [field]:field === 'strobe' ? {mode:'pulse',rate:14} : .5,
    }));
    draft.cues = rebuildProgram(s.cues, draft.cues);
    expect(draft.cues[0].layers[1][field]).toEqual(s.cues[0].layers[0][field]);
    expect(sampleCadCue(draft, {index:0}, .25).outputAim.get('left')?.[field]).not.toEqual(s.cues[0].layers[0][field]);
    const issue = new RegExp('Hold.*' + field + '.*left', 'i');
    expect(() => guardProgram(s, draft)).toThrow(issue);
    expect(() => assertProgramKept(s.cues, draft.cues, 120, 120, s.fixtures)).toThrow(issue);
    const result = reviewProgram(s.cues, draft.cues, 120, 120, s.fixtures);
    expect(result.ok).toBe(false);
    expect(result.conflicts[0]).toMatchObject({ index:0, message:expect.stringMatching(issue) });
    setKept(s.cues[0].layers[0], field, false);
    expect(() => guardProgram(s, draft)).not.toThrow();
  });

  it('checks changes in both directions, dormant settings and each receiver independently', () => {
    const s = rig();
    const draft = structuredClone(s);
    draft.cues[0].layers[0].level = 0;
    expect(() => guardProgram(s, draft)).toThrow(/Protected panSpin/);
    expect(() => guardProgram(draft, s)).toThrow(/Protected panSpin/);
    const held = draft.cues[0].layers[0];
    held.level = .6;
    const added = makeLayer({mask:['right'], panSpin:-.7});
    draft.cues[0].layers.unshift(added);
    expect(() => guardProgram(s, draft)).not.toThrow();
    added.mask = ['right', 'left'];
    added.enabled = false;
    expect(() => guardProgram(s, draft)).not.toThrow();
    added.enabled = true;
    s.fixtures[0].enabled = false;
    expect(() => guardProgram(s, draft)).toThrow(/panSpin/);
  });

  it('checks independent playback owners, including positive changes over an explicit stop', () => {
    const s = rig();
    const x = makeExecutor(5, [s.cues[0]]);
    x.motion = true;
    s.executors = [x];
    const next = structuredClone(s);
    next.executors![0].steps[0].layers.unshift(makeLayer({ tiltSpin: .25 }));
    expect(() => guardProgram(s, next)).toThrow(/Playback 5.*tiltSpin/);
    x.trackingPriority = 1;
    next.executors![0].trackingPriority = 1;
    expect(() => guardProgram(s, next)).not.toThrow();
  });

  it('checks the proposed rig by ID, including group moves, removals and explicit masks', () => {
    const s = rig();
    const cue = s.cues[0];
    const plan = (command: string) => buildPlan(s, { cue:0, layer:0, fixture:0 }, command);
    s.fixtures[1].group = 'floor';
    const hold = cue.layers[0];
    cue.layers.push(makeLayer({ target:'all', panSpin:.5, tiltSpin:-.5, strobe:{mode:'pulse', rate:12}, program:{origin:'assistant'} }));
    expect(() => plan('fixtures 1 group floor')).not.toThrow();
    delete hold.mask;
    hold.target = 'truss';
    expect(() => plan('fixtures 1 group floor')).toThrow(/panSpin.*left/);
    expect(() => plan('fixtures 2 group truss')).toThrow(/panSpin.*right/);
    expect(() => plan('fixtures 1 remove')).toThrow(/panSpin.*left/);
    expect(() => guardProgram(s, {...s, fixtures:[...s.fixtures].reverse()})).not.toThrow();
    hold.program = {origin:'assistant'};
    setKept(cue, 'layers', true);
    expect(() => plan('cue 1 layer 1 level 0%')).toThrow(/panSpin/);
    setKept(cue, 'layers', false);
    cue.arc = {...neutralArc(), locked:true};
    expect(() => plan('fixtures 1 group floor')).toThrow(/panSpin/);
  });

  it('keeps each playback in control even when two playbacks share the steps', () => {
    const s = rig();
    const source = makeExecutor(1, [s.cues[0]]);
    const linked = bindSequence(makeExecutor(2, [s.cues[0]]), [source], 1);
    linked.motion = source.motion = true;
    s.executors = [source, linked];
    const row = { index:0, slot:2 };
    expect(sampleCadCue(s, row, .25).outputAim.get('left')?.panSpin).toBe(0);
    expect(cadChannelSource(s, row, 0, 5)[0].lines[0]).toMatch(/Hold.*Stop.*Operator.*Protected/);
    for (const n of [1, 2]) {
      for (const command of ['motion off','level 0%']) {
        expect(() => buildPlan(s, { cue:0, layer:0, fixture:0 }, 'executor ' + n + ' ' + command))
          .toThrow(new RegExp('Playback ' + n + '.*panSpin'));
      }
    }
    // The isolated playback alone hides this regression. Even a 1% loss
    // can let a lower-priority motor through an explicit stop.
    s.cues[0].layers = [makeLayer({ panSpin:.5, tiltSpin:-.5, strobe:{mode:'strobe',rate:12} })];
    const next = structuredClone(s);
    const mixed = (level:number) => {
      next.executors![1].level = level;
      const engine = new ShowEngine();
      engine.prepare(next.fixtures);
      const follower = resolveSequence(next.executors![1], next.executors!);
      const frame = engine.render({
        show:next, cue:next.cues[0], time:1, mix:1, blackout:false, audio:EMPTY_AUDIO_ANALYSIS,
        executors:[auditionExecutor(follower, next.bpm, 1, 1)],
      });
      return [...encodeDmx(buildPatch(next.fixtures), frame.rgb, false, engine.outputAim).slice(15,18)];
    };
    expect(mixed(1)).toEqual([0,0,15]);
    expect(() => guardProgram(s, next)).not.toThrow();
    expect(mixed(.99)).toEqual([128,194,15]);
    expect(() => guardProgram(s, next)).toThrow(/Playback 2.*Protected/);
    expect(mixed(.75)).toEqual([136,202,15]);
    expect(() => guardProgram(s, next)).toThrow(/Playback 2.*Protected/);
    next.executors![1].level = 0;
    expect(cadChannelSource(next, row, 0, 5)[0].lines[0]).toContain('Fader at zero');
  });

  it('protects continuous tube blending and the independent shutter switch at half fader', () => {
    const s = rig();
    const layer = s.cues[0].layers[0];
    delete layer.panSpin;
    delete layer.tiltSpin;
    const x = makeExecutor(4, [s.cues[0]]);
    x.motion = true;
    s.executors = [x];
    const set = (level:number) => guardProgram(s, { ...s, executors:[{...x,level}] });
    expect(() => set(.5)).not.toThrow();
    expect(() => set(.49)).toThrow(/Protected strobe/);
    s.fixtures[0] = applyPersonality(s.fixtures[0], factory.find(p => p.catalog === 'jdc1-normal-23')!, true);
    x.steps[0].layers[0].strobe!.tube = 0;
    expect(() => set(.99)).toThrow(/Protected strobe/);
  });

  it('summarizes active mappings and held controls without exposing names, masks or patch addresses', () => {
    const s = rig();
    s.fixtures[0].enabled = false;
    const text = productionContext(s);
    expect(text).toContain('"strobeHzMapped":1');
    expect(text).toContain('"panSpin":1,"tiltSpin":1');
    expect(text).toContain('"beamDimmer":0');
    expect(text).toContain('including stops and removals {"strobe":1,"panSpin":1,"tiltSpin":1}');
    expect(text).not.toMatch(/Hold|left|right|dmxChannel|ayrton-cobra|mask/);
  });

  it('protects an uncredited active flash until the operator releases it', () => {
    const s = rig();
    const hold = s.cues[0].layers[0];
    delete hold.program;
    const next = structuredClone(s);
    next.cues[0].layers.unshift(makeLayer({strobe:{mode:'pulse',rate:3}}));
    expect(() => guardProgram(s, next)).toThrow(/strobe/);
    setKept(hold, 'strobe', false);
    expect(() => guardProgram(s, next)).not.toThrow();
  });
});
