import { clock, dialog, download, esc, open } from './ui';
import { openAudience } from './audiencePanel';
import { makeFx, type EffectClip } from './fx';
import type { Show } from './model';
import {
  makeFormation,
  makeMotif,
  proposeProjection,
  projectionCenter,
  projectionReview,
  projectionFor,
  validateProjection,
  type Dot,
  type Formation,
  type Motif,
  type ProjectionDesign,
  type ZoneKind,
} from './projection';
import './projectionPanel.css';
import { ildByteLimit, readIld, writeIld, type IldFrame } from './ilda';

const tabs = { projectors: 'Projectors', art: 'Artwork', path: 'Animation', zones: 'Review zones' };
type Tab = keyof typeof tabs;
const kinds = { audience: 'Audience', performer: 'Performers', crew: 'Crew' };
const colors = { audience: '#70c8ff', performer: '#bd9fff', crew: '#f5be79' };
const fmt = (n: number) => +n.toFixed(3);
const clip = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const button = (key: string, text: string, pushed?: boolean, disabled = false) =>
  `<button type="button" data-pj="${key}" ${pushed === undefined ? '' : `aria-pressed="${pushed}"`} ${disabled ? 'disabled' : ''}>${text}</button>`;
const $ = <T extends HTMLElement = HTMLElement>(name: string) => dialog.querySelector<T>('#pj-' + name)!;
const options = (names: string[], i: number) =>
  names.map((s, j) => `<option value="${j}" ${j === i ? 'selected' : ''}>${esc(s)}</option>`).join('');
const units = (key: string, name: string, n: number, m = 1, min = 0, max = 1, step = 0.01) =>
  `<label>${name}<input data-num="${key}" type="number" min="${fmt(min * m)}" max="${fmt(max * m)}" step="${step}" value="${fmt(n * m)}" data-scale="${m}"></label>`;

