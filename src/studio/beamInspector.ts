import { frameName } from './framing';
import { sampleChoreography } from './choreography';
import { beamControls, beamDefault } from './beamControl';
import type { Fixture, Layer } from './model';
import { range, icon } from './ui';
import './beamInspector.css';

type Role = 'iris' | 'frost';
const fallback = (key: Role) => (key === 'iris' ? 1 : 0);
export function selectedHeads(fixtures: Fixture[], layer?: Layer) {
  const mask = layer?.mask && new Set(layer.mask);
  return fixtures.filter(
    (f) =>
      (f.kind === 'moving_head' || f.kind === 'spot') &&
      (!layer || (mask ? mask.has(f.id) : layer.target === 'all' || layer.target === f.group)),
  );
}

function miniature(layer: Layer, key: Role, label: string) {
  const c = layer.choreography!;
  let previous = 0;
  const line = c.keys
    .map((k, i) => {
      const x = +((k.at / c.beats) * 160).toFixed(2);
      const y = +(26 - (k[key] ?? layer[key] ?? fallback(key)) * 23).toFixed(2);
      const start = previous;
      previous = x;
      if (i === 0) return 'M0 ' + y;
      const ease = c.keys[i - 1].ease;
      if (ease === 'hold') return 'H' + x + 'V' + y;
      if (ease === 'linear') return 'L' + x + ' ' + y;
      const last = 26 - (c.keys[i - 1][key] ?? layer[key] ?? fallback(key)) * 23;
      return (
        'C' +
        (start + (x - start) / 3) +
        ' ' +
        last +
        ' ' +
        (x - (x - start) / 3) +
        ' ' +
        y +
        ' ' +
        x +
        ' ' +
        y
      );
    })
    .join(' ');
  return `<div class="beam-auto">
      <div><span>${label}</span><output>${Math.round((c.keys[0][key] ?? layer[key] ?? fallback(key)) * 100)}%</output></div>
      <button type="button" class="beam-lane" data-act="motion:${key}" title="Edit ${label} curve" aria-label="Edit ${label} curve">
      <svg viewBox="0 0 160 29" preserveAspectRatio="none" aria-hidden="true"><path d="${line} V29 H0Z" opacity=".11" fill="currentColor"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg><i></i></button></div>`;
}

