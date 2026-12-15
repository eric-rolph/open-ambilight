import {
  bladeNames,
  frameArea,
  frameName,
  framePlanes,
  framePolygon,
  framePreset,
  framePresets,
  sameFrame,
  type Framing,
  type FramePreset,
} from './framing';
import { selectedHeads } from './beamInspector';
import { cameraAngles } from './gpu/camera';
import { dialog, esc, icon, pad } from './ui';
import { clamp, type Show } from './model';
import './framePanel.css';

export function aperture(f: Framing) {
  return framePolygon(f)
    .map((p) => (120 + p.x * 100).toFixed(2) + ',' + (120 + p.y * 100).toFixed(2))
    .join(' ');
}
export function frameIcon(f: Framing) {
  return `<svg viewBox="0 0 240 240" aria-hidden="true"><circle cx="120" cy="120" r="101" stroke="currentColor" stroke-width="6" opacity=".35" fill="none"/><polygon points="${aperture(f)}" fill="currentColor"/></svg>`;
}
const entries = Object.keys(framePresets) as FramePreset[];
const specs = [...bladeNames, 'Rotation'];
function controls(i: number) {
  const row = (n: string, key: string, min: number, max: number, unit: string) =>
    `<label><input type="range" min="${min}" max="${max}" step=".1" data-control="${key}" aria-label="${n} slider"><span><input type="number" min="${min}" max="${max}" step=".1" data-control="${key}" aria-label="${n}">${unit}</span></label>`;
  const name = specs[i];
  return `<div class="bf-row" data-row="${i}"><button type="button" data-zero="${i}" title="Reset ${name.toLowerCase()}" aria-label="Reset ${name.toLowerCase()}">${i < 4 ? ' <b>' + (i + 1) + '</b>' : icon('RotateCcw', 14)}${i === 4 ? 'Rotate' : name}</button>${i === 4 ? row('Frame rotation', 'rotation', -90, 90, '°') : row(name + ' cut', 'cut' + i, 0, 100, '%') + row(name + ' angle', 'angle' + i, -30, 30, '°')}</div>`;
}

function lens() {
  return `<svg id="bf-lens" viewBox="0 0 240 240" aria-label="Beam opening. Drag a numbered handle or use the sliders.">
 <defs>
 <radialGradient id="bf-light"><stop stop-color="#fffdf2"/><stop offset=".74" stop-color="#ffeecc"/><stop offset="1" stop-color="#e9be93"/></radialGradient>
 <pattern id="bf-grid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" stroke="#363a4d" fill="none" stroke-width=".55"/></pattern>
 </defs>
 <rect x="0" y="0" width="240" height="240" fill="url(#bf-grid)"/>
 <circle cx="120" cy="120" r="100" fill="#1c2030" fill-opacity=".7" stroke="#6f758c" stroke-dasharray="2 3"/>
 <polygon id="bf-shape" fill="url(#bf-light)"/>
 <path d="M120 11V229M11 120H229" stroke="#8a8da2" stroke-width=".75" opacity=".66" stroke-dasharray="3 3"/>
 <circle cx="120" cy="120" r="3" fill="none" stroke="#8a8da2"/>
 ${bladeNames
   .map(
     (name, i) => `<g data-blade="${i}">
 <path class="bf-line" stroke="currentColor" stroke-width="1.4"/>
 <path class="bf-hit" stroke="transparent" stroke-width="12"/>
 <g class="bf-knob"><circle r="14" fill="transparent"/><circle r="9" fill="#14202c" stroke="currentColor" stroke-width="1.25"/><text y="3.6" fill="currentColor" font-size="10" font-weight="650" text-anchor="middle">${i + 1}</text><title>Drag ${name.toLowerCase()} cut</title></g>
 </g>`,
   )
   .join('')}</svg>`;
}

