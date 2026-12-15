import {
  activePhotometry,
  beamResponse,
  maxReadings,
  photometricReading,
  photometryIssue,
  photometryMode,
  referencePhotometry,
  type BeamProfile,
  type Photometry,
  type PhotometricSample,
} from './photometry';
import { lens } from './heads';
import type { Fixture } from './model';
import { esc } from './ui';

const numericField =
  (repeated: boolean) =>
  (key: string, label: string, value?: number, min = 0, max = 1e8) =>
    `<label>${label}<input ${repeated ? 'data-lx="' : 'id="eq-lx-'}${key}" type="number" step="any" min="${min}" max="${max}" value="${value ?? ''}"></label>`;
const field = numericField(false);
const column = numericField(true);

const row = (sample?: PhotometricSample) =>
  `<div class="lx-row">
    ${column('beam', 'Beam °', sample?.zoom, 0.1, 120)}
    ${column('field', 'Field °', sample?.field, 0.1, 140)}
    ${column('full', 'Full lx', sample?.lux, 0.001)}
    ${column('half', '50% lx', sample?.half)}
    <button type="button" title="Remove reading" aria-label="Remove reading">×</button>
  </div>`;
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 5 });

export function photometrySettings(f: Fixture) {
  if (f.ledCount !== 1) return '';
  const active = activePhotometry(f),
    reference = referencePhotometry(f);
  const p = active ?? reference;
  const zoom = lens(f);
  const angle = p && (zoom < p.samples[0].zoom || zoom > p.samples.at(-1)!.zoom) ? p.samples[0].zoom : zoom;
  return `<details id="eq-lx">
    <summary>Photometry · <span id="eq-lx-state">${active ? 'In use' : reference ? 'Ayrton reference' : 'Add readings'}</span></summary>
    <div class="lx-content">
      <div class="lx-source">
        <label>Source, lens and operating mode<input id="eq-lx-source" type="text" maxlength="160" placeholder="Report, date or instrument" value="${esc(p?.source ?? '')}"></label>
        ${field('distance', 'Measured at m', p?.distance ?? 10, 0.1, 1000)}
      </div>
      ${reference ? '<small>Rivale starting data use Stage white readings at 10 m and nominal openings. The 10% field is estimated at 1.25×. Replace it with measured angles when available.</small>' : ''}
      <small>Open white at 100% dimmer. Use full beam and field angles at 50% and 10% intensity. Optional half-level lux sets the dimmer midpoint.</small>
      <div id="eq-lx-rows">${p ? p.samples.map(row).join('') : row()}</div>
      <div class="lx-actions"><button type="button" id="eq-lx-add" class="box">+ Reading</button>
      <button type="button" id="eq-lx-example">${reference ? 'Reset to reference' : 'Load example'}</button></div>
      <div class="lx-test">
        <div class="lx-result"><div><small>Estimated open white</small><strong id="eq-lx-result" role="status">—</strong><small id="eq-lx-cd"></small></div>
        <div id="eq-lx-graph"></div></div>
        <div class="lx-inputs">
          ${field('zoom', 'Test beam °', angle, 0.1, 120)}
          ${field('throw', 'Slant throw m', 20, 0.1, 10000)}
          ${field('level', 'Dimmer %', 100, 0, 100)}
          ${field('axis', 'Off axis °', 0, 0, 90)}
          ${field('incidence', 'Incidence °', 0, 0, 90)}
          ${field('meter', 'Observed lx', undefined, 0, 1e12)}
        </div>
        <small id="eq-lx-comparison"></small>
        <small id="eq-lx-status"></small>
      </div>
      <label class="eq-check"><input id="eq-lx-use" type="checkbox" ${active ? 'checked' : ''}>Use this fit in the stage preview</label>
      <div class="lx-actions"><button type="button" id="eq-lx-copy" class="box">Copy to matching heads</button><small id="eq-lx-copied"></small></div>
      <small>Test settings stay here. Measurements apply to this mode only. The stage uses its standard preview for out-of-range zoom, extra lenses and shaped beams. Uncheck to remove this fit.${f.photometry && !active ? ' An inactive fit from another mode will be replaced.' : ''}</small>
    </div>
  </details>`;
}

function chart(profile: BeamProfile, offAxis: number) {
  // Plot angular intensity relative to the centre at full dimmer. Incidence,
  // slant range and the observed meter reading do not change the beam shape.
  const { zoom, field } = profile;
  const points = Array.from({ length: 61 }, (_, i) => {
    const angle = ((Math.abs(i - 30) / 30) * field) / 2;
    return 5 + i * 3 + ',' + (58 - 50 * beamResponse(profile, angle)).toFixed(2);
  }).join(' ');
  const edge = (90 * zoom) / field;
  return `<svg role="img" aria-label="Relative angular intensity at full dimmer" viewBox="0 0 190 66">
    <path d="M5 58H185 M5 33H185 M5 53H185" stroke="#373f56"/>
    <polygon fill="#294458" points="5,58 ${points} 185,58"/>
    <polyline fill="none" stroke="#70decc" stroke-width="1.6" points="${points}"/>
    <path d="M${95 - edge} 33V59 M${95 + edge} 33V59" stroke="#b4abdd" stroke-dasharray="3 2"/>
    <path d="M${95 + (180 * offAxis) / field} 4V62" stroke="#f3ce76" stroke-width="2"/>
  </svg>`;
}

