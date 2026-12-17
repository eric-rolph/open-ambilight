import './scenic.css';
import type { Viewpoint } from './gpu/camera';
import { checkPosition, focusPlot } from './positionFocus';
import type { Point3 } from './scenic';
import { uid, validateShow, type Show } from './model';
import { positionView, tools, fields } from './positionView';
import { positionControls, sc as $ } from './positionControls';
import {
  targetMark,
  drawMounts,
  drawingView,
  type PositionView,
  pieceDrag,
  slideFixture,
} from './positionDrawing';
import { moveHung, moveMember, fixturePoint } from './hanging';
import { dialog, download, esc } from './ui';
import { createPiece, fitPiece, origin, pieceNames, triangles, validateSet, type SetPiece } from './scenic';
import { exportDXF, exportGLB, exportOBJ, importCAD, maxCadBytes } from './scenicCad';
import { importGroundPlan } from './scenicGround';
import { wireFixtureDxf } from './dxfFixturePanel';
import { applyKineticField, exportKineticPsn, kineticHoistMarkup, wireWallSurfaces } from './wallSurfacePanel';
import type { WallSurface } from './wallSurfaces';
import { dragged, drawPlot, views, type Plot, type View } from './scenicPlot';

type Edit = { set: SetPiece[]; selected: number; fixtures: Show['fixtures']; wallSurfaces?: WallSurface[] };
type Drag = {
  id: number;
  start: Edit;
  plot: Plot;
  mount?: number;
  view: PositionView;
  flat: boolean;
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
  studio?: Viewpoint,
  useStudio = false,
): void {
  dialog.className = 'set-editor';
  dialog.setAttribute('aria-label', 'Set designer');
  dialog.innerHTML = positionView(show);
  if (studio) $<HTMLSelectElement>('camera').add(new Option('Studio view', 'current', false, useStudio));
  const canvas = dialog.querySelector('canvas')!,
    status = dialog.querySelector('output')!;
  const events = new AbortController(),
    listen = { signal: events.signal };
  const first = show.set?.findIndex((p) => p.hung) ?? -1;
  let edit: Edit = {
    fixtures: show.fixtures,
    set: show.set ?? [],
    selected: first >= 0 ? first : (show.set?.length ?? 0) - 1,
    ...(show.wallSurfaces !== undefined ? { wallSurfaces: structuredClone(show.wallSurfaces) } : {}),
  };
  const past: Edit[] = [],
    future: Edit[] = [];
  let view: View = first >= 0 ? 'plan' : 'front',
    detail = false,
    plot: Plot,
    drag: Drag | undefined,
    frame = 0,
    active = true,
    lastPreview = 0;
  const draft = (from = edit): Show => ({
    ...show,
    fixtures: from.fixtures,
    scenic: $('scenic').checked,
    set: from.set,
    ...(from.wallSurfaces !== undefined ? { wallSurfaces: from.wallSurfaces } : {}),
  });
  const fixtureMap = (from = edit) => new Map(from.fixtures.map((f) => [f.id, f]));
  const current = () => edit.set[edit.selected];
  const guides = dialog.querySelector<SVGSVGElement>('[data-sc=stage]')!;
  const markers = dialog.querySelector<SVGSVGElement>('[data-sc=lights]')!;
  const perspective = () => ({
    angle: studio && $('camera').value === 'current' ? studio : +$('camera').value,
    w: guides.clientWidth,
    h: guides.clientHeight,
  });
  let test = false;
  let focusMark: Point3 = [
    show.venue.width / 2,
    Math.min(1.3, show.venue.height * 0.5),
    show.venue.depth * 0.32,
  ];
  const redraw = () => {
    $('test').disabled = !current()?.hung?.length;
    if ($('test').disabled) test = false;
    $('test').setAttribute('aria-pressed', String(test));
    $('test-result').hidden = !test;
    canvas.classList.toggle('sc-target', test);
    const model = draft();
    plot = drawPlot(canvas, model, edit.selected, view, detail, drag?.plot);
    if (!guides.hasAttribute('hidden'))
      drawMounts(guides, model, edit.selected, perspective(), mounts.member());
    drawMounts(
      markers,
      model,
      edit.selected,
      { plot, view },
      mounts.member(),
      mounts.assigning() ? mounts.picked() : undefined,
    );
    if (test) {
      targetMark(markers, model, { plot, view }, focusMark);
      if (!guides.hasAttribute('hidden')) targetMark(guides, model, perspective(), focusMark);
    }
  };
  const previewPlot = () => {
    const s = draft();
    if (!test) return preview(s, $('camera').value);
    const check = checkPosition(s, edit.selected, focusMark);
    $('test-result').textContent = check.aimed + ' / ' + check.total + ' aimed · Preview only';
    preview(check.show, $('camera').value);
  };
  const refresh = () => {
    if (!frame)
      frame = requestAnimationFrame((time) => {
        frame = 0;
        if (!active) return;
        redraw();
        if (drag && time - lastPreview < 32) return;
        lastPreview = time;
        previewPlot();
      });
  };
  const observer = new ResizeObserver(redraw);
  const message = (msg: unknown, error = false) => {
    status.textContent = msg instanceof Error ? msg.message : String(msg);
    status.classList.toggle('sc-error', error);
  };
  const mounts = positionControls(
    draft,
    () => edit.selected,
    (s, i, id) => {
      replace({ ...edit, fixtures: s.fixtures, set: s.set ?? [], selected: i });
      if (id) {
        mounts.focus(id);
        redraw();
      }
    },
    message,
    listen.signal,
  );
  const refreshFixtureDxf = wireFixtureDxf(
    draft,
    (fixtures) => replace({ ...edit, fixtures }),
    message,
    listen.signal,
  );
  const refreshWalls = wireWallSurfaces(
    draft,
    (wallSurfaces) => replace({ ...edit, wallSurfaces }, edit, true),
    message,
    listen.signal,
  );
  const info = () => {
    const count = current()?.hung?.length ?? 0;
    if (test && count) {
      $('hint').textContent = 'Click a mark to check aim · Front or Side sets height';
      message(
        'Focus check uses a temporary look. Click the drawing to place the mark. Cues and output stay unchanged.',
      );
      return;
    }
    $('hint').textContent = count
      ? 'Drag a fixture along the bar · Drag the outline to move all'
      : 'Drag to move · Pull a square to resize';
    message(
      count
        ? 'Drag the center in 3D. Shift-drag along the deck. Check individual focus and cable lengths after a move.'
        : 'Add a piece or select one in the drawing. Open Fixtures to attach lights.',
    );
  };
  function controls(keepFields = false) {
    const p = current();
    mounts.refresh();
    refreshFixtureDxf();
    refreshWalls();
    $('guides').setAttribute('aria-pressed', String(!guides.hasAttribute('hidden')));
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
    const missing = p.fixtureId !== undefined && !fixtureMap().has(p.fixtureId);
    const options = edit.fixtures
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
     <label class="sc-flex">Anchor<select ${p.hung ? 'disabled title="Detach lights before changing the anchor"' : ''} data-sc="fixture" class="sc-fill"><option value="-1">Venue</option>
       ${missing ? '<option selected disabled>Missing fixture · choose anchor</option>' : ''}${options}</select></label>
     ${kineticHoistMarkup(p, draft())}`;
  }
  function render(keepFields = false) {
    controls(keepFields);
    info();
    redraw();
    refresh();
  }
  function replace(next: Edit, before = edit, keepFields = false) {
    validateSet(next.set, show.venue);
    mounts.cancel();
    past.push(before);
    if (past.length > 30) past.shift();
    future.length = 0;
    edit = next;
    render(keepFields);
  }
  const modify = (piece: SetPiece, from = edit): Edit => {
    const set = from.set.with(from.selected, piece);
    validateSet(set, show.venue);
    return { ...from, set, fixtures: moveHung(draft(from), set).fixtures };
  };
  function add(p: SetPiece) {
    detail = false;
    replace({ ...edit, set: [...edit.set, p], selected: edit.set.length });
  }
  function finish(save = false) {
    if (!active) return;
    const result = draft();
    if (save) validateShow(result);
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
    if (id === 'test') {
      test = !test;
      detail = false;
      if (test && mounts.assigning()) mounts.click('pick');
      controls();
      info();
      return refresh();
    }
    if (mounts.click(id)) {
      if (mounts.assigning() && test) {
        test = false;
        info();
        refresh();
      }
      redraw();
      return;
    }
    if (id === 'guides') {
      guides.toggleAttribute('hidden');
      controls();
      redraw();
      return;
    }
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
        mounts.cancel();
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
      case 'copy': {
        const copy = { ...p };
        delete copy.hung;
        return add({
          ...copy,
          id: uid(),
          name: p.name.slice(0, 122) + ' copy',
          x: p.x + Math.max(0.2, p.width * 0.16),
        });
      }
      case 'remove':
        return replace({
          ...edit,
          set: edit.set.filter((_, i) => i !== edit.selected),
          selected: Math.min(edit.selected, edit.set.length - 2),
        });
      case 'deck': {
        const center = origin(p, show.venue, fixtureMap());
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
      const target = event.target as HTMLElement;
      const knAct = target.closest<HTMLButtonElement>('[data-kn-act]')?.dataset.knAct;
      if (knAct === 'psn' && !drag) {
        try {
          exportKineticPsn(draft());
          message('Exported PosiStageNet (PSN) tracker snapshot.');
        } catch (e) {
          message(e, true);
        }
        return;
      }
      const id = target.closest<HTMLButtonElement>('button[data-sc]')?.dataset.sc;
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
        if (mounts.change(input.dataset.sc || '')) {
          redraw();
          return;
        }
        const knField = input.dataset.kn;
        if (knField && p) {
          return replace(modify(applyKineticField(p, knField, input.value)), edit, knField !== 'motion');
        }
        if (key) return replace(modify({ ...p, [key]: input.valueAsNumber }), edit, true);
        switch (input.dataset.sc) {
          case 'selection':
            mounts.cancel();
            edit = { ...edit, selected: +input.value };
            controls();
            info();
            return refresh();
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
            const options = {
              unit: units === 'auto' ? undefined : +units,
              keepPosition: $('position').checked,
            };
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
              replace({ ...edit, set: [...edit.set, ...result.pieces], selected: edit.set.length });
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
            const f = edit.fixtures[+input.value];
            if (f) return replace(modify({ ...p, fixtureId: f.id, x: 0, y: 0, z: 0 }));
            const [x, y, z] = origin(p, show.venue, fixtureMap()) ?? [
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
        if (event.key === 'Enter' && event.target.matches('[data-field],[data-sc=name],[data-sc^=offset-]')) {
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
  for (const node of [canvas, guides, markers] as Element[]) {
    node.addEventListener(
      'pointerdown',
      (ev) => {
        const e = ev as PointerEvent;
        if (e.button !== 0 || drag) return;
        const r = node.getBoundingClientRect(),
          x = e.clientX - r.left,
          y = e.clientY - r.top;
        const camera = node === guides;
        const display: PositionView = camera ? perspective() : { plot, view };
        const selection = (e.target as Element).closest('[data-member]')?.getAttribute('data-member');
        const mount = selection ? +selection : undefined;
        const handle =
          node === canvas ? plot.handles.find((t) => Math.hypot(t.x - x, t.y - y) < 9) : undefined;
        const bounds = plot.bounds.find(
          (b) => x > b.x - 4 && x < b.x + b.w + 4 && y > b.y - 4 && y < b.y + b.h + 4,
        );
        const support = (e.target as Element).closest('[data-support]')?.getAttribute('data-support');
        if (test && node === canvas && !bounds && !handle) {
          focusMark = focusPlot(draft(), view, plot, focusMark, x, y, +$('snap').value);
          return refresh();
        }
        if (!camera && mounts.assigning()) {
          const project = drawingView(draft(), display);
          let best = 7,
            hit = '';
          for (const f of edit.fixtures) {
            const pt = project(fixturePoint(f, show.venue));
            const d = Math.hypot(pt.x - x, pt.y - y);
            if (d < best) {
              best = d;
              hit = f.id;
            }
          }
          if (hit) {
            try {
              mounts.pick(hit);
              redraw();
              message('Selection updated. Link in place or space evenly.');
            } catch (err) {
              message(err, true);
            }
            return;
          }
          return;
        }
        const target = support != null ? +support : handle || node !== canvas ? edit.selected : bounds?.index;
        if (target === undefined || target < 0) return;
        mounts.cancel();
        node.setPointerCapture(e.pointerId);
        edit = { ...edit, selected: target };
        if (mount !== undefined) mounts.focus(edit.fixtures[mount].id);
        drag = {
          x: e.clientX,
          y: e.clientY,
          id: e.pointerId,
          start: edit,
          plot,
          handle,
          moved: false,
          mount,
          view: display,
          flat: e.shiftKey,
        };
        controls();
        info();
        redraw();
      },
      listen,
    );
    node.addEventListener(
      'pointermove',
      (ev) => {
        const e = ev as PointerEvent;
        if (!drag || drag.id !== e.pointerId) return;
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 2) return;
        const { start, view: projection, mount } = drag;
        const s = draft(start),
          p = start.set[start.selected],
          snap = +$('snap').value;
        try {
          if (mount !== undefined) {
            const f = s.fixtures[mount];
            const offset = slideFixture(s, p, f, projection, dx, dy, snap);
            edit = { ...start, fixtures: moveMember(s, start.selected, f.id, offset).fixtures };
          } else {
            const q =
              'angle' in projection
                ? pieceDrag(s, p, origin(p, s.venue, fixtureMap(start))!, projection, dx, dy, drag.flat, snap)
                : dragged(p, view, drag.plot.scale, dx, dy, snap, drag.handle);
            edit = modify(q, start);
            for (const input of dialog.querySelectorAll<HTMLInputElement>('[data-field]'))
              input.value = String(+q[input.dataset.field as keyof typeof fields].toFixed(4));
          }
          drag.moved = true;
          mounts.offsets();
          if (status.classList.contains('sc-error')) info();
          refresh();
        } catch (err) {
          message(err, true);
        }
      },
      listen,
    );
    const stop = (ev: Event) => {
      const e = ev as PointerEvent;
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = undefined;
      const issue = status.classList.contains('sc-error') ? status.textContent : '';
      if (d.moved && e.type === 'pointerup') replace(edit, d.start);
      else {
        edit = d.start;
        render();
      }
      if (issue) message(issue, true);
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      node.addEventListener(type, stop, listen);
  }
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
  observer.observe(guides);
  render();
}
