import { linkAvailable, linkCode, readOffers, replayOffer, sharedScore,
  type LinkOffer, type LinkSource, type LinkView, type OrderedReview } from './linkReview';
import { bundledAnalysis } from './linkAnalysis';
import type { Show } from './model';
import type { TraceMusic } from './outputPanel';
import { signalLabels } from './outputReview';
import type { TraceMusicData } from './outputTrace';
import type { SongMap } from './songScan';
import type { Rehearsal } from './assistantVersions';
import { artistExample } from './artistExample';
import { openArtistRequest } from './artistRequest';
import { transferSource } from './assistantVersions';
import { artistOrderLabel,type ArtistOrder } from './artistScope';
import { artistFormat, loadArtists } from './artistBook';
import { clock, esc, icon } from './ui';
import './linkPanel.css';

type LinkConfig = {
  dialog:HTMLDialogElement;
  show:Show;
  map?:SongMap;
  music:TraceMusic;
  capture():LinkView & {current():boolean};
  preview(draft:Rehearsal,seed:string):void;
  keep(packet:string):Promise<void>;
  compare(offer:LinkOffer,read:(candidate:LinkOffer)=>Show,others:LinkOffer[]):void;
  open():void;
  pause():void;
};

type Peer = {base:string;key:string};
type Lease = {
  peer:Peer; revision:string; source:LinkSource; view:ReturnType<LinkConfig['capture']>;
  music?:string; score?:boolean; artists?:number; restriction?:OrderedReview;
  stale:boolean; inbox?:{id:string; rows:LinkOffer[]; packet:string};
};
const message=(error:unknown)=>error instanceof Error?error.message:'Check the Studio connection.';

async function request(base:string,action:string,data:object,signal?:AbortSignal) {
  let response:Response;
  try {
    response=await fetch(base+action,{
      method:'POST', headers:{'Content-Type':'application/json','X-Studio-Link':'1'},
      credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', cache:'no-store',
      body:JSON.stringify(data), keepalive:action==='disconnect',
      signal:signal && AbortSignal.any([signal,AbortSignal.timeout(25000)]),
    });
  } catch {
    throw Error('Check the local MCP server and browser access to the local network. Request a new code.');
  }
  if (response.status===403) throw Error('The code or connection expired. Request a new studio_link code.');
  if (response.status===413) throw Error('Snapshot too large. The show and optional spectrum each have a 16 MiB limit.');
  if (!response.ok) throw Error(action==='share'
    ? 'The server could not verify this show and draft. Check the source and use matching Studio versions.'
    : 'The session changed. Request a new code.');
  return response.json();
}
function release(peer:Peer) {
  void request(peer.base,'disconnect',{key:peer.key}).catch(()=>{ /* Expiry also revokes abandoned tabs. */ });
}