export function openProjection(
  show: Show,
  save: (design: ProjectionDesign | undefined, effects: EffectClip[]) => void,
) {
  let d = structuredClone(show.projection ?? proposeProjection(show, 'arc', 'diamond'));
  const history: ProjectionDesign[] = [];
  const effects = structuredClone(show.effects ?? []);
  const clips = effects.filter((c) => c.kind === 'laser');
  const inserted = !clips.length;
  if (inserted) {
    const first = makeFx('laser', 0, show.duration, show.bpm);
    first.name = 'Vector study';
    clips.push(first);
    effects.push(first);
  }
  const { width: w, height: h, depth: l } = show.venue;
  let tab: Tab = 'projectors',
    index = 0,
    plan = false,
    playing = false,
    beat = 0,
    raf = 0;
  const view = () => d[tab];
  const isArt = () => tab === 'art';
  let ild: IldFrame[] = [],
    frameIndex = 0,
    strokeIndex = 0,
    readId = 0;
  const selectedStroke = () => ild[frameIndex]?.strokes[strokeIndex];
  function ildPanel() {
    const frame = ild[frameIndex],
      stroke = selectedStroke();
    const tools =
      '<div class="pj-tools">' +
      button('ildopen', 'Open ILDA') +
      button('ildsave', 'Save ILDA') +
      '<input type="file" id="pj-ildfile" accept=".ild,.ilda" hidden></div>';
    if (!frame)
      return (
        tools +
        '<p>Offline schematic only · Save one 2D outline in the first selected clip color. Never use for projector playback.</p>'
      );
    const note = [
      frame.flattened ? '3D flattened to XY' : '2D',
      stroke && stroke.vertices > stroke.art.length
        ? 'Reduced from ' + stroke.vertices + ' to ' + stroke.art.length + ' nodes'
        : '',
      frame.unknownColors ? 'Palette incomplete or missing' : '',
      frame.isolated ? frame.isolated + ' isolated points omitted' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const points = stroke?.art.map((p) => [fmt(p.x * 96 + 2), fmt(p.y * 96 + 2)].join(',')).join(' ');
    const shape = stroke && stroke.closed ? 'polygon' : 'polyline';
    return `<label>ILDA frame<select id="pj-ildframe">${options(
      ild.map(
        (f, i) =>
          i +
          1 +
          ' · ' +
          (f.name || 'Untitled') +
          ' · P' +
          f.projector +
          ' · ' +
          f.strokes.length +
          ' strokes',
      ),
      frameIndex,
    )}</select></label>
      <label>Visible stroke<select id="pj-ildstroke" ${stroke ? '' : 'disabled'}>${
        stroke
          ? options(
              frame.strokes.map(
                (s, i) => i + 1 + ' · ' + s.vertices + ' nodes · ' + (s.closed ? 'Closed' : 'Open'),
              ),
              strokeIndex,
            )
          : '<option>No continuous outline</option>'
      }</select></label>
      <div id="pj-ildpreview">${
        stroke
          ? `<svg role="img" aria-label="Selected stroke" width="100%" height="104" viewBox="0 0 100 100">
          <rect width="100" height="100" rx="3" fill="#090e1b"/><${shape} fill="none" stroke="${stroke.color || '#86f6e4'}" stroke-width="1.6" points="${points}"/></svg>`
          : ''
      }
        <p>${note}. Preview uses the first color when available. Import keeps timeline colors.</p></div>
      <div class="pj-tools">${button('ilduse', 'Use stroke', undefined, !stroke) + button('ildcancel', 'Cancel import')}</div>`;
  }
  const overhead = () => plan && !isArt();
  const undoPoint = () => {
    history.push(structuredClone(d));
    if (history.length > 50) history.shift();
  };
  open(
    'Laser design',
    `<div id="pj">
 <div class="pj-tools"><span class="pj-badge">Simulation only</span><strong>${fmt(w)} × ${fmt(l)} m stage</strong><span class="pj-spacer"></span>${button('undo', 'Undo draft') + button('import', 'Import') + button('export', 'Review JSON')}<input id="pj-file" type="file" accept=".json,application/json" hidden></div>
 <nav id="pj-tabs"></nav>
 <div class="pj-layout">
 <div class="pj-left"><div class="pj-tools" id="pj-views"></div>
 <svg id="pj-draw" role="img" aria-label="Virtual projector and zone plot" viewBox="-24 -24 728 438"></svg>
 <div class="pj-tools">${button('play', 'Play loop')}<input id="pj-time" aria-label="Loop position" type="range" min="0" max="1" step=".001" value="0"><span id="pj-beat"></span></div>
 <div id="pj-legend"></div>
 <div id="pj-risk"></div>
 </div>
 <div class="pj-right">
 <div id="pj-edit"></div>
 <div id="pj-clips"></div>
 </div>
 </div>
 <p id="pj-error" role="alert"></p>
 <footer class="pj-tools">${show.projection ? button('reset', 'Remove design') : ''}<span class="pj-spacer"></span><button type="button" data-act="close">Cancel</button><button type="button" data-pj="apply" id="pj-apply" class="primary">Apply design</button></footer>
 </div>`,
  );
  dialog.classList.add('projection-panel');
  const svg = dialog.querySelector<SVGSVGElement>('#pj-draw')!;
  const root = dialog.querySelector<HTMLElement>('#pj')!;
  function error(e: unknown) {
    $('error').textContent = e instanceof Error ? e.message : String(e);
  }
  function render() {
    const top = $('clips').querySelector('.pj-list')?.scrollTop ?? 0;
    index = clip(index, 0, Math.max(0, view().length - 1));
    $('tabs').innerHTML = Object.entries(tabs)
      .map(([k, s]) => button('tab-' + k, s, tab === k))
      .join('');
    $('views').innerHTML = isArt()
      ? '<b>Draw the projected outline</b>'
      : button('front', 'Front', !plan) +
        button('plan', 'Plan', plan) +
        '<span class="pj-spacer"></span><small>Drag a handle to move it</small>';
    $('legend').innerHTML = isArt()
      ? 'Drag nodes or click the drawing to insert a point after the selected node.'
      : Object.entries(kinds)
          .map(([k, s]) => `<span style="color:${colors[k as ZoneKind]}">■ ${s}</span>`)
          .join('') + '<span>◉ Projector</span>';
    const p = view()[index],
      zone = d.zones[index],
      proj = d.projectors[index],
      n = view().length;
    const names = view().map((v, i) => ('name' in v ? v.name : 'Point ' + (i + 1)));
    const isZone = tab === 'zones',
      isProj = tab === 'projectors';
    const selected = isArt() ? 'Node' : isZone ? 'Area' : isProj ? 'Projector' : 'Key point';
    const min = isZone ? 0 : isArt() ? 2 : 1;
    const presets = (keys: string[]) =>
      '<div class="pj-tools">' +
      keys.map((k) => button('preset-' + k, k[0].toUpperCase() + k.slice(1))).join('') +
      '</div>';
    const fields = p
      ? `${isZone || isProj ? `<label>Name<input id="pj-name" maxlength="80" value="${esc(names[index])}"></label>` : ''}
  ${
    isZone
      ? `<label>Occupants<select id="pj-kind">${Object.entries(kinds)
          .map(([k, s]) => `<option value="${k}" ${zone.kind === k ? 'selected' : ''}>${s}</option>`)
          .join('')}</select></label>`
      : ''
  }
  <div class="pj-pair">${
    isArt()
      ? units('x', 'Across %', p.x, 100) + units('y', 'Down %', p.y, 100)
      : units('x', 'Across · m', p.x, w, 0, isZone ? 1 - zone.w : 1) +
        units('y', 'Below grid · m', p.y, h, 0, isZone ? 1 - zone.h : 1)
  }
  ${isProj ? units('z', 'Upstage · m', proj.z, l) + units('phase', 'Phase %', proj.phase, 100) : ''}
  ${isZone ? units('z', 'Upstage · m', zone.z, l, -1, 1 - zone.d) + units('w', 'Width · m', zone.w, w, 0.001, 1 - zone.x) + units('h', 'Height · m', zone.h, h, 0.001, 1 - zone.y) + units('d', 'Depth · m', zone.d, l, 0.001, 1 - zone.z) : ''}
  </div>`
      : '<p>Add an area to include it in the review.</p>';
    $('edit').innerHTML =
      `<div class="pj-tools"><strong>${selected} ${n ? index + 1 + ' / ' + n : ''}</strong><span class="pj-spacer"></span>${button('add', '+ Add', undefined, n >= (isProj ? 32 : 24)) + button('delete', 'Remove', undefined, n <= min)}</div>
  ${n ? `<select id="pj-selected" aria-label="${selected}">${options(names, index)}</select>` : ''}
  ${isProj ? presets(['line', 'arc', 'wings']) : isArt() ? presets(['diamond', 'wave', 'star']) : ''}
  ${isArt() ? ildPanel() : ''}
  ${fields}
  ${isArt() ? `<label><input type="checkbox" id="pj-closed" ${d.closed ? 'checked' : ''}> Join last to first</label>${units('radius', 'Artwork size %', d.radius, 200, 0.01, 0.5)}` : ''}
  ${tab === 'path' ? `<div class="pj-pair">${units('depth', 'Drawing plane · m', d.depth, l, -1) + units('beats', 'Loop · beats', d.beats, 1, 1, 128, 1)}</div><p>Motion eases between points, then loops. Each clip’s speed multiplies the base tempo.</p>` : ''}
  ${isZone ? '<p>Set the left, upper, downstage corner. Negative upstage distances extend into the house. Verify all example areas against your venue.</p>' : ''}`;
    $('clips').innerHTML =
      `<strong>Timeline</strong>${inserted ? '<p>Applying adds a simulated laser clip at the start of this show.</p>' : ''}
  <label><input type="checkbox" id="pj-all" ${d.clipIds.length ? '' : 'checked'}> All laser clips</label>
  <div class="pj-list">${clips.map((c, i) => `<label><input type="checkbox" data-clip="${i}" ${projectionFor(d, c) ? 'checked' : ''}>${clock(c.start, true)} · ${esc(c.name)}${c.enabled ? '' : ' · muted'}</label>`).join('')}</div>`;
    $('clips').querySelector('.pj-list')!.scrollTop = top;
    review();
    draw();
  }
  let flaggedZones = new Set<number>(),
    flaggedSources = new Set<number>();
  function review() {
    const report = projectionReview(d, { ...show, effects });
    const hits = report.conflicts;
    flaggedZones = new Set(hits.map((c) => c.zone - 1));
    flaggedSources = new Set(hits.map((c) => c.projector - 1));
    const missing = report.missingAreas;
    $('risk').innerHTML =
      `<div class="pj-tools"><strong>Local zones · ${hits.length ? hits.length + ' potential overlaps' : missing.length ? 'Incomplete area review' : 'No modeled overlaps found'}</strong><span class="pj-spacer"></span>${tab !== 'zones' ? button('review', 'Review areas') : ''}${button('audience', 'Audience review')}</div>
  ${missing.length ? `<p>Missing areas · ${missing.join(', ')}</p>` : ''}
  ${report.missing.length ? `<p>${report.missing.length} linked clips missing. Review the timeline selection.</p>` : ''}
  ${hits.length ? `<div class="pj-list">${hits.map((c) => button('zone-' + (c.zone - 1), esc(c.source) + ' → ' + esc(c.area))).join('')}</div>` : ''}
  <p>${clips.length > report.clips.length ? `${clips.length - report.clips.length} unlinked clips excluded. ` : ''}Local zones exclude uphill seating. Open Audience review to inspect elevations. Example zones require specialist review. No exposure assessment or safety clearance.</p>`;
    root.querySelector<HTMLButtonElement>('[data-pj=undo]')!.disabled = !history.length;
  }
  function draw() {
    const top = overhead(),
      art = isArt();
    const xy = (p: Dot, z = 0) => [fmt(680 * p.x), fmt(390 * (top ? (1 - z) / 2 : p.y))];
    const line = (pts: number[][], stroke: string, width: number, dash = '', close = false) =>
      `<polyline points="${pts.map((a) => a.join(',')).join(' ')} ${close ? pts[0].join(',') : ''}" stroke="${stroke}" stroke-width="${width}" stroke-dasharray="${dash}" fill="none" stroke-linejoin="round" />`;
    const handle = (at: number[], i: number, label: string) =>
      `<g data-handle="${i}" transform="translate(${at.join(' ')})"><circle r="14" fill="transparent"/><circle r="${i === index ? 8 : 6}" fill="${i === index ? '#fff' : '#86f6e4'}" stroke="#223047" stroke-width="2"/><text y="-12" text-anchor="middle">${esc(label)}</text></g>`;
    let body = '';
    if (!art) {
      for (const [i, z] of d.zones.entries()) {
        const [x, y] = xy(z, z.z + z.d),
          color = colors[z.kind];
        if (flaggedZones.has(i))
          body += `<rect data-overlap="zone" x="${x}" y="${y}" width="${680 * z.w}" height="${390 * (top ? z.d / 2 : z.h)}" fill="none" stroke="#ff796e" stroke-width="4" stroke-dasharray="7 4"/>`;
        body += `<rect x="${x}" y="${y}" width="${680 * z.w}" height="${390 * (top ? z.d / 2 : z.h)}" fill="${color}" fill-opacity=".105" stroke="${color}" stroke-opacity=".7"/><text x="${x + 6}" y="${y + 17}" fill="${color}">${esc(z.name.slice(0, 22))}</text>`;
      }
      if (top)
        body +=
          line(
            [
              [0, 195],
              [680, 195],
            ],
            '#8192ae',
            1,
            '6 4',
          ) + '<text x="6" y="212">Apron</text>';
      body += line(
        d.path.map((p) => xy(p, d.depth)),
        '#c5b4ff',
        1.6,
        '6 4',
        true,
      );
      const color = clips.find((f) => projectionFor(d, f))?.color ?? '#9dfde8';
      for (const [i, p] of d.projectors.entries()) {
        const center = projectionCenter(d, p, beat * d.beats),
          from = xy(p, p.z);
        const shape = d.art.map((a) =>
          xy({ x: center.x + (2 * a.x - 1) * d.radius, y: center.y + (2 * a.y - 1) * d.radius }, d.depth),
        );
        body += `<g opacity="${tab === 'projectors' && i === index ? 0.72 : 0.17}">${shape.map((to) => line([from, to], color, 0.9)).join('')}</g>`;
        body += line(shape, color, 1.7, '', d.closed);
        body += `<rect x="${from[0] - 8}" y="${from[1] - 6}" width="16" height="12" rx="3" fill="#243344" stroke="#afc6df"/>`;
        if (flaggedSources.has(i))
          body += `<circle data-overlap="source" cx="${from[0]}" cy="${from[1]}" r="12" stroke="#ff796e" stroke-width="2" fill="none"/>`;
      }
    } else
      body += line(
        d.art.map((p) => xy(p)),
        '#77ead5',
        2.4,
        '',
        d.closed,
      );
    const handles = view()
      .map((p, i) =>
        handle(
          xy(p, 'z' in p ? p.z + ('d' in p ? p.d / 2 : 0) : d.depth),
          i,
          tab === 'projectors' ? d.projectors[i].name.slice(0, 9) : String(i + 1),
        ),
      )
      .join('');
    svg.innerHTML = `<defs><pattern id="pj-grid" width="34" height="39" patternUnits="userSpaceOnUse"><path d="M34 0H0V39" fill="none" stroke="#29374d" stroke-width="1"/></pattern></defs><rect width="680" height="390" fill="url(#pj-grid)" stroke="#3c465c"/>${body}${handles}`;
    $('beat').textContent = fmt(beat * d.beats).toFixed(1) + ' / ' + fmt(d.beats) + ' beats';
    $<HTMLInputElement>('time').value = String(beat);
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(raf);
    root.querySelector<HTMLButtonElement>('[data-pj=play]')!.textContent = 'Play loop';
  }
  function insert(point?: Dot) {
    if (view().length >= (tab === 'projectors' ? 32 : 24)) return;
    const p = point ?? { x: 0.48, y: 0.28 };
    if (tab === 'projectors')
      d.projectors.push({
        ...p,
        name: Array.from({ length: 32 }, (_, i) => 'P' + String(i + 1).padStart(2, '0')).find(
          (name) => !d.projectors.some((p) => p.name === name),
        )!,
        z: 0.65,
        phase: 0,
      });
    else if (tab === 'zones')
      d.zones.push({ x: 0.42, y: 0.67, z: 0.12, w: 0.16, h: 0.33, d: 0.18, name: 'Crew area', kind: 'crew' });
    else {
      d[tab].splice(++index, 0, p);
      return;
    }
    index = view().length - 1;
  }
  let drag = false;
  function position(e: PointerEvent) {
    const m = svg.getScreenCTM()!;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: clip(p.x / 680), y: clip(p.y / 390) };
  }
  svg.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const el = (e.target as Element).closest<SVGGElement>('[data-handle]');
    if (document.activeElement instanceof HTMLInputElement && root.contains(document.activeElement))
      document.activeElement.blur();
    if (!el) {
      if (tab === 'art' || (tab === 'path' && !plan)) {
        undoPoint();
        insert(position(e));
        render();
      }
      return;
    }
    e.preventDefault();
    index = Number(el.dataset.handle);
    svg.setPointerCapture(e.pointerId);
    drag = false;
    render();
  };
  svg.onpointermove = (e) => {
    if (!svg.hasPointerCapture(e.pointerId)) return;
    if (!drag) {
      undoPoint();
      drag = true;
    }
    const p = position(e),
      obj = view()[index];
    obj.x = clip(p.x, 0, 'w' in obj ? 1 - obj.w : 1);
    if (!overhead()) obj.y = clip(p.y, 0, 'h' in obj ? 1 - obj.h : 1);
    else if ('d' in obj) obj.z = clip(1 - p.y * 2 - obj.d / 2, -1, 1 - obj.d);
    else if ('z' in obj) obj.z = clip(1 - p.y * 2);
    else d.depth = 1 - p.y * 2;
    draw();
  };
  svg.onlostpointercapture = () => {
    drag = false;
    render();
  };
  root.oninput = (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'pj-time') {
      stop();
      beat = t.valueAsNumber;
      draw();
    }
  };
  root.onchange = async (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'pj-time') return;
    error('');
    if (t.id === 'pj-ildfile') {
      const f = t.files?.[0];
      if (!f) return;
      const token = ++readId;
      try {
        if (f.size > ildByteLimit) throw Error('Select an ILDA file up to 4 MB.');
        const data = await f.arrayBuffer();
        if (!root.isConnected || token !== readId || !isArt()) return;
        ild = readIld(data);
        frameIndex = ild.findIndex((frame) => frame.strokes.length);
        strokeIndex = 0;
        render();
      } catch (err) {
        if (root.isConnected && token === readId) error(err);
      }
      t.value = '';
      return;
    }
    if (t.id === 'pj-ildframe' || t.id === 'pj-ildstroke') {
      if (t.id === 'pj-ildframe') {
        frameIndex = Number(t.value);
        strokeIndex = 0;
      } else strokeIndex = Number(t.value);
      return render();
    }
    if (t.id === 'pj-selected') {
      index = +t.value;
      return render();
    }
    if (t.id === 'pj-file') {
      const f = t.files?.[0];
      if (!f) return;
      try {
        if (f.size > 4000000) throw Error('Select a review file under 4 MB.');
        const parsed = JSON.parse(await f.text());
        if (!root.isConnected) return;
        const incoming = parsed?.design ?? parsed;
        validateProjection(incoming);
        ild = [];
        ++readId;
        undoPoint();
        d = incoming;
        index = 0;
        render();
      } catch (err) {
        error(err);
      }
      t.value = '';
      return;
    }
    undoPoint();
    const obj = view()[index];
    try {
      if (t.dataset.num) {
        const k = t.dataset.num;
        if (!Number.isFinite(t.valueAsNumber)) throw Error('Enter a number.');
        const raw = clip(t.valueAsNumber, +t.min, +t.max) / Number(t.dataset.scale);
        const value =
          k === 'radius'
            ? clip(raw, 0.01, 0.5)
            : k === 'beats'
              ? raw
              : clip(raw, k === 'z' || k === 'depth' ? -1 : 0, k === 'd' ? 2 : 1);
        Object.assign(['depth', 'radius', 'beats'].includes(k) ? d : obj, { [k]: value });
      } else if (t.id === 'pj-name' && 'name' in obj) obj.name = t.value.trim();
      else if (t.id === 'pj-kind' && 'kind' in obj) obj.kind = t.value as ZoneKind;
      else if (t.id === 'pj-closed') d.closed = t.checked;
      else if (t.id === 'pj-all') d.clipIds = t.checked ? [] : [clips[0].id];
      else if (t.dataset.clip !== undefined) {
        const id = clips[+t.dataset.clip].id;
        const set = new Set(d.clipIds.length ? d.clipIds : clips.map((c) => c.id));
        if (t.checked) set.add(id);
        else set.delete(id);
        if (!set.size) throw Error('Leave at least one clip selected.');
        d.clipIds = [...set];
      }
      validateProjection(d);
      if (t.dataset.num || t.id === 'pj-name') {
        // Preserve focus and pending clicks when a form field loses focus.
        if (t.dataset.num) {
          const key = t.dataset.num;
          const n = Reflect.get(['depth', 'radius', 'beats'].includes(key) ? d : obj, key);
          t.value = String(fmt(n * Number(t.dataset.scale)));
          if (tab === 'zones') {
            const z = d.zones[index];
            const max: Record<string, number> = {
              x: (1 - z.w) * w,
              y: (1 - z.h) * h,
              z: (1 - z.d) * l,
              w: (1 - z.x) * w,
              h: (1 - z.y) * h,
              d: (1 - z.z) * l,
            };
            for (const input of root.querySelectorAll<HTMLInputElement>('[data-num]'))
              input.max = String(fmt(max[input.dataset.num!]));
          }
        } else if ('name' in obj) $<HTMLSelectElement>('selected').options[index].text = obj.name;
        review();
        draw();
        return;
      }
    } catch (err) {
      d = history.pop()!;
      error(err);
    }
    render();
  };
  root.onclick = (e) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('[data-pj]');
    if (!btn || btn.disabled) return;
    error('');
    const cmd = btn.dataset.pj!;
    const [key, value] = cmd.split('-');
    if (key === 'audience') {
      stop();
      try {
        validateProjection(d);
        const clip = clips.find((c) => projectionFor(d, c));
        if (!clip) throw Error('Choose a laser clip in this show first.');
        openAudience({ ...show, projection: d, effects }, { clipId: clip.id });
      } catch (err) {
        error(err);
      }
      return;
    }
    if (key === 'play') {
      if (playing) return stop();
      playing = true;
      btn.textContent = 'Pause';
      let last = performance.now();
      function loop(now: number) {
        if (!playing || !dialog.open || !root.isConnected) return;
        if (now - last >= 32) {
          beat = (beat + ((now - last) * show.bpm) / (60000 * d.beats)) % 1;
          last = now;
          draw();
        }
        raf = requestAnimationFrame(loop);
      }
      raf = requestAnimationFrame(loop);
      return;
    }
    if (key === 'import') return $('file').click();
    if (key === 'ildopen') return $('ildfile').click();
    if (key === 'ildcancel' || key === 'ilduse') {
      const stroke = selectedStroke();
      if (key === 'ilduse' && stroke) {
        undoPoint();
        d.art = structuredClone(stroke.art);
        d.closed = stroke.closed;
        index = 0;
      }
      ild = [];
      return render();
    }
    if (key === 'ildsave') {
      try {
        const clip = clips.find((c) => projectionFor(d, c));
        if (!clip) throw Error('Choose a timeline clip first.');
        download('Artwork.schematic.ild', writeIld(d.art, d.closed, clip.color), 'application/octet-stream');
      } catch (err) {
        error(err);
      }
      return;
    }
    if (key === 'export')
      return download(
        'projection-review.json',
        JSON.stringify(projectionReview(d, { ...show, effects }), null, 2),
      );
    if (key === 'apply' || key === 'reset') {
      try {
        if (ild.length && key === 'apply')
          throw Error('Use a stroke or cancel the ILDA import before applying.');
        if (key === 'apply') {
          validateProjection(d);
          if (!clips.some((c) => projectionFor(d, c))) throw Error('Select a clip in this show.');
          save(d, effects);
        } else save(undefined, show.effects ?? []);
        dialog.close();
      } catch (err) {
        error(err);
      }
      return;
    }
    if (key === 'tab' || key === 'review') {
      tab = key === 'review' ? 'zones' : (value as Tab);
      if (!isArt()) {
        ild = [];
        ++readId;
      }
      index = 0;
      if (tab === 'zones') plan = true;
      if (tab === 'path') plan = false;
    } else if (key === 'zone') {
      tab = 'zones';
      index = +value;
      plan = true;
    } else if (key === 'front' || key === 'plan') plan = key === 'plan';
    else if (key === 'undo') d = history.pop() ?? d;
    else {
      undoPoint();
      if (key === 'add') insert();
      if (key === 'delete') view().splice(index, 1);
      if (key === 'preset') {
        if (tab === 'projectors') {
          const next = makeFormation(value as Formation, d.projectors.length);
          d.projectors = next.map((p, i) => ({ ...p, name: d.projectors[i].name }));
        } else Object.assign(d, makeMotif(value as Motif));
      }
    }
    render();
  };
  dialog.addEventListener(
    'close',
    () => {
      stop();
      root.replaceChildren();
    },
    { once: true },
  );
  render();
}
