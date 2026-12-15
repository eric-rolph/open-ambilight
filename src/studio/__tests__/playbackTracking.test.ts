import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack } from '../executorRuntime';
import { type Executor, validateExecutors } from '../executors';
import { type Cue, validateShow } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { rehearseRig } from '../virtualRig';

const move = <T extends number | string | null>(value: T) => ({ kind:'move', owner:'operator', value }) as const;
function setup(count = 4) {
  const s = createShow('blank');
  const mode = touringModes().find(m => m.catalog === 'rivale-42')!;
  const head = applyPersonality(fixture('moving_head', 'truss'), mode, true);
  const bar = fixture('strip','truss');
  s.fixtures = autoPatch([{ ...head, id:'h' }, { ...bar, id:'b', ledCount:count }]);
  s.duration = 6;
  s.bpm = 120;
  s.levels.truss = s.master = 1;
  s.cues = Array.from({length:3}, (_,i):Cue => ({
    name:'Cue '+i, id:'q'+i, notes:'', time:i*2, fade:0, focus:{},
    layers:[makeLayer({ effect:'solid', signal:'off', level:1, target:'all', colors:['#ff0000','#ff0000','#ff0000'] })],
  }));
  s.cues[0].tracking = {h:{ pan:move(-24), tilt:move(6), zoom:move(10), gobo:move('bars') }};
  const slot = (n:number):Executor => ({
    ...makeExecutor(n,s.cues), trackingPriority:50, attack:0, release:0, motion:true,
  });
  const a = slot(1), b = slot(2);
  s.executors = [a,b];
  const rack = new PlaybackRack(), engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const render = (t:number, overrides:Partial<Playback>={}) => {
    const frame = engine.render({ show:s, cue:s.cues[0], time:t, mix:1, audio, blackout:false,
      executors:rack.advance(t,s.bpm), ...overrides });
    return { preview:frame.aim.get('h')!, output:engine.outputAim.get('h')!,
      bar: Array.from(frame.rgb.get('b')!), head: Array.from(frame.rgb.get('h')!) };
  };
  const go = (x:Executor, t:number) => rack.change(x,'go',t,s.bpm);
  return {s,a,b,rack,render,go};
}

