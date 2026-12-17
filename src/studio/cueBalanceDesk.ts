import type { ArcStyle } from './arcDesign';
import { arcColors, arcPalettes, type ArcPalette } from './arcLook';
import type { ArcEvidence } from './arcMusic';
import { alterArc, arcOf } from './arcPlan';
import { balanceRequest, colorHeld, intensityHeld, readBalance, songMoments, targetFor, type Target } from './balanceTargets';
import { localRequest } from './directorRequest';
import { inventory } from './equipment';
import { openFrameReview } from './frameReview';
import { lookTimes, solveLook, type LookSolution } from './lookSolver';
import type { Show } from './model';
import { connectionLabel } from './modelConnection';
import type { TraceMusic } from './outputPanel';
import { commonRecording, frameViews, readPixels } from './pairedFrames';
import { measure } from './referenceMetrics';
import { rehearsalInput } from './rehearsalInput';
import { RehearsalRenderer, type RehearsalCamera } from './rehearsalRender';
import { clock, esc, icon, opts } from './ui';
import './cueBalanceDesk.css';

type Balance = {
  original: Show; base: Show; selection: number[]; meters: ArcEvidence[]; music: TraceMusic;
  ai?: { style: ArcStyle; brief: string; level: boolean; palette: boolean };
  validate(rows: LookSolution[]): { show: Show; stage(): void };
};
const signed = (v: number) => Math.abs(v) < .005 ? '0.00 pt' : (v > 0 ? '+' : '') + v.toFixed(2) + ' pt';
const byCue = (a: Target, b: Target) => a.n - b.n;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const labels = { met: 'On target', partial: 'Closest fit', unreachable: 'Out of reach', locked: 'Protected', unchanged: 'Unchanged' };

