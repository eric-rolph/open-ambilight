import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { editTracking, editTrackingBatch, trackingAt } from '../tracking';
import { editTrackingRange } from '../trackingRange';
import { PlayerCore } from '../playerCore';
import { encodeDmx } from '../patch';
import { receiveRig } from '../virtualRig';
import { paintConsole } from '../consoleInput';

function plot() {
  const s = createShow('blank');
  const profiles = touringModes();
  s.master = s.levels.truss = 1;
  s.fixtures = ['rivale-42', 'rivale-65', 'rivale-42', 'lucius-68'].map((mode, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.2 * i, 0.2, 0.8,
      { id: 'f' + i, dmxChannel: i * 70 + 1 }), profiles.find(p => p.catalog === mode)!, true));
  s.fixtures.push(...['left','right'].map((id,i) => fixture('strip','truss',0.3,0.2,0.7,
    { id, dmxChannel: 300 + 24 * i, ledCount: 8 })));
  s.cues = [0,5,10,15].map((time,i) => ({ ...s.cues[0], time, id: 'cue' + i, fade: 0 }));
  return validateShow(s);
}
const spread = { index: 1, fixture: 0, fixtures: '1-3', attr: 'pan', value: -30, end: 30, operation: 'only' } as const;
const cells = { index: 1, fixture: 4, fixtures: '5,6', cells: '3-1', attr: 'cell:1:level',
  operation: 'track', value: 0.1, end: 0.6 } as const;

