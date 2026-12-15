import { download, esc } from './ui';
import { addressReady, makeRdmDraft, makeRdmnetDraft, rdmnetTargets, type Discovery, type Edit } from './rdmDraft';

// Only invoked for discovery files after inspectInventory has accepted the report.
export function mountRdmDraft(area:HTMLElement,data:Discovery,docs:string) {
  if(data.schema!=='open-ambilight/discovery-1') return;
  const art=data.fixtures ?? [];
  const rpt=rdmnetTargets(data);
  if(!art.length&&!rpt.length) return;
  const items=[
    ...art.map(row=>[row.label||row.modelId||'Fixture',row.uid,'ArtRdm '+row.ip+' / '+row.universe]),
    ...rpt.map(({row,client,port})=>[row.label||row.modelId||'Fixture',row.uid,'RDMnet '+client.uid+' / endpoint '+port.number]),
  ];
  const panel=document.createElement('details');
  panel.className='rdm-draft';
  panel.innerHTML='<summary>Prepare an RDM change'+(data.simulated?' · Simulation only':' · Offline')+'</summary>'+
    '<div class="cv-actions"><label>Responder<select id="rdm-target">'+
    items.map((item,i)=>'<option value="'+i+'">'+esc(item.join(' · '))+'</option>').join('')+
    '</select></label><label>Change<select id="rdm-field"><option value="label">Device label</option><option value="startAddress">DMX start</option></select></label>'+
    '<label>New value<input id="rdm-next" autocomplete="off" maxlength="32"></label>'+
    '<button class="box" type="button" id="rdm-export">Save draft</button></div>'+
    '<div id="rdm-diff" role="status"></div><small id="rdm-route"></small><small>Inventory only. Studio leaves the patch and devices unchanged. '+
    (data.simulated?'The local tool rejects this draft for live use. ':'Check all non-RDM fixtures separately. ')+
    '<a target="_blank" rel="noopener" href="'+docs+'rdm-management.md">Local review &amp; readback guide ↗</a></small>';
  const get = <T extends HTMLElement>(id:string)=>panel.querySelector<T>('#rdm-'+id)!;
  const target=get<HTMLSelectElement>('target'), field=get<HTMLSelectElement>('field');
  const next=get<HTMLInputElement>('next'), save=get<HTMLButtonElement>('export'), diff=get('diff');
  const render = (reset=false) => {
    const index=Number(target.value);
    const route=rpt[index-art.length];
    const row=route ? route.row : art[index];
    field.disabled=!!route&&!addressReady(route.port);
    if(field.disabled) field.value='label';
    get('route').textContent=route
      ? 'RDMnet · '+route.broker.scope+' · '+route.client.uid+' · Endpoint '+route.port.number+
        (field.disabled?' · Label only. DMX moves require complete unpatched output details. ':
          ' · DMX unpatched · '+route.port.deviceCount+' discovered. ')+
        'Review with rdmnet_manage.py. '
      : 'ArtRdm · '+art[index].ip+' · Port address '+art[index].universe+' · Review with rdm_manage.py. ';
    const address=field.value==='startAddress';
    if(reset) {
      next.value='';
      next.placeholder=address?'Start slot':'New name';
      next.inputMode=address?'numeric':'text';
    }
    const current=address?'Slots '+row.startAddress+'–'+(row.startAddress+row.footprint-1):'Label “'+(row.label || '')+'”';
    save.disabled=true;
    try {
      const draft=route
        ? makeRdmnetDraft(data,route.client.cid,route.port.number,row.uid,next.value,field.value as Edit)
        : makeRdmDraft(data,row.uid,field.value as Edit,next.value);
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
    if(draft) download((draft.schema.startsWith('open-ambilight/rdmnet-')?'RDMnet-':'RDM-')+draft.uid.replace(':','-')+(data.simulated?'-simulation':'')+'.json',JSON.stringify(draft,null,2));
  };
  area.querySelector('.cv-discovered')!.before(panel);
  render(true);
}
