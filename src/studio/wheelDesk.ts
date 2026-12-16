import { arcEnd } from './arcPlan';
import type { ArcEvidence } from './arcMusic';
import { localRequest } from './directorRequest';
import { openFrameReview } from './frameReview';
import { catalogGobo, type GoboWheel } from './goboSlots';
import type { Show } from './model';
import { connectionLabel } from './modelConnection';
import type { TraceMusic } from './outputPanel';
import { rehearsalInput } from './rehearsalInput';
import { trackedSource } from './tracking';
import { cueDuration } from './transition';
import { clock, esc, icon, opts } from './ui';
import { drawSlot, drawOptics } from './wheelDiagram';
import { directions, fromToken, opticRequest, readOptic, verifyWheelSteps, wheelSteps,
  type ChoiceMap, type Selection, type WheelChoice, type WheelDirection } from './wheelDirection';
import { compareWheelRange, wheelMenu, type WheelComparison, type WheelMenu,
  type WheelReading, type WheelSnapshot } from './wheelEvidence';
import './wheelDesk.css';

type Draft = { show:Show; stage(time:number): void };
type Settings = {
  original:Show; base:Show; cue:number; fixture:number; music:TraceMusic;
  meters:ArcEvidence[]; aiBrief?:string;
  check(selection:Selection,lines:string[]): Draft;
};
const states = {matched:'Matched', held:'Patch', unknown:'Unknown', different:'Check', disabled:'Muted'};
const message = (error:unknown) => error instanceof Error ? error.message : String(error);
function position(w:WheelReading,value?:string) {
  return catalogGobo(w.key,value)?.label ?? 'Unknown';
}
function owner(w:WheelReading) {
  const a = w.origin;
  if (w.recipe) return 'Recipe · Preset '+w.recipe.preset+' · Part '+w.recipe.part;
  if (!a) return 'From fixture patch';
  const where = a.inherited ? 'Inherited from cue ' : 'Cue ';
  return where+a.cue+' · '+(a.owner==='assistant'?'Assistant':'Operator')+
    (a.protected?' · Protected':a.kind==='restore'?' · Restore':a.value===null?' · Release':'');
}

