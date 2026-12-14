import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { recordingHash, recordingPeaks } from '../studio/nightfallRecording';
import { activeRoles, builtIn, initialDirection, stageMap } from '../studio/score';
import { scanTrack, type SongMap } from '../studio/songScan';
import { makeFx, type EffectClip } from '../studio/fx';
import { nightMap, type Scene } from './score';
import { rehearsal } from './rig';
import type { Track } from './director';

export const demo:Track={ map:nightMap, hash:recordingHash, peaks:recordingPeaks() };

export async function analyze(file:File):Promise<Track> {
  if (file.size>256*1024*1024) throw Error('Choose a music file up to 256 MB.');
  const url=URL.createObjectURL(file);
  const probe=new Audio();
  try {
    const seconds=await new Promise<number>((resolve,reject)=>{
      probe.onloadedmetadata=()=>resolve(probe.duration);
      probe.onerror=()=>reject(Error('Choose audio supported by this browser.'));
      probe.preload='metadata';
      probe.src=url;
    });
    if (!(seconds>=5 && seconds<=900)) throw Error('Choose a song from 5 seconds to 15 minutes long.');
  } finally {
    probe.onerror=null;
    probe.removeAttribute('src');
    probe.load();
    URL.revokeObjectURL(url);
  }
  const bytes=await file.arrayBuffer();
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if (hash===recordingHash) return demo;
  const audio=await new OfflineAudioContext(1,1,32000).decodeAudioData(bytes);
  const map=await scanTrack(audio);
  const peaks=new Float32Array(2200);
  const samples=audio.getChannelData(0);
  for(let i=0;i<samples.length;i+=8){
    const x=Math.floor(i*peaks.length/samples.length);
    peaks[x]=Math.min(1,Math.max(peaks[x],Math.abs(samples[i])));
  }
  return {map,hash,peaks};
}

export function venue(music:Track) {
  const {show}=rehearsal();
  if(music.map!==nightMap) {
    const {map}=music;
    show.bpm=map.bpm;
    show.duration=map.duration;
    show.beatSha256=music.hash;
    show.beatOffset=map.offset;
    show.effects=[];
    show.cues=stageMap(map,builtIn('prism'),initialDirection,activeRoles(show.fixtures),show.fixtures);
  }
  return show;
}

// Imported audio has measured band attacks and section statistics. Never
// substitute Nightfall's isolated instruments for the user's recording.
export function analysisAt(map:SongMap,t:number) {
  const m=map.moments.findLast(x=>x.time<=t)??map.moments[0];
  const hits=map.hits??[];
  let kick=0,snare=0,hat=0;
  let lo=0,hi=hits.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(hits[mid].time<=t) lo=mid+1;
    else hi=mid;
  }
  for(let i=lo-1;i>=0 && t-hits[i].time<.48;i--){
    const h=hits[i],v=h.strength*Math.exp((h.time-t)*11);
    if(h.band==='low') kick=Math.max(kick,v);
    if(h.band==='mid') snare=Math.max(snare,v);
    if(h.band==='high') hat=Math.max(hat,v);
  }
  const beat=Math.max(0,(t-map.offset)*map.bpm/60);
  const audio={...EMPTY_AUDIO_ANALYSIS,active:true,overall:m.energy,mid:Math.max(m.energy*.6,snare),
    treble:Math.max(m.brightness*.5,hat),bass:Math.max(m.bass*.62,kick),kickOnset:kick,snareOnset:snare,
    hihatOnset:hat,beatCount:Math.floor(beat),beatPhase:beat%1,bpmEstimate:map.bpm,
    barBeat:Math.floor(beat)%4,barCount:Math.floor(beat/4)};
  return {audio,stems:[kick,audio.bass,Math.max(audio.mid,audio.treble)]};
}

export function effectsFor(base:EffectClip[],cue:Scene,end:number,bpm:number) {
  if(!cue.laser || cue.laser==='score') return base;
  const keep=base.filter(c=>c.kind!=='laser');
  if(cue.laser!=='off' && end>cue.time){
    const clip=makeFx('laser',cue.time,end,bpm,end-cue.time);
    keep.push({...clip,id:'wall-laser',seed:432,count:2,color:cue.flare,pattern:cue.laser,
      spectrum:.22,phrasing:cue.laser==='braid'?'trade':'fold'});
  }
  return keep;
}
