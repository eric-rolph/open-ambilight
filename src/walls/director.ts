import { type SongMap, type Scene as Role } from '../studio/songScan';
import { arrange, nightMap, type Scene, looks } from './score';
import { endOf } from './edl';

export type Brief = 'concert' | 'cinema' | 'club';
export type Reels = { slot:number; brightness:number; color:number; moving:boolean }[];
export type Track = { map:SongMap; hash:string; peaks:Float32Array };
const templates = arrange();
const clamp = (n:number) => Math.min(1,Math.max(0,n));

function features(map:SongMap,start:number,end:number) {
  const moment = map.moments.findLast(m=>m.time<=start+.001) ?? map.moments[0];
  const { scene, energy, bass, brightness }=moment;
  const study=map.study;
  const mean=(samples:Float32Array)=>{
    const begin=Math.floor(start*50),stop=Math.min(samples.length,Math.ceil(end*50));
    let value=0;
    for(let i=begin;i<stop;i++) value+=samples[i];
    return clamp(value*2/Math.max(1,stop-begin));
  };
  const drops=map.moments.filter(m=>(m.scene==='finale'||m.scene==='drop')&&m.time<=start+.001);
  const hits=map.hits ?? [];
  let attacks=0;
  for (const h of hits) if(h.time>=start && h.time<end) attacks+=h.strength;
  const impact=scene==='drop'||scene==='finale';
  const quiet=['intro','outro','breakdown','suspense'].includes(scene);
  const lift=scene==='build';
  const rhythm=study?mean(study.drums):clamp(attacks/Math.max(1,end-start)/3);
  const low=study?mean(study.bass):bass;
  const liftAhead=map.moments.some(m=>m.time>start+.01&&m.time<=end+1 && (m.scene==='drop'||m.scene==='finale'));
  const x=[energy,brightness,rhythm,low,study?mean(study.other):brightness,
    start/map.duration,impact?1.55:0,quiet?1.15:0,lift?1.15:0,liftAhead?.5:0,
    scene==='finale'?1.3:0,scene==='breakdown'?1.1:0,Math.min(1,drops.length*.28)];
  return {x,scene,impact,quiet,lift,energy,rhythm,low,liftAhead};
}
type Features=ReturnType<typeof features>;
type Example={vector:Features; cue:Scene; human:boolean};
function examples(cuts:Scene[], map:SongMap, human:boolean):Example[] {
  return cuts.flatMap((cue,i)=>human && !cue.pinned?[]:
    [{cue,human,vector:features(map,cue.time,endOf(cuts,i,map.duration))}]);
}
const library=examples(templates,nightMap,false);
const stage:Record<Role,Scene['laser']>={
  intro:'off',groove:'sheet',build:'cone',suspense:'off',drop:'fan',finale:'braid',breakdown:'off',outro:'off'
};
export function explain(map:SongMap, cue:Scene, end:number) {
  const f=features(map,cue.time,end);
  return [f.scene, 'bass '+Math.round(100*f.low)+'%', 'rhythm '+Math.round(100*f.rhythm)+'%',
    f.liftAhead?'release ahead':''].filter(Boolean).join(' · ');
}

// A small, local nearest-neighbor model. The nine reference shots supply
// initial labels. Pinned cues become high-weight examples on the next pass.
// Compare musical shape, not file names, source order or image URLs.
export function draft(cuts:Scene[],map:SongMap,brief:Brief,variant:number,reels:Reels=[],only?:number) {
  const training=[...library,...examples(cuts,map,true)];
  const plan:Scene[]=[];
  let lastSlot=0;
  for (const [i,old] of cuts.entries()) {
    if (old.pinned || (only!==undefined && only!==i)) { plan.push({...old}); lastSlot=old.slot??0; continue; }
    const f=features(map,old.time,endOf(cuts,i,map.duration));
    const ranked=training.map(e=>{
      const d=e.vector.x.reduce((sum,v,k)=>sum+(v-f.x[k])**2,0);
      const learned=e.human && f.scene===e.vector.scene && d<1.6;
      const repeat=plan.at(-1)?.look===e.cue.look;
      const preference=brief==='cinema'?[0,4,5]:brief==='club'?[1,2,3]:[];
      const bias=preference.includes(e.cue.look)?-.8:0;
      const variation=variant? .86*Math.cos((variant+1)*(e.cue.look+1)*2.17+i*1.91):0;
      return {e,loss:d+(learned?-1.9:0)+(repeat?.62:0)+bias+variation};
    }).sort((a,b)=>a.loss-b.loss);
    const pick=ranked.find(r=>only===undefined||r.e.cue.look!==old.look)??ranked[0];
    const ref=pick.e.cue;
    const original=map===nightMap && !variant && brief==='concert' && !pick.e.human && old.time===ref.time;
    const tempo=brief==='cinema'?.64:brief==='club'?1.25:1;
    const score:Scene={...ref, name:old.name,time:old.time,pinned:false,slot:0,inPoint:0,
      speed: original ? ref.speed : Math.round(Math.min(200,(24+95*f.rhythm+45*f.low)*tempo)),
      detail: original?ref.detail:Math.round(32+64*clamp(.55*f.energy+.45*f.rhythm)),
      gain:original?ref.gain:Math.round(55+40*clamp(f.energy+.3*f.low)),
      transition:f.impact||(!f.quiet&&brief==='club')?'cut':'dip',
      laser: original?'score':f.quiet?'off':brief==='cinema'?'score':f.lift?'tunnel':
        f.impact?(['fan','braid','wave'] as const)[(variant+i)%3]:brief==='club'?'liquid':stage[f.scene],
      flash: brief==='cinema'?0:1, power:brief==='club'?88:82 };
    if(pick.e.human && pick.e.vector.scene===f.scene) {
      Object.assign(score, {laser:ref.laser, flash:ref.flash,power:ref.power,speed:ref.speed,gain:ref.gain});
    }
    if(reels.length && !f.quiet && (i%2===1||f.impact||only!==undefined)){
      const cost=(r:Reels[number])=>Math.abs(r.brightness-(.25+.42*f.energy))+
        Math.abs(r.color-f.low)*.4+(r.moving===f.impact?0:.24)+(lastSlot===r.slot?.7:0);
      score.slot=[...reels].sort((a,b)=>cost(a)-cost(b))[0].slot;
    }
    plan.push(score);
    lastSlot=score.slot??0;
  }
  return plan;
}

export function initialCuts(map:SongMap) {
  if (map===nightMap) return draft(templates,map,'concert',0);
  const cuts:Scene[]=[];
  for(const m of map.moments) {
    if(cuts.length>=512 || m.time>=map.duration-.25 || (cuts.length && m.time-cuts.at(-1)!.time<.25)) continue;
    cuts.push({...templates[0],name:m.scene[0].toUpperCase()+m.scene.slice(1),time:cuts.length?m.time:0});
  }
  if (!cuts.length) throw Error('No sections detected in this track.');
  return draft(cuts,map,'concert',0);
}
export function changeLook(c:Scene,look:number){
  const ref=templates.find(t=>t.look===look);
  if (!ref || !looks[look]) return;
  Object.assign(c,{look,ink:ref.ink,flare:ref.flare});
}