export function openFraming(
  source: Show,
  index: number,
  layerIndex: number,
  fixture: number,
  at: number,
  save: (frame: Framing | undefined) => void,
) {
  const draft = structuredClone(source);
  const cue = draft.cues[index];
  const layer = cue.layers[layerIndex];
  const unit = draft.fixtures[fixture];
  const item = unit ?? layer;
  const targets = unit ? [unit] : selectedHeads(draft.fixtures, layer);
  if (!targets.length) throw Error('Select a layer with a moving head or spot.');
  const mapped = targets.filter((f) => f.personality?.channels.some((ch) => ch.role === 'shaperRot')).length;
  const native = targets.some((f) => f.personality?.channels.some(ch => ch.role === 'nativeMotor'));
  const original = item.framing;
  const fallback = (!unit && targets[0].framing) || framePreset('open');
  const mixed = !unit && targets.some((f) => !sameFrame(f.framing, targets[0].framing));
  const effective = () => item.framing ?? fallback;
  const coverage = mapped
    ? mapped + ' of ' + targets.length + ' heads mapped'
    : native ? 'Preview only · Use Tracking → Blades for native motors' : 'Preview only · no mapped blades';
  const home = unit ? 'Use mode' : 'Use rig';
  let comparison = false,
    running = false,
    age = 0,
    stamp = 0,
    highlight = -1;
  const end = draft.cues[index + 1]?.time ?? draft.duration;
  const span = Math.max(0.01, end - cue.time);
  if (at >= cue.time && at < end) age = at - cue.time;
  dialog.className = 'bf-dialog';
  dialog.setAttribute('aria-label', 'Beam framing');
  document.body.classList.add('bf-open');
  dialog.innerHTML = `<header class="bf-head">
  <h2>${icon('Spotlight', 21)} Beam framing</h2>
  <div class="bf-meta"><small>${unit ? 'Fixture' : 'Cue ' + pad(index + 1) + ' · ' + esc(cue.name)}</small><strong>${esc(item.name)} · ${targets.length} ${targets.length === 1 ? 'head' : 'heads'}</strong></div>
  <button id="bf-cancel">Cancel</button><button id="bf-save">${icon('Check', 16)} Apply</button>
 </header>
 <div class="bf-view"><span>Stage preview</span></div>
 <div class="bf-deck">
  <div class="bf-transport"><button id="bf-play"></button><input type="range" min="0" max="1" step=".001" value="0" aria-label="Cue position" id="bf-time"><output id="bf-seconds"></output>
  <select id="bf-camera" aria-label="Preview camera">${cameraAngles.map((a, i) => `<option value="${i}" ${i === 5 ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
  <button id="bf-compare" aria-pressed="false" title="Compare the original cue on stage">${icon('Eye', 15)} Original</button></div>
  <div class="bf-title"><h3>Shapes</h3><span class="bf-target">${esc(item.name)} · ${targets.length} ${targets.length === 1 ? 'head' : 'heads'}</span></div>
  <div class="bf-shapes">${entries.map((k) => `<button data-shape="${k}">${frameIcon(framePreset(k))}${framePresets[k]}</button>`).join('')}</div>
  <p class="bf-info">${coverage} ${mapped ? '· Check head orientation and mechanical limits.' : ''}</p>
 </div>
 <div class="bf-tools">
  <div class="bf-title"><h3 id="bf-name"></h3><output id="bf-area"></output><button id="bf-inherit">${home}</button><button id="bf-reset">${icon('RotateCcw', 13)} Reset</button></div>
  <div class="bf-board">${lens()}</div>
  <p class="bf-caption">Drag a numbered handle to cut the beam.</p>
  <div class="bf-labels"><span>Blade</span><span>Insertion</span><span>Angle</span></div>
  ${specs.map((_, i) => controls(i)).join('')}
  <p class="bf-info bf-mobile">${coverage}</p>
  <p class="bf-info" id="bf-note" role="status"></p>
 </div>`;
  const get = <T extends Element = HTMLElement>(name: string) => dialog.querySelector<T>('#bf-' + name)!;
  const time = get<HTMLInputElement>('time'),
    camera = get<HTMLSelectElement>('camera');
  const svg = get<SVGSVGElement>('lens');
  time.value = String(age / span);
  const inputs = Array.from(dialog.querySelectorAll<HTMLInputElement>('[data-control]'));
  const handles = Array.from(svg.querySelectorAll<SVGGElement>('[data-blade]'));
  const rows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-row]'));
  function activate(i: number) {
    highlight = i;
    rows.forEach((r, j) => r.classList.toggle('bf-hot', i === j));
    handles.forEach((g, j) => g.classList.toggle('bf-hot', i === j));
  }
  function track(el: HTMLInputElement) {
    const pct = (100 * (el.valueAsNumber - Number(el.min))) / (Number(el.max) - Number(el.min));
    el.style.setProperty('--pct', pct + '%');
  }
  function draw(skip?: HTMLInputElement) {
    const f = effective(),
      pts = framePolygon(f);
    const fraction = frameArea(f, pts);
    const name = frameName(f);
    get('shape').setAttribute('points', aperture(f));
    get('name').textContent = item.framing
      ? name
      : unit
        ? 'Mode · Open'
        : mixed
          ? 'Rig · Mixed'
          : 'Rig · ' + name;
    get('area').textContent = (fraction * 100).toFixed(1) + '% open';
    get('compare').setAttribute('aria-pressed', String(comparison));
    get('inherit').setAttribute('aria-pressed', String(!item.framing));
    track(time);
    get('play').innerHTML = icon(running ? 'Pause' : 'Play', 16);
    get('play').setAttribute('aria-label', running ? 'Pause preview' : 'Play preview');
    get<HTMLButtonElement>('reset').disabled = sameFrame(original, item.framing);
    get<HTMLButtonElement>('save').disabled = sameFrame(original, item.framing);
    const note = get('note');
    note.classList.toggle('bf-warn', fraction < 0.001);
    note.textContent =
      fraction < 0.001
        ? 'Blades closed. Open the cuts to restore light.'
        : comparison
          ? 'Stage shows the original. Adjust a blade to return to the draft.'
          : mixed && !item.framing
            ? 'Showing the first head. Editing sets one shape for all selected heads.'
            : unit
              ? 'Cue layers may override this fixture setting.'
              : layer.links?.beam
                ? 'Editing detaches this layer from its beam palette.'
                : 'Projected view · area before iris and frost. Positive angles turn clockwise.';
    for (const el of dialog.querySelectorAll<HTMLButtonElement>('[data-shape]'))
      el.setAttribute(
        'aria-pressed',
        String(!!item.framing && framePresets[el.dataset.shape as FramePreset] === name),
      );
    const planes = framePlanes(f);
    planes.forEach(({ x, y, limit }, i) => {
      const g = handles[i];
      const dx = 120 + 100 * x * limit,
        dy = 120 + 100 * y * limit;
      const r = Math.max(15, Math.sqrt(Math.max(0, 1 - limit * limit)) * 100);
      const d = `M${dx - y * r} ${dy + x * r} L${dx + y * r} ${dy - x * r}`;
      for (const p of g.querySelectorAll('path')) p.setAttribute('d', d);
      // Offset handles along the blade so opposite cuts meeting at centre stay draggable.
      const offset = Math.max(0, 1 - Math.abs(limit) * 3) * 17;
      g.querySelector('.bf-knob')!.setAttribute(
        'transform',
        `translate(${dx - y * offset} ${dy + x * offset})`,
      );
    });
    for (const el of inputs) {
      if (el === skip && el.type === 'number') continue;
      const key = el.dataset.control!,
        i = Number(key.slice(-1));
      el.value = String(
        +(key === 'rotation' ? f.rotation : key.startsWith('cut') ? 100 * f.cuts[i] : f.angles[i]).toFixed(2),
      );
      if (el.type === 'range') track(el);
    }
  }
  function edit(change: (f: Framing) => void, skip?: HTMLInputElement) {
    comparison = false;
    const f = structuredClone(effective());
    change(f);
    item.framing = f;
    draw(skip);
  }
  function set(frame?: Framing) {
    comparison = false;
    if (frame) item.framing = frame;
    else delete item.framing;
    activate(-1);
    draw();
  }
  for (const el of inputs) {
    const key = el.dataset.control!,
      i = key === 'rotation' ? 4 : Number(key.slice(-1));
    el.onfocus = () => activate(i);
    el.oninput = () => {
      if (!Number.isFinite(el.valueAsNumber)) return;
      const v = clamp(el.valueAsNumber, Number(el.min), Number(el.max));
      activate(i);
      edit((f) => {
        if (i === 4) f.rotation = v;
        else if (key.startsWith('cut')) f.cuts[i] = v / 100;
        else f.angles[i] = v;
      }, el);
    };
    el.onchange = () => draw();
    el.onblur = () => draw();
  }
  for (const el of dialog.querySelectorAll<HTMLButtonElement>('[data-shape]'))
    el.onclick = () => set(framePreset(el.dataset.shape as FramePreset));
  for (const el of dialog.querySelectorAll<HTMLButtonElement>('[data-zero]'))
    el.onclick = () => {
      const i = Number(el.dataset.zero);
      activate(i);
      edit((f) => {
        if (i === 4) f.rotation = 0;
        else f.cuts[i] = f.angles[i] = 0;
      });
    };
  get('reset').onclick = () => set(original);
  get('inherit').onclick = () => set();
  get('cancel').onclick = () => dialog.close();
  get('compare').onclick = () => {
    comparison = !comparison;
    draw();
  };
  get('play').onclick = () => {
    running = !running;
    stamp = performance.now();
    draw();
  };
  time.oninput = () => {
    age = time.valueAsNumber * span;
    running = false;
    draw();
  };
  get('save').onclick = () => {
    try {
      save(item.framing);
      dialog.close();
    } catch (e) {
      get('note').textContent = e instanceof Error ? e.message : String(e);
    }
  };
  const point = (e: PointerEvent) =>
    new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
  let drag: { id: number; i: number; point: DOMPoint; cut: number; x: number; y: number } | undefined;
  svg.onpointerdown = (e) => {
    const target = (e.target as Element).closest<SVGGElement>('[data-blade]');
    if (!target || drag || e.button !== 0) return;
    const i = Number(target.dataset.blade);
    const { x, y } = framePlanes(effective())[i];
    drag = { id: e.pointerId, i, point: point(e), cut: effective().cuts[i], x, y };
    svg.setPointerCapture(e.pointerId);
    activate(i);
    e.preventDefault();
  };
  svg.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { i, point: p, cut, x, y } = drag;
    const q = point(e);
    const n = clamp(cut - ((q.x - p.x) * x + (q.y - p.y) * y) / 200);
    edit((f) => (f.cuts[i] = Math.round(n * 1000) / 1000));
  };
  svg.onlostpointercapture = () => {
    drag = undefined;
    if (highlight !== -1) activate(-1);
  };
  dialog.addEventListener(
    'close',
    () => {
      document.body.classList.remove('bf-open');
    },
    { once: true },
  );
  draw();
  dialog.showModal();
  return (now: number) => {
    if (running) {
      age = (age + Math.max(0, now - stamp) / 1000) % span;
      stamp = now;
      time.value = String(age / span);
    }
    track(time);
    get('seconds').textContent = '+' + age.toFixed(1) + ' s';
    return {
      show: comparison ? source : draft,
      index,
      at: cue.time + age,
      fixture,
      camera: camera.value,
      running,
      balancedPreview: true,
    };
  };
}
