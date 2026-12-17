import { SYNTH_STUDY } from './nightfall';
import { arcColors, arcPalettes, type ArcPalette } from './arcLook';
import { aiArc, arcOf, arcEnd } from './arcPlan';
import type { ArcStyle } from './arcDesign';
import type { ArcEvidence } from './arcMusic';
import { auditionColor, type ColorAudition, type ColorGoal, type ColorIntent } from './colorAudition';
import { colorBriefs, colorChoices, paletteProtected, paletteStep, verifiedColorStep } from './colorProposal';
import { inventory } from './equipment';
import { openFrameReview } from './frameReview';
import type { Show } from './model';
import { connectionLabel } from './modelConnection';
import type { TraceMusic } from './outputPanel';
import type { TraceMusicData } from './outputTrace';
import { frameViews, pairedFrame } from './pairedFrames';
import { loadPlaybackSamples } from './playbackPair';
import { PLAYER_RATE } from './playerPackage';
import { RehearsalRenderer, type RehearsalCamera, type RehearsalWallMode } from './rehearsalRender';
import { rehearsalSignal } from './replayMusic';
import { clock, esc, icon, opts } from './ui';
import './colorDesk.css';

type Host = {
  original: Show; base: Show; cue: number; music: TraceMusic; meters: ArcEvidence[];
  ai?: { brief: string; style: ArcStyle; enabled: boolean };
  check(cue: number, palette: ArcPalette, line: string): {
    show: Show; stage(time: number, frame: import('./engine').Frame, wallMusic?: import('../types').AudioAnalysisFrame): void;
  };
};

const signed = (x: number) => (x >= .05 ? '+' : '') + (Math.abs(x) < .05 ? '0' : x.toFixed(1));
const swatch = (key: ArcPalette) => '<span class="ca-swatches">' +
  (arcColors(key) ?? ['#767483','#a6a6b4','#d2d5df']).map(c => '<i style="background:' + c + '"></i>').join('') + '</span>';
const labels = { measured:'Nightfall analysis', recording:'Recording spectrum', nightfall:SYNTH_STUDY, clock:'Show clock' };
const keys = Object.keys(arcPalettes) as ArcPalette[];
const viewNames = Object.keys(frameViews) as RehearsalCamera[];

