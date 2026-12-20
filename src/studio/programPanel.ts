import { scoreLabel } from './scoreOrigin';
import type { Cue, Layer, Show } from './model';
import { groups } from './model';
import { attributes, type LibraryKind } from './library';
import { cueKeys, layerKeys, fieldSource, fieldValue, setKept } from './programFields';
import { cuePreserves, layerPreserves } from './programming';
import { byId, dialog, esc, open, pad, clock } from './ui';
import { wallRoles } from './wallSurfaces';
import { strobeModes } from './strobe';
import './programPanel.css';

const labels: Record<string,string> = {
  time:'Start', fade:'Fade', level:'Intensity', signal:'Audio input', amount:'Audio response',
  blend:'Blend mode', layers:'Layer stack', mask:'Fixture selection', focus:'Fixture positions',
  marks:'Move in black', point:'Focus mark', travel:'Travel', phase:'Phase spread', zoom:'Beam angle',
  links:'Shared palettes', liveOverlay:'Live overlay', keepColor:'Use layer colors', phaser:'Concert motion',
  'arc.level':'Arc intensity', 'arc.motion':'Arc motion', 'arc.width':'Arc width', 'arc.palette':'Arc palette',
  'arc.locked':'Arc lock', 'arc.shape':'Arc shape', assert:'Assert', pixels:'Pixel feed', pixelTracks:'Extra pixel feeds',
  kinetic:'Kinetic poses', wallMix:'Wall mix', projection:'Laser projection', twilight:'Sky twilight',
  liftY:'Lift', slideX:'Slide X', slideZ:'Slide Z',
};
const title = (k:string) => labels[k] ?? k[0].toUpperCase()+k.slice(1).replace(/[A-Z]/g,m=>' '+m.toLowerCase());
const percent = (n:number) => +(n * 100).toFixed(2) + '%';
const position = (n:number) => +n.toFixed(3);

// Programming sources shows stored overrides, not inferred fixture or rig defaults.
// Use the same units as the layer sliders and the projection editor.
export function stageValue(show:Pick<Show, 'venue'|'set'>, item:Cue|Layer, key:string): string | undefined {
  if ('layers' in item) {
    if (key === 'twilight' && item.twilight !== undefined) return esc(percent(item.twilight));
    if (key === 'wallMix' && item.wallMix) {
      const mix = item.wallMix;
      return esc((Object.keys(wallRoles) as (keyof typeof wallRoles)[])
        .filter(role => mix[role] !== undefined)
        .map(role => wallRoles[role] + ' ' + percent(mix[role]!)).join(' · ') || 'No overrides');
    }
    if (key === 'projection' && item.projection) {
      const p = item.projection;
      if (p.enabled === false) return 'Off';
      const values = [
        p.formation === 'foh' ? 'FOH' : p.formation && title(p.formation),
        p.motif && title(p.motif),
        p.count !== undefined && p.count + (p.count === 1 ? ' projector' : ' projectors'),
        p.beats !== undefined && p.beats + (p.beats === 1 ? ' beat' : ' beats'),
        p.depth !== undefined && 'plane ' + position(p.depth * show.venue.depth) + ' m',
        p.radius !== undefined && 'artwork ' + percent(2 * p.radius),
      ].filter(Boolean);
      return esc(['Simulation', ...(values.length ? values : ['On'])].join(' · '));
    }
    if (key === 'kinetic' && item.kinetic) {
      const poses = Object.entries(item.kinetic);
      if (!poses.length) return 'No targets';
      const names = new Map(show.set?.map(piece => [piece.id, piece.name]));
      const lines = poses.map(([id, pose]) => {
        const axes = [
          ...(['liftY','slideX','slideZ'] as const).map(axis => pose[axis] !== undefined && title(axis) + ' ' + position(pose[axis]!) + ' m'),
          ...(['pitch','roll','yaw'] as const).map(axis => pose[axis] !== undefined && title(axis) + ' ' + position(pose[axis]!) + '°'),
        ].filter(Boolean);
        return '<div><b>' + esc(names.get(id) || id) + '</b> · ' + esc(axes.join(', ') || 'Rest') + '</div>';
      });
      const lifts = poses.map(([,p]) => position(p.liftY ?? 0));
      const low = Math.min(...lifts), high = Math.max(...lifts);
      const range = low === high ? low + ' m' : low + ' to ' + high + ' m';
      return '<details><summary>Simulation · ' + poses.length + (poses.length === 1 ? ' target' : ' targets') +
        ' · lift ' + esc(range) + '</summary>' + lines.join('') + '</details>';
    }
  } else {
    if ((key === 'panSpin' || key === 'tiltSpin') && item[key] !== undefined) return esc(percent(item[key]!));
    if (key === 'strobe' && item.strobe) {
      const strobe = item.strobe;
      if (strobe.mode === 'open') return strobe.tube ? 'Open · tube ' + esc(percent(strobe.tube)) : 'Open';
      return esc([
        strobeModes[strobe.mode], strobe.rate + ' Hz', strobe.rate === 0 && 'Open',
        strobe.duty !== undefined && 'width ' + percent(strobe.duty),
        strobe.tube !== undefined && 'tube ' + percent(strobe.tube),
      ].filter(Boolean).join(' · '));
    }
  }
}

