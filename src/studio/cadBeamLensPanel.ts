import { paceWidth } from './cadBeamPace';
import { lensWindow, type LensWindow } from './cadBeamLimits';
import { lensPace } from './cadBeamPacePanel';
import { solveWidthKeys, type WidthKey } from './cadBeamWidthFollow';
import type { BeamKey } from './cadBeamFollow';
import type { beamRig } from './cadBeam';
import type { Aim } from './heads';
import { PLAYER_RATE } from './playerPackage';

export const lensMarkup = `<section id="mi-beam-lens" hidden aria-label="Timed beam widths">
<div class="bm-legend"><strong>Beam diameter</strong><span id="mi-beam-width-span"></span></div>
<canvas id="mi-beam-width-curve" width="900" height="176" aria-label="Diameter targets by time. Drag vertically or edit a mark below."></canvas>
<div class="bm-legend"><span>GO</span><span>Drag a dot to resize</span><span id="mi-beam-width-end"></span></div>
<div class="bm-fields">
<label>Width mark<select id="mi-beam-width-key"></select></label>
<label>After GO (s)<input type="number" min="0" step="any" inputmode="decimal" id="mi-beam-width-time"></label>
<label>Diameter (m)<input type="number" min="0" step="any" inputmode="decimal" id="mi-beam-width-value"></label>
</div>
<div class="bm-actions">
<button type="button" class="box" id="mi-beam-width-locate">Show frame</button>
<button type="button" class="box" id="mi-beam-width-add">Insert width</button>
<button type="button" class="box" id="mi-beam-width-delete">Delete width</button>
<button type="button" class="box" id="mi-beam-width-static">Use opening zoom only</button></div>
<small id="mi-beam-width-note" role="status"></small>
<small id="mi-beam-window" role="status"></small>
</section>`;

type Rig = ReturnType<typeof beamRig>;
type Solution = ReturnType<typeof solveWidthKeys>;