describe('Independent tracked playbacks', () => {
  it('holds pan, tilt, zoom and wheel art across main cue recalls, with individual clocks', () => {
    const {s,render} = setup();
    const [q, next,last] = s.cues;
    expect(render(0,{cue:last}).preview).toMatchObject({pan:-24,tilt:6,zoom:10,gobo:'bars'});
    next.tracking = {h:{pan:move(48),zoom:move(30),gobo:move('dots')}};
    next.fade = 2;
    next.transition = {individual:{h:{pan:{start:0,end:0.5,ease:'linear'},zoom:{start:0.5,end:1,ease:'linear'}}}};
    const mid = render(1,{cue:next,previous:q,mix:0.5});
    expect(mid.preview).toMatchObject({pan:48,tilt:6,zoom:10,gobo:'dots'});
    expect(mid.output).toMatchObject({pan:48,tilt:6,zoom:10});
    expect(render(4,{cue:last}).output).toMatchObject({pan:48,tilt:6,zoom:30});
  });
  it('does not let a GO on another axis, a block or a recalled layer steal pan', () => {
    const {a,b,render,go,rack,s} = setup();
    a.steps[0].tracking = {h:{pan:move(30),gobo:move('petals')}};
    a.steps[1].tracking = {h:{tilt:move(-15), pan:{...move(30),kind:'block'}}};
    a.steps[2].tracking = {h:{pan:move(null)}};
    b.steps[0].tracking = {h:{pan:move(-10),zoom:move(23)}};
    validateShow(s);
    go(a,0); go(b,0); go(a,0.2);
    expect(render(0.2).preview).toMatchObject({pan:-10,tilt:-15,zoom:23,gobo:'petals'});
    rack.change(a,'assert',0.2,s.bpm);
    expect(render(0.2).output).toMatchObject({pan:30,tilt:-15,zoom:23});
    go(a,0.3);
    expect(render(0.3).preview.pan).toBe(-10);
    rack.change(b,'off',1,s.bpm);
    expect(render(1).preview).toMatchObject({pan:-24,tilt:-15,zoom:10,gobo:'petals'});
    rack.change(a,'off',2,s.bpm);
    expect(render(2).preview).toMatchObject({pan:-24,tilt:6,zoom:10,gobo:'bars'});
  });
  it('blends a higher priority owner on release and replays Assert deterministically after a seek', () => {
    const {a,b,render,rack,s} = setup();
    a.steps[0].tracking = {h:{pan:move(20)}};
    b.steps[0].tracking = {h:{pan:move(40)}};
    a.trackingPriority = 90;
    a.release = 1;
    s.take = [{executor:a.id,action:'go',at:0},{executor:b.id,action:'go',at:0.1},
      {executor:b.id,action:'assert',at:0.2},{executor:a.id,action:'off',at:1}];
    const sample = (t:number) => render(t,{executors:rack.read(s,t)}).output.pan;
    validateShow(s);
    expect([sample(0.3),sample(1.5),sample(2),sample(0.3)]).toEqual([20,30,40,20]);
    a.trackingPriority = 50;
    expect(sample(0.15)).toBe(40);
    s.take = [...s.take, {executor:a.id,action:'assert' as const,at:0.4}].sort((u,v)=>u.at-v.at);
    expect([sample(0.5),sample(0.15),sample(0.5)]).toEqual([20,40,20]);
  });
  it('does not leak a cell through the shared lookup table, with and without a stack', () => {
    const {s,render} = setup(20000);
    for (const stacked of [false,true]) {
      if (stacked) s.cues[0].layers.push(makeLayer({blend:'add'}));
      s.cues[0].tracking = {b:{level:move(0),color:move('#FF0000'),
        'cell:999:level':move(0.4),'cell:1000:level':move(0.8),'cell:1000:color':move('#008080')}};
      const {bar} = render(1);
      expect(bar.slice(997*3,1001*3)).toEqual([0,0,0,102,0,0,0,204,204,0,0,0]);
      expect(bar.filter(Boolean)).toHaveLength(3);
    }
  });
  it('separates emitter owners on black, preserves sibling cells, and honors faders and blackout', () => {
    const {a,b,s,render,rack,go} = setup();
    s.cues[0].tracking = {b:{level:move(0),color:move('#00ff00')}};
    a.steps[0].tracking = {b:{'cell:2:color':move('#0000ff')}};
    b.steps[0].tracking = {b:{'cell:2:level':move(0.8),'cell:3:level':move(0.4)}};
    go(a,0);
    expect(render(0).bar.some(Boolean)).toBe(false);
    go(b,0.1);
    expect(render(0.1).bar).toEqual([0,0,0,0,0,204,0,102,0,0,0,0]);
    rack.change(b,'level',0.2,s.bpm,0.5);
    expect(render(0.2).bar.slice(3,9)).toEqual([0,0,102,0,51,0]);
    expect(render(0.3,{blackout:true}).bar.some(Boolean)).toBe(false);
  });
  it('timestamps a chase by its source step, returning control on a timed release', () => {
    const {a,b,go,render} = setup();
    a.mode='loop';
    a.steps[0].tracking={h:{pan:move(16)}};
    a.steps[1].tracking={h:{zoom:move(30)}};
    a.steps[2].tracking={h:{pan:move(60)}};
    a.steps[2].fade=0.5;
    b.steps[0].tracking={h:{pan:move(8)}};
    go(a,0); go(b,0.25);
    expect(render(0.8).preview).toMatchObject({pan:8,zoom:30});
    expect(render(1.5).preview).toMatchObject({pan:16,zoom:10});
  });
  it('rejects invalid priorities and assertions targeting legacy snapshots', () => {
    const {a,s} = setup();
    a.trackingPriority = 101;
    expect(()=>validateExecutors(s)).toThrow();
    delete a.trackingPriority;
    s.take = [{at:0,action:'assert',executor:a.id}];
    expect(()=>validateExecutors(s)).toThrow();
  });
  it('round trips a recorded take through the standalone player, DMX and virtual receiver at 40 Hz', () => {
    const {s,a,b} = setup(120);
    a.steps[0].tracking={h:{pan:move(32),tilt:move(22),zoom:move(15),gobo:move('dots')}};
    b.steps[0].tracking={b:{'cell:111:level':move(0.4),'cell:111:color':move('#0000ff')}};
    s.take=[{at:0,action:'go',executor:a.id},{at:1,action:'go',executor:b.id},
            {at:3,action:'assert',executor:a.id},{at:4,action:'off',executor:b.id}];
    const images:number[][]=[];
    const report=rehearseRig({plan:{show:s,audio:'clock',mode:'timeline',sensitivity:1}},undefined,
      (bytes,tick)=>{ if ([0,80,200].includes(tick)) images.push(Array.from(bytes.slice(382,385))); });
    expect(images).toEqual([[255,0,0],[0,0,102],[255,0,0]]);
    expect(report).toMatchObject({frames:240,mismatches:[],darkErrors:0,positionErrors:0,lostFrames:6});
  });
});