export function openWheelDesk({original,base,cue,fixture,music,meters,aiBrief,check}:Settings) {
  const desk = document.createElement('dialog');
  desk.className = 'wheel-desk';
  desk.setAttribute('aria-labelledby','ow-title');
  const ai = aiBrief!==undefined;
  const first = base.fixtures.findIndex(f=>f.enabled && wheelMenu(f).length);
  const start = base.fixtures[fixture-1] ? fixture : (first>=0 ? first+1 : 1);
  const s:Selection = {cue,fixture:start,last:start,scope:'only'};
  let menus:WheelMenu[] = [], active:GoboWheel = 'indexedGobo';
  let edits:ChoiceMap = {}, aiNotes:Partial<Record<GoboWheel,string>> = {};
  let checked: Draft|undefined, comparisons:WheelComparison[] = [];
  let input:Awaited<ReturnType<TraceMusic>>|undefined, sample:ReturnType<typeof rehearsalInput>['sample'];
  let time = 0, selected = 0, timer = 0;
  const lifetime = new AbortController();
  let task:AbortController|undefined;
  desk.innerHTML = `<div class="ow-header"><h2 id="ow-title">${icon('Aperture',20)}Fixture optics</h2>
    <span>Gobos &amp; prisms</span><button id="ow-close" aria-label="Close optics">${icon('X')}</button></div>
    <div class="ow-body">
      <div class="ow-location">
        <label>Cue<select id="ow-cue"></select></label>
        <label>Fixture<select id="ow-unit"></select></label>
        <label>Through<input id="ow-last" type="number" min="1" step="1" required title="Last consecutive fixture in this mode"></label>
        <label>Duration<select id="ow-scope"><option value="only">This cue only</option><option value="track">Track forward</option></select></label>
      </div>
      <div id="ow-mode"></div>
      <div id="ow-empty" hidden></div>
      <div id="ow-content" hidden>
        <div class="ow-edit">
          <div id="ow-wheels" role="group" aria-label="Wheel"></div>
          <div id="ow-origin"></div>
          <div id="ow-positions" role="group" aria-label="Wheel positions"></div>
          <div class="ow-motor">
            <label>Motion<select id="ow-motion"></select></label>
            <label><span id="ow-parameter">Speed (%)</span><input type="number" required id="ow-amount" step="1" min="1" max="100"></label>
            <button id="ow-revert">${icon('RotateCcw',14)}Revert wheel</button>
          </div>
          ${ai ? `<div class="ow-ai"><textarea rows="2" id="ow-brief" maxlength="1600" aria-label="Direction for this wheel" placeholder="Try slot 3 in reverse at 35% on the drop"></textarea>
            <button class="box" id="ow-ai">${icon('Sparkles')}Suggest</button>
            <small>${esc(connectionLabel())} receives the brief, musical features and this wheel’s positions. Only this wheel can change.</small></div>`:''}
          <div id="ow-note"></div>
        </div>
        <div class="ow-review">
          <div class="ow-sample"><label>Inspect<select id="ow-inspect"></select></label>
          <button id="ow-stage" class="box">${icon('Columns2',15)}Compare stage</button></div>
          <div class="ow-diagrams">${['Current','Proposal'].map((name,i)=>`<figure><figcaption>${name}</figcaption>
            <canvas id="ow-img${i}" aria-label="${name} optical diagram" width="432" height="278"></canvas>
            <small id="ow-caption${i}"></small></figure>`).join('')}</div>
          <div class="ow-clock"><span id="ow-time"></span><input id="ow-timeline" aria-label="Inspection time in seconds" type="range" step="any"></div>
          <div id="ow-times"></div>
          <div class="ow-heading"><strong>Simulated DMX</strong><span id="ow-wire"></span></div>
          <div id="ow-table"></div>
          <div id="ow-why"></div>
        </div>
      </div>
      <details id="ow-code" hidden><summary>Editable steps</summary><pre></pre></details>
      <div id="ow-info">Wheel diagrams isolate the optics. Artwork, angles and speed are estimates. No hardware output.</div>
    </div>
    <div class="ow-footer"><div role="status" id="ow-status"></div><button class="box" id="ow-reset">Reset edits</button>
    <button id="ow-accept" disabled>Add to draft</button></div>`;
  const el = <T extends HTMLElement=HTMLElement>(k:string)=>desk.querySelector<T>('#ow-'+k)!;
  const button = (k:string)=>el<HTMLButtonElement>(k);
  const select = (k:string)=>el<HTMLSelectElement>(k);
  const field = (k:string)=>el<HTMLInputElement>(k);
  const brief = el<HTMLTextAreaElement>('brief');
  const timeline = field('timeline'), amount = field('amount'), motion = select('motion');
  const unit = select('unit'), cues = select('cue'), last = field('last'), inspect = select('inspect');
  const menu = () => menus.find(m=>m.key===active)!;
  const fixtureAt = (n:number) => base.fixtures[n-1];
  const readings = () => comparisons[selected] ?? comparisons[0];
  const say = (text:string, warn=false) => {
    el('status').textContent=text;
    el('status').classList.toggle('ow-warn',warn);
  };
  const edited = () => Object.keys(edits).length>0;
  const reference = () => {
    const key = active, f = fixtureAt(s.fixture);
    const origin = trackedSource(base.cues,s.cue-1,f.id,key);
    const patch = f.personality?.channels[menu().selector-1].value ?? 0;
    const token = typeof origin?.value==='string' ? origin.value : menu().slots.find(x=>x.byte===patch)?.value;
    return token ? fromToken(token) : undefined;
  };
  const current = () => edits[active] ?? reference();
  function controls() {
    const pending = !!task, dirty = edited();
    for (const node of [unit,cues]) {
      node.disabled = pending || dirty;
      node.title = dirty ? 'Add to draft or reset edits to switch targets.' : '';
    }
    last.disabled = pending || !menus.length;
    select('scope').disabled = pending || !menus.length;
    button('accept').disabled = !checked || pending || !dirty;
    button('stage').disabled = pending || !checked;
    button('reset').disabled = pending || !dirty;
    button('revert').disabled = pending || !edits[active];
    const w=menu();
    if (!w) return;
    const prior = trackedSource(base.cues,s.cue-1,fixtureAt(s.fixture).id,active);
    const locked = !!prior?.protected || !fixtureAt(s.fixture).enabled;
    const choice = current(), slot = w.slots.find(x=>x.slot===choice?.slot);
    const fixed = !slot || slot.macro || !w.drive || slot.slot==='0';
    const direction = fixed ? 'rest' : choice?.direction ?? 'rest';
    motion.innerHTML = opts(Object.fromEntries(Object.entries(directions).filter(([key])=>!key.startsWith('step')||w.stepped)),direction);
    motion.disabled = pending || locked || fixed;
    amount.disabled = motion.disabled || direction==='rest';
    el('parameter').textContent = direction==='index' ? 'Angle (%)' : 'Speed (%)';
    amount.min = direction==='index' ? '0':'1';
    if (document.activeElement!==amount || amount.disabled) amount.value = amount.disabled?'':String(choice?.amount??35);
    for (const b of el('positions').querySelectorAll('button')) {
      b.disabled = pending || locked;
      b.ariaPressed=String(b.dataset.slot===choice?.slot);
    }
    for (const b of el('wheels').querySelectorAll('button')) {
      b.disabled=pending;
      b.ariaPressed=String(b.dataset.wheel===active);
      b.toggleAttribute('data-edited', !!edits[b.dataset.wheel as GoboWheel]);
    }
    if (ai) {
      brief.disabled = pending;
      button('ai').disabled = !pending && (locked || !!base.cues[s.cue-1].arc?.locked);
      button('ai').innerHTML=pending?'Stop':icon('Sparkles')+'Suggest';
    }
    const label = prior ? (prior.owner==='operator'?'Operator':'Assistant')+' · cue '+(prior.index+1) : 'Fixture patch';
    el('origin').textContent=label+(locked?' · '+(prior?.protected?'Protected':'Disabled'):'')+
      ' · '+(w.drive?w.drive*8+'-bit drive':'Static wheel');
    el('note').textContent = aiNotes[active] ?? (slot?.macro?'Manufacturer macro. The diagram omits its movement.':
      locked ? 'Review the source in Cues → Tracking.' : 'Select an insert to try it. Combine wheels before adding the edit.');
  }
  function positions() {
    const w = menu(), f = fixtureAt(s.fixture);
    el('positions').replaceChildren(...w.slots.map(slot=>{
      const b = document.createElement('button');
      b.dataset.slot=slot.slot;
      b.title=slot.label+' · selector '+slot.byte+' at rest';
      b.setAttribute('aria-label',slot.label);
      if (slot.macro) b.innerHTML='<span>'+esc(slot.label)+'</span>';
      else {
        b.innerHTML='<canvas width="88" height="88"></canvas><span>'+esc(slot.label)+'</span>';
        drawSlot(b.querySelector('canvas')!,f,w,slot);
      }
      b.onclick = () => {
        const x=current();
        change({ slot:slot.slot, amount:x?.amount||35,
          direction:w.drive&&!slot.macro&&slot.slot!=='0'? x?.direction??'rest':'rest' });
      };
      return b;
    }));
    controls();
  }
  function describe(x:WheelSnapshot, side:number) {
    const caption=drawOptics(el<HTMLCanvasElement>('img'+side),fixtureAt(x.fixture),x,time,side===1);
    el('caption'+side).textContent=caption+(!x.lit?' · Dark':'');
  }
  function evidence() {
    const report=readings();
    if (!report?.before || !report.after) return;
    const {before,after}=report;
    const changes = report.changes.filter(r=>r.status==='changed');
    describe(before,0);
    describe(after,1);
    el('time').textContent=clock(time,true)+' · Q'+after.cue;
    timeline.value=String(time);
    const slots=changes.reduce((sum,r)=>sum+r.changedBytes,0);
    el('wire').textContent=slots+' byte'+(slots===1?'':'s')+' changed · #'+after.fixture;
    const a = before.wheels.find(w=>w.key===active)!;
    const b = after.wheels.find(w=>w.key===active)!;
    const rows=b.bytes.map((v,i)=>{
      const old=a.bytes[i], changed=old.value!==v.value;
      return `<tr class="${changed?'ow-changed':''}"><td>${['Selector','Drive','Fine'][i]}</td>
        <td>U${v.universe}.${String(v.channel).padStart(3,'0')}</td><td>${old.value}</td><td>${v.value}</td></tr>`;
    });
    el('table').innerHTML=`<table><thead><tr><th>${esc(menu().name)}</th><th>Address</th><th>Before</th><th>After</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table>
      <div class="ow-decoded"><span>${esc(owner(b))}</span><b>${states[b.status]}</b></div>
      <div class="ow-tokens"><span>Target</span><strong>${esc(position(b,b.requested))}</strong>
      <span>Decoded</span><strong>${esc(position(b,b.readback))}</strong></div>`;
    const generic = after.preview && after.preview!=='open' ? 'Generic '+after.preview+' is preview only. ' : '';
    el('why').textContent=generic+b.reason+(after.matchedPreview?'':' Use equipment preview to see the wheel masks on stage.');
    el('why').classList.toggle('ow-warn',!!generic || ['disabled','unknown','different'].includes(b.status));
    el('times').querySelectorAll('button').forEach(btn=>btn.ariaPressed=String(time===Number(btn.dataset.time)));
    const affected=comparisons.filter(c=>c.changes.some(change=>change.status==='changed')).length;
    const mismatch=comparisons.filter(c=>c.after?.wheels.some(w=>edits[w.key] && (w.status==='different'||w.status==='unknown'||!!w.recipe))).length;
    const forecast = s.scope==='only' ? 'Cue '+s.cue+' only' : 'Tracks to the next instruction';
    const restored = !!checked && after.cue>s.cue && s.scope==='only' && !affected;
    const across = restored ? 'Following cue restored' : comparisons.length>1 ? affected+' of '+comparisons.length+' fixtures changed' : slots?'Wheel output changed':'Same wheel output';
    say(checked ? [forecast,across,mismatch?mismatch+' to review':''].filter(Boolean).join(' · ')
      : 'Select a position to compare with the current settings.', !!mismatch || (!!checked&&!affected&&!restored));
  }
  function invalidate() {
    window.clearTimeout(timer);
    comparisons=[];
    checked=undefined;
    button('accept').disabled=button('stage').disabled=true;
    el('table').replaceChildren();
    el('wire').textContent=el('why').textContent='';
    el('code').hidden=true;
    for (const i of [0,1]) {
      const canvas=el<HTMLCanvasElement>('img'+i);
      canvas.getContext('2d')!.clearRect(0,0,canvas.width,canvas.height);
      el('caption'+i).textContent='';
    }
  }
  function rehearse() {
    invalidate();
    if (!menus.length || !input || !desk.open) return;
    try {
      const units = base.fixtures.slice(s.fixture-1,s.last);
      if (!last.validity.valid || s.last<s.fixture || units.length!==s.last-s.fixture+1 ||
          units.some(f=>f.personality?.catalog!==fixtureAt(s.fixture).personality?.catalog))
        throw Error('Use consecutive fixtures of this same mode, up to 256 at a time.');
      // Changing the range or duration must never relax a generated choice's protections.
      if (Object.keys(aiNotes).length) {
        const generated:ChoiceMap={};
        for (const key of Object.keys(aiNotes) as GoboWheel[]) generated[key]=edits[key];
        wheelSteps(base,s,menus,generated,true);
      }
      const batch = wheelSteps(base,s,menus,edits);
      const proposal = batch.lines.length ? check({...s},batch.lines) : undefined;
      if (proposal) verifyWheelSteps(base,proposal.show,s,batch);
      comparisons=compareWheelRange(base,proposal?.show??base,units.map(f=>f.id),time,sample?.(time));
      if (comparisons.some(r=>!r.after?.wheels.some(w=>w.key===active) || !r.before?.wheels.some(w=>w.key===active)))
        throw Error('The selected wheel is missing in this range.');
      checked=proposal;
      inspect.replaceChildren(...comparisons.map(r=>new Option('#'+r.after!.fixture+' · '+r.after!.name)));
      selected=Math.min(comparisons.length-1,selected);
      inspect.selectedIndex=selected;
      el('code').hidden=!proposal;
      el('code').querySelector('pre')!.textContent=batch.lines.join('\n');
      evidence();
    } catch(error) {
      invalidate();
      say(message(error),true);
    }
    controls();
  }
  function change(choice?:WheelChoice, note?:string) {
    if (choice) edits[active]=choice;
    else delete edits[active];
    if (note) aiNotes[active]=note;
    else delete aiNotes[active];
    controls();
    rehearse();
  }
  function jump(t:number) {
    time=t;
    rehearse();
  }
  function target() {
    edits={}; aiNotes={}; selected=0;
    s.cue=Number(cues.value);
    s.fixture=Number(unit.value);
    const f=fixtureAt(s.fixture), c=base.cues[s.cue-1];
    last.min=last.value=String(s.fixture);
    last.max=String(Math.min(s.fixture+255,base.fixtures.length));
    s.last=s.fixture;
    invalidate();
    menus=f?wheelMenu(f):[];
    el('mode').textContent = f ? [f.personality?.manufacturer,f.personality?.name,f.personality?.mode,
      f.enabled?'':'Fixture muted'].filter(Boolean).join(' · ') || f.name : 'Empty patch';
    el('empty').hidden=!!menus.length;
    el('content').hidden=!menus.length;
    last.closest('label')!.hidden=!menus.length;
    if (!menus.length) {
      el('empty').textContent='This mode has no verified optical wheel. Generic patterns affect rehearsal only. ';
      if (first>=0) {
        const use=document.createElement('button');
        use.className='box';
        use.textContent='Inspect #'+(first+1)+' · '+fixtureAt(first+1).name;
        use.onclick=()=>{ unit.value=String(first+1); target(); };
        el('empty').append(use);
      }
      controls();
      say('Select a patched fixture with a supported wheel.');
      return;
    }
    if (!menu()) active=menus[0].key;
    el('wheels').replaceChildren(...menus.map(w=>{
      const b=document.createElement('button');
      b.textContent=w.name;
      b.dataset.wheel=w.key;
      b.onclick=()=>{ active=w.key; positions(); if (readings()) evidence(); };
      return b;
    }));
    positions();
    const end=arcEnd(base,s.cue-1), next=base.cues[s.cue];
    const later=next? (next.time+arcEnd(base,s.cue))*.5:end;
    const stop=Math.max(c.time,end-Math.min(.001,(end-c.time)/10));
    const midpoint=(c.time+end)/2;
    const test=Math.min(stop,Math.max(midpoint,c.time+cueDuration(c)+.05));
    const samples:[string,number][]=[['Entry',c.time],['Middle',midpoint],['End',stop]];
    if (next) samples.push(['Next cue',later]);
    timeline.min=String(c.time);
    timeline.max=String(next?later:stop);
    el('times').replaceChildren(...samples.map(([name,t])=>{
      const b=document.createElement('button');
      b.textContent=name;
      b.dataset.time=String(t);
      b.onclick=()=>jump(t);
      return b;
    }));
    time=test;
    timeline.value=String(time);
    el('time').textContent=clock(time,true);
    rehearse();
  }
  unit.onchange=cues.onchange=target;
  last.oninput=()=>{ s.last=last.valueAsNumber; selected=0; rehearse(); };
  select('scope').onchange=()=>{s.scope=select('scope').value as Selection['scope']; rehearse();};
  inspect.onchange=()=>{ selected=inspect.selectedIndex; evidence(); };
  motion.onchange=()=>{
    const choice=current();
    if (!choice) return;
    const direction=motion.value as WheelDirection;
    change({...choice,direction,amount:choice.amount || (direction==='index'?0:35)});
  };
  amount.oninput=()=>{
    const choice=current();
    if (!choice) return;
    invalidate();
    if (!amount.validity.valid) { say('Enter a whole percentage in range.',true); return; }
    edits[active]={...choice,amount:amount.valueAsNumber};
    delete aiNotes[active];
    controls();
    timer=window.setTimeout(rehearse,120);
  };
  timeline.oninput=()=>{
    time=timeline.valueAsNumber;
    el('time').textContent=clock(time,true);
    invalidate();
    timer=window.setTimeout(rehearse,65);
  };
  button('revert').onclick=()=>change();
  button('reset').onclick=()=>{ edits={}; aiNotes={}; positions(); rehearse(); };
  button('accept').onclick=()=>{
    if (!checked||task) return;
    try { checked.stage(time); desk.close(); }
    catch(error) { invalidate(); say(message(error),true); }
  };
  button('stage').onclick=()=>{
    if (!checked||!input) return;
    // Compare exactly the matched wheel projection on both sides, even if
    // the editor is currently in the generic design preview.
    openFrameReview({original:{...base,equipmentPreview:true},draft:{...checked.show,equipmentPreview:true},
      name:'Equipment preview',at:time,camera:'front',versions:[],music:async()=>input!,
      seekLabel:'Inspect here',seek:t=>jump(Math.max(+timeline.min,Math.min(+timeline.max,t)))});
  };
  if (ai) {
    brief.value=aiBrief;
    button('ai').onclick=async()=>{
      if (task) { task.abort(); return; }
      const request=new AbortController();
      task=request;
      controls();
      try {
        const w=menu(), m=meters[s.cue-1];
        if (!last.validity.valid || !input) throw Error('Finish the fixture selection first.');
        // Check every fixture before passing even the musical summary to AI.
        wheelSteps(base,s,menus,{[active]:{slot:'0',direction:'rest',amount:0}},true);
        say('Choosing a position from '+w.name+'…');
        const reply=await localRequest('direct',opticRequest(base,s,m,w,brief.value),request.signal);
        request.signal.throwIfAborted();
        const {choice,note}=readOptic(reply,w,m);
        wheelSteps(base,s,menus,{[active]:choice},true);
        change(choice,note);
      } catch(error) { say(request.signal.aborted?'Stopped. No AI changes.':message(error),!request.signal.aborted); }
      finally { task=undefined; controls(); }
    };
  }
  button('close').onclick=()=>desk.close();
  desk.onkeydown=e=>e.stopPropagation();
  desk.onclose=()=>{
    window.clearTimeout(timer);
    lifetime.abort();
    task?.abort();
    desk.remove();
  };
  cues.replaceChildren(...base.cues.map((c,i)=>new Option((i+1)+' · '+c.name,String(i+1))));
  cues.value=String(s.cue);
  unit.replaceChildren(...base.fixtures.map((f,i)=>new Option((i+1)+' · '+f.name,String(i+1))));
  unit.value=String(start);
  document.body.append(desk);
  desk.showModal();
  target();
  if (menus.length) say('Preparing fixture readback…');
  void music(lifetime.signal,progress=>say('Analysing recording '+Math.round(progress*100)+'%'))
    .catch(()=>({audio:'clock' as const,sensitivity:1})).then(q=>{
      if (!desk.open) return;
      input=q;
      const source=rehearsalInput(original,base,base,input);
      sample=source.sample;
      if (!sample) input={...input,audio:'clock'};
      el('info').textContent=source.audio+' · Wheel diagrams isolate optics. Artwork, angles and speed are estimates. No hardware output.';
      rehearse();
    });
}
