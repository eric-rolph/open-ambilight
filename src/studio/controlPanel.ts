import { controlCoverage, controlNotes, coverageText, fxCaution, gesture, patchCaution, protocols, type Coverage } from './controlCoverage';
import { openSpecialists } from './specialistPanel';
import { laserPreviewLimit } from './fx';
import { channelReport } from './controlPatch';
import { isNightfallRig } from './nightfallRig';
import type { Show } from './model';
import { btn, clock, dialog, download, esc, icon, open } from './ui';
import './controlPanel.css';
import { protocolTools, wireTools } from './protocolPanel';
import { previewTools, wirePreview } from './idnPreviewPanel';
import type { RoutePlan } from './dmxRoutes';

const number = (v:number) => v.toLocaleString('en-US');
const flags = (c:Coverage) => c.laser.spans.filter(s=>s.requested>laserPreviewLimit);
const tabs = {lasers:'Laser cues', patch:'Fixture modes', protocols:'Protocols', specialists:'Specialist FX'};
type Tab = keyof typeof tabs;
const mark = (s:string) => `<p class="cv-warning">${icon('CircleHelp',16)}<span>${esc(s)}</span></p>`;

function chart({duration,laser}:Coverage) {
  const width=1000, h=62;
  const x=(time:number) => time/duration*width;
  const height=(n:number) => n/Math.max(laser.peak,1)*h;
  const label=`Peak of ${laser.peak} virtual laser sources before master and blackout`;
  const blocks=laser.spans.map(({from,to,requested})=>{
    const y=height(requested);
    const fill=requested>laserPreviewLimit?'#ffc574':'#62dac9';
    return `<rect fill="${fill}" x="${x(from)}" width="${Math.max(.65,x(to-from))}" y="${h-y}" height="${y}"><title>${clock(from,true)} – ${clock(to,true)} · ${requested} virtual sources</title></rect>`;
  });
  return `<figure aria-label="${label}"><svg viewBox="0 -3 1000 68" role="img" aria-label="${label}" preserveAspectRatio="none">
    <path d="M0 62H1000M0 31H1000M0 0H1000M250 0V62M500 0V62M750 0V62" stroke="#333b4e" fill="none"/>
      ${blocks.join('')}</svg>
    <figcaption>${[0,.25,.5,.75,1].map(v=>`<span>${clock(duration*v)}</span>`).join('')}</figcaption></figure>`;
}

function laserView(report:Coverage) {
  if (report.incomplete) return mark(report.incomplete);
  const {laser}=report, limited=flags(report);
  return `<div class="cv-heading"><h3>Virtual laser sources</h3><span>Peak <b>${laser.peak}</b> · WebGL limit ${laserPreviewLimit}</span></div>
    ${laser.rows.length ? chart(report) : ''}
    ${limited.length ? `<details class="cv-limit"><summary>Preview reduced for ${+laser.limitedSeconds.toFixed(3) || '<0.001'} s · Show times</summary>
      ${limited.map(s=>`<p>${clock(s.from,true)} – ${clock(s.to,true)} · ${s.requested} requested, ${laserPreviewLimit} maximum</p>`).join('')}</details>` : ''}
    ${mark(fxCaution)}
    ${previewTools()}
    ${btn('audience','Eye','Audience review','Inspect occupied areas and specialist evidence offline','box')}
    ${laser.rows.length ? `<p>${new Set(laser.rows.map(r=>r.index)).size} clips · Rows follow cue changes. Counts include overlapping banks before master and blackout. Choose an interval to edit its clip.</p>
      <div class="cv-laser-list">${laser.rows.map(({clip:c,index,status,vector})=>`
      <button type="button" class="cv-cue" data-act="fx:${index}:${c.start+c.duration/2}" title="Edit FX ${index+1} in the effects timeline">
        <time>${clock(c.start,true)}</time><i style="background:${c.color}"></i>
        <strong>${esc(c.name || 'Laser')}<small>FX ${index+1} · ${+c.duration.toFixed(2)} s</small></strong>
        <span>${status==='Cue off'?'Held dark':vector?'Custom artwork and path':esc(gesture(c))}</span><b>${status==='Scored' ? c.count+(c.count===1?' source':' sources') : status}</b>${icon('ChevronRight',15)}
      </button>`).join('')}</div>` :
        '<p>This show has no laser clips. Open the effects timeline to add one for rehearsal.</p>'}
    <div class="cv-foot">${btn('fx','Waves','Effects timeline')}<span>${report.other} other FX clips · All simulated</span></div>`;
}

