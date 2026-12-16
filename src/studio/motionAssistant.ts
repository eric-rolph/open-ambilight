import { type Show, type Layer } from './model';
import { type Parameter, axes, parameters } from './figures';
import { atBeat, unit } from './motionEdit';
import { sampleFocusPath } from './focusPath';
import { motionPolicy } from './motionPlan';
import { icon } from './ui';
import './motionAssistant.css';

export const motionControls = (launcher: boolean) => `
  <details id="sa-motion">
   <summary>${icon('Activity',15)} Motion &amp; focus <small></small></summary>
   <div id="sm-empty"></div>
   <div id="sm-body">
    <label>Layer<select id="sm-layer"></select></label>
    <div class="sm-pair"><label>Track<select id="sm-track"></select></label>
      <label>Control<select id="sm-field"></select></label></div>
    <button type="button" id="sm-graph" aria-label="Pick the nearest mark. Use left and right arrows for adjacent marks."></button>
    <div class="sm-pair"><label><span id="sm-kind">Key</span><select id="sm-key"></select></label>
      <label><span id="sm-unit">Value</span><input id="sm-value" type="number" step="any"><select id="sm-choice"></select></label></div>
    <div class="sa-actions"><button type="button" class="box" id="sm-preview">Preview edit</button>
      <button type="button" id="sm-undo">Undo draft</button><button type="button" id="sm-review">Review</button></div>
    ${launcher ? '<label>Direct this track<input id="sm-prompt" maxlength="110" type="text"></label><div class="sa-actions"><button type="button" id="sm-ai" class="box">Draft with AI</button></div>' : ''}
    <div role="status" id="sm-status"></div>
   </div>
  </details>`;

type Address = { cue: number; layer: number; track: 'path'|'phrase' };
type State = { show: Show; cue: number; layer: number; draft: boolean; pending: boolean; multi: boolean };
type Host = {
  state(): State;
  seek(cue: number, age: number): void;
  preview(address: Address, command: string, ai: boolean): Promise<string | undefined>;
  cancel(): void;
  undo(): void;
  review(): void;
};
const fmt = (v: number) => String(+v.toFixed(6));
const motionFields = Object.fromEntries(axes.map(k => [k, parameters[k][0]]));
const focusFields = { x:'Across', y:'Height', depth:'Upstage' };
const whole = ['duration','playback','transform'];
const ease = { smooth:'Smooth',linear:'Linear',hold:'Hold' };
const play = { loop:'Loop',once:'Once' };
const transforms = { mirror:'Mirror',reverse:'Reverse','widen 15%':'Widen 15%', 'narrow 15%':'Narrow 15%', 'fit cue':'Fit to cue' };
function options(select: HTMLSelectElement, items: Record<string,string>, selected: string) {
  select.replaceChildren(...Object.entries(items).map(([key,title])=>new Option(title,key)));
  select.value = selected;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}

