import { functionReview, sampleBytes, showInterval } from './fixtureFunctions';
import { declarations } from './fixtureDeclarations';
import { activeFit, estimatedFit, prismOptics } from './prismPreview';
import { bladeSettings } from './bladeEditor';
import { photometrySettings } from './photometryEditor';
import { nativeMap } from './nativeFrame';
import { driveLabels } from './goboSlots';
import { groups, profiles, type Fixture, type Show } from './model';
import { capabilities, capabilityNames, equipment, type Inventory, gaps } from './equipment';
import { esc, opts, clock, pad } from './ui';
import { arcColors, arcPalettes, arcShapes } from './arcLook';
import { callLabel } from './callNumbers';
import { fxKinds } from './fx';
import { patterns } from './pixelLook';
import type { Proposal, Sim } from './productionScore';
import type { ArcEvidence } from './arcMusic';
import { sectionOf } from './arcPlan';
import type { Patch } from './patch';

export const label = (f: Fixture) =>
  f.personality
    ? [f.personality.manufacturer, f.personality.name, '·', f.personality.mode].join(' ')
    : 'Generic ' + profiles[f.profile];
export function filterRig(show: Show, query: string, group: string) {
  const q = query.trim().toLowerCase();
  return show.fixtures.flatMap((f, i) => {
    if (group && f.group !== group) return [];
    if (/^\d+$/.test(q)) return Number(q) === i + 1 ? [i] : [];
    if (
      q &&
      !(
        String(i + 1) === q || [f.name, label(f), groups[f.group], f.kind].join(' ').toLowerCase().includes(q)
      )
    )
      return [];
    return [i];
  });
}
export function fixtureList(s: Show, indices: number[], fixture: number) {
  const first = Math.max(0, Math.floor(Math.max(0, indices.indexOf(fixture)) / 100) * 100);
  return (
    indices
      .slice(first, first + 100)
      .map((i) => {
        const f = s.fixtures[i];
        return `<button type="button" data-eq-unit="${i}" aria-pressed="${i === fixture}"><b>${pad(i + 1)}</b><span>${esc(f.name)}<small>${esc(label(f))}</small></span><small>${f.enabled ? f.dmxUniverse + '.' + f.dmxChannel : 'Muted'}</small></button>`;
      })
      .join('') || '<p>No matching fixtures.</p>'
  );
}
export function instructions(s: Show, i: number, query: string, sample = '') {
  const f = s.fixtures[i],
    p = f.personality,
    data = declarations(f);
  const rows = data?.channels ?? [];
  const review = data && functionReview(data);
  const q = query.toLowerCase().trim();
  const bytes = sample.trim() && p ? sampleBytes(sample, p.channels.length) : undefined;
  if (sample.trim() && !bytes)
    return `<p>Use each slot once, from 1 to ${p?.channels.length}. Values run from 0 to 255. Try 1=128, 2=0.</p>`;
  const html = rows.map((ch) => {
    const roles = ch.offsets.map(o=>p!.channels[o - 1]).filter(Boolean);
    const names = roles.map(c=>c.role + (c.cell ? ' cell ' + c.cell : '')).join(' / ') || 'No mapping';
    const width = ch.offsets.length;
    if (bytes && !ch.offsets.some(slot => bytes[slot - 1] !== undefined)) return '';
    const word = bytes && ch.offsets.reduce((n, slot) => n * 256 + bytes[slot - 1], 0);
    const missing = new Set<number>();
    let unresolved = false;
    const functions = ch.functions.flatMap(fn=>{
      if (bytes && !review!.functions.has(fn)) unresolved = true;
      if (bytes && !review!.active(fn, bytes, missing)) return [];
      const sets = fn.sets.flatMap(set => {
        const interval = review!.sets.get(set);
        if (bytes && (!interval || word! < interval.from || word! > interval.to)) return [];
        const range = set.sub ? 'Subchannel' : showInterval(set,review!.sets.get(set),width);
        const detent = review!.detent(fn,set);
        return [range,set.name,detent,set.subPhysicalUnit].filter(Boolean).join(' · ');
      });
      const metadata = [
        fn.name && fn.attribute !== fn.name ? fn.attribute : '',
        fn.physicalFrom !== undefined || fn.physicalTo !== undefined
          ? (fn.physicalFrom ?? 0) + ' – ' + (fn.physicalTo ?? 1) + ' ' + (fn.physicalUnit ?? ch.physicalUnit ?? '') : '',
        fn.wheel,
        fn.emitter,
        fn.filter,
        fn.defaultValue ? 'Default ' + fn.defaultValue : '',
        fn.realFade !== undefined ? 'Full travel ' + fn.realFade + ' s' : '',
        fn.realAcceleration !== undefined ? 'Acceleration ' + fn.realAcceleration + ' s' : '',
        fn.modeMaster ? 'Conditional on ' + fn.modeMaster + ' ' + (fn.modeFrom || '0/1') + ' – ' + (fn.modeTo || '0/1') : '',
        review!.conditions.get(fn),
        fn.dmxProfile ? 'Curve ' + fn.dmxProfile : '',
      ].filter(Boolean).join(' · ');
      const range = showInterval(fn,review!.functions.get(fn),width);
      return { title: fn.name || fn.attribute,range,metadata,sets };
    });
    if (q && !JSON.stringify([ch,names,functions]).toLowerCase().includes(q)) return '';
    const title = [ch.instance, ch.geometry].filter(Boolean).join(' / ');
    const diagnosis = !bytes || functions.length ? '' : missing.size ? 'Missing slots ' + [...missing].join(', ')
      : unresolved || !ch.functions.length ? 'Unresolved declaration' : 'No active function';
    return `<details${bytes ? ' open' : ''}><summary>${esc(ch.offsets.join('/') || 'Virtual')} · ${esc(ch.attribute)}${Number.isFinite(word) ? ' · DMX ' + word : ''} <small>${esc(title)} · ${esc(names)}</small></summary>
    ${diagnosis ? '<small>'+esc(diagnosis)+'</small>' : ''}
    ${functions.map(fn=>`<div class="eq-function"><strong>${esc(fn.title)}</strong> · ${esc(fn.range)}
      ${fn.metadata ? '<small>'+esc(fn.metadata)+'</small>' : ''}
      ${fn.sets.map(label=>'<small>'+esc(label)+'</small>').join('')}</div>`).join('')}</details>`;
  });
  const detail = html.join('') || '<p>No matching declarations.</p>';
  if (p?.fidelity || bytes) return detail;
  const simple =
    f.profile === 'head'
      ? ['Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Dimmer', 'Red', 'Green', 'Blue']
      : f.profile === 'dimmer'
        ? ['Dimmer']
        : f.profile === 'rgb'
          ? ['Red', 'Green', 'Blue']
          : ['Red', 'Green', 'Blue', 'White'];
  const drives = driveLabels(p);
  const channels = p
    ? p.channels.map(
        (c, index) =>
          c.name +
          ' · ' +
          (drives.get(index) ?? c.role) +
          (c.cell ? ' · Cell ' + c.cell : '') +
          (c.value === undefined ? '' : ' · ' + c.value),
      )
    : simple;
  const planning = data ? `<details${q ? ' open' : ''}><summary>GDTF planning functions</summary>${detail}</details>` : '';
  return planning + `<div class="eq-slots">${channels.map((row, index) => (!q || row.toLowerCase().includes(q) ? `<span><b>${pad(index + 1)}</b> ${esc(row)}</span>` : '')).join('') || 'No matches'}</div>`;
}
function prismSettings(f: Fixture) {
  const optics = prismOptics(f);
  if (!optics) return '';
  const fit = activeFit(f) ?? estimatedFit;
  const field = (key: keyof typeof estimatedFit, label: string, limit: number, step = 1) =>
    `<label>${label}<input type="number" required min="${step}" max="${limit}" step="any" id="eq-${key}" value="${fit[key]}"></label>`;
  return `<details class="eq-prisms"><summary>Prism calibration · GPU preview</summary>
    <small>Enter the angle from the centre ray to an outer image at each prism. Defaults are estimates. Rotation uses a linear speed curve.</small>
    <div class="eq-line">${field('circular', optics.facets + '-facet radius °', 30, 0.1)}${field('linear', 'Linear half-span °', 30, 0.1)}</div>
    <div class="eq-line">${field('travel', 'Index travel °', 720)}${field('rpm', 'Maximum RPM', 600)}</div>
    <div class="eq-line"><small id="eq-prism-status">${activeFit(f) ? 'Custom values' : 'Estimated values'}</small><button type="button" id="eq-estimate">Reset estimates</button></div>
    <small>Only this fixture and mode. Output values stay unchanged. Program moves under Tracking → Prisms.</small></details>`;
}
export function unitDetail(s: Show, i: number, patch: Patch) {
  if (i < 0) return '<p>Search for a different fixture or clear the group filter.</p>';
  const f = s.fixtures[i],
    e = equipment(f),
    p = f.personality,
    data = p?.fidelity;
  const a = f.accessory,
    beam = data?.beams[0];
  const lamp = f.kind === 'moving_head' || f.kind === 'spot';
  const width = e.range ? e.range.join('–') + '°' : beam?.beamAngle ? beam.beamAngle + '°' : 'Fixed';
  return `<div class="eq-unit-title"><div><small>${groups[f.group]} · Fixture ${i + 1}</small><h3>${esc(f.name)}</h3>${esc(label(f))}</div><span>${f.enabled ? 'U' + f.dmxUniverse + ' · ' + f.dmxChannel : 'Muted'}<small>${patch.rows[i]?.channels ?? 0} slots</small></span></div>
 <div class="eq-mapping">${capabilities.map((k) => k === 'framing' && nativeMap(p)
   ? '<span class="yes">✓ A/B blades</span>'
   : `<span class="${e.controls[k] ? 'yes' : ''}">${e.controls[k] ? '✓' : '–'} ${capabilityNames[k]}</span>`).join('')}</div>
 <p>${e.color} · ${e.cells} ${e.cells === 1 ? 'cell' : 'cells'} · ${width} beam ${e.feed ? ' · ' + esc(e.feed) : ''}${p?.catalog ? ' · Catalog mode' : data ? ' · Imported GDTF' : ''}</p>
 ${
   lamp
     ? `<div class="eq-lens"><div><label>Rehearsal accessory<input id="eq-accessory" type="text" maxlength="96" value="${esc(a?.name ?? '')}" placeholder="Name a lens or filter"></label>
 <div class="eq-line"><label>Beam angle °<input type="number" min="1" max="120" step=".1" id="eq-angle" placeholder="Auto" value="${a?.angle ?? ''}"></label>
 <label>Transmission %<input type="number" min="0" max="100" step=".1" id="eq-gain" value="${a ? +(100 * a.transmission).toFixed(3) : 100}"></label></div>
 </div><div id="eq-lens-view"></div></div>
 <small>Preview only. A fitted angle overrides zoom. Clear the name to remove the accessory.</small>${photometrySettings(f)}${prismSettings(f)}${bladeSettings(f)}`
     : ''
 }
 ${
   data
     ? `<h4>Manufacturer data</h4>
 <p>${data.geometry.length} geometries · ${data.attributes.length} attributes · ${data.wheels.length} wheels · ${data.beams.length} beams</p>
 ${data.beams.length ? `<details><summary>Optical measurements</summary>${data.beams.map((b) => `<p>${esc([b.instance, b.name, b.beamType, b.beamAngle != null ? b.beamAngle + '° beam' : '', b.fieldAngle != null ? b.fieldAngle + '° field' : '', b.luminousFlux != null ? b.luminousFlux + ' lm' : '', b.colorTemperature != null ? b.colorTemperature + ' K' : ''].filter(Boolean).join(' · '))}</p>`).join('')}</details>` : ''}`
     : ''
 }
 <div class="eq-line"><h4>${data ? 'Channel functions' : 'Channel map'}</h4><input type="search" id="eq-filter" placeholder="Attribute, slot or cell" aria-label="Find an attribute, slot or cell"></div>
 <small>${data ? 'Declarations include unmapped functions. Only the reviewed slot roles can reach output.' : p ? 'Fixed and off slots cannot be animated.' : 'Generic assignment' + (f.ledCount > 1 ? ' repeated per cell' : '') + '. No manufacturer declaration.'}</small>
 ${declarations(f) ? `<div class="eq-line"><label>Test fixture slots · offline<input id="eq-sample" type="text" autocomplete="off" spellcheck="false" placeholder="1=128, 2=0"></label></div>
 <small>Enter slot=value pairs to inspect ${data ? 'declared' : 'Studio planning'} functions. Unspecified bytes remain unknown. No output.</small>` : ''}
 <div id="eq-channels"></div>`;
}
export function lensView(f: Fixture) {
  const spec = equipment(f),
    data = f.personality?.fidelity;
  const reference =
    f.zoom ??
    (data?.beams.length === 1 ? data.beams[0].beamAngle : undefined) ??
    (f.kind === 'spot' ? 22 : 7.5);
  const angle =
    f.accessory?.angle ??
    (spec.range ? Math.max(spec.range[0], Math.min(spec.range[1], reference)) : reference);
  const diameter = 20 * Math.tan((Math.min(120, angle) * Math.PI) / 360);
  const r = diameter * 4,
    scale = Math.min(1, 45 / r);
  return `<svg viewBox="0 0 210 110" role="img" aria-label="Approximate beam at ten metres"><defs><linearGradient id="eqFlux"><stop stop-color="#fff"/><stop offset="1" stop-color="#88baff" stop-opacity=".3"/></linearGradient></defs>
 ${[0, 1, 2, 3, 4].map((i) => `<path d="M${20 + 40 * i} 6v94" stroke="#394050" stroke-dasharray="2 3"/>`).join('')}
 <path d="M20 55h160" stroke="#7a849f"/><path d="M20 53 L${20 + 160 * scale} ${55 - r * scale}v${2 * r * scale}L20 57Z" fill="url(#eqFlux)" opacity="${f.accessory?.transmission ?? 1}"/><circle cx="20" cy="55" r="4" fill="#c2abff"/></svg><small>${angle.toFixed(1)}° · Ø ${diameter.toFixed(2)} m at 10 m</small>`;
}
export const pal = (s: Show, i: number) =>
  arcColors(s.cues[i].arc?.palette ?? 'source') ?? s.cues[i].layers.findLast(l => l.enabled)?.colors ??
    s.cues[i].layers.at(-1)!.colors;
