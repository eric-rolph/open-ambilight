import { artistFile, artistFileLimit, artistName, checkedSample, checkedSamples, loadArtists, readArtist,
  writeArtist, type ArtistField, type ArtistSample } from './artistBook';
import { applyArtist, captureArtist, filterArtistCapture } from './artistMatch';
import { arcColors, arcPalettes, arcShapes } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import type { Show } from './model';
import type { TraceMusic } from './outputPanel';
import { patterns } from './pixelLook';
import { chapters, inserts } from './productionDirection';
import { compileProduction, type Proposal, type Policies, type Sim } from './productionScore';
import type { StoryBeat } from './productionStory';
import { clock, download, esc, icon, opts } from './ui';
import './artistDesk.css';

type Context = {
  show: Show; rows: Proposal[]; story: StoryBeat[]; meters: ArcEvidence[]; scope:string;
  policy: Policies; kit: Sim[]; music?:TraceMusic;
  targets:number[]; pins:[number,{before:Proposal;after:Proposal}][];
  use(rows:Proposal[],count:number):void;
};
const labels: Record<ArtistField,string> = { level:'Level', motion:'Motion', width:'Width', pixelLevel:'Pixel level',
  palette:'Palette', shape:'Envelope', optic:'Optics', pattern:'Pattern', backing:'Screen palette' };
const choices:Partial<Record<ArtistField, Record<string,string>>> = {
  palette:arcPalettes, shape:arcShapes, optic:inserts, pattern:patterns,
  backing:{contrast:'Contrast',follow:'Follow',...arcPalettes},
};
const fields = (sample:ArtistSample) => Object.keys(sample.edits) as ArtistField[];
const pretty = (key:ArtistField,value:string|number) => esc(choices[key]?.[value] ?? value);
const describe = (s:ArtistSample) => fields(s).map(k=>{
  const v=s.edits[k]!;
  return typeof v==='number' ? labels[k]+' '+(v>0?'+':'')+v : pretty(k,v);
}).join(' · ');

