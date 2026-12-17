import { canLimitZoom } from './fixtureRates';
import { type CadSpare } from './cadSpare';
import type { CadRouteNeed } from './cadRoute';
import type { Fixture, Show } from './model';
import { esc } from './ui';
import './cadSpare.css';

export function blockedSummary(need: CadRouteNeed) {
  const b = need.blocked;
  if (!b) return need.reason ?? '';
  return (
    [
      [b.muted, 'muted'],
      [b.staged, 'already staged'],
      [b.claimed, 'in use'],
      [b.incompatible, 'incompatible'],
      [b.linked, 'unavailable on another playback'],
    ]
      .filter(([n]) => n)
      .map(([n, label]) => n + ' ' + label)
      .join(' · ') || 'No other fixtures in this rig'
  );
}

export function spareEditor(
  host: HTMLElement,
  show: Show,
  from: Fixture,
  spare: CadSpare | undefined,
  missing: CadRouteNeed[],
  controls: {
    add: () => void;
    available: () => CadSpare;
    change: (value: CadSpare | undefined) => void;
    dirty: () => void;
  },
) {
  const get = <T extends HTMLElement = HTMLButtonElement>(id: string) => host.querySelector<T>('#mi-' + id)!;
  if (!spare) {
    if (!missing.length || missing.some((n) => !n.blocked)) return;
    const first = missing[0];
    host.innerHTML = `<section class="extra-intro"><div><h3>No free fixture for ${esc(first.label)}</h3>
   <p>${esc(blockedSummary(first))}. You can request another ${esc(from.personality!.name)} for rehearsal.</p></div>
   <button type="button" class="primary" id="mi-add-spare">Plan extra fixture</button></section>`;
    get('add-spare').onclick = controls.add;
    return;
  }
  const { width, height, depth } = show.venue;
  const slots = from.personality!.channels.length;
  const field = (key: keyof CadSpare, label: string, max: number, patch = false) =>
    `<label>${label}<input type="number" id="mi-spare-${key}" value="${spare[key]}" min="${patch ? 1 : 0}" max="${max}" required step="${patch ? 1 : 'any'}"></label>`;
  const w = 344,
    h = 141,
    scale = Math.min((w - 26) / width, (h - 20) / depth);
  const left = (w - width * scale) / 2,
    top = (h - depth * scale) / 2;
  const px = (x: number) => left + x * scale,
    py = (z: number) => h - top - z * scale;
  const sx = px(from.x * width),
    sy = py(from.depth * depth);
  host.innerHTML = `<section>
 <div class="adapt-line"><div><h3>Extra fixture · ${esc(from.personality!.name)}</h3>
 <p>${esc(from.personality!.mode)} · ${slots} DMX slots · Starts muted</p></div>
 <button type="button" class="box" id="mi-remove-spare">Remove extra</button></div>
 <div class="extra-layout">
 <div><div class="extra-plot">
 <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Rig from above. Use the position fields or drag to place the extra fixture.">
 <defs><pattern id="extra-grid" width="${scale * Math.max(1, Math.ceil(14 / scale))}" height="${scale * Math.max(1, Math.ceil(14 / scale))}" patternUnits="userSpaceOnUse" x="${left}" y="${h - top}">
 <path d="M1000 0H0V1000" stroke="#353946" fill="none" stroke-width="1.5"/></pattern></defs>
 <rect x="${left}" y="${top}" width="${width * scale}" height="${depth * scale}" fill="url(#extra-grid)" stroke="#515568"/>
 ${show.fixtures.map((f) => `<circle cx="${px(f.x * width)}" cy="${py(f.depth * depth)}" r="1.9" fill="${f.enabled ? '#abb2c6' : '#555968'}"/>`).join('')}
 <circle cx="${sx}" cy="${sy}" r="5.5" stroke="#161626" fill="#c1a2ff"/>
 <line x1="${sx}" y1="${sy}" stroke="#72f0df" stroke-dasharray="3 2"/>
 <g id="extra-dot"><circle r="9" fill="#72f0df33" stroke="#72f0df"/><circle r="4.5" fill="#72f0df" stroke="#151824"/></g>
 </svg></div>
 <div class="extra-key"><span>● Source</span><span>◉ Extra</span><small></small></div></div>
 <div class="extra-details">
 <p>Drag in the plan or enter metres from front left.</p>
 <div class="extra-fields">${field('x', 'X', width)}${field('depth', 'Depth', depth)}${field('height', 'Height', height)}</div>
 <div class="extra-fields">${field('universe', 'Universe', 32768, true)}${field('start', 'Start', 513 - slots, true)}<label>End<output></output></label></div>
 ${canLimitZoom(from) ? `<div class="extra-fields"><label>Zoom limit (°/s)
 <input type="number" id="mi-spare-zoomRate" step="any" min="0.01" max="3600" inputmode="decimal" placeholder="Unknown" value="${spare.zoomRate??''}"></label>
 <small>Optional. Applies to this spare across all cues. Check the actual lens on site.</small></div>` : ''}
 <div class="extra-actions">
 <button type="button" id="mi-find-slots">Find free slots</button>
 <span id="mi-slot-message" aria-live="polite"></span>
 <button type="button" class="primary" id="mi-update-spare" disabled>Update plan</button></div>
 </div></div></section>`;
  const svg = host.querySelector('svg')!;
  const input = (key: keyof CadSpare) => get<HTMLInputElement>('spare-' + key);
  const read = (): CadSpare => ({
    x: input('x').valueAsNumber,
    depth: input('depth').valueAsNumber,
    height: input('height').valueAsNumber,
    universe: input('universe').valueAsNumber,
    start: input('start').valueAsNumber,
    ...(input('zoomRate')?.value || input('zoomRate')?.validity.badInput ? {zoomRate:input('zoomRate').valueAsNumber} : {}),
  });
  const draw = () => {
    const p = read(),
      x = px(p.x),
      y = py(p.depth);
    const valid =
      p.x >= 0 && p.x <= width && p.depth >= 0 && p.depth <= depth && p.height >= 0 && p.height <= height;
    host.querySelector('output')!.textContent = input('start').validity.valid
      ? String(p.start + slots - 1)
      : '—';
    host.querySelector('.extra-key small')!.textContent = valid
      ? Math.hypot(
          from.x * width - p.x,
          from.depth * depth - p.depth,
          (1 - from.y) * height - p.height,
        ).toFixed(2) + ' m apart'
      : 'Outside stage';
    const line = svg.querySelector('line')!;
    const dot = svg.querySelector('#extra-dot')!;
    for (const item of [line, dot]) item.setAttribute('visibility', valid ? 'visible' : 'hidden');
    if (!valid) return;
    line.setAttribute('x2', String(x));
    line.setAttribute('y2', String(y));
    dot.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
  };
  const edit = () => {
    get('slot-message').textContent = '';
    controls.dirty();
    get('update-spare').disabled = false;
    draw();
  };
  host.oninput = edit;
  get('find-slots').onclick = () => {
    const { universe, start } = controls.available();
    input('universe').value = String(universe);
    input('start').value = String(start);
    edit();
    get('slot-message').textContent = slots + ' free slots found';
  };
  const place = (e: PointerEvent) => {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    const clamp = (n: number, max: number) => String(Math.min(max, Math.max(0, Math.round(n * 100) / 100)));
    input('x').value = clamp((x - left) / scale, width);
    input('depth').value = clamp((h - top - y) / scale, depth);
    edit();
  };
  svg.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    place(e);
  };
  svg.onpointermove = (e) => {
    if (svg.hasPointerCapture(e.pointerId)) place(e);
  };
  get('remove-spare').onclick = () => controls.change(undefined);
  get('update-spare').onclick = () => controls.change(read());
  draw();
}