export function openCueBalance({ original, base, selection, meters, music, ai, validate }: Balance) {
  const { enabled, counts } = inventory(base.fixtures);
  const rig = { enabled: enabled.length, color: counts.color, pixels: counts.pixels };
  const moments = songMoments(base, meters);
  const selected = selection.slice(0,4).map(n => targetFor(base,n)).sort(byCue);
  const cameras = Object.fromEntries(Object.entries(frameViews).filter(([k]) => k !== 'rear' || base.venue.backdrop === 'rock'));
  const initial = enabled.length && enabled.every(e => e.controls.pixels) ? 'pixels' : 'front';
  const view = document.createElement('dialog');
  view.className = 'balance-panel';
  view.setAttribute('aria-labelledby','bl-title');
  view.innerHTML = `<div class="bl-head">
    <h2 id="bl-title">${icon('Sun',19)}Balance cues</h2>
    <span id="bl-source"></span>
    <button id="bl-close" aria-label="Close balance">${icon('X')}</button>
  </div>
  <div class="bl-scroll">
    <div class="bl-tools">
      <button id="bl-selected" class="box" title="Reset to the Assistant selection">Selection</button>
      ${moments.length ? '<button id="bl-moments" class="box" title="Compare drops and the breakdown">Song moments</button>' : ''}
      <button id="bl-add">${icon('Plus')}Add cue</button>
      <label>Camera<select id="bl-camera">${opts(cameras,initial)}</select></label>
      <label>Cross-check<select id="bl-second"></select></label>
    </div>
    <p class="bl-guide">Set a change in screen brightness, in points. Each camera uses the average of three frames. A zero target keeps brightness steady as colors change.</p>
    ${ai ? `<div class="bl-ai">
      <textarea id="bl-brief" rows="2" maxlength="1600" aria-label="Direction for these cues" placeholder="Describe the contrast you want"></textarea>
      <button class="box" id="bl-ai">${icon('Sparkles')}Suggest with AI</button>
      <small>${esc(connectionLabel())} · Sends the brief, cue settings, music features, equipment counts and readings. Images stay here.${!ai.level ? ' Enable Light in AI settings to use this.' : !ai.palette ? ' AI color edits are off.' : ''}</small>
    </div>` : ''}
    <div id="bl-list"></div>
    <p class="bl-guide" id="bl-note"></p>
  </div>
  <div class="bl-foot"><div role="status" id="bl-status"></div>
    <button class="box" id="bl-stop" hidden>Stop</button>
    <button class="box" id="bl-run">${icon('Eye')}Measure targets</button>
    <button id="bl-stage" disabled>Add to draft</button>
  </div>`;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => view.querySelector<T>('#bl-' + id)!;
  const btn = (id: string) => get<HTMLButtonElement>(id);
  const lens = get<HTMLSelectElement>('camera'), second = get<HTMLSelectElement>('second');
  const brief = get<HTMLTextAreaElement>('brief');
  if (ai) brief.value = ai.brief || 'Give the strongest return room to stand out. Use contrasting colors and leave space in quieter passages.';
  const renderer = new RehearsalRenderer(640,360);
  let rows: Target[] = [], results: LookSolution[] = [];
  let proposal: ReturnType<Balance['validate']> | undefined;
  let task: AbortController | undefined;
  let input: Awaited<ReturnType<TraceMusic>> | undefined;
  let sample: ReturnType<typeof rehearsalInput>['sample'];
  const frames = new Map<string, { before: HTMLCanvasElement; after?: HTMLCanvasElement; level: number }>();
  const angles = () => [lens.value, second.value].filter(Boolean) as RehearsalCamera[];
  function resetSecond() {
    second.innerHTML = opts({ '': 'Off', ...Object.fromEntries(Object.entries(cameras).filter(([k]) => k !== lens.value)) }, '');
  }
  resetSecond();
  function status(message: string, failed = false) {
    get('status').textContent = message;
    get('status').classList.toggle('bl-warning',failed);
  }
  function buttons() {
    btn('stage').disabled = !!task || !proposal;
    btn('stop').hidden = !task;
    for (const el of view.querySelectorAll<HTMLInputElement|HTMLButtonElement|HTMLSelectElement>('.bl-scroll button,.bl-scroll input,.bl-scroll select,.bl-scroll textarea'))
      el.disabled = !!task || el.hasAttribute('data-fixed');
    btn('add').disabled = !!task || rows.length >= Math.min(base.cues.length,4);
    const editable = rig.enabled > 0 && rows.some(t => !intensityHeld(base,t.n));
    btn('run').disabled = !!task || !editable;
    if (ai) btn('ai').disabled = !!task || !editable || !ai.level;
  }
  const frameKey = (n: number, camera: string, i: number) => [n,camera,i].join('/');
  const frame = (n: number, camera: RehearsalCamera, i: number) => {
    const k = frameKey(n,camera,i);
    if (!frames.has(k)) {
      const time = lookTimes(base,n)[i];
      const before = renderer.render(base,time,camera,commonRecording(base,base),sample?.(time),'show',input?.audio);
      const { data, width, height } = readPixels(before);
      frames.set(k, { before, level: measure(data,width,height).level * 100 });
    }
    return frames.get(k)!;
  };
  function clear() {
    proposal = undefined;
    results = [];
    for (const f of frames.values()) delete f.after;
    status('Measure targets to preview your changes.');
    btn('stage').textContent = 'Add to draft';
    buttons();
  }
  function draw() {
    const list = get('list');
    list.replaceChildren();
    rows.forEach((t,j) => {
      const n = t.n, c = base.cues[n-1], m = meters[n-1];
      const card = document.createElement('article');
      card.className = 'bl-row';
      const level = arcOf(c).level;
      const held = intensityHeld(base,n);
      const lockedColor = colorHeld(base,n,rig);
      card.innerHTML = `<div class="bl-settings">
        <div class="bl-name"><select aria-label="Cue ${j+1}" class="bl-cue"></select>
          <button class="bl-remove" aria-label="Remove cue ${n}" ${rows.length===1 ? 'data-fixed' : ''}>${icon('Trash2',15)}</button></div>
        <small class="bl-music"></small>
        <div class="bl-fields">
          <label>Change (pt)<input type="number" min="-30" max="30" step="1" required class="bl-delta" value="${t.delta}" ${held ? 'data-fixed' : ''}></label>
          <label>Palette<select class="bl-palette" ${lockedColor ? 'data-fixed' : ''}>${opts(arcPalettes,t.palette)}</select></label>
        </div>
        <div class="bl-swatches"></div>
      </div>
      <div class="bl-screen">
        <div class="bl-pair"><div><span>Current</span></div><div><span>Proposal</span></div></div>
        <div class="bl-times"></div>
      </div>
      <div class="bl-readout"></div>`;
      list.append(card);
      const q = <T extends HTMLElement = HTMLElement>(name: string) => card.querySelector<T>('.bl-'+name)!;
      const cue = q<HTMLSelectElement>('cue');
      base.cues.forEach((x,i) => {
        if (i+1 === n || !rows.some(a => a.n===i+1)) cue.add(new Option((i+1)+' · '+x.name, String(i+1),false,i+1===n));
      });
      cue.onchange = () => { rows[j] = targetFor(base,+cue.value); restart(rows); };
      q('remove').onclick = () => restart(rows.filter(x => x!==t));
      const delta = q<HTMLInputElement>('delta'), palette = q<HTMLSelectElement>('palette');
      function description() {
        q('music').textContent = clock(c.time,true) + '  ·  ' + (t.note || 'Energy '+m.energy+'  ·  Bass '+m.bass);
        const colors = arcColors(t.palette);
        q('swatches').style.background = colors ? 'linear-gradient(to right,'+colors.join(',')+')' : '';
      }
      description();
      const times = lookTimes(base,n);
      let index = 1, active = angles()[0];
      function showImages() {
        const pair = q('pair');
        const f = frames.get(frameKey(n,active,index));
        const time = times[index];
        const sides = pair.querySelectorAll('div');
        pair.querySelectorAll('canvas,button').forEach(el => el.remove());
        if (f) {
          sides[0].append(f.before);
          if (proposal) {
            const draft = proposal.show;
            try {
              f.after ??= renderer.render(draft,time,active,commonRecording(base,draft),sample?.(time),'show',input?.audio);
            } catch (error) {
              clearFailed();
              status((error as Error).message,true);
              return;
            }
            sides[1].append(f.after);
            const compare = document.createElement('button');
            compare.title = compare.ariaLabel = 'Compare cue '+n+' at '+clock(time,true);
            compare.onclick = () => openFrameReview({
              original: base, draft, name: 'Balanced cues', at: time, camera: active, versions: [],
              music: async () => ({ ...input!, ...(!sample ? { audio: 'clock' as const } : {}) }),
              seekLabel:'Nearest sample',
              seek(at) {
                index = times.reduce((best,v,i) => Math.abs(v-at) < Math.abs(times[best]-at) ? i : best,0);
                showImages();
              },
            });
            pair.append(compare);
          }
        }
        q('times').replaceChildren(...times.map((v,i) => {
          const b = document.createElement('button');
          b.textContent = clock(v,true);
          b.ariaPressed = String(i===index);
          b.onclick = () => { index = i; showImages(); };
          return b;
        }));
        const box = q('readout');
        const result = results.find(r => r.cue===n);
        const title = result ? labels[result.status] : held ? 'Protected' : 'Cue level';
        box.innerHTML = `<strong>${title}</strong>
          <b>${level}%${result?.line ? ' → '+result.level+'%' : ''}</b>`;
        box.classList.toggle('bl-off',!!result && ['partial','unreachable'].includes(result.status));
        for (const camera of angles()) {
          const button = document.createElement('button');
          const v = result?.views.find(x => x.camera === camera);
          const readings = times.map((_,i) => frames.get(frameKey(n,camera,i))?.level);
          const avg = readings.reduce<number>((a,x) => a + (x ?? 0),0) / 3;
          const text = v ? signed(v.delta) : readings.every(x=>x!==undefined) ? avg.toFixed(2)+' mean' : '…';
          button.innerHTML = `<span>${frameViews[camera]}</span><b>${text}</b>`;
          button.ariaPressed = String(camera===active);
          button.onclick = () => { active = camera; showImages(); };
          box.append(button);
        }
        const current = result?.samples.find(x => x.camera === active && x.time === time);
        const note = document.createElement('small');
        note.textContent = current ? 'Frame '+current.before.toFixed(2)+' → '+current.after.toFixed(2)
          : f ? 'Frame '+f.level.toFixed(2) : 'Reading frames…';
        box.append(note);
        if (result) {
          const detail = document.createElement('details');
          detail.innerHTML = '<summary>Fit details</summary>'+esc(result.reason);
          box.append(detail);
        } else if (lockedColor) note.textContent += held ? ' · Light protected' : ' · Color held';
      }
      showImages();
      function edit() {
        t.delta = delta.valueAsNumber;
        t.palette = palette.value as ArcPalette;
        t.note = undefined;
        description();
        const had = results.length > 0;
        clear();
        if (had) list.querySelectorAll('.bl-row').forEach(row => row.dispatchEvent(new Event('invalidate')));
      }
      card.addEventListener('invalidate',showImages);
      delta.oninput = palette.onchange = edit;
    });
    buttons();
  }
  async function work(mode: 'preview'|'ai'|'fit') {
    if (task) return;
    for (const el of view.querySelectorAll<HTMLInputElement>('.bl-delta')) if (!el.reportValidity()) return;
    task = new AbortController();
    const { signal } = task;
    clear();
    const views = angles();
    draw();
    try {
      status('Reading three moments in each cue…');
      if (!input) input = await music(signal,p => status('Analysing recording '+Math.round(100*p)+'%'))
        .catch(() => ({ audio:'clock' as const, sensitivity:1 }));
      signal.throwIfAborted();
      const audio = rehearsalInput(original,base,base,input);
      sample = audio.sample;
      get('source').textContent = audio.audio+' · '+rig.enabled+(rig.enabled===1?' fixture':' fixtures');
      const samples = new Map<number,number[][]>();
      for (const t of rows) {
        const group: number[][] = [];
        for (const camera of views) {
          const levels: number[] = [];
          for (const i of [0,1,2]) {
            await tick();
            signal.throwIfAborted();
            levels.push(+frame(t.n,camera,i).level.toFixed(3));
          }
          group.push(levels);
        }
        samples.set(t.n,group);
      }
      draw();
      if (mode==='preview') {
        status(!rig.enabled ? 'No enabled fixtures.' : rows.every(t => intensityHeld(base,t.n)) ?
          'All selected cues are protected.' : 'Adjust the targets, then measure to preview.');
        return;
      }
      if (mode==='ai' && ai) {
        status('Asking '+connectionLabel()+' for a direction…');
        const scope = ai.palette ? rig : { ...rig, color:0 };
        const targets = ai.palette ? rows : rows.map(t => targetFor(base,t.n,t.delta));
        const response = await localRequest('direct',balanceRequest(base,meters,targets,scope,views,samples,brief.value,ai.style),signal);
        signal.throwIfAborted();
        rows = readBalance(base,meters,targets,scope,response);
        draw();
      }
      const tested: LookSolution[] = [];
      let staged = base;
      for (const t of rows) {
        const result = await solveLook(renderer,staged,{cue:t.n,delta:t.delta,palette:t.palette,cameras:views,wall:'show'},
          { baseline:base, audio:sample, audioSource:input.audio, signal, progress: (i,total) => status('Measuring cue '+t.n+' · '+i+' of up to '+total+' pairs') });
        signal.throwIfAborted();
        tested.push(result);
        if (result.line) staged = alterArc(staged,[t.n-1],{level:result.level,palette:result.palette});
      }
      const edits = tested.filter(x => x.line);
      if (edits.length) proposal = validate(tested);
      results = tested;
      draw();
      const partial = edits.filter(x => x.status==='partial').length;
      const skipped = results.length-edits.length;
      btn('stage').textContent = 'Add '+edits.length+(edits.length===1?' edit':' edits')+' to draft';
      status([edits.length ? 'Click a pair to compare.' : 'No edits to add.', partial ? partial+' closest fit' : '',
        skipped ? skipped+' kept' : ''].filter(Boolean).join(' · '),!!partial);
    } catch (error) {
      if (signal.aborted) {
        if (!input || !sample) input = undefined;
        status('Stopped. No edits added.');
      } else status(error instanceof Error ? error.message : String(error),true);
      clearFailed();
    } finally {
      task = undefined;
      buttons();
    }
  }
  function clearFailed() {
    results = [];
    proposal = undefined;
    if (view.open) draw();
  }
  function restart(next: Target[]) {
    rows = next.map(t=>({...t})).sort(byCue);
    frames.clear();
    clear();
    draw();
    get('note').textContent = (next===selected && selection.length>4 ? 'Showing the first four selected cues. ' : '')+
      'Timeline stills only · No live inputs or external media · Screen estimates only · Music features may include estimates';
    void work('preview');
  }
  btn('selected').onclick = () => restart(selected);
  if (moments.length) btn('moments').onclick = () => restart(moments);
  btn('add').onclick = () => {
    const last = rows.at(-1)!.n;
    const available = base.cues.map((_,i)=>i+1).filter(n=>!rows.some(t=>t.n===n));
    restart([...rows,targetFor(base,available.find(n=>n>last) ?? available[0])]);
  };
  lens.onchange = () => { resetSecond(); restart(rows); };
  second.onchange = () => restart(rows);
  if (ai) btn('ai').onclick = () => void work('ai');
  btn('run').onclick = () => void work('fit');
  btn('stop').onclick = () => task?.abort();
  btn('stage').onclick = () => {
    try { proposal?.stage(); view.close(); }
    catch (error) { clearFailed(); status((error as Error).message,true); }
  };
  btn('close').onclick = () => view.close();
  view.onkeydown = e => e.stopPropagation();
  view.onclose = () => {
    task?.abort();
    renderer.dispose();
    frames.clear();
    view.remove();
  };
  document.body.append(view);
  view.showModal();
  restart(selected);
}