export function openColorDesk({original, base, cue, music, meters, ai, check}: Host) {
  const view = document.createElement('dialog');
  const { enabled } = inventory(base.fixtures);
  const initial: RehearsalCamera = enabled.length && enabled.every(x => x.controls.pixels) ? 'pixels' : 'front';
  const cameras = viewNames.filter(x => x !== 'rear' || base.venue.backdrop === 'rock');
  view.className = 'color-desk';
  view.setAttribute('aria-labelledby', 'ca-title');
  view.innerHTML = `
    <header><h2 id="ca-title">${icon('Paintbrush', 18)}Audition colors</h2>
      <select id="ca-cue" aria-label="Cue to audition">
        ${base.cues.map((c,i) => '<option value="'+(i+1)+'">'+(i+1)+' · '+esc(c.name)+(paletteProtected(base,i+1)?' · Protected':'')+'</option>').join('')}
      </select>
      <button id="ca-close" title="Close audition" aria-label="Close audition">${icon('X')}</button>
    </header>
    <div class="ca-body">
      <div class="ca-controls">
        <fieldset><legend>Direction</legend>
          <div class="ca-goal">${Object.entries(colorBriefs).map(([k,label]) =>
            '<button data-intent="'+k+'">'+label+'</button>').join('')}</div>
        </fieldset>
        <fieldset><legend>Palettes to test</legend>
          <div class="ca-picks">${keys.map(key =>
            '<button data-palette="'+key+'">'+swatch(key)+arcPalettes[key]+'</button>').join('')}</div>
          <div class="ca-count"><small id="ca-count"></small><button id="ca-reset">Suggested</button></div>
        </fieldset>
        ${ai ? `<details><summary>${icon('Sparkles',14)} Ask AI for a palette</summary>
          <textarea id="ca-brief" maxlength="1600" rows="2" aria-label="Color brief" placeholder="Amber on the bass entrance">${esc(ai.brief)}</textarea>
          <small>${esc(connectionLabel())} · Shares your brief and cue data. Images stay here.</small>
          <button id="ca-ai" ${ai.enabled?'':'disabled'}>${ai.enabled?'Suggest one palette':'AI color edits are off'}</button>
          <p id="ca-advice"></p></details>` : ''}
        <fieldset><legend>Views to check</legend>
          <div class="ca-views">${cameras.map(k => '<button data-camera="'+k+'">'+frameViews[k]+'</button>').join('')}</div>
        </fieldset>
        <label class="ca-limit">Max luma shift <input id="ca-limit" type="number" value="12" min="0" max="100" step="any"> pt</label>
        <small>Largest allowed brightness change in any sample, in percentage points.</small>
        <label class="ca-wall">Video wall<select id="ca-wall">${opts({show:'Show wall',patch:'Patch pixels'},'show')}</select></label>
      </div>
      <div class="ca-review">
        <div id="ca-briefing"></div>
        <div class="ca-pictures"></div>
        <div class="ca-navigation"><select aria-label="Review camera" id="ca-angle"></select>
          <div id="ca-times" role="group" aria-label="Compare at a sample time"></div>
          <button id="ca-detail" hidden>${icon('Columns2',14)} Compare frames</button>
        </div>
        <div id="ca-reason"></div>
        <div id="ca-rows"></div>
        <div id="ca-note"></div>
      </div>
    </div>
    <footer><div><span id="ca-status" role="status"></span><progress id="ca-progress" max="1" hidden></progress></div>
      <button id="ca-run">${icon('Eye')} Test palettes</button>
      <button id="ca-stage" class="primary" disabled>Preview draft ${icon('ChevronRight')}</button>
    </footer>`;
  const el = <T extends HTMLElement=HTMLElement>(id: string) => view.querySelector<T>('#ca-'+id)!;
  const btn = (id: string) => el<HTMLButtonElement>(id);
  const select = (id: string) => el<HTMLSelectElement>(id);
  const sets = <T extends string>(key: string, read: (k: T, b: HTMLButtonElement) => void) =>
    view.querySelectorAll<HTMLButtonElement>('button[data-'+key+']').forEach(b => read(b.dataset[key] as T,b));
  const pictures = view.querySelector<HTMLElement>('.ca-pictures')!;
  const run = btn('run'), stage = btn('stage'), detail = btn('detail'), progress = el<HTMLProgressElement>('progress');
  const cap = el<HTMLInputElement>('limit'), angle = select('angle'), wall = select('wall');
  const renderer = new RehearsalRenderer(640, 360);
  const images = new Map<string, HTMLCanvasElement>();
  const applied = new Set<ArcPalette>(), views = new Set<RehearsalCamera>([initial]);
  let intent:ColorIntent = 'warmer', report: ColorAudition|undefined, active: ArcPalette|undefined;
  let input: TraceMusicData|undefined, task:AbortController|undefined, moment=0, busy=false;
  let prepared:ReturnType<Host['check']>|undefined;
  let auditionTime = 0;
  const source = () => arcOf(base.cues[cue-1]).palette;
  const locked = () => paletteProtected(base,cue);
  const camera = () => angle.value as RehearsalCamera;
  const screen = () => wall.value as RehearsalWallMode;
  const key = (palette: string, camera: string, t: number) => [palette,camera,t].join('/');
  const tell = (s: string) => { el('status').textContent = s; };
  function addImage(title: string, frame: HTMLCanvasElement, color?: string) {
    const figure=document.createElement('figure'), legend=document.createElement('figcaption');
    legend.textContent=title;
    if (color) {
      const dot=document.createElement('i');
      dot.style.background=color;
      dot.title=color;
      legend.prepend(dot);
    }
    frame.setAttribute('aria-label',title);
    figure.append(frame,legend);
    pictures.append(figure);
  }
  function controls() {
    const protectedCue = locked();
    sets<ColorIntent>('intent',(k,b) => b.setAttribute('aria-pressed',String(k===intent)));
    sets<ArcPalette>('palette',(k,b) => {
      b.setAttribute('aria-pressed',String(applied.has(k)));
      b.disabled = protectedCue || k===source() || (!applied.has(k) && applied.size>=6);
      b.title = k===source() ? 'Current cue palette' : arcPalettes[k];
    });
    sets<RehearsalCamera>('camera',(k,b) => {
      b.setAttribute('aria-pressed',String(views.has(k)));
      b.disabled = views.has(k) ? views.size===1 : views.size>=3;
    });
    el('count').textContent=applied.size+' of 6 selected';
    wall.disabled=views.size===1 && views.has('pixels');
    run.disabled=!busy && (!applied.size || protectedCue || cap.value==='' || !cap.checkValidity());
    run.innerHTML=busy ? 'Stop' : icon('Eye')+' Test palettes';
    if (ai) btn('ai').disabled=busy || protectedCue || !ai.enabled;
  }
  function reset() {
    task?.abort();
    task=undefined;
    busy=false;
    progress.hidden=true;
    images.clear();
    report=active=prepared=undefined;
    stage.disabled=detail.hidden=true;
    stage.textContent='Preview draft';
    for (const id of ['rows','reason','times','note']) el(id).replaceChildren();
    controls();
  }
  async function signalFor(job:AbortSignal) {
    if (!input) {
      const raw=await music(job, fraction => { if (!job.aborted) tell('Analyzing music · '+Math.round(fraction*100)+'%'); });
      job.throwIfAborted();
      input=rehearsalSignal(original,base,base,raw);
    }
    return input;
  }
  const describe = () => locked() ? 'This cue or its palette is protected.' :
    !cap.value || !cap.checkValidity() ? 'Set a luma limit from 0 to 100 points.' :
    !applied.size ? 'Select at least one palette.' : 'Replay from the cue start. Only the palette can change.';
  async function preview() {
    reset();
    const job = task = new AbortController();
    const {signal}=job, start=base.cues[cue-1].time, length=arcEnd(base,cue-1)-start;
    const tick=Math.min(Math.round(length*PLAYER_RATE/2),Math.max(0,Math.ceil(length*PLAYER_RATE-1e-9)-1));
    const t=(start*1000+tick*1000/PLAYER_RATE)/1000;
    const old=angle.value as RehearsalCamera;
    angle.innerHTML=opts(Object.fromEntries([...views].map(k=>[k,frameViews[k]])),views.has(old)?old:[...views][0]);
    const meter=meters[cue-1];
    el('briefing').textContent='Current · '+arcPalettes[source()]+'   /   '+enabled.length+' fixtures'+
      (meter ? '   /   '+meter.reason : '');
    pictures.textContent='Preparing the current cue…';
    tell(describe());
    try {
      const music=await signalFor(signal);
      const [pair]=await loadPlaybackSamples(base,base,[t],{music,start},signal);
      signal.throwIfAborted();
      const picture=pairedFrame(renderer,base,base,t,camera(),undefined,screen(),pair);
      pictures.replaceChildren();
      addImage(arcPalettes[source()]+' · '+clock(t,true),picture.before,picture.metrics.before.color.hex);
      el('reason').textContent='Choose a direction and test the palettes. Compare the same moments from up to three views.';
      el('note').textContent=labels[music.audio]+' · '+music.sensitivity+'× sensitivity · '+picture.metrics.source;
      tell(describe());
    } catch (e) {
      if (!signal.aborted) pictures.textContent=(e as Error).message;
    } finally { if (task===job) task=undefined; }
  }

  function render() {
    if (!report || !active) return;
    const r=report, pick=r.candidates.find(row=>row.palette===active)!;
    const cam=camera(), time=r.times[moment];
    auditionTime = time;
    const sample=pick.samples.find(x=>x.camera===cam && x.time===time)!;
    pictures.replaceChildren();
    addImage('A · Current · '+arcPalettes[source()],images.get(key('original',cam,time))!,sample.before);
    addImage('B · '+arcPalettes[active],images.get(key(active,cam,time))!,sample.after);
    const times=el('times');
    times.innerHTML=r.times.map((t,i)=>`<button data-time="${i}" aria-pressed="${i===moment}">${clock(t,true)}</button>`).join('');
    sets('time',(k,b)=>b.onclick=()=>{moment=+k;render();el('times').querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});});
    const color=sample.direction==='uncertain'?'Unclear color change':sample.direction==='similar'?'Similar color':colorBriefs[sample.direction];
    el('reason').textContent=color+' · '+sample.confidence+' confidence · Luma '+signed(sample.lumaPoints)+' pt · '+
      sample.changedPct.toFixed(1)+'% of pixels changed';
    el('note').textContent=labels[r.audio]+' · '+r.sensitivity+'× · '+sample.source+' · '+(r.take?'Recorded take':'Timeline')+' from cue start';
    el('rows').innerHTML=`<div class="ca-row ca-head"><span>Palette</span><span>Warmth</span><span>Color</span><span title="Largest absolute screen luma shift">Peak Δ luma</span><span>Result</span></div>`+
      r.candidates.map(row=>`<button data-result="${row.palette}" class="ca-row" aria-pressed="${active===row.palette}">
        <span>${swatch(row.palette)}${arcPalettes[row.palette]}</span><span>${signed(row.warmthPoints)}</span>
        <span>${signed(row.colorfulnessPoints)}</span><span>${row.peakLumaShift.toFixed(1)}</span>
        <span data-pass="${row.status==='met'}">${row.status!=='met'?'Miss':row.palette===r.palette?'Best fit':'Fits'}</span></button>`).join('')+
      `<p>${esc(pick.reason)}</p><small>Average changes across views. Positive values mean warmer light or richer color. The brightness limit applies at each moment.</small>`;
    sets<ArcPalette>('result',(k,b)=>b.onclick=()=>{
      active=k;render();el('rows').querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
    });
    prepared=undefined;
    stage.disabled=detail.hidden=true;
    try {
      // A director can inspect every candidate, including a rejected look.
      // Only supported changes can be promoted from the measured shortlist.
      if (active!==source()) {
        prepared=check(cue,active,paletteStep(base,cue,active));
        detail.hidden=false;
        stage.disabled=pick.status!=='met';
      }
      stage.textContent=stage.disabled?'Preview draft':'Preview '+arcPalettes[active];
      tell(pick.status==='rejected' ? pick.reason : active===r.palette ? r.reason :
        arcPalettes[active]+' also fits. Preview it to add this choice to your draft.');
    } catch(e) { tell((e as Error).message); }
  }
  function begin() {
    reset();
    const signal=(task=new AbortController()).signal;
    busy=true;
    pictures.textContent='Preparing samples…';
    progress.value=0;
    progress.hidden=false;
    controls();
    return signal;
  }
  function finish(job:AbortSignal) {
    if (task?.signal!==job) return;
    task=undefined;
    progress.hidden=true;
    busy=false;
    controls();
  }

  async function test() {
    if (busy) { void preview(); return; }
    const goal:ColorGoal={cue,intent,palettes:[...applied],cameras:[...views],wall:screen(),maxLumaShift:cap.valueAsNumber};
    const signal=begin();
    if (matchMedia('(max-width:745px)').matches)
      view.querySelector('.ca-review')!.scrollIntoView({block:'start'});
    tell('Replaying the cue…');
    try {
      const input=await signalFor(signal);
      const result=await auditionColor(renderer,base,goal,input,{
        signal,
        sample:(a,b,times,replay,notify)=>loadPlaybackSamples(a,b,times,replay,signal,notify),
        progress(done,total) {
          if (signal.aborted) return;
          progress.value=done/total;
          tell('Testing '+goal.palettes.length+' palettes · '+Math.floor(100*progress.value)+'%');
        },
        onFrame(palette,cam,t,pair) {
          if (signal.aborted) return;
          images.set(key('original',cam,t),pair.before);
          images.set(key(palette,cam,t),pair.after);
          pictures.replaceChildren();
          addImage('A · Current',pair.before);
          addImage('B · '+arcPalettes[palette]+' · '+frameViews[cam],pair.after);
        },
      });
      signal.throwIfAborted();
      verifiedColorStep(base,goal,result);
      report=result;
      active=report.candidates[0]?.palette;
      moment=Math.floor(report.times.length/2);
      if (active) render(); else tell(report.reason);
    } catch(e) {
      if (!signal.aborted) {
        images.clear();
        report=active=undefined;
        pictures.textContent='No draft created.';
        tell((e as Error).message);
      }
    } finally { finish(signal); }
  }
  async function suggest() {
    if (!ai?.enabled || locked()) return;
    const words=el<HTMLTextAreaElement>('brief').value.trim();
    const prompt='Choose a palette for a '+colorBriefs[intent].toLowerCase()+' look. Keep the other controls. '+words;
    const signal=begin();
    tell('Asking '+connectionLabel()+'…');
    el('advice').textContent='';
    try {
      const next=await aiArc(base,meters,[cue-1],ai.style,prompt.slice(0,1600),signal,()=>{});
      signal.throwIfAborted();
      const suggestion=arcOf(next.show.cues[cue-1]);
      const name=arcPalettes[suggestion.palette];
      if (suggestion.palette===source()) el('advice').textContent='AI suggested keeping '+name+'.';
      else if (!applied.has(suggestion.palette) && applied.size>=6)
        el('advice').textContent='AI suggested '+name+'. Deselect a palette to make room.';
      else {
        applied.add(suggestion.palette);
        el('advice').textContent='AI suggested '+name+'. '+(suggestion.reason ?? next.story);
      }
      void preview();
    } catch(e) {
      if (!signal.aborted) { el('advice').textContent=(e as Error).message; void preview(); }
    } finally { finish(signal); }
  }
  function suggested() {
    applied.clear();
    if (ai) el('advice').textContent='';
    for (const key of colorChoices[intent]) if (key!==source()) applied.add(key);
    void preview();
  }
  sets<ColorIntent>('intent',(k,b)=>b.onclick=()=>{intent=k;suggested();});
  sets<ArcPalette>('palette',(k,b)=>b.onclick=()=>{
    if (!applied.delete(k)) applied.add(k);
    void preview();
  });
  sets<RehearsalCamera>('camera',(k,b)=>b.onclick=()=>{
    if (!views.delete(k)) views.add(k);
    void preview();
  });
  wall.onchange=()=>void preview();
  angle.onchange=()=>{ if (report) render(); else void preview(); };
  cap.oninput=()=>{ if (busy || report) void preview(); else {controls();tell(describe());} };
  if (ai) {
    btn('ai').onclick=()=>void suggest();
    el('brief').oninput=()=>{ if(busy) void preview(); el('advice').textContent=''; };
  }
  select('cue').value=String(cue);
  select('cue').onchange=()=>{cue=Number(select('cue').value);suggested();};
  btn('reset').onclick=suggested;
  run.onclick=()=>void test();
  detail.onclick=()=>{
    if (!prepared || !report || !active || !input) return;
    openFrameReview({original:base,source:original,draft:prepared.show,name:arcPalettes[active],at:auditionTime,
      music,inspected:{music:input,start:report.start},camera:camera(),initialWall:screen(),versions:[],
      seekLabel:'Return to results',seek(){}});
  };
  stage.onclick=async ()=>{
    if (stage.disabled || !prepared || !report || !input || busy) return;
    const choice=prepared, time=auditionTime;
    const job=task=new AbortController();
    busy=stage.disabled=true;
    controls();
    tell('Loading the selected moment...');
    try {
      const [pair]=await loadPlaybackSamples(base,choice.show,[time],{music:input,start:report.start},job.signal);
      job.signal.throwIfAborted();
      if (prepared!==choice || auditionTime!==time || !view.open) return;
      choice.stage(time,pair.after,pair.wallMusic);
      view.close();
    } catch (e) {
      if (!job.signal.aborted) tell((e as Error).message);
    } finally {
      if (task===job) {
        finish(job.signal);
        if (prepared===choice) stage.disabled=false;
      }
    }
  };
  btn('close').onclick=()=>view.close();
  view.onclose=()=>{task?.abort();images.clear();renderer.dispose();view.remove();};
  view.onkeydown=e=>e.stopPropagation();
  document.body.append(view);
  view.showModal();
  suggested();
}