import { inserts } from './productionDirection';
import type { opticalInventory } from './productionOptics';
export function cueEditor(
  s: Show,
  index: number,
  rig: Inventory,
  d: Proposal,
  m: ArcEvidence,
  kit: Sim[],
  lenses: ReturnType<typeof opticalInventory>,
) {
  const c = s.cues[index],
    l = d.light;
  const select = (key: string, title: string, options: Record<string, string>, v: string, disabled = false) =>
    `<label>${title}<select id="eq-${key}" ${disabled ? 'disabled' : ''}>${opts(options, v)}</select></label>`;
  const issues = c.layers
    .filter((l) => l.enabled)
    .flatMap((l) => gaps(rig, l).map((g) => l.name + ' · ' + g));
  return `<div class="eq-line"><h3>${callLabel(c, index)} · ${esc(c.name)}</h3><small>${clock(c.time, true)}</small></div>
 <p>${esc(sectionOf(c))} · Energy ${m.energy}% · Bass ${m.bass}% · Air ${m.air}%</p>

 <fieldset ${c.arc?.locked ? 'disabled' : ''}><label class="eq-check"><input type="checkbox" id="eq-use" ${d.use ? 'checked' : ''}>${c.arc?.locked ? 'Locked in Song arc' : 'Include this cue'}</label>
 <div class="eq-line">${select('palette', 'Palette', arcPalettes, l.palette, !rig.counts.color)}${select('shape', 'Envelope', arcShapes, l.shape)}</div>
 ${(['level', 'motion', 'width'] as const).map((k) => `<label class="eq-range">${k === 'level' ? 'Level' : k === 'width' ? 'Width' : 'Motion'}<input type="range" id="eq-${k}" value="${l[k]}" min="0" max="100" ${(k === 'width' && !rig.counts.zoom) || (k === 'motion' && !rig.counts.pan && !rig.counts.tilt) ? 'disabled' : ''}><output>${l[k]}%</output></label>`).join('')}
 <div class="eq-line">${select('pattern', 'Pixel pattern', { '': 'Keep', ...patterns }, d.pattern ?? '', !d.surface)}${select('effect', 'Virtual effect', { '': 'None', ...Object.fromEntries(kit.map((k) => [k, fxKinds[k]])) }, d.effect ?? '', !kit.length)}</div>
 <div id="eq-backing-row" class="eq-line" ${d.pattern && d.surface ? '' : 'hidden'}>${select('backing', 'Pixel palette', { contrast: 'Contrast', follow: 'Match light', ...arcPalettes }, d.backing ?? 'follow')}
 <label>Pixel level %<input type="number" min="0" max="100" step="1" id="eq-pixel-level" value="${d.pixelLevel ?? d.light.level}"></label></div>
 <div class="eq-line">${select(
   'optic',
   'Optics',
   Object.fromEntries(
     Object.entries(inserts)
       .filter(([k]) => k === 'inherit' || lenses[k as keyof typeof lenses])
       .map(([k, v]) => [k, k === 'inherit' ? v : v + ' · ' + lenses[k as keyof typeof lenses]]),
   ),
   d.optic ?? 'inherit',
   !lenses.clear,
 )}
 <label id="eq-accent">FX offset (s)<input type="number" id="eq-offset" value="${+(d.peak - c.time).toFixed(4)}" step="any" min="0" max="${Math.max(0, (s.cues[index + 1]?.time ?? s.duration) - c.time - 0.05)}"></label></div>
 <small id="eq-optical-note"></small>
 <div id="eq-vector" hidden><div class="eq-line">${select('motif', 'Drawing', { star: 'Star', wave: 'Wave', diamond: 'Diamond' }, d.motif)}${select('formation', 'Formation', { line: 'Line', arc: 'Arc', wings: 'Wings' }, d.formation)}</div><small>Shared by new laser clips. Refine in Laser design after applying.</small></div>
 </fieldset>
 ${issues.length ? `<button type="button" class="box" id="eq-review-fit">Review ${issues.length} layer ${issues.length === 1 ? 'limit' : 'limits'} →</button>` : ''}`;
}
