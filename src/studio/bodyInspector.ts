import { dialog, esc, icon, download } from './ui';
import { EquipmentPreview } from './equipmentPreview';
import { articulate, extents } from './equipmentPose';
import { poseReport, posedBody } from './bodyExport';
import { equipment, type EquipmentBody } from './equipment';
import { fixtureNumbers, type Show } from './model';
import type { BodyLink } from './equipmentCatalog';
import './bodyInspector.css';

type View = Parameters<EquipmentPreview['draw']>[1];
type Choice = {
  title: string;
  source: string;
  count: number;
  targets?: number[];
  mode: string;
  body?: EquipmentBody;
  file?: File;
};
type Pick = Choice | BodyLink;
const error = (e: unknown) => (e instanceof Error ? e.message : 'Unable to preview this model.');
const nice = (n: number) => Math.round(n * 1000).toLocaleString('en-US');
const initial = (): View => ({
  pan: 0,
  tilt: 42,
  yaw: 30,
  elevation: -22,
  zoom: 1,
  focus: 'all',
  light: true,
  explode: 0,
});
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const title = (s: string) => s.replace(/^OA [a-f0-9]{8} /i, '');
function control(key: string, label: string, a: number, b: number) {
  return `<label><span>${label}</span><input type="range" min="${a}" max="${b}" id="bi-${key}"><output id="bi-val-${key}"></output></label>`;
}