describe('Range editing across fixture and cell programming', () => {
  it('previews assistant fans and physical wheel assignments, refusing any protected or incompatible member', () => {
    const s = plot();
    s.executors = [{ ...makeExecutor(2, s.cues), trackingPriority: 50 }];
    const pos = { cue: 0, fixture: 0, layer: 0 };
    const draft = buildPlan(s, pos, [
      'cue 2 fixtures 3-1 pan -20 to 20 only',
      'cue 2 fixtures 1-3 indexedgobo 2@reverse33 track',
      'executor 2 step 1 fixtures 5-6 cells 2-1 level 10% to 70% track',
      'executor 2 step 2 fixtures 5-6 cells 1-2 color #3200ff only',
    ].join('\n'));
    const main = draft.show.cues;
    expect(main[1].tracking!.f0.pan).toMatchObject({ owner: 'assistant', value: 20 });
    expect(main[1].tracking!.f1.pan?.value).toBe(0);
    expect(main[1].tracking!.f1.indexedGobo?.value).toBe('rivale-65:2@reverse33');
    expect(main[2].tracking!.f2.pan?.kind).toBe('restore');
    const steps = draft.show.executors![0].steps;
    expect(steps[0].tracking!.left['cell:2:level']?.value).toBe(0.1);
    expect(steps[0].tracking!.right['cell:1:level']?.value).toBe(0.7);
    expect(steps[1].tracking!.right['cell:2:color']?.value).toBe('#3200ff');
    expect(steps[2].tracking!.right['cell:2:color']?.value).toBeNull();
    s.cues = editTracking(s.cues, { id:'f1', attr:'pan', index:0, value:13, operation:'track', owner:'operator' });
    const before = structuredClone(s);
    expect(() => buildPlan(s,pos,'cue 2 fixtures 3-1 pan -20 to 20 only')).toThrow(/protected pan/i);
    expect(() => buildPlan(s,pos,'cue 2 fixtures 1-4 indexedgobo 2 track')).toThrow(/matching wheel/);
    expect(() => buildPlan(s,pos,'cue 2 fixtures 1-3 gobo bars to dots only')).toThrow(/numeric/);
    expect(s).toEqual(before);
  });
  it('preserves individual baselines, next instructions and AI protection for every target', () => {
    const s = plot();
    s.cues = editTrackingBatch(s.cues, [
      { id:'f0', attr:'pan', index:0, value:13, operation:'track', owner:'operator' },
      { id:'f1', attr:'pan', index:2, value:22, operation:'track', owner:'assistant' },
    ]);
    const original = structuredClone(s);
    const result = editTrackingRange(s.cues, s.fixtures, spread);
    expect(result).toMatchObject({ changed:3, count:3, restores:2 });
    expect(s).toEqual(original);
    expect(result.cues[2].tracking!.f1).toBe(s.cues[2].tracking!.f1);
    s.cues = result.cues;
    expect(s.cues[2].tracking!.f1).toEqual(original.cues[2].tracking!.f1);
    expect(s.cues[2].tracking!.f0.pan).toMatchObject({ kind:'restore', value:13, protected:true });
    expect(s.cues[2].tracking!.f2.pan).toMatchObject({ kind:'restore', value:null });
    for (const n of [1,2,3]) {
      expect(() => buildPlan(s, {cue:1,layer:0,fixture:0}, 'cue 2 fixture ' + n + ' pan 10 track')).toThrow(/protected/i);
    }
    for (const operation of ['block','release','clear'] as const) {
      s.cues = editTrackingRange(s.cues, s.fixtures, { ...spread, index:3, end:undefined, operation }).cues;
      const row = trackingAt(s.cues,s.cues[3]);
      expect(row?.get('f0')?.pan).toBe(operation === 'release' ? undefined : 13);
      expect(row?.get('f1')?.pan).toBe(operation === 'release' ? undefined : 22);
    }
  });

  it('round trips position, zoom and matching physical wheel slots through the standalone player and receiver', () => {
    const s = plot();
    for (const edit of [spread, { ...spread, attr:'tilt', value:3, end:9 },
      { ...spread, attr:'zoom', value:10, end:20 },
      { ...spread, attr:'indexedGobo', value:'rivale-42:2@reverse33', end:undefined },
      { ...spread, attr:'level', value:0.8, end:undefined }] as const)
      s.cues = editTrackingRange(s.cues, s.fixtures, edit).cues;
    const saved = validateShow(JSON.parse(JSON.stringify(s)));
    const player = new PlayerCore(saved, 'timeline', () => audio);
    player.command('go', 0);
    const frame = player.tick(6000);
    const wire = encodeDmx(player.patch, frame.rgb, false, frame.aim);
    const receiver = {protocol:'Art-Net' as const,start:0,records:new Map()};
    const out = {rgb:new Map(),aim:new Map()};
    receiveRig(wire,player.patch,receiver);
    paintConsole(out,receiver,0,player.patch,saved);
    for (let i=0;i<3;i++) {
      const aim = out.aim.get('f'+i);
      expect(aim.pan).toBeCloseTo(-30+30*i, 2);
      expect(aim.tilt).toBeCloseTo(3+3*i, 2);
      expect(aim.zoom).toBeCloseTo(10+5*i, 1);
      expect(aim.indexedGobo).toBe((i===1 ? 'rivale-65' : 'rivale-42') + ':2@reverse33');
    }
  });

  it('distributes values in typed order across strips, including playback steps, without touching their fixture defaults', () => {
    const s = plot();
    const x = { ...makeExecutor(1,s.cues), trackingPriority:5 };
    s.executors = [x];
    x.steps = editTracking(x.steps, { id:'left', attr:'level', operation:'track', value:0.7, index:0, owner:'operator' });
    x.steps = editTrackingRange(x.steps,s.fixtures,cells).cues;
    x.steps = editTrackingRange(x.steps,s.fixtures,{ ...cells, attr:'cell:1:color', value:'#1122AB', end:undefined }).cues;
    validateShow(s);
    const state = trackingAt(x.steps, x.steps[2])!;
    expect(state.get('left')?.level).toBe(0.7);
    expect(state.get('left')?.cells?.get(3)).toEqual({level:0.1,color:'#1122ab'});
    expect(state.get('left')?.cells?.get(2)?.level).toBe(0.2);
    expect(state.get('right')?.cells?.get(1)).toEqual({level:0.6,color:'#1122ab'});
    expect(state.get('right')?.cells?.get(4)).toBeUndefined();
    expect(s.cues.every(q=>!q.tracking)).toBe(true);
  });

  it('refuses ambiguous, unavailable and incompatible targets atomically', () => {
    const s=plot(), original=structuredClone(s);
    for (const fixtures of ['0','1-2,2','1-7','1-2,','1-5','2-3'])
      expect(()=>editTrackingRange(s.cues,s.fixtures,{...spread,fixtures})).toThrow();
    expect(()=>editTrackingRange(s.cues,s.fixtures,{...spread, fixtures:'1-4', attr:'indexedGobo',
      value:'rivale-42:1',end:undefined})).toThrow(/Fixture 4.*wheel/);
    expect(()=>editTrackingRange(s.cues,s.fixtures,{...spread, attr:'zoom',value:14,end:53})).toThrow(/Fixture 3/);
    expect(()=>editTrackingRange(s.cues,s.fixtures,{...cells, cells:'1-9'})).toThrow(/cell/);
    expect(()=>editTrackingRange(s.cues,s.fixtures,{...cells, end:undefined,operation:'clear'})).toThrow(/clear/);
    expect(s).toEqual(original);
  });

  it('rejects a protected target partway through an assistant batch without changing earlier targets', () => {
    const s = plot();
    s.cues = editTracking(s.cues, {
      id:'f2', attr:'pan', index:0, operation:'release', owner:'operator',
    });
    const original = structuredClone(s);
    expect(() => editTrackingRange(s.cues, s.fixtures, { ...spread, owner:'assistant' })).toThrow(/protected/i);
    expect(s).toEqual(original);
    const result = editTrackingRange(s.cues, s.fixtures, { ...spread, fixtures:'2,1', owner:'assistant' });
    expect(result.cues[1].tracking!.f0.pan).toEqual({ kind:'move', owner:'assistant', value:30 });
    expect(result.cues[1].tracking!.f1.pan).toEqual({ kind:'move', owner:'assistant', value:-30 });
    expect(s).toEqual(original);
  });

  it('handles a full row of 8,192 cells atomically and removes only the edited rows on clear', () => {
    const s=plot();
    s.fixtures[4].ledCount=8192;
    const edit={...cells,fixtures:'5',cells:'1-8192',operation:'only'} as const;
    const full=editTrackingRange(s.cues,s.fixtures,edit);
    expect(full.restores).toBe(8192);
    const cleared=editTrackingRange(full.cues,s.fixtures,{...edit,operation:'clear',end:undefined});
    expect(cleared.cues[1].tracking).toBeUndefined();
    expect(cleared.cues[2]).toBe(full.cues[2]);
    expect(full.cues[1].tracking!.left['cell:8192:level']?.value).toBe(0.6);
    expect(s.cues[1].tracking).toBeUndefined();
  });
});
