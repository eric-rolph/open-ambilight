import { rehearsalSignal } from './replayMusic';
import { type Explanation, type ExplainQuery } from './explainOutput';
import { editTargets, explainView } from './explainView';
import { clamp, type Show } from './model';
import { availableLanes, correction, laneLabel, targetForSlot, type OutputLane } from './outputLanes';
import type { TraceMusic } from './outputPanel';
import type { TraceMusicData, TracePeak } from './outputTrace';
import { download, esc, icon, opts } from './ui';
import './explainPanel.css';

type Host = {
  show: Show; panel: HTMLElement; music: TraceMusic;
  compare(): void;
  draft(): Show|undefined;
  seek(after:boolean,time:number): void;
  now(): number;
  append(line:string,at:number): void;
};
type Peak = { peak:TracePeak; start:number; music:TraceMusicData };
export function explainPanel(host:Host) {
  const { panel }=host, desk=panel.parentElement!;
  let task:AbortController|undefined, returnTo:HTMLElement|undefined;
  let sampled: TraceMusicData|undefined;
  let after=false, peakInfo:Peak|undefined, show:Show, q:ExplainQuery;
  let fixtureId:string|undefined, preview:import('./engine').Frame|undefined;
  const $=<T extends HTMLElement=HTMLElement>(id:string)=>panel.querySelector<T>('#why-'+id)!;
  const input=(id:string)=>$<HTMLInputElement>(id);
  const pick=(id:string)=>$<HTMLSelectElement>(id);
  const button=(id:string)=>$<HTMLButtonElement>(id);
  function close(restore=false) {
    if (panel.hidden) return;
    task?.abort();
    sampled=task=peakInfo=preview=undefined;
    panel.hidden=true;
    panel.replaceChildren();
    desk.classList.remove('why-open');
    if (restore && returnTo?.isConnected) returnTo.focus({preventScroll:true});
    returnTo=undefined;
  }
  function busy(message:string) {
    sampled=preview=undefined;
    $('result').replaceChildren();
    $('status').textContent=message;
  }
  function render(r:Explanation) {
    const f=show.fixtures[r.fixture-1], draft=host.draft();
    $('status').textContent='';
    $('result').innerHTML=explainView(r,f,after,!draft||after,peakInfo?.peak);
    if (draft) {
      const compare=document.createElement('button');
      compare.id='why-frames';
      compare.type='button';
      compare.innerHTML=icon('Columns2',14)+' Compare frames';
      compare.onclick=host.compare;
      $('result').prepend(compare);
    }
    button('save').onclick=()=>download('Fixture '+r.fixture+' '+r.attr+' '+r.time+'s.json',
      JSON.stringify({view:after?'proposed':'original',...r},null,2));
    const field=input('value');
    if (!field) return;
    const swatch=input('swatch');
    if (swatch) {
      swatch.oninput=()=>field.value=swatch.value;
      field.oninput=()=>{ if (/^#[0-9a-f]{6}$/i.test(field.value)) swatch.value=field.value; };
    }
    field.onkeydown=e=>{ if (e.key==='Enter') { e.preventDefault(); button('draft').click(); } };
    const target=pick('target'), targets=editTargets(r);
    const active=()=>target && targets.find(c=>c.slot===+target.value);
    if (target) {
      const initial=field.value;
      target.onchange=()=>{
        const claim=active(), v=claim?.to;
        field.value=typeof v==='number' ? String(+(v*(['pan','tilt','zoom'].includes(r.attr)?1:100)).toFixed(3))
          : typeof v==='string' ? v.split(':').at(-1)! : initial;
        if (swatch) swatch.value=field.value;
        $('scope').textContent=!claim?'A recipe or playback may override the cue. Check the preview.':
          claim.protected?'This value is protected. Review its source before editing.':
          'This step only. The edit affects each time the recorded take uses it.';
        $('error').textContent='';
      };
    }
    button('draft').onclick=()=>{
      try {
        if (draft!==host.draft()) throw Error('The draft changed. Inspect it again.');
        const command=correction(r.cue,r.fixture,f,r.cell,r.attr,field.value);
        if (!command) throw Error('Enter one value for '+laneLabel(r.attr)+'.');
        const claim=active();
        if (claim?.protected) throw Error('Protected playback value. Review the source step before editing.');
        const line=claim?command.replace(/^cue \d+ /,'executor '+claim.slot+' step '+claim.step+' '):command;
        host.append(line,r.time);
      } catch (e) {
        if (!panel.hidden) $('error').textContent=e instanceof Error?e.message:'Check the proposed change.';
      }
    };
  }
  async function inspect() {
    task?.abort();
    const check=task=new AbortController();
    const fail=(message:string)=>{
      if (check.signal.aborted) return;
      check.abort();
      busy(message);
    };
    const cell=input('cell'), time=input('time');
    if (!cell.value || !cell.checkValidity() || +cell.value!==q.cell)
      return fail('Enter a valid emitter number.');
    if (!time.value || !time.checkValidity() || Math.abs(+time.value-q.time)>1e-6 ||
      q.time>=show.duration || q.time<0 || !Number.isFinite(q.time))
      return fail('Choose a time inside this version of the show.');
    if (!q.fixture || !show.fixtures[q.fixture-1]) return fail('This version has no matching fixture. Pick another fixture.');
    busy('Preparing the player…');
    try {
      host.seek(after,q.time);
      const input=peakInfo?.music??await host.music(check.signal,n=>{
        if (!check.signal.aborted) busy('Analyzing the recording · '+Math.round(n*100)+'%');
      });
      if (check.signal.aborted) return;
      const music=peakInfo?.music??rehearsalSignal(host.show,show,show,input);
      const worker=new Worker(new URL('./explainOutput.worker.ts',import.meta.url),{type:'module'});
      check.signal.addEventListener('abort',()=>worker.terminate(),{once:true});
      worker.onerror=worker.onmessageerror=()=>fail('Could not load the player. Reopen Studio and try again.');
      worker.onmessage=({data}:MessageEvent<{error?:string;report?:Explanation;preview?:import('./engine').Frame;done?:number;total?:number}>)=>{
        if (check.signal.aborted) return;
        if (data.done) return busy('Replaying '+data.done.toLocaleString()+' / '+data.total?.toLocaleString()+' frames…');
        if (!data.report) return fail(data.error??'Could not trace this output.');
        check.abort();
        task=undefined;
        sampled=music;
        preview=data.preview;
        render(data.report);
      };
      worker.postMessage({show,query:q,music,start:peakInfo?.start??q.time});
    } catch (e) { fail(e instanceof Error?e.message:'Check this fixture and its patch.'); }
  }
  function selectFixture() {
    const f=show.fixtures[q.fixture-1];
    if (!f) {
      task?.abort();
      pick('attr').replaceChildren();
      $('emitter').hidden=true;
      input('time').value=String(+q.time.toFixed(6));
      busy('No matching fixture in this version. Select a fixture or switch back.');
      return;
    }
    fixtureId=f.id;
    const lanes=availableLanes(f);
    q.cell=clamp(q.cell??1,1,f?.ledCount??1);
    if (!lanes.includes(q.attr)) q.attr=lanes[0]??'level';
    pick('attr').innerHTML=opts(Object.fromEntries(lanes.map(a=>[a,laneLabel(a)])),q.attr);
    input('cell').value=String(q.cell);
    input('cell').max=String(f?.ledCount??1);
    $('emitter').hidden=!f || f.ledCount<=1;
    input('time').value=String(+q.time.toFixed(6));
    void inspect();
  }
  function view(proposed:boolean) {
    const draft=host.draft();
    after=!!draft&&proposed;
    show=after?draft!:host.show;
    $('sides').hidden=!draft;
    button('original').setAttribute('aria-pressed',String(!after));
    button('proposed').setAttribute('aria-pressed',String(after));
    if (peakInfo) {
      const p=peakInfo.peak, fixture=(after?p.afterOwner:p.beforeOwner)+1,slot=(after?p.afterSlot:p.beforeSlot)+1;
      q={fixture,time:p.at,slot,...targetForSlot(show.fixtures[fixture-1],slot)};
    } else if (fixtureId) {
      q.fixture=show.fixtures.findIndex(f=>f.id===fixtureId)+1;
    }
    pick('fixture').innerHTML=show.fixtures.map((f,i)=>
      `<option value="${i+1}">${i+1} · ${esc(f.name)}</option>`).join('');
    pick('fixture').value=String(q.fixture);
    selectFixture();
  }
  function detach() {
    peakInfo=undefined;
    delete q.slot;
  }
  function open(fixture:number,proposed:boolean,time:number,hit?:Peak, initial?:{attr?:string;cell?:number}) {
    close();
    returnTo=document.activeElement as HTMLElement;
    peakInfo=hit;
    fixtureId=undefined;
    const launch=proposed?host.draft()??host.show:host.show;
    const f=launch.fixtures[fixture-1];
    const attr=f && initial?.attr && availableLanes(f).find(a=>a===initial.attr);
    const cell=initial?.cell;
    q={fixture,attr:attr||'level',cell:cell && Number.isInteger(cell)?cell:1,time};
    show=launch;
    desk.classList.add('why-open');
    panel.hidden=false;
    panel.innerHTML=`<div class="why-head why-flex">
      <button id="why-back" type="button">${icon('ArrowLeft',14)} ${hit?'Report':'Back'}</button>
      <strong>Explain output</strong>
      <div id="why-sides"><button type="button" id="why-original">Original</button><button type="button" id="why-proposed">Proposed</button></div>
      </div>
      <div class="why-flex"><label>Fixture<select id="why-fixture"></select></label>
        <label id="why-emitter">Emitter<input id="why-cell" min="1" type="number" step="1"></label></div>
      <div class="why-flex"><label>Attribute<select id="why-attr"></select></label>
        <label>Time (s)<input type="number" id="why-time" min="0" step="any"></label>
        <button type="button" id="why-now" title="Inspect the assistant playhead">Use playhead</button></div>
      <div id="why-status" role="status"></div><div id="why-result"></div>`;
    button('back').onclick=()=>close(true);
    button('original').onclick=()=>view(false);
    button('proposed').onclick=()=>view(true);
    pick('fixture').onchange=()=>{ detach(); q.fixture=+pick('fixture').value; q.cell=1; selectFixture(); };
    pick('attr').onchange=()=>{ detach(); q.attr=pick('attr').value as OutputLane; void inspect(); };
    const applyField=(id:'time'|'cell')=>{
      const field=input(id);
      let dirty=false;
      function read() {
        if (!dirty) return;
        dirty=false;
        if (!field.value || !field.checkValidity()) {
          task?.abort(); busy('Enter a valid '+(id==='time'?'time.':'emitter number.')); return;
        }
        detach(); q[id]=+field.value; void inspect();
      }
      field.oninput=()=>{ dirty=true; task?.abort(); busy('Press Enter to inspect this frame.'); };
      field.onchange=read;
      field.onkeydown=e=>{ if(e.key==='Enter') {e.preventDefault(); read();} };
    };
    applyField('time'); applyField('cell');
    button('now').onclick=()=>{ detach(); q.time=host.now(); selectFixture(); };
    panel.scrollTop=0;
    view(proposed);
    button('back').focus({preventScroll:true});
  }
  return {open,close:()=>close(),
    snapshot:()=>panel.hidden || !sampled ? undefined : { music:sampled, start:peakInfo?.start },
    selected:()=>panel.hidden || !q.fixture ? undefined : q,
    frame:(visible:Show,time:number)=>visible===show && q?.time===time ? preview : undefined,
    cancel(e:Event) {
      if (panel.hidden) return false;
      e.preventDefault(); close(true); return true;
    },
  };
}
