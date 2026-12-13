import './scenic.css';
import { uid, type Show } from './model';
import { cameraAngles } from './gpu/camera';
import { dialog, download, esc, icon, opts, type Icon } from './ui';
import { createPiece, fitPiece, origin, pieceNames, triangles, validateSet, type SetPiece } from './scenic';
import { exportDXF, exportGLB, exportOBJ, importCAD, maxCadBytes } from './scenicCad';
import { importGroundPlan } from './scenicGround';
import { dragged, drawPlot, views, type Plot, type View } from './scenicPlot';

const tools = {
  box: 'Box',
  panel: 'RectangleHorizontal',
  house: 'House',
  truss: 'Grid3x3',
  cylinder: 'Circle',
  stairs: 'Layers',
} satisfies Record<string, Icon>;
const fields = {
  x: 'X',
  y: 'Y',
  z: 'Z',
  width: 'Width',
  height: 'Height',
  depth: 'Depth',
  yaw: 'Yaw',
  pitch: 'Pitch',
  roll: 'Roll',
};
const button = (id: string, i: Icon | null, label: string, title = label) =>
  `<button type="button" data-sc="${id}" title="${esc(title)}" aria-label="${esc(title)}">${i ? icon(i, 15) : ''}${esc(label)}</button>`;
type Edit = { set: SetPiece[]; selected: number };
type Drag = {
  id: number;
  start: Edit;
  plot: Plot;
  handle?: Plot['handles'][number];
  x: number;
  y: number;
  moved: boolean;
};