export function openArtistDesk(ctx:Context) {
  const { show, rows, story, meters, scope, targets, pins, policy, kit } = ctx;
  const available = pins.flatMap(([i,{before,after}])=>{
    const sample=filterArtistCapture(show,i,captureArtist(before,after,story[i],meters[i]),policy);
    return sample?[{cue:i+1,sample}]:[];
  });
  const view=document.createElement('dialog');
  view.className='artist-desk';
  view.setAttribute('aria-labelledby','ar-title');
  view.innerHTML=`
    <div class="ar-top"><div><small>Production score</small><h2 id="ar-title">Artist profiles</h2></div>
      <button class="box" id="ar-import">${icon('Upload',15)} Import</button>
      <input id="ar-file" type="file" accept=".json,application/json" hidden>
      <button class="box" id="ar-export">${icon('Download',15)} Export</button>
      <button id="ar-close" aria-label="Close artist profiles">${icon('X')}</button>
    </div>
    <div class="ar-body">
      <div class="ar-library">
        <label>Browser library<select id="ar-profile"></select></label>
        <div class="ar-line"><input type="text" id="ar-name" aria-label="Profile name" placeholder="Profile name" maxlength="48">
          <button id="ar-create" class="box">${icon('Plus',14)} New</button></div>
        <div class="ar-line"><button id="ar-save" class="box">${icon('Save',14)} Save profile</button>
          <button id="ar-delete" class="box" aria-label="Delete profile" title="Remove saved profile">${icon('Trash2',14)}</button>
          <button id="ar-confirm" class="box" hidden>Confirm delete</button></div>
        <p>Names stay in this browser. Export shares only musical features and your chosen edits.</p>
        <div class="ar-caption">Pinned edits <span>${available.length}</span></div>
        <div id="ar-pins">${available.map(({cue,sample},i)=>`<label><input type="checkbox" value="${i}" checked>
          <span>#${cue} · ${chapters[sample.role]}<small>${describe(sample)}</small></span></label>`).join('')||
          '<p>Edit a color, movement or pattern in the score to pin an example.</p>'}</div>
        <button id="ar-add" class="box">${icon('Plus',14)} Add selected edits</button>
        <div class="ar-caption">Examples <span id="ar-count"></span></div>
        <div id="ar-examples"></div>
        <div id="ar-editor"></div>
      </div>
      <div class="ar-score">
        <div class="ar-line"><div><small>${esc(scope)} · ${targets.length} eligible</small>
          <h3>Musical fit</h3></div><button id="ar-compare" class="box">${icon('Sparkles',15)} Compare</button></div>
        <div id="ar-map"></div>
        <div id="ar-changes"></div>
      </div>
    </div>
    <div class="ar-bottom">
      <div id="ar-status" role="status"></div>
      <button id="ar-frames" class="box">${icon('Columns2',15)} Compare stage</button>
      <button id="ar-use" class="primary">Use in score ${icon('ArrowRight',15)}</button>
    </div>`;
  document.body.append(view);
  view.onkeydown=e=>e.stopPropagation();
  view.onclose=()=>view.remove();
  const el=<T extends HTMLElement=HTMLElement>(id:string)=>view.querySelector<T>('#ar-'+id)!;
  const button=(id:string)=>el<HTMLButtonElement>(id);
  const name=el<HTMLInputElement>('name'), profile=el<HTMLSelectElement>('profile'), file=el<HTMLInputElement>('file');
  let shelf:ReturnType<typeof loadArtists>|undefined, original:string|undefined, working=false;
  let samples:ArtistSample[]=[], selected=0, dirty=false;
  let preview:ReturnType<typeof applyArtist>|undefined, include=new Set<number>();
  const status=(message:string,error=false)=>{
    el('status').textContent=message;
    el('status').classList.toggle('ar-error',error);
  };
  const error=(e:unknown)=>status(e instanceof Error?e.message:String(e),true);
  const run=(id:string,fn:()=>void|Promise<void>)=>button(id).onclick=async()=>{try{await fn()}catch(e){error(e)}};
  function list() {
    profile.replaceChildren(new Option('Choose a profile',''));
    for(const {name} of shelf?.entries??[]) profile.add(new Option(name,name));
    profile.value=original??'';
  }
  function controls() {
    button('confirm').hidden=true;
    button('delete').disabled=!original;
    button('save').disabled=!shelf || !samples.length || dirty;
    button('add').disabled=!working || !el('pins').querySelector(':checked') || dirty;
    for(const id of ['compare','export']) button(id).disabled=!samples.length || dirty;
    for(const id of ['frames','use']) button(id).disabled=!preview || !include.size;
  }
  function chart() {
    const line=(after:boolean)=>{
      const visible=after&&preview;
      return '<div class="ar-strip" style="--space:'+(rows.length>80?0:2)+'px">'+rows.map((row,i)=>{
        const on=include.has(i+1), current=visible && on?preview!.rows[i]:row;
        const color=arcColors(current.light.palette)?.[1]??'#b2b6c4';
        return `<i class="${on?'active':targets.includes(i)?'':'blocked'}" style="--ink:${esc(color)};--power:${Math.max(6,meters[i].energy)}%" title="#${i+1} · ${esc(show.cues[i].name)} · ${meters[i].energy}% energy · ${esc(arcPalettes[current.light.palette])}"></i>`;
      }).join('')+'</div>';
    };
    el('map').innerHTML=`<div class="ar-caption">Current score <span>${clock(show.duration)}</span></div>${line(false)}
      ${preview?'<div class="ar-caption">With preferences <span>'+include.size+(include.size===1?' cue':' cues')+' selected</span></div>'+line(true):''}`;
  }
  function reset() {
    preview=undefined; include.clear();
    controls(); chart();
    el('changes').innerHTML=`<div class="ar-guide">${icon('SlidersHorizontal',22)}
      <h3>Match the musical moment</h3>
      <p>Choose a profile or build one from pinned edits. Compare finds similar moments by role, energy, rhythm and tone.</p>
      <p>Pick the changes you want. Pinned cues, protected fields and blackout cues stay in place.</p></div>`;
  }
  function render() {
    dirty=false;
    list(); reset();
    el('count').textContent=samples.length+' / 48';
    el('examples').innerHTML=samples.map((s,i)=>`<button data-ar-sample="${i}" aria-pressed="${selected===i}">
      <b>${i+1}</b><span>${chapters[s.role]} · ${s.energy}% energy<small>${describe(s)}</small></span></button>`).join('');
    const s=samples[selected];
    el('editor').innerHTML=s?`<p>${s.bass}% bass · ${s.attacks}% attacks · ${s.tone}% tone${s.surface?' · '+s.surface:''}</p>
      ${fields(s).map(k=>`<label>${labels[k]}${choices[k]?
        `<select id="ar-${k}">${opts({'':'Remove',...choices[k]},s.edits[k]!)}</select>`:
        `<input id="ar-${k}" type="number" step="1" min="-20" max="20" value="${s.edits[k]}">`}</label>`).join('')}
      ${fields(s).some(k=>!choices[k])?'<p>Adjustments are relative, up to ±20 points. Clear to remove.</p>':''}
      <div class="ar-line"><button class="box" id="ar-update">Update example</button>
        <button id="ar-remove" class="box">Remove</button></div>`:'';
    if(!s) return;
    run('update',()=>{
      const edits=Object.fromEntries(fields(s).flatMap(k=>{
        const input=el<HTMLInputElement>(k);
        if(!input.validity.valid) throw Error('Use a whole number between −20 and +20.');
        return input.value?[[k,choices[k]?input.value:Number(input.value)]]:[];
      }));
      const next={...s,edits};
      if(!edits.pattern&&!edits.backing&&edits.pixelLevel===undefined) delete next.surface;
      samples=checkedSamples(samples.map((v,i)=>i===selected?checkedSample(next):v));
      render(); status('Example updated. Save profile to keep it in this browser.');
    });
    run('remove',()=>{
      samples.splice(selected,1); selected=Math.max(0,selected-1);
      render(); status(samples.length?'Example removed. Save profile to keep the change.':'Add an example or delete this profile.');
    });
  }
  function select(saved?:string, imported?:ArtistSample[]) {
    original=saved; working=!!saved||!!imported; name.value=saved??'';
    samples=imported??shelf?.entries.find(p=>p.name===saved)?.samples.slice()??[];
    selected=0; render();
    status(working?'Compare to see what would change.':'Choose a profile or enter a name and press New.');
  }
  profile.onchange=()=>select(profile.value||undefined);
  el('pins').onchange=controls;
  el('editor').oninput=()=>{dirty=true;reset();status('Update the example before comparing or saving.')};
  el('examples').onclick=e=>{
    const b=(e.target as Element).closest<HTMLButtonElement>('[data-ar-sample]');
    if(b) {selected=Number(b.dataset.arSample);render();status('Edit the example, then choose Update example.')}
  };
  run('create',()=>{
    const next=artistName(name.value);
    if(shelf?.entries.some(p=>p.name===next)) throw Error('That name is already saved. Choose it from the library.');
    select(); working=true; name.value=next; controls(); status('Add pinned edits to build this profile.');
  });
  run('add',()=>{
    const next=samples.slice();
    for(const pin of el('pins').querySelectorAll<HTMLInputElement>(':checked')){
      const s=checkedSample(available[Number(pin.value)].sample);
      if(!next.some(v=>JSON.stringify(v)===JSON.stringify(s))) next.push(s);
    }
    if(samples.length===next.length) throw Error('Those edits are already included.');
    const added=samples.length;
    samples=checkedSamples(next);selected=added;
    render(); status('Review the examples and save the profile to reuse it.');
  });
  run('save',()=>{
    const next=artistName(name.value);
    shelf=writeArtist(localStorage,shelf!,original,{name:next,samples});
    select(next);status('Saved in this browser. The score is unchanged.');
  });
  run('delete',()=>{button('confirm').hidden=false;status('Delete this saved profile from this browser?')});
  run('confirm',()=>{
    shelf=writeArtist(localStorage,shelf!,original);
    select();status('Profile deleted. Existing shows are unchanged.');
  });
  run('export',()=>download('Artist preferences.json',artistFile(samples)));
  run('import',()=>file.click());
  file.onchange=async()=>{
    const source=file.files?.[0];file.value='';
    if(!source) return;
    try{
      if(source.size>artistFileLimit) throw Error('Use an artist file up to 64 KB.');
      const next=readArtist(JSON.parse(await source.text()));
      if(view.open) {select(undefined,next.samples);status('Imported a copy. Enter a name to save it.')}
    }catch(e){error(e instanceof SyntaxError?'Unsupported artist profile. Use a JSON file.':e)}
  };
  run('close',()=>view.close());
  run('compare',()=>{
    reset();
    const result=applyArtist(show,rows,story,meters,targets,samples,policy);
    preview=result;
    include=new Set(result.changes.map(c=>c.cue));
    const skipped=result.skipped;
    el('changes').innerHTML=[...include].map(cue=>{
      const i=cue-1, m=meters[i];
      return `<div class="ar-cue"><label><input type="checkbox" data-cue="${cue}" checked>
        <b>#${cue} · ${esc(show.cues[i].name)}</b><small>${clock(show.cues[i].time,true)}</small></label>
        <p>${chapters[story[i].role]} · ${m.energy}% energy · ${m.bass}% bass</p>
        ${result.changes.filter(c=>c.cue===cue).map(c=>`<div class="ar-change"><span>${labels[c.field]}</span>
          <span>${pretty(c.field,c.before)}</span>${icon('ArrowRight',14)}<strong>${pretty(c.field,c.after)}</strong>
          <small title="Match strength based on musical similarity and agreement">Example ${c.examples.join(', ')} · ${c.strength}/100 match</small></div>`).join('')}
        </div>`;
    }).join('')+(skipped.length?`<details ${include.size?'':'open'}><summary>${skipped.length} unchanged in scope</summary>
      ${skipped.map(s=>`<p>#${s.cue} · ${esc(s.reason)}</p>`).join('')}</details>`:'');
    controls();chart();
    if(matchMedia('(max-width:700px)').matches) view.querySelector('.ar-score')!.scrollIntoView({block:'start'});
    status(include.size?'Choose cues to include. Stage comparison previews your selection.':
      'No applicable changes. Try a different scope or an unpersonalized draft.');
  });
  el('changes').onchange=e=>{
    const input=e.target as HTMLInputElement;
    if(!input.dataset.cue) return;
    const cue=Number(input.dataset.cue);
    if(input.checked) include.add(cue);else include.delete(cue);
    controls();chart();
  };
  function proposed() {
    if(!preview||!include.size) throw Error('Select at least one change.');
    const edited=rows.map((row,i)=>{
      if(!include.has(i+1)) return row;
      return preview!.rows[i];
    });
    // Recompile the exact subset, including restoration commands for optics.
    const {show:draft,decisions}=compileProduction(show,edited,policy,kit);
    for(const {cue,field,after} of preview.changes){
      if(include.has(cue)&&field==='optic'&&after!=='inherit'&&!decisions[cue-1].optics?.applied)
        throw Error('Cue '+cue+' cannot restore its optics in this selection. Review neighboring changes.');
    }
    return {edited,draft};
  }
  run('frames',async()=>{
    const {openFrameReview}=await import('./frameReview');
    if(!view.open) return;
    const {draft}=proposed(), first=Math.min(...include)-1;
    const original=compileProduction(show,rows,policy,kit).show;
    const at=Math.min((show.cues[first+1]?.time??show.duration)-.01,Math.max(rows[first].peak,show.cues[first].time+.45));
    openFrameReview({original,draft,source:show,at,name:'With preferences',camera:'front',versions:[],
      music:ctx.music??(async()=>({audio:'clock',sensitivity:1})),seekLabel:'Back to profiles',seek(){}});
  });
  run('use',()=>{ctx.use(proposed().edited,include.size);view.close()});
  try{shelf=loadArtists(localStorage);select()}catch(e){select();error(e)}
  view.showModal();
}
