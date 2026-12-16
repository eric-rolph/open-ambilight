import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import { makeExecutor, bindSequence } from '../executorDesign';
import { auditionExecutor, PlaybackRack } from '../executorRuntime';
import type { Executor } from '../executors';
import { type Cue, validateShow } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import type { RenderProbe } from '../renderProbe';
import { touringModes } from '../touring';

const op = <T extends number|string|null>(value:T) => ({value,kind:'move',owner:'operator'} as const);

function stage(stripOnly=false) {
  const s = createShow('blank');
  const mode = touringModes().find(m => m.catalog === 'rivale-65')!;
  const head = applyPersonality(fixture('moving_head','truss'),mode,true);
  s.fixtures = autoPatch([{ ...head,id:'h' },{ ...fixture('strip','truss'),id:'b',ledCount:120 }]);
  if (stripOnly) s.fixtures = s.fixtures.filter(f => f.id === 'b');
  s.levels.truss = s.master = 1;
  s.bpm = 120;
  s.duration = 10;
  s.cues = Array.from({length:3},(_,i):Cue => ({
    name:'Cue ' + i,id:'c'+i,notes:'',fade:0,time:i*2,focus:{},
    layers:[makeLayer({ effect:'solid',signal:'off',level:1,target:'all',colors:['#ff0000','#ff0000','#ff0000'] })],
  }));
  const slot = (n:number):Executor => ({
    ...makeExecutor(n,s.cues),trackingPriority:50,attack:0,release:0,motion:true,
  });
  const [a,b,c] = s.executors = [slot(1),slot(2),slot(3)];
  const rack = new PlaybackRack(() => s.fixtures);
  const go = (x:Executor,t:number) => rack.change(x,'go',t,s.bpm);
  const patch = buildPatch(s.fixtures);
  function sample(time:number, fixture='b', cell=2, blackout=false) {
    const probe: RenderProbe = {fixture,cell,claims:[],layers:[],fade:{cell}};
    const executors = s.take ? rack.read(s,time) : rack.advance(time,s.bpm);
    function run(tap?:RenderProbe) {
      const engine = new ShowEngine();
      engine.prepare(s.fixtures);
      const frame = engine.render({ show:s,cue:s.cues[0],mix:1,audio,time,executors,blackout,probe:tap });
      return {
        packet: encodeDmx(patch,frame.rgb,blackout,engine.outputAim),
        rgb: Array.from(frame.rgb.get(fixture)!.slice((cell-1)*3,cell*3)),
        aim: engine.outputAim.get(fixture),
      };
    }
    const plain = run(), tapped = run(probe);
    // Neither the visible value nor a single output byte may change.
    expect(tapped).toEqual(plain);
    expect(JSON.parse(JSON.stringify(probe.claims))).toEqual(probe.claims);
    return { ...tapped, ...probe, rows: (lane:string) => probe.claims.filter(r=>r.lane===lane) };
  }
  return {s,a,b,c,rack,go,sample};
}

it('shows HTP bids, an equal maximum, cell precedence and the latest color independently', () => {
  const {s,a,b,go,rack,sample}=stage();
  a.priorityClass=b.priorityClass='htp';
  a.level=.5;
  a.steps[0].tracking={ b:{level:op(.8),color:op('#00ff00')} };
  b.steps[0].tracking={ b:{level:op(.2),'cell:2:level':op(.6),color:op('#0000ff')} };
  validateShow(s);
  go(a,0);
  go(b,1);
  const out=sample(1);
  expect(out.rgb).toEqual([0,0,153]);
  const levels=out.rows('level');
  expect(levels).toMatchObject([
    {slot:1,bid:.4,before:1,after:.4,status:'overridden',master:.5},
    {slot:2,attr:'level',status:'excluded',weight:0},
    {slot:2,attr:'cell:2:level',bid:.6,status:'winner',before:.4,after:.6},
  ]);
  expect(levels[0].reason).toMatch(/lower HTP bid/i);
  expect(out.rows('color')).toMatchObject([
    {slot:1,status:'overridden',before:[153,0,0],after:[0,153,0]},
    {slot:2,status:'winner',mode:'ltp',after:[0,0,153]},
  ]);
  expect(out.rows('color')[1].reason).toMatch(/later claim/i);
  const other=sample(1,'b',120);
  expect(other.rows('level')).toMatchObject([{slot:1,status:'winner'},{slot:2,status:'overridden'}]);
  expect(other.rgb).toEqual([0,0,102]);
  rack.change(a,'level',2,s.bpm,.75);
  expect(sample(2).rows('level').filter(r=>r.status==='tie')).toHaveLength(2);
  expect(sample(2,'b',2,true)).toMatchObject({claims:[],rgb:[0,0,0]});
});