export function setupMotion(root: HTMLDetailsElement, host: Host) {
  const get = <T extends HTMLElement>(name:string) => root.querySelector<T>('#sm-' + name)!;
  const select = (id:string) => get<HTMLSelectElement>(id);
  const layer = select('layer'), track = select('track'), lane = select('field'), key = select('key');
  const choice = select('choice'), input = get<HTMLInputElement>('value'), status = get('status');
  const graph = get<HTMLButtonElement>('graph'), submit = get<HTMLButtonElement>('preview');
  const ai = get<HTMLButtonElement>('ai'), prompt = get<HTMLInputElement>('prompt');
  let i = -1, selectedId = '', locked = false, times:number[] = [], span = 1;
  let state: State, l: Layer, promptTarget = '';
  const path = () => track.value === 'path';
  function message(value: string, failed = false) {
    status.textContent = value;
    status.classList.toggle('sa-failed', failed);
  }
  function address() {
    return { cue: i, layer: Number(layer.value), track: path() ? 'path' as const : 'phrase' as const };
  }
  function refresh() {
    state = host.state();
    const c = state.show.cues[state.cue];
    const layers = c?.layers.flatMap((row,j) => row.choreography || row.focusPath?.active ? [j] : []) ?? [];
    const empty = state.pending ? 'Preview your editable steps first.' : state.multi ?
      'Select one cue on the ribbon to edit its motion.' : !layers.length ?
      'This cue has no active path or motion phrase. Pick another cue or create one in Design.' : '';
    root.querySelector('small')!.textContent = state.multi ? 'Select one cue' : 'Cue ' + (state.cue + 1);
    get('empty').textContent = empty;
    get('empty').hidden = !empty;
    get('body').hidden = !!empty;
    if (empty) return;
    const j = i === state.cue ? layers.find(n => c.layers[n].id === selectedId) : undefined;
    if (j === undefined) { key.selectedIndex = 0; track.selectedIndex = -1; lane.selectedIndex = -1; }
    i = state.cue;
    options(layer, Object.fromEntries(layers.map(n => [n, (n+1)+' · '+c.layers[n].name])), String(j ?? state.layer));
    get('undo').hidden = get('review').hidden = !state.draft;
    changeLayer();
  }
  function changeLayer() {
    l = state.show.cues[i].layers[Number(layer.value)];
    selectedId = l.id;
    const tracks: Record<string,string> = {};
    if (l.focusPath?.active) tracks.path = 'Focus path';
    if (l.choreography) tracks.phrase = 'Motion phrase';
    options(track, tracks, track.value);
    changeTrack();
  }
  function changeTrack() {
    const focus = path();
    const fields = focus ? {...focusFields, at:'Mark time',ease:'Curve',duration:'Duration',transform:'Whole path'} :
      {...motionFields, at:'Key beat', ease:'Easing', duration:'Duration', playback:'Playback'};
    options(lane,fields,lane.value);
    span = focus ? l.focusPath!.keys.at(-1)!.time : l.choreography!.beats;
    times = focus ? l.focusPath!.keys.map(k=>k.time) : l.choreography!.keys.map(k=>k.at);
    get('kind').textContent = focus ? 'Mark' : 'Key';
    options(key,Object.fromEntries(times.map((t,n)=>[n,(n+1)+' · '+fmt(t)+(focus ? ' s' : ' beats')])),key.value);
    if (prompt) {
      const target = JSON.stringify([state.show.cues[i].id, selectedId, track.value]);
      if (promptTarget && promptTarget !== target) prompt.value = '';
      promptTarget = target;
      prompt.placeholder = focus ? 'A little wider' : 'Key 2 level softer';
    }
    draw();
  }
  function seek() {
    host.cancel();
    const pace = path() || ['level','iris','frost'].includes(lane.value) ? 1 :
      (state.show.cues[i].arc?.motion ?? 100)/100;
    host.seek(i, times[+key.value] * (path() ? 1 : 60 / state.show.bpm / (pace || 1)));
  }
  function draw() {
    const focus = path(), k = +key.value, field = lane.value;
    const {venue:v, cues} = state.show;
    locked = motionPolicy(cues[i],l)[address().track] || !l.enabled || !l.level;
    const full = whole.includes(field);
    const axis = focus ? (Object.hasOwn(focusFields,field) ? field : 'x') as keyof typeof focusFields :
      (Object.hasOwn(parameters,field) ? field : 'level') as Parameter;
    const a = axis as Parameter, d = axis as keyof typeof focusFields;
    const scale = focus ? ({x:v.width,y:v.height,depth:v.depth})[d] : unit(a);
    const sample = (t:number) => {
      if (!focus) return atBeat(l,l.choreography!,t)[a] * scale;
      const point = sampleFocusPath(l.focusPath!,t);
      return (d === 'y' ? 1-point.y : point[d]) * scale;
    };
    const fixed = field==='at' && (k===0 || k===times.length-1) || field==='ease' && k===times.length-1;
    const menu = field==='ease' ? ease : field==='playback' ? play : field==='transform' ? transforms : undefined;
    key.disabled = full;
    input.hidden = !!menu; choice.hidden = !menu;
    input.disabled = choice.disabled = submit.disabled = locked || fixed;
    if (ai) ai.disabled = prompt.disabled = locked;
    if (menu) {
      options(choice, menu, field==='ease' ? (focus ? l.focusPath!.keys[k].curve : l.choreography!.keys[k].ease) :
        field==='playback' ? l.choreography!.loop ? 'loop' : 'once' : 'mirror');
    } else input.value = fmt(field==='at' ? times[k] : field==='duration' ? span : sample(times[k]));
    const suffix = field==='duration'||field==='at' ? focus ? 'seconds' : 'beats' :
      focus ? 'm' : scale===100 ? '%' : '°';
    get('unit').textContent = menu ? 'Setting' : 'Value · '+suffix;
    const values = times.map(sample), min = Math.min(...values), max = Math.max(...values);
    const pad = Math.max(.08 * (max - min), focus ? .05 : scale === 100 ? 2 : .5);
    const lo = Math.max(focus ? 0 : parameters[a][1]*scale, min-pad);
    const hi = Math.min(focus ? scale : parameters[a][2]*scale, max+pad);
    const units = focus ? ' m' : scale===100 ? '%' : '°';
    const range = min===max ? 'Constant' : +min.toFixed(2)+'–'+(+max.toFixed(2))+units;
    const x = (t:number) => 8 + 304*t/span;
    const y = (t:number) => 78 - 68*(sample(t)-lo)/(hi-lo);
    const line = Array.from({length:161},(_,n)=>span*n/160).concat(times).sort((a,b)=>a-b)
      .map(t=>x(t).toFixed(2)+','+y(t).toFixed(2)).join(' ');
    const title = (focus ? focusFields[d] : parameters[a][0]) + ' · ' + fmt(sample(times[k])) + (focus?' m':scale===100?'%':'°');
    graph.setAttribute('aria-label', title + '. ' + range + '. Use left and right arrows to select points.');
    graph.innerHTML = `<svg viewBox="0 0 320 88" aria-hidden="true">
      ${[0,.25,.5,.75,1].map(n=>'<path d="M'+x(span*n)+' 0v88" stroke="#2f3447"/>').join('')}
      <polygon points="8,88 ${line} 312,88" fill="#786bfc26"/>
      <polyline points="${line}" fill="none" stroke="#b395ff" stroke-width="1.8"/>
      ${times.map((t,n)=>'<circle cx="'+x(t)+'" cy="'+y(t)+'" r="3" fill="'+(n===k?'#78fae3':'#cec5fa')+'"/>').join('')}
      <path d="M${x(times[k])} 0v88" stroke="#78fae3" opacity=".6"/>
      <circle cx="${x(times[k])}" cy="${y(times[k])}" r="6" fill="none" stroke="#78fae3"/>
    </svg><span>${title}</span><span>${range} · ${fmt(span)} ${focus ? 's':'beats'}</span>`;
    message(locked ? 'Protected or inactive. Check Sources and layer level in Design.' :
      fixed ? field === 'ease' ? 'The last point has no outgoing segment.' :
        'Choose an interior point to change timing, or use Duration.' : '');
  }
  function command() {
    const field = lane.value, n = +key.value + 1;
    if (!input.hidden && (!input.value || !Number.isFinite(input.valueAsNumber))) throw Error('Enter a number.');
    const value = input.valueAsNumber;
    if (field==='duration') return 'over '+value+(path()?' seconds':' beats');
    if (whole.includes(field)) return choice.value;
    if (!path()) return 'key '+n+' '+field+' '+(field==='ease' ? choice.value :
      value + (field==='at'||field==='zoom'||field==='hue'?'':'%'));
    const mark = 'mark '+n+' ';
    if (field==='ease') return mark+choice.value;
    if (field==='at') return mark+'at '+value+' seconds';
    const v=state.show.venue, p=l.focusPath!.keys[n-1];
    const diff=value-({ x:p.x*v.width, y:(1-p.y)*v.height, depth:p.depth*v.depth })[field as keyof typeof focusFields];
    const metres = Math.abs(diff).toFixed(10).replace(/\.?0+$/, '');
    return mark+({ x:diff<0?'left':'right', y:diff<0?'lower':'raise', depth:diff<0?'downstage':'upstage' })[field as keyof typeof focusFields]+' '+metres+' m';
  }
  async function preview(useAI:boolean) {
    try {
      let text = useAI ? prompt.value.trim() : command();
      if (!text) throw Error('Describe the change for the selected track.');
      if (useAI) {
        const selected = +key.value + 1;
        if (path()) {
          if (/^(?:left|right|upstage|downstage|raise|lower|at)\s|^(?:linear|hold|smooth)$/i.test(text))
            text = 'mark ' + selected + ' ' + text;
        } else {
          if (/^(?:softer|dimmer|punchier|brighter|punchy)$/i.test(text)) text = 'level ' + text;
          if (/^(?:at|level|zoom|iris|frost|travel|phase|spread|hue|ease)\s/i.test(text))
            text = 'key ' + selected + ' ' + text;
        }
        message('Drafting…');
      }
      const result = await host.preview(address(), text, useAI);
      if (!result) return;
      if (useAI) prompt.value = '';
      const point = /^(?:key|mark) (\d+) (\w+)/.exec(result);
      if (point) {
        key.selectedIndex = +point[1] - 1;
        const axis: Record<string, string> = { left:'x', right:'x', raise:'y', lower:'y', upstage:'depth',
          downstage:'depth', linear:'ease', smooth:'ease', hold:'ease' };
        lane.value = axis[point[2]] ?? point[2];
        draw();
      }
      message('Draft · ' + result);
    } catch(e) { message(e instanceof Error ? e.message : 'Check this edit.',true); }
  }
  root.ontoggle = () => { if(root.open) {refresh(); root.scrollIntoView({block:'start'});} else host.cancel(); };
  layer.onchange = () => {host.cancel(); key.selectedIndex=0; track.selectedIndex=-1; changeLayer(); seek();};
  track.onchange = () => {host.cancel(); key.selectedIndex=0; lane.selectedIndex=-1; changeTrack();seek();};
  key.onchange = lane.onchange = () => {draw();seek();};
  input.oninput = choice.onchange = () => {host.cancel();message('');};
  if (ai) {
    prompt.oninput=()=>{host.cancel();message('');};
    ai.onclick=()=>preview(true);
    prompt.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();ai.click();}};
  }
  submit.onclick = () => preview(false);
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit.click();}};
  graph.onclick = e => {
    if (!e.detail || !times.length) return;
    const rect=graph.getBoundingClientRect();
    const t=((e.clientX-rect.left)/rect.width*320-8)*span/304;
    key.selectedIndex=times.reduce((a,b,n)=>Math.abs(t-b)<Math.abs(t-times[a])?n:a,0);
    draw();seek();
  };
  graph.onkeydown=e=>{
    if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    key.selectedIndex=Math.max(0,Math.min(times.length-1,key.selectedIndex+(e.key==='ArrowRight'?1:-1)));
    draw();seek();
  };
  get('undo').onclick = host.undo;
  get('review').onclick = host.review;
  return { refresh() { if(root.open) refresh(); else root.querySelector('small')!.textContent='Cue '+(host.state().cue+1); } };
}