export function mountPhotometry(host: HTMLElement, fixtures: Fixture[], chosen: number, review: () => void) {
  const root = host.querySelector<HTMLElement>('#eq-lx');
  if (!root) return;
  const f = fixtures[chosen],
    mode = photometryMode(f),
    reference = referencePhotometry(f);
  const el = <T extends HTMLElement = HTMLInputElement>(id: string) => root.querySelector<T>('#eq-lx-' + id)!;
  const val = (id: string) => el(id).valueAsNumber;
  const enabled = el('use'),
    rows = el<HTMLElement>('rows'),
    status = el('status');
  const test = root.querySelector<HTMLElement>('.lx-test')!;
  const copy = el<HTMLButtonElement>('copy');
  // A generic slot count is not a manufacturer/model identity. Restrict
  // bulk application to catalog profiles and never overwrite another fit.
  const matches = () =>
    fixtures.flatMap((unit, i) =>
      i !== chosen &&
      unit.kind === f.kind &&
      unit.ledCount === 1 &&
      f.personality?.catalog &&
      photometryMode(unit) === mode &&
      !unit.photometry
        ? [i]
        : [],
    );
  const read = (): Photometry => ({
    mode,
    source: el('source').value.trim(),
    distance: val('distance'),
    samples: [...rows.children].map((item) => {
      const col = (key: string) => item.querySelector<HTMLInputElement>('[data-lx="' + key + '"]')!;
      const half = col('half');
      return {
        zoom: col('beam').valueAsNumber,
        field: col('field').valueAsNumber,
        lux: col('full').valueAsNumber,
        ...(half.value === '' && !half.validity.badInput ? {} : { half: half.valueAsNumber }),
      };
    }),
  });
  function paint(change: boolean) {
    const p = read();
    const modifiedReference =
      reference &&
      p.source === reference.source &&
      (p.distance !== reference.distance || JSON.stringify(p.samples) !== JSON.stringify(reference.samples));
    const error =
      photometryIssue(p) ??
      (modifiedReference ? 'Update the source to identify your custom measurements.' : undefined);
    const zoom = val('zoom'),
      distance = val('throw'),
      axis = val('axis'),
      level = val('level') / 100;
    const reading = photometricReading(p, zoom, distance, level, axis, val('incidence'));
    const meter = val('meter');
    el('graph').innerHTML = reading ? chart(reading.profile, axis) : '';
    el('result').textContent = reading ? fmt(reading.lux) + ' lx' : '—';
    el('cd').textContent = reading
      ? fmt(reading.candela) + ' cd · ' + (reading.interpolated ? 'Interpolated' : 'At sample')
      : '';
    el('comparison').textContent = reading
      ? 'Beam Ø ' +
        fmt(reading.beamDiameter) +
        ' m · Field Ø ' +
        fmt(reading.fieldDiameter) +
        ' m' +
        (Number.isFinite(meter) && meter >= 0
          ? ' · Predicted − observed ' + fmt(reading.lux - meter) + ' lx'
          : '')
      : '';
    status.textContent =
      error ??
      (!reading
        ? 'Check test values. Stay within measured zoom and half the field angle.'
        : (reading.closerThanReference ? 'Closer than the reference. Verify far-field behavior. ' : '') +
          'Assumes far-field throw, with incidence measured from the surface normal.');
    status.classList.toggle('warn', !reading || reading.closerThanReference);
    root!.toggleAttribute('data-invalid', !!error && enabled.checked);
    el('state').textContent = enabled.checked
      ? error
        ? 'Check readings'
        : 'In use'
      : reference && p.source === reference.source && !modifiedReference
        ? 'Ayrton reference'
        : 'Preview only';
    el('add').disabled = rows.children.length >= maxReadings;
    rows.querySelectorAll('button').forEach((b) => (b.disabled = rows.children.length === 1));
    const count = matches().length;
    copy.parentElement!.hidden = !count && !el('copied').textContent;
    copy.hidden = !count;
    copy.disabled = !count || !!error || !enabled.checked;
    copy.textContent = 'Copy to ' + count + ' uncalibrated ' + (count === 1 ? 'head' : 'heads');
    if (change) {
      if (!error || !enabled.checked) {
        const updated = { ...fixtures[chosen] };
        if (enabled.checked) updated.photometry = p;
        else delete updated.photometry;
        fixtures[chosen] = updated;
      }
      review();
    }
  }
  root.oninput = (e) => paint(!test.contains(e.target as Node) && (enabled.checked || e.target === enabled));
  rows.onclick = (e) => {
    const b = (e.target as Element).closest('button');
    if (b && rows.children.length > 1) {
      b.parentElement!.remove();
      paint(enabled.checked);
    }
  };
  el('add').onclick = () => {
    if (rows.children.length === maxReadings) return;
    rows.insertAdjacentHTML('beforeend', row());
    rows.lastElementChild!.querySelector('input')!.focus();
    paint(enabled.checked);
  };
  el('example').onclick = () => {
    const data = reference ?? {
      source: 'Synthetic example · no measurement',
      distance: 10,
      samples: [{ zoom: 12, field: 20, lux: 1000, half: 400 }],
    };
    el('source').value = data.source;
    el('distance').value = String(data.distance);
    rows.innerHTML = data.samples.map(row).join('');
    el('zoom').value = String(data.samples[0].zoom);
    paint(enabled.checked);
  };
  copy.onclick = () => {
    const p = read(),
      ids = matches();
    if (!enabled.checked || photometryIssue(p)) return;
    for (const i of ids) fixtures[i] = { ...fixtures[i], photometry: structuredClone(p) };
    el('copied').textContent = 'Copied to ' + ids.length + ' heads in this draft.';
    paint(true);
  };
  paint(false);
}