it('separates an HTP bid from a stronger envelope and shows higher class takeover', () => {
  const {s,a,b,c,go,sample}=stage();
  a.priorityClass=b.priorityClass='htp';
  a.attack=2;
  c.priorityClass='swap';
  a.steps[0].tracking={b:{level:op(1)}};
  b.steps[0].tracking={b:{level:op(.1)}};
  c.steps[0].tracking={b:{level:op(.25)}};
  validateShow(s);
  go(a,0);
  go(b,.5);
  const first=sample(1);
  expect(first.rows('level')).toMatchObject([
    {slot:1,bid:.5,weight:.5,envelope:.5}, {slot:2,bid:.1,status:'blend',weight:1,after:.5},
  ]);
  expect(first.rows('level')[1].reason).toMatch(/sets the fade/i);
  go(c,1);
  expect(sample(1).rows('level')).toMatchObject([
    {status:'overridden'},{status:'overridden'},{slot:3,after:.25,status:'winner',reason:'Swap priority'},
  ]);
});

it('traces a recorded master rise, targeted and whole Assert, hard and soft LTP and reverse seeks', () => {
  const {s,a,b,sample}=stage();
  a.priorityClass=b.priorityClass='normal';
  a.hardLtp=true;
  a.level=0;
  a.steps[0].tracking={b:{level:op(.8),color:op('#00ff00')}};
  b.steps[0].tracking={b:{level:op(.3),color:op('#0000ff')}};
  s.take=[
    {at:0,executor:a.id,action:'go'}, {at:0,executor:b.id,action:'go'},
    {at:1,executor:a.id,action:'level',value:.5},
    {at:2,executor:a.id,action:'reclaim',target:{fixture:'b',attr:'color'}},
    {at:3,executor:b.id,action:'assert'},
  ];
  validateShow(s);
  const first=sample(1.5);
  expect(first.rows('level').at(-1)).toMatchObject({
    slot:1,mode:'hard',after:.4,master:.5,weight:1,at:1,action:'raised',status:'winner',
  });
  expect(first.rows('color').at(-1)).toMatchObject({slot:2,at:0,status:'winner'});
  expect(first.rgb).toEqual([0,0,102]);
  expect(sample(2).rows('color').at(-1)).toMatchObject({action:'reclaim',slot:1,at:2,after:[0,102,0]});
  expect(sample(3).rows('level').at(-1)).toMatchObject({action:'assert',slot:2,at:3,after:.3});
  expect(sample(1.5).claims).toEqual(first.claims);
  delete a.hardLtp;
  expect(sample(1).rows('level').at(-1)).toMatchObject({mode:'ltp',weight:.5,after:.55,status:'blend'});
});

it('preserves step identity through a stored Assert, a delayed takeover, framing, and gobo snap', () => {
  const {s,a,b,go,sample}=stage();
  a.steps[0].tracking={h:{pan:op(30),blade1a:op(.9),indexedGobo:op('rivale-65:3@reverse25')}};
  b.steps[0].tracking={h:{pan:op(-10),blade1a:op(.1),indexedGobo:op('rivale-65:2')}};
  a.steps[1].tracking={h:{pan:{...op(30),kind:'block'}}};
  a.steps[1].assert='all';
  a.steps[1].fade=2;
  a.steps[1].transition={ individual:{ h:{ pan:{start:.5,end:1,ease:'linear'} } } };
  validateShow(s);
  go(a,0);
  go(b,.5);
  go(a,1);
  const partial=sample(1.5,'h',1);
  expect(partial.rows('pan').at(-1)).toMatchObject({status:'inactive',mix:0,weight:0,after:-10});
  expect(partial.rows('indexedGobo').at(-1)).toMatchObject({status:'inactive',mode:'snap',after:'rivale-65:2'});
  const halfway=sample(2,'h',1);
  expect(halfway.rows('indexedGobo').at(-1)).toMatchObject({
    slot:1,step:2,sourceStep:1,assertStep:2,status:'winner',weight:1,after:'rivale-65:3@reverse25',
  });
  expect(halfway.aim!.indexedGobo).toBe('rivale-65:3@reverse25');
  expect(halfway.rows('blade1a').at(-1)).toMatchObject({status:'blend',weight:.5,before:.1,after:.5});
  const arrived=sample(2.5,'h',1);
  expect(arrived.rows('pan').at(-1)).toMatchObject({
    status:'blend',sourceStep:1,kind:'move',owner:'operator',mix:.5,weight:.5,before:-10,after:10,
  });
  expect(arrived.rows('pan').at(-1)!.reason).toMatch(/Assert on step 2/);
  expect(arrived.aim!.pan).toBe(10);
});