function summary(item:Cue|Layer, k:string) {
  const v = fieldValue(item,k);
  if (v === undefined) return k === 'trigger' ? 'Manual GO' : 'Default';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'number') {
    if (['level','amount','travel','phase','spread','focusDistance','iris','frost'].includes(k))
      return +(v*100).toFixed(2)+'%';
    return +v.toFixed(4) + (k==='zoom'?'°':k==='speed'?'×':k==='time'||k==='fade'?' s':k.startsWith('arc.')?'%':'');
  }
  if (k === 'target') return v==='all' ? 'All fixtures' : esc(groups[v as keyof typeof groups]);
  if (k === 'colors') return (v as string[]).map(color=>'<i style="background:'+esc(color)+'" title="'+esc(color)+'"></i>').join('');
  if (k === 'layers') return esc((item as Cue).layers.map(l=>l.name).join(' → '));
  if (k === 'focus' || k === 'marks' || k === 'mask') return Object.keys(v).length + ' fixtures';
  if (k === 'focusPath') return (item as Layer).focusPath!.keys.length + ' keys';
  if (k === 'links') return esc(Object.keys(v).join(', '));
  if (k === 'trigger' || k === 'transition') return esc(v.kind ?? v.type ?? 'Custom');
  if (typeof v === 'object') return esc(v.pattern ?? v.name ?? (Array.isArray(v) ? v.length+' items' : 'Custom'));
  return esc(v || '—');
}

