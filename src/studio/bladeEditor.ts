import { activeBlades, bladeIssue, projectedBlades, type BladeFit } from './bladeCalibration';
import { bladeNames, frameArea, framePolygon } from './framing';
import type { Fixture, Show } from './model';
import { nativeMap, type NativeFrame } from './nativeFrame';
import { trackingAt } from './tracking';
import { esc, opts } from './ui';

/** These values are an editable diagram, never a bundled factory calibration. */
function example(f: Fixture, arc: number): BladeFit {
  return {
    catalog: f.personality!.catalog!,
    source: 'Example only · linear travel',
    diameter: 1000,
    zero: 0,
    negative: -arc,
    positive: arc,
    blades: bladeNames.map((_, edge) => ({ edge, swap: false, a: { full: 1000 }, b: { full: 1000 } })),
  };
}
const number = (id: string, name: string, value: number | undefined, angle = false) =>
  `<input id="eq-b-${id}" aria-label="${name}" type="number" min="${angle ? -180 : 0}" max="${angle ? 180 : 200000}" step="any" value="${value ?? ''}" placeholder="Auto">`;
const stations = ['0', '1', '2', '3'];
const edges = Object.fromEntries(bladeNames.map((label, i) => [i, label]));

export function bladeSettings(f: Fixture) {
  const map = nativeMap(f.personality);
  if (!map || f.kind !== 'moving_head') return '';
  const active = activeBlades(f);
  const fit = active ?? example(f, map.arc);
  return `<details id="eq-blades">
    <summary>Blade calibration · <span id="eq-b-state">${active ? 'In use' : 'Preview only'}</span></summary>
    <div class="eq-b-fields">
    <div class="eq-b-scope">
      <div id="eq-b-projection"></div>
      <div><label>Test aperture<select id="eq-b-test">
        <option value="slope">Blade 1 · angled</option><option value="box">Four edges</option>
        <option value="cue">Current cue · tracked</option>
        ${stations.map((i) => `<option value="${i}">Blade ${+i + 1} · parallel</option>`).join('')}
      </select></label>
      <label class="eq-range">Travel<input type="range" id="eq-b-travel" min="0" max="100" value="35"><output></output></label>
      <label class="eq-range">Turn<input type="range" id="eq-b-turn" min="-100" max="100" value="0"><output></output></label>
      </div>
    </div>
    <small>Test controls only change this diagram. Program the show in Tracking → Blades.</small>
    <div class="eq-b-data">
      <label>Measurement source<input id="eq-b-source" type="text" maxlength="96" value="${esc(fit.source)}"></label>
      <label>Open Ø (mm)${number('diameter', 'Open diameter in mm', fit.diameter)}</label>
    </div>
    <div class="eq-b-angles">${(['zero', 'negative', 'positive'] as const)
      .map((key, i) => {
        const name = ['Neutral °', '−100% Δ°', '+100% Δ°'][i];
        return `<label>${name}${number(key, name, fit[key], true)}</label>`;
      })
      .join('')}</div>
    <small>Clockwise is positive. Enter each stop as a change from neutral. The example uses nominal ±${map.arc}° and an illustrative 1 m beam.</small>
    <div class="eq-b-table">
      <span>Blade</span><span>Edge</span><span>Flip</span><span>A mm</span><span>B mm</span>
      ${fit.blades
        .map(
          ({ edge, swap, a, b }, i) => `
        <b>${i + 1}</b><select id="eq-b-${i}edge" aria-label="Blade ${i + 1} edge">${opts(edges, edge)}</select>
        <input type="checkbox" id="eq-b-${i}swap" aria-label="Flip blade ${i + 1} ends" ${swap ? 'checked' : ''}>
        ${number(i + 'a', 'Blade ' + (i + 1) + ' A full mm', a.full)}${number(i + 'b', 'Blade ' + (i + 1) + ' B full mm', b.full)}
      `,
        )
        .join('')}
    </div>
    <small>On a perpendicular reference image, measure inward from the open edge at full travel. Read A then B clockwise (top edge, left to right). Flip if reversed. Use the edge line extended to each side of the diameter.</small>
    <details><summary>Optional 50% readings · nonlinear travel</summary>
      <div class="eq-b-half"><span>Blade</span><span>A mm</span><span>B mm</span>
        ${fit.blades.map(({ a, b }, i) => `<b>${i + 1}</b>${number(i + 'ah', 'Blade ' + (i + 1) + ' A half mm', a.half)}${number(i + 'bh', 'Blade ' + (i + 1) + ' B half mm', b.half)}`).join('')}
      </div><small>Leave blank for linear travel. Each reading anchors the curve halfway through motor travel.</small>
    </details>
    <label class="eq-check"><input type="checkbox" id="eq-b-use" ${active ? 'checked' : ''}>Use for this fixture and mode</label>
    <small id="eq-b-status" role="status"></small>
    <small>Native moves take precedence over generic preview cuts. No output bytes change.${f.bladeFit && !active ? ' Applying a new fit replaces the inactive one from another mode.' : ''}</small>
    </div>
  </details>`;
}

