import type { ArtistSample } from './artistBook';
import { checkArtistReturn, type ArtistOrder } from './artistScope';
import { checkSharedDraft, replayEdit } from './agentReplay';
import { exportVersions, importVersions, rehearsalSources, transferSource, usesScore, type Rehearsal } from './assistantVersions';
import { linkAnalysis } from './linkAnalysis';
import { linkMusic } from './linkMusic';
import { cueAt, type Show } from './model';
import type { TraceMusicData } from './outputTrace';
import type { PlanPosition } from './showPlan';
import type { SongMap } from './songScan';
import { serializeTourShow } from './tourShow';

export type LinkView = {
  draft?:Rehearsal;
  position:PlanPosition;
  view:Show;
  time:number;
};
export type OrderedReview = {
  order: ArtistOrder; samples: readonly ArtistSample[]; anchor: PlanPosition;
};
export type LinkSource = Awaited<ReturnType<typeof transferSource>>;
export type LinkOffer = {
  name:string; draft:Rehearsal; cue:number; fields:number; warnings:number; confirm:boolean;
  kind:'source'|'extended'|'alternative';
};

export function linkCode(value:string) {
  const match=/^([1-9][0-9]{3,4})-([a-f0-9]{32})$/.exec(value.trim());
  if (!match || +match[1]<1024 || +match[1]>65535)
    throw Error('Paste the complete one-time code from studio_link.');
  return {base:'http://127.0.0.1:'+match[1]+'/studio/',token:match[2]};
}

export function linkAvailable(url:URL) {
  return url.origin==='http://127.0.0.1:5191' ||
    (url.origin==='https://eric-rolph.github.io' && url.pathname.startsWith('/open-ambilight/'));
}

export async function sharedScore(show:Show,map:SongMap|undefined,state:LinkView,sample?:TraceMusicData,includeScore=false) {
  const {draft,position,view,time}=state;
  if (draft) checkSharedDraft(show,draft);
  const analysis=linkAnalysis(show,map,includeScore);
  if (draft && usesScore(draft) && analysis?.scoring==='private')
    throw Error('Include scoring analysis this time to share a whole-show or section rescore.');
  const music=sample && linkMusic(show,sample);
  const packed=JSON.parse(serializeTourShow(show));
  const source=await transferSource(show,map);
  if (analysis && analysis.scoring!=='private') analysis.score=source.score;
  const versions=draft && exportVersions(source,[{
    project:'studio',base:source.source,name:'Studio draft',created:Date.now(),draft,colors:[],cue:position.cue,time,
  }]);
  const index=cueAt(view.cues,time);
  const selection={
    time, cue:index+1,
    layer:position.cue===index && view.cues[index].layers[position.layer] ? position.layer+1 : 1,
    fixture:view.fixtures[position.fixture] ? position.fixture+1 : null,
  };
  return {source, payload:{show:packed,portable:source.portable,selection,versions,analysis,...(music && {music})}};
}

export function replayOffer(show:Show,map:SongMap|undefined,source:LinkSource,draft:Rehearsal) {
  return replayEdit(show,draft,source.portable,map).plan;
}

function describe(name:string,replayed:ReturnType<typeof replayEdit>,prior?:Rehearsal):LinkOffer {
  const {draft,plan,confirmation}=replayed;
  const a=prior?.pos,b=draft.pos;
  const follows=a?.cue===b.cue && a.layer===b.layer && a.fixture===b.fixture &&
    draft.text.startsWith(prior!.text+'\n');
  return {
    name,draft,cue:(draft.focus?.first??plan.position.cue)+1,
    fields:plan.changes.reduce((n,x)=>n+x.fields.length,0),
    warnings:plan.checks.filter(c=>c.severity!=='info').length,
    confirm:confirmation,
    kind:!prior?'source':follows?'extended':'alternative',
  };
}

// Validate the whole batch before displaying the first option. Retain just
// the steps and summary so 12 alternatives never pin 12 complete touring rigs.
export async function readOffers(show:Show,map:SongMap|undefined,source:LinkSource,
  packet:string,prior:Rehearsal|undefined,signal:AbortSignal, restriction?:OrderedReview) {
  const entries=importVersions(packet,source);
  signal.throwIfAborted();
  // The packet can match its original tab snapshot even after a newer
  // operator hold. Check the current show before replaying any entry.
  const live=await rehearsalSources('transfer',show,map);
  if (source.score!==live.score)
    throw Error('Music analysis changed. Share the latest snapshot before reviewing the proposal.');
  if (source.source!==live.base)
    throw Error('The show changed. Share the latest snapshot before reviewing the proposal.');
  if (restriction && entries.length!==1) throw Error('Send exactly one artist proposal for this request.');
  if (entries.length>12) throw Error('Send up to 12 proposals together.');
  signal.throwIfAborted();
  // IDs introduced by the shared prefix are bound to the portable seed,
  // independently of the editor session that happened to preview it first.
  const current = restriction && prior ? replayOffer(show,map,source,prior).show : show;
  const results:LinkOffer[]=[];
  for (const entry of entries) {
    signal.throwIfAborted();
    const {name,draft}=entry;
    if (/[\x00-\x1f\x7f]/.test(name)) throw Error('Use one line for each proposal name.');
    if(restriction) {
      const anchor=prior?.pos ?? restriction.anchor;
      if(draft.focus || draft.pos.cue!==anchor.cue || draft.pos.layer!==anchor.layer || draft.pos.fixture!==anchor.fixture)
        throw Error('The returning artist draft changed your selection.');
    }
    const replayed=replayEdit(show,draft,source.portable,map);
    if(restriction) checkArtistReturn(show,current,restriction.samples,restriction.order,prior?.text??'',map,draft.text,replayed.plan.show);
    results.push(describe(name,replayed,prior));
    if (results.length<entries.length) await new Promise(resolve=>setTimeout(resolve,0));
  }
  return results;
}
