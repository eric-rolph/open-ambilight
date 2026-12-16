import type { Show } from './model';
import type { SongMap } from './songScan';

export type LinkAnalysis = Pick<SongMap,'moments'|'profile'>;
const scenes = ['intro','groove','build','suspense','drop','breakdown','finale','outro'];
const keys = (v:unknown, allowed:string) => v && typeof v==='object' && !Array.isArray(v)
  && Object.keys(v).every(key=>allowed.split(' ').includes(key));
const unit = (v:number) => Number.isFinite(v) && v>=0 && v<=1;
const index = (n:number) => Number.isSafeInteger(n) && n>=0 && n<65536;

// Only these two keys affect the transfer fingerprint or map-dependent
// commands. Do not spread a Director object (stem arrays, hits, media, etc.).
export function readLinkAnalysis(value:unknown, show:Show): SongMap|undefined {
  if (value===undefined) return;
  const data=value as LinkAnalysis;
  const invalid=()=>{ throw Error('Check the song section map before sharing.'); };
  if (!keys(data,'moments profile') || !Array.isArray(data.moments) ||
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
  return {bpm:show.bpm, duration:show.duration, offset:show.beatOffset??0, moments:data.moments,
    ...(p && {profile:p})};
}

export function linkAnalysis(show:Show,map?:SongMap): LinkAnalysis|undefined {
  if (!map) return;
  const analysis={moments:map.moments,...(map.profile && {profile:map.profile})};
  readLinkAnalysis(analysis,show);
  if (new TextEncoder().encode(JSON.stringify(analysis)).length>1024*1024)
    throw Error('The section map exceeds 1 MiB. Save the score and reopen it in Studio first.');
  return analysis;
}