function patchView({patch:p,fixtures}:Coverage, show:Show) {
  return `<div class="cv-heading"><h3>${number(fixtures)} fixtures</h3><span>${number(p.slots)} assigned slots · ${number(p.universes)} universes</span></div>
    ${p.valid ? '' : mark('Patch conflicts invalidate these totals. '+p.errors[0])}
    ${mark(patchCaution)}
    <p>${number(p.generic)} generic fixtures. A preview can show more than the mapped controls below. Counts include ${p.muted} muted fixtures.</p>
    <div class="cv-modes">${p.groups.map(g=>`<div>
      <strong>${esc(g.name)}<small>${g.basis} · From #${g.first}</small></strong>
      <b>${number(g.count)} fixtures<small>${g.muted} muted</small></b>
      <span>${esc(g.controls.join(' · ') || 'No variable controls')}
        <small>${number(g.slots)} slots${p.valid ? ' · '+number(g.slots-g.fixed-g.off)+' mapped' : ''} · ${number(g.held)} held · ${number(g.fixed-g.held)} fixed · ${number(g.off)} off</small>
        ${g.note ? `<em>${esc(g.note)}</em>` : ''}</span></div>`).join('')}</div>
    <p>Mapped channels include selectable wheel positions. Held optics keep their patch settings. Fixed channels use a literal byte or a shutter gate. Off sends zero. Check each mode against its manual.</p>
    <div class="cv-foot">
      <button type="button" id="cv-channels" title="Download fixture addresses, channel roles, cells and manual links as JSON">${icon('Download',15)} Channel audit · JSON</button>
      ${btn('patchStudio','Grid2x2','Patch studio')}${isNightfallRig(show) ? btn('rigModes','SlidersHorizontal','Touring modes') : ''}${btn('profiles','Settings2','Fixture profiles')}
    </div>`;
}

function protocolView(show:Show,plan?:RoutePlan) {
  return `${protocolTools(show,plan)}<h3>Studio and local tools</h3>
    <p>Review the supported functions and limits below. No device scan runs when this panel opens.</p>
    <div class="cv-protocols">${protocols.map(([name,state,detail])=>`<div>
      <strong>${name}</strong><b class="${['Missing','Visual only','Partial','External'].includes(state)?'cv-gap':''}">${state}</b>
      <span>${detail}</span></div>`).join('')}</div>
    <div class="cv-foot"><a href="${controlNotes}" target="_blank" rel="noopener">Protocol guides ↗</a><a href="https://www.etcconnect.com/IP/" target="_blank" rel="noopener noreferrer">ETC trademark and patent info ↗</a></div>`;
}

export function openControlPanel(show:Show, initial?:string,plan?:RoutePlan) {
  const report=controlCoverage(show);
  const renderers = {lasers:()=>laserView(report),patch:()=>patchView(report,show),protocols:()=>protocolView(show,plan),specialists:()=>''};
  open('Control coverage',`<div class="cv-title"><strong>${esc(report.name)}</strong>
    <button type="button" id="cv-save" ${report.incomplete ? 'disabled' : ''} title="${esc(report.incomplete ?? 'Download a plain text brief with all three sections')}">${icon('Download',15)} Save report</button></div>
    <nav aria-label="Control coverage sections">${(Object.keys(tabs) as Tab[]).map(key=>
      `<button type="button" data-cv="${key}" aria-controls="cv-content">${tabs[key]}</button>`).join('')}</nav>
    <div id="cv-content" role="region" tabindex="0"></div>
    <div class="cv-note"><span>Project review only · Hardware unverified</span>
    <a target="_blank" rel="noopener noreferrer" href="${controlNotes}">Safety &amp; sources ↗</a></div>`);
  dialog.classList.add('cv-dialog');
  const area=dialog.querySelector<HTMLElement>('#cv-content')!;
  const buttons=dialog.querySelectorAll<HTMLButtonElement>('button[data-cv]');
  function select(tab:Tab) {
    for(const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.cv===tab));
    area.setAttribute('aria-label',tabs[tab]);
    area.innerHTML=renderers[tab]();
    if(tab==='specialists') void openSpecialists(area,show);
    if(tab==='protocols') wireTools(area,show,plan);
    if(tab==='lasers') wirePreview(area);
    if(tab==='patch') area.querySelector<HTMLButtonElement>('#cv-channels')!.onclick=()=>
      download('Channel audit.json',channelReport(show));
    area.scrollTop=0;
  }
  for(const b of buttons) b.onclick=()=>select(b.dataset.cv as Tab);
  dialog.querySelector<HTMLButtonElement>('#cv-save')!.onclick=()=>
    download('Control coverage.txt',coverageText(report),'text/plain;charset=utf-8');
  select(initial==='specialists'||initial==='lasers'||initial==='protocols'||initial==='patch' ? initial : report.incomplete || report.laser.rows.length ? 'lasers':'patch');
}
