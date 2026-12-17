import type { Show } from './model';
import { recordingHash, recordingMap } from './nightfallRecording';
import type { MusicHit, SongMap } from './songScan';
import { readStudy, type Study } from './stemStudy';

type SharedStudy = Pick<Study,'sha256'|'beats'|'downbeats'|'sections'> & {levels:string; seconds:number};
type SharedAnalysis = {hits?:[number,MusicHit['band'],number][];study?:SharedStudy};
export type LinkAnalysis = Pick<SongMap,'moments'|'profile'> & {
  clock?:[number,number,number];
  scoring?:'nightfall'|'private'|SharedAnalysis;
  score?:string;
};
const scenes = ['intro','groove','build','suspense','drop','breakdown','finale','outro'];
const keys = (v:unknown, allowed:string) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).every(key=>allowed.split(' ').includes(key));
const unit = (v:number) => Number.isFinite(v) && v>=0 && v<=1;
const index = (n:number) => Number.isSafeInteger(n) && n>=0 && n<65536;

// Studio studies originate as square-law bytes at 50 Hz. Restore those
// exact bytes, rejecting arbitrary floats instead of silently quantizing.
function encodeStudy(study:Study): SharedStudy {
  const {sha256,beats,downbeats,sections,kick,drums,bass,vocals,other}=study;
  const n=kick.length, lanes=[kick,drums,bass,vocals,other];
  const invalid=Error('Share a Studio stem analysis for this recording.');
  if (n<250 || n>45000 || lanes.some(lane=>lane.length!==n)) throw invalid;
  const bytes=new Uint8Array(n*5);
  for (let i=0;i<n;i++) for (let j=0;j<5;j++) {
    const value=lanes[j][i], code=Math.round(Math.sqrt(value)*255);
    if (code>255 || Math.fround((code/255)**2)!==value) throw invalid;
    bytes[i*5+j]=code;
  }
  let raw='';
  for (let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  // Math.ceil(seconds * 50) must reproduce the original number of frames.
  const seconds=Math.ceil(n/50*50)===n ? n/50 : (n-1e-8)/50;
  return {sha256,beats,downbeats,sections,seconds,levels:btoa(raw)};
}

function details(map:SongMap):SharedAnalysis {
  return {hits:map.hits?.map(h=>[h.time,h.band,h.strength]),study:map.study && encodeStudy(map.study)};
}

export function bundledAnalysis(show:Show,map?:SongMap) {
  if (show.beatSha256!==recordingHash || map?.study?.sha256!==recordingHash) return false;
  const original=recordingMap();
  return JSON.stringify(map.hits)===JSON.stringify(original.hits) &&
    (original.study===map.study || JSON.stringify(map.study)===JSON.stringify(original.study));
}

// Only accept explicit analysis fields. The separate Output check spectrum
// has its own consent setting and never supplies these scoring inputs.
export function readLinkAnalysis(value:unknown, show:Show): SongMap|undefined {
  if (value===undefined) return;
  const data=value as LinkAnalysis;
  const invalid=()=>{ throw Error('Check the song section map before sharing.'); };
  if (!keys(data,'moments profile clock scoring score') || !Array.isArray(data.moments) ||
      (data.score!==undefined && (typeof data.score!=='string' || !/^[a-f0-9]{64}$/.test(data.score))) ||
      !data.moments.length || data.moments.length>4096) invalid();
  let last=-1;
  for (const m of data.moments) {
    if (!keys(m,'time scene energy bass brightness confidence reason motif phrase') ||
        !Number.isFinite(m.time) || m.time<0 || m.time<=last || m.time>=show.duration ||
        !scenes.includes(m.scene) || ![m.energy,m.bass,m.brightness,m.confidence].every(unit) ||
        typeof m.reason!=='string' || m.reason.length>512 || !index(m.motif) ||
        (m.phrase!==undefined && !index(m.phrase))) invalid();
    last=m.time;
  }
  const p=data.profile;
  if (p!==undefined && (!keys(p,'low air tone attacks pitch') ||
      ![p.low,p.air,p.tone,p.attacks].every(unit) || !index(p.pitch) || p.pitch>11)) invalid();
  const clock=data.clock;
  if (clock!==undefined && (!Array.isArray(clock) || clock.length!==3 || !clock.every(Number.isFinite) ||
      clock[0]<0 || clock[0]>500 || clock[1]<0 || clock[1]>60 || clock[2]<=last || clock[2]>86400)) invalid();
  const [bpm,offset,duration]=clock ?? [show.bpm,show.beatOffset??0,show.duration];
  const result:SongMap={bpm,offset,duration,moments:data.moments,...(p && {profile:p})};
  const score=data.scoring;
  if (score==='nightfall') {
    if (show.beatSha256!==recordingHash) invalid();
    const {hits,study}=recordingMap();
    return {...result,hits,study};
  }
  if (score===undefined || score==='private') return result;
  if (!keys(score,'hits study') || (!score.hits && !score.study)) invalid();
  if (score.hits!==undefined) {
    if (!Array.isArray(score.hits) || score.hits.length>40000) invalid();
    let previous=-1;
    result.hits=score.hits.map(hit=>{
      if (!Array.isArray(hit) || hit.length!==3 || !Number.isFinite(hit[0]) || hit[0]<0 ||
          hit[0]<previous || hit[0]>=duration || !['low','mid','high'].includes(hit[1]) || !unit(hit[2])) invalid();
      const [time,band,strength]=hit;
      previous=time;
      return {time,band,strength};
    });
  }
  if (score.study!==undefined) {
    if (!keys(score.study,'sha256 beats downbeats sections levels seconds')) invalid();
    const raw={...score.study,version:1,model:'htdemucs+harmonix-all',hz:50};
    result.study=readStudy(raw,show.beatSha256??raw.sha256,duration);
  }
  return result;
}

export function linkAnalysis(show:Show,map?:SongMap,includeScore=false): LinkAnalysis|undefined {
  if (!map) return;
  const analysis:LinkAnalysis={moments:map.moments,...(map.profile && {profile:map.profile}),
    clock:[map.bpm,map.offset,map.duration]};
  if (map.study && show.beatSha256 && map.study.sha256!==show.beatSha256)
    throw Error('The stem analysis belongs to a different recording.');
  if (map.hits || map.study) analysis.scoring=bundledAnalysis(show,map) ? 'nightfall' :
    includeScore ? details(map) : 'private';
  readLinkAnalysis(analysis,show);
  if (new TextEncoder().encode(JSON.stringify(analysis)).length>1024*1024)
    throw Error('The section map exceeds 1 MiB. Save the score and reopen it in Studio first.');
  return analysis;
}