export type PoseDesk = { show: Show; cue: number; send: (command: string) => void };
export function inspectBodies(entries: Pick[] | File, start = 0, desk?: PoseDesk) {
  if (dialog.querySelector('#bi')) return;
  const host = dialog.querySelector('section')!;
  const previous = document.activeElement as HTMLElement;
  const bar = dialog.querySelector('h2')!;
  const oldTitle = bar.textContent,
    oldTop = dialog.scrollTop;
  bar.textContent = 'Fixture inspector';
  const siblings = Array.from(host.children) as HTMLElement[];
  const shown = siblings.filter((x) => !x.hidden);
  shown.forEach((x) => (x.hidden = true));
  const root = document.createElement('div');
  root.id = 'bi';
  host.append(root);
  dialog.classList.add('body-inspector');
  dialog.scrollTop = 0;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#bi-' + id)!;
  const btn = (key: string) => el<HTMLButtonElement>(key);
  const input = (key: string) => el<HTMLInputElement>(key);
  root.innerHTML = `<div class="bi-top"><button id="bi-back">${icon('ArrowLeft', 15)} Back</button>
    <select aria-label="Fixture mode" id="bi-mode"></select>
    <button class="box" id="bi-open">${icon('FolderOpen', 15)} Open GDTF</button><input id="bi-file" type="file" accept=".gdtf" hidden></div>
    <div id="bi-alert" role="status" hidden></div>
    <div class="bi-cols" id="bi-cols" hidden><div class="bi-left">
    <div id="bi-stage"><canvas id="bi-canvas" role="img" aria-label="Fixture model. Drag to orbit, arrow keys to turn, scroll to zoom." tabindex="0"></canvas>
      <div id="bi-axis"><span></span><small></small></div>
      <div class="bi-view"><button data-view="iso" aria-label="Three quarter view">${icon('Orbit', 14)} Orbit</button>
        <button data-view="front">Front</button><button data-view="side">Side</button><button data-view="top">Top</button></div>
      <div class="bi-light"><button id="bi-light" aria-label="Lens light" title="Toggle lens light">${icon('Lightbulb', 16)}</button>
       <button id="bi-reset" aria-label="Reset inspection" title="Reset view and pose">${icon('RotateCcw', 15)}</button></div>
    </div>
    <div class="bi-pose">${control('pan', 'Pan', -180, 180)}${control('tilt', 'Tilt', -135, 135)}${control('spread', 'Separate', 0, 100)}
    <div class="bi-actions"><button class="box" id="bi-home">Rest pose</button><button id="bi-run" class="box">${icon('Play', 13)} Test motion</button></div></div>
    </div><div class="bi-info">
      <h3 id="bi-name"></h3><p id="bi-source"></p>
      <div class="bi-measure"><div>Posed size <small>mm</small></div><strong id="bi-size"></strong><small>Width × depth × height</small></div>
      <div class="bi-parts"><b>Assembly</b><div id="bi-parts"></div></div>
      <div id="bi-list"></div><p id="bi-beams"></p><details id="bi-warnings"><summary>Model notes</summary><div></div></details>
      <div id="bi-desk" hidden>
        <b>Cue focus</b>
        <select id="bi-target" aria-label="Focus fixtures"></select>
        <select id="bi-cue" aria-label="Focus cue"></select>
        <button id="bi-assist" class="box">${icon('Sparkles', 14)} Edit in Assistant</button>
        <small id="bi-advice"></small>
      </div>
    </div></div>
    <div class="bi-foot"><p>Preview only. Export includes the current pose. Separation and lens light are inspection aids.</p>
    <button id="bi-report" class="box" disabled>${icon('FileText', 14)} JSON</button>
    <button id="bi-glb" class="primary" disabled>${icon('Download', 15)} Save posed GLB</button></div>`;
  const canvas = el<HTMLCanvasElement>('canvas');
  let view = initial(),
    body: EquipmentBody | undefined;
  let choices: Choice[] = [],
    preview: EquipmentPreview | undefined;
  let anim = 0,
    frame = 0,
    worker: Worker | undefined,
    timeout = 0;
  const alert = (s = '') => {
    el('alert').textContent = s;
    el('alert').hidden = !s;
  };
  const stop = () => {
    cancelAnimationFrame(anim);
    anim = 0;
    btn('run').innerHTML = icon('Play', 13) + ' Test motion';
    btn('run').setAttribute('aria-pressed', 'false');
  };
  function draw() {
    if (!root.isConnected || !body) return;
    try {
      preview ??= new EquipmentPreview(canvas);
      preview.draw(body, view);
    } catch (e) {
      stop();
      alert(error(e));
    }
  }
  function queue() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }
  const resize = new ResizeObserver(queue);
  resize.observe(canvas);
  const close = () => {
    resize.disconnect();
    stop();
    cancelAnimationFrame(frame);
    worker?.terminate();
    worker = undefined;
    clearTimeout(timeout);
    preview?.destroy();
    preview = undefined;
    if (root.isConnected) {
      root.remove();
      bar.textContent = oldTitle;
      dialog.classList.remove('body-inspector');
      shown.forEach((x) => (x.hidden = false));
      previous?.focus({ preventScroll: true });
      dialog.scrollTop = oldTop;
    }
    dialog.removeEventListener('close', close);
    dialog.removeEventListener('cancel', cancel);
    monitor.disconnect();
  };
  const cancel = (e: Event) => {
    e.preventDefault();
    close();
  };
  const monitor = new MutationObserver(() => {
    if (!root.isConnected) close();
  });
  monitor.observe(dialog, { childList: true, subtree: false });
  dialog.addEventListener('close', close, { once: true });
  dialog.addEventListener('cancel', cancel);
  btn('back').onclick = close;
  if (desk) {
    input('cue').innerHTML = desk.show.cues
      .map((cue, i) => `<option value="${i + 1}">Cue ${i + 1} · ${esc(cue.name)}</option>`)
      .join('');
    input('cue').value = String(desk.cue + 1);
  }
  btn('assist').onclick = () => {
    if (!body || !desk || el('desk').hidden || !input('target').value || !input('cue').value) return;
    stop();
    sync();
    if (btn('assist').disabled) return;
    const step = `cue ${input('cue').value} focus fixtures ${input('target').value} pan ${input('pan').value} tilt ${input('tilt').value}`;
    close();
    desk.send(step);
  };
  let previousRead = 0;
  function sync() {
    if (!body) return;
    const values = { pan: view.pan, tilt: view.tilt, spread: view.explode * 100 };
    for (const [k, n] of Object.entries(values)) {
      const slider = input(k);
      slider.value = String(Math.round(n));
      slider.style.setProperty(
        '--pct',
        ((+slider.value - +slider.min) * 100) / (+slider.max - +slider.min) + '%',
      );
      el('val-' + k).textContent = Math.round(n) + (k === 'spread' ? '%' : '°');
    }
    if (!el('desk').hidden) {
      const outside = Math.abs(+input('tilt').value) > 90;
      if (btn('assist').disabled !== outside || !el('advice').textContent) {
        btn('assist').disabled = outside;
        el('advice').textContent = outside
          ? 'Bring tilt within ±90° to draft a cue.'
          : 'Draft base angles only. Movement and tracking still apply.';
      }
    }
    const now = performance.now();
    if (!anim || now - previousRead > 160) {
      previousRead = now;
      const { size } = extents(body, articulate(body, view.pan, -view.tilt));
      el('size').textContent = size.map(nice).join(' × ');
    }
    for (const focus of root.querySelectorAll<HTMLElement>('[data-part]'))
      focus.setAttribute('aria-pressed', String(focus.dataset.part === view.focus));
    btn('light').setAttribute('aria-pressed', String(view.light));
    queue();
  }
  function reset() {
    stop();
    view = initial();
    if (!body?.tilt) view.tilt = 0;
    if (!body?.pan && !body?.tilt) view.zoom = 0.94;
    sync();
  }
  function show(c: Choice, b: EquipmentBody) {
    alert();
    body = b;
    el('cols').hidden = false;
    el('name').textContent = title(b.name);
    el('desk').hidden = true;
    if (desk && b.pan && b.tilt && c.targets?.length) {
      const fixtures = desk.show.fixtures;
      const rows = c.targets.filter((i) => {
        if (!fixtures[i]?.enabled) return false;
        const { controls } = equipment(fixtures[i]);
        return controls.pan && controls.tilt;
      });
      if (rows.length) {
        const numbers = fixtureNumbers(
          rows.map((i) => fixtures[i].id),
          fixtures,
        );
        input('target').innerHTML =
          rows.map((i) => `<option value="${i + 1}">${i + 1} · ${esc(fixtures[i].name)}</option>`).join('') +
          (rows.length > 1 && numbers.length <= 512
            ? `<option value="${numbers}">All ${rows.length} enabled in this mode</option>`
            : '');
        el('desk').hidden = false;
      }
    }
    el('source').textContent =
      b.mode + (c.count ? ' · ' + c.count + (c.count === 1 ? ' fixture' : ' fixtures') : '');
    el('source').title = c.source;
    const formats = [
      ...new Set(b.parts.map((p) => (p.source === 'primitive' ? 'Primitive' : p.source.toUpperCase()))),
    ].join(' + ');
    el('axis').querySelector('span')!.textContent = formats || 'Optics';
    el('axis').querySelector('small')!.textContent =
      b.parts.reduce((n, p) => n + p.indices.length / 3, 0).toLocaleString('en-US') + ' triangles';
    const parts = (
      [
        ['all', 'All'],
        ['fixed', 'Base'],
        ['pan', 'Pan'],
        ['tilt', 'Tilt'],
        ['light', 'Optics'],
      ] as const
    ).filter(([k]) => k === 'all' || (k === 'light' ? b.beams.length : b.parts.some((p) => p.joint === k)));
    el('parts').innerHTML = parts.map(([k, label]) => `<button data-part="${k}">${label}</button>`).join('');
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-part]'))
      button.onclick = () => {
        view.focus = button.dataset.part as View['focus'];
        sync();
      };
    const groups = new Map<string, number>();
    for (const p of b.parts) {
      const k = p.joint + ' · ' + p.name.split(' / ').at(-1);
      groups.set(k, (groups.get(k) ?? 0) + 1);
    }
    el('list').innerHTML = Array.from(groups)
      .slice(0, 64)
      .map(
        ([k, n]) =>
          `<div><small>${esc(k.split(' · ')[0])}</small><span>${esc(k.slice(k.indexOf(' · ') + 3))}</span>${n > 1 ? ' × ' + n : ''}</div>`,
      )
      .join('');
    const beams = b.beams.filter((a) => !a.glow),
      mapped = b.beams.filter((a) => a.cell).length;
    const assignments = new Map<number, Set<number>>();
    for (const { dmxBreak, cell } of b.beams) if (dmxBreak && cell) {
      if (!assignments.has(dmxBreak)) assignments.set(dmxBreak, new Set());
      assignments.get(dmxBreak)!.add(cell);
    }
    el('beams').textContent = [
      beams.length ? beams.length + (beams.length === 1 ? ' beam' : ' beams') : '',
      b.beams.length > beams.length ? b.beams.length - beams.length + ' luminous surfaces' : '',
      assignments.size
        ? [...assignments].sort(([a], [b]) => a - b)
          .map(([n, cells]) => 'Break ' + n + ' · ' + cells.size + (cells.size === 1 ? ' cell' : ' cells'))
          .join(' / ')
        : mapped ? mapped + ' mapped emitters' : '',
      beams[0]?.radius ? 'Ø ' + nice(2 * beams[0].radius) + ' mm' : '',
      beams[0]?.angle ? +beams[0].angle.toFixed(2) + '°' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const notes = [
      c.source,
      ...b.warnings,
      'Geometry is for visualization. Verify scale, pivot offsets and travel on the installed model.',
    ];
    el('warnings').querySelector('div')!.innerHTML = notes.map((x) => '<p>' + esc(x) + '</p>').join('');
    input('pan').disabled = !b.pan;
    input('tilt').disabled = !b.tilt;
    input('spread').disabled = !b.pan && !b.tilt;
    btn('light').disabled = !b.beams.length;
    btn('run').disabled = btn('home').disabled = !b.pan && !b.tilt;
    btn('report').disabled = false;
    btn('glb').disabled = !b.parts.length;
    reset();
  }
  function read(file: File, mode?: string) {
    stop();
    worker?.terminate();
    clearTimeout(timeout);
    body = undefined;
    el('cols').hidden = true;
    btn('report').disabled = btn('glb').disabled = true;
    alert('Reading fixture geometry…');
    const task = (worker = new Worker(new URL('./bodyFile.worker.ts', import.meta.url), { type: 'module' }));
    const done = () => {
      clearTimeout(timeout);
      task.terminate();
      worker = undefined;
    };
    timeout = window.setTimeout(() => {
      done();
      alert('Fixture read timed out. Choose a smaller file.');
    }, 30000);
    task.onerror = () => {
      done();
      alert('Could not read the fixture. Choose a GDTF with embedded geometry.');
    };
    task.onmessage = ({ data }) => {
      if (worker !== task) return;
      done();
      if (data.error) alert(data.error);
      else if (data.modes)
        load(
          data.modes.map((m: string) => ({ title: file.name, source: file.name, mode: m, count: 0, file })),
          0,
        );
      else show(choices[+input('mode').value], data.body);
    };
    task.postMessage({ file, mode });
  }
  function pick() {
    const c = choices[+input('mode').value];
    if (!c) return;
    worker?.terminate();
    clearTimeout(timeout);
    worker = undefined;
    if (c.body) show(c, c.body);
    else read(c.file!, c.mode);
  }
  function load(items: Choice[], index: number) {
    choices = items;
    input('mode').innerHTML = items
      .map(
        (c, i) =>
          `<option value="${i}">${esc(title(c.title))}${key(c.mode) && key(c.title).endsWith(key(c.mode)) ? '' : ' · ' + esc(c.mode)}${c.count ? '  (' + c.count + ')' : ''}</option>`,
      )
      .join('');
    input('mode').value = String(index);
    if (items.length) pick();
    else alert('No modes found. Choose a GDTF with a DMX mode.');
  }
  input('mode').onchange = pick;
  btn('open').onclick = () => input('file').click();
  input('file').onchange = () => {
    const file = input('file').files?.[0];
    if (file) {
      read(file);
      input('file').value = '';
    }
  };
  for (const k of ['pan', 'tilt', 'spread'])
    input(k).oninput = () => {
      stop();
      if (k === 'spread') view.explode = +input(k).value / 100;
      else if (k === 'pan') view.pan = +input(k).value;
      else view.tilt = +input(k).value;
      sync();
    };
  btn('light').onclick = () => {
    view.light = !view.light;
    sync();
  };
  btn('home').onclick = () => {
    stop();
    view.tilt = view.pan = view.explode = 0;
    sync();
  };
  btn('reset').onclick = reset;
  btn('run').onclick = () => {
    if (anim) {
      stop();
      sync();
      return;
    }
    const start = performance.now(),
      pan = view.pan,
      tilt = view.tilt;
    const tick = (t: number) => {
      const a = (t - start) * 0.0012;
      if (body?.pan) view.pan = pan * Math.cos(a) + Math.sin(a) * (120 - Math.min(120, Math.abs(pan)));
      if (body?.tilt)
        view.tilt = tilt * Math.cos(1.5 * a) + Math.sin(a * 1.5) * Math.min(58, 135 - Math.abs(tilt));
      anim = requestAnimationFrame(tick);
      sync();
    };
    btn('run').innerHTML = icon('Pause', 13) + ' Pause';
    btn('run').setAttribute('aria-pressed', 'true');
    anim = requestAnimationFrame(tick);
  };
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-view]'))
    b.onclick = () => {
      [view.yaw, view.elevation] =
        b.dataset.view === 'front'
          ? [0, 0]
          : b.dataset.view === 'side'
            ? [90, 0]
            : b.dataset.view === 'top'
              ? [0, 89.9]
              : [30, -22];
      queue();
    };
  const orbit = (x: number, y: number) => {
    view.yaw += x;
    view.elevation = Math.max(-89.9, Math.min(89.9, view.elevation + y));
    queue();
  };
  const zoom = (n: number) => {
    view.zoom = Math.max(0.3, Math.min(4, view.zoom * n));
    queue();
  };
  let px = 0,
    py = 0;
  canvas.onpointerdown = (e) => {
    px = e.clientX;
    py = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({ preventScroll: true });
  };
  canvas.onpointermove = (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    orbit((px - e.clientX) * 0.52, (e.clientY - py) * 0.52);
    px = e.clientX;
    py = e.clientY;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-e.deltaY * 0.001));
  };
  canvas.onkeydown = (e) => {
    const steps: Record<string, () => void> = {
      ArrowUp: () => orbit(0, 5),
      ArrowDown: () => orbit(0, -5),
      ArrowLeft: () => orbit(-5, 0),
      ArrowRight: () => orbit(5, 0),
      '+': () => zoom(1.1),
      '-': () => zoom(1 / 1.1),
      Home: reset,
    };
    if (Object.hasOwn(steps, e.key)) {
      e.preventDefault();
      steps[e.key]();
    }
  };
  function save(format: 'glb' | 'json') {
    if (!body) return;
    stop();
    sync();
    const name = body.name.replace(/[^a-z0-9 ._-]/gi, '-') + ' - pose.' + format;
    try {
      if (format === 'glb') download(name, posedBody(body, view.pan, view.tilt), 'model/gltf-binary');
      else download(name, JSON.stringify(poseReport(body, view.pan, view.tilt), null, 2));
    } catch (e) {
      alert(error(e));
    }
  }
  btn('report').onclick = () => save('json');
  btn('glb').onclick = () => save('glb');
  input('mode').focus();
  if (entries instanceof File) read(entries);
  else
    load(
      entries.map((x) =>
        'rows' in x
          ? {
              body: x.body,
              source: x.source,
              title: x.body.name,
              mode: x.body.mode,
              count: x.rows.length,
              targets: x.rows,
            }
          : x,
      ),
      start,
    );
}
