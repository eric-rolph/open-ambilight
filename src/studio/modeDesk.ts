import { openFrameReview } from './frameReview';
import { cueAt, fixtureNumbers, groups, type Show } from './model';
import type { ModeResult } from './modeJob';
import { loadMode } from './modeLoad';
import { modeChoices, modeSelection, type ModeChoice } from './modeSelection';
import { previewMode } from './modeRehearsal';
import { capabilities, patchSheet, programming, rehearsal } from './modeSheet';
import type { TraceMusic } from './outputPanel';
import type { TraceMusicData } from './outputTrace';
import { buildPatch } from './patch';
import { rehearsalSignal } from './replayMusic';
import { esc, icon } from './ui';
import './modeDesk.css';

type Draft = { show:Show; stage(time:number):void };
type Host = {
  original:Show; base:Show; selection:string; key?:string; maxSlots?:number; keepFine?:boolean;
  at:number; camera:string; music:TraceMusic;
  check(choice:ModeChoice,line:string):Draft;
};
const pageSize=12;
type Panel = 'features'|'program'|'channels';

export function openModeDesk({original,base,selection,key,maxSlots,keepFine,at,camera,music,check}:Host) {
  const view=document.createElement('dialog');
  view.className='mode-desk';
  view.setAttribute('aria-labelledby','md-title');
  view.innerHTML=`
    <header><h2 id="md-title">${icon('Cable',18)}Compare fixture modes</h2>
      <button id="md-close" aria-label="Close comparison">${icon('X')}</button>
    </header>
    <form class="md-scope">
      <label>Fixtures <input id="md-selection" maxlength="192" placeholder="1-4, 8" required></label>
      <button type="submit" id="md-check">Check</button>
      <select id="md-bank" aria-label="Select a fixture bank"><option value="">Bank…</option></select>
      <span id="md-count"></span>
      <label class="md-budget">Slot limit <input id="md-budget" type="number" min="1" step="1" placeholder="Any" title="Maximum occupied slots across all selected fixtures"></label>
      <label class="md-precision"><input type="checkbox" id="md-precision">Keep fine controls</label>
    </form>
    <div class="md-body">
      <div class="md-picker">
        <label>${icon('Search',15)}<input type="search" id="md-filter" placeholder="Search modes" aria-label="Filter modes"></label>
        <div id="md-list" aria-label="Factory modes"></div>
        <small>Choose a mode to check the full patch and programming.</small>
      </div>
      <div class="md-detail">
        <div class="md-time">
          <select id="md-cue" aria-label="Rehearsal cue">${base.cues.map((c,i)=>'<option value="'+(i+1)+'">'+(i+1)+' · '+esc(c.name)+'</option>').join('')}</select>
          <label>Seconds <input id="md-time" type="number" step="any" min="0" required></label>
          <select id="md-fixture" aria-label="Inspect changed fixture"></select>
        </div>
        <div id="md-message" role="status"></div>
        <div id="md-map"></div>
        <div class="md-tabs" role="group" aria-label="Details">
          <button id="md-features">Capabilities</button>
          <button id="md-program">Programming</button>
          <button id="md-channels">Channels</button>
        </div>
        <section id="md-sheet" tabindex="0" aria-label="Comparison"></section>
      </div>
    </div>
    <footer>
      <span>Simulation only · Changed fixtures stay muted in the draft.</span>
      <button id="md-frames" disabled>${icon('Columns2')}Compare stage</button>
      <button id="md-stage" disabled>${icon('ArrowRight')}Preview muted draft</button>
    </footer>`;
  document.body.appendChild(view);
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>view.querySelector<T>('#md-'+id)!;
  const button=(id:string)=>el<HTMLButtonElement>(id);
  const scope=el<HTMLInputElement>('selection'), bank=el<HTMLSelectElement>('bank');
  const budget=el<HTMLInputElement>('budget'), precision=el<HTMLInputElement>('precision');
  const filter=el<HTMLInputElement>('filter'), list=el('list'), sheet=el('sheet');
  const cue=el<HTMLSelectElement>('cue'), time=el<HTMLInputElement>('time'), unit=el<HTMLSelectElement>('fixture');
  const frames=button('frames'), stage=button('stage'), patch=buildPatch(base.fixtures);
  const panels:Panel[]=['features','program','channels'];
  let panel:Panel='features', group=0, indices:number[]=[], changed:number[]=[];
  let modes:ReturnType<typeof modeChoices>, result:ModeResult|undefined, draft:Draft|undefined;
  let task:AbortController|undefined, input:TraceMusicData|undefined;
  const banks=new Map<string,string[]>();
  base.fixtures.forEach(f=>{
    const p=f.personality;
    const label=groups[f.group]+' · '+(p ? p.name+' '+p.mode : f.kind+' × '+f.ledCount);
    if (!banks.has(label)) banks.set(label,[]);
    banks.get(label)!.push(f.id);
  });
  for (const [label,ids] of banks) {
    const mask=fixtureNumbers(ids,base.fixtures).replaceAll(' ','');
    if (mask.length<=192) bank.add(new Option(label+' ('+ids.length+')',mask));
  }
  function status(text:string,state='') {
    el('message').textContent=text;
    el('message').dataset.state=state;
  }
  function fail(e:unknown) { status(e instanceof Error?e.message:String(e),'blocked'); }
  function clear() {
    task?.abort();
    task=undefined;
    result=draft=undefined;
    stage.disabled=frames.disabled=true;
    sheet.replaceChildren();
    el('map').replaceChildren();
    for (const id of panels) button(id).disabled=true;
  }
  function paint() {
    if (!result) return;
    const {review:r,sample:s}=result;
    if (panel==='channels'&&!s) panel='features';
    for (const id of panels) {
      button(id).setAttribute('aria-pressed',String(panel===id));
      button(id).disabled=id==='channels'&&!s;
    }
    const focus=Number(unit.value)||changed[0]||indices[0]+1;
    el('map').innerHTML=patchSheet(patch,changed,r,focus);
    sheet.innerHTML=panel==='program'?programming(r):panel==='channels'&&s?rehearsal(s):capabilities(r,group);
    sheet.scrollTop=0;
    if (panel==='channels'&&s) {
      button('prev').onclick=()=>run(Math.max(1,s.start-pageSize));
      button('next').onclick=()=>run(s.nextStart??1);
    } else if (panel==='features' && r.groups.length>1) {
      const pick=el<HTMLSelectElement>('group');
      pick.onchange=()=>{group=pick.selectedIndex; paint(); el('group').focus();};
    }
  }
  function modeLabel(o:typeof modes.options[number]) {
    return /\b\d+\s*ch(?:annels?)?\b/i.test(o.mode) ? o.mode : o.mode+' · '+o.channels+' ch';
  }
  function catalog(reveal=false) {
    const text=filter.value.trim().toLowerCase();
    const options=modes.options.filter(o=>[o.product,o.mode,o.key].join(' ').toLowerCase().includes(text));
    list.innerHTML=options.map(o=>`<button data-mode-key="${esc(o.key)}" aria-pressed="${key===o.key}">
      <strong>${esc(o.product)}</strong><span>${esc(modeLabel(o))}</span>
      <small>${o.fit==='current'?'Current':o.sameProduct?'Same model':o.fit==='candidate'?'Candidate':'Check fit'}</small></button>`).join('')||'<p>No matching modes</p>';
    list.querySelectorAll<HTMLButtonElement>('button').forEach(b=>{
      b.onclick=()=>pick(b.dataset.modeKey!);
      if (reveal && b.dataset.modeKey===key) b.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  function pick(next:string) {
    key=next; group=0;
    list.querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.modeKey===key)));
    changed=indices.filter(i=>base.fixtures[i].personality?.catalog!==key).map(i=>i+1);
    unit.replaceChildren(new Option(changed.length?'All changes ('+changed.length+')':'No changes',''));
    changed.forEach(n=>unit.add(new Option(n+' · '+base.fixtures[n-1].name,String(n))));
    unit.disabled=changed.length<2;
    run();
  }
  function select(preferred?:string) {
    clear();
    try {
      modes=modeChoices(base,scope.value);
      indices=modeSelection(base,modes.selection).indices;
      scope.value=modes.selection;
      bank.value=banks.size && Array.from(bank.options).some(o=>o.value===scope.value)?scope.value:'';
      el('count').textContent=modes.selected+' selected';
      filter.value='';
      key=preferred??modes.options[0].key;
      catalog(true);
      pick(key);
    } catch(e) { indices=[]; list.replaceChildren(); fail(e); }
  }
  async function run(start=1) {
    clear();
    if (!key || !indices.length || modes.selection!==scope.value) return status('Check the fixture selection to continue.');
    if (!budget.validity.valid) return status('Enter a positive whole slot limit, or clear it.','blocked');
    const seconds=time.valueAsNumber;
    if (!Number.isFinite(seconds)||seconds<0||seconds>=base.duration)
      return status('Enter a time from 0 up to '+base.duration.toFixed(2)+' seconds.','blocked');
    cue.value=String(cueAt(base.cues,seconds)+1);
    const choice={selection:modes.selection,key,maxSlots:budget.value?budget.valueAsNumber:undefined,keepFine:precision.checked};
    const controller=task=new AbortController(), signal=controller.signal;
    status('Checking addresses and programming…');
    try {
      if (!input) {
        const raw=await music(signal,n=>{if (!signal.aborted) status('Analyzing music · '+Math.round(n*100)+'%');});
        signal.throwIfAborted();
        input=rehearsalSignal(original,base,base,raw);
      }
      const data=await loadMode({kind:'mode',before:base,...choice,time:seconds,music:input,
        fixture:Number(unit.value)||undefined,start,count:pageSize},signal,
        (done,total)=>status('Rehearsing both modes · '+Math.round(done/total*100)+'%'));
      signal.throwIfAborted();
      result=data;
      status(data.review.reason,data.review.status);
      if (data.review.target) {
        const target=document.createElement('strong');
        target.textContent=data.review.target.label;
        el('message').prepend(target);
      }
      paint();
      if (data.line&&data.sample) {
        draft=check(choice,data.line);
        stage.disabled=frames.disabled=false;
      }
    } catch(e) { if (!signal.aborted) fail(e); }
  }
  scope.value=selection;
  budget.value=maxSlots===undefined?'':String(maxSlots);
  precision.checked=!!keepFine;
  time.value=String(Math.max(0,Math.min(Number(at.toFixed(6)),base.duration-.001)));
  scope.oninput=()=>{
    clear(); indices=[]; list.replaceChildren(); bank.value=''; el('count').textContent='';
    status('Press Enter or Check to compare these fixtures.');
  };
  view.querySelector('form')!.onsubmit=e=>{e.preventDefault(); select(key);};
  bank.onchange=()=>{if (bank.value) {scope.value=bank.value; select();}};
  filter.oninput=()=>{if (indices.length && modes.selection===scope.value) catalog();};
  unit.onchange=()=>run();
  budget.oninput=()=>{clear();status('Press Enter or leave the field to check this slot limit.');};
  budget.onchange=()=>run();
  precision.onchange=()=>run();
  time.oninput=()=>{clear(); status('Press Enter or leave the field to rehearse.');};
  time.onchange=()=>run();
  time.onkeydown=e=>{if (e.key==='Enter') time.blur();};
  cue.onchange=()=>{
    const i=cue.selectedIndex,t=base.cues[i].time;
    time.value=String(Number((t+Math.min(.8,((base.cues[i+1]?.time??base.duration)-t)/2)).toFixed(6)));
    run();
  };
  for (const id of panels) button(id).onclick=()=>{panel=id; paint();};
  frames.onclick=()=>{
    const s=result?.sample;
    if (!draft||!input||!s) return;
    try {
      openFrameReview({original:base,source:original,draft:previewMode(base,draft.show,indices),
        at:s.time,music,inspected:{music:input,start:s.history.start},camera,versions:[],
        name:'Simulated · '+result!.review.target?.label,seekLabel:'Back to modes',seek(){}});
    } catch(e) { fail(e); }
  };
  stage.onclick=()=>{
    if (!draft||!result?.sample) return;
    try { draft.stage(result.sample.time); view.close(); } catch(e) { fail(e); }
  };
  button('close').onclick=()=>view.close();
  view.onkeydown=e=>e.stopPropagation();
  view.onclose=()=>{task?.abort(); view.remove();};
  view.showModal();
  select(key);
}