it('follows a cell release to its previous move when an intervening fixture owner becomes visible', () => {
  const {s,a,b,go,sample}=stage();
  a.steps[0].tracking={b:{level:op(.8)}};
  a.steps[1].tracking={b:{'cell:2:level':op(.5)}};
  a.steps[2].tracking={b:{'cell:2:level':op(null)}};
  a.steps[2].fade=2;
  b.steps[0].tracking={b:{level:op(.2)}};
  validateShow(s);
  go(a,0); go(b,1); go(a,2); go(a,3);
  const out=sample(4);
  expect(out.rgb).toEqual([89,0,0]);
  expect(out.rows('level').at(-1)).toMatchObject({
    slot:1,step:3,sourceStep:2,from:.5,weight:.5,before:.2,after:.35,status:'blend',
  });
  expect(out.rows('level').at(-1)!.reason).toMatch(/releasing/i);
});

it('keeps the playing handle and zero-based step on shared layer sequences and auditions', () => {
  const {s,a,b,sample}=stage();
  delete a.trackingPriority;
  delete b.trackingPriority;
  s.executors=[a,bindSequence(b,[a,b],a.slot)];
  s.take=[{action:'go',at:0,executor:b.id},{action:'go',at:.5,executor:b.id}];
  validateShow(s);
  expect(sample(1).layers).toMatchObject([{slot:2,step:2}]);
  expect(auditionExecutor(a,s.bpm,0,3)).toMatchObject({handle:1,step:2});
});

it('distinguishes the timed OFF envelope from lane release and leaves a lower claim in the mix', () => {
  const {a,b,rack,s,go,sample}=stage();
  a.steps[0].tracking={b:{level:op(.8)}};
  a.trackingPriority=70;
  a.release=2;
  b.steps[0].tracking={b:{level:op(.2)}};
  go(a,0); go(b,1);
  expect(sample(1).rows('level').at(-1)!.reason).toMatch(/higher priority P70/i);
  rack.change(a,'off',2,s.bpm);
  const transfer=sample(3);
  expect(transfer.rows('level')).toMatchObject([
    {slot:2,status:'blend'},
    {slot:1,status:'blend',phase:'release',envelope:.5,weight:.5,to:.8,after:.5},
  ]);
  expect(transfer.rgb).toEqual([128,0,0]);
  expect(sample(4).rows('level')).toMatchObject([{slot:2,status:'winner'}]);
});

it('keeps per-emitter origins across an interrupted moving wave and reverse seek', () => {
  const {a,s,sample}=stage(true);
  a.steps[0].tracking={b:{level:op(.2),color:op('#ff0000')}};
  a.steps[1].tracking={b:{level:op(1),color:op('#0000ff')}};
  a.steps[1].transition={order:'left',stagger:.6};
  a.steps[2].tracking={b:{level:op(.5),color:op('#00ff00')}};
  a.steps[0].fade=0;
  a.steps[1].fade=a.steps[2].fade=2;
  s.take=[0,1,2].map(at=>({at,action:'go',executor:a.id}));
  validateShow(s);
  const head=sample(2,'b',1), tail=sample(2,'b',120);
  expect(head.rows('level')[0]).toMatchObject({fromStep:2,sourceStep:3,frozen:1,after:1});
  expect(tail.rows('level')[0]).toMatchObject({fromStep:2,sourceStep:3,frozen:.2,after:.2});
  expect(head.rows('color')[0]).toMatchObject({frozen:[0,0,1],after:[0,0,255]});
  expect(tail.rows('color')[0]).toMatchObject({frozen:[1,0,0],after:[51,0,0]});
  expect(sample(3,'b',1).rows('level')[0]).toMatchObject({mix:.5,after:.75});
  expect(sample(2,'b',120).claims).toEqual(tail.claims);
});

it('retains the right author when a released emitter returns to its fixture', () => {
  const {s,a,go,sample}=stage();
  a.steps[0].tracking={b:{level:op(.8),'cell:2:level':{...op(.2),owner:'assistant'}}};
  a.steps[1].tracking={b:{'cell:2:level':op(null)}};
  a.steps[1].fade=2;
  validateShow(s);
  go(a,0); go(a,1);
  const row=sample(2).rows('level').at(-1)!;
  expect(row).toMatchObject({attr:'cell:2:level',sourceAttr:'level',owner:'operator',sourceStep:1,
    fromStep:1,from:.2,to:.8,after:.5});
});