export function refreshBeamCurve(layer: Layer, beat: number) {
  const c = layer.choreography;
  if (!c) return;
  const pane = document.querySelector<HTMLElement>('#right .beam-shape');
  if (!pane) return;
  const n = Math.max(0, beat) / c.beats;
  const at = c.loop ? n % 1 : Math.min(1, n);
  const values = sampleChoreography(layer, beat);
  for (const key of ['iris', 'frost'] as const) {
    const lane = pane.querySelector<HTMLElement>('[data-beam="' + key + '"] .beam-auto');
    if (!lane) continue;
    lane.querySelector('i')!.style.left = at * 100 + '%';
    lane.querySelector('output')!.textContent = Math.round(values[key] * 100) + '%';
    pane
      .querySelector<HTMLElement>('.beam-sample')!
      .style.setProperty(key === 'iris' ? '--aperture' : '--diffusion', String(values[key]));
  }
}
export function beamInspector(fixtures: Fixture[], layer?: Layer) {
  const targets = selectedHeads(fixtures, layer);
  if (!targets.length) return '';
  const defaults: Record<Role, Set<number>> = { iris: new Set(), frost: new Set() };
  const counts = { iris: 0, frost: 0 };
  const coverage: Record<Role, Set<string>> = { iris: new Set(), frost: new Set() };
  for (const f of targets) {
    const maps = f.personality ? beamControls(f.personality) : [];
    for (const key of ['iris', 'frost'] as const) {
      const map = maps.find((m) => m.key === key);
      const stop = map && beamDefault(f.personality!, map);
      defaults[key].add((layer ? f[key] : undefined) ?? stop ?? fallback(key));
      if (!map) continue;
      counts[key]++;
      if (map.fine !== undefined) coverage[key].add('16-bit travel');
      else if (map.stops) coverage[key].add(map.stops.length + ' stops');
      else if (map.range) {
        const [, , a, b] = map.range;
        coverage[key].add(Math.round(Math.min(a, b) * 100) + '–' + Math.round(Math.max(a, b) * 100) + '%');
      }
    }
  }
  const owner = layer ? 'layer' : 'fixture';
  const source = layer ?? targets[0];
  const one = (key: Role, label: string) => {
    const inherited = source[key] === undefined;
    const setting = source[key] ?? (defaults[key].size === 1 ? [...defaults[key]][0] : fallback(key));
    const description = counts[key]
      ? counts[key] +
        ' of ' +
        targets.length +
        ' mapped' +
        (coverage[key].size === 1 ? ' · ' + [...coverage[key]][0] : ' · mixed ranges')
      : 'Preview only';
    const linked = layer?.choreography?.keys.some((k) => k[key] !== undefined);
    const restore = layer ? 'Use rig' : 'Use mode';
    const control = range(owner + '.' + key, setting, label);
    const slider = linked ? miniature(layer!, key, label) : control;
    return `<div class="beam-row" data-beam="${key}">
      ${slider}
      ${linked ? '' : `<button type="button" data-act="inheritOptic:${key}" aria-label="${restore} for ${label}" title="${restore}" ${inherited ? 'disabled' : ''}>${icon('RotateCcw', 13)}</button>`}
      ${linked ? `<div class="beam-edit"><button type="button" data-act="motion:${key}">Edit curve</button><button type="button" data-act="staticOptic:${key}" title="Replace this curve with a fixed value">Use slider</button></div>` : ''}
      <small><span>${inherited ? (defaults[key].size > 1 ? 'Mixed · ' : layer ? 'Rig · ' : 'Mode · ') : ''}</span>${description}</small>
    </div>`;
  };
  const mappedFocus = targets.filter(f => f.personality?.channels.some(ch => ch.role === 'focus')).length;
  const focusDefaults = new Set(targets.map(f => f.focusDistance ?? (f.personality && !f.personality.catalog ? 0 : 0.5)));
  const focus = layer ? `<div class="beam-row" data-beam="focusDistance">
    ${range('layer.focusDistance',layer.focusDistance ?? (focusDefaults.size===1?[...focusDefaults][0]:0.5),'Lens focus')}
    <button type="button" data-act="inheritOptic:focusDistance" aria-label="Use rig for lens focus" title="Use rig" ${layer.focusDistance===undefined?'disabled':''}>${icon('RotateCcw',13)}</button>
    <small><span>${layer.focusDistance===undefined?(focusDefaults.size>1?'Mixed · ':'Rig · '):''}</span>${mappedFocus?mappedFocus+' of '+targets.length+' mapped':'Preview only'}</small></div>` : '';
  const framing = source.framing ?? targets[0].framing;
  const frameText = framing ? frameName(framing) : 'Open';
  const mapped = targets.filter((f) => f.personality?.channels.some((ch) => ch.role === 'shaperRot')).length;
  const native = targets.some((f) => f.personality?.channels.some(ch => ch.role === 'nativeMotor'));
  const edit = `<button class="bf-open-editor" type="button" data-act="framing" title="Edit framing shutters">${icon('Maximize', 15)} Frame beam <strong>${source.framing ? '' : layer ? 'Rig · ' : 'Mode · '}${frameText}</strong></button><small class="bf-coverage">${mapped ? mapped + ' of ' + targets.length + ' heads mapped' : 'Framing preview only'}${native ? ' · Native motors in Tracking → Blades' : ''}</small>`;
  return `<div class="beam-shape"><div class="beam-sample" aria-hidden="true" style="--aperture:${source.iris ?? (defaults.iris.size === 1 ? [...defaults.iris][0] : 1)};--diffusion:${source.frost ?? (defaults.frost.size === 1 ? [...defaults.frost][0] : 0)}"></div><div>${one('iris', 'Iris diameter')}${one('frost', 'Frost')}${focus}</div></div>${edit}`;
}
export function refreshBeam(el: HTMLInputElement, key: string, value: number) {
  const row = el.closest<HTMLElement>('.beam-row');
  if (!row) return;
  row.querySelector('button')!.disabled = false;
  row.querySelector('small span')!.textContent = '';
  if (key === 'focusDistance') return;
  row
    .closest('.beam-shape')!
    .querySelector<HTMLElement>('.beam-sample')!
    .style.setProperty(key === 'iris' ? '--aperture' : '--diffusion', String(value));
}
