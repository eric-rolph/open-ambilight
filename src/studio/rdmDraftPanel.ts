import { download, esc } from './ui';
import { makeRdmDraft, type Discovery, type Edit } from './rdmDraft';

// Only invoked for discovery files after inspectInventory has accepted the report.
export function mountRdmDraft(area:HTMLElement,data:Discovery,docs:string) {
  if(data.schema!=='open-ambilight/discovery-1'||!data.fixtures?.length) return;
  const panel=document.createElement('details');
  panel.className='rdm-draft';
  panel.innerHTML='<summary>Prepare an RDM change'+(data.simulated?' · Simulation only':' · Offline')+'</summary>'+
    '<div class="cv-actions"><label>ArtRdm responder<select id="rdm-target">'+
    data.fixtures.map((r,i)=>'<option value="'+i+'">'+esc([r.label||r.modelId||'Fixture',r.uid,r.ip+' / '+r.universe].join(' · '))+'</option>').join('')+
    '</select></label><label>Change<select id="rdm-field"><option value="label">Device label</option><option value="startAddress">DMX start</option></select></label>'+
    '<label>New value<input id="rdm-next" autocomplete="off" maxlength="32"></label>'+
    '<button class="box" type="button" id="rdm-export">Save draft</button></div>'+
    '<div id="rdm-diff" role="status"></div><small>Inventory only. Studio leaves the patch and devices unchanged. '+
    (data.simulated?'The local tool rejects this draft for live use. ':'Check all non-RDM fixtures separately. ')+
    '<a target="_blank" rel="noopener" href="'+docs+'rdm-management.md">Local review &amp; readback guide ↗</a></small>';
  const get = (id:string)=>panel.querySelector<HTMLInputElement>('#rdm-'+id)!;
  const target=get('target'), field=get('field'), next=get('next'), save=get('export'), diff=get('diff');
  const render = (reset=false) => {
    const row=data.fixtures[Number(target.value)];
    const address=field.value==='startAddress';
    if(reset) {
      next.value='';
      next.placeholder=address?'Start slot':'New name';
      next.inputMode=address?'numeric':'text';
    }
    const current=address?'Slots '+row.startAddress+'–'+(row.startAddress+row.footprint-1):'Label “'+(row.label || '')+'”';
    save.disabled=true;
    try {
      const draft=makeRdmDraft(data,row.uid,field.value as Edit,next.value);
      diff.textContent=current+' → '+(address?'slots '+next.value+'–'+(+next.value+row.footprint-1):'“'+next.value+'”')+
        (data.simulated?' · Example only':' · Requires live identity check');
      save.disabled=false;
      return draft;
    } catch(e) {
      diff.textContent=current+' · '+(e instanceof Error?e.message:String(e));
    }
  };
  target.onchange=field.onchange=()=>render(true);
  next.oninput=()=>render();
  save.onclick=()=>{
    const draft=render();
    if(draft) download('RDM-'+draft.uid.replace(':','-')+(data.simulated?'-simulation':'')+'.json',JSON.stringify(draft,null,2));
  };
  area.querySelector('.cv-discovered')!.before(panel);
  render(true);
}
