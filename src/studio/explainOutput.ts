import { agentLabel } from './agentInspect';
import { callNumber } from './callNumbers';
import { motorPose } from './fixtureAxis';
import { isWheel } from './goboSlots';
import { isNative } from './nativeFrame';
import type { Aim } from './heads';
import type { Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { cellLane, lanes, outputSlots, type OutputLane } from './outputLanes';
import { tracePlayer, type TraceMusicData } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { sampleCell, type RenderProbe } from './renderProbe';
import { sourceStack } from './sourceStack';
import { cueDuration, individualWindow, partFor, type DetailLane } from './transition';

export type ExplainQuery = { fixture:number; cell?:number; time:number; attr:OutputLane; slot?:number };
export type Explanation = ReturnType<typeof explainOutput>;
export type ReplayWindow = {
  start:number;
  progress?:(done:number,total:number)=>void;
  /** Only the Studio worker receives the stage projection. Never part of a tool response. */
  capture?:(frame:import('./engine').Frame)=>void;
};

function readPose(aim:Aim|undefined,attr:OutputLane) {
  if (!aim || attr==='color'||attr==='level') return;
  if (isNative(attr)) return aim.native?.[attr];
  return aim[attr];
}
function laneTiming(attr:OutputLane,probe:RenderProbe,mix:number):{lane:DetailLane; fraction:number} {
  const {timing:t,fade}=probe;
  if (attr==='level') return {lane:fade.lane==='down'?'down':'up',fraction:fade.level??mix};
  if (attr==='color') return {lane:'color',fraction:fade.color??fade.level??mix};
  const lane=isNative(attr)?'framing':isWheel(attr)?'gobo':attr==='focusDistance'?'beam':attr;
  const d=t?.detail;
  const detail=attr==='gobo'?d?.pattern:d?.[attr];
  const family=lane==='pan'||lane==='tilt'?t?.position:t?.beam;
  return {lane,fraction:detail??(lane!=='beam'?d?.[lane]:undefined)??family??mix};
}

// Direct inspection is a detached seek. A report peak instead replays from
// its exact sampling origin, so a drive still moving at that frame agrees
// with the original trace. No permission, network, or project handles.
export function explainOutput(show:Show,query:ExplainQuery,music?:TraceMusicData,replay?:ReplayWindow) {
  const {fixture,cell=1,attr,time,slot}=query;
  if (!Number.isInteger(fixture)||!show.fixtures[fixture-1]) throw Error('Choose an existing fixture.');
  const f=show.fixtures[fixture-1];
  if (!Number.isInteger(cell)||cell<1||cell>f.ledCount) throw Error('Choose an emitter inside this fixture.');
  if (!lanes.includes(attr)) throw Error('Choose a supported attribute.');
  if (!Number.isFinite(time)||time<0||time>=show.duration) throw Error('Choose a time inside this show.');
  const start=replay?.start??time;
  const steps=Math.round((time-start)*PLAYER_RATE);
  if (!Number.isFinite(start)||start<0||start>time||Math.abs(start+steps/PLAYER_RATE-time)>1e-7)
    throw Error('The time is outside the sampled frames.');
  const input:TraceMusicData=music??{
    audio: show.beatSha256===recordingHash && show.duration===recordingLength ? 'measured':'clock', sensitivity:1,
  };
  const engine=tracePlayer(show,input,start);
  const probe:RenderProbe={fixture:f.id,cell,claims:[],layers:[],fade:{cell}};
  const dt=1000/PLAYER_RATE;
  let last=0;
  for(let i=0;i<steps;i++) {
    engine.read(i*dt);
    if (replay?.progress && performance.now()-last>120) {
      replay.progress(i+1,steps+1);
      last=performance.now();
    }
  }
  const encoded=engine.read(steps*dt,probe);
  replay?.capture?.(engine.player.preview);
  const {cue,age,mix,blackout}=engine.player.status();
  const entry=show.cues[cue-1], previous=show.cues[cue-2];
  const lane=cellLane(f,attr,cell);
  const trace=sourceStack(show,cue-1,f,lane,age);
  const fade=laneTiming(attr,probe,mix);
  // Explicit recipe clocks replace matching part clocks, even when the
  // fixture was added after that part's original mask. A cell clock wins
  // over the fixture clock independently of the source of its target.
  const clock=trace.recipes.find(r=>r.cell && r.timing) ?? trace.recipes.find(r=>r.timing);
  const part=clock ? clock.timing?.source==='part' && entry.transition?.parts?.find(p=>p.number===clock.part)
    : partFor(entry.transition,f.id,fade.lane);
  const individual=clock?.cell ? undefined : individualWindow(entry.transition,f.id,fade.lane);
  // Bus poses and the visualizer operate in world coordinates. Only the
  // motor goal and encoded output have already converted a rolled batten.
  const local=(pose?:Aim)=>readPose(pose && motorPose(f,pose),attr);
  const physical=readPose(engine.output.aim.get(f.id),attr);
  const preview=local(engine.player.preview.aim.get(f.id));
  const gain=show.master*show.levels[f.group];
  const muted=blackout?'Player blackout':!f.enabled?'Fixture disabled':!show.master?'Master at zero':
    !show.levels[f.group]?'Group at zero':undefined;
  const channels=outputSlots(engine.patch.rows[fixture-1],encoded,attr,cell,slot).map(c=>({...c,name:agentLabel(c.name,90)}));
  const claims=probe.claims.filter(c=>c.lane===attr);
  const layers=probe.layers.map(({pose,...rest})=>({...rest,pose:local(pose)}));
  const lastEvent=show.take?.findLast(x=>x.at<=time);
  const latest=lastEvent && {at:lastEvent.at,action:lastEvent.action,
    slot:show.executors?.find(x=>x.id===lastEvent.executor)?.slot};
  return {
    time,fixture,cell,attr,cue,age,mix,call:callNumber(entry,cue-1),cueName:agentLabel(entry.name),
    fixtureName:agentLabel(f.name),audio:input.audio,sensitivity:input.sensitivity,
    history:{start,frames:steps+1,rate:PLAYER_RATE},take:!!show.take?.length,latest,
    muted,master:show.master,group:show.levels[f.group],gain,source:trace,
    previous:previous&&mix<1?sourceStack(show,cue-2,f,lane,Math.max(0,time-previous.time)):undefined,
    transition:{...fade,duration:cueDuration(entry),base:entry.fade,
      order:entry.transition?.order,stagger:entry.transition?.stagger,
      window:individual && {start:individual.start,end:individual.end,ease:individual.ease},
      part:part?{number:part.number,delay:part.delay,duration:part.duration,ease:part.ease}:undefined},
    main:probe.main,mainPose:local(probe.mainPose),layers,claims,marked:local(probe.marked),
    claimed:probe.claimed,afterGain:probe.gain,lyrics:probe.lyrics,programmer:probe.programmer,pickup:probe.pickup,
    goal:readPose(probe.goal,attr),preview,physical,
    rgb:sampleCell(engine.output.rgb.get(f.id)!,cell),channels,
    scope:'Simulated player with recorded take. No live input, external media or hardware. Claims describe the tracking mix before masters and motor travel. RGB is an emitter sample, not photometry.',
  };
}
