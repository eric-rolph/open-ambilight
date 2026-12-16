import { catalogGobo, driveWidth, goboSlots, isWheel } from './goboSlots';
import { patterns, type Fixture } from './model';
import { isNative } from './nativeFrame';
import { correction, laneLabel, type OutputLane } from './outputLanes';
import { signalLabels, slotAddress } from './outputReview';
import type { TracePeak } from './outputTrace';
import type { Explanation } from './explainOutput';
import { esc, opts } from './ui';

const pct = (n:number) => +(100*n).toFixed(1)+'%';
const round = (n:number) => +n.toFixed(3);
const rgb = (v:number[]) => v.map(x => Math.round(x)).join(' · ');
const hex = (v:number[]) => '#'+v.map(x => Math.min(255,Math.max(0,Math.round(x))).toString(16).padStart(2,'0')).join('');
const line = (title:string, detail:unknown) =>
  `<div class="why-line"><span>${esc(title)}</span><strong>${esc(detail)}</strong></div>`;
function value(lane: OutputLane, n:unknown):string {
  if (Array.isArray(n)) return rgb(n);
  if (n==null) return '—';
  if (isWheel(lane)) return catalogGobo(lane,n)?.label ?? String(n);
  if (typeof n!=='number') return String(n);
  if (lane==='pan'||lane==='tilt'||lane==='zoom') return round(n)+'°';
  return pct(n);
}
function sources(s:Explanation['source']) {
  return s.rows.map(r => line(r.title,r.detail)).join('')+
    (s.omittedRows ? `<small>${s.omittedRows} more sources</small>` : '');
}
function patch(r:Explanation, peak?:TracePeak, after=false) {
  let check = '';
  if (peak) {
    const observed = r.channels.find(c=>c.channel===peak.channel && c.universe===peak.universe);
    const verified = observed?.value===(after?peak.to:peak.from);
    check = `<div class="why-check" data-verified="${verified}">U${slotAddress(peak.universe,peak.channel)}
      · ${peak.from} → ${peak.to} · ${verified ? 'Replay matches' : 'Replay differs. Run Output check again.'}</div>`;
  }
  const rows = r.channels.map(c => {
    const name = c.name+(c.word===undefined?'':' · 16-bit '+c.word);
    const color = ({red:'#ff7d90',green:'#63e1b8',blue:'#84a4ff'} as Record<string,string>)[c.role] ?? '#bfaaff';
    return `<div class="why-meter" data-slot="${c.slot}">
      <span>U${slotAddress(c.universe,c.channel)}</span>
      <span>${esc(name)}${!c.related?' · '+esc(c.state):''}</span>
      <i aria-hidden="true"><i style="width:${100*c.value/255}%;background:${color}"></i></i>
      <b>${c.value}</b></div>`;
  }).join('');
  const related = r.channels.some(c=>c.related);
  return check+rows+(related?'':'<small>No direct DMX mapping for this attribute. A simulated look can still change.</small>');
}
function ownership(r:Explanation) {
  const relevant = r.claims.filter(c => ['winner','tie','blend'].includes(c.status));
  if (r.muted && (r.attr==='color'||r.attr==='level')) return r.muted;
  if (r.programmer) return 'Programmer active';
  if (relevant.length) return 'Playback '+[...new Set(relevant.map(c=>c.slot))].join(' + ');
  if (r.layers.some(l=>r.attr==='level'||r.attr==='color'||l.motion)) return 'Playback mix';
  if (r.marked!==undefined && r.marked!==r.mainPose) return 'Move in black';
  return r.source.title;
}
function playback(r: Explanation) {
  const events = r.layers.map(l=>line('Playback '+(l.slot??'')+' · Step '+(l.step??'—'),
    l.mode+' '+pct(l.level)+' · '+(l.pose===undefined ? rgb(l.rgb) : value(r.attr,l.pose)))).join('');
  const claims = r.claims.map(c=>`<div class="why-claim" data-status="${c.status}">
    ${line('Playback '+c.slot+' · Step '+c.step,c.status)}
    <small>${esc(c.reason)}</small>
    ${line('Step '+c.sourceStep+' · '+c.mode.toUpperCase()+' · '+c.priorityClass+' '+c.priority,
      value(r.attr,c.before)+' → '+value(r.attr,c.after))}
    <small>Weight ${pct(c.weight)} · Master ${pct(c.master)}${c.bid===undefined?'':' · Bid '+pct(c.bid)}${c.owner?' · '+esc(c.owner):''}${c.protected?' · Protected':''}</small>
    </div>`).join('');
  if (!events && !claims && !r.latest) return '';
  return `<section><h4>Playback mix</h4>
    ${r.latest?line('Last recorded action',round(r.latest.at)+'s · '+r.latest.action+(r.latest.slot?' '+r.latest.slot:'')):''}
    ${events}${claims||'<small>No tracked playback claim on this attribute.</small>'}</section>`;
}
// A release describes a prior step. Never turn that observation into a
// new move on a different step. A cell override should affect this LED only.
export function editTargets(r:Explanation) {
  return r.claims.filter((c,i,all)=>c.to!==undefined && c.phase!=='release' &&
    ['winner','blend','tie'].includes(c.status) &&
    i===all.findIndex(x=>x.slot===c.slot && x.to!==undefined && x.phase!=='release' &&
      ['winner','blend','tie'].includes(x.status)));
}