export function mountBladeEditor(
  host: HTMLElement,
  show: Show,
  f: Fixture,
  cue: number,
  update: (fit: BladeFit | undefined, invalid: boolean) => void,
) {
  const root = host.querySelector<HTMLElement>('#eq-blades');
  if (!root) return;
  const input = (id: string) => root.querySelector<HTMLInputElement>('#eq-b-' + id)!;
  const value = (id: string) => input(id).valueAsNumber;
  const enabled = input('use');
  const status = input('status');
  const test = input('test');
  const projection = input('projection');
  const preview = root.querySelector<HTMLElement>('.eq-b-scope')!;
  const readEnd = (id: string) => ({
    full: value(id),
    ...(input(id + 'h').value === '' && !input(id + 'h').validity.badInput ? {} : { half: value(id + 'h') }),
  });
  const read = (): BladeFit => ({
    catalog: f.personality!.catalog!,
    source: input('source').value.trim(),
    diameter: value('diameter'),
    zero: value('zero'),
    negative: value('negative'),
    positive: value('positive'),
    blades: stations.map((i) => ({
      edge: Number(input(i + 'edge').value),
      swap: input(i + 'swap').checked,
      a: readEnd(i + 'a'),
      b: readEnd(i + 'b'),
    })),
  });
  function pose(): NativeFrame {
    const n = value('travel') / 100;
    const turn = value('turn') / 100;
    if (test.value === 'cue')
      return show.cues[cue] ? (trackingAt(show.cues, show.cues[cue])?.get(f.id) ?? {}) : {};
    const result: NativeFrame = { moduleturn: turn };
    for (let i = 0; i < 4; i++) {
      const slope = test.value === 'slope' && !i;
      if (slope || test.value === 'box' || Number(test.value) === i) {
        Object.assign(result, { ['blade' + (i + 1) + 'a']: n, ['blade' + (i + 1) + 'b']: slope ? n / 4 : n });
      }
    }
    return result;
  }
  function paint(changed: boolean) {
    const fit = read();
    const error = bladeIssue(fit);
    for (const id of ['travel', 'turn']) {
      const slider = input(id);
      slider.disabled = test.value === 'cue';
      slider.nextElementSibling!.textContent = slider.disabled ? 'Cue' : slider.value + '%';
    }
    if (error) projection.textContent = 'Check values';
    else {
      const frame = projectedBlades(fit, pose());
      const polygon = framePolygon(frame);
      const points = polygon.map((p) => p.x.toFixed(5) + ',' + p.y.toFixed(5)).join(' ');
      const label = +(100 * frameArea(frame, polygon)).toFixed(1) + '% open';
      projection.innerHTML = `<svg viewBox="-1.1 -1.1 2.2 2.2" role="img" aria-label="Blade projection · ${label}">
        <circle r="1" fill="#131823" stroke="#6a748b" stroke-width=".02"/>
        ${points ? '<polygon points="' + points + '" fill="#88eadb"/>' : ''}
        <path d="M-1 0H1 M0 -1V1" fill="none" stroke="#384663" stroke-width=".012" stroke-dasharray=".06 .04"/>
      </svg><output>${label}</output>`;
    }
    input('state').textContent = enabled.checked ? (error ? 'Check readings' : 'In use') : 'Preview only';
    status.textContent =
      error ??
      (enabled.checked
        ? 'Apply to store these readings with the show.'
        : 'Enable to save measurements. Unchecked, Apply removes the current fit.');
    status.classList.toggle('warn', !!error);
    root!.toggleAttribute('data-invalid', !!error && enabled.checked);
    if (changed) update(enabled.checked ? fit : undefined, !!error && enabled.checked);
  }
  root.oninput = (e) =>
    paint(!preview.contains(e.target as Node) && (enabled.checked || e.target === enabled));
  paint(false);
}