export function openSetEditor(
  show: Show,
  preview: (draft: Show, camera?: string) => void,
  apply: (draft: Show) => void,
  close: () => void,
): void {
  const fx = new Map(show.fixtures.map((f) => [f.id, f]));
  const camera = Object.fromEntries(cameraAngles.map((a, i) => [i, a.name]));
  dialog.className = 'set-editor';
  dialog.setAttribute('aria-label', 'Set designer');
  dialog.innerHTML = `<header><h2>${icon('PencilRuler', 18)} Set designer</h2>
     <div>${button('undo', 'Undo2', '', 'Undo edit')}${button('redo', 'Redo2', '', 'Redo edit')}${button('close', 'X', '', 'Cancel and close')}</div></header>
  <section>
   <div class="sc-flex"><label class="sc-fill">3D camera<select data-sc="camera">${opts({ ...camera, current: 'Studio view' }, 'current')}</select></label>
   <label class="sc-check"><input data-sc="scenic" type="checkbox" ${show.scenic ? 'checked' : ''}> Show stock stage</label></div>
   <div class="sc-tools">${(Object.keys(tools) as (keyof typeof tools)[]).map((t) => button('add-' + t, tools[t], pieceNames[t], 'Add ' + pieceNames[t].toLowerCase())).join('')}</div>
   <div class="sc-plot">
    <div class="sc-flex">${Object.entries(views)
      .map(([id, name]) => button('view-' + id, null, name))
      .join('')}
     ${button('detail', 'Scan', '', 'Fit selection')}
     <select data-sc="snap" aria-label="Grid snap">${opts({ '0': 'Free', 0.01: '1 cm', 0.1: '10 cm', 0.5: '50 cm', 1: '1 m' }, 0.1)}</select></div>
    <canvas aria-label="Set drawing. Drag a shape to move it and its square handles to resize. Use the numeric fields for keyboard editing."></canvas>
   </div>
   <small>Drag to move · Pull a square to resize · All dimensions in metres</small>
   <div class="sc-flex"><select class="sc-fill" data-sc="selection" aria-label="Selected piece"></select>
     ${button('fit', 'Maximize', '', 'Center on deck and shrink to fit venue')}${button('deck', 'ArrowDown', '', 'Rest on deck')}${button('copy', 'Copy', '', 'Duplicate piece')}${button('remove', 'Trash2', '', 'Remove piece')}</div>
   <div data-sc="inspector"></div>
   <details data-sc="cad"><summary>${icon('FolderOpen', 16)} CAD import &amp; export <small>OBJ · DXF · GLB</small></summary>
      <label class="sc-flex sc-fill">Import as<select data-sc="mode"><option value="mesh">3D mesh</option><option value="ground">Ground plan · DXF</option></select></label>
      <p data-sc="mesh-help">Use OBJ faces, ASCII DXF 3DFACE, GLB or embedded glTF 2.0. Each file becomes one mesh. Up to 12 MiB and 24,000 triangles.</p>
      <div data-sc="ground" hidden>
        <p>Turn straight LINE and LWPOLYLINE segments into editable walls. Use a low height for floor guides. One piece per segment, up to 256 pieces in the set.</p>
        <div class="sc-ground-fields">
          <label>Height · m<input type="number" data-sc="height" value="2.4" min="0.001" max="1000" step="any"></label>
          <label>Thickness · m<input type="number" data-sc="thickness" value="0.12" min="0.001" max="1000" step="any"></label>
          <label>Layer name<input data-sc="layer" type="text" placeholder="All layers"></label>
        </div>
        <p>Set source units below. Leave Keep coordinates off to center the entire plan on the deck.</p>
      </div>
      <div class="sc-flex">
       <select data-sc="unit" aria-label="OBJ or DXF source units">${opts({ 1: 'Metres', 0.01: 'Centimetres', 0.001: 'Millimetres', 0.3048: 'Feet', 0.0254: 'Inches' }, 1)}</select>
       <label class="sc-check"><input data-sc="position" type="checkbox"> Keep coordinates</label>
      </div>
      <div class="sc-flex">${button('import', 'Upload', 'Import')}<input type="file" hidden accept=".obj,.dxf,.glb,.gltf" data-sc="file">
       <select aria-label="Export format" data-sc="format">${opts({ obj: 'OBJ', dxf: 'DXF', glb: 'GLB' }, 'obj')}</select>
       ${button('export', 'Download', 'Export set')}</div>
   </details>
  </section>
  <footer><output role="status"></output><div>${button('cancel', null, 'Cancel')}${button('apply', 'Check', 'Apply set')}</div></footer>`;
  const $ = <T extends HTMLElement = HTMLInputElement>(key: string) =>
    dialog.querySelector<T>(`[data-sc="${key}"]`)!;
  const canvas = dialog.querySelector('canvas')!,
    status = dialog.querySelector('output')!;
  const events = new AbortController(),
    listen = { signal: events.signal };
  let edit: Edit = { set: show.set ?? [], selected: show.set?.length ? show.set.length - 1 : -1 };
  const past: Edit[] = [],
    future: Edit[] = [];
  let view: View = 'front',
    detail = false,
    plot: Plot,
    drag: Drag | undefined,
    frame = 0,
    active = true,
    lastPreview = 0;
  const draft = (): Show => ({ ...show, scenic: $('scenic').checked, set: edit.set });
  const current = () => edit.set[edit.selected];
  const redraw = () => {
    plot = drawPlot(canvas, draft(), edit.selected, view, detail, drag?.plot);
  };
  const refresh = () => {
    if (!frame)
      frame = requestAnimationFrame((time) => {
        frame = 0;
        if (!active) return;
        redraw();
        if (drag && time - lastPreview < 68) return;
        lastPreview = time;
        preview(draft(), $('camera').value);
      });
  };
  const observer = new ResizeObserver(redraw);
  const message = (msg: unknown, error = false) => {
    status.textContent = msg instanceof Error ? msg.message : String(msg);
    status.classList.toggle('sc-error', error);
  };
  const info = () =>
    message(
      `${edit.set.length} piece${edit.set.length === 1 ? '' : 's'} · ${show.venue.width} × ${show.venue.height} × ${show.venue.depth} m venue`,
    );
  function controls(keepFields = false) {
    const p = current();
    $('undo').disabled = !past.length;
    $('redo').disabled = !future.length;
    for (const b of ['fit', 'copy', 'remove', 'deck', 'detail', 'export']) $(b).disabled = !p;
    $('fit').disabled = !p || p.fixtureId !== undefined;
    for (const v of Object.keys(views)) $('view-' + v).setAttribute('aria-pressed', String(v === view));
    $('detail').setAttribute('aria-pressed', String(detail));
    $('selection').innerHTML = p
      ? edit.set
          .map(
            (q, i) =>
              `<option value="${i}" ${i === edit.selected ? 'selected' : ''}>${i + 1} · ${esc(q.name)}</option>`,
          )
          .join('')
      : '<option>No set pieces</option>';
    $('selection').disabled = !p;
    // Retain the edited field during a value change. Replacing it on blur
    // also destroys the tab/click destination for the next dimension.
    if (keepFields && p) return;
    const inspector = $<HTMLDivElement>('inspector');
    if (!p) {
      inspector.innerHTML =
        '<p>Start with a platform or house, or import a mesh below. Turn off the stock stage for a bare deck.</p>';
      return;
    }
    const missing = p.fixtureId !== undefined && !fx.has(p.fixtureId);
    const options = show.fixtures
      .map(
        (f, i) =>
          `<option value="${i}" ${p.fixtureId === f.id ? 'selected' : ''}>#${i + 1} ${esc(f.name)}</option>`,
      )
      .join('');
    inspector.innerHTML = `<div class="sc-flex"><input data-sc="name" class="sc-fill" aria-label="Piece name" maxlength="128" value="${esc(p.name)}">
       <input type="color" data-sc="color" aria-label="Surface color" value="${esc(p.color)}"></div>
     <div class="sc-values">${Object.entries(fields)
       .map(
         ([k, title], i) =>
           `<label>${title}${i < 3 && p.fixtureId ? ' offset' : i > 5 ? ' °' : ''}<input type="number" data-field="${k}" step="${i > 5 ? 1 : 0.1}" value="${+p[k as keyof typeof fields].toFixed(4)}"></label>`,
       )
       .join('')}</div>
     <label class="sc-flex">Anchor<select data-sc="fixture" class="sc-fill"><option value="-1">Venue</option>
       ${missing ? '<option selected disabled>Missing fixture · choose anchor</option>' : ''}${options}</select></label>`;
  }
  function render(keepFields = false) {
    controls(keepFields);
    info();
    redraw();
    refresh();
  }
  function replace(next: Edit, before = edit, keepFields = false) {
    validateSet(next.set, show.venue);
    past.push(before);
    if (past.length > 30) past.shift();
    future.length = 0;
    edit = next;
    render(keepFields);
  }
  const modify = (piece: SetPiece, from = edit): Edit => ({
    selected: from.selected,
    set: from.set.with(from.selected, piece),
  });
  function add(p: SetPiece) {
    detail = false;
    replace({ set: [...edit.set, p], selected: edit.set.length });
  }
  function finish(save = false) {
    if (!active) return;
    const result = draft();
    if (save) validateSet(result.set!, result.venue);
    active = false;
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    if (dialog.open) dialog.close();
    dialog.classList.remove('set-editor');
    close();
    if (save) apply(result);
  }
  function click(id: string) {
    const p = current();
    if (id.startsWith('add-')) return add(createPiece(id.slice(4) as keyof typeof tools, show.venue));
    if (id.startsWith('view-')) {
      view = id.slice(5) as View;
      controls();
      redraw();
      return;
    }
    switch (id) {
      case 'close':
      case 'cancel':
        return finish();
      case 'apply':
        return finish(true);
      case 'undo':
      case 'redo': {
        const [from, to] = id === 'undo' ? [past, future] : [future, past];
        if (!from.length) return;
        to.push(edit);
        edit = from.pop()!;
        return render();
      }
      case 'detail':
        detail = !detail;
        controls();
        return redraw();
      case 'fit':
        detail = false;
        return replace(modify(fitPiece(p, show.venue)));
      case 'copy':
        return add({
          ...p,
          id: uid(),
          name: p.name.slice(0, 122) + ' copy',
          x: p.x + Math.max(0.2, p.width * 0.16),
        });
      case 'remove':
        return replace({
          set: edit.set.filter((_, i) => i !== edit.selected),
          selected: Math.min(edit.selected, edit.set.length - 2),
        });
      case 'deck': {
        const center = origin(p, show.venue, fx);
        if (!center) throw Error('Select an anchor first.');
        let floor = Infinity;
        triangles(p, center, (a, b, c) => (floor = Math.min(floor, a[1], b[1], c[1])));
        return replace(modify({ ...p, y: p.y - floor }));
      }
      case 'import':
        return $('file').click();
      case 'export': {
        const format = $('format').value;
        const data =
          format === 'glb' ? exportGLB(draft()) : format === 'obj' ? exportOBJ(draft()) : exportDXF(draft());
        download(show.name + ' - set.' + format, data, format === 'glb' ? 'model/gltf-binary' : 'text/plain');
        return;
      }
    }
  }
  dialog.addEventListener(
    'click',
    (event) => {
      const id = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-sc]')?.dataset.sc;
      if (!id || drag) return;
      try {
        click(id);
      } catch (e) {
        message(e, true);
      }
    },
    listen,
  );
  dialog.addEventListener(
    'change',
    async (event) => {
      const input = event.target as HTMLInputElement;
      const key = input.dataset.field as keyof typeof fields;
      const p = current();
      try {
        if (key) return replace(modify({ ...p, [key]: input.valueAsNumber }), edit, true);
        switch (input.dataset.sc) {
          case 'selection':
            edit = { ...edit, selected: +input.value };
            controls();
            info();
            return redraw();
          case 'scenic':
          case 'camera':
            return refresh();
          case 'mode': {
            const ground = input.value === 'ground';
            $('mesh-help').hidden = ground;
            $('ground').hidden = !ground;
            const units = $<HTMLSelectElement>('unit');
            if (ground) units.add(new Option('DXF units or metres', 'auto', false, true), 0);
            else units.querySelector('option[value="auto"]')?.remove();
            $('file').accept = ground ? '.dxf' : '.obj,.dxf,.glb,.gltf';
            $('import').scrollIntoView({ block: 'nearest' });
            return;
          }
          case 'file': {
            const file = input.files?.[0];
            input.value = '';
            if (!file) return;
            if (file.size > maxCadBytes) throw Error('Choose a CAD file up to 12 MiB.');
            const units = $('unit').value;
            const options = { unit: units === 'auto' ? undefined : +units, keepPosition: $('position').checked };
            const ground = $('mode').value === 'ground' && {
              height: $('height').valueAsNumber,
              thickness: $('thickness').valueAsNumber,
              layer: $('layer').value,
            };
            const data = await file.arrayBuffer();
            if (!active) return;
            if (ground) {
              const result = importGroundPlan(file.name, data, show.venue, {
                ...options,
                ...ground,
                existing: edit.set,
              });
              detail = false;
              view = 'plan';
              replace({ set: [...edit.set, ...result.pieces], selected: edit.set.length });
              $('cad').removeAttribute('open');
              canvas.scrollIntoView({ block: 'nearest' });
              const report = [`${result.pieces.length} wall${result.pieces.length === 1 ? '' : 's'}`];
              if (result.sourceUnits) report.push(result.sourceUnits);
              if (result.outside) report.push('Extends outside venue');
              if (result.skipped) report.push('Skipped ' + result.reasons);
              message(report.join(' · '), result.outside || !!result.skipped);
              return;
            }
            const piece = importCAD(file.name, data, show.venue, options);
            add(piece);
            $('cad').removeAttribute('open');
            const offstage =
              piece.width > show.venue.width ||
              piece.height > show.venue.height ||
              piece.depth > show.venue.depth ||
              piece.x < 0 ||
              piece.z < 0 ||
              piece.x > show.venue.width ||
              piece.z > show.venue.depth;
            message(
              offstage
                ? 'Mesh outside venue. Use Center on deck to fit.'
                : `Imported ${piece.mesh!.indices.length / 3} triangles · ${+piece.width.toFixed(3)} m wide`,
            );
            return;
          }
          case 'fixture': {
            const f = show.fixtures[+input.value];
            if (f) return replace(modify({ ...p, fixtureId: f.id, x: 0, y: 0, z: 0 }));
            const [x, y, z] = origin(p, show.venue, fx) ?? [
              show.venue.width / 2,
              p.height / 2,
              show.venue.depth / 2,
            ];
            const q = { ...p, x, y, z };
            delete q.fixtureId;
            return replace(modify(q));
          }
          case 'name':
          case 'color':
            input.value = input.value.trim();
            return replace(modify({ ...p, [input.dataset.sc]: input.value }), edit, true);
        }
      } catch (e) {
        if (active) {
          controls();
          message(e, true);
        }
      }
    },
    listen,
  );
  dialog.addEventListener(
    'keydown',
    (event) => {
      if (event.target instanceof HTMLInputElement) {
        if (event.key === 'Enter' && event.target.matches('[data-field],[data-sc=name]')) {
          event.preventDefault();
          event.target.blur();
        }
        return;
      }
      if (drag || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      event.stopPropagation();
      click(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    },
    listen,
  );
  const pointer = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.button !== 0 || drag) return;
      const { x, y } = pointer(e);
      const handle = plot.handles.find((t) => Math.hypot(t.x - x, t.y - y) < 10);
      const target = handle
        ? edit.selected
        : plot.bounds.find((b) => x > b.x - 4 && x < b.x + b.w + 4 && y > b.y - 4 && y < b.y + b.h + 4)
            ?.index;
      if (target === undefined) return;
      canvas.setPointerCapture(e.pointerId);
      edit = { ...edit, selected: target };
      drag = { x, y, id: e.pointerId, start: edit, plot, handle, moved: false };
      controls();
      redraw();
    },
    listen,
  );
  canvas.addEventListener(
    'pointermove',
    (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { x, y } = pointer(e);
      const dx = x - drag.x,
        dy = y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 2) return;
      const p = dragged(
        drag.start.set[drag.start.selected],
        view,
        drag.plot.scale,
        dx,
        dy,
        +$('snap').value,
        drag.handle,
      );
      const next = modify(p, drag.start);
      try {
        validateSet(next.set, show.venue);
      } catch (e) {
        message(e, true);
        return;
      }
      edit = next;
      drag.moved = true;
      for (const input of dialog.querySelectorAll<HTMLInputElement>('[data-field]'))
        input.value = String(+p[input.dataset.field as keyof typeof fields].toFixed(4));
      refresh();
    },
    listen,
  );
  const stop = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = undefined;
    if (d.moved && e.type === 'pointerup') replace(edit, d.start);
    else {
      edit = d.start;
      render();
    }
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    canvas.addEventListener(type, stop, listen);
  dialog.addEventListener(
    'cancel',
    (e) => {
      e.preventDefault();
      finish();
    },
    listen,
  );
  dialog.addEventListener(
    'close',
    () => {
      if (!dialog.open) finish();
    },
    listen,
  );
  if (!dialog.open) dialog.showModal();
  observer.observe(canvas);
  render();
}