function correctionField(r:Explanation, f:Fixture, allow:boolean) {
  if (!allow) return '<small>Choose Proposed to adjust the draft.</small>';
  const a = r.attr;
  if (!correction(r.cue,r.fixture,f,r.cell,a,'1')) return '<small>Adjust this parameter in its source or fixture settings.</small>';
  const targets = editTargets(r);
  const choose = targets.length ? '<label>Change only<select id="why-target"><option value="0">Cue '+esc(r.call)+
    ' · Underlying look</option>'+targets.map(c=>'<option value="'+c.slot+'">Playback '+c.slot+' · Step '+c.step+
      ' · '+c.status+(c.protected?' · Protected':'')+'</option>').join('')+'</select></label>' : '';
  const current = r.source.value ?? r.mainPose;
  const unit = a==='level'||isNative(a)?' (%)':a==='pan'||a==='tilt'||a==='zoom'?' (°)':'';
  let hint = '', field = '';
  if (a==='color') {
    const v = typeof current==='string' && /^#[0-9a-f]{6}$/i.test(current)?current:hex(r.main??r.rgb);
    field = `<input type="color" id="why-swatch" aria-label="Pick a color" value="${v}"><input id="why-value" maxlength="7" value="${v}" placeholder="#ff9b70">`;
  } else if (a==='gobo') {
    field = `<select id="why-value">${opts(patterns,String(current))}</select>`;
  } else if (isWheel(a)) {
    const entries = goboSlots(f,a).map(g=>[g.value.split(':')[1],g.label]);
    const example = entries.find(([s])=>s==='1')?.[0]??'0';
    const drive = f.personality && driveWidth(f.personality,a);
    if (drive) hint = 'Add motion to a numbered slot, e.g. '+example+'@forward35, '+example+'@reverse20 or '+example+'@index60.';
    const v = typeof current==='string' ? current.split(':')[1] : undefined;
    field = `<input id="why-value" list="why-slots" placeholder="Choose slot" value="${esc(v??'')}" autocomplete="off">
      <datalist id="why-slots">${entries.map(([s,name])=>`<option value="${esc(s)}">${esc(name)}</option>`).join('')}</datalist>`;
  } else {
    const v=typeof current==='number' ? String(round(current*(unit===' (%)'?100:1))) : '';
    field = `<input type="number" step="any" id="why-value" placeholder="${a==='level'?'0–100':'Value'}" value="${v}">`;
  }
  return `<section class="why-edit">${choose}<label for="why-value">${esc(laneLabel(a))}${unit}${choose?'':' · Cue '+esc(r.call)+' only'}</label>
    <div class="why-flex">${field}<button type="button" id="why-draft">Preview edit</button></div>
    ${hint?'<small>'+esc(hint)+'</small>':''}
    ${r.claims.length||r.source.recipe||r.layers.length?'<small id="why-scope">A recipe or playback may override the cue. Check the preview.</small>':''}
    <div id="why-error" role="alert"></div></section>`;
}

export function explainView(r:Explanation,f:Fixture,after:boolean,allow:boolean,peak?:TracePeak) {
  const t=r.transition, a=r.attr;
  const patched = isWheel(a) ? goboSlots(f,a).find(s=>s.byte===r.channels.find(c=>c.related)?.value) : undefined;
  const focus = a==='level'||a==='color'?hex(r.rgb).toUpperCase():r.physical==null && patched ?
    patched.label : value(a,r.physical??r.preview??r.goal);
  const previous = r.previous;
  const evidence = r.history.frames>1 ? r.history.frames.toLocaleString()+' frames from '+round(r.history.start)+'s' : 'Single seek';
  const main = a==='level'||a==='color';
  return `<section class="why-output">
    <div class="why-flex"><span class="why-chip" style="background:${hex(r.rgb)}"></span>
    <div class="why-title"><small>Cue ${esc(r.call)} · ${esc(r.cueName)} · ${round(r.time)}s</small>
    <strong>${esc(ownership(r))}</strong></div><b>${esc(focus)}</b></div>
    ${patch(r,peak,after)}
    <small>${evidence} · ${signalLabels[r.audio]}${r.take?' · Recorded take':''}</small>
    </section>
    ${correctionField(r,f,allow)}
    ${playback(r)}
    <section><h4>${esc(r.source.title)} <span>+ ${round(r.age)}s</span></h4>
      ${sources(r.source)}
      ${previous?`<details><summary>From cue ${esc(previous.call)} · ${esc(previous.title)}</summary>${sources(previous)}</details>`:''}
    </section>
    <section><h4>Signal path <span>${esc(laneLabel(a))}</span></h4>
      ${line('Fade · '+t.lane,pct(t.fraction)+' · '+round(t.duration)+'s cue')}
      ${t.part?line('Part '+t.part.number,round(t.part.delay)+'s delay · '+round(t.part.duration)+'s '+t.part.ease):''}
      ${t.window?line('Individual timing',pct(t.window.start)+' – '+pct(t.window.end)+' · '+t.window.ease):''}
      ${t.order?line('Order',t.order+(t.stagger?' · '+pct(t.stagger):'')):''}
      ${main ? (r.main?line('Cue RGB',rgb(r.main)):'')+
        (r.claimed?line('Playback RGB',rgb(r.claimed)):'')+
        line('Master × group',pct(r.master)+' × '+pct(r.group)+' = '+pct(r.gain))+
        (r.afterGain?line('After gain',rgb(r.afterGain)):'')+
        (r.lyrics?line('Lyric overlay','Active'):'') :
        line('Cue target',value(a,r.mainPose))+
        (r.marked!==undefined && r.marked!==r.mainPose?line('After mark',value(a,r.marked)):'')+
        line('Motor target',value(a,r.goal))+line('Simulated drive',value(a,r.physical))}
      ${line('Emitter RGB',rgb(r.rgb))}
      <small>Simulated at ${r.history.rate} Hz. A seek starts the motors here. No live inputs, external media or hardware.</small>
      <button id="why-save" type="button">Save trace JSON</button>
    </section>`;
}
