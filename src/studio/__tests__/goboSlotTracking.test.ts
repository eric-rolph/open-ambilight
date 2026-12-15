import { describe, expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { buildPatch, encodeDmx } from '../patch';
import { paintConsole } from '../consoleInput';
import { receiveRig } from '../virtualRig';
import { catalogGobo, goboSlots } from '../goboSlots';
import { mergeRig, validateShow } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { editTracking, trackingAt, trackingIssue, validateTracking } from '../tracking';

const pos = { cue: 1, layer: 0, fixture: 0 };
function head(mode: string) {
  const device = fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'lamp' });
  return applyPersonality(
    device,
    touringModes().find((p) => p.catalog === mode)!,
    true,
  );
}
function plot(mode: string) {
  const show = createShow('blank');
  show.fixtures = [head(mode)];
  show.cues = [0, 10, 20].map((time, i) => ({ ...show.cues[0], id: 'cue' + i, time }));
  show.executors = [{ ...makeExecutor(1, show.cues), trackingPriority: 15 }];
  return validateShow(show);
}

describe('Stationary factory gobo slots', () => {
  it('validates Assistant drafts against the actual drives, executor and operator protection',()=>{
    const s=plot('lucius-43');
    const draft=buildPlan(s,pos,[
      'cue 1 fixture 1 prism1 1@reverse35 track',
      'cue 2 fixture 1 prism1 macro9 only',
      'cue 2 fixture 1 secondgobo 7@index80 track',
      'executor 1 step 2 fixture 1 prism2 1@forward35 track',
    ].join('\n'));
    const next=validateShow(JSON.parse(JSON.stringify(draft.show)));
    expect(trackingAt(next.cues,next.cues[2])?.get('lamp')).toMatchObject({
      prism1:'lucius-43:1@reverse35',secondGobo:'lucius-43:7@index80',
    });
    expect(next.executors![0].steps[1].tracking!.lamp.prism2?.value).toBe('lucius-43:1@forward35');
    next.cues[1].tracking!.lamp.prism1!.protected=true;
    expect(()=>buildPlan(next,pos,'cue 2 fixture 1 prism1 macro1 only')).toThrow(/protect/i);
    expect(()=>buildPlan(plot('rivale-65'),pos,'cue 2 fixture 1 prism1 macro1 only')).toThrow();
    expect(()=>buildPlan(plot('vl3600-49'),pos,'cue 2 fixture 1 prism1 1@reverse5 track')).toThrow();
  });

  it('round trips all 104 exact wheel positions and forgets them when a frame expires', () => {
    let count = 0;
    for (const id of ['rivale-42','rivale-65','lucius-43','lucius-68','vl3600-49','vl3600-54']) {
      const show = plot(id), f = show.fixtures[0], patch = buildPatch(show.fixtures);
      const rx = {protocol:'Art-Net' as const,start:0,records:new Map()};
      const out = {rgb:new Map(),aim:new Map()};
      for (const key of ['fixedGobo','indexedGobo'] as const) for (const slot of goboSlots(f,key)) {
        const aims = new Map([[f.id,{pan:0,tilt:0,[key]:slot.value}]]);
        const wire = encodeDmx(patch,new Map([[f.id,new Uint8Array([90,90,90])]]),false,aims);
        receiveRig(wire,patch,rx);
        paintConsole(out,rx,0,patch,show);
        expect(out.aim.get(f.id)[key]).toBe(slot.value);
        paintConsole(out,undefined,1,patch,show);
        expect(out.aim.get(f.id)[key]).toBeUndefined();
        count++;
      }
    }
    expect(count).toBe(104);
  });
  it('exposes only the exact mode and documented wheel, with slot zero open', () => {
    const f = head('rivale-42');
    const rows = goboSlots(f, 'fixedGobo');
    expect(rows[0]).toEqual({ label: 'Open', value: 'rivale-42:0', byte: 0 });
    expect(rows[1]).toEqual({ label: '1 · Tunnel', value: 'rivale-42:1', byte: 14 });
    expect(rows).toHaveLength(10);
    expect(goboSlots(f, 'indexedGobo')).toHaveLength(8);
    expect(goboSlots(head('lucius-68'), 'fixedGobo').at(-1)?.byte).toBe(74);
    expect(goboSlots(head('vl3600-54'), 'fixedGobo').at(-1)?.byte).toBe(220);
    expect(goboSlots(head('vl3600-49'), 'indexedGobo').at(-1)?.byte).toBe(38);
    f.personality!.channels[0].role = 'off';
    expect(goboSlots(f, 'fixedGobo')).toEqual([]);
    expect(goboSlots(fixture('moving_head', 'truss'), 'fixedGobo')).toEqual([]);
  });

  it('keeps preview, fixed and indexed choices separate, including cue only restores and playback steps', () => {
    const s = plot('vl3600-49');
    const p = buildPlan(
      s,
      pos,
      [
        'cue 1 fixture 1 gobo dots track',
        'cue 1 fixture 1 fixedgobo 10 track',
        'cue 2 fixture 1 indexedgobo 7 only',
        'executor 1 step 2 fixture 1 indexedgobo 0 track',
      ].join('\n'),
    );
    const { cues, executors } = validateShow(JSON.parse(JSON.stringify(p.show)));
    expect(trackingAt(cues, cues[1])?.get('lamp')).toEqual({
      fixedGobo: 'vl3600-49:10',
      indexedGobo: 'vl3600-49:7',
      gobo: 'dots',
    });
    expect(trackingAt(cues, cues[2])?.get('lamp')).toEqual({ fixedGobo: 'vl3600-49:10', gobo: 'dots' });
    expect(cues[2].tracking?.lamp.indexedGobo).toMatchObject({ kind: 'restore', value: null });
    expect(executors![0].steps[1].tracking?.lamp.indexedGobo?.value).toBe('vl3600-49:0');
    expect(p.steps[1].detail).toMatch(/Pipes breakup.*Physical wheel/);
    expect(p.steps[2].detail).toMatch(/On the rocks/);
    expect(() => mergeRig(p.show, [head('vl3600-54')])).toThrow(/factory mode/i);
  });

  it('rejects unsupported wheels, unverified positions, raw bytes and protected overrides', () => {
    const s = plot('rivale-42');
    for (const choice of [
      'indexedgobo 8',
      'fixedgobo 10',
      'fixedgobo 14',
      'fixedgobo 1.0',
      'fixedgobo dots',
      'fixedgobo rivale-42:1',
    ]) {
      expect(() => buildPlan(s, pos, 'cue 2 fixture 1 ' + choice + ' track')).toThrow();
    }
    for (const value of [14, '14', 'rivale-42:14', 'rivale-42:01', 'unknown:1', 'vl3600-54:11']) {
      expect(catalogGobo('fixedGobo', value)).toBeUndefined();
      const row = { lamp: { fixedGobo: { value, owner: 'assistant', kind: 'move' } } };
      expect(() => validateTracking(row, new Set(['lamp']))).toThrow(/gobo/i);
    }
    expect(trackingIssue(s.fixtures[0], 'fixedGobo', 'lucius-43:1')).toBeTruthy();
    s.cues = editTracking(s.cues, {
      id: 'lamp',
      index: 0,
      attr: 'fixedGobo',
      value: 'rivale-42:1',
      owner: 'operator',
      operation: 'track',
    });
    expect(() => buildPlan(s, pos, 'cue 2 fixture 1 fixedgobo 3 only')).toThrow(/protected/i);
    expect(() => buildPlan(s, pos, 'cue 2 fixture 1 gobo open only')).not.toThrow();
  });
});