// The lens has a separate clock. Changing a position must never resample
// an operator's diameter targets or round-trip them through display strings.
export function beamLens(root: HTMLElement, refresh: () => void, jump: (tick: number) => void) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#mi-beam-' + id)!;
  const btn = (id: string) => get<HTMLButtonElement>('width-' + id);
  const pick = get<HTMLSelectElement>('width-key'),
    time = get<HTMLInputElement>('width-time'),
    field = get<HTMLInputElement>('width-value'),
    size = get<HTMLInputElement>('diameter'),
    graph = get<HTMLCanvasElement>('width-curve'),
    note = get('width-note');
  let keys: WidthKey[] | undefined,
    index = 0,
    duration = 0,
    enabled = false;
  let cache: { rig: Rig; id: string; signature: string; result?: Solution; error?: string } | undefined;
  let bottom = 0,
    span = 1,
    drag: { id: number; y: number; value: number; scale: number } | undefined;
  const pace = lensPace(
    root,
    select,
    (values) => {
      keys = values.map((k) => ({ ...k }));
      fill();
      refresh();
    },
    refresh,
  );
  let range:
    | { solution: Solution; index: number; rate: number; value?: LensWindow; error?: string }
    | undefined;
  function label(k: WidthKey, i: number) {
    return `${i + 1} / ${keys!.length} · ${Number.isFinite(k.time) ? k.time.toFixed(3) + ' s' : 'Set time'}`;
  }
  function fill() {
    if (!keys) return;
    pick.replaceChildren(...keys.map((k, i) => new Option(label(k, i), String(i))));
    pick.selectedIndex = index;
    time.value = Number.isFinite(keys[index].time) ? String(keys[index].time) : '';
    field.value = Number.isFinite(keys[index].diameter) ? String(+keys[index].diameter.toFixed(5)) : '';
    size.value = Number.isFinite(keys[0].diameter) ? String(keys[0].diameter) : '';
  }
  function load(values?: readonly WidthKey[]) {
    pace.clear();
    cache = drag = undefined;
    keys = values?.map((k) => ({ ...k }));
    index = 0;
    get('limits').hidden = get('lens').hidden = !keys;
    if (!keys) pace.discard();
    get('size-fields').hidden = !!keys;
    fill();
  }
  function select(i: number) {
    if (!keys?.[i] || !enabled) return;
    index = i;
    fill();
    refresh();
  }
  pick.onchange = () => select(pick.selectedIndex);
  time.oninput = () => {
    if (!keys || !index || !enabled) return;
    pace.clear();
    keys[index].time = time.valueAsNumber;
    pick.options[index].text = label(keys[index], index);
    refresh();
  };
  field.oninput = () => {
    if (!keys || !enabled) return;
    pace.clear();
    keys[index].diameter = field.valueAsNumber;
    if (!index) size.value = field.value;
    refresh();
  };
  btn('locate').onclick = () => {
    if (keys && enabled)
      jump(
        Math.max(
          0,
          Math.min(
            Math.ceil((duration - 1e-9) * PLAYER_RATE) - 1,
            Math.round(keys[index].time * PLAYER_RATE),
          ),
        ),
      );
  };
  btn('static').onclick = () => {
    if (!enabled || !keys) return;
    load();
    refresh();
    size.focus();
  };
  btn('delete').onclick = () => {
    if (!keys || !enabled || !index || keys.length <= 2) return;
    pace.clear();
    keys.splice(index, 1);
    select(index - 1);
  };
  btn('add').onclick = () => {
    if (!keys || !enabled || btn('add').disabled) return;
    const i = Math.min(index, keys.length - 2);
    const a = keys[i],
      b = keys[i + 1];
    pace.clear();
    keys.splice(i + 1, 0, { time: (a.time + b.time) / 2, diameter: (a.diameter + b.diameter) / 2 });
    select(i + 1);
  };
  const px = (k: WidthKey) => 12 + ((graph.width - 24) * k.time) / duration;
  const py = (k: WidthKey) => graph.height * (1 - (k.diameter - bottom) / span);
  function draw(values: WidthKey[], age: number) {
    const ctx = graph.getContext('2d')!,
      w = graph.width,
      h = graph.height;
    const clean = values.filter((k) => Number.isFinite(k.time) && Number.isFinite(k.diameter));
    const ds = clean.map((k) => k.diameter);
    const scaleValues = ds.concat(pace.original?.map((k) => k.diameter) ?? []);
    if (!drag && ds.length) {
      const lo = Math.min(...scaleValues),
        hi = Math.max(...scaleValues);
      span = Math.max(0.2, (hi - lo) * 1.5);
      bottom = (hi + lo - span) / 2;
    }
    get('width-span').textContent = ds.length
      ? `${Math.min(...ds).toFixed(3)} – ${Math.max(...ds).toFixed(3)} m`
      : '';
    get('width-end').textContent = duration.toFixed(3) + ' s';
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#2a3948';
    for (let i = 1; i <= 3; i++) ctx.fillRect(0, (h * i) / 4, w, 2);
    for (let i = 1; i <= 7; i++) ctx.fillRect(12 + ((w - 24) * i) / 8, 0, 2, h);
    ctx.fillStyle = '#dceafa';
    ctx.fillRect(11 + ((w - 24) * age) / duration, 0, 2, h);
    ctx.beginPath();
    clean.forEach((k, i) => {
      if (i) ctx.lineTo(px(k), py(k));
      else ctx.moveTo(px(k), py(k));
    });
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#58ebce';
    ctx.stroke();
    if (pace.original) {
      ctx.setLineDash([9, 7]);
      ctx.beginPath();
      pace.original.forEach((k, i) => (i ? ctx.lineTo(px(k), py(k)) : ctx.moveTo(px(k), py(k))));
      ctx.strokeStyle = '#c4acff';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const i of pace.fast) {
      const a = values[i - 1],
        b = values[i];
      ctx.fillStyle = '#f4916933';
      ctx.fillRect(px(a) - 3, 0, px(b) - px(a) + 6, h);
      ctx.strokeStyle = '#ff9176';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(px(a), py(a));
      ctx.lineTo(px(b), py(b));
      ctx.stroke();
    }
    for (const k of clean) {
      ctx.beginPath();
      ctx.arc(px(k), py(k), k === values[index] ? 10 : 6, 0, 2 * Math.PI);
      ctx.fillStyle =
        k === values[index] ? '#fff' : pace.fast.includes(values.indexOf(k)) ? '#ff9176' : '#58ebce';
      ctx.fill();
    }
  }
  graph.onpointerdown = (e) => {
    if (!enabled || !keys || !e.isPrimary || e.button !== 0) return;
    const r = graph.getBoundingClientRect();
    let best = Infinity,
      hit = -1;
    keys.forEach((k, i) => {
      const d = Math.hypot(
        e.clientX - r.left - (r.width * px(k)) / graph.width,
        e.clientY - r.top - (r.height * py(k)) / graph.height,
      );
      if (d < best) {
        best = d;
        hit = i;
      }
    });
    if (hit < 0) return;
    if (best < 15) {
      graph.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, y: e.clientY, value: keys[hit].diameter, scale: span / r.height };
    }
    select(hit);
  };
  graph.onpointermove = (e) => {
    if (!keys || !enabled || drag?.id !== e.pointerId || !graph.hasPointerCapture(e.pointerId)) return;
    pace.clear();
    keys[index].diameter = Math.max(0.001, +(drag.value + (drag.y - e.clientY) * drag.scale).toFixed(4));
    fill();
    refresh();
  };
  graph.onlostpointercapture = () => {
    drag = undefined;
    refresh();
  };
  return {
    load,
    pace,
    window() {
      if (!range?.value) throw Error(range?.error ?? 'Check the width marks and zoom limit first.');
      return range.value;
    },
    get keys() {
      return keys;
    },
    get index() {
      return index;
    },
    set(diameter: number) {
      if (!keys) return;
      pace.clear();
      keys[index].diameter = diameter;
      fill();
    },
    update(
      rig: Rig,
      id: string,
      path: BeamKey[] | undefined,
      optics: () => Aim,
      length: number,
      age: number,
      editable: boolean,
      issue?: string,
    ) {
      if (!keys) return;
      duration = length;
      enabled = editable && !issue;
      const signature = JSON.stringify([path, keys, duration, issue]);
      if (!cache || cache.rig !== rig || cache.id !== id || cache.signature !== signature) {
        cache = { rig, id, signature };
        try {
          if (issue) throw Error(issue);
          if (!path) throw Error('Add a movement path first.');
          if (keys.at(-1)!.time > length) throw Error('Keep all width marks inside this cue.');
          cache.result = solveWidthKeys(rig, id, path, keys, optics());
        } catch (e) {
          cache.error = e instanceof Error ? e.message : 'Check the diameter targets.';
        }
      }
      pick.disabled = field.disabled = !enabled;
      time.max = String(duration);
      time.disabled = !enabled || !index;
      btn('static').disabled = !editable;
      btn('locate').disabled = !enabled || !Number.isFinite(keys[index].time);
      const i = Math.min(keys.length - 2, index);
      btn('add').disabled =
        !enabled || !!cache.error || keys.length >= 128 || keys[i + 1].time - keys[i].time < 0.02;
      btn('delete').disabled = !enabled || !index || keys.length <= 2;
      const snapshot = keys;
      pace.update(snapshot, cache.result, enabled, (rate) =>
        paceWidth(rig, id, path!, snapshot, optics(), rate),
      );
      draw(keys, age);
      note.classList.toggle('bm-blocked', !!cache.error);
      const zoom = cache.result;
      const cap = pace.rate;
      const summary = get('window');
      if (!zoom || pace.blocked || cap === undefined || !path) {
        range = undefined;
        summary.textContent = '';
      } else if (range?.solution !== zoom || range.index !== index || range.rate !== cap) {
        range = { solution: zoom, index, rate: cap };
        try {
          const band = lensWindow(rig, id, path, snapshot, optics(), index, cap);
          range.value = band;
          const lo = Math.ceil(band.minDiameter * 1000) / 1000;
          const hi = Math.floor(band.maxDiameter * 1000) / 1000;
          summary.textContent =
            lo < hi
              ? 'At ' +
                cap +
                '°/s, try ' +
                lo.toFixed(3) +
                '–' +
                hi.toFixed(3) +
                ' m at this mark. AI uses this range too.'
              : 'Less than 1 mm of travel here. Move a neighboring mark to allow more time.';
        } catch (e) {
          summary.textContent = range.error = e instanceof Error ? e.message : 'Review the selected mark.';
        }
      }
      if (!zoom) {
        note.textContent = cache.error ?? '';
        return;
      }
      note.textContent =
        'Zoom ' +
        zoom[index].value.toFixed(2) +
        '° · The line connects targets. Iris and frost stay at GO settings.';
      return zoom[index];
    },
  };
}