export function openProgram(show:Show, first:number, layer:number, apply:(cues:Cue[],executors:Show['executors'])=>void) {
  const {cues, executors} = structuredClone({cues:show.cues, executors:show.executors});
  const stacks = [{name:'Main cues',steps:cues}, ...(executors??[]).filter(x=>x.steps.length)
    .map(x=>({name:'Playback '+x.slot+' · '+x.name,steps:x.steps}))];
  open('Programming sources',`
    <div class="pg-select">
      <label>Stack<select id="pg-stack">${stacks.map((x,i)=>'<option value="'+i+'">'+esc(x.name)+'</option>').join('')}</select></label>
      <label>Cue / step<select id="pg-cue"></select></label>
      <label>Inspect<select id="pg-layer"></select></label>
    </div>
    <p id="pg-direction" hidden></p>
    <div class="pg-controls">
      <strong id="pg-total"></strong>
      <select id="pg-filter" aria-label="Filter fields"><option value="set">Active fields</option><option value="kept">Kept</option><option value="human">Operator edits</option><option value="all">All fields</option></select>
    </div>
    <div id="pg-table"><div class="pg-line pg-head"><span>Attribute</span><span>Stored value</span><span>Author</span><span>Keep</span></div><div id="pg-rows"></div></div>
    <p id="pg-info"></p>
    <div class="pg-footer"><span id="pg-status" role="status"></span><button class="box" data-act="close">Cancel</button><button class="primary" id="pg-apply" disabled>Apply changes</button></div>
    `,true);
  dialog.classList.add('program-editor');
  const select = (id:string) => byId<HTMLSelectElement>('pg-'+id);
  const stack = select('stack'), cue = select('cue'), inspect = select('layer'), filter = select('filter');
  const save = byId<HTMLButtonElement>('pg-apply'), status = byId('pg-status');
  const getCue = () => stacks[+stack.value].steps[+cue.value];
  const getLayer = () => getCue().layers[+inspect.value] as Layer|undefined;
  function rows() {
    const c=getCue(), l=getLayer(), item=l??c;
    const history=byId('pg-direction'), label=scoreLabel(c.scoreOrigin);
    history.hidden=!label;
    history.textContent=label ? 'Last section direction · '+label : '';
    const keep=l ? layerPreserves(l) : cuePreserves(c);
    const locked=c.arc?.locked, stackHeld=!!l && cuePreserves(c).has('layers');
    const linked=new Set<string>();
    if(l?.links) {
      linked.add('links');
      for(const k of Object.keys(l.links) as LibraryKind[]) for(const key of attributes[k]) linked.add(key);
    }
    const whole=locked || stackHeld || l?.liveOverlay;
    const fields:readonly string[]=l?layerKeys:cueKeys;
    const kept=(k:string)=>!!whole || keep.has(k);
    const active=fields.filter(k=> (k!=='assert' || +stack.value>0) && (filter.value==='all' || keep.has(k) ||
      (k.startsWith('arc.') ? c.arc : Object.hasOwn(item,k)) || item.program?.fields?.[k] || item.program?.released?.includes(k)));
    const visible=active.filter(k=>filter.value==='kept'?kept(k):filter.value==='human'?fieldSource(item,k)==='operator':true);
    byId('pg-total').textContent=active.filter(kept).length+' of '+active.length+' fields kept';
    byId('pg-info').textContent=locked ? 'This entire cue is locked. Unlock it in Song arc to change protection.'
      : l?.liveOverlay ? 'Recorded live overlays are kept as a unit.'
      : stackHeld ? 'The entire layer stack is kept. Release Layer stack under Cue settings to change individual fields.'
      : (linked.size?'Linked values stay with their shared palettes. Unlink in Palettes to release them. ':'')+
        'Manual edits are kept on regeneration. Clear Keep to let AI change a field. Use Tracking for fixture and cell overrides.';
    byId('pg-rows').innerHTML=visible.map(k=>{
      const who=fieldSource(item,k), pinned=kept(k);
      const fixed=whole || linked.has(k) || (k==='keepColor' && l?.keepColor && keep.has('colors') && !l.program?.released?.includes('colors'));
      const value = stageValue(show,item,k);
      // Keep disclosures outside the checkbox label so expanding a target list cannot change a pin.
      const disclosure = k === 'kinetic' && value !== undefined;
      const tag = disclosure ? 'div' : 'label';
      return `<${tag} class="pg-line${pinned?' pg-kept':''}" data-attribute="${k}">
        ${disclosure ? `<label for="pg-keep-${k}">${title(k)}</label>` : `<span>${title(k)}</span>`}
        ${disclosure ? `<div style="overflow-wrap:anywhere">${value}</div>` :
          `<span${value !== undefined ? ' style="display:block"' : ''}>${value ?? summary(item,k)}</span>`}
        <span class="pg-${who??'unknown'}">${who ? who[0].toUpperCase()+who.slice(1) : 'Unknown'}</span>
        <input type="checkbox" id="pg-keep-${k}" aria-label="Keep ${title(k)}" data-pg="${k}" ${pinned?'checked':''} ${fixed?'disabled':''}>
      </${tag}>`;
    }).join('') || '<p class="pg-empty">No matching fields in this selection.</p>';
  }
  function layers(index=-1) {
    inspect.innerHTML='<option value="-1">'+(+stack.value?'Step':'Cue')+' settings</option>'+getCue().layers.map((l,i)=>
      '<option value="'+i+'">'+pad(i+1)+' · '+esc(l.name)+'</option>').join('');
    inspect.value=String(getCue().layers[index]?index:-1);
    byId('pg-table').scrollTop=0;
    rows();
  }
  function steps(index=0,j=-1) {
    cue.innerHTML=stacks[+stack.value].steps.map((c,i)=>
      '<option value="'+i+'">'+pad(i+1)+' · '+esc(c.name)+' · '+clock(c.time)+'</option>').join('');
    cue.value=String(index);
    layers(j);
  }
  stack.onchange=()=>steps();
  cue.onchange=()=>layers();
  inspect.onchange=filter.onchange=()=>{byId('pg-table').scrollTop=0;rows();};
  byId('pg-rows').onchange=(event)=>{
    const el=event.target as HTMLInputElement, k=el.dataset.pg;
    if (!k || el.disabled) return;
    const l=getLayer();
    setKept(l??getCue(),k,el.checked);
    if(l?.keepColor && k==='colors' && !el.checked) setKept(l,'keepColor',false);
    save.disabled=false;
    status.textContent='Unsaved changes';
    const pos=byId('pg-table').scrollTop;
    rows();
    byId('pg-table').scrollTop=pos;
    byId('pg-rows').querySelector<HTMLInputElement>('[data-pg="'+k+'"]')?.focus({preventScroll:true});
  };
  save.onclick=()=>{
    try { apply(cues,executors);dialog.close(); }
    catch(e) { status.textContent=e instanceof Error ? e.message : String(e); }
  };
  steps(first,layer);
}