export function linkPanel({dialog,show,map,music,capture,preview,compare,open,pause,keep}:LinkConfig) {
  const find=<T extends HTMLElement=HTMLElement>(id:string)=>dialog.querySelector<T>('#'+id)!;
  const button=(id:string)=>find<HTMLButtonElement>(id);
  const toggle=button('sa-link'),panel=find('sl-panel');
  if (!linkAvailable(new URL(window.location.href)) || window.top!==window.self) {
    toggle.remove(); panel.remove();
    return {close(){}};
  }
  toggle.hidden=false;
  panel.innerHTML=`<div class="sl-link-heading"><strong>${icon('Cable',16)}Studio link</strong>
      <span id="sl-state">MCP</span><button type="button" id="sl-collapse" aria-label="Collapse Studio link">${icon('ChevronDown',15)}</button></div>
    <div id="sl-start">
      <p>Ask your <a target="_blank" rel="noopener noreferrer" href="https://github.com/eric-rolph/open-ambilight/blob/main/docs/studio-mcp.md#link-an-open-studio-tab">local assistant ↗</a> for a <code>studio_link</code> code. Only use a code you requested.</p>
      <p id="sl-privacy">The local server receives the show, previewed steps, selection and section analysis. Your assistant may send tool results to its provider.</p>
    </div>
    <div id="sl-session" hidden>
      <div class="sl-source"><strong id="sl-name"></strong><span id="sl-revision"></span></div>
      <div id="sl-meta"></div>
      <div id="sl-audio-state"></div>
      <div id="sl-score-state" hidden></div>
      <div id="sl-artist-state"></div>
    </div>
    <div id="sl-audio">
      <label><input type="checkbox" autocomplete="off" id="sl-music" aria-describedby="sl-audio-info">
        Include Output check analysis this time</label>
      <p id="sl-audio-info">Adds sensitivity and, for recordings, 40 Hz spectrum data to the local snapshot. No audio file is attached.</p>
      <div id="sl-scoring" hidden>
        <label><input type="checkbox" autocomplete="off" id="sl-score" aria-describedby="sl-score-info">
          Include section scoring analysis this time</label>
        <p id="sl-score-info">Shares hit timing, available instrument levels and recording fingerprint with the local server for section edits.</p>
      </div>
      <label for="sl-artist">Artist preferences for this snapshot</label>
      <select id="sl-artist" autocomplete="off" aria-describedby="sl-artist-info" style="width:100%;min-width:0"></select>
      <p id="sl-artist-info"></p>
      <div id="sl-constraints" hidden>
        <div class="sl-flex">
          <button type="button" class="box" id="sl-scope">${icon('SlidersHorizontal',14)} Choose cues &amp; fields</button>
          <button type="button" id="sl-unlimit" hidden>Clear limits</button>
        </div>
        <p id="sl-scope-summary"></p>
      </div>
      <label id="sl-release" hidden><input type="checkbox" autocomplete="off" id="sl-open">
        Allow proposals outside the previous limits on this next share</label>
    </div>
    <div id="sl-pair">
      <label for="sl-code">One-time code</label>
      <div class="sl-flex"><input id="sl-code" type="password" autocomplete="off" spellcheck="false"
        maxlength="52" placeholder="Paste code" aria-describedby="sl-privacy">
        <button type="button" class="box" id="sl-share">${icon('Cable',15)}Share snapshot</button></div>
    </div>
    <div id="sl-status" role="status" aria-live="polite"></div>
    <div id="sl-inbox"></div>
    <div id="sl-tools" class="sl-flex" hidden>
      <button type="button" id="sl-disconnect">Disconnect</button>
      <button type="button" id="sl-keep" class="box" hidden>Save versions</button>
      <button type="button" id="sl-dismiss" hidden>Dismiss all</button>
      <button type="button" id="sl-refresh" class="box">${icon('RotateCcw',14)}Share latest</button>
    </div>
    <p id="sl-boundary" hidden></p>`;
  const code=find<HTMLInputElement>('sl-code'),start=find('sl-start'),session=find('sl-session');
  const include=find<HTMLInputElement>('sl-music'),audioState=find('sl-audio-state');
  const includeScore=find<HTMLInputElement>('sl-score'),scoreState=find('sl-score-state');
  const customScoring=!!(map?.hits || map?.study) && !bundledAnalysis(show,map);
  find('sl-scoring').hidden=!customScoring;
  const artist=find<HTMLSelectElement>('sl-artist'),artistInfo=find('sl-artist-info');
  let artistSnapshot:string|null|undefined;
  let limits:{order:ArtistOrder;choice:string;current():boolean}|undefined;
  let requestDialog:HTMLDialogElement|undefined;
  // Consent to share a profile is one-shot. Dropping a restriction also
  // needs an explicit choice, even after a failed pairing or a stale draft.
  let limited=false;
  const unrestricted=find<HTMLInputElement>('sl-open');
  const needsRelease=()=>limited&&!limits;
  function releaseState(){
    find('sl-release').hidden=!needsRelease();
    share.disabled=refresh.disabled=working||(needsRelease()&&!unrestricted.checked);
  }
  unrestricted.onchange=releaseState;
  function scopeState(){
    unrestricted.checked=false;
    releaseState();
    find('sl-constraints').hidden=!artist.value;
    button('sl-unlimit').hidden=!limits;
    find('sl-scope-summary').textContent=limits
      ? artistOrderLabel(limits.order)+'. Only this proposal can be returned.'
      : 'Open proposals. Choose limits to restrict this snapshot to specific edits.';
  }
  function resetLimits(){
    requestDialog?.close();
    requestDialog=undefined;
    limits=undefined;
    scopeState();
  }
  artist.onchange=resetLimits;
  button('sl-unlimit').onclick=resetLimits;
  button('sl-scope').onclick=async()=>{
    const choice=artist.value, expected=artistSnapshot;
    if(!choice||working||tab?.inbox)return;
    try{
      pause();
      const view=capture();
      const name=artist.selectedOptions[0].text;
      const {portable}=await transferSource(show,map);
      const valid=()=>alive()&&!working&&!tab?.inbox&&artist.value===choice&&artistSnapshot===expected&&view.current();
      if(!valid())return;
      const selected=selectedProfile(choice,expected)!;
      requestDialog=openArtistRequest({
        base:show,seed:portable,map,prior:view.draft,music,time:view.time,current:valid,
        linked:{profile:{name,samples:selected.samples},initial:limits?.order,
          accept(order){
            selectedProfile(choice,expected);
            limited=true;
            limits={order,choice,current:view.current};
            scopeState();
          }},
      });
    }catch(e){tell(message(e),true)}
  };
  function loadProfiles() {
    artist.replaceChildren(new Option('No artist profile','',true,true));
    artistSnapshot=undefined;
    try {
      const shelf=loadArtists(localStorage);
      artistSnapshot=shelf.snapshot;
      shelf.entries.forEach(({name},i)=>artist.add(new Option(name,String(i+1))));
      artistInfo.textContent=shelf.entries.length
        ? 'Shares only musical summaries and edits from one profile. Its name stays here.'
        : 'Try the Nightfall example or save your own in Production score.';
    } catch {
      artistInfo.textContent='Your artist library is unavailable. The built-in example still works.';
    }
    artist.add(new Option(artistExample.name,'example'));
  }
  function selectedProfile(choice:string,expected:typeof artistSnapshot) {
    if (!choice) return;
    if (choice==='example') return {format:artistFormat,samples:artistExample.samples};
    const shelf=loadArtists(localStorage);
    const entry=shelf.entries[Number(choice)-1];
    if (!entry || shelf.snapshot!==expected)
      throw Error('Artist profiles changed. Reopen Studio link and choose a profile again.');
    return {format:artistFormat,samples:entry.samples};
  }
  function resetSharing() {
    include.checked=includeScore.checked=false;
    artist.value='';
    resetLimits();
  }
  const status=find('sl-status'),inbox=find('sl-inbox'),share=button('sl-share'),refresh=button('sl-refresh');
  const dismiss=button('sl-dismiss'),save=button('sl-keep');
  let tab:Lease|undefined,peer:Peer|undefined,task:AbortController|undefined,interval=0;
  let closed=false,working=false;
  const alive=()=>!closed && dialog.open && toggle.isConnected;
  const tell=(text:string,warn=false)=>{
    status.textContent=text;
    status.classList.toggle('sl-warn',warn);
  };
  const paint=()=>{
    const count=tab?.inbox?.rows.length??0;
    const label=count?count+' ready':tab?.stale?'Out of date':tab?'Connected':working?'Connecting':'MCP';
    toggle.dataset.state=count?'ready':tab?.stale?'stale':tab?'linked':'off';
    toggle.querySelector('span')!.textContent=count?String(count):'MCP';
    toggle.title='Studio link · '+label;
    toggle.setAttribute('aria-label','Studio link · '+label);
    find('sl-state').textContent=label;
    panel.dataset.state=toggle.dataset.state;
    start.hidden=find('sl-pair').hidden=!!tab;
    session.hidden=!tab;
    share.disabled=code.disabled=working;
    include.disabled=includeScore.disabled=working||!!count;
    artist.disabled=working||!!count||artist.options.length<2;
    if (count) resetSharing();
    find('sl-audio').hidden=!!count;
    audioState.textContent=tab?.music?'Shared · '+tab.music:'Output check analysis off';
    audioState.hidden=!tab;
    scoreState.hidden=!tab||!customScoring;
    scoreState.textContent=tab?.score?'Shared · Section scoring analysis':'Section scoring analysis off';
    scoreState.classList.toggle('sl-shared',!!tab?.score);
    audioState.classList.toggle('sl-shared',!!tab?.music);
    find('sl-artist-state').textContent=tab?.artists
      ? 'Shared · '+tab.artists+' artist example'+(tab.artists===1?'':'s')+' · Name omitted'+(tab.restriction?' · Only '+artistOrderLabel(tab.restriction.order):'')
      : 'Artist preferences off';
    find('sl-boundary').textContent=((tab?.music || tab?.score) && !count ? 'Leave unchecked to remove analysis on the next share. ' : '')+
      'Share latest replaces the snapshot and remote drafts. Closing Show assistant disconnects.';
    find('sl-tools').hidden=!tab&&!working;
    refresh.hidden=!tab||!!count;
    save.hidden=dismiss.hidden=!count;
    save.disabled=dismiss.disabled=working;
    releaseState();
    find('sl-boundary').hidden=!tab;
    if (!count) inbox.replaceChildren();
    if (!tab) {
      for (const id of ['sl-name','sl-revision','sl-meta']) find(id).textContent='';
      return;
    }
    const view=tab.view,source=view.view;
    if (find('sl-revision').textContent===tab.revision.slice(0,8)) return;
    find('sl-name').textContent=source.name;
    find('sl-revision').textContent=tab.revision.slice(0,8);
    find('sl-meta').textContent='Playhead · Cue '+(source.cues.findLastIndex(c=>c.time<=view.time)+1)+' · '+clock(view.time,true)+
      ' · '+(view.draft?'With working draft':'Source show');
  };
  function expand(visible:boolean) {
    panel.hidden=!visible;
    if (!visible) {
      resetSharing();
      artist.replaceChildren();
      artistSnapshot=undefined;
    }
    toggle.setAttribute('aria-expanded',String(visible));
    if (visible) {
      loadProfiles();
      resetLimits();
      paint();
      open();
      panel.scrollIntoView({block:'start'});
      if (!tab && !working) code.focus({preventScroll:true});
    }
  }
  function stop(reason:string,warn=false) {
    clearTimeout(interval);
    task?.abort();
    task=undefined;
    if (peer) release(peer);
    tab=peer=undefined;
    working=false;
    code.value='';
    resetSharing();
    paint();
    tell(reason,warn);
  }
  function changed(link:Lease) {
    if (!link.stale && !link.view.current()) {
      link.stale=true;
      resetSharing();
    }
    return link.stale;
  }
  function ack(link:Lease,id:string,state:string,signal:AbortSignal) {
    return request(link.peer.base,'ack',{key:link.peer.key,id,state},signal);
  }
  function present(link:Lease) {
    const {rows}=link.inbox!;
    inbox.replaceChildren(...rows.map((offer,i)=>{
      const row=document.createElement('article');
      const details=offer.kind==='extended'?'Extends draft':offer.kind==='alternative'?'Replaces draft':'From source';
      const steps=offer.draft.text.split('\n').length;
      row.innerHTML=`<div class="sl-flex">
        <button type="button" data-preview="${i}" title="Preview these steps in the editor">
          <span>${esc(offer.name)}</span><small>Preview</small></button>
        <button type="button" data-compare="${i}" aria-label="Compare ${esc(offer.name)} on stage" title="Compare on stage">${icon('Columns2',16)}</button></div>
        <div class="sl-metrics">Cue ${offer.cue} · ${offer.fields} field${offer.fields===1?'':'s'} · ${details}</div>
        <details><summary>${steps} step${steps===1?'':'s'}${offer.warnings?' · '+offer.warnings+' checks':''}${offer.confirm?' · Confirm changes':''}</summary>
        <pre>${esc(offer.draft.text)}</pre></details>`;
      row.querySelector<HTMLButtonElement>('[data-preview]')!.onclick=()=>void decide(link,offer);
      row.querySelector<HTMLButtonElement>('[data-compare]')!.onclick=()=>{
        if (!link.inbox || link!==tab || working) return;
        if (changed(link)) return void decide(link);
        try {
          compare(offer,x=>replayOffer(show,map,link.source,x.draft).show,rows.filter(x=>x!==offer));
        } catch (e) { tell(message(e),true); }
      };
      return row;
    }));
    tell(rows.length+' proposal'+(rows.length===1?'':'s')+' ready. Preview one to edit it, or compare on stage first.');
    paint();
  }
  function schedule() {
    clearTimeout(interval);
    if (tab && alive()) interval=window.setTimeout(poll,1300);
  }
  function begin() {
    clearTimeout(interval);
    task?.abort();
    const run=task=new AbortController();
    return run.signal;
  }
  function end(signal:AbortSignal) {
    if (signal.aborted) return;
    working=false;
    task=undefined;
    paint();
    schedule();
  }
  async function poll() {
    const link=tab;
    if (!link || !alive() || working) return;
    const signal=begin();
    try {
      const {delivery}=await request(link.peer.base,'poll',{key:link.peer.key},signal);
      if (signal.aborted || !alive()) return;
      if (changed(link)) {
        const id=delivery?.id??link.inbox?.id;
        link.inbox=undefined;
        if (id || !status.classList.contains('sl-warn')) tell('Local edits since sharing. Share latest to request a revision.',true);
        if (id) await ack(link,id,'rejected',signal);
        return;
      }
      if (!delivery) return;
      if (typeof delivery.id!=='string' || typeof delivery.packet!=='string') throw Error('Invalid review packet.');
      let rows:LinkOffer[];
      try {
        rows=await readOffers(show,map,link.source,delivery.packet,link.view.draft,signal,link.restriction);
        if (signal.aborted || !alive()) return;
        if (changed(link)) throw Error('The draft changed during validation. Share latest to continue.');
      } catch(e) {
        if (signal.aborted) return;
        tell(message(e),true);
        await ack(link,delivery.id,'rejected',signal);
        return;
      }
      await ack(link,delivery.id,'received',signal);
      if (signal.aborted || !alive()) return;
      link.inbox={id:delivery.id,rows,packet:delivery.packet};
      if (changed(link)) return;
      present(link);
    } catch(e) {
      if (!signal.aborted) stop(message(e),true);
    } finally { end(signal); }
  }
  async function decide(link:Lease,offer?:LinkOffer|'save') {
    if (working || !alive() || link!==tab || !link.inbox) return;
    const signal=begin();
    const {id}=link.inbox;
    working=true;
    paint();
    try {
      // Recheck the server lease before moving any operator focus or steps.
      await request(link.peer.base,'poll',{key:link.peer.key},signal);
      if (signal.aborted || !alive()) return;
      if (changed(link)) {
        link.inbox=undefined;
        tell('Local edits since sharing. Share latest to continue.',true);
        await ack(link,id,'rejected',signal);
        return;
      }
      if (offer==='save') {
        // Explicit local copy only. Saving leaves the working draft and
        // delivery intact, even if a version name conflicts on this device.
        await keep(link.inbox.packet);
        return;
      }
      if (offer) {
        preview(offer.draft,link.source.portable);
        link.stale=true;
      }
      link.inbox=undefined;
      tell(offer?'Previewing '+offer.name+'. Undo restores the prior draft.':'Dismissed. The working draft is unchanged.');
      paint();
      await ack(link,id,offer?'previewed':'dismissed',signal);
    } catch(e) {
      if (!signal.aborted) stop(message(e),true);
    } finally { end(signal); }
  }
  async function publish() {
    if (working || !alive() || tab?.inbox) return;
    if (needsRelease()&&!unrestricted.checked)
      return tell('Select a profile and limits again or explicitly allow other proposals.',true);
    // Consent is for one snapshot only, including failed or cancelled attempts.
    const withMusic=include.checked,withScore=includeScore.checked,choice=artist.value,expected=artistSnapshot,approved=limits;
    resetSharing();
    let invite:ReturnType<typeof linkCode>|undefined;
    let view:ReturnType<typeof capture>;
    try {
      if (!peer) invite=linkCode(code.value);
      selectedProfile(choice,expected);
      if(approved && (approved.choice!==choice || !approved.current()))
        throw Error('The draft changed. Choose the profile and limits again.');
      view=capture();
    } catch(e) { tell(message(e),true); return; }
    const signal=begin();
    working=true;
    paint();
    tell('Checking the show and selection…');
    try {
      let sample:TraceMusicData|undefined;
      if (withMusic) {
        tell('Preparing Output check analysis…');
        try {
          sample=await music(signal,p=>{
            if (!signal.aborted && alive()) tell('Analyzing recording · '+Math.round(p*100)+'%');
          });
        } catch {
          throw Error('Could not prepare Output check analysis. Check the recording or share without it.');
        }
        if (signal.aborted || !alive()) return;
      }
      const {source,payload}=await sharedScore(show,map,view,sample,withScore);
      if (signal.aborted || !alive()) return;
      if (!view.current()) throw Error('The draft changed. Check your steps before sharing.');
      if (!peer && invite) {
        const {base,token}=invite;
        const {key}=await request(base,'pair',{token},signal);
        if (!/^[0-9a-f]{64}$/.test(key)) throw Error('Invalid Studio link.');
        if (signal.aborted || !alive()) return release({base,key});
        peer={base,key};
        code.value='';
      }
      if (!view.current()) throw Error('The draft changed. Pair again to share the new version.');
      tell('Sharing with the local server…');
      // Audio analysis and pairing can take time. Recheck the shelf immediately
      // before sending so a changed profile can never inherit an earlier opt-in.
      const profile=selectedProfile(choice,expected);
      const restriction=profile && approved ? {order:approved.order,samples:profile.samples,anchor:{
        cue:payload.selection.cue-1,layer:payload.selection.layer-1,fixture:(payload.selection.fixture??0)-1,
      }} : undefined;
      const snapshot=profile?{...payload,artist:profile,...(restriction && {artistOrder:restriction.order})}:payload;
      const {revision}=await request(peer!.base,'share',{key:peer!.key,snapshot},signal);
      if (signal.aborted || !alive()) return;
      if (typeof revision!=='string' || !/^[0-9a-f]{64}$/.test(revision)) throw Error('Invalid Studio revision.');
      limited=!!restriction;
      tab={peer:peer!,revision,view,source,stale:!view.current(),artists:profile?.samples.length,restriction,
        score:withScore,music:sample && signalLabels[sample.audio]+' · '+sample.sensitivity+'× sensitivity'};
      tell(tab.stale?'Local edits since sharing. Share latest to continue.':restriction?'Connected. Ask the assistant to propose the selected artist edits.':'Connected. Waiting for proposals.',tab.stale);
    } catch(e) {
      if (!signal.aborted) stop(message(e),true);
    } finally { end(signal); }
  }
  toggle.onclick=()=>expand(!!panel.hidden || panel.getBoundingClientRect().top < toggle.getBoundingClientRect().bottom - 4);
  button('sl-collapse').onclick=()=>{ expand(false); toggle.focus(); };
  button('sl-disconnect').onclick=()=>stop('Disconnected. Local edits are unchanged.');
  share.onclick=refresh.onclick=()=>void publish();
  save.onclick=()=>{ if (tab) void decide(tab,'save'); };
  dismiss.onclick=()=>{ if (tab) void decide(tab); };
  code.onkeydown=e=>{ if (e.key==='Enter' && !e.isComposing) {e.preventDefault();void publish();} };
  const leave=()=>stop('Disconnected. Request a new code to share again.');
  window.addEventListener('pagehide',leave);
  function close() {
    closed=true;
    window.removeEventListener('pagehide',leave);
    leave();
  }
  return {close};
}
